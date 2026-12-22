import { clamp, normalInv } from '../math'
import type { FairRow, Outcome } from './board'
import type { EventCard } from './events'
import type { SportGroup } from './leagues'

/** One outcome in play: the model before the start and now, and Kalshi's chance before the start and now. */
export interface LiveSideWatch {
  key: Outcome
  name: string
  short: string
  score: string | null
  preModel: number | null
  kalshiPre: number | null
  kalshiNow: number | null
  liveModel: number | null
  /** The side Kalshi priced lower before the start (or now, when there is no earlier price). */
  underdog: boolean
}

/** A matchup's final total or home margin four ways: the pre-match projection, what Kalshi's ladder implied before the start and implies now, and the live projection. */
export interface LiveLineWatch {
  pre: number | null
  kalshiPre: number | null
  kalshiNow: number | null
  live: number | null
  /** Points so far (total) or the current home margin. */
  current: number
  /** Total only: the final total at the current scoring rate. */
  pace: number | null
  /** Kalshi now minus the pre-match projection, in units of the pre-match spread: large means the market has moved far from the research. */
  drift: number | null
}

export type LiveSignalGrade = 'strong' | 'lean'

/** A live price the model puts above Kalshi's ask, with whether the pre-match research agreed. */
export interface LiveSignal {
  row: FairRow
  grade: LiveSignalGrade
  /** The pre-match projection also put this side above the current price. */
  backed: boolean
  /** Kalshi's price for this side before the start. */
  pricePre: number | null
  headline: string
  reasons: string[]
  score: number
}

export interface LiveWatch {
  card: EventCard
  sides: LiveSideWatch[]
  total: LiveLineWatch | null
  margin: LiveLineWatch | null
  signals: LiveSignal[]
  /** Share of regulation still to play, when known. */
  remaining: number | null
}

export interface LiveWatchOptions {
  /** The page's minimum model edge; live signals need at least 4 points. */
  minEdge: number
}

const usable = (value: number | null | undefined) => value !== null && value !== undefined && Number.isFinite(value) && value > 0 && value < 1 ? value : null

const midOf = (row: FairRow) => row.bid !== null && row.bid > 0 && row.ask - row.bid <= 0.2 ? (row.ask + row.bid) / 2 : row.last ?? row.ask

/** Kalshi's chance for the YES side of a row's market before the start: its price 24 hours ago (Kalshi's reference price). */
const yesBefore = (row: FairRow) => usable(row.previous)

/** Kalshi's chance for the YES side of a row's market now. */
const yesNow = (row: FairRow) => {
  const mid = midOf(row)
  return usable(row.side === 'yes' ? mid : 1 - mid)
}

/**
 * The final number a ladder of over/under (or win-by) markets implies: each market at line L with chance p for "above L" gives a median
 * L + sd·Φ⁻¹(p) under a normal spread, averaged with weight p(1 − p) so the markets nearest 50¢ count most.
 */
export function impliedLine(points: readonly { line: number; above: number }[], sd: number) {
  let weight = 0
  let sum = 0
  for (const point of points) {
    if (!Number.isFinite(point.line) || !Number.isFinite(point.above)) continue
    const p = clamp(point.above, 0.03, 0.97)
    const w = p * (1 - p)
    sum += w * (point.line + Math.max(sd, 0.5) * normalInv(p))
    weight += w
  }
  return weight > 0 ? sum / weight : null
}

/** One reading per market (its YES row), as the chance the final number is above its line. */
function ladder(rows: readonly FairRow[], kind: 'total' | 'spread', when: 'pre' | 'now') {
  const seen = new Set<string>()
  const out: { line: number; above: number }[] = []
  for (const row of rows) {
    if (row.kind !== kind || !row.line || seen.has(row.ticker)) continue
    const yes = when === 'pre' ? yesBefore(row) : yesNow(row)
    if (yes === null) continue
    seen.add(row.ticker)
    const { value, yes: side } = row.line
    if (side === 'over') out.push({ line: value, above: yes })
    else if (side === 'under') out.push({ line: value, above: 1 - yes })
    else if (side === 'home') out.push({ line: value, above: yes })
    else out.push({ line: -value, above: 1 - yes })
  }
  return out
}

const LIVE_MIN_EDGE = 0.04
const MAX_SPREAD = 0.08

const pct = (value: number) => `${Math.round(value * 100)}%`
const cents = (value: number) => `${Math.round(value * 100)}¢`
const one = (value: number) => value.toFixed(1)

function signalFor(row: FairRow, watch: Omit<LiveWatch, 'signals'>, minEdge: number): LiveSignal | null {
  if (row.state !== 'in' || row.ask < 0.05 || row.ask > 0.95) return null
  if (row.edge < Math.max(minEdge, LIVE_MIN_EDGE) || row.ev <= 0) return null
  if (row.bid !== null && row.bid > 0 && row.ask - row.bid > MAX_SPREAD) return null
  const pre = row.preModelP ?? null
  const backed = pre !== null && pre > row.ask
  const yesPre = yesBefore(row)
  const pricePre = yesPre === null ? null : row.side === 'yes' ? yesPre : 1 - yesPre
  const reasons: string[] = [`Kalshi ${cents(row.ask)} now${pricePre !== null ? `, ${cents(pricePre)} before the start` : ''} · live model ${pct(row.modelP)} (+${one(row.edge * 100)} pts)`]
  let headline = `${row.market} looks underpriced in play`
  if (row.kind === 'total' && watch.total) {
    const { pre: projected, live, pace, kalshiNow } = watch.total
    reasons.push(`Projected final ${live !== null ? one(live) : '—'}${projected !== null ? ` (pre-match ${one(projected)})` : ''}${pace !== null ? `, on pace for ${one(pace)}` : ''}${kalshiNow !== null ? `; Kalshi implies ${one(kalshiNow)}` : ''}`)
    headline = `${row.market}: the live total looks mispriced`
  } else if (row.kind === 'spread' && watch.margin) {
    const { pre: projected, live } = watch.margin
    const home = watch.card.sides[watch.card.sides.length - 1]?.short ?? 'Home'
    reasons.push(`Projected ${home} margin ${live !== null ? one(live) : '—'}${projected !== null ? ` (pre-match ${one(projected)})` : ''}`)
  } else if (row.kind === 'winner') {
    const side = watch.sides.find(item => item.key === row.outcome)
    const team = side?.short ?? row.market.replace(/ to win$/, '')
    const backing = row.side === 'yes'
    if (side?.underdog && backing) headline = `${team} (underdog) looks underpriced in play`
    else if (backing) headline = `${team} looks underpriced in play`
    else headline = `${row.market} looks underpriced in play`
  }
  if (pre !== null) reasons.push(backed ? `Pre-match research also put this side at ${pct(pre)}, above the price` : `Pre-match research had this side at ${pct(pre)}; the edge comes from the live score alone`)
  if (pricePre !== null && pricePre - row.ask >= 0.1 && backed) reasons.push(`Kalshi has moved ${Math.round((pricePre - row.ask) * 100)} points away from it since the start`)
  reasons.push(`EV ${(row.ev * 100).toFixed(1)}% after Kalshi's fee`)
  const grade: LiveSignalGrade = backed && row.edge >= 0.07 ? 'strong' : 'lean'
  const score = row.edge * 10 + row.ev * 3 + (backed ? 1 : 0) + (grade === 'strong' ? 1 : 0)
  return { row, grade, backed, pricePre, headline, reasons, score }
}

function sidesOf(card: EventCard): LiveSideWatch[] {
  const fair = card.fair
  const tennis = card.tennis
  const sides = card.sides.map(side => {
    const market = side.yes ?? side.no
    const preYes = market ? yesBefore(market) : null
    let preModel: number | null = null
    if (fair?.pre) preModel = side.key === 'home' ? fair.pre.pHome : side.key === 'away' ? fair.pre.pAway : side.key === 'draw' ? fair.pre.pDraw : null
    else if (tennis) preModel = side.key === 'p1' ? tennis.prediction.pA : side.key === 'p2' ? 1 - tennis.prediction.pA : null
    return { key: side.key, name: side.name, short: side.short, score: side.score, preModel, kalshiPre: preYes, kalshiNow: usable(side.chance), liveModel: card.priced ? side.model : null, underdog: false }
  })
  if (sides.length === 2) {
    const [a, b] = sides
    if (a.kalshiPre === null && b.kalshiPre !== null) a.kalshiPre = 1 - b.kalshiPre
    if (b.kalshiPre === null && a.kalshiPre !== null) b.kalshiPre = 1 - a.kalshiPre
  }
  const named = sides.filter(side => side.key !== 'draw')
  const basis = (side: LiveSideWatch) => side.kalshiPre ?? side.preModel ?? side.kalshiNow
  if (named.length === 2 && basis(named[0]) !== null && basis(named[1]) !== null && basis(named[0]) !== basis(named[1])) {
    const dog = basis(named[0])! < basis(named[1])! ? named[0] : named[1]
    dog.underdog = true
  }
  return sides
}

function linesOf(card: EventCard): { total: LiveLineWatch | null; margin: LiveLineWatch | null; remaining: number | null } {
  const fair = card.fair
  if (!fair) return { total: null, margin: null, remaining: null }
  const rows = card.markets
  const remaining = fair.remaining ?? null
  const scored = fair.home.score + fair.away.score
  const elapsed = remaining === null ? 0 : 1 - remaining
  const preTotalSd = fair.pre?.totalSd ?? fair.totalSd
  const preMarginSd = fair.pre?.marginSd ?? fair.marginSd ?? fair.totalSd
  const liveMarginSd = fair.marginSd ?? fair.totalSd
  const totalPre = impliedLine(ladder(rows, 'total', 'pre'), preTotalSd)
  const totalNow = impliedLine(ladder(rows, 'total', 'now'), fair.totalSd)
  const marginPre = impliedLine(ladder(rows, 'spread', 'pre'), preMarginSd)
  const marginNow = impliedLine(ladder(rows, 'spread', 'now'), liveMarginSd)
  const preTotal = fair.pre?.projTotal ?? null
  const preMargin = fair.pre ? fair.pre.projHome - fair.pre.projAway : null
  const total: LiveLineWatch = {
    pre: preTotal, kalshiPre: totalPre, kalshiNow: totalNow, live: fair.projTotal, current: scored,
    pace: elapsed >= 0.1 ? scored / elapsed : null,
    drift: preTotal !== null && totalNow !== null && preTotalSd > 0 ? (totalNow - preTotal) / preTotalSd : null,
  }
  const margin: LiveLineWatch = {
    pre: preMargin, kalshiPre: marginPre, kalshiNow: marginNow, live: fair.projHome - fair.projAway, current: fair.home.score - fair.away.score, pace: null,
    drift: preMargin !== null && marginNow !== null && preMarginSd > 0 ? (marginNow - preMargin) / preMarginSd : null,
  }
  return { total, margin, remaining }
}

/**
 * Every matchup in play, for the Live odds tab: each side's win chance before the start and now (model and Kalshi), the final total and margin
 * the same four ways, and the live prices the model puts at least 4 points above Kalshi's ask ("strong" when the pre-match research agreed and
 * the edge is 7 points or more). The live model simulates only the time left from the current score; the pre-match one is the full projection.
 */
export function liveWatches(cards: readonly EventCard[], options: LiveWatchOptions): LiveWatch[] {
  const out: LiveWatch[] = []
  for (const card of cards) {
    if (card.state !== 'in' || !card.priced) continue
    const base = { card, sides: sidesOf(card), ...linesOf(card) }
    const seen = new Set<string>()
    const signals: LiveSignal[] = []
    for (const row of [...card.sides.flatMap(side => [side.yes, side.no]), ...card.markets]) {
      if (!row || seen.has(row.id)) continue
      seen.add(row.id)
      const signal = signalFor(row, base, options.minEdge)
      if (signal) signals.push(signal)
    }
    signals.sort((a, b) => b.score - a.score)
    const best = new Map<string, LiveSignal>()
    for (const signal of signals) {
      const key = signal.row.kind === 'winner' ? 'winner' : `${signal.row.kind}:${signal.row.line?.yes === 'home' || signal.row.line?.yes === 'away' ? signal.row.line.yes : ''}${signal.row.side}`
      if (!best.has(key)) best.set(key, signal)
    }
    out.push({ ...base, signals: [...best.values()].slice(0, 4) })
  }
  return out.sort((a, b) => (b.signals[0]?.score ?? 0) - (a.signals[0]?.score ?? 0) || a.card.startsAt - b.card.startsAt)
}

/** Live matchups per sport, for the sport switches. */
export function liveCounts(watches: readonly LiveWatch[]) {
  const counts: Partial<Record<SportGroup, { live: number; signals: number }>> = {}
  for (const watch of watches) {
    const entry = counts[watch.card.group] ?? { live: 0, signals: 0 }
    entry.live++
    entry.signals += watch.signals.length
    counts[watch.card.group] = entry
  }
  return counts
}
