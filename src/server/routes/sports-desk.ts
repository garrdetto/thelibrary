import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http.js'
import { requireUser } from '../auth.js'
import { easternDay, espnPathUrl, espnUrl, injuriesUrl, parseInjuries, parseScoreboard, parseSummary, summaryUrl, type EspnScoreboard, type EspnSummary } from '../../lib/sports-desk/espn'
import { EXTRA_ESPN_PATHS } from '../../lib/sports-desk/fair/leagues'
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

const num = (value: unknown) => {
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

const seriesPattern = /^KX[A-Z0-9]{2,40}$/
const SNAPSHOT_EVERY = 5 * 60_000
const SNAPSHOT_KEEP = 3 * 86_400_000

/** Both sides' quotes, the strike and the 24-hour reference price, for the analyzer. */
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

function readQuote(market: KalshiMarket, series: string) {
  const base = readMarket(market)
  const strike = (value: unknown) => typeof value === 'number' && Number.isFinite(value) ? value : null
  return {
    ...base,
    series,
    noBid: num(market.no_bid_dollars),
    noAsk: num(market.no_ask_dollars),
    previous: num(market.previous_price_dollars),
    expires: typeof market.expected_expiration_time === 'string' ? market.expected_expiration_time.slice(0, 40) : null,
    starts: typeof market.occurrence_datetime === 'string' ? market.occurrence_datetime.slice(0, 40) : null,
    strikeType: typeof market.strike_type === 'string' ? market.strike_type.slice(0, 24) : null,
    competition: competitionOf(market.rules_primary),
    floor: strike(market.floor_strike),
    cap: strike(market.cap_strike),
  }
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

interface KalshiMarket {
  result?: string
  occurrence_datetime?: string
  expected_expiration_time?: string
  rules_primary?: string
  no_bid_dollars?: string
  no_ask_dollars?: string
  previous_price_dollars?: string
  strike_type?: string
  floor_strike?: number
  cap_strike?: number
  ticker?: string
  event_ticker?: string
  title?: string
  yes_sub_title?: string
  close_time?: string
  status?: string
  yes_bid_dollars?: string
  yes_ask_dollars?: string
  last_price_dollars?: string
  volume_fp?: string
  volume_24h_fp?: string
  open_interest_fp?: string
  yes_bid?: number
  yes_ask?: number
  last_price?: number
  volume?: number
}

function readMarket(market: KalshiMarket) {
  const cents = (dollars: string | undefined, legacy: number | undefined) => dollars !== undefined ? num(dollars) : legacy !== undefined ? legacy / 100 : null
  return {
    ticker: String(market.ticker ?? ''),
    event: String(market.event_ticker ?? ''),
    title: String(market.title ?? '').slice(0, 140),
    side: String(market.yes_sub_title ?? '').slice(0, 80),
    closes: market.close_time ?? null,
    yesBid: cents(market.yes_bid_dollars, market.yes_bid),
    yesAsk: cents(market.yes_ask_dollars, market.yes_ask),
    last: cents(market.last_price_dollars, market.last_price),
    volume: num(market.volume_fp) ?? market.volume ?? 0,
    volume24h: num(market.volume_24h_fp) ?? 0,
    openInterest: num(market.open_interest_fp) ?? 0,
  }
}

/**
 * GET (admin) `?espn=<sport>&dates=YYYYMMDD,…` (up to 16 days) or `&weeks=1,2,…&seasontype=2` returns ESPN scoreboards, finished ones cached in KV;
 * `?injuries=<sport>` returns ESPN's league injury report; `?summary=<sport>&event=<ESPN id>` returns one matchup's box score, leaders and latest plays. `?tickets=1` lists the signed-in administrator's paper tickets; `?kalshi=<sport>` lists that sport's open Kalshi winner markets and
 * `?book=<ticker>` returns one market's order book, both read from Kalshi's public market data with no key. For the Kalshi Pro Analyzer: `?series=1` lists Kalshi's sports series,
 * `?markets=<series>` returns its open markets with both sides' quotes, strikes and the price about an hour ago (from D1 `sports_desk_snapshots`), `?pro=<league>&dates=…`
 * reads soccer or tennis scoreboards from ESPN, `?tennisdata=<source>&year=YYYY` passes through one tennis match file with serve statistics
 * (Jeff Sackmann's data or TennisMyLife's copy), and `?weather=<city>&region=…&at=<ISO time>` reads Open-Meteo. POST (admin, same origin) `add`, `settle`,
 * `remove` or `clear` paper tickets. No route here places, changes or cancels an order on Kalshi.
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
    if (url.searchParams.has('series')) {
      const data = await kalshi('/series?category=Sports', 3600) as { series?: { ticker?: string; title?: string; tags?: unknown }[] }
      const series = (data.series ?? []).map(item => ({ ticker: String(item.ticker ?? ''), title: String(item.title ?? '').slice(0, 120), tags: Array.isArray(item.tags) ? item.tags.map(String).slice(0, 8) : [] })).filter(item => seriesPattern.test(item.ticker))
      return json({ series, fetchedAt: new Date().toISOString() })
    }
    const seriesTicker = url.searchParams.get('markets')
    if (seriesTicker) {
      if (!seriesPattern.test(seriesTicker)) throw new HttpError(400, 'That series ticker is not valid.')
      const started = Date.now()
      const data = await kalshi(`/markets?series_ticker=${seriesTicker}&status=open&limit=500`) as { markets?: KalshiMarket[] }
      const quotes = (data.markets ?? []).map(market => readQuote(market, seriesTicker)).filter(quote => tickerPattern.test(quote.ticker))
      const hourAgo = await snapshot(env, seriesTicker, quotes)
      return json({ series: seriesTicker, quotes: quotes.map(quote => ({ ...quote, hourAgo: hourAgo[quote.ticker] ?? null })), latency: Date.now() - started, fetchedAt: new Date().toISOString() })
    }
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
  const body = input.parse(await readJson(request, 120_000))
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
