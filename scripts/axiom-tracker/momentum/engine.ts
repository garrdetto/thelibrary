import type { RadarMomentum, RadarMomentumPoint } from '../../../src/lib/axiom-radar-types.js'
import { recordHeartbeat, type TrackerDatabase } from '../db.js'
import { createLogger, errorMessage, runLoop } from '../runtime.js'
import type { PulseRow } from '../pulse-feed.js'
import { alertFor, forgetAlertState, notePersistence, persistent, rememberAlerts, type MomentumAlert } from './alerts.js'
import { CONFIG } from './config.js'
import { deriveMomentum } from './derive.js'
import { authoritiesFor, disqualify, unverified, type Authorities } from './disqualify.js'
import { forgetQuietCoins, momentumCoin, momentumCoins, noteSample, noteTrades, samplesSince, type MomentumStatic, type MomentumTrade } from './rolling-state.js'
import { regimeFor, scoreMomentum } from './score.js'

const num = (value: unknown) => {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  return Number.isFinite(parsed) ? parsed : null
}
const has = (value: unknown) => typeof value === 'string' && value.trim().length > 0
const round = (value: number | null, digits = 1) => value === null ? null : Math.round(value * 10 ** digits) / 10 ** digits

const logger = createLogger('momentum')
const authorities = new Map<string, Authorities>()
const results = new Map<string, RadarMomentum>()
const listeners = new Set<(mints: string[]) => void>()
let hotMints: string[] = []
let database: TrackerDatabase | null = null
let lastPushAt = 0
let pushTimer: ReturnType<typeof setTimeout> | null = null

/** Takes one Pulse row (full feed or the bridge's fast lane) into the coin's rolling window; figures arrive in SOL. */
export function noteMomentumRow(row: PulseRow, usdPerSol: number, now: number) {
  const toUsd = (value: unknown) => { const parsed = num(value); return parsed === null ? null : parsed * usdPerSol }
  const extra = row as PulseRow & { protocol?: unknown; twitterFollowers?: unknown; imgReuseCount?: unknown }
  const created = typeof row.createdAt === 'number' ? row.createdAt : typeof row.createdAt === 'string' ? Date.parse(row.createdAt) : NaN
  const liquiditySol = num(row.liquidityNative)
  const fixed: MomentumStatic = {
    t: now,
    column: row.column,
    protocol: typeof extra.protocol === 'string' ? extra.protocol.slice(0, 60) : null,
    createdAt: Number.isFinite(created) ? created : null,
    top10: num(row.top10HoldersPercent),
    dev: row.devSold ? 0 : num(row.devHoldsPercent),
    snipers: num(row.snipersHoldPercent),
    insiders: num(row.insidersHoldPercent),
    bundlers: num(row.bundlersHoldPercent),
    fresh: num(row.freshWalletsHoldPercent),
    proTraders: num(row.proTradersHoldPercent),
    kols: num(row.kolCount),
    twitter: has(row.twitter),
    telegram: has(row.telegram),
    website: has(row.website),
    twitterFollowers: num(extra.twitterFollowers),
    imageReused: (num(extra.imgReuseCount) ?? 0) > 0,
  }
  noteSample(row.tokenAddress, {
    t: now,
    marketCap: toUsd(row.marketCap),
    volume: toUsd(row.volume),
    buyVolume: toUsd(row.buyVolume),
    liquidity: liquiditySol === null ? null : liquiditySol * usdPerSol * 2,
    holders: num(row.numHolders),
    txns: num(row.numTxns),
    buys: num(row.numBuys),
    sells: num(row.numSells),
    viewers: num(row.userCount),
    proTraders: num(row.proTradersHoldPercent),
  }, fixed)
  if (hotMints.includes(row.tokenAddress)) scheduleHotPush()
}

/** Takes the swaps in one Axiom `/transactions-feed` answer (sizes in SOL and dollars, wallets) for the trade-size checks. */
export function noteMomentumTrades(body: unknown, now: number) {
  if (!Array.isArray(body)) return 0
  const byMint = new Map<string, MomentumTrade[]>()
  for (const row of body as Array<Record<string, unknown>>) {
    if (!row || typeof row !== 'object') continue
    const kind = row.type === 'buy' || row.type === 'sell' ? row.type : null
    const at = typeof row.createdAt === 'string' ? Date.parse(row.createdAt) : NaN
    if (!kind || typeof row.tokenAddress !== 'string' || typeof row.walletAddress !== 'string' || typeof row.signature !== 'string' || !Number.isFinite(at)) continue
    const tokens = num(row.amountToken)
    const price = num(row.transactionPriceUsd)
    const list = byMint.get(row.tokenAddress) ?? []
    list.push({ tx: row.signature, wallet: row.walletAddress, kind, sol: num(row.amountNative), usd: tokens !== null && price !== null ? tokens * price : 0, at })
    byMint.set(row.tokenAddress, list)
  }
  let added = 0
  for (const [mint, trades] of byMint) added += noteTrades(mint, trades, now)
  return added
}

/** Mint and freeze authority read elsewhere in the tracker (on chain or from Axiom's coin page). */
export function noteMomentumAuthorities(mint: string, mintAuthority: boolean | null, freezeAuthority: boolean | null) {
  if (mintAuthority !== null || freezeAuthority !== null) authorities.set(mint, { mint: mintAuthority, freeze: freezeAuthority })
}

/** Scores one coin now: rolling readings, hard disqualifiers, weighted points, persistence and the alert check. */
export function evaluateMomentum(mint: string, now: number): { momentum: RadarMomentum; alert: MomentumAlert | null } | null {
  const coin = momentumCoin(mint)
  if (!coin) return null
  const derived = deriveMomentum(coin, now)
  const regime = regimeFor(coin.fixed, derived.marketCap)
  const auth = authoritiesFor(mint, authorities.get(mint) ?? null)
  const profile = regime ? CONFIG.profiles[regime] : CONFIG.profiles.EARLY_TRENCHES
  const disqualified = disqualify(coin.fixed, derived, auth, profile)
  const result = scoreMomentum(coin.fixed, derived, regime, disqualified, unverified(coin.fixed, auth))
  const cycles = notePersistence(mint, result.score, now)
  const alert = alertFor(mint, result.score, result.grade, derived.marketCap, cycles, result.rugRisk, now)
  const momentum: RadarMomentum = {
    at: now,
    score: result.score,
    grade: result.grade,
    regime: result.regime,
    disqualified: result.disqualified,
    positives: result.positives,
    penalties: result.penalties,
    positiveTotal: round(result.positives.reduce((total, item) => total + item.points, 0)) ?? 0,
    penaltyTotal: round(result.penalties.reduce((total, item) => total + item.points, 0)) ?? 0,
    rugRisk: result.rugRisk,
    buyerVelocity: round(derived.buyerVelocity5m),
    buyerBaseline: round(derived.buyerVelocityBaseline),
    buyerAcceleration: round(derived.buyerAcceleration, 2),
    newBuyersPerMin: derived.newBuyersPerMin,
    uniqueBuyers5m: derived.uniqueBuyers5m,
    volumeRatio: round(derived.volumeRatio, 2),
    vwap: round(derived.vwap5m, 0),
    aboveVwap: derived.aboveVwap,
    orderFlow: round(derived.orderFlowRatio, 2),
    bundlers: coin.fixed.bundlers,
    top10: coin.fixed.top10,
    cycles,
    persistent: persistent(cycles),
    hot: hotMints.includes(mint),
    trades5m: derived.trades5m,
  }
  results.set(mint, momentum)
  return { momentum, alert }
}

export function momentumFor(mint: string) {
  return results.get(mint) ?? null
}

/** The coin's Axiom readings for the live chart: market cap and the volume traded in each step, oldest first. */
export function momentumChart(mint: string, sinceMs: number, now = Date.now()): RadarMomentumPoint[] {
  const coin = momentumCoin(mint)
  if (!coin) return []
  const points: RadarMomentumPoint[] = []
  let previous: number | null = null
  for (const sample of samplesSince(coin, now - sinceMs)) {
    if (sample.marketCap === null) continue
    const volume = sample.volume !== null && previous !== null ? Math.max(0, sample.volume - previous) : 0
    if (sample.volume !== null) previous = sample.volume
    points.push({ t: sample.t, marketCap: Math.round(sample.marketCap), volume: Math.round(volume) })
  }
  return points
}

export function hotMomentumMints() {
  return hotMints
}

/** Subscribes to fast-lane updates for the top coins; returns the unsubscribe call. */
export function onHotMomentum(listener: (mints: string[]) => void) {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

function scheduleHotPush() {
  if (pushTimer) return
  const wait = Math.max(0, CONFIG.hot.pushEveryMs - (Date.now() - lastPushAt))
  pushTimer = setTimeout(() => {
    pushTimer = null
    lastPushAt = Date.now()
    for (const mint of hotMints) evaluateMomentum(mint, lastPushAt)
    for (const listener of listeners) {
      try { listener(hotMints) } catch (error) { logger.warn('Momentum fast-lane listener failed', { error: errorMessage(error) }) }
    }
  }, wait)
}

const alertsSchema = `
CREATE TABLE IF NOT EXISTS momentum_alerts (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  mint TEXT NOT NULL,
  at INTEGER NOT NULL,
  kind TEXT NOT NULL,
  score INTEGER NOT NULL,
  grade TEXT,
  market_cap REAL,
  rug_risk TEXT,
  telemetry TEXT
);
CREATE INDEX IF NOT EXISTS momentum_alerts_mint_at ON momentum_alerts (mint, at);
`

/** Scores every coin in the window, ranks the top few for the fast lane, records alerts and forgets quiet coins. */
export function runMomentumCycle(now = Date.now()) {
  const fired: MomentumAlert[] = []
  for (const mint of momentumCoins().keys()) {
    const evaluated = evaluateMomentum(mint, now)
    if (evaluated?.alert) fired.push(evaluated.alert)
  }
  for (const mint of results.keys()) if (!momentumCoin(mint)) { results.delete(mint); forgetAlertState(mint); authorities.delete(mint) }
  forgetQuietCoins(now)
  hotMints = [...results.entries()]
    .filter(([, momentum]) => momentum.score > 0 && now - momentum.at < 10_000)
    .sort(([, first], [, second]) => second.score - first.score || (second.buyerVelocity ?? 0) - (first.buyerVelocity ?? 0))
    .slice(0, CONFIG.hot.count)
    .map(([mint]) => mint)
  for (const mint of hotMints) { const momentum = results.get(mint); if (momentum) momentum.hot = true }
  for (const alert of fired) recordAlert(alert)
  return fired
}

function recordAlert(alert: MomentumAlert) {
  const telemetry = results.get(alert.mint)
  logger.info('Momentum alert', { mint: alert.mint, kind: alert.kind, score: alert.score, grade: alert.grade, marketCap: alert.marketCap, buyerVelocity: telemetry?.buyerVelocity, bundlers: telemetry?.bundlers, top10: telemetry?.top10, rugRisk: alert.rugRisk })
  if (!database) return
  try {
    database.prepare('INSERT INTO momentum_alerts (mint, at, kind, score, grade, market_cap, rug_risk, telemetry) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
      .run(alert.mint, alert.at, alert.kind, alert.score, alert.grade, alert.marketCap, alert.rugRisk, telemetry ? JSON.stringify(telemetry) : null)
  } catch (error) {
    logger.warn('Saving a momentum alert failed', { error: errorMessage(error) })
  }
}

export function recentMomentumAlerts(limit = 20) {
  if (!database) return []
  return database.prepare('SELECT mint, at, kind, score, grade, market_cap AS marketCap, rug_risk AS rugRisk FROM momentum_alerts ORDER BY at DESC LIMIT ?').all(limit) as Array<{ mint: string; at: number; kind: string; score: number; grade: string | null; marketCap: number | null; rugRisk: string | null }>
}

/** Runs the engine every second until `signal` aborts; the fast lane re-scores the top coins whenever their rows arrive. */
export function startMomentumEngine(db: TrackerDatabase, signal: AbortSignal) {
  database = db
  db.exec(alertsSchema)
  rememberAlerts(db.prepare('SELECT mint, MAX(at) AS at, score, market_cap FROM momentum_alerts WHERE at >= ? GROUP BY mint').all(Date.now() - CONFIG.alerts.rememberMs) as Array<{ mint: string; at: number; score: number; market_cap: number | null }>)
  signal.addEventListener('abort', () => { if (pushTimer) clearTimeout(pushTimer) }, { once: true })
  let beatAt = 0
  return runLoop('momentum', 1_000, async () => {
    const now = Date.now()
    const fired = runMomentumCycle(now)
    if (now - beatAt >= 5_000 || fired.length) {
      beatAt = now
      recordHeartbeat(db, 'momentum', 'ok', `${results.size} coins scored (${CONFIG.regime}), top ${hotMints.length} on the fast lane${fired.length ? `, ${fired.length} alert${fired.length === 1 ? '' : 's'}` : ''}`)
    }
  }, logger, signal)
}

export function resetMomentumEngineForTests() {
  authorities.clear()
  results.clear()
  hotMints = []
  if (pushTimer) clearTimeout(pushTimer)
  pushTimer = null
}
