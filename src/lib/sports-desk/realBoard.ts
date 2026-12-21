import { fetchKalshiBook, fetchKalshiMarkets, type KalshiMarketRow } from './client'
import { ESPN_LEAGUES, easternDay, shiftDay, type EspnEvent, type EspnInjury, type EspnScoreboard, type EspnSummary } from './espn'
import { hashSeed } from './math'
import { buildRealBook, matchKalshi, type RealBook } from './real'
import type { OrderBook, SportId } from './types'

interface BoardsReply { today: string; boards: { date?: string; week?: number; board: EspnScoreboard }[]; latency: number }

async function get<T>(query: string): Promise<T> {
  const response = await fetch(`/api/sports-desk${query}`, { credentials: 'same-origin' })
  const body = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(body.error ?? 'The sports desk is unavailable right now.')
  return body
}

const espnBoards = (sport: SportId, params: string) => get<BoardsReply>(`?espn=${sport}${params}`)
const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, index * size + size))

export interface RealSport {
  sport: SportId
  book: RealBook
  slate: EspnEvent[]
  /** Finished results in the window, for the analyzer's scoring model. */
  history: EspnEvent[]
  injuries: EspnInjury[]
  markets: KalshiMarketRow[]
  marketError: string | null
  latency: number
  footballWeek: { week: number; seasonType: number } | null
}

/** Today's matchups, plus late ones from the day before that are still in play or finished today. */
function slateFrom(events: EspnEvent[], today: string) {
  const yesterday = shiftDay(today, -1)
  return events.filter(event => {
    const day = easternDay(Date.parse(event.date))
    if (day === today) return true
    return day === yesterday && event.state !== 'pre' && (event.state === 'in' || Date.now() - Date.parse(event.date) < 8 * 3_600_000)
  })
}

function dedupe(events: EspnEvent[]) {
  return [...new Map(events.map(event => [event.id, event])).values()]
}

/** Reads a season window of ESPN results for one sport, its injury report and its open Kalshi markets, then trains that sport's real model. */
export async function loadRealSport(sport: SportId, now: number, onProgress?: (share: number) => void): Promise<RealSport> {
  const league = ESPN_LEAGUES[sport]
  const today = easternDay(now)
  const started = performance.now()
  let history: EspnEvent[] = []
  let slate: EspnEvent[] = []
  let footballWeek: RealSport['footballWeek'] = null
  if (league.football) {
    const current = await espnBoards(sport, '')
    const board = current.boards[0]?.board
    const week = board?.week ?? 1
    const seasonType = board?.seasonType ?? 2
    footballWeek = { week, seasonType }
    const regular = seasonType === 3 ? Array.from({ length: sport === 'NFL' ? 18 : 16 }, (_, index) => index + 1) : Array.from({ length: Math.max(week - 1, 0) }, (_, index) => index + 1)
    const requests = [
      ...chunks(regular, 9).map(weeks => `&weeks=${weeks.join(',')}&seasontype=2`),
      ...(seasonType === 3 && week > 1 ? [`&weeks=${Array.from({ length: week - 1 }, (_, index) => index + 1).join(',')}&seasontype=3`] : []),
    ]
    let done = 0
    for (const request of requests) {
      const reply = await espnBoards(sport, request)
      history.push(...reply.boards.flatMap(item => item.board.events))
      onProgress?.(++done / (requests.length + 2))
    }
    const events = board?.events ?? []
    history.push(...events.filter(event => event.state === 'post'))
    slate = events
  } else {
    const days = Array.from({ length: league.historyDays + 1 }, (_, index) => shiftDay(today, index - league.historyDays))
    const groups = chunks(days, 14)
    let done = 0
    for (const group of groups) {
      const reply = await espnBoards(sport, `&dates=${group.join(',')}`)
      history.push(...reply.boards.flatMap(item => item.board.events))
      onProgress?.(++done / (groups.length + 2))
    }
    slate = slateFrom(history, today)
  }
  history = dedupe(history)
  const [injuries, kalshi] = await Promise.all([
    get<{ injuries: EspnInjury[] }>(`?injuries=${sport}`).then(reply => reply.injuries).catch(() => [] as EspnInjury[]),
    fetchKalshiMarkets(sport).then(reply => ({ markets: reply.markets, error: null as string | null })).catch(error => ({ markets: [] as KalshiMarketRow[], error: error instanceof Error ? error.message : 'Kalshi market data is unavailable right now.' })),
  ])
  onProgress?.(1)
  const book = buildRealBook(sport, history.filter(event => event.state === 'post'), injuries, hashSeed(`real:${sport}:${today}`))
  const finished = history.filter(event => event.state === 'post')
  return { sport, book, slate: dedupe(slate), history: finished, injuries, markets: kalshi.markets, marketError: kalshi.error, latency: Math.round(performance.now() - started), footballWeek }
}

/** Re-reads today's ESPN scoreboard for live scores and status. */
export async function refreshSlate(real: RealSport, now: number): Promise<EspnEvent[]> {
  const today = easternDay(now)
  if (ESPN_LEAGUES[real.sport].football) {
    const reply = await espnBoards(real.sport, '')
    return reply.boards[0]?.board.events ?? real.slate
  }
  const reply = await espnBoards(real.sport, `&dates=${shiftDay(today, -1)},${today}`)
  return slateFrom(dedupe(reply.boards.flatMap(item => item.board.events)), today)
}

/** Reads the Kalshi order book of every matched open matchup, four at a time. */
export async function refreshBooks(sports: RealSport[], previous: Record<string, OrderBook>): Promise<{ books: Record<string, OrderBook>; latency: number | null }> {
  const tickers = sports.flatMap(real => real.slate.filter(event => event.state !== 'post').map(event => matchKalshi(event, real.markets)?.ticker).filter((ticker): ticker is string => Boolean(ticker)))
  const books = { ...previous }
  let latency: number | null = null
  for (const group of chunks([...new Set(tickers)], 4)) {
    const replies = await Promise.all(group.map(ticker => fetchKalshiBook(ticker).then(reply => ({ ticker, reply })).catch(() => null)))
    for (const item of replies) {
      if (!item) continue
      books[item.ticker] = item.reply.book
      latency = item.reply.latency
    }
  }
  return { books, latency }
}

/** One matchup's live box score, leaders and latest plays from ESPN's summary feed. */
export async function fetchSummary(sport: SportId, eventId: string) {
  return get<{ summary: EspnSummary; latency: number; fetchedAt: string }>(`?summary=${sport}&event=${encodeURIComponent(eventId)}`)
}
