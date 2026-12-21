import type { FairBoard, FairEvent, FairRow, Outcome, TennisCard } from './board'
import { LEAGUE_BY_KEY, type SportGroup } from './leagues'
import { liveIndex, type KalshiLive } from './live'
import type { KalshiQuote } from './markets'
import type { TennisResearch } from './research'

/** One outcome of a matchup as Kalshi shows it: its name, score, Kalshi's chance and the two buyable sides, with the analyzer's probability. */
export interface CardSide {
  key: Outcome
  name: string
  short: string
  /** Points or goals, or for tennis the games of each set. */
  score: string | null
  ticker: string | null
  yes: FairRow | null
  no: FairRow | null
  /** Kalshi's chance for this outcome: the bid-ask midpoint, or the last trade when the book is one-sided. */
  chance: number | null
  bid: number | null
  ask: number | null
  last: number | null
  /** Change in the last price over 24 hours. */
  move: number | null
  model: number | null
}

export interface Suggestion {
  row: FairRow
  kind: 'research' | 'underdog' | 'value'
  headline: string
  reasons: string[]
  score: number
  grade: 'A' | 'B' | 'C' | null
}

/** One matchup the way Kalshi lists it, joined to the analyzer's pricing, its other markets, Kalshi's live score and the tennis research. */
export interface EventCard {
  id: string
  league: string
  leagueLabel: string
  group: SportGroup
  eventTicker: string | null
  title: string
  subtitle: string
  startsAt: number
  state: 'pre' | 'in' | 'post'
  detail: string
  sides: CardSide[]
  /** The analyzer has a model price for this matchup. */
  priced: boolean
  volume: number
  volume24h: number
  openInterest: number
  /** Totals, spreads and total games for the matchup, both sides, best value first. */
  markets: FairRow[]
  suggestion: Suggestion | null
  live: KalshiLive | null
  research: TennisResearch | null
  tennis: TennisCard | null
  fair: FairEvent | null
}

const mid = (bid: number | null, ask: number | null, last: number | null) => bid !== null && ask !== null && bid > 0 && ask > 0 && ask - bid <= 0.2 ? (bid + ask) / 2 : last ?? ask ?? bid

function sideFrom(key: Outcome, name: string, short: string, score: string | null, rows: readonly FairRow[], model: number | null): CardSide {
  const yes = rows.find(row => row.kind === 'winner' && row.side === 'yes' && row.outcome === key) ?? null
  const no = rows.find(row => row.kind === 'winner' && row.side === 'no' && row.outcome === key) ?? null
  const bid = yes?.bid ?? (no ? 1 - no.ask : null)
  const ask = yes?.ask ?? (no?.bid !== null && no?.bid !== undefined ? 1 - no.bid : null)
  const last = yes?.last ?? no?.last ?? null
  return {
    key, name, short, score, ticker: yes?.ticker ?? no?.ticker ?? null, yes, no,
    chance: mid(bid, ask, last), bid, ask, last,
    move: last !== null && yes?.previous ? last - yes.previous : null,
    model: yes?.modelP ?? (no ? 1 - no.modelP : model),
  }
}

function quoteSide(key: Outcome, quote: KalshiQuote): CardSide {
  const short = quote.ticker.split('-').pop() ?? quote.side
  return {
    key, name: quote.side, short: short.length <= 4 ? short : quote.side, score: null, ticker: quote.ticker, yes: null, no: null,
    chance: mid(quote.yesBid, quote.yesAsk, quote.last), bid: quote.yesBid, ask: quote.yesAsk, last: quote.last,
    move: quote.last !== null && quote.previous ? quote.last - quote.previous : null, model: null,
  }
}

const sum = (rows: readonly { volume: number; volume24h: number; openInterest: number }[]) => rows.reduce((total, row) => ({ volume: total.volume + row.volume, volume24h: total.volume24h + row.volume24h, openInterest: total.openInterest + row.openInterest }), { volume: 0, volume24h: 0, openInterest: 0 })

/** Kalshi's market activity for an event: each market counted once (both sides of a market share its volume). */
function activity(rows: readonly FairRow[]) {
  const byTicker = new Map<string, FairRow>()
  for (const row of rows) if (!byTicker.has(row.ticker)) byTicker.set(row.ticker, row)
  return sum([...byTicker.values()])
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

/** The date in a Kalshi event ticker (KXNBAGAME-26DEC21DENLAC is 21 December 2026), at noon Eastern, when nothing better is known. */
export function tickerDate(event: string) {
  const found = /-(\d{2})([A-Z]{3})(\d{2})/.exec(event)
  if (!found) return NaN
  const month = MONTHS.indexOf(found[2])
  return month < 0 ? NaN : Date.UTC(2000 + Number(found[1]), month, Number(found[3]), 17)
}

const setLine = (sets: readonly [number, number][], index: 0 | 1) => sets.length ? sets.map(set => set[index]).join(' ') : null

/** "Kalshi 28¢ vs research 41%" style lines for the research suggestion. */
function researchSuggestion(research: TennisResearch, rows: readonly FairRow[], card: TennisCard): Suggestion | null {
  if (research.verdict !== 'underestimated' || !research.pick) return null
  const name = research.pick === 1 ? card.p1 : card.p2
  const other = research.pick === 1 ? 'p2' : 'p1'
  const options = rows.filter(row => row.kind === 'winner' && ((row.side === 'yes' && row.outcome === `p${research.pick}`) || (row.side === 'no' && row.outcome === other)))
  const row = options.sort((a, b) => a.ask - b.ask)[0] ?? rows.find(item => item.kind === 'winner' && item.side === 'yes' && item.outcome === `p${research.pick}`)
  if (!row) return null
  const dog = research.pickAsk !== null && research.pickAsk < 0.5
  return {
    row, kind: 'research', grade: research.grade,
    headline: `${name} ${dog ? 'is an underestimated underdog' : 'is underpriced'}`,
    reasons: [
      `Kalshi ${Math.round((research.pickAsk ?? row.ask) * 100)}¢ vs research ${Math.round(research.pickP * 100)}%`,
      `${research.agree} of ${research.signals.length} models put ${name.split(' ').slice(-1)[0]} above the price · z ${research.z.toFixed(1)}`,
      ...research.flags.filter(flag => !/^\d+ of \d+ models/.test(flag)).slice(0, 2),
    ],
    score: 2 + research.z + research.ev * 10 + (research.grade === 'A' ? 1 : research.grade === 'B' ? 0.5 : 0),
  }
}

function shortOf(name: string) {
  const parts = name.split(/\s+/)
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name
}

/** A team suggestion's model may sit at most this far above Kalshi's ask: a wider gap on a traded market is usually what the model cannot see. */
const MAX_GAP = 0.15

/**
 * The best suggestion for a matchup, before it starts. Tennis follows the research alone (it refuses to call a match with an unrated player).
 * Team matchups: a winner priced between 8¢ and 92¢ that the model puts at least `minEdge` (5 points at the least, 15 at most) above Kalshi's
 * ask with 5% EV after the fee and, for the six desk sports, both of the analyzer's models (the desk's trained model and the score simulation)
 * above the ask. Totals and spreads are never suggested: they lean on one scoring fit alone.
 */
function suggest(rows: readonly FairRow[], research: TennisResearch | null, tennis: TennisCard | null, fair: FairEvent | null, minEdge: number): Suggestion | null {
  if (tennis) return research ? researchSuggestion(research, rows, tennis) : null
  const threshold = Math.max(minEdge, 0.05)
  const candidates = rows.filter(row => row.state === 'pre' && row.kind === 'winner' && row.side === 'yes' && row.edge >= threshold && row.edge <= MAX_GAP && row.ask >= 0.08 && row.ask <= 0.92 && row.ev >= 0.05 && row.outcome !== 'draw')
    .map(row => {
      const stack = fair?.stackHome ?? null
      const sim = fair ? fair.simHome : null
      const models = stack !== null && sim !== null ? (row.outcome === 'home' ? [stack, sim] : [1 - stack, 1 - sim]) : []
      const agree = models.filter(p => p > row.ask).length
      return { row, models, agree }
    })
    .filter(item => !item.models.length || item.agree === item.models.length)
    .sort((a, b) => b.row.edge - a.row.edge)
  const best = candidates[0]
  if (!best) return null
  const { row } = best
  const team = row.market.replace(/ to win$/, '')
  const dog = row.ask < 0.45
  return {
    row, kind: dog ? 'underdog' : 'value', grade: null,
    headline: dog ? `${team} is an underestimated underdog` : `${team} priced below the model`,
    reasons: [
      `Kalshi ${Math.round(row.ask * 100)}¢ vs model ${row.fair}¢ (+${(row.edge * 100).toFixed(1)} pts)`,
      best.models.length ? `Trained model ${Math.round(best.models[0] * 100)}% and score simulation ${Math.round(best.models[1] * 100)}% both above the price` : 'Score simulation only (no trained model for this league)',
      `EV ${(row.ev * 100).toFixed(1)}% after the fee`,
    ],
    score: (dog ? 1.5 : 1) + row.edge * 10 + row.ev * 5,
  }
}

/** In a two-way matchup an outcome with no usable book of its own takes Kalshi's chance from the other side. */
function complete(sides: CardSide[]) {
  if (sides.length !== 2) return sides
  const [a, b] = sides
  if (a.chance === null && b.chance !== null) a.chance = 1 - b.chance
  if (b.chance === null && a.chance !== null) b.chance = 1 - a.chance
  return sides
}

const byEvent = (rows: readonly FairRow[]) => {
  const map = new Map<string, FairRow[]>()
  for (const row of rows) map.set(`${row.league}:${row.eventId}`, [...(map.get(`${row.league}:${row.eventId}`) ?? []), row])
  return map
}

/**
 * Every matchup on the board as a Kalshi-style card: modelled team matchups and tennis matches, then Kalshi markets the analyzer could not model
 * (shown with Kalshi's prices only). Live first, then by start time; finished matchups are left out.
 */
export function buildEventCards(board: FairBoard, live: readonly KalshiLive[], options: { minEdge: number; now: number }): EventCard[] {
  const rows = byEvent(board.rows)
  const scoreboard = liveIndex(live)
  const cards: EventCard[] = []
  const seen = new Set<string>()
  for (const event of board.events) {
    const own = rows.get(`${event.league}:${event.id}`) ?? []
    const league = LEAGUE_BY_KEY[event.league]
    if (!league || event.state === 'post') continue
    const eventTicker = own.find(row => row.kind === 'winner')?.eventTicker ?? own[0]?.eventTicker ?? null
    if (eventTicker) seen.add(eventTicker)
    const kalshi = eventTicker ? scoreboard.get(eventTicker) ?? null : null
    const started = event.state !== 'pre'
    const sides = complete([
      sideFrom('away', event.away.name, event.away.abbr, started ? String(event.away.score) : null, own, event.pAway),
      ...(league.draws ? [sideFrom('draw', 'Tie', 'Tie', null, own, event.pDraw)] : []),
      sideFrom('home', event.home.name, event.home.abbr, started ? String(event.home.score) : null, own, event.pHome),
    ])
    cards.push({
      id: `${event.league}:${event.id}`, league: event.league, leagueLabel: event.leagueLabel, group: league.group, eventTicker,
      title: `${event.away.name} at ${event.home.name}`, subtitle: kalshi?.venue ?? '',
      startsAt: event.startsAt, state: event.state, detail: event.detail || kalshi?.detail || '',
      sides, priced: own.length > 0, ...activity(own),
      markets: own.filter(row => row.kind !== 'winner').sort((a, b) => b.ev - a.ev),
      suggestion: suggest(own, null, null, event, options.minEdge), live: kalshi, research: null, tennis: null, fair: event,
    })
  }
  const research = new Map(board.research.map(item => [`${item.league}:${item.id}`, item]))
  for (const card of board.tennis) {
    const own = rows.get(`${card.league}:${card.id}`) ?? []
    const league = LEAGUE_BY_KEY[card.league]
    if (!league || card.state === 'post') continue
    const eventTicker = own.find(row => row.kind === 'winner')?.eventTicker ?? (card.id.startsWith('KX') ? card.id : null)
    if (eventTicker) seen.add(eventTicker)
    const kalshi = eventTicker ? scoreboard.get(eventTicker) ?? null : null
    const found = research.get(`${card.league}:${card.id}`) ?? null
    const pA = card.livePA ?? card.prediction.pA
    cards.push({
      id: `${card.league}:${card.id}`, league: card.league, leagueLabel: card.league, group: league.group, eventTicker,
      title: `${card.p1} vs ${card.p2}`, subtitle: [card.tournament, card.round, card.surface].filter(Boolean).join(' · '),
      startsAt: card.startsAt, state: card.state, detail: card.state === 'in' ? kalshi?.detail || card.detail || 'Live' : card.detail,
      sides: complete([
        sideFrom('p1', card.p1, shortOf(card.p1), card.state === 'in' ? setLine(card.sets, 0) : null, own, pA),
        sideFrom('p2', card.p2, shortOf(card.p2), card.state === 'in' ? setLine(card.sets, 1) : null, own, 1 - pA),
      ]),
      priced: own.length > 0, ...activity(own),
      markets: own.filter(row => row.kind !== 'winner').sort((a, b) => b.ev - a.ev),
      suggestion: card.state === 'pre' ? suggest(own, found, card, null, options.minEdge) : null,
      live: kalshi, research: found, tennis: card, fair: null,
    })
  }
  const orphans = new Map<string, { league: string; leagueLabel: string; quotes: KalshiQuote[] }>()
  for (const item of board.orphans) {
    if (seen.has(item.quote.event)) continue
    const entry = orphans.get(item.quote.event) ?? { league: item.league, leagueLabel: item.leagueLabel, quotes: [] }
    if (!entry.quotes.some(quote => quote.ticker === item.quote.ticker)) entry.quotes.push(item.quote)
    orphans.set(item.quote.event, entry)
  }
  for (const [event, entry] of orphans) {
    const league = LEAGUE_BY_KEY[entry.league]
    if (!league || entry.quotes.length < 2) continue
    const kalshi = scoreboard.get(event) ?? null
    if (kalshi?.state === 'post') continue
    const code = event.split('-')[1]?.slice(7) ?? ''
    const tie = entry.quotes.find(quote => /^(tie|draw)/i.test(quote.side))
    const named = entry.quotes.filter(quote => quote !== tie).sort((a, b) => code.indexOf(a.ticker.split('-').pop() ?? '') - code.indexOf(b.ticker.split('-').pop() ?? ''))
    if (named.length !== 2) continue
    const tennis = league.kind === 'tennis'
    const start = Date.parse(kalshi?.start ?? '') || (tennis ? Date.parse(named[0].starts ?? '') : NaN) || tickerDate(event)
    if (Number.isFinite(start) && start < options.now - 2 * 86_400_000) continue
    const first: Outcome = tennis ? 'p1' : 'away'
    const second: Outcome = tennis ? 'p2' : 'home'
    const sides = [quoteSide(first, named[0]), ...(tie ? [quoteSide('draw', tie)] : []), quoteSide(second, named[1])]
    if (kalshi && kalshi.home !== null && kalshi.away !== null && !tennis) { sides[0].score = String(kalshi.away); sides[sides.length - 1].score = String(kalshi.home) }
    cards.push({
      id: `${entry.league}:${event}`, league: entry.league, leagueLabel: entry.leagueLabel, group: league.group, eventTicker: event,
      title: kalshi?.title || `${named[0].side} ${tennis ? 'vs' : 'at'} ${named[1].side}`,
      subtitle: [kalshi?.tournament ?? (tennis ? named[0].competition : null), kalshi?.round].filter(Boolean).join(' · '),
      startsAt: start, state: kalshi?.state ?? 'pre', detail: kalshi?.detail ?? '',
      sides, priced: false, ...sum(entry.quotes),
      markets: [], suggestion: null, live: kalshi, research: null, tennis: null, fair: null,
    })
  }
  const rank = { in: 0, pre: 1, post: 2 }
  return cards.sort((a, b) => rank[a.state] - rank[b.state] || (a.startsAt || Infinity) - (b.startsAt || Infinity) || b.volume24h - a.volume24h)
}

/** Suggested matchups, strongest first. */
export const suggestedCards = (cards: readonly EventCard[]) => cards.filter(card => card.suggestion).sort((a, b) => b.suggestion!.score - a.suggestion!.score)
