import { feePerContract } from '@/lib/sports-desk/orderbook'
import type { ScanFlag } from '@/lib/sports-desk/fair/benchmarks'
import type { FairRow } from '@/lib/sports-desk/fair/board'
import type { EventCard } from '@/lib/sports-desk/fair/events'

/** A chance as Kalshi writes it: whole percent, "<1%" and ">99%" at the ends. */
export function chance(value: number | null | undefined) {
  if (value === null || value === undefined || !Number.isFinite(value)) return '—'
  if (value < 0.01) return '<1%'
  if (value > 0.99) return '>99%'
  return `${Math.round(value * 100)}%`
}

/** A contract price in whole cents. */
export const price = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? '—' : `${Math.round(value * 100)}¢`

/** Points of edge with a sign: "+5.2". */
export const points = (value: number) => `${value >= 0 ? '+' : '−'}${Math.abs(value * 100).toFixed(1)}`

/** Contract volume the way Kalshi shows it: $2.3M, $41K, $950. */
export function volume(value: number) {
  if (!Number.isFinite(value) || value <= 0) return '$0'
  if (value >= 1e6) return `$${(value / 1e6).toFixed(value >= 1e7 ? 0 : 1)}M`
  if (value >= 1e3) return `$${(value / 1e3).toFixed(value >= 1e4 ? 0 : 1)}K`
  return `$${Math.round(value)}`
}

const dayKey = (at: number) => new Date(at).toDateString()

/** "Live", "Today", "Tomorrow" or the weekday and date, for grouping matchups the way Kalshi's schedule does. */
export function dayLabel(card: EventCard, now: number) {
  if (card.state === 'in') return 'Live'
  if (!Number.isFinite(card.startsAt) || !card.startsAt) return 'Upcoming'
  if (dayKey(card.startsAt) === dayKey(now)) return 'Today'
  if (dayKey(card.startsAt) === dayKey(now + 86_400_000)) return 'Tomorrow'
  return new Date(card.startsAt).toLocaleDateString([], { weekday: 'long', month: 'short', day: 'numeric' })
}

/** Start time, or the live clock. */
export function when(card: EventCard, now: number) {
  if (card.state === 'in') return card.detail || 'Live'
  if (!Number.isFinite(card.startsAt) || !card.startsAt) return ''
  const minutes = Math.round((card.startsAt - now) / 60_000)
  if (minutes > 0 && minutes < 60) return `Starts in ${minutes}m`
  if (minutes <= 0 && minutes > -180) return 'Starting'
  return new Date(card.startsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
}

/** How long ago, for freshness lines: "12s ago", "3m ago". */
export function ago(at: number | null, now: number) {
  if (!at) return 'not yet'
  const seconds = Math.max(0, Math.round((now - at) / 1000))
  return seconds < 60 ? `${seconds}s ago` : seconds < 3600 ? `${Math.round(seconds / 60)}m ago` : `${Math.round(seconds / 3600)}h ago`
}

/** Series colours for a matchup's outcomes, in a fixed order (first, draw, second), from the page's palette tokens. */
export const SERIES_COLORS = ['var(--kpa-s1)', 'var(--kpa-s2)', 'var(--kpa-s3)']
export const sideColor = (card: EventCard, index: number) => card.sides.length === 3 ? SERIES_COLORS[index] : SERIES_COLORS[index === 0 ? 0 : 2]

/** "Est. True: 68% vs Ask: 59% | +$0.09 EV | Source: Analyzer model + Polymarket" */
export const flagText = (flag: ScanFlag) => `Est. True: ${Math.round(flag.estimated_true_prob * 100)}% vs Ask: ${Math.round(flag.ask * 100)}¢ | ${flag.ev_per_contract >= 0 ? '+' : '−'}$${Math.abs(flag.ev_per_contract).toFixed(2)} EV per contract | Source: ${flag.benchmark_source}`

/** Kalshi's payout per dollar at a price, the way Kalshi writes it: a 96¢ contract pays "1.04x". */
export function payout(ask: number | null | undefined) {
  if (ask === null || ask === undefined || !Number.isFinite(ask) || ask <= 0 || ask >= 1) return '—'
  return `${(1 / ask).toFixed(2)}x`
}

/** The same payout after Kalshi's fee on one contract. */
export function payoutAfterFee(ask: number | null | undefined) {
  if (ask === null || ask === undefined || !Number.isFinite(ask) || ask <= 0 || ask >= 1) return '—'
  return `${(1 / (ask + feePerContract(ask))).toFixed(2)}x`
}

/** A price read as the chance Kalshi is charging for: 96¢ is 96%. */
export const implied = (ask: number | null | undefined) => ask === null || ask === undefined || !Number.isFinite(ask) ? '—' : `${(ask * 100).toFixed(ask * 100 % 1 ? 1 : 0)}%`

/** The key points behind a flagged contract's estimate, for its (i) button: the readings, the gap to Kalshi, the checks it passed and the research notes. */
export function flagPoints(flag: ScanFlag, card?: EventCard | null): string[] {
  const out: string[] = []
  const readings = flag.benchmarks.map(reading => `${reading.source} ${chance(reading.prob)}`).join(', ')
  out.push(`Estimated true chance ${chance(flag.estimated_true_prob)}: the mean of ${flag.benchmarks.length === 1 ? 'one reading' : `${flag.benchmarks.length} readings`} (${readings}).`)
  out.push(`Kalshi asks ${price(flag.ask)} (${implied(flag.ask)} implied, pays ${payout(flag.ask)}; ${payoutAfterFee(flag.ask)} after the fee), so the estimate is ${(flag.edge * 100).toFixed(1)} points higher.`)
  out.push(`Expected value ${flag.ev_per_dollar >= 0 ? '+' : ''}${(flag.ev_per_dollar * 100).toFixed(1)}% per dollar after Kalshi's fee; a quarter-Kelly stake is ${(flag.kelly_fraction * 100).toFixed(1)}% of bankroll.`)
  if (flag.spread !== null) out.push(`The ${flag.side === 'yes' ? 'Yes' : 'No'} book is ${price(flag.spread)} wide between bid and ask${flag.spread <= 0.02 ? ', a tight market' : ''}.`)
  if (flag.benchmarks.length === 1) out.push(`Only the analyzer's own model reads this matchup (no Polymarket price), so it must sit within 15 points of Kalshi's midpoint to be flagged.`)
  if (flag.bias === 'favourite') out.push('Heavy favourite (85¢ or more): small edges here are common, and one upset loses most of the stake.')
  if (flag.bias === 'longshot') out.push('Longshot (15¢ or less): prediction markets often overprice these, so treat the edge with care.')
  if (flag.held) out.push(`Held back: ${flag.held}`)
  for (const reading of flag.benchmarks) if (reading.detail) out.push(`${reading.source}: ${reading.detail}`)
  if (card?.research) out.push(...card.research.flags)
  if (card?.fair?.factors.length) out.push(`Adjustments in the model: ${card.fair.factors.join(', ')}.`)
  return [...new Set(out)]
}

/** Key points behind a suggestion, for its (i) button. */
export function suggestionPoints(card: EventCard): string[] {
  const suggestion = card.suggestion
  if (!suggestion) return []
  const row = suggestion.row
  const out = [
    `Kalshi asks ${price(row.ask)} for ${row.market} (${implied(row.ask)} implied, pays ${payout(row.ask)}); the model says ${chance(row.modelP)}.`,
    `Edge ${points(row.edge)} points, expected value ${(row.ev * 100).toFixed(1)}% per dollar after the fee.`,
    ...suggestion.reasons,
  ]
  if (card.research) out.push(...card.research.flags)
  if (card.fair?.factors.length) out.push(`Adjustments in the model: ${card.fair.factors.join(', ')}.`)
  return [...new Set(out)]
}

/** Kalshi's main spread and total lines for a matchup: the Yes side priced nearest 50¢, as Kalshi lists them beside the moneyline. */
export function mainLines(card: EventCard): { label: string; row: FairRow }[] {
  const pick = (kind: FairRow['kind']) => card.markets.filter(row => row.kind === kind && row.side === 'yes').sort((a, b) => Math.abs(a.ask - 0.5) - Math.abs(b.ask - 0.5))[0]
  return ([['Spread', pick('spread')], ['Total', pick('total')], ['Games', pick('games')]] as const).flatMap(([label, row]) => row ? [{ label, row }] : [])
}
