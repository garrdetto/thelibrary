import type { EspnEvent } from '../espn'
import { easternDay, shiftDay } from '../espn'
import { homeProbability } from '../market'
import { buildRealDesk } from '../real'
import { loadRealSport } from '../realBoard'
import type { BoardInput, FairBoard, TeamLeagueInput, TennisLeagueInput, WeatherReading } from './board'
import { buildFairBoard } from './board'
import type { OrderBook } from '../types'
import { leagueSeries, type ProLeague } from './leagues'
import type { PolymarketLine, ScanFlag } from './benchmarks'
import type { KalshiLive } from './live'
import { resultsToMatches, TENNIS_RESULT_SERIES, type KalshiQuote, type KalshiResult, type MarketKind } from './markets'
import { mergeMatches, parseSackmannCsv, type TennisMatch, type Tour } from './tennis'

async function get<T>(query: string): Promise<T> {
  const response = await fetch(`/api/sports-desk${query}`, { credentials: 'same-origin' })
  const body = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(body.error ?? 'The analyzer could not read its data right now.')
  return body
}

const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, index * size + size))

/** Every open Kalshi market of a league's named series (winners, totals, spreads; tennis winners and total games), in one request. */
export async function leagueQuotes(league: ProLeague) {
  const reply = await get<{ quotes: (KalshiQuote & { kind: MarketKind })[]; error: string | null; latency: number; fetchedAt: string }>(`?quotes=${encodeURIComponent(league.key)}`)
  return { quotes: reply.quotes.map(quote => ({ quote, kind: quote.kind })), series: leagueSeries(league).map(item => item.ticker), latency: reply.latency, error: reply.error }
}

/** Kalshi's live scoreboard for a league's matchups. */
export const fetchLive = (league: ProLeague) => get<{ live: KalshiLive[]; latency: number; fetchedAt: string }>(`?live=${encodeURIComponent(league.key)}`).then(reply => reply.live)

export type HistoryRange = '6h' | '1d' | '1w' | '1m' | 'all'

/** Kalshi's price history for up to four markets, as [unix seconds, price, volume] points. */
export const fetchHistory = (tickers: string[], range: HistoryRange) => get<{ range: HistoryRange; series: Record<string, [number, number, number][]>; fetchedAt: string }>(`?history=${tickers.slice(0, 4).map(encodeURIComponent).join(',')}&range=${range}`)

/** Polymarket's moneylines for these event slugs (an empty map when Polymarket is unavailable). */
export const fetchPolymarket = (slugs: string[]) => slugs.length
  ? get<{ lines: Record<string, PolymarketLine>; error?: string }>(`?polymarket=${slugs.slice(0, 40).map(encodeURIComponent).join(',')}`).then(reply => reply.lines).catch(() => ({} as Record<string, PolymarketLine>))
  : Promise.resolve({} as Record<string, PolymarketLine>)

/** One market's settlement rules and times. */
export const fetchRules = (ticker: string) => get<{ ticker: string; rules: string; rulesMore: string; earlyClose: string; opens: string | null; closes: string | null; expires: string | null; latest: string | null }>(`?market=${encodeURIComponent(ticker)}`)

export interface SavedScan { scannedAt: number; flags: ScanFlag[] }

/** The administrator's last saved odds scan, if any. */
export const loadScan = () => get<{ scan: SavedScan | null }>('?scan=1').then(reply => reply.scan).catch(() => null)

/** Saves this scan's underestimated contracts (up to 150) so they show again after a reload. */
export async function saveScan(scannedAt: number, flags: ScanFlag[]) {
  const response = await fetch('/api/sports-desk', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'save-scan', scannedAt, flags: flags.filter(flag => flag.is_underestimated).slice(0, 150) }) })
  if (!response.ok) throw new Error('The scan could not be saved.')
}

/** One market's order book, both sides, from Kalshi's public data. */
export const fetchBook = (ticker: string) => get<{ ticker: string; book: OrderBook; latency: number; fetchedAt: string }>(`?book=${encodeURIComponent(ticker)}`)

async function proDays(league: string, days: string[]) {
  const boards: { date: string; board: { events?: EspnEvent[]; matches?: TennisMatch[] } | null }[] = []
  for (const group of chunks(days, 14)) {
    const reply = await get<{ boards: typeof boards }>(`?pro=${league}&dates=${group.join(',')}`)
    boards.push(...reply.boards)
  }
  return boards
}

/**
 * Jeff Sackmann's tennis_atp and tennis_wta repositories are gone from GitHub (404 since late 2026) and TennisMyLife's GitHub copy stopped at
 * 17 January 2026, so serve statistics are thin; the ratings lean on a year of ESPN results instead (see `tennisHistoryDays`).
 */
const STATS_SOURCES: Record<Tour, string[][]> = {
  ATP: [['tml-atp']],
  WTA: [],
}
const SOURCE_NAMES: Record<string, string> = {
  'sackmann-atp': "Jeff Sackmann's tennis data (Tennis Abstract), CC BY-NC-SA 4.0",
  'sackmann-wta': "Jeff Sackmann's tennis data (Tennis Abstract), CC BY-NC-SA 4.0",
  'tml-atp': 'TennisMyLife database (Sackmann format)',
}

async function readSource(key: string, year: number) {
  const response = await fetch(`/api/sports-desk?tennisdata=${key}&year=${year}`, { credentials: 'same-origin' })
  if (!response.ok) return null
  return response.text()
}

/**
 * The last 400 days of finished matches with serve statistics, from TennisMyLife's Sackmann-format files for the men (none is public for the women
 * any more). Parsed off the page's main thread.
 */
export async function tennisStats(tour: Tour, now: number): Promise<{ matches: TennisMatch[]; source: string | null; error: string | null }> {
  const year = new Date(now).getUTCFullYear()
  const cutoff = now - 400 * 86_400_000
  for (const group of STATS_SOURCES[tour]) {
    const texts = (await Promise.all([year - 1, year].flatMap(season => group.map(key => readSource(key, season).catch(() => null))))).filter((text): text is string => Boolean(text))
    if (!texts.length) continue
    const matches = (await parseTennis(texts, tour)).filter(match => match.at >= cutoff)
    const thisYear = matches.filter(match => new Date(match.at).getUTCFullYear() === year).length
    if (matches.length && (thisYear > 50 || group === STATS_SOURCES[tour][STATS_SOURCES[tour].length - 1])) return { matches, source: SOURCE_NAMES[group[0]] ?? group[0], error: null }
  }
  return { matches: [], source: null, error: tour === 'WTA' ? null : 'The TennisMyLife statistics file could not be read, so the men use a year of ESPN results without serve stats.' }
}

/** This month and the four before it, as YYYYMM. */
export function resultMonths(now: number) {
  const date = new Date(now)
  return Array.from({ length: 5 }, (_, back) => {
    const month = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() - back, 1))
    return `${month.getUTCFullYear()}${String(month.getUTCMonth() + 1).padStart(2, '0')}`
  })
}

/**
 * Kalshi's own settled singles matches for a tour over five months (tour, Challenger and ITF), as finished matches without a score. ESPN has no
 * Challenger or ITF results, and Sofascore refuses automated reads, so these are what rate the players on most of Kalshi's tennis board.
 */
export async function kalshiTennisResults(tour: Tour, now: number) {
  const requests = TENNIS_RESULT_SERIES[tour].flatMap(series => resultMonths(now).map(month => ({ series, month })))
  const results: KalshiResult[] = []
  for (const group of chunks(requests, 4)) {
    const replies = await Promise.all(group.map(({ series, month }) => get<{ results: KalshiResult[] }>(`?kalshiresults=${series}&month=${month}`).catch(() => ({ results: [] }))))
    for (const reply of replies) results.push(...reply.results)
  }
  return resultsToMatches(results, tour)
}

/** The Next Gen finals play sets to four games, which would skew the game-share ratings. */
const SHORT_SETS = /next gen/i

/**
 * One day every six days over the year before the recent window. ESPN's tennis scoreboard for a day returns every match of each tournament running
 * that day, and every tour event runs at least seven days with qualifying, so this reads each tournament of the year at least once.
 */
export function tennisHistoryDays(today: string) {
  return Array.from({ length: 58 }, (_, index) => shiftDay(today, -24 - index * 6))
}

const dedupe = <T extends { id: string }>(items: T[]) => [...new Map(items.map(item => [item.id, item])).values()]

async function readWeather(event: EspnEvent): Promise<WeatherReading | null> {
  if (!event.city || event.indoor || event.state !== 'pre') return null
  const reply = await get<{ weather: WeatherReading }>(`?weather=${encodeURIComponent(event.city)}&region=${encodeURIComponent(event.region ?? '')}&at=${encodeURIComponent(event.date)}`).catch(() => null)
  return reply?.weather ?? null
}

export interface LoadedTeam { kind: 'team'; input: TeamLeagueInput; series: string[]; quoteError: string | null; live: KalshiLive[]; quotedAt: number; liveAt: number }
export interface LoadedTennis { kind: 'tennis'; input: TennisLeagueInput; series: string[]; quoteError: string | null; live: KalshiLive[]; quotedAt: number; liveAt: number }
export type LoadedLeague = LoadedTeam | LoadedTennis

/** Reads one league: results for its window, today's slate, injuries and weather where they apply, and every open Kalshi market for it. */
export async function loadLeague(league: ProLeague, now: number, onProgress?: (share: number) => void): Promise<LoadedLeague> {
  const today = easternDay(now)
  const quotes = leagueQuotes(league).catch(error => ({ quotes: [], series: [], latency: null, error: error instanceof Error ? error.message : 'Kalshi is unavailable right now.' }))
  const live = fetchLive(league).catch(() => [] as KalshiLive[])
  if (league.kind === 'tennis') {
    const tour: Tour = league.key === 'WTA' ? 'WTA' : 'ATP'
    const recent = Array.from({ length: 29 }, (_, index) => shiftDay(today, index - 21))
    const [boards, older, stats, settled] = await Promise.all([proDays(league.key, recent).catch(() => []), proDays(league.key, tennisHistoryDays(today)).catch(() => []), tennisStats(tour, now), kalshiTennisResults(tour, now).catch(() => [])])
    onProgress?.(0.8)
    const espn = dedupe(boards.flatMap(entry => entry.board?.matches ?? []))
    const history = dedupe([...espn, ...older.flatMap(entry => entry.board?.matches ?? [])]).filter(match => match.state === 'post' && !SHORT_SETS.test(match.tournament))
    // Scored matches first: a Kalshi result for a match ESPN or the statistics file already has is dropped.
    const matches = mergeMatches(mergeMatches(stats.matches, history), settled.filter(match => !SHORT_SETS.test(match.tournament)))
    const [market, scoreboard] = await Promise.all([quotes, live])
    onProgress?.(1)
    return { kind: 'tennis', input: { league, matches, espn, quotes: market.quotes, statsSource: stats.source, live: scoreboard }, series: market.series, quoteError: market.error ?? stats.error, live: scoreboard, quotedAt: Date.now(), liveAt: Date.now() }
  }
  let history: EspnEvent[]
  let events: EspnEvent[]
  let injuries: TeamLeagueInput['injuries'] = []
  const stack: Record<string, number> = {}
  if (league.sport) {
    const real = await loadRealSport(league.sport, now, share => onProgress?.(share * 0.8))
    history = real.history
    events = mergeEvents(real.slate, await upcoming(league, today).catch(() => []))
    injuries = real.injuries
    const desk = buildRealDesk({ [league.sport]: real.book }, { [league.sport]: events }, { [league.sport]: real.markets }, {}, { [league.sport]: real.injuries }, now)
    for (const matchup of desk.matchups) stack[matchup.id.replace(`${league.sport}-e`, '')] = homeProbability(desk, matchup).p
  } else {
    const days = Array.from({ length: league.historyDays + 2 }, (_, index) => shiftDay(today, index - league.historyDays))
    const boards = await proDays(league.key, days)
    onProgress?.(0.8)
    const all = dedupe(boards.flatMap(entry => entry.board?.events ?? []))
    history = all.filter(event => event.state === 'post')
    const yesterday = shiftDay(today, -1)
    events = all.filter(event => {
      const day = easternDay(Date.parse(event.date))
      return day === today || day === shiftDay(today, 1) || (day === yesterday && event.state === 'in')
    })
  }
  const weather: Record<string, WeatherReading> = {}
  if (league.outdoor && (league.key === 'NFL' || league.key === 'NCAAF' || league.key === 'MLB')) {
    for (const group of chunks(events.filter(event => event.state === 'pre' && event.city && !event.indoor).slice(0, 16), 4)) {
      const readings = await Promise.all(group.map(event => readWeather(event).then(reading => ({ event, reading }))))
      for (const { event, reading } of readings) if (reading) weather[event.id] = reading
    }
  }
  const [market, scoreboard] = await Promise.all([quotes, live])
  onProgress?.(1)
  return { kind: 'team', input: { league, events, history, injuries, quotes: market.quotes, stack, weather }, series: market.series, quoteError: market.error, live: scoreboard, quotedAt: Date.now(), liveAt: Date.now() }
}

/** Replaces matchups by id with fresher copies and adds new ones. */
function mergeEvents(current: readonly EspnEvent[], fresh: readonly EspnEvent[]) {
  const byId = new Map(current.map(event => [event.id, event]))
  for (const event of fresh) byId.set(event.id, event)
  return [...byId.values()]
}

/** Tomorrow's matchups for the six desk sports outside football, which Kalshi lists a day or two ahead (football reads the whole week already). */
async function upcoming(league: ProLeague, today: string): Promise<EspnEvent[]> {
  if (!league.sport || league.key === 'NFL' || league.key === 'NCAAF') return []
  const reply = await get<{ boards: { board: { events: EspnEvent[] } }[] }>(`?espn=${league.sport}&dates=${shiftDay(today, 1)}`)
  return reply.boards.flatMap(item => item.board.events)
}

/** Today's scoreboard (yesterday's late matchups included) with live scores, periods and clocks. */
async function liveBoard(league: ProLeague, now: number): Promise<{ events?: EspnEvent[]; matches?: TennisMatch[] }> {
  const today = easternDay(now)
  const days = [shiftDay(today, -1), today]
  if (league.kind === 'tennis') return { matches: (await proDays(league.key, days)).flatMap(entry => entry.board?.matches ?? []) }
  if (league.sport) {
    const query = league.key === 'NFL' || league.key === 'NCAAF' ? '' : `&dates=${days.join(',')}`
    const reply = await get<{ boards: { board: { events: EspnEvent[] } }[] }>(`?espn=${league.sport}${query}`)
    return { events: reply.boards.flatMap(item => item.board.events) }
  }
  return { events: (await proDays(league.key, days)).flatMap(entry => entry.board?.events ?? []) }
}

/**
 * Re-reads what moves during a session, keeping the ratings: Kalshi's quotes and, when `scores` is set, Kalshi's live scoreboard and ESPN's
 * scoreboard for today (so a matchup that starts after the page opened goes in play, and in-play pricing uses the current score and clock).
 */
export async function refreshLeague(loaded: LoadedLeague, now: number, scores: boolean): Promise<LoadedLeague> {
  const league = loaded.input.league
  const [market, scoreboard, board] = await Promise.all([
    leagueQuotes(league).catch(error => ({ quotes: [], series: loaded.series, latency: null, error: error instanceof Error ? error.message : 'Kalshi is unavailable right now.' })),
    scores ? fetchLive(league).catch(() => null) : Promise.resolve(null),
    scores ? liveBoard(league, now).catch(() => null) : Promise.resolve(null),
  ])
  const quotes = market.quotes.length || !market.error ? market.quotes : loaded.input.quotes
  const live = scoreboard ?? loaded.live
  const stamp = { quotedAt: market.error && !market.quotes.length ? loaded.quotedAt : Date.now(), liveAt: scoreboard ? Date.now() : loaded.liveAt }
  if (loaded.kind === 'tennis') {
    const espn = board?.matches ? dedupe([...loaded.input.espn.filter(match => !board.matches!.some(item => item.id === match.id)), ...board.matches]) : loaded.input.espn
    return { ...loaded, ...stamp, live, input: { ...loaded.input, quotes, espn, live }, quoteError: market.error }
  }
  const events = board?.events ? mergeEvents(loaded.input.events, board.events.filter(event => loaded.input.events.some(item => item.id === event.id) || easternDay(Date.parse(event.date)) === easternDay(now))) : loaded.input.events
  return { ...loaded, ...stamp, live, input: { ...loaded.input, quotes, events }, quoteError: market.error }
}

let worker: Worker | null = null
let failed = false
let serial = 0

function getWorker() {
  if (failed || typeof Worker === 'undefined') return null
  try {
    worker ??= new Worker(new URL('./fair.worker.ts', import.meta.url), { type: 'module' })
    return worker
  } catch {
    failed = true
    return null
  }
}

function ask<T>(message: Record<string, unknown>, fallback: () => T): Promise<T> {
  const current = getWorker()
  if (!current) return new Promise((resolve, reject) => setTimeout(() => { try { resolve(fallback()) } catch (error) { reject(error) } }, 0))
  const id = ++serial
  return new Promise((resolve, reject) => {
    const cleanup = () => { current.removeEventListener('message', onMessage); current.removeEventListener('error', onError) }
    const onMessage = (event: MessageEvent<{ id: number; result?: T; error?: string }>) => {
      if (event.data.id !== id) return
      cleanup()
      if (event.data.error) reject(new Error(event.data.error))
      else resolve(event.data.result as T)
    }
    const onError = () => {
      cleanup()
      failed = true
      worker = null
      try { resolve(fallback()) } catch (error) { reject(error) }
    }
    current.addEventListener('message', onMessage)
    current.addEventListener('error', onError)
    current.postMessage({ ...message, id })
  })
}

/** Prices the whole board in a background thread (the simulations are the slow part), falling back to this thread. */
export const priceBoard = (input: BoardInput) => ask<FairBoard>({ type: 'price', input }, () => buildFairBoard(input))

/** Parses tennis match files in the background thread. */
export const parseTennis = (texts: string[], tour: Tour) => ask<TennisMatch[]>({ type: 'parse', texts, tour }, () => texts.flatMap(text => parseSackmannCsv(text, tour)))
