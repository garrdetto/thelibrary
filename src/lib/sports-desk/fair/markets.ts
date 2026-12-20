import type { EspnEvent } from '../espn'
import type { ProLeague } from './leagues'
import type { TennisMatch } from './tennis'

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
  volume: number
  volume24h: number
  openInterest: number
  strikeType: string | null
  floor: number | null
  cap: number | null
  /** Last price about an hour ago, from the page's own snapshots. */
  hourAgo?: number | null
}

export interface KalshiSeries { ticker: string; title: string; tags: string[] }

export type MarketKind = 'winner' | 'total' | 'spread' | 'games'

/** Which analyzer league and market kind a Kalshi series belongs to, from its ticker first and its title second; anything else (props, futures) is skipped. */
export function classifySeries(series: KalshiSeries, leagues: readonly ProLeague[]): { league: ProLeague; kind: MarketKind } | null {
  const ticker = series.ticker.toUpperCase()
  const title = series.title
  const league = leagues.find(item => item.kalshiPrefixes.some(prefix => ticker.startsWith(prefix))) ?? leagues.find(item => item.kalshiWords.test(title))
  if (!league) return null
  if (/FUTURE|CHAMP|MVP|WINS|SEASON|DRAFT|AWARD|PROP|PLAYER|POINTS[A-Z]*LEADER/.test(ticker) && !/GAME|MATCH|TOTAL|SPREAD/.test(ticker)) return null
  if (/TOTAL|O\/U|OVER/.test(ticker) || /\btotal\b|over\/under/i.test(title)) return { league, kind: league.kind === 'tennis' ? 'games' : 'total' }
  if (/SPREAD/.test(ticker) || /\bspread\b|wins by/i.test(title)) return { league, kind: 'spread' }
  if (/GAME|MATCH/.test(ticker) || /\bwinner\b|\bto win\b|\bmatch\b|\bgame\b/i.test(title)) return { league, kind: 'winner' }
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
