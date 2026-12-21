import type { EspnEvent } from '../espn'
import { leagueSeries, type ProLeague, type SeriesKind } from './leagues'
import { liveIndex, type KalshiLive } from './live'
import { nameKey, surfaceOf, type TennisMatch, type Tour } from './tennis'

/** A Kalshi market as the analyzer reads it: both sides' quotes, the strike for totals and spreads, and the 24-hour reference price. */
export interface KalshiQuote {
  ticker: string
  event: string
  series: string
  title: string
  side: string
  closes: string | null
  yesBid: number | null
  yesAsk: number | null
  noBid: number | null
  noAsk: number | null
  last: number | null
  previous: number | null
  /** Kalshi's expected expiry, roughly when the matchup ends. */
  expires?: string | null
  /** Kalshi's scheduled start (occurrence_datetime): on ITF markets the expected expiry is the start too. */
  starts?: string | null
  volume: number
  volume24h: number
  openInterest: number
  strikeType: string | null
  floor: number | null
  cap: number | null
  /** Last price about an hour ago, from the page's own snapshots. */
  hourAgo?: number | null
  /** The competition the market's rules name (tennis: "Australian Open Men Singles Round of 64"). */
  competition?: string | null
  /** Kalshi's id for the team or player YES names (custom_strike), which its live-score feed uses too. */
  strikeId?: string | null
  /** Contracts resting at the best bid and ask. */
  bidSize?: number | null
  askSize?: number | null
}

export interface KalshiSeries { ticker: string; title: string; tags: string[] }

export type MarketKind = SeriesKind

/** The competition a match market's rules name ("…match in the 2026 Australian Open Men Singles Round of 64 after a ball has been played, then…"), without the year. */
export function competitionOf(rules: string | undefined) {
  const found = typeof rules === 'string' ? /\bmatch in the (?:\d{4} )?(.+?)(?: after a ball has been played)?,? then\b/i.exec(rules) : null
  return found ? found[1].trim().slice(0, 80) : null
}

/**
 * Which analyzer league and market kind a Kalshi series belongs to: only the series each league names (full-matchup winners, totals and spreads;
 * tennis singles match winners and total games). Everything else Kalshi lists under the same prefixes (quarters, halves, props, futures, the WNBA,
 * other "Premier Leagues", table tennis) is left out.
 */
export function classifySeries(series: KalshiSeries, leagues: readonly ProLeague[]): { league: ProLeague; kind: MarketKind } | null {
  const ticker = series.ticker.toUpperCase()
  for (const league of leagues) {
    const found = leagueSeries(league).find(item => item.ticker === ticker)
    if (found) return { league, kind: found.kind }
  }
  return null
}

export const normalize = (value: string) => value.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z0-9]/g, '')

function teamNames(team: EspnEvent['home']) {
  return [team.displayName, team.location, team.name, team.shortName, `${team.location}${team.name}`].map(normalize).filter(item => item.length >= 3)
}

const mentions = (text: string, names: readonly string[]) => names.some(name => text.includes(name))

/** The ESPN matchup a Kalshi market is about: its title names both teams (or the event ticker carries both abbreviations), within three days of the start. */
export function eventFor(market: KalshiQuote, events: readonly EspnEvent[]): EspnEvent | null {
  const title = normalize(`${market.title} ${market.side}`)
  const eventTicker = market.event.toUpperCase()
  let best: { event: EspnEvent; score: number } | null = null
  for (const event of events) {
    if (market.closes && Math.abs(Date.parse(market.closes) - Date.parse(event.date)) > 3 * 86_400_000) continue
    const home = mentions(title, teamNames(event.home)) || (event.home.abbr.length >= 2 && eventTicker.includes(event.home.abbr))
    const away = mentions(title, teamNames(event.away)) || (event.away.abbr.length >= 2 && eventTicker.includes(event.away.abbr))
    const score = (home ? 1 : 0) + (away ? 1 : 0)
    if (score === 2 && (!best || score > best.score)) best = { event, score }
  }
  return best?.event ?? null
}

/** Which side of a matchup a winner market's YES names: the home team, the away team, or a draw. */
export function winnerSide(market: KalshiQuote, event: EspnEvent): 'home' | 'away' | 'draw' | null {
  const side = normalize(market.side)
  if (/^(tie|draw)/.test(side)) return 'draw'
  const suffix = normalize(market.ticker.split('-').pop() ?? '')
  const home = teamNames(event.home)
  const away = teamNames(event.away)
  const matchesHome = home.some(name => side === name || (side.length >= 4 && (name.includes(side) || side.includes(name)))) || suffix === normalize(event.home.abbr)
  const matchesAway = away.some(name => side === name || (side.length >= 4 && (name.includes(side) || side.includes(name)))) || suffix === normalize(event.away.abbr)
  if (matchesHome && !matchesAway) return 'home'
  if (matchesAway && !matchesHome) return 'away'
  return null
}

/** A total market's line and which way YES points: Kalshi's strike first, the subtitle's words ("Over 224.5") second. */
export function totalLine(market: KalshiQuote): { line: number; yesIsOver: boolean } | null {
  const words = `${market.side} ${market.title}`
  const under = /\b(under|below|fewer than|less than)\b/i.test(market.side)
  if (market.floor !== null && Number.isFinite(market.floor)) {
    const yesIsOver = market.strikeType ? !/^less/.test(market.strikeType) : !under
    return { line: market.floor, yesIsOver }
  }
  if (market.cap !== null && Number.isFinite(market.cap) && market.strikeType?.startsWith('less')) return { line: market.cap, yesIsOver: false }
  const found = /(over|above|more than|under|below|fewer than|less than)\s*([\d]+(?:\.\d+)?)/i.exec(words)
  if (!found) return null
  return { line: Number(found[2]), yesIsOver: !/under|below|fewer|less/i.test(found[1]) }
}

/** A spread market: the team that must win by more than the line, from the subtitle ("Boston wins by over 5.5 points"). */
export function spreadLine(market: KalshiQuote, event: EspnEvent): { side: 'home' | 'away'; line: number } | null {
  const team = winnerSide({ ...market, side: market.side.split(/\bwins?\b|\bby\b|[-+]\d/i)[0] ?? market.side }, event)
  if (team !== 'home' && team !== 'away') return null
  const number = market.floor ?? Number(/([\d]+(?:\.\d+)?)/.exec(market.side)?.[1] ?? NaN)
  if (!Number.isFinite(number)) return null
  return { side: team, line: number }
}

const surname = (name: string) => normalize(name.split(/\s+/).slice(-1)[0] ?? name)

/** The ESPN tennis match a Kalshi market is about (both surnames in the title), and which player its YES names. */
export function tennisMatchFor(market: KalshiQuote, matches: readonly TennisMatch[]): { match: TennisMatch; yesIs: 1 | 2 } | null {
  const title = normalize(`${market.title} ${market.event}`)
  const side = normalize(market.side)
  for (const match of matches) {
    if (match.state === 'post') continue
    const one = surname(match.p1.name)
    const two = surname(match.p2.name)
    if (one.length < 3 || two.length < 3 || !title.includes(one) || !title.includes(two)) continue
    if (market.closes && Math.abs(Date.parse(market.closes) - match.at) > 4 * 86_400_000) continue
    if (side.includes(one) && !side.includes(two)) return { match, yesIs: 1 }
    if (side.includes(two) && !side.includes(one)) return { match, yesIs: 2 }
  }
  return null
}

/** The tournament named in a Kalshi match title, e.g. "Sinner vs Shelton: Brisbane International" or "… at the Australian Open?". */
function tournamentFrom(title: string) {
  const after = /:\s*([^?]+)\??$/.exec(title)?.[1] ?? /\b(?:at|in) the ([A-Z][^?]+)\??$/.exec(title)?.[1] ?? ''
  return after.trim().slice(0, 80)
}

/**
 * Tennis matchups as Kalshi lists them: each match event has one winner market per player (YES names the player). ESPN's listing of the same two
 * players within four days, when there is one, supplies the start time, live score, round and tournament. Otherwise Kalshi's own live scoreboard
 * (its milestone for the event) supplies them: the scheduled start, tournament, round and, in play, the games per set, matched to the players by
 * Kalshi's player ids. Without either, the start is Kalshi's scheduled start, or two and a half hours before its expected expiry.
 */
export function kalshiTennisMatches(quotes: readonly { quote: KalshiQuote; kind: MarketKind }[], tour: Tour, espn: readonly TennisMatch[], live: readonly KalshiLive[] = []): TennisMatch[] {
  const events = new Map<string, KalshiQuote[]>()
  for (const { quote, kind } of quotes) if (kind === 'winner' && quote.side) events.set(quote.event, [...(events.get(quote.event) ?? []), quote])
  const scoreboard = liveIndex(live)
  const out: TennisMatch[] = []
  for (const [event, markets] of events) {
    const names = [...new Map(markets.map(market => [nameKey(market.side), market.side.trim()])).entries()]
    if (names.length !== 2) continue
    const [[keyA, nameA], [keyB, nameB]] = names.sort((a, b) => a[0].localeCompare(b[0]))
    const kalshi = scoreboard.get(event)
    const starts = Date.parse(kalshi?.start ?? '') || Date.parse(markets[0].starts ?? '')
    const expires = Date.parse(markets[0].expires ?? '') || Date.parse(markets[0].closes ?? '')
    const guess = Number.isFinite(starts) ? starts : Number.isFinite(expires) ? expires - 2.5 * 3_600_000 : Date.now()
    const pair = [keyA, keyB].sort().join('|')
    const listed = espn.filter(match => [match.p1.id, match.p2.id].sort().join('|') === pair && Math.abs(match.at - guess) < 4 * 86_400_000)
      .sort((a, b) => (a.state === 'post' ? 1 : 0) - (b.state === 'post' ? 1 : 0) || Math.abs(a.at - guess) - Math.abs(b.at - guess))[0]
    const title = markets[0].title
    const tournament = listed?.tournament || kalshi?.tournament || markets.find(market => market.competition)?.competition || tournamentFrom(title)
    const short = (name: string) => { const parts = name.split(/\s+/); return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name }
    const flip = listed ? listed.p1.id === keyB : false
    const p1 = flip ? { id: keyB, name: nameB, short: short(nameB) } : { id: keyA, name: nameA, short: short(nameA) }
    const p2 = flip ? { id: keyA, name: nameA, short: short(nameA) } : { id: keyB, name: nameB, short: short(nameB) }
    let state: TennisMatch['state'] = listed?.state ?? 'pre'
    let sets: [number, number][] = listed && listed.state === 'in' ? (flip ? listed.sets.map(([a, b]) => [b, a] as [number, number]) : listed.sets) : []
    let matchLive: TennisMatch['live']
    let detail = listed?.detail ?? ''
    if (kalshi && (!listed || listed.state === 'pre') && kalshi.state !== 'pre') {
      const strike = new Map(markets.map(market => [nameKey(market.side), market.strikeId ?? null]))
      const firstSurname = normalize(kalshi.title.split(/\s+vs\.?\s+/i)[0] ?? '')
      const same = kalshi.p1Id && strike.get(p1.id) ? strike.get(p1.id) === kalshi.p1Id : kalshi.p1Id && strike.get(p2.id) ? strike.get(p2.id) !== kalshi.p1Id : normalize(p1.name).endsWith(firstSurname)
      const orient = <T,>(pair: [T, T]): [T, T] => same ? pair : [pair[1], pair[0]]
      state = kalshi.state
      detail = kalshi.detail
      sets = kalshi.sets.map(set => orient(set))
      if (kalshi.state === 'in' && kalshi.setsWon) matchLive = { setsWon: orient(kalshi.setsWon), games: orient(kalshi.games ?? [0, 0]), points: kalshi.points ? orient(kalshi.points) : null, matchTiebreak: kalshi.matchTiebreak }
    }
    out.push({
      id: event,
      event,
      tour,
      tournament,
      surface: listed?.surface ?? surfaceOf(`${tournament} ${title}`),
      round: listed?.round || kalshi?.round || '',
      date: listed?.date ?? new Date(guess).toISOString(),
      at: listed?.at ?? guess,
      state,
      bestOf: listed?.bestOf ?? (tour === 'ATP' && /australian open|roland|french open|wimbledon|us open/i.test(`${tournament} ${title}`) ? 5 : 3),
      p1, p2, sets,
      winner: null,
      detail,
      source: 'kalshi',
      ...(matchLive ? { live: matchLive } : {}),
    })
  }
  return out
}

/** A name Kalshi spells differently from the stats ("J. Sinner", a missing middle name): the one rated player with the same surname and initial. */
export function resolvePlayer(key: string, name: string, known: Record<string, string>) {
  if (known[key]) return key
  const parts = name.trim().split(/\s+/)
  const surname = nameKey(parts[parts.length - 1] ?? '')
  const initial = nameKey(parts[0] ?? '').slice(0, 1)
  if (surname.length < 3) return key
  const matches = Object.entries(known).filter(([, full]) => {
    const words = full.trim().split(/\s+/)
    return nameKey(words[words.length - 1] ?? '') === surname && nameKey(words[0] ?? '').startsWith(initial)
  })
  return matches.length === 1 ? matches[0][0] : key
}

/** Every Kalshi singles match series, by tour: the matchups the analyzer prices and, once settled, results to rate players on. */
export const TENNIS_RESULT_SERIES: Record<Tour, string[]> = {
  ATP: ['KXATPMATCH', 'KXCHALLENGERMATCH', 'KXATPCHALLENGERMATCH', 'KXITFMATCH'],
  WTA: ['KXWTAMATCH', 'KXWTACHALLENGERMATCH', 'KXITFWMATCH'],
}

export interface SettledMarket { event: string; side: string; result: string; competition: string | null; closes: string | null }

/** One settled Kalshi match: the event without its series, the two players as Kalshi names them, the winner, the competition and when it closed (seconds). */
export type KalshiResult = [event: string, a: string, b: string, winner: 1 | 2, competition: string, at: number]

/** Settled match markets grouped by event: two players, one market settled Yes. Voided or one-sided events are left out. */
export function settledMatches(markets: readonly SettledMarket[]): KalshiResult[] {
  const events = new Map<string, SettledMarket[]>()
  for (const market of markets) if (market.side && (market.result === 'yes' || market.result === 'no')) events.set(market.event, [...(events.get(market.event) ?? []), market])
  const out: KalshiResult[] = []
  for (const [event, group] of events) {
    const sides = [...new Map(group.map(market => [nameKey(market.side), market])).values()]
    if (sides.length !== 2) continue
    const won = sides.filter(market => market.result === 'yes')
    if (won.length !== 1) continue
    const closes = Math.max(...sides.map(market => Date.parse(market.closes ?? '') || 0))
    if (!closes) continue
    out.push([event.slice(event.indexOf('-') + 1), sides[0].side.trim(), sides[1].side.trim(), won[0] === sides[0] ? 1 : 2, (sides.find(market => market.competition)?.competition ?? '').slice(0, 80), Math.round(closes / 1000)])
  }
  return out
}

/** Kalshi results as finished matches without a score, for the ratings. */
export function resultsToMatches(results: readonly KalshiResult[], tour: Tour): TennisMatch[] {
  const short = (name: string) => { const parts = name.split(/\s+/); return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name }
  return results.map(([event, a, b, winner, competition, at]) => ({
    id: `kalshi:${event}`,
    tour,
    tournament: competition,
    surface: surfaceOf(competition),
    round: '',
    date: new Date(at * 1000).toISOString(),
    at: at * 1000,
    state: 'post' as const,
    bestOf: tour === 'ATP' && /australian open|roland|french open|wimbledon|us open/i.test(competition) ? 5 : 3,
    p1: { id: nameKey(a), name: a, short: short(a) },
    p2: { id: nameKey(b), name: b, short: short(b) },
    sets: [],
    winner,
    detail: 'Final',
    source: 'kalshi' as const,
  }))
}
