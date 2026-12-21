import { beta, betaFromInterval, clamp, hashSeed, mulberry32, quantile } from './math'
import { feePerContract, kellyFraction } from './orderbook'
import type { Combo, ComboRequest, ComboStats, Leg } from './types'

export const DEFAULT_REQUEST: ComboRequest = {
  sports: ['NBA', 'NFL', 'MLB', 'NHL', 'NCAAB', 'NCAAF'],
  mode: 'hybrid',
  count: 8,
  legs: 0,
  legFloor: 0.55,
  payoutMin: 1.05,
  payoutMax: 1.4,
  minEdge: 0.005,
  exposureCap: 0.5,
  objective: 'sharpe',
  bankroll: 25000,
  kellyMultiplier: 0.25,
  trials: 10000,
  seed: 1,
}

export function eligibleLegs(legs: readonly Leg[], request: ComboRequest) {
  const allowed = new Set(request.sports)
  const best = new Map<string, Leg>()
  for (const leg of legs) {
    if (!allowed.has(leg.sport)) continue
    if (request.mode === 'live' && leg.state !== 'LIVE') continue
    if (request.mode === 'pre' && leg.state !== 'PRE') continue
    if (leg.prob.p < request.legFloor || leg.edge < request.minEdge) continue
    if (!(leg.costPerContract > 0 && leg.costPerContract < 1)) continue
    const current = best.get(leg.matchupId)
    if (!current || leg.edge > current.edge) best.set(leg.matchupId, leg)
  }
  return [...best.values()]
}

interface Quick { prob: number; price: number; unit: number; edge: number; sd: number }

/** Combo priced as one contract on independent legs: the market price is the product of each leg's VWAP, with Kalshi's fee charged on that price. */
function quick(legs: readonly Leg[]): Quick {
  const prob = legs.reduce((product, leg) => product * leg.prob.p, 1)
  const price = legs.reduce((product, leg) => product * leg.vwap, 1)
  const unit = price + feePerContract(price)
  const edge = prob / unit - 1
  const sd = Math.sqrt(prob * (1 - prob)) / unit
  return { prob, price, unit, edge, sd }
}

export const MIN_LEGS = 2
export const MAX_LEGS = 6

/** What one dollar returns if every leg wins, after the fee. */
export const payoutOf = (unit: number) => unit > 0 ? 1 / unit : 0

function inBand(request: Pick<ComboRequest, 'payoutMin' | 'payoutMax'>, value: Quick) {
  const payout = payoutOf(value.unit)
  return payout >= request.payoutMin - 1e-9 && payout <= request.payoutMax + 1e-9
}

/** Leg counts the solver tries: the one asked for, or every count from 2 to 6 when set to 0 (auto). */
export function legSizes(request: Pick<ComboRequest, 'legs'>) {
  const legs = Math.round(request.legs)
  if (!legs) return Array.from({ length: MAX_LEGS - MIN_LEGS + 1 }, (_, index) => MIN_LEGS + index)
  return [clamp(legs, MIN_LEGS, MAX_LEGS)]
}

function objectiveScore(request: ComboRequest, value: Quick) {
  if (request.objective === 'ev') return value.edge
  if (request.objective === 'anchor') return value.prob + 0.35 * value.edge
  return value.sd > 0 ? value.edge / value.sd : 0
}

const keyOf = (legs: readonly Leg[]) => legs.map(leg => leg.id).sort().join('|')

/** 10,000-trial Monte Carlo: each leg's win probability is drawn from a Beta fitted to its 90% credible interval, then the combo is settled once per trial. */
export function simulateCombo(legs: readonly Leg[], request: Pick<ComboRequest, 'bankroll' | 'kellyMultiplier' | 'trials'>, seed: number): ComboStats {
  const rng = mulberry32(seed)
  const shapes = legs.map(leg => betaFromInterval(leg.prob.p, leg.prob.low, leg.prob.high))
  const value = quick(legs)
  const trials = Math.max(500, request.trials)
  const combined = new Float64Array(trials)
  let wins = 0
  let sumReturn = 0
  let sumSquare = 0
  const payout = 1 / value.unit
  for (let trial = 0; trial < trials; trial++) {
    let product = 1
    for (const shape of shapes) product *= beta(rng, shape.a, shape.b)
    combined[trial] = product
    const won = rng() < product
    const result = won ? payout - 1 : -1
    if (won) wins++
    sumReturn += result
    sumSquare += result * result
  }
  const sorted = Array.from(combined).sort((a, b) => a - b)
  const modelProb = sorted.reduce((sum, item) => sum + item, 0) / trials
  const meanReturn = sumReturn / trials
  const returnSd = Math.sqrt(Math.max(sumSquare / trials - meanReturn * meanReturn, 0))
  const kelly = kellyFraction(modelProb, value.unit)
  const stake = Math.floor(request.bankroll * request.kellyMultiplier * kelly * 100) / 100
  return {
    modelProb,
    bandLow: quantile(sorted, 0.05),
    bandHigh: quantile(sorted, 0.95),
    marketProb: value.price,
    price: value.price,
    fee: value.unit - value.price,
    costPerContract: value.unit,
    payout,
    edge: modelProb / value.unit - 1,
    returnSd,
    edgeToVariance: returnSd > 0 ? meanReturn / (returnSd * returnSd) : 0,
    winShare: wins / trials,
    kellyFraction: kelly,
    stake,
    contracts: Math.floor(stake / value.unit),
    trials,
  }
}

export interface ComboResult {
  combos: Combo[]
  eligible: number
  searched: number
  rejected: { band: number; exposure: number }
  note: string | null
}

const SEARCH_NODES = 250_000
const FEE_ROOM = 0.02

const fmtX = (value: number) => `${value.toFixed(2)}x`

/** Lowest leg price that can still sit in a slip paying at most the top of the range (a slip's price is the product of its legs, so no leg can be cheaper). */
export const floorPriceFor = (request: Pick<ComboRequest, 'payoutMax'>) => 1 / Math.max(request.payoutMax, 1.0001) - FEE_ROOM

/** Eligible legs that can fit a slip in the payout range: one per matchup, past the floor and edge, and not priced too low on their own. */
export function rangeLegs(legs: readonly Leg[], request: ComboRequest) {
  const floor = floorPriceFor(request)
  return eligibleLegs(legs.filter(leg => leg.vwap >= floor), request)
}

/**
 * Builds up to N slips from distinct matchups whose payout lands inside the asked range. The legs are searched depth first, best legs first, and a branch
 * is dropped as soon as its price can no longer reach the range (adding a leg only lowers the price), so the search stays exact within its node budget.
 * Slips are then taken best first while no leg appears in more than the exposure cap of the slips.
 */
export function generateCombos(legs: readonly Leg[], request: ComboRequest, onProgress?: (share: number) => void): ComboResult {
  const sizes = legSizes(request)
  const smallest = sizes[0]
  const largest = sizes[sizes.length - 1]
  const count = clamp(Math.round(request.count), 1, 25)
  const range = `${fmtX(request.payoutMin)} to ${fmtX(request.payoutMax)}`
  const floorPrice = floorPriceFor(request)
  const eligible = eligibleLegs(legs, request)
  const weight = (leg: Leg) => request.objective === 'anchor' ? leg.prob.p : request.objective === 'sharpe' ? leg.edge * leg.prob.p : leg.edge
  const pool = rangeLegs(legs, request).sort((a, b) => weight(b) - weight(a) || a.id.localeCompare(b.id))
  if (pool.length < smallest) {
    const priced = Math.max(eligible.length - pool.length, 0)
    return {
      combos: [], eligible: eligible.length, searched: 0, rejected: { band: 0, exposure: 0 },
      note: `Only ${pool.length} leg${pool.length === 1 ? '' : 's'} can fit a slip paying ${range}${priced ? ` (${priced} more pay too much on their own)` : ''}; ${smallest} are needed. Widen the payout range, lower the minimum edge in More filters, or add sports.`,
    }
  }
  const wanted = new Set(sizes)
  const candidates = new Map<string, { legs: Leg[]; value: Quick; score: number }>()
  let bandRejected = 0
  let searched = 0
  let nodes = 0
  const chosen: Leg[] = []
  const visit = (start: number, price: number) => {
    for (let index = start; index < pool.length; index++) {
      if (nodes >= SEARCH_NODES) return
      nodes++
      const next = price * pool[index].vwap
      if (next < floorPrice) { if (wanted.has(chosen.length + 1)) bandRejected++; continue }
      chosen.push(pool[index])
      if (wanted.has(chosen.length)) {
        searched++
        const value = quick(chosen)
        if (inBand(request, value)) {
          const copy = [...chosen]
          candidates.set(keyOf(copy), { legs: copy, value, score: objectiveScore(request, value) })
        } else bandRejected++
      }
      if (chosen.length < largest) visit(index + 1, next)
      chosen.pop()
      if (onProgress && nodes % 5000 === 0) onProgress(Math.min(nodes / SEARCH_NODES, 1) * 0.6)
    }
  }
  visit(0, 1)
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score || a.legs.length - b.legs.length)
  const cap = Math.max(1, Math.floor(request.exposureCap * count))
  const usage = new Map<string, number>()
  const picked: typeof ranked = []
  let exposureRejected = 0
  for (const candidate of ranked) {
    if (picked.length >= count) break
    if (candidate.legs.some(leg => (usage.get(leg.id) ?? 0) >= cap)) { exposureRejected++; continue }
    picked.push(candidate)
    for (const leg of candidate.legs) usage.set(leg.id, (usage.get(leg.id) ?? 0) + 1)
  }
  const combos = picked.map((candidate, position) => {
    onProgress?.(0.6 + 0.4 * position / Math.max(picked.length, 1))
    const stats = simulateCombo(candidate.legs, request, hashSeed(`mc:${request.seed}:${keyOf(candidate.legs)}`))
    return { id: keyOf(candidate.legs), rank: position + 1, score: candidate.score, legs: [...candidate.legs].sort((a, b) => b.prob.p - a.prob.p), stats }
  })
  onProgress?.(1)
  const note = combos.length < count
    ? `${combos.length} of ${count} slips pay ${range}: ${bandRejected} combinations paid outside that range and ${exposureRejected} would have broken the ${Math.round(request.exposureCap * 100)}% exposure cap. Widen the range or lower the minimum edge in More filters for more.`
    : null
  return { combos, eligible: eligible.length, searched, rejected: { band: bandRejected, exposure: exposureRejected }, note }
}

/** Replaces the leg with the smallest edge by the best eligible leg from another matchup that keeps the slip's payout inside the range. */
export function swapWeakestLeg(combo: Combo, legs: readonly Leg[], request: ComboRequest): Combo | null {
  const weakest = [...combo.legs].sort((a, b) => a.edge - b.edge)[0]
  const keep = combo.legs.filter(leg => leg.id !== weakest.id)
  const used = new Set(combo.legs.map(leg => leg.matchupId))
  let best: { legs: Leg[]; score: number } | null = null
  for (const candidate of eligibleLegs(legs, request)) {
    if (used.has(candidate.matchupId)) continue
    const next = [...keep, candidate]
    const value = quick(next)
    if (!inBand(request, value)) continue
    const score = objectiveScore(request, value)
    if (!best || score > best.score) best = { legs: next, score }
  }
  if (!best) return null
  const stats = simulateCombo(best.legs, request, hashSeed(`swap:${request.seed}:${keyOf(best.legs)}`))
  return { id: keyOf(best.legs), rank: combo.rank, score: best.score, legs: [...best.legs].sort((a, b) => b.prob.p - a.prob.p), stats }
}
