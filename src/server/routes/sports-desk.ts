import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http.js'
import { requireUser } from '../auth.js'
import { easternDay, espnPathUrl, espnUrl, injuriesUrl, parseInjuries, parseScoreboard, parseSummary, summaryUrl, type EspnScoreboard, type EspnSummary } from '../../lib/sports-desk/espn'
import { EXTRA_ESPN_PATHS, LEAGUE_BY_KEY, leagueSeries, type ProLeague } from '../../lib/sports-desk/fair/leagues'
import { readPolymarket } from '../../lib/sports-desk/fair/benchmarks'
import { openMarkets, readKalshiLive, readMarket, readPriceHistory, readQuote, type KalshiMarket } from '../../lib/sports-desk/fair/kalshi-read'
import { competitionOf, settledMatches, TENNIS_RESULT_SERIES, type KalshiResult, type SettledMarket } from '../../lib/sports-desk/fair/markets'
import { parseTennisScoreboard, type TennisMatch } from '../../lib/sports-desk/fair/tennis'
import { parseKalshiBook } from '../../lib/sports-desk/orderbook'
import { KALSHI_SERIES } from '../../lib/sports-desk/sports'
import type { SportId } from '../../lib/sports-desk/types'

const KALSHI_BASE = 'https://external-api.kalshi.com/trade-api/v2'
const MAX_TICKETS = 400
const tickerPattern = /^[A-Z0-9][A-Z0-9._-]{2,80}$/

const leg = z.object({
  matchupId: z.string().max(40),
  ticker: z.string().regex(tickerPattern),
  side: z.enum(['yes', 'no']),
  label: z.string().max(60),
  sport: z.enum(['NBA', 'NFL', 'MLB', 'NHL', 'NCAAB', 'NCAAF']),
  prob: z.number().min(0).max(1),
  price: z.number().min(0).max(1),
  result: z.enum(['won', 'lost']).nullable().optional(),
}).strict()

const ticket = z.object({
  id: z.string().regex(/^[a-z0-9-]{8,40}$/),
  source: z.enum(['sim', 'kalshi']),
  stake: z.number().min(0).max(10_000_000),
  contracts: z.number().int().min(0).max(100_000_000),
  costPerContract: z.number().min(0).max(1),
  modelProb: z.number().min(0).max(1),
  marketProb: z.number().min(0).max(1),
  legs: z.array(leg).min(1).max(6),
}).strict()

const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('add'), tickets: z.array(ticket).min(1).max(25) }).strict(),
  z.object({ action: z.literal('settle'), id: z.string().max(40), status: z.enum(['won', 'lost', 'void']), pnl: z.number().min(-10_000_000).max(1_000_000_000), legs: z.array(leg).min(1).max(6) }).strict(),
  z.object({ action: z.literal('remove'), id: z.string().max(40) }).strict(),
  z.object({ action: z.literal('clear') }).strict(),
])

const scanFlag = z.object({
  id: z.string().max(120), cardId: z.string().max(140), league: z.string().max(20), leagueLabel: z.string().max(20), event: z.string().max(160), market: z.string().max(120),
  ticker: z.string().regex(tickerPattern), side: z.enum(['yes', 'no']),
  ask: z.number().min(0).max(1), bid: z.number().min(0).max(1).nullable(), spread: z.number().min(-1).max(1).nullable(),
  estimated_true_prob: z.number().min(0).max(1), benchmark_source: z.string().max(120),
  benchmarks: z.array(z.object({ source: z.string().max(60), prob: z.number().min(0).max(1), url: z.string().url().max(300).nullable(), detail: z.string().max(300) }).strict()).max(4),
  model_prob: z.number().min(0).max(1), edge: z.number().min(-1).max(1), ev_per_dollar: z.number().min(-1).max(1000), ev_per_contract: z.number().min(-1).max(1),
  kelly_fraction: z.number().min(0).max(1), apy: z.number().min(-1e7).max(1e7).nullable(), expires: z.number().nullable(), bias: z.enum(['favourite', 'longshot']).nullable(),
  is_underestimated: z.boolean(), last_scanned_at: z.number(),
}).strict()

const scanInput = z.object({ action: z.literal('save-scan'), scannedAt: z.number().int().positive(), flags: z.array(scanFlag).max(150) }).strict()

async function ensureScans(env: Env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS sports_desk_scans (user_id TEXT PRIMARY KEY, scanned_at INTEGER NOT NULL, flags_json TEXT NOT NULL)').run()
}

/** The signed-in administrator's last odds scan: when it ran and the contracts it flagged. */
async function lastScan(env: Env, userId: string) {
  const row = await env.DB.prepare('SELECT scanned_at, flags_json FROM sports_desk_scans WHERE user_id = ?').bind(userId).first<{ scanned_at: number; flags_json: string }>()
    .catch(error => { if (String(error).includes('no such table')) return null; throw error })
  return row ? { scannedAt: row.scanned_at, flags: parseStored<unknown[]>(row.flags_json, []) } : null
}

async function saveScan(env: Env, userId: string, scannedAt: number, flags: z.infer<typeof scanFlag>[]) {
  await ensureScans(env)
  await env.DB.prepare('INSERT INTO sports_desk_scans (user_id, scanned_at, flags_json) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET scanned_at = excluded.scanned_at, flags_json = excluded.flags_json')
    .bind(userId, scannedAt, JSON.stringify(flags)).run()
}

interface TicketRow {
  id: string
  created_at: number
  source: string
  status: string
  stake: number
  contracts: number
  cost_per_contract: number
  model_prob: number
  market_prob: number
  legs_json: string
  settled_at: number | null
  pnl: number | null
}

async function ensureTable(env: Env) {
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS sports_desk_tickets (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, created_at INTEGER NOT NULL, source TEXT NOT NULL, status TEXT NOT NULL, stake REAL NOT NULL, contracts INTEGER NOT NULL, cost_per_contract REAL NOT NULL, model_prob REAL NOT NULL, market_prob REAL NOT NULL, legs_json TEXT NOT NULL, settled_at INTEGER, pnl REAL)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS sports_desk_tickets_user ON sports_desk_tickets (user_id, created_at)'),
  ])
}

const toTicket = (row: TicketRow) => ({
  id: row.id,
  createdAt: row.created_at,
  source: row.source,
  status: row.status,
  stake: row.stake,
  contracts: row.contracts,
  costPerContract: row.cost_per_contract,
  modelProb: row.model_prob,
  marketProb: row.market_prob,
  legs: parseStored<unknown[]>(row.legs_json, []),
  settledAt: row.settled_at,
  pnl: row.pnl,
})

async function listTickets(env: Env, userId: string) {
  const rows = await env.DB.prepare('SELECT id, created_at, source, status, stake, contracts, cost_per_contract, model_prob, market_prob, legs_json, settled_at, pnl FROM sports_desk_tickets WHERE user_id = ? ORDER BY created_at DESC LIMIT ?')
    .bind(userId, MAX_TICKETS).all<TicketRow>()
    .catch(error => { if (String(error).includes('no such table')) return { results: [] as TicketRow[] }; throw error })
  return rows.results.map(toTicket)
}

async function kalshi(path: string, ttl = 8) {
  const response = await fetch(`${KALSHI_BASE}${path}`, { headers: { Accept: 'application/json' }, cf: { cacheTtl: ttl, cacheEverything: true } } as RequestInit)
  if (response.status === 429) throw new HttpError(429, 'Kalshi is limiting requests right now. Please wait a moment.')
  if (!response.ok) throw new HttpError(502, 'Kalshi market data is unavailable right now.')
  return response.json() as Promise<unknown>
}

const ESPN_CACHE_TTL = 30 * 86400
const sportIds = Object.keys(KALSHI_SERIES) as SportId[]

async function espnFetch(url: string, ttl: number) {
  const response = await fetch(url, { headers: { Accept: 'application/json' }, cf: { cacheTtl: ttl, cacheEverything: true } } as RequestInit)
  if (!response.ok) throw new HttpError(502, 'ESPN data is unavailable right now.')
  return response.json() as Promise<unknown>
}

/** One scoreboard (a day, or a football week), kept in KV once every matchup on it has finished so later loads skip ESPN. */
async function espnBoard(env: Env, sport: SportId, query: { date?: string; week?: number; seasonType?: number }, today: string) {
  const key = `sports-desk/espn/${sport}/${query.date ?? `w${query.seasonType ?? 2}-${query.week}`}`
  const stored = await env.FILES.getWithMetadata<unknown>(key, 'arrayBuffer').catch(() => null)
  const cached = stored?.value ? parseStored<EspnScoreboard | null>(new TextDecoder().decode(stored.value), null) : null
  if (cached) return cached
  const board = parseScoreboard(await espnFetch(espnUrl(sport, query), 20))
  const settled = board.events.length > 0 && board.events.every(event => event.state === 'post') && (query.date ? query.date < today : true)
  const emptyPast = board.events.length === 0 && query.date !== undefined && query.date < today
  if (settled || emptyPast) await env.FILES.put(key, new TextEncoder().encode(JSON.stringify(board)), { expirationTtl: ESPN_CACHE_TTL }).catch(() => undefined)
  return board
}

/** One matchup's ESPN summary (box score, leaders, latest plays), read live while it is on and kept in KV once it has finished. */
async function espnSummary(env: Env, sport: SportId, eventId: string) {
  const key = `sports-desk/espn-summary/${sport}/${eventId}`
  const stored = await env.FILES.getWithMetadata<unknown>(key, 'arrayBuffer').catch(() => null)
  const cached = stored?.value ? parseStored<EspnSummary | null>(new TextDecoder().decode(stored.value), null) : null
  if (cached) return cached
  const summary = parseSummary(await espnFetch(summaryUrl(sport, eventId), 10), eventId)
  if (!summary) throw new HttpError(404, 'ESPN has no detail for that matchup.')
  if (summary.state === 'post') await env.FILES.put(key, new TextEncoder().encode(JSON.stringify(summary)), { expirationTtl: ESPN_CACHE_TTL }).catch(() => undefined)
  return summary
}

const SNAPSHOT_EVERY = 5 * 60_000
const SNAPSHOT_KEEP = 3 * 86_400_000

const RESULT_SERIES = new Set(Object.values(TENNIS_RESULT_SERIES).flat())

/**
 * One month of a Kalshi tennis series' settled match markets, grouped into results (`settledMatches`), paged up to 12,000 markets. A month that has
 * ended never changes, so it is kept in KV.
 */
async function kalshiResults(env: Env, series: string, month: string): Promise<KalshiResult[]> {
  const key = `sports-desk/kalshi-results/v1/${series}/${month}`
  const stored = await env.FILES.get(key, 'text').catch(() => null)
  const cached = stored ? parseStored<KalshiResult[] | null>(stored, null) : null
  if (cached) return cached
  const year = Number(month.slice(0, 4))
  const index = Number(month.slice(4, 6)) - 1
  const from = Date.UTC(year, index, 1) / 1000
  const to = Date.UTC(year, index + 1, 1) / 1000 - 1
  const markets: SettledMarket[] = []
  let cursor = ''
  for (let page = 0; page < 12; page++) {
    const data = await kalshi(`/markets?series_ticker=${series}&status=settled&limit=1000&min_close_ts=${from}&max_close_ts=${to}${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`, 3600) as { markets?: KalshiMarket[]; cursor?: string }
    for (const market of data.markets ?? []) markets.push({ event: String(market.event_ticker ?? ''), side: String(market.yes_sub_title ?? '').slice(0, 80), result: String(market.result ?? ''), competition: competitionOf(market.rules_primary), closes: market.close_time ?? null })
    cursor = typeof data.cursor === 'string' ? data.cursor : ''
    if (!cursor || !(data.markets ?? []).length) break
  }
  const results = settledMatches(markets)
  const current = new Date().toISOString().slice(0, 7).replace('-', '')
  if (month < current) await env.FILES.put(key, JSON.stringify(results), { expirationTtl: 180 * 86400 }).catch(() => undefined)
  return results
}

async function leagueQuotes(env: Env, league: ProLeague) {
  const started = Date.now()
  const replies = await Promise.all(leagueSeries(league).map(async ({ ticker, kind }) => {
    try {
      const quotes = (await openMarkets(kalshi, ticker)).map(market => readQuote(market, ticker)).filter(quote => tickerPattern.test(quote.ticker))
      const hourAgo = await snapshot(env, ticker, quotes)
      return { quotes: quotes.map(quote => ({ ...quote, kind, hourAgo: hourAgo[quote.ticker] ?? null })), error: null }
    } catch (error) {
      return { quotes: [], error: error instanceof HttpError ? error.message : 'Kalshi market data is unavailable right now.' }
    }
  }))
  const errors = [...new Set(replies.flatMap(reply => reply.error ? [reply.error] : []))]
  return { league: league.key, quotes: replies.flatMap(reply => reply.quotes), error: errors[0] ?? null, latency: Date.now() - started, fetchedAt: new Date().toISOString() }
}

async function ensureSnapshots(env: Env) {
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS sports_desk_snapshots (ticker TEXT NOT NULL, series TEXT NOT NULL, at INTEGER NOT NULL, last REAL, PRIMARY KEY (ticker, at))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS sports_desk_snapshots_series ON sports_desk_snapshots (series, at)'),
  ])
}

/** Stores this read's last prices (at most every five minutes per series) and returns each market's last price from 45 to 90 minutes ago. */
async function snapshot(env: Env, series: string, quotes: { ticker: string; last: number | null }[]) {
  const now = Date.now()
  try {
    await ensureSnapshots(env)
    const latest = await env.DB.prepare('SELECT MAX(at) AS at FROM sports_desk_snapshots WHERE series = ?').bind(series).first<{ at: number | null }>()
    if (!latest?.at || now - latest.at >= SNAPSHOT_EVERY) {
      const rows = quotes.filter(quote => quote.last !== null).slice(0, 600)
      const statements = []
      for (let start = 0; start < rows.length; start += 24) {
        const chunk = rows.slice(start, start + 24)
        statements.push(env.DB.prepare(`INSERT OR IGNORE INTO sports_desk_snapshots (ticker, series, at, last) VALUES ${chunk.map(() => '(?, ?, ?, ?)').join(', ')}`).bind(...chunk.flatMap(row => [row.ticker, series, now, row.last])))
      }
      if (Math.random() < 0.05) statements.push(env.DB.prepare('DELETE FROM sports_desk_snapshots WHERE at < ?').bind(now - SNAPSHOT_KEEP))
      if (statements.length) await env.DB.batch(statements)
    }
    const old = await env.DB.prepare('SELECT ticker, last FROM sports_desk_snapshots WHERE series = ? AND at BETWEEN ? AND ? ORDER BY at ASC').bind(series, now - 90 * 60_000, now - 45 * 60_000).all<{ ticker: string; last: number | null }>()
    const hourAgo: Record<string, number> = {}
    for (const row of old.results) if (row.last !== null && hourAgo[row.ticker] === undefined) hourAgo[row.ticker] = row.last
    return hourAgo
  } catch {
    return {}
  }
}

/**
 * Match files with serve and return statistics from Jeff Sackmann's public tennis data (the data behind Tennis Abstract, CC BY-NC-SA 4.0), with
 * TennisMyLife's copy in the same columns as a second source for the men. Only these fixed files can be read.
 */
const TENNIS_SOURCES: Record<string, (year: number) => string> = {
  'sackmann-atp': year => `https://raw.githubusercontent.com/JeffSackmann/tennis_atp/master/atp_matches_${year}.csv`,
  'sackmann-atp-chall': year => `https://raw.githubusercontent.com/JeffSackmann/tennis_atp/master/atp_matches_qual_chall_${year}.csv`,
  'sackmann-wta': year => `https://raw.githubusercontent.com/JeffSackmann/tennis_wta/master/wta_matches_${year}.csv`,
  'tml-atp': year => `https://raw.githubusercontent.com/Tennismylife/TML-Database/master/${year}.csv`,
}

/** Passes one source file through unchanged (the page parses it), cached at the edge for six hours. */
async function tennisSource(key: string, year: number) {
  const response = await fetch(TENNIS_SOURCES[key](year), { headers: { Accept: 'text/csv, text/plain' }, cf: { cacheTtl: 6 * 3600, cacheEverything: true } } as RequestInit)
  if (response.status === 404) throw new HttpError(404, 'That source has no file for this year yet.')
  if (!response.ok || !response.body) throw new HttpError(502, 'The tennis statistics source is unavailable right now.')
  return new Response(response.body, { headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Cache-Control': 'private, max-age=3600', 'X-Content-Type-Options': 'nosniff' } })
}

/** One analyzer-only ESPN board (soccer or tennis) for a day, kept in KV once everything on it has finished. */
async function proBoard(env: Env, league: string, date: string, today: string) {
  // v2: tennis boards cached before the best-of fix said best of five for every ATP match.
  const key = `sports-desk/pro/${league === 'ATP' || league === 'WTA' ? 'v2/' : ''}${league}/${date}`
  const stored = await env.FILES.getWithMetadata<unknown>(key, 'arrayBuffer').catch(() => null)
  const tennis = league === 'ATP' || league === 'WTA'
  type Board = { events: EspnScoreboard['events'] } | { matches: TennisMatch[] }
  const cached = stored?.value ? parseStored<Board | null>(new TextDecoder().decode(stored.value), null) : null
  if (cached) return cached
  const raw = await espnFetch(espnPathUrl(EXTRA_ESPN_PATHS[league], date), 20)
  const board: Board = tennis ? { matches: parseTennisScoreboard(raw, league as 'ATP' | 'WTA') } : { events: parseScoreboard(raw).events }
  const items: { state: string }[] = 'matches' in board ? board.matches : board.events
  if (date < today && items.every(item => item.state === 'post')) await env.FILES.put(key, new TextEncoder().encode(JSON.stringify(board)), { expirationTtl: ESPN_CACHE_TTL }).catch(() => undefined)
  return board
}

/** Temperature, wind and rain at a venue's city for the hour nearest the start, from Open-Meteo (no key). */
async function weather(city: string, region: string, at: number) {
  const geo = await fetch(`https://geocoding-api.open-meteo.com/v1/search?name=${encodeURIComponent(city)}&count=5&language=en&format=json`, { cf: { cacheTtl: 30 * 86400, cacheEverything: true } } as RequestInit)
  if (!geo.ok) throw new HttpError(502, 'The weather service is unavailable right now.')
  const places = ((await geo.json()) as { results?: { latitude: number; longitude: number; admin1?: string; country_code?: string; country?: string }[] }).results ?? []
  const wanted = region.toLowerCase()
  const place = places.find(item => wanted && (item.admin1?.toLowerCase() === wanted || item.country?.toLowerCase() === wanted)) ?? places.find(item => item.country_code === 'US') ?? places[0]
  if (!place) throw new HttpError(404, 'That city was not found.')
  const forecast = await fetch(`https://api.open-meteo.com/v1/forecast?latitude=${place.latitude.toFixed(3)}&longitude=${place.longitude.toFixed(3)}&hourly=temperature_2m,wind_speed_10m,precipitation&temperature_unit=fahrenheit&wind_speed_unit=mph&timezone=UTC&forecast_days=7`, { cf: { cacheTtl: 1800, cacheEverything: true } } as RequestInit)
  if (!forecast.ok) throw new HttpError(502, 'The weather service is unavailable right now.')
  const hourly = ((await forecast.json()) as { hourly?: { time: string[]; temperature_2m: number[]; wind_speed_10m: number[]; precipitation: number[] } }).hourly
  if (!hourly?.time?.length) throw new HttpError(502, 'The weather service had no forecast.')
  let best = 0
  for (let index = 0; index < hourly.time.length; index++) if (Math.abs(Date.parse(`${hourly.time[index]}Z`) - at) < Math.abs(Date.parse(`${hourly.time[best]}Z`) - at)) best = index
  return { tempF: hourly.temperature_2m[best] ?? 60, windMph: hourly.wind_speed_10m[best] ?? 0, precipMm: hourly.precipitation[best] ?? 0, hour: hourly.time[best] }
}

/**
 * GET (admin) `?espn=<sport>&dates=YYYYMMDD,…` (up to 16 days) or `&weeks=1,2,…&seasontype=2` returns ESPN scoreboards, finished ones cached in KV;
 * `?injuries=<sport>` returns ESPN's league injury report; `?summary=<sport>&event=<ESPN id>` returns one matchup's box score, leaders and latest plays. `?tickets=1` lists the signed-in administrator's paper tickets; `?kalshi=<sport>` lists that sport's open Kalshi winner markets and
 * `?book=<ticker>` returns one market's order book, both read from Kalshi's public market data with no key. For the Kalshi Pro Analyzer: `?quotes=<league>` returns the open
 * markets of every series the league names, with both sides' quotes, strikes and the price about an hour ago (from D1 `sports_desk_snapshots`), in one request, `?live=<league>` returns Kalshi's live scoreboard for the league's matchups, `?history=<tickers>&range=6h|1d|1w|1m|all`
 * returns Kalshi's price history for up to four markets, `?market=<ticker>` one market's settlement rules and times, `?polymarket=<slugs>` Polymarket's moneylines
 * for those event slugs, `?scan=1` the administrator's last odds scan (saved with POST `save-scan`), `?pro=<league>&dates=…`
 * reads soccer or tennis scoreboards from ESPN, `?tennisdata=<source>&year=YYYY` passes through one tennis match file with serve statistics
 * (Jeff Sackmann's data or TennisMyLife's copy), and `?weather=<city>&region=…&at=<ISO time>` reads Open-Meteo. POST (admin, same origin) `add`, `settle`,
 * `remove` or `clear` paper tickets, or `save-scan` the analyzer's odds scan. No route here places, changes or cancels an order on Kalshi.
 */
export async function sportsDesk(request: Request, env: Env) {
  const user = await requireUser(request, env, 'Sign in as an administrator to use the sports desk.')
  if (!user.isAdmin) throw new HttpError(403, 'Administrator access required.')
  const url = new URL(request.url)
  if (request.method === 'GET') {
    if (url.searchParams.has('tickets')) return json({ tickets: await listTickets(env, user.id) })
    const sport = url.searchParams.get('kalshi')
    if (sport) {
      if (!(sport in KALSHI_SERIES)) throw new HttpError(400, 'Choose a sport.')
      const started = Date.now()
      const data = await kalshi(`/markets?series_ticker=${KALSHI_SERIES[sport as SportId]}&status=open&limit=80`) as { markets?: KalshiMarket[] }
      const markets = (data.markets ?? []).map(readMarket).filter(market => tickerPattern.test(market.ticker))
      return json({ sport, series: KALSHI_SERIES[sport as SportId], markets, latency: Date.now() - started, fetchedAt: new Date().toISOString() })
    }
    const espnSport = url.searchParams.get('espn')
    if (espnSport) {
      if (!sportIds.includes(espnSport as SportId)) throw new HttpError(400, 'Choose a sport.')
      const today = easternDay(Date.now())
      const dates = (url.searchParams.get('dates') ?? '').split(',').filter(value => /^\d{8}$/.test(value)).slice(0, 16)
      const weeks = (url.searchParams.get('weeks') ?? '').split(',').map(Number).filter(value => Number.isInteger(value) && value >= 1 && value <= 20).slice(0, 18)
      const seasonType = Number(url.searchParams.get('seasontype') ?? '2')
      const queries = dates.length ? dates.map(date => ({ date })) : weeks.length ? weeks.map(week => ({ week, seasonType: seasonType === 3 ? 3 : 2 })) : [{}]
      const started = Date.now()
      const boards = await Promise.all(queries.map(async query => ({ ...query, board: await espnBoard(env, espnSport as SportId, query, today) })))
      return json({ sport: espnSport, today, boards, latency: Date.now() - started })
    }
    const quoteLeague = url.searchParams.get('quotes')
    if (quoteLeague) {
      const league = LEAGUE_BY_KEY[quoteLeague]
      if (!league) throw new HttpError(400, 'Choose a league.')
      return json(await leagueQuotes(env, league))
    }
    const liveLeague = url.searchParams.get('live')
    if (liveLeague) {
      const league = LEAGUE_BY_KEY[liveLeague]
      if (!league) throw new HttpError(400, 'Choose a league.')
      const started = Date.now()
      return json({ league: league.key, live: await readKalshiLive(kalshi, league), latency: Date.now() - started, fetchedAt: new Date().toISOString() })
    }
    const historyTickers = url.searchParams.get('history')
    if (historyTickers) {
      const tickers = [...new Set(historyTickers.split(','))].filter(ticker => tickerPattern.test(ticker)).slice(0, 4)
      if (!tickers.length) throw new HttpError(400, 'Give one to four market tickers.')
      return json(await readPriceHistory(kalshi, tickers, url.searchParams.get('range') ?? '1d'))
    }
    const slugs = url.searchParams.get('polymarket')
    if (slugs !== null) {
      const list = [...new Set(slugs.split(','))].filter(slug => /^[a-z0-9-]{8,80}$/.test(slug)).slice(0, 40)
      if (!list.length) return json({ lines: {}, fetchedAt: new Date().toISOString() })
      const response = await fetch(`https://gamma-api.polymarket.com/events?${list.map(slug => `slug=${encodeURIComponent(slug)}`).join('&')}`, { headers: { Accept: 'application/json' }, cf: { cacheTtl: 30, cacheEverything: true } } as RequestInit).catch(() => null)
      if (!response?.ok) return json({ lines: {}, error: 'Polymarket is unavailable right now.', fetchedAt: new Date().toISOString() })
      return json({ lines: readPolymarket(await response.json().catch(() => [])), fetchedAt: new Date().toISOString() })
    }
    const marketTicker = url.searchParams.get('market')
    if (marketTicker) {
      if (!tickerPattern.test(marketTicker)) throw new HttpError(400, 'That market ticker is not valid.')
      const data = await kalshi(`/markets/${encodeURIComponent(marketTicker)}`, 300) as { market?: KalshiMarket & { rules_secondary?: string; open_time?: string; latest_expiration_time?: string; early_close_condition?: string } }
      const market = data.market ?? {}
      return json({
        ticker: marketTicker,
        rules: String(market.rules_primary ?? '').slice(0, 1200),
        rulesMore: String(market.rules_secondary ?? '').slice(0, 2000),
        earlyClose: String(market.early_close_condition ?? '').slice(0, 300),
        opens: market.open_time ?? null, closes: market.close_time ?? null, expires: market.expected_expiration_time ?? null, latest: market.latest_expiration_time ?? null,
      })
    }
    if (url.searchParams.has('scan')) return json({ scan: await lastScan(env, user.id) })
    const resultSeries = url.searchParams.get('kalshiresults')
    if (resultSeries) {
      const month = url.searchParams.get('month') ?? ''
      if (!RESULT_SERIES.has(resultSeries) || !/^20\d{2}(0[1-9]|1[0-2])$/.test(month)) throw new HttpError(400, 'Choose a tennis series and month.')
      return json({ series: resultSeries, month, results: await kalshiResults(env, resultSeries, month) })
    }
    const proLeague = url.searchParams.get('pro')
    if (proLeague) {
      if (!(proLeague in EXTRA_ESPN_PATHS)) throw new HttpError(400, 'Choose a league.')
      const today = easternDay(Date.now())
      const dates = (url.searchParams.get('dates') ?? today).split(',').filter(value => /^\d{8}$/.test(value)).slice(0, 14)
      const started = Date.now()
      const boards = await Promise.all(dates.map(async date => ({ date, board: await proBoard(env, proLeague, date, today).catch(() => null) })))
      return json({ league: proLeague, today, boards, latency: Date.now() - started })
    }
    const source = url.searchParams.get('tennisdata')
    if (source) {
      const year = Number(url.searchParams.get('year'))
      if (!(source in TENNIS_SOURCES) || !Number.isInteger(year) || year < 2015 || year > new Date().getUTCFullYear() + 1) throw new HttpError(400, 'Choose a tennis source and year.')
      return tennisSource(source, year)
    }
    const city = url.searchParams.get('weather')
    if (city) {
      const region = (url.searchParams.get('region') ?? '').slice(0, 40)
      const at = Date.parse(url.searchParams.get('at') ?? '')
      if (city.length > 60 || !Number.isFinite(at)) throw new HttpError(400, 'Give a city and a start time.')
      return json({ weather: await weather(city, region, at) })
    }
    const summarySport = url.searchParams.get('summary')
    if (summarySport) {
      if (!sportIds.includes(summarySport as SportId)) throw new HttpError(400, 'Choose a sport.')
      const eventId = url.searchParams.get('event') ?? ''
      if (!/^\d{1,14}$/.test(eventId)) throw new HttpError(400, 'That matchup id is not valid.')
      const started = Date.now()
      const summary = await espnSummary(env, summarySport as SportId, eventId)
      return json({ sport: summarySport, summary, latency: Date.now() - started, fetchedAt: new Date().toISOString() })
    }
    const injurySport = url.searchParams.get('injuries')
    if (injurySport) {
      if (!sportIds.includes(injurySport as SportId)) throw new HttpError(400, 'Choose a sport.')
      const raw = await espnFetch(injuriesUrl(injurySport as SportId), 600).catch(() => ({}))
      return json({ sport: injurySport, injuries: parseInjuries(raw).slice(0, 1500) })
    }
    const ticker = url.searchParams.get('book')
    if (ticker) {
      if (!tickerPattern.test(ticker)) throw new HttpError(400, 'That market ticker is not valid.')
      const started = Date.now()
      const data = await kalshi(`/markets/${encodeURIComponent(ticker)}/orderbook?depth=25`)
      return json({ ticker, book: parseKalshiBook(data), latency: Date.now() - started, fetchedAt: new Date().toISOString() })
    }
    throw new HttpError(400, 'Nothing was asked for.')
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  requireSameOrigin(request)
  const raw = await readJson(request, 400_000)
  if (raw && typeof raw === 'object' && (raw as { action?: unknown }).action === 'save-scan') {
    const scan = scanInput.parse(raw)
    await saveScan(env, user.id, scan.scannedAt, scan.flags)
    return json({ scan: await lastScan(env, user.id) })
  }
  const body = input.parse(raw)
  await ensureTable(env)
  if (body.action === 'add') {
    const now = Date.now()
    const existing = await env.DB.prepare('SELECT COUNT(*) AS count FROM sports_desk_tickets WHERE user_id = ?').bind(user.id).first<{ count: number }>()
    if ((existing?.count ?? 0) + body.tickets.length > MAX_TICKETS) throw new HttpError(409, `The blotter holds ${MAX_TICKETS} tickets. Clear settled tickets first.`)
    await env.DB.batch(body.tickets.map((item, position) => env.DB.prepare('INSERT OR IGNORE INTO sports_desk_tickets (id, user_id, created_at, source, status, stake, contracts, cost_per_contract, model_prob, market_prob, legs_json) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .bind(item.id, user.id, now + position, item.source, 'open', item.stake, item.contracts, item.costPerContract, item.modelProb, item.marketProb, JSON.stringify(item.legs))))
  } else if (body.action === 'settle') {
    await env.DB.prepare("UPDATE sports_desk_tickets SET status = ?, pnl = ?, legs_json = ?, settled_at = ? WHERE id = ? AND user_id = ? AND status = 'open'")
      .bind(body.status, body.pnl, JSON.stringify(body.legs), Date.now(), body.id, user.id).run()
  } else if (body.action === 'remove') {
    await env.DB.prepare('DELETE FROM sports_desk_tickets WHERE id = ? AND user_id = ?').bind(body.id, user.id).run()
  } else {
    await env.DB.prepare("DELETE FROM sports_desk_tickets WHERE user_id = ? AND status != 'open'").bind(user.id).run()
  }
  return json({ tickets: await listTickets(env, user.id) })
}
