import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http.js'
import { requireUser } from '../auth.js'
import { easternDay, espnUrl, injuriesUrl, parseInjuries, parseScoreboard, parseSummary, summaryUrl, type EspnScoreboard, type EspnSummary } from '../../lib/sports-desk/espn'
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

async function kalshi(path: string) {
  const response = await fetch(`${KALSHI_BASE}${path}`, { headers: { Accept: 'application/json' }, cf: { cacheTtl: 8, cacheEverything: true } } as RequestInit)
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

interface KalshiMarket {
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
 * `?book=<ticker>` returns one market's order book, both read from Kalshi's public market data with no key. POST (admin, same origin) `add`, `settle`,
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
