import { clamp } from '../math'
import { feePerContract } from '../orderbook'
import type { KalshiQuote } from './markets'
import { blendedElo, matchWin, SERVE_BASE, type Surface, type TennisMatch, type TennisPrediction, type TennisRatings } from './tennis'

const DAY = 86_400_000
const logit = (p: number) => Math.log(p / (1 - p))
const sigmoid = (x: number) => 1 / (1 + Math.exp(-x))
/** Elo points to log-odds: a 400-point gap is a factor of ten. */
const ELO_LOGIT = Math.LN10 / 400

export interface ResearchSignal {
  key: 'form' | 'ratings' | 'serve-return' | 'surface' | 'h2h'
  label: string
  /** Chance player 1 wins under this model alone. */
  pA: number
  weight: number
  note: string
}

export interface Workload {
  /** Matches and sets finished in the six days before the match. */
  matches6d: number
  sets6d: number
  /** Days since the last finished match, or null when there is none in the window. */
  restDays: number | null
  /** Finished matches this player has in the rating window. */
  rated: number
}

export interface MarketRead {
  ask1: number | null
  ask2: number | null
  bid1: number | null
  bid2: number | null
  /** Player 1's chance with Kalshi's margin taken out: mid1 / (mid1 + mid2), or the one book's mid when only one exists. */
  devig: number | null
  /** Sum of the two asks minus one: what buying both sides costs above a dollar. */
  overround: number | null
  /** Widest bid-ask gap of the two books, in dollars. */
  spread: number | null
  /** Change in player 1's last price over the past hour (or since yesterday when there is no hourly snapshot). */
  move: number | null
  volume24h: number
}

export interface TennisResearch {
  id: string
  league: string
  tournament: string
  surface: Surface
  round: string
  startsAt: number
  state: 'pre' | 'in' | 'post'
  p1: string
  p2: string
  signals: ResearchSignal[]
  /** Elo added to player 1 for workload and rust, already in `fair`. */
  fatigueElo: number
  work1: Workload
  work2: Workload
  /** Weighted log-odds blend of the signals plus the workload shift: the research fair chance for player 1. */
  fair: number
  /** Uncertainty in `fair`: the spread of the models around it combined with a sampling term that shrinks with the matches rated. */
  sigma: number
  market: MarketRead
  /** The side to buy, when either side has positive expected value after Kalshi's fee. */
  pick: 1 | 2 | null
  pickP: number
  pickAsk: number | null
  edge: number
  ev: number
  /** Edge divided by sigma: how many standard errors the price sits from the research fair value. */
  z: number
  /** Quarter Kelly stake as a share of bankroll, capped at 5%. */
  kelly: number
  /** Models that put the picked side above its Kalshi price, out of all models. */
  agree: number
  grade: 'A' | 'B' | 'C' | null
  /**
   * underestimated: Kalshi's price for the picked player sits at least one standard error and 3 points below the research fair value;
   * fair: Kalshi's margin-free chance is within one standard error of the research; lean: anything between; thin: one of the players has fewer than
   * eight rated matches, so the research makes no call.
   */
  verdict: 'underestimated' | 'lean' | 'fair' | 'thin'
  /** The pair's previous meetings in the window, newest first, from player 1's side. */
  meetings: { date: string; tournament: string; surface: Surface; won: boolean; score: string }[]
  flags: string[]
}

interface Sided { quote: KalshiQuote; yesIs: 1 | 2 }

function workload(matches: readonly TennisMatch[], player: string, at: number): Workload {
  const mine = matches.filter(match => match.state === 'post' && match.winner && match.at < at && (match.p1.id === player || match.p2.id === player))
  const recent = mine.filter(match => match.at >= at - 6 * DAY)
  const last = mine.reduce((latest, match) => Math.max(latest, match.at), -Infinity)
  return {
    matches6d: recent.length,
    // A result without a score counts as two sets.
    sets6d: recent.reduce((sum, match) => sum + (match.sets.length || 2), 0),
    restDays: Number.isFinite(last) ? Math.max(0, (at - last) / DAY) : null,
    rated: mine.length,
  }
}

/**
 * Workload and rust as an Elo shift for player 1: −6 Elo for each set played in the last six days beyond the opponent's (capped at 40), and −25 Elo
 * for a player coming back after more than 45 days without a finished match. A heuristic, shown on the card, not fitted.
 */
export function fatigueShift(a: Workload, b: Workload) {
  const load = clamp(-6 * (a.sets6d - b.sets6d), -40, 40)
  const rust = (b.restDays !== null && b.restDays > 45 ? 25 : 0) - (a.restDays !== null && a.restDays > 45 ? 25 : 0)
  return load + rust
}

/** Bayesian win rate on the surface (two wins and two losses of prior), combined by log5: p = r_A(1 − r_B) / (r_A(1 − r_B) + r_B(1 − r_A)). */
function surfaceSignal(matches: readonly TennisMatch[], a: string, b: string, surface: Surface, at: number) {
  const record = (player: string) => matches.reduce((sum, match) => {
    if (match.state !== 'post' || !match.winner || match.at >= at || match.surface !== surface) return sum
    if (match.p1.id !== player && match.p2.id !== player) return sum
    const won = (match.winner === 1) === (match.p1.id === player)
    return [sum[0] + (won ? 1 : 0), sum[1] + 1]
  }, [0, 0])
  const [winsA, playedA] = record(a)
  const [winsB, playedB] = record(b)
  const rA = (winsA + 2) / (playedA + 4)
  const rB = (winsB + 2) / (playedB + 4)
  return { p: rA * (1 - rB) / (rA * (1 - rB) + rB * (1 - rA)), winsA, playedA, winsB, playedB }
}

function mid(bid: number | null, ask: number | null) {
  if (bid !== null && ask !== null && bid > 0) return (bid + ask) / 2
  return ask
}

function marketRead(one: KalshiQuote | undefined, two: KalshiQuote | undefined): MarketRead {
  // A single book per match prices player 2 as its No side.
  const ask1 = one?.yesAsk ?? (two ? two.noAsk : null)
  const ask2 = two?.yesAsk ?? (one ? one.noAsk : null)
  const bid1 = one?.yesBid ?? (two ? two.noBid : null)
  const bid2 = two?.yesBid ?? (one ? one.noBid : null)
  const mid1 = mid(bid1, ask1)
  const mid2 = mid(bid2, ask2)
  const devig = mid1 !== null && mid2 !== null && mid1 + mid2 > 0 ? mid1 / (mid1 + mid2) : mid1 ?? (mid2 !== null ? 1 - mid2 : null)
  const spreads = [ask1 !== null && bid1 !== null && bid1 > 0 ? ask1 - bid1 : null, ask2 !== null && bid2 !== null && bid2 > 0 ? ask2 - bid2 : null].filter((value): value is number => value !== null)
  const lastOf = (quote: KalshiQuote | undefined) => quote ? { now: quote.last, then: quote.hourAgo ?? quote.previous } : null
  const trace = lastOf(one) ?? (two ? { now: two.last !== null ? 1 - two.last : null, then: (two.hourAgo ?? two.previous) !== null ? 1 - (two.hourAgo ?? two.previous)! : null } : null)
  return {
    ask1, ask2, bid1, bid2, devig,
    overround: ask1 !== null && ask2 !== null ? ask1 + ask2 - 1 : null,
    spread: spreads.length ? Math.max(...spreads) : null,
    move: trace && trace.now !== null && trace.then !== null && trace.then > 0 ? trace.now - trace.then : null,
    volume24h: (one?.volume24h ?? 0) + (two?.volume24h ?? 0),
  }
}

const pctText = (p: number) => `${Math.round(p * 100)}%`
const centsText = (p: number) => `${Math.round(p * 100)}¢`

/**
 * Researches one Kalshi tennis matchup with five independent reads of player 1's chance:
 *   form: the analyzer's main model (surface Elo + last-10 form + head-to-head, blended with serve-return points when both have stats);
 *   ratings: surface-blended Elo alone, through the serve-point chain;
 *   serve-return: Barnett–Clarke on opponent-adjusted last-10 serve and return points alone (when both have stats in four or more);
 *   surface: each player's shrunk win rate on this surface, by log5;
 *   h2h: the ratings read shifted by the head-to-head residual, when they have met.
 * Fair = σ(Σ wᵢ·logit pᵢ / Σ wᵢ + fatigue · ln10/400). Uncertainty σ = √(model spread² + 0.6·p(1 − p) / (n + 6)), n the smaller count of rated matches.
 * A side is picked when its net EV after the fee is positive; the grade needs EV, z = edge/σ and model agreement.
 */
export function researchTennis(ratings: TennisRatings, matches: readonly TennisMatch[], match: TennisMatch, prediction: TennisPrediction, now: number, books: readonly Sided[], league: string): TennisResearch {
  const at = Math.min(now, match.at)
  const a = match.p1.id
  const b = match.p2.id
  const base = ratings.serveBase[match.surface] ?? SERVE_BASE[match.tour][match.surface]
  const chain = (gap: number) => {
    const move = clamp(ratings.k * gap / 2, -0.2, 0.2)
    return matchWin(clamp(base + move, 0.3, 0.9), clamp(base - move, 0.3, 0.9), match.bestOf)
  }
  const eloGap = blendedElo(ratings, a, match.surface) - blendedElo(ratings, b, match.surface)
  const work1 = workload(matches, a, at)
  const work2 = workload(matches, b, at)
  const signals: ResearchSignal[] = [
    { key: 'form', label: 'Form model', pA: prediction.pA, weight: 0.4, note: prediction.method === 'serve-return' ? 'Elo, last-10 form and H2H, blended with serve and return points' : 'Elo, last-10 form and H2H' },
    { key: 'ratings', label: 'Surface Elo', pA: chain(eloGap), weight: 0.25, note: `Elo gap ${eloGap >= 0 ? '+' : ''}${Math.round(eloGap)} on ${match.surface}, no form` },
  ]
  const { lastA, lastB } = prediction
  if (lastA.statMatches >= 4 && lastB.statMatches >= 4) {
    const serveA = clamp(base + (lastA.serveAdj - base) - (lastB.returnAdj - (1 - base)), 0.3, 0.9)
    const serveB = clamp(base + (lastB.serveAdj - base) - (lastA.returnAdj - (1 - base)), 0.3, 0.9)
    signals.push({ key: 'serve-return', label: 'Serve and return points', pA: matchWin(serveA, serveB, match.bestOf), weight: 0.25, note: `Serve points ${pctText(serveA)} vs ${pctText(serveB)} from ${lastA.statMatches} and ${lastB.statMatches} matches with stats` })
  }
  const surface = surfaceSignal(matches, a, b, match.surface, at)
  if (surface.playedA + surface.playedB >= 4) signals.push({ key: 'surface', label: 'Surface record', pA: surface.p, weight: 0.1, note: `${surface.winsA}-${surface.playedA - surface.winsA} vs ${surface.winsB}-${surface.playedB - surface.winsB} on ${match.surface}` })
  const meetings = prediction.h2h.wins + prediction.h2h.losses
  if (meetings) signals.push({ key: 'h2h', label: 'Head to head', pA: chain(eloGap + prediction.h2h.shift), weight: 0.05 + 0.03 * Math.min(meetings, 5), note: `${prediction.h2h.wins}-${prediction.h2h.losses}, worth ${prediction.h2h.shift >= 0 ? '+' : ''}${Math.round(prediction.h2h.shift)} Elo` })
  const fatigueElo = fatigueShift(work1, work2)
  const weightSum = signals.reduce((sum, signal) => sum + signal.weight, 0)
  const meanLogit = signals.reduce((sum, signal) => sum + signal.weight * logit(clamp(signal.pA, 0.01, 0.99)), 0) / weightSum
  const fair = clamp(sigmoid(meanLogit + fatigueElo * ELO_LOGIT), 0.01, 0.99)
  const modelSd = Math.sqrt(signals.reduce((sum, signal) => sum + signal.weight * (signal.pA - fair) ** 2, 0) / weightSum)
  const rated = Math.min(work1.rated, work2.rated)
  const sigma = Math.sqrt(modelSd ** 2 + 0.15 / (rated + 6) * fair * (1 - fair) * 4)

  const one = books.find(book => book.yesIs === 1)?.quote
  const two = books.find(book => book.yesIs === 2)?.quote
  const market = marketRead(one, two)
  const side = (p: number, ask: number | null) => {
    if (ask === null || ask <= 0 || ask >= 1) return null
    const unit = ask + feePerContract(ask)
    return { p, ask, edge: p - ask, ev: p / unit - 1, unit }
  }
  const options = [side(fair, market.ask1), side(1 - fair, market.ask2)]
  const bestIndex = options[0] && (!options[1] || options[0].ev >= options[1].ev) ? 0 : options[1] ? 1 : -1
  const best = bestIndex >= 0 ? options[bestIndex] : null
  // An unrated player sits near the starting rating, so every model says about even and any underdog price looks cheap: make no call.
  const enough = rated >= MIN_RATED
  const pick: 1 | 2 | null = enough && best && best.ev > 0 ? (bestIndex === 0 ? 1 : 2) : null
  const pickedSignal = (signal: ResearchSignal) => pick === 1 ? signal.pA : 1 - signal.pA
  const agree = pick && best ? signals.filter(signal => pickedSignal(signal) > best.ask).length : 0
  const z = best ? best.edge / Math.max(sigma, 0.01) : 0
  const kelly = pick && best ? clamp(0.25 * (best.p - best.unit) / (1 - best.unit), 0, 0.05) : 0
  const allAgree = agree === signals.length
  const grade: TennisResearch['grade'] = !pick || !best ? null
    : best.ev >= 0.06 && z >= 1 && allAgree ? 'A'
    : best.ev >= 0.03 && z >= 0.6 && agree >= Math.ceil(signals.length / 2) ? 'B'
    : 'C'

  const verdict: TennisResearch['verdict'] = !enough ? 'thin' : pick && best && z >= 1 && best.edge >= 0.03 ? 'underestimated'
    : market.devig === null || Math.abs(market.devig - fair) <= sigma ? 'fair' : 'lean'
  const meetingRows = matches
    .filter(item => item.state === 'post' && item.winner && item.at < at && ((item.p1.id === a && item.p2.id === b) || (item.p1.id === b && item.p2.id === a)))
    .sort((x, y) => y.at - x.at)
    .map(item => {
      const first = item.p1.id === a
      return { date: item.date, tournament: item.tournament, surface: item.surface, won: (item.winner === 1) === first, score: item.sets.map(([x, y]) => first ? `${x}-${y}` : `${y}-${x}`).join(' ') }
    })
  const flags: string[] = []
  const name = (side: 1 | 2) => side === 1 ? match.p1.short : match.p2.short
  if (pick && best) {
    flags.push(`${agree} of ${signals.length} models price ${name(pick)} above Kalshi's ${centsText(best.ask)}`)
    if (best.ask < 0.5 && best.edge >= 0.05) flags.push(`Underdog: ${name(pick)} at ${centsText(best.ask)} against a fair ${centsText(best.p)}`)
  }
  if (market.move !== null && Math.abs(market.move) >= 0.03 && pick) {
    const towardPick = (pick === 1 ? market.move : -market.move) > 0
    flags.push(`Kalshi moved ${market.move > 0 ? '+' : ''}${Math.round(market.move * 100)}¢ on ${match.p1.short} lately, ${towardPick ? 'toward' : 'away from'} the research side`)
  }
  if (market.spread !== null && market.spread >= 0.06) flags.push(`Thin book: a ${Math.round(market.spread * 100)}¢ bid-ask gap`)
  if (market.overround !== null && market.overround >= 0.05) flags.push(`Kalshi charges a ${Math.round(market.overround * 100)}¢ margin across both players`)
  if (market.devig !== null && Math.abs(market.devig - fair) >= 0.08) flags.push(`Research fair ${pctText(fair)} vs Kalshi's ${pctText(market.devig)} for ${match.p1.short} with the margin taken out`)
  for (const [side, work] of [[1, work1], [2, work2]] as const) {
    if (work.sets6d >= 8) flags.push(`${name(side)} played ${work.sets6d} sets in ${work.matches6d} matches over the last six days`)
    if (work.restDays !== null && work.restDays > 45) flags.push(`${name(side)} has not finished a match in ${Math.round(work.restDays)} days`)
    if (work.rated < MIN_RATED) flags.push(`Too little data on ${name(side)} to make a call: ${work.rated} rated matches`)
  }
  if (modelSd >= 0.08) flags.push(`The models disagree: they spread ${Math.round(modelSd * 100)} points around the fair value`)
  return {
    id: match.id, league, tournament: match.tournament, surface: match.surface, round: match.round, startsAt: match.at, state: match.state,
    p1: match.p1.name, p2: match.p2.name,
    signals, fatigueElo, work1, work2, fair, sigma, market,
    pick, pickP: best ? best.p : fair, pickAsk: best ? best.ask : null, edge: best ? best.edge : 0, ev: best ? best.ev : 0, z, kelly, agree, grade, verdict, meetings: meetingRows, flags,
  }
}

/** Fewest finished matches in the rating window for the research to make a call on a player. */
export const MIN_RATED = 8

const GRADE_ORDER = { A: 0, B: 1, C: 2 } as const

/** Graded matchups first (A, then B, then C), each by z then EV; matches with no positive side last, by start time. */
export function rankResearch(items: readonly TennisResearch[]) {
  return [...items].sort((x, y) => {
    if (x.grade && y.grade) return GRADE_ORDER[x.grade] - GRADE_ORDER[y.grade] || y.z - x.z || y.ev - x.ev
    if (x.grade || y.grade) return x.grade ? -1 : 1
    return x.startsAt - y.startsAt
  })
}
