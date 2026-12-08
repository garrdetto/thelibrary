import { ensureCoinTrades } from './coin-trades.js'
import { recordHeartbeat, type TrackerDatabase } from './db.js'
import { createLogger, runLoop } from './runtime.js'

/**
 * Action coins and the wallets that buy them early (owner, 2026-12-07: coins that "peaked at at least 400 holders, and 300
 * viewers ... Study who are the common buyers ... and help me snipe those coins"). A coin becomes an action coin the first
 * time Axiom shows it at both marks. Wallets that bought it before that moment are saved for good in
 * `action_buyer_coins`; a wallet seen early in two or more action coins is an action buyer, and each live coin counts the
 * action buyers among its last 10 minutes of buyers.
 */

export const actionRules = { holders: 400, viewers: 300, minCoins: 2, recentMs: 10 * 60_000, earlyWindowMs: 60 * 60_000 }

const schema = `
CREATE TABLE IF NOT EXISTS action_coins (
  mint TEXT PRIMARY KEY,
  reached_at INTEGER,
  peak_holders INTEGER,
  peak_viewers INTEGER,
  source TEXT NOT NULL,
  saved_at INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS action_buyer_coins (
  wallet TEXT NOT NULL,
  mint TEXT NOT NULL,
  first_buy_at INTEGER NOT NULL,
  usd REAL,
  PRIMARY KEY (wallet, mint)
);
CREATE INDEX IF NOT EXISTS action_buyer_coins_wallet ON action_buyer_coins (wallet);
`

const logger = createLogger('action-buyers')
let actionWallets = new Map<string, number>()
const liveCounts = new Map<string, { count: number; wallets: string[] }>()

export function ensureActionTables(database: TrackerDatabase) {
  database.exec(schema)
  ensureCoinTrades(database)
}

const tableExists = (database: TrackerDatabase, name: string) => Boolean(database.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?").get(name))

/** Saves every coin that has reached both marks: from the live readings (with the moment it got there) and the archive. */
export function markActionCoins(database: TrackerDatabase, now: number) {
  const insert = database.prepare('INSERT OR IGNORE INTO action_coins (mint, reached_at, peak_holders, peak_viewers, source, saved_at) VALUES (?, ?, ?, ?, ?, ?)')
  let added = 0
  if (tableExists(database, 'coin_readings')) {
    const rows = database.prepare(`
      SELECT mint, MIN(t) AS reached_at, MAX(holders) AS holders, MAX(viewers) AS viewers FROM coin_readings
      WHERE holders >= ? AND viewers >= ? GROUP BY mint
    `).all(actionRules.holders, actionRules.viewers) as Array<{ mint: string; reached_at: number; holders: number; viewers: number }>
    for (const row of rows) added += insert.run(row.mint, row.reached_at, row.holders, row.viewers, 'readings', now).changes
  }
  if (tableExists(database, 'coin_archive')) {
    const rows = database.prepare('SELECT mint, holders_peak, peak_viewers, peak_mcap_at FROM coin_archive WHERE holders_peak >= ? AND peak_viewers >= ?').all(actionRules.holders, actionRules.viewers) as Array<{ mint: string; holders_peak: number; peak_viewers: number; peak_mcap_at: number | null }>
    for (const row of rows) added += insert.run(row.mint, row.peak_mcap_at, row.holders_peak, row.peak_viewers, 'archive', now).changes
  }
  return added
}

/** Records the wallets that bought each action coin before it reached the marks (or within its first hour of trades when that moment is unknown). */
export function saveEarlyBuyers(database: TrackerDatabase) {
  const coins = database.prepare('SELECT mint, reached_at FROM action_coins').all() as Array<{ mint: string; reached_at: number | null }>
  const insert = database.prepare('INSERT OR IGNORE INTO action_buyer_coins (wallet, mint, first_buy_at, usd) VALUES (?, ?, ?, ?)')
  let saved = 0
  database.transaction(() => {
    for (const coin of coins) {
      const first = database.prepare("SELECT MIN(at) AS at FROM coin_trades WHERE mint = ? AND kind = 'buy'").get(coin.mint) as { at: number | null }
      if (first.at === null) continue
      const until = coin.reached_at ?? first.at + actionRules.earlyWindowMs
      const buyers = database.prepare("SELECT wallet, MIN(at) AS at, SUM(usd) AS usd FROM coin_trades WHERE mint = ? AND kind = 'buy' AND at <= ? GROUP BY wallet").all(coin.mint, until) as Array<{ wallet: string; at: number; usd: number }>
      for (const buyer of buyers) saved += insert.run(buyer.wallet, coin.mint, buyer.at, buyer.usd).changes
    }
  })()
  return saved
}

/** Wallets that bought two or more action coins early, with how many. */
export function loadActionWallets(database: TrackerDatabase) {
  const rows = database.prepare('SELECT wallet, COUNT(*) AS coins FROM action_buyer_coins GROUP BY wallet HAVING COUNT(*) >= ?').all(actionRules.minCoins) as Array<{ wallet: string; coins: number }>
  actionWallets = new Map(rows.map(row => [row.wallet, row.coins]))
  return actionWallets
}

/** How many action buyers bought each live coin in the last 10 minutes. */
export function countLiveActionBuyers(database: TrackerDatabase, now: number) {
  liveCounts.clear()
  if (!actionWallets.size) return liveCounts
  const rows = database.prepare("SELECT mint, wallet FROM coin_trades WHERE kind = 'buy' AND at >= ? GROUP BY mint, wallet").all(now - actionRules.recentMs) as Array<{ mint: string; wallet: string }>
  for (const row of rows) {
    if (!actionWallets.has(row.wallet)) continue
    const entry = liveCounts.get(row.mint) ?? { count: 0, wallets: [] }
    entry.count += 1
    if (entry.wallets.length < 10) entry.wallets.push(row.wallet)
    liveCounts.set(row.mint, entry)
  }
  return liveCounts
}

export function actionBuyersFor(mint: string) {
  return liveCounts.get(mint) ?? null
}

export function actionWalletCount() {
  return actionWallets.size
}

export function startActionBuyers(database: TrackerDatabase, signal: AbortSignal) {
  ensureActionTables(database)
  let studiedAt = 0
  return runLoop('action-buyers', 5_000, async () => {
    const now = Date.now()
    if (now - studiedAt >= 60_000) {
      studiedAt = now
      const coins = markActionCoins(database, now)
      const buyers = saveEarlyBuyers(database)
      loadActionWallets(database)
      if (coins || buyers) logger.info('Action coins studied', { newCoins: coins, newEarlyBuys: buyers, actionBuyers: actionWallets.size })
    }
    countLiveActionBuyers(database, now)
    const total = (database.prepare('SELECT COUNT(*) AS count FROM action_coins').get() as { count: number }).count
    recordHeartbeat(database, 'action-buyers', 'ok', `${total} coins reached ${actionRules.holders} holders and ${actionRules.viewers} viewers; ${actionWallets.size} wallets bought 2+ of them early; ${liveCounts.size} live coins have one buying now`)
  }, logger, signal)
}
