import type { EspnEvent } from '../espn'
import { easternDay, shiftDay } from '../espn'
import { homeProbability } from '../market'
import { buildRealDesk } from '../real'
import { loadRealSport } from '../realBoard'
import type { BoardInput, FairBoard, TeamLeagueInput, TennisLeagueInput, WeatherReading } from './board'
import { buildFairBoard } from './board'
import type { ProLeague } from './leagues'
import { classifySeries, type KalshiQuote, type KalshiSeries, type MarketKind } from './markets'
import type { TennisMatch } from './tennis'

async function get<T>(query: string): Promise<T> {
  const response = await fetch(`/api/sports-desk${query}`, { credentials: 'same-origin' })
  const body = await response.json().catch(() => ({})) as T & { error?: string }
  if (!response.ok) throw new Error(body.error ?? 'The analyzer could not read its data right now.')
  return body
}

const chunks = <T>(items: T[], size: number) => Array.from({ length: Math.ceil(items.length / size) }, (_, index) => items.slice(index * size, index * size + size))

let seriesCache: Promise<KalshiSeries[]> | null = null
export function fetchSeries() {
  seriesCache ??= get<{ series: KalshiSeries[] }>('?series=1').then(reply => reply.series).catch(error => { seriesCache = null; throw error })
  return seriesCache
}

export const fetchQuotes = (series: string) => get<{ quotes: KalshiQuote[]; latency: number; fetchedAt: string }>(`?markets=${encodeURIComponent(series)}`)

/** Every open Kalshi game, total and spread market of a league, tagged with its kind. */
export async function leagueQuotes(league: ProLeague, leagues: readonly ProLeague[]) {
  const series = (await fetchSeries()).map(item => ({ item, found: classifySeries(item, leagues) })).filter(entry => entry.found?.league.key === league.key)
  const out: { quote: KalshiQuote; kind: MarketKind }[] = []
  let latency: number | null = null
  const errors: string[] = []
  for (const group of chunks(series, 3)) {
    const replies = await Promise.all(group.map(entry => fetchQuotes(entry.item.ticker).then(reply => ({ entry, reply })).catch(error => { errors.push(error instanceof Error ? error.message : String(error)); return null })))
    for (const reply of replies) {
      if (!reply) continue
      latency = reply.reply.latency
      for (const quote of reply.reply.quotes) out.push({ quote, kind: reply.entry.found!.kind })
    }
  }
  return { quotes: out, series: series.map(entry => entry.item.ticker), latency, error: errors[0] ?? null }
}

async function proDays(league: string, days: string[]) {
  const boards: { date: string; board: { events?: EspnEvent[]; matches?: TennisMatch[] } | null }[] = []
  for (const group of chunks(days, 14)) {
    const reply = await get<{ boards: typeof boards }>(`?pro=${league}&dates=${group.join(',')}`)
    boards.push(...reply.boards)
  }
  return boards
}

const dedupe = <T extends { id: string }>(items: T[]) => [...new Map(items.map(item => [item.id, item])).values()]

async function readWeather(event: EspnEvent): Promise<WeatherReading | null> {
  if (!event.city || event.indoor || event.state !== 'pre') return null
  const reply = await get<{ weather: WeatherReading }>(`?weather=${encodeURIComponent(event.city)}&region=${encodeURIComponent(event.region ?? '')}&at=${encodeURIComponent(event.date)}`).catch(() => null)
  return reply?.weather ?? null
}

export interface LoadedTeam { kind: 'team'; input: TeamLeagueInput; series: string[]; quoteError: string | null }
export interface LoadedTennis { kind: 'tennis'; input: TennisLeagueInput; series: string[]; quoteError: string | null }
export type LoadedLeague = LoadedTeam | LoadedTennis

/** Reads one league: results for its window, today's slate, injuries and weather where they apply, and every open Kalshi market for it. */
export async function loadLeague(league: ProLeague, leagues: readonly ProLeague[], now: number, onProgress?: (share: number) => void): Promise<LoadedLeague> {
  const today = easternDay(now)
  const quotes = leagueQuotes(league, leagues).catch(error => ({ quotes: [], series: [], latency: null, error: error instanceof Error ? error.message : 'Kalshi is unavailable right now.' }))
  if (league.kind === 'tennis') {
    const days = Array.from({ length: league.historyDays + 3 }, (_, index) => shiftDay(today, index - league.historyDays))
    const boards = await proDays(league.key, days)
    onProgress?.(0.8)
    const matches = dedupe(boards.flatMap(entry => entry.board?.matches ?? []))
    const market = await quotes
    onProgress?.(1)
    return { kind: 'tennis', input: { league, matches, quotes: market.quotes }, series: market.series, quoteError: market.error }
  }
  let history: EspnEvent[]
  let events: EspnEvent[]
  let injuries: TeamLeagueInput['injuries'] = []
  const stack: Record<string, number> = {}
  if (league.sport) {
    const real = await loadRealSport(league.sport, now, share => onProgress?.(share * 0.8))
    history = real.history
    events = real.slate
    injuries = real.injuries
    const desk = buildRealDesk({ [league.sport]: real.book }, { [league.sport]: real.slate }, { [league.sport]: real.markets }, {}, { [league.sport]: real.injuries }, now)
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
  const market = await quotes
  onProgress?.(1)
  return { kind: 'team', input: { league, events, history, injuries, quotes: market.quotes, stack, weather }, series: market.series, quoteError: market.error }
}

/** Re-reads the quotes of a league already loaded, keeping its results and ratings. */
export async function refreshQuotes(loaded: LoadedLeague, leagues: readonly ProLeague[]): Promise<LoadedLeague> {
  const market = await leagueQuotes(loaded.input.league, leagues)
  if (loaded.kind === 'tennis') return { ...loaded, input: { ...loaded.input, quotes: market.quotes.length || !market.error ? market.quotes : loaded.input.quotes }, quoteError: market.error }
  return { ...loaded, input: { ...loaded.input, quotes: market.quotes.length || !market.error ? market.quotes : loaded.input.quotes }, quoteError: market.error }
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

/** Prices the whole board in a background thread (the simulations are the slow part), falling back to this thread. */
export function priceBoard(input: BoardInput): Promise<FairBoard> {
  const current = getWorker()
  if (!current) return new Promise(resolve => setTimeout(() => resolve(buildFairBoard(input)), 0))
  const id = ++serial
  return new Promise((resolve, reject) => {
    const cleanup = () => { current.removeEventListener('message', onMessage); current.removeEventListener('error', onError) }
    const onMessage = (event: MessageEvent<{ id: number; board?: FairBoard; error?: string }>) => {
      if (event.data.id !== id) return
      cleanup()
      if (event.data.error) reject(new Error(event.data.error))
      else resolve(event.data.board!)
    }
    const onError = () => {
      cleanup()
      failed = true
      worker = null
      try { resolve(buildFairBoard(input)) } catch (error) { reject(error) }
    }
    current.addEventListener('message', onMessage)
    current.addEventListener('error', onError)
    current.postMessage({ id, input })
  })
}
