import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import type { PulseRow } from './pulse-feed.js'
import { actionBuyersFor, actionWalletCount } from './action-buyers.js'

/**
 * The Axiom Score: 0 to 100, built only from what Axiom's Pulse feed and the bridge extension report. Every measure is
 * turned into 0-100 by ranking it against every coin seen over the last few hours (lower-is-better measures are flipped),
 * then the measures are averaged with the weights in `axiom-score-weights.json`, which the strategy lab re-tunes.
 */

export type AxiomMeasure =
  | 'mcapChange30s' | 'mcapChange1m' | 'mcapChange5m' | 'calm'
  | 'viewers' | 'viewersChange1m' | 'holdersPerMin' | 'txPerMin' | 'buyShare1m' | 'buyVolumeShare' | 'volumeToMcap'
  | 'top10' | 'dev' | 'snipers' | 'insiders' | 'bundlers' | 'fresh' | 'proTraders' | 'kols' | 'devCreated' | 'devMigrated'
  | 'socials' | 'dexPaid'
  | 'tradesPerK' | 'volume5mToMcap' | 'liquidityToMcap' | 'buyShare5m' | 'actionBuyers' | 'holders'

export type AxiomScorePart = { measure: AxiomMeasure; value: number; scaled: number; weight: number }
export type AxiomScore = { score: number; parts: AxiomScorePart[]; reference: number; raw?: number; caps?: string[] }

/**
 * Hard limits applied after the weighted average (owner, 2026-12-07: "Some of the coins still display 80+ when the coin
 * just tanked. I want to find the coins on the move with a lot of action"). Thresholds come from a study of coins that
 * peaked at 400+ holders and 300+ viewers: under 300 trades in 5 minutes or 100 viewers, only 5-6% of moments led to a
 * +15% move within 2 minutes, against 22-29% above them.
 */
export const scoreGuards = {
  tankDrop1mPct: -10,
  tankOffHigh5mPct: -25,
  tankCap: 50,
  absorbingCap: 70,
  absorbingBuyShare: 55,
  slipDrop30sPct: -5,
  slipCap: 75,
  minTrades5m: 300,
  minViewers: 100,
  quietCap: 70,
}

type Sample = {
  t: number
  marketCap: number | null
  volume: number | null
  viewers: number | null
  holders: number | null
  txns: number | null
  buys: number | null
  sells: number | null
}

type Static = {
  t: number
  volume: number | null
  buyVolume: number | null
  marketCap: number | null
  liquidity: number | null
  top10: number | null
  dev: number | null
  snipers: number | null
  insiders: number | null
  bundlers: number | null
  fresh: number | null
  proTraders: number | null
  kols: number | null
  devCreated: number | null
  devMigrated: number | null
  socials: number
  dexPaid: number
}

const lowerIsBetter = new Set<AxiomMeasure>(['top10', 'dev', 'snipers', 'insiders', 'bundlers', 'fresh', 'devCreated'])
const historyMs = 6 * 60_000
const referenceMs = 3 * 60 * 60_000
const referenceCap = 4_000
const referenceEveryMs = 10_000

export const defaultWeights: Record<AxiomMeasure, number> = {
  mcapChange30s: 4, mcapChange1m: 6, mcapChange5m: 5, calm: 8,
  viewers: 6, viewersChange1m: 6, holdersPerMin: 7, txPerMin: 5, buyShare1m: 7, buyVolumeShare: 5, volumeToMcap: 4,
  top10: 4, dev: 3, snipers: 4, insiders: 4, bundlers: 5, fresh: 3, proTraders: 3, kols: 3, devCreated: 2, devMigrated: 2,
  socials: 2, dexPaid: 2,
  tradesPerK: 5, volume5mToMcap: 5, liquidityToMcap: 3, buyShare5m: 3, actionBuyers: 2, holders: 6,
}

function loadWeights(): Record<AxiomMeasure, number> {
  try {
    const path = fileURLToPath(new URL('./axiom-score-weights.json', import.meta.url))
    const parsed = JSON.parse(readFileSync(path, 'utf8')) as { weights?: Record<string, unknown> }
    const weights = { ...defaultWeights }
    for (const key of Object.keys(defaultWeights) as AxiomMeasure[]) {
      const value = parsed.weights?.[key]
      if (typeof value === 'number' && Number.isFinite(value) && value >= 0) weights[key] = value
    }
    return weights
  } catch {
    return { ...defaultWeights }
  }
}

export const axiomWeights = loadWeights()

const histories = new Map<string, Sample[]>()
const statics = new Map<string, Static>()
const reference = new Map<AxiomMeasure, Array<{ t: number; value: number }>>()
const sortedCache = new Map<AxiomMeasure, { at: number; values: number[] }>()
const lastReferenceAt = new Map<string, number>()
const crashes = new Map<string, Crash>()

type Crash = { at: number; dropPct: number; from: number; to: number }

/**
 * The crash rule (owner, 2026-12-08: "if there is a 50% drop in 5 seconds and doesn't rebound within 5 seconds, the score
 * should be cut in half, and only reach a high score if it shows continued rise in viewers/holders over the next 30
 * seconds after that"). A fall of `dropPct` or more within `dropWindowMs` that wins back less than `reboundShare` of the
 * fall over the next `reboundWindowMs` halves the score from then on. The halving lifts once viewers and holders have
 * both risen at every `riseStepMs` step for `riseWindowMs` (at least 30 s after the crash was confirmed).
 */
export const crashRules = { dropPct: 50, dropWindowMs: 5_000, reboundWindowMs: 5_000, reboundShare: 0.5, riseWindowMs: 30_000, riseStepMs: 10_000, keepMs: 30 * 60_000 }

const num = (value: unknown) => {
  const parsed = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN
  return Number.isFinite(parsed) ? parsed : null
}

/** Remembers one Pulse row: its figures for the coin's own history, and (every 10 s per coin) its measures for the reference ranks. */
export function noteAxiomRow(mint: string, row: PulseRow, usdPerSol: number, now: number) {
  const toUsd = (value: unknown) => { const parsed = num(value); return parsed === null ? null : parsed * usdPerSol }
  const marketCap = toUsd(row.marketCap)
  const sample: Sample = { t: now, marketCap, volume: toUsd(row.volume), viewers: num(row.userCount), holders: num(row.numHolders), txns: num(row.numTxns), buys: num(row.numBuys), sells: num(row.numSells) }
  const liquiditySol = num(row.liquidityNative)
  const history = histories.get(mint) ?? []
  history.push(sample)
  while (history.length && now - history[0].t > historyMs) history.shift()
  histories.set(mint, history)
  statics.set(mint, {
    t: now,
    volume: toUsd(row.volume),
    buyVolume: toUsd(row.buyVolume),
    marketCap,
    liquidity: liquiditySol === null ? null : liquiditySol * usdPerSol * 2,
    top10: num(row.top10HoldersPercent),
    dev: row.devSold ? 0 : num(row.devHoldsPercent),
    snipers: num(row.snipersHoldPercent),
    insiders: num(row.insidersHoldPercent),
    bundlers: num(row.bundlersHoldPercent),
    fresh: num(row.freshWalletsHoldPercent),
    proTraders: num(row.proTradersHoldPercent),
    kols: num(row.kolCount),
    devCreated: num(row.devCreationCount),
    devMigrated: num(row.devMigrationCount),
    socials: [row.twitter, row.telegram, row.website].filter(link => typeof link === 'string' && link.trim()).length,
    dexPaid: row.dexPaid ? 1 : 0,
  })
  if (now - (lastReferenceAt.get(mint) ?? Number.NEGATIVE_INFINITY) >= referenceEveryMs) {
    lastReferenceAt.set(mint, now)
    for (const [measure, value] of Object.entries(axiomMeasures(mint, now)) as Array<[AxiomMeasure, number]>) {
      const list = reference.get(measure) ?? []
      list.push({ t: now, value: forRanking(measure, value) })
      while (list.length && (now - list[0].t > referenceMs || list.length > referenceCap)) list.shift()
      reference.set(measure, list)
    }
  }
}

/** Forgets coins not seen for a while, so memory stays flat. */
export function pruneAxiomScore(now: number) {
  for (const [mint, entry] of statics) {
    if (now - entry.t <= historyMs) continue
    statics.delete(mint)
    histories.delete(mint)
    lastReferenceAt.delete(mint)
    crashes.delete(mint)
  }
}

function at(history: Sample[], target: number, field: keyof Omit<Sample, 't'>) {
  let best: Sample | null = null
  for (const sample of history) {
    if (sample[field] === null || sample.t > target) continue
    if (!best || sample.t > best.t) best = sample
  }
  return best && target - best.t <= 20_000 ? best : null
}

const change = (now: number | null, then: number | null) => now !== null && then !== null && then > 0 ? (now / then - 1) * 100 : null

/**
 * Trades, buys, sells and volume over the last 5 minutes from Axiom's running totals. With 1 to 5 minutes of history the
 * change is scaled up to 5 minutes; with under a minute there is no reading. A total that fell (Axiom rolling a window) counts as 0.
 */
export function fiveMinuteFlow(history: Sample[], now: number) {
  const last = history[history.length - 1]
  if (!last || last.txns === null) return null
  const start = history.find(sample => sample.t >= now - 300_000 && sample.txns !== null)
  if (!start || last.t - start.t < 60_000) return null
  const scale = 300_000 / Math.min(300_000, last.t - start.t)
  const grew = (to: number | null, from: number | null) => to !== null && from !== null ? Math.max(0, to - from) * scale : null
  return {
    trades: grew(last.txns, start.txns) ?? 0,
    buys: grew(last.buys, start.buys) ?? 0,
    sells: grew(last.sells, start.sells) ?? 0,
    volume: grew(last.volume, start.volume),
  }
}

/**
 * Points taken off for a falling price (owner, 2026-12-07: "weight it on percentage drop in the last 5 seconds, 10 seconds
 * etc.. with 5 seconds being the biggest impact"). Each window's drop is read against the drop that counts in full there,
 * the windows are weighted 40/30/20/10 % from shortest to longest, and the total is out of `maxPoints`. Rises cost nothing;
 * a window without a reading close enough in time counts as no drop.
 */
export const dropRules = {
  maxPoints: 60,
  windows: [
    { seconds: 5, weight: 0.4, fullDropPct: 3 },
    { seconds: 10, weight: 0.3, fullDropPct: 5 },
    { seconds: 30, weight: 0.2, fullDropPct: 10 },
    { seconds: 60, weight: 0.1, fullDropPct: 15 },
  ],
}

function marketCapNear(history: Sample[], target: number, toleranceMs: number) {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const sample = history[index]
    if (sample.t > target || sample.marketCap === null) continue
    return target - sample.t <= toleranceMs ? sample.marketCap : null
  }
  return null
}

export function dropPenalty(mint: string, now: number, rules = dropRules) {
  const history = histories.get(mint)
  const last = history?.at(-1)
  if (!history || !last || last.marketCap === null) return { points: 0, drops: [] as Array<{ seconds: number; pct: number }> }
  let share = 0
  const drops: Array<{ seconds: number; pct: number }> = []
  for (const window of rules.windows) {
    const then = marketCapNear(history, now - window.seconds * 1000, Math.max(2_000, window.seconds * 400))
    const moved = change(last.marketCap, then)
    if (moved === null || moved >= 0) continue
    drops.push({ seconds: window.seconds, pct: Math.round(moved * 10) / 10 })
    share += window.weight * Math.min(1, -moved / window.fullDropPct)
  }
  return { points: Math.round(share * rules.maxPoints), drops }
}

/** Finds a confirmed crash in the coin's recent readings: a 50% fall within 5 s that won back under half of it over the next 5 s. */
export function findCrash(history: Sample[], now: number, rules = crashRules): Crash | null {
  const recent = history.filter(sample => sample.marketCap !== null && sample.t >= now - rules.dropWindowMs - rules.reboundWindowMs - 10_000)
  for (let start = 0; start < recent.length; start += 1) {
    const from = recent[start].marketCap as number
    if (from <= 0) continue
    for (let end = start + 1; end < recent.length && recent[end].t - recent[start].t <= rules.dropWindowMs; end += 1) {
      const to = recent[end].marketCap as number
      if (to > from * (1 - rules.dropPct / 100)) continue
      const confirmedAt = recent[end].t + rules.reboundWindowMs
      if (confirmedAt > now) return null
      const after = recent.filter(sample => sample.t > recent[end].t && sample.t <= confirmedAt)
      const best = Math.max(to, ...after.map(sample => sample.marketCap as number))
      if (best - to >= (from - to) * rules.reboundShare) break
      return { at: confirmedAt, dropPct: Math.round((1 - to / from) * 100), from, to }
    }
  }
  return null
}

/** True when viewers and holders both went up at every step of the last 30 s (and ended higher than they started). */
export function crowdKeptRising(history: Sample[], since: number, now: number, rules = crashRules) {
  if (now - since < rules.riseWindowMs) return false
  const steps = Math.round(rules.riseWindowMs / rules.riseStepMs)
  for (const field of ['viewers', 'holders'] as const) {
    const values: number[] = []
    for (let step = steps; step >= 0; step -= 1) {
      const sample = at(history, now - step * rules.riseStepMs, field)
      if (!sample || sample[field] === null) return false
      values.push(sample[field] as number)
    }
    for (let index = 1; index < values.length; index += 1) if (values[index] < values[index - 1]) return false
    if (values[values.length - 1] <= values[0]) return false
  }
  return true
}

/** The coin's crash state now: a new confirmed crash starts it; a steady rise in viewers and holders for 30 s ends it. */
export function crashState(mint: string, now: number, rules = crashRules) {
  const history = histories.get(mint)
  if (!history?.length) return null
  const found = findCrash(history, now, rules)
  const known = crashes.get(mint)
  if (found && (!known || found.at > known.at + rules.dropWindowMs)) crashes.set(mint, found)
  const crash = crashes.get(mint)
  if (!crash) return null
  if (now - crash.at > rules.keepMs || crowdKeptRising(history, crash.at, now, rules)) {
    crashes.delete(mint)
    return null
  }
  return crash
}

/** The caps that apply to a coin right now: a coin that just tanked, is sliding, or has too little action cannot score high. */
export function guardCaps(mint: string, now: number, guards = scoreGuards) {
  const history = histories.get(mint)
  const caps: Array<{ cap: number; reason: string }> = []
  if (!history?.length) return caps
  const last = history[history.length - 1]
  const mcapThen = (seconds: number) => at(history, now - seconds * 1000, 'marketCap')?.marketCap ?? null
  const drop1m = change(last.marketCap, mcapThen(60))
  const drop30s = change(last.marketCap, mcapThen(30))
  let high = 0
  for (const sample of history) if (sample.t >= now - 300_000 && sample.marketCap !== null) high = Math.max(high, sample.marketCap)
  const offHigh = high > 0 && last.marketCap !== null ? (last.marketCap / high - 1) * 100 : null
  const minuteAgo = at(history, now - 60_000, 'buys')
  const buys = minuteAgo && last.buys !== null && minuteAgo.buys !== null ? last.buys - minuteAgo.buys : null
  const sells = minuteAgo && last.sells !== null && minuteAgo.sells !== null ? last.sells - minuteAgo.sells : null
  const buyShare = buys !== null && sells !== null && buys + sells > 0 ? buys / (buys + sells) * 100 : null
  const tanked = (drop1m !== null && drop1m <= guards.tankDrop1mPct) || (offHigh !== null && offHigh <= guards.tankOffHigh5mPct)
  if (tanked) {
    const where = drop1m !== null && drop1m <= guards.tankDrop1mPct ? `${drop1m.toFixed(0)}% in the last minute` : `${offHigh!.toFixed(0)}% off its 5-minute high`
    if (buyShare !== null && buyShare >= guards.absorbingBuyShare) caps.push({ cap: guards.absorbingCap, reason: `Tanked ${where}, buyers still absorbing (${buyShare.toFixed(0)}% buys)` })
    else caps.push({ cap: guards.tankCap, reason: `Tanked ${where}` })
  } else if (drop30s !== null && drop30s <= guards.slipDrop30sPct) caps.push({ cap: guards.slipCap, reason: `Down ${drop30s.toFixed(0)}% in 30 seconds` })
  const flow = fiveMinuteFlow(history, now)
  if (flow && flow.trades < guards.minTrades5m) caps.push({ cap: guards.quietCap, reason: `Only ${Math.round(flow.trades)} trades in 5 minutes` })
  if (last.viewers !== null && last.viewers < guards.minViewers) caps.push({ cap: guards.quietCap, reason: `Only ${last.viewers} viewers` })
  return caps
}

/** The coin's raw measures right now (percent changes, per-minute rates, shares, counts). Measures Axiom has not given are left out. */
export function axiomMeasures(mint: string, now: number): Partial<Record<AxiomMeasure, number>> {
  const history = histories.get(mint)
  const fixed = statics.get(mint)
  if (!history?.length || !fixed) return {}
  const last = history[history.length - 1]
  const out: Partial<Record<AxiomMeasure, number>> = {}
  const put = (measure: AxiomMeasure, value: number | null) => { if (value !== null && Number.isFinite(value)) out[measure] = value }
  const mcapThen = (seconds: number) => at(history, now - seconds * 1000, 'marketCap')?.marketCap ?? null
  const change30s = change(last.marketCap, mcapThen(30))
  put('mcapChange30s', change30s)
  put('mcapChange1m', change(last.marketCap, mcapThen(60)))
  put('mcapChange5m', change(last.marketCap, mcapThen(300)))
  if (change30s !== null) put('calm', change30s <= 10 ? 100 : Math.max(0, 100 - (change30s - 10) * 5))
  put('viewers', last.viewers)
  put('holders', last.holders)
  put('viewersChange1m', change(last.viewers, at(history, now - 60_000, 'viewers')?.viewers ?? null))
  const minuteAgo = at(history, now - 60_000, 'holders')
  if (minuteAgo && last.holders !== null && minuteAgo.holders !== null) put('holdersPerMin', (last.holders - minuteAgo.holders) * 60_000 / Math.max(1, now - minuteAgo.t))
  const txAgo = at(history, now - 60_000, 'txns')
  if (txAgo && last.txns !== null && txAgo.txns !== null) put('txPerMin', (last.txns - txAgo.txns) * 60_000 / Math.max(1, now - txAgo.t))
  const flowAgo = at(history, now - 60_000, 'buys')
  if (flowAgo && last.buys !== null && last.sells !== null && flowAgo.buys !== null && flowAgo.sells !== null) {
    const buys = last.buys - flowAgo.buys
    const sells = last.sells - flowAgo.sells
    if (buys + sells > 0) put('buyShare1m', buys / (buys + sells) * 100)
  }
  const flow = fiveMinuteFlow(history, now)
  if (flow && last.marketCap) {
    put('tradesPerK', flow.trades / (last.marketCap / 1_000))
    if (flow.volume !== null) put('volume5mToMcap', flow.volume / last.marketCap)
  }
  if (flow && flow.buys + flow.sells > 0) put('buyShare5m', flow.buys / (flow.buys + flow.sells) * 100)
  if (fixed.liquidity !== null && last.marketCap) put('liquidityToMcap', fixed.liquidity / last.marketCap)
  if (actionWalletCount() > 0) put('actionBuyers', actionBuyersFor(mint)?.count ?? 0)
  if (fixed.volume && fixed.buyVolume !== null) put('buyVolumeShare', fixed.buyVolume / fixed.volume * 100)
  if (fixed.volume !== null && fixed.marketCap) put('volumeToMcap', fixed.volume / fixed.marketCap)
  put('top10', fixed.top10)
  put('dev', fixed.dev)
  put('snipers', fixed.snipers)
  put('insiders', fixed.insiders)
  put('bundlers', fixed.bundlers)
  put('fresh', fixed.fresh)
  put('proTraders', fixed.proTraders)
  put('kols', fixed.kols)
  put('devCreated', fixed.devCreated)
  put('devMigrated', fixed.devMigrated)
  put('socials', fixed.socials)
  put('dexPaid', fixed.dexPaid)
  return out
}

const absolute = new Set<AxiomMeasure>(['calm', 'buyShare1m', 'buyVolumeShare', 'buyShare5m'])
const holderShares = new Set<AxiomMeasure>(['top10', 'dev', 'snipers', 'insiders', 'bundlers', 'fresh', 'proTraders'])

/** Holder shares to the nearest 0.1%: Axiom reports many as tiny non-zero values (0.00004%), which ranked as worse than the pile of exact zeros. */
export const forRanking = (measure: AxiomMeasure, value: number) => holderShares.has(measure) ? Math.round(value * 10) / 10 : value
const clamp = (value: number) => Math.max(0, Math.min(100, value))

/**
 * A measure on the 0-100 scale. Shares that are already 0-100 (calm, buy share, buy volume share) are used as they are;
 * every other measure is its rank among recent coins (ties share the middle of their run), flipped when lower is better.
 * Until 50 coins have been seen, holder shares use 100 minus the share and the rest sit at 50.
 */
export function scaleMeasure(measure: AxiomMeasure, raw: number, now: number) {
  if (absolute.has(measure)) return clamp(raw)
  const value = forRanking(measure, raw)
  const list = reference.get(measure) ?? []
  let cached = sortedCache.get(measure)
  if (!cached || now - cached.at > 5_000) {
    cached = { at: now, values: list.map(entry => entry.value).sort((first, second) => first - second) }
    sortedCache.set(measure, cached)
  }
  const values = cached.values
  if (values.length < 50) return lowerIsBetter.has(measure) && measure !== 'devCreated' ? 100 - clamp(value) : 50
  let below = 0
  let equal = 0
  for (const item of values) { if (item < value) below += 1; else if (item === value) equal += 1 }
  const rank = (below + equal / 2) / values.length * 100
  return lowerIsBetter.has(measure) ? 100 - rank : rank
}

/** The Axiom Score for a coin, with every part shown, or null when Axiom has not reported it yet. */
export function axiomScore(mint: string, now = Date.now(), weights: Record<AxiomMeasure, number> = axiomWeights): AxiomScore | null {
  const measures = axiomMeasures(mint, now)
  const parts: AxiomScorePart[] = []
  let total = 0
  let weightSum = 0
  for (const [measure, value] of Object.entries(measures) as Array<[AxiomMeasure, number]>) {
    const weight = weights[measure] ?? 0
    if (!weight) continue
    const scaled = scaleMeasure(measure, value, now)
    parts.push({ measure, value: Math.round(value * 100) / 100, scaled: Math.round(scaled), weight })
    total += scaled * weight
    weightSum += weight
  }
  if (!weightSum) return null
  const raw = Math.round(total / weightSum)
  const caps = guardCaps(mint, now)
  const drop = dropPenalty(mint, now)
  const reasons = caps.map(item => item.reason)
  if (drop.points > 0) reasons.unshift(`-${drop.points} for falling (${drop.drops.map(item => `${item.pct}% in ${item.seconds}s`).join(', ')})`)
  const capped = Math.max(0, caps.reduce((value, item) => Math.min(value, item.cap), raw - drop.points))
  const crash = crashState(mint, now)
  if (crash) reasons.unshift(`Crashed ${crash.dropPct}% in 5 seconds with no rebound ${Math.round((now - crash.at) / 1000)}s ago: score halved until viewers and holders keep rising for 30 s`)
  const score = crash ? Math.round(capped / 2) : capped
  return { score, parts, reference: reference.get('viewers')?.length ?? 0, raw, caps: reasons }
}

export function resetAxiomScoreForTests() {
  histories.clear()
  statics.clear()
  reference.clear()
  sortedCache.clear()
  lastReferenceAt.clear()
  crashes.clear()
}
