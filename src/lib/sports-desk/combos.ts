import { beta, betaFromInterval, clamp, hashSeed, mulberry32, quantile, type Rng } from './math'
import { feePerContract, kellyFraction } from './orderbook'
import type { Combo, ComboRequest, ComboStats, Leg } from './types'

export const DEFAULT_REQUEST: ComboRequest = {
  sports: ['NBA', 'NFL', 'MLB', 'NHL', 'NCAAB', 'NCAAF'],
  mode: 'hybrid',
  count: 8,
  legs: 3,
  legFloor: 0.55,
  comboMin: 0.2,
  comboMax: 0.55,
  minEdge: 0.015,
  exposureCap: 0.35,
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

function objectiveScore(request: ComboRequest, value: Quick) {
  if (request.objective === 'ev') return value.edge
  if (request.objective === 'anchor') return value.prob + 0.35 * value.edge
  return value.sd > 0 ? value.edge / value.sd : 0
}

const keyOf = (legs: readonly Leg[]) => legs.map(leg => leg.id).sort().join('|')

function sampleWeighted(rng: Rng, weights: number[]) {
  const total = weights.reduce((sum, weight) => sum + weight, 0)
  let roll = rng() * total
  for (let index = 0; index < weights.length; index++) {
    roll -= weights[index]
    if (roll <= 0) return index
  }
  return weights.length - 1
}

function* allCombos<T>(items: readonly T[], size: number, start = 0, chosen: T[] = []): Generator<T[]> {
  if (chosen.length === size) { yield [...chosen]; return }
  for (let index = start; index <= items.length - (size - chosen.length); index++) {
    chosen.push(items[index])
    yield* allCombos(items, size, index + 1, chosen)
    chosen.pop()
  }
}

function binomial(n: number, k: number) {
  if (k < 0 || k > n) return 0
  let value = 1
  for (let index = 1; index <= k; index++) value = value * (n - k + index) / index
  return value
}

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

/**
 * Builds up to N slips of K legs from distinct matchups. Every combination is scored when there are few enough, otherwise a few thousand are sampled
 * with weights that favour each objective; slips are then taken best first while no leg appears in more than the exposure cap of the slips.
 */
export function generateCombos(legs: readonly Leg[], request: ComboRequest, onProgress?: (share: number) => void): ComboResult {
  const pool = eligibleLegs(legs, request)
  const size = clamp(Math.round(request.legs), 2, 6)
  const count = clamp(Math.round(request.count), 1, 25)
  if (pool.length < size) {
    return { combos: [], eligible: pool.length, searched: 0, rejected: { band: 0, exposure: 0 }, note: `Only ${pool.length} leg${pool.length === 1 ? '' : 's'} pass the filters; ${size} are needed per slip. Lower the leg floor or the minimum edge, or add sports.` }
  }
  const rng = mulberry32(hashSeed(`combos:${request.seed}`))
  const candidates = new Map<string, { legs: Leg[]; value: Quick; score: number }>()
  let bandRejected = 0
  const consider = (chosen: Leg[]) => {
    const key = keyOf(chosen)
    if (candidates.has(key)) return
    const value = quick(chosen)
    if (value.prob < request.comboMin || value.prob > request.comboMax) { bandRejected++; return }
    candidates.set(key, { legs: chosen, value, score: objectiveScore(request, value) })
  }
  const exhaustive = binomial(pool.length, size) <= 6000
  let searched = 0
  if (exhaustive) {
    for (const chosen of allCombos(pool, size)) { consider(chosen); searched++ }
  } else {
    const weights = pool.map(leg => request.objective === 'anchor' ? leg.prob.p ** 3 : Math.max(leg.edge, 0.001) * (request.objective === 'sharpe' ? leg.prob.p : 1) + 0.01)
    const attempts = 6000
    for (let attempt = 0; attempt < attempts; attempt++) {
      const picked = new Set<number>()
      const local = [...weights]
      while (picked.size < size) {
        const index = sampleWeighted(rng, local)
        picked.add(index)
        local[index] = 0
      }
      consider([...picked].map(index => pool[index]))
      searched++
      if (onProgress && attempt % 500 === 0) onProgress(attempt / attempts * 0.6)
    }
  }
  const ranked = [...candidates.values()].sort((a, b) => b.score - a.score)
  const cap = Math.max(1, Math.floor(request.exposureCap * count))
  const usage = new Map<string, number>()
  const chosen: typeof ranked = []
  let exposureRejected = 0
  for (const candidate of ranked) {
    if (chosen.length >= count) break
    if (candidate.legs.some(leg => (usage.get(leg.id) ?? 0) >= cap)) { exposureRejected++; continue }
    chosen.push(candidate)
    for (const leg of candidate.legs) usage.set(leg.id, (usage.get(leg.id) ?? 0) + 1)
  }
  const combos = chosen.map((candidate, position) => {
    onProgress?.(0.6 + 0.4 * position / Math.max(chosen.length, 1))
    const stats = simulateCombo(candidate.legs, request, hashSeed(`mc:${request.seed}:${keyOf(candidate.legs)}`))
    return { id: keyOf(candidate.legs), rank: position + 1, score: candidate.score, legs: [...candidate.legs].sort((a, b) => b.prob.p - a.prob.p), stats }
  })
  onProgress?.(1)
  const note = combos.length < count
    ? `${combos.length} of ${count} slips fit: ${bandRejected} combinations fell outside the combined probability band and ${exposureRejected} would have broken the ${Math.round(request.exposureCap * 100)}% exposure cap.`
    : null
  return { combos, eligible: pool.length, searched, rejected: { band: bandRejected, exposure: exposureRejected }, note }
}

/** Replaces the leg with the smallest edge by the best eligible leg from another matchup that keeps the slip inside the band. */
export function swapWeakestLeg(combo: Combo, legs: readonly Leg[], request: ComboRequest): Combo | null {
  const weakest = [...combo.legs].sort((a, b) => a.edge - b.edge)[0]
  const keep = combo.legs.filter(leg => leg.id !== weakest.id)
  const used = new Set(combo.legs.map(leg => leg.matchupId))
  let best: { legs: Leg[]; score: number } | null = null
  for (const candidate of eligibleLegs(legs, request)) {
    if (used.has(candidate.matchupId)) continue
    const next = [...keep, candidate]
    const value = quick(next)
    if (value.prob < request.comboMin || value.prob > request.comboMax) continue
    const score = objectiveScore(request, value)
    if (!best || score > best.score) best = { legs: next, score }
  }
  if (!best) return null
  const stats = simulateCombo(best.legs, request, hashSeed(`swap:${request.seed}:${keyOf(best.legs)}`))
  return { id: keyOf(best.legs), rank: combo.rank, score: best.score, legs: [...best.legs].sort((a, b) => b.prob.p - a.prob.p), stats }
}
