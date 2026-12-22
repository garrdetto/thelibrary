import { clamp } from '../math'
import type { FairRow } from './board'
import type { EventCard } from './events'
import type { SportGroup } from './leagues'
import type { LiveLineWatch, LiveWatch } from './live-watch'

export type BreakoutGrade = 'breakout' | 'watch' | 'steady'

/** One outcome in play, as odds only: Kalshi's chance at the start and now beside the research projection before the start and now. */
export interface LiveOddsLine {
  id: string
  card: EventCard
  group: SportGroup
  kind: 'winner' | 'total' | 'spread'
  label: string
  underdog: boolean
  /** Kalshi's chance before the start (its 24-hour reference). */
  start: number | null
  now: number | null
  /** The research projection before the start. */
  preModel: number | null
  /** The research projection now: the time left simulated from the current score. */
  liveModel: number | null
  /** Points the odds have moved since the start (now − start). */
  move: number | null
  /** How far the research now sits above the current odds. */
  room: number | null
  /** Share of regulation still to play, when known. */
  remaining: number | null
  grade: BreakoutGrade
  score: number
  headline: string
  reasons: string[]
}

const usable = (value: number | null | undefined) => value !== null && value !== undefined && Number.isFinite(value) && value > 0 && value < 1 ? value : null
const midOf = (row: FairRow) => row.bid !== null && row.bid > 0 && row.ask - row.bid <= 0.2 ? (row.ask + row.bid) / 2 : row.last ?? row.ask
const pct = (value: number) => `${Math.round(value * 100)}%`
const one = (value: number) => value.toFixed(1)
const pts = (value: number) => `${Math.abs(Math.round(value * 100))} point${Math.abs(Math.round(value * 100)) === 1 ? '' : 's'}`

/** American odds for a chance: +150 for 40%, −150 for 60%. */
export function americanOdds(p: number | null | undefined) {
  if (p === null || p === undefined || !Number.isFinite(p) || p <= 0 || p >= 1) return '—'
  const value = p >= 0.5 ? -(p / (1 - p)) * 100 : ((1 - p) / p) * 100
  const rounded = Math.round(value)
  return rounded > 0 ? `+${rounded}` : `−${Math.abs(rounded)}`
}

/**
 * How likely an outcome is to break out from its current odds: the research now above the odds counts most, the pre-match research agreeing
 * adds to it, the odds having drifted away from research that still backs the side adds a little, and all of it shrinks as the clock runs out.
 */
export function breakoutScore(input: { now: number | null; preModel: number | null; liveModel: number | null; start: number | null; remaining: number | null }) {
  const { now, preModel, liveModel, start, remaining } = input
  if (now === null) return { score: -1, grade: 'steady' as BreakoutGrade, room: null }
  const room = liveModel === null ? null : liveModel - now
  const backing = preModel === null ? null : preModel - now
  const drift = start === null ? 0 : Math.max(0, start - now)
  const time = Math.sqrt(clamp(remaining ?? 0.6, 0.05, 1))
  const raw = 0.6 * (room ?? backing ?? 0) + 0.4 * (backing ?? room ?? 0) + (backing !== null && backing > 0 ? 0.25 * drift : 0)
  const score = raw * time
  const backed = backing !== null && backing > 0
  const grade: BreakoutGrade = room !== null && room >= 0.07 && backed ? 'breakout' : (room !== null && room >= 0.04) || (backing !== null && backing >= 0.07 && (room ?? 0) > 0) ? 'watch' : 'steady'
  return { score, grade, room }
}

function researchNotes(card: EventCard) {
  const notes: string[] = []
  const fair = card.fair
  if (fair) {
    if (fair.pre) notes.push(`Before the start the research projected ${fair.away.abbr} ${one(fair.pre.projAway)}, ${fair.home.abbr} ${one(fair.pre.projHome)} (total ${one(fair.pre.projTotal)}) from opponent-adjusted recent form`)
    notes.push(`Now it projects ${fair.away.abbr} ${one(fair.projAway)}, ${fair.home.abbr} ${one(fair.projHome)} from the current score ${fair.away.score}–${fair.home.score}`)
    for (const factor of fair.factors) if (!factor.startsWith('In play')) notes.push(factor)
  }
  if (card.research) for (const signal of card.research.signals.slice(0, 4)) notes.push(`${signal.label}: ${signal.note}`)
  return notes
}

function lineNote(name: string, line: LiveLineWatch | null, signed = false) {
  if (!line) return null
  const fmt = (value: number | null) => value === null ? null : signed ? `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}` : one(value)
  const parts = [
    fmt(line.kalshiPre) !== null ? `Kalshi's line started near ${fmt(line.kalshiPre)}` : null,
    fmt(line.kalshiNow) !== null ? `now ${fmt(line.kalshiNow)}` : null,
    fmt(line.pre) !== null ? `research projected ${fmt(line.pre)} before the start` : null,
    fmt(line.live) !== null ? `${fmt(line.live)} now` : null,
    line.pace !== null ? `on pace for ${one(line.pace)}` : null,
  ].filter(Boolean)
  return parts.length ? `${name}: ${parts.join(', ')}` : null
}

function build(watch: LiveWatch, base: Omit<LiveOddsLine, 'grade' | 'score' | 'room' | 'move' | 'headline' | 'reasons' | 'remaining' | 'card' | 'group'>, extra: (string | null)[]): LiveOddsLine {
  const { card } = watch
  const remaining = watch.remaining
  const { score, grade, room } = breakoutScore({ ...base, remaining })
  const move = base.start !== null && base.now !== null ? base.now - base.start : null
  const reasons: string[] = []
  if (base.start !== null && base.now !== null) reasons.push(`Odds started at ${pct(base.start)} and are ${pct(base.now)} now${move !== null && Math.abs(move) >= 0.01 ? `, ${move > 0 ? 'up' : 'down'} ${pts(move)}` : ''}`)
  else if (base.now !== null) reasons.push(`Odds are ${pct(base.now)} now`)
  if (base.preModel !== null) reasons.push(`Research before the start: ${pct(base.preModel)}`)
  if (base.liveModel !== null) reasons.push(`Research now: ${pct(base.liveModel)}${remaining !== null ? ` with ${Math.round(remaining * 100)}% of regulation left` : ''}`)
  for (const item of extra) if (item) reasons.push(item)
  reasons.push(...researchNotes(card))
  const backed = base.preModel !== null && base.now !== null && base.preModel > base.now
  let headline = `${base.label}: odds in line with the research`
  if (grade === 'breakout') headline = `${base.label}: research ${pts(room ?? 0)} above the odds, and it backed this before the start`
  else if (grade === 'watch') headline = `${base.label}: research sits above the current odds`
  if (grade !== 'steady' && move !== null && move <= -0.05 && backed) reasons.push(`The odds have fallen ${pts(move)} since the start while the research still backs this side, so there is room for them to swing back`)
  if (grade !== 'steady' && remaining !== null) reasons.push(remaining >= 0.4 ? 'Plenty of time left for the odds to move' : remaining >= 0.15 ? 'Some time left for the odds to move' : 'Little time left, so a swing is less likely')
  return { ...base, id: `${card.id}:${base.id}`, card, group: card.group, remaining, move, room, grade, score, headline, reasons }
}

/** The total or spread market nearest even odds now, so each matchup shows one line for each. */
function centreMarket(rows: readonly FairRow[], kind: 'total' | 'spread') {
  let best: FairRow | null = null
  let gap = Infinity
  for (const row of rows) {
    if (row.kind !== kind || row.side !== 'yes' || !row.line) continue
    const now = usable(midOf(row))
    if (now === null) continue
    if (Math.abs(now - 0.5) < gap) { gap = Math.abs(now - 0.5); best = row }
  }
  return best
}

function lineOutcomes(watch: LiveWatch, kind: 'total' | 'spread'): LiveOddsLine[] {
  const rows = watch.card.markets
  const yes = centreMarket(rows, kind)
  if (!yes) return []
  const no = rows.find(row => row.ticker === yes.ticker && row.side === 'no') ?? null
  const yesNow = usable(midOf(yes))
  const yesStart = usable(yes.previous)
  const note = kind === 'total' ? lineNote('Final total', watch.total) : lineNote(`Final margin (${watch.card.sides[watch.card.sides.length - 1]?.short ?? 'home'})`, watch.margin, true)
  const out: LiveOddsLine[] = []
  const sides: { row: FairRow | null; label: string; flip: boolean }[] = [
    { row: yes, label: yes.market, flip: false },
    { row: no, label: no?.market ?? `Not ${yes.market}`, flip: true },
  ]
  for (const side of sides) {
    const now = yesNow === null ? null : side.flip ? 1 - yesNow : yesNow
    const start = yesStart === null ? null : side.flip ? 1 - yesStart : yesStart
    const liveModel = side.row ? side.row.modelP : 1 - yes.modelP
    const preYes = yes.preModelP ?? null
    const preModel = side.row?.preModelP ?? (preYes === null ? null : side.flip ? 1 - preYes : preYes)
    out.push(build(watch, { id: `${side.row?.id ?? `${yes.id}-no`}`, kind, label: side.label, underdog: false, start, now, preModel, liveModel }, [note]))
  }
  return out
}

/**
 * The Live odds list: every outcome in play (each side to win, the over/under and spread nearest even odds), with Kalshi's odds at the start and
 * now beside the research projection before the start and now, ranked by how likely the research says the odds are to break out upward.
 */
export function liveOdds(watches: readonly LiveWatch[]): LiveOddsLine[] {
  const out: LiveOddsLine[] = []
  for (const watch of watches) {
    for (const side of watch.sides) {
      const label = side.key === 'draw' ? `Draw (${watch.card.title})` : `${side.short} to win`
      out.push(build(watch, { id: `win-${side.key}`, kind: 'winner', label, underdog: side.underdog, start: side.kalshiPre, now: side.kalshiNow, preModel: side.preModel, liveModel: side.liveModel }, []))
    }
    out.push(...lineOutcomes(watch, 'total'), ...lineOutcomes(watch, 'spread'))
  }
  return out.sort((a, b) => b.score - a.score || a.card.startsAt - b.card.startsAt)
}

/** Live matchups and breakout candidates per sport, for the sport filter. */
export function liveOddsCounts(lines: readonly LiveOddsLine[]) {
  const counts: Partial<Record<SportGroup, { live: number; breakout: number }>> = {}
  const seen = new Set<string>()
  for (const line of lines) {
    const entry = counts[line.group] ?? { live: 0, breakout: 0 }
    if (!seen.has(line.card.id)) { seen.add(line.card.id); entry.live++ }
    if (line.grade !== 'steady') entry.breakout++
    counts[line.group] = entry
  }
  return counts
}
