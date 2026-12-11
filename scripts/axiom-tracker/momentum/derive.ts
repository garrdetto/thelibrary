import { CONFIG } from './config.js'
import { sampleAt, samplesSince, type MomentumCoin, type MomentumSample } from './rolling-state.js'

type Field = keyof Omit<MomentumSample, 't'>

export type MomentumDerived = {
  ageMinutes: number | null
  marketCap: number | null
  liquidity: number | null
  holders: number | null
  buyerVelocity5m: number | null
  buyerVelocityBaseline: number | null
  buyerAcceleration: number | null
  buyerSteadiness: number | null
  uniqueBuyers5m: number | null
  newBuyersPerMin: number | null
  volume5m: number | null
  volume15m: number | null
  volumeAvg5m1h: number | null
  volumeRatio: number | null
  volumeAcceleration: number | null
  vwap5m: number | null
  aboveVwap: boolean | null
  buys5m: number | null
  sells5m: number | null
  orderFlowRatio: number | null
  turnover15m: number | null
  rise10m: number | null
  retrace10m: number | null
  distributionSteps: number
  proTradersDrop5m: number | null
  trades5m: number
  sameBuyShare: number | null
  sameBuySol: number | null
  dustShare: number | null
  avgBuyUsd5m: number | null
}

/** The coin's value of `field` at `target`: fine samples when they reach back that far, coarse ones otherwise. */
export function valueAt(coin: MomentumCoin, target: number, field: Field) {
  const fineStart = coin.fine[0]?.t ?? Number.POSITIVE_INFINITY
  const sample = target >= fineStart ? sampleAt(coin.fine, target, field, 15_000) : sampleAt(coin.coarse, target, field, 20_000)
  return sample ? { t: sample.t, value: sample[field] as number } : null
}

const latest = (coin: MomentumCoin, field: Field) => {
  for (let index = coin.fine.length - 1; index >= 0; index -= 1) {
    const value = coin.fine[index][field]
    if (value !== null) return { t: coin.fine[index].t, value }
  }
  return null
}

/** How much a running total grew between two moments, per minute; a total that fell (a window rolling over) counts as no growth. */
function ratePerMin(coin: MomentumCoin, from: number, to: number, field: Field) {
  const start = valueAt(coin, from, field)
  const end = to >= (coin.fine.at(-1)?.t ?? 0) ? latest(coin, field) : valueAt(coin, to, field)
  if (!start || !end || end.t - start.t < 20_000) return null
  return Math.max(0, end.value - start.value) * 60_000 / (end.t - start.t)
}

function growth(coin: MomentumCoin, from: number, to: number, field: Field) {
  const start = valueAt(coin, from, field)
  const end = to >= (coin.fine.at(-1)?.t ?? 0) ? latest(coin, field) : valueAt(coin, to, field)
  if (!start || !end) return null
  return { amount: Math.max(0, end.value - start.value), spanMs: end.t - start.t }
}

function deviation(values: number[]) {
  if (!values.length) return { mean: 0, spread: 0 }
  const mean = values.reduce((total, value) => total + value, 0) / values.length
  return { mean, spread: Math.sqrt(values.reduce((total, value) => total + (value - mean) ** 2, 0) / values.length) }
}

/** Every reading the scoring engine uses, worked out from the coin's rolling window and recent swaps. */
export function deriveMomentum(coin: MomentumCoin, now: number): MomentumDerived {
  const minute = 60_000
  const marketCap = latest(coin, 'marketCap')?.value ?? null
  const liquidity = latest(coin, 'liquidity')?.value ?? null
  const holders = latest(coin, 'holders')?.value ?? null
  const oldest = coin.coarse[0]?.t ?? coin.fine[0]?.t ?? now
  const buyerVelocity5m = ratePerMin(coin, now - 5 * minute, now, 'holders')
  const baselineStart = Math.max(oldest, now - 30 * minute)
  const buyerVelocityBaseline = now - 5 * minute - baselineStart >= 5 * minute ? ratePerMin(coin, baselineStart, now - 5 * minute, 'holders') : null
  const earlier = ratePerMin(coin, now - 5 * minute, now - 2 * minute, 'holders')
  const recent = ratePerMin(coin, now - 2 * minute, now, 'holders')
  const buyerAcceleration = earlier !== null && recent !== null ? recent / Math.max(0.5, earlier) : null
  const steps: number[] = []
  for (let step = 5; step >= 1; step -= 1) {
    const value = ratePerMin(coin, now - step * minute, now - (step - 1) * minute, 'holders')
    if (value !== null) steps.push(value)
  }
  let buyerSteadiness: number | null = null
  if (steps.length >= 4) {
    const rising = steps.filter(value => value > 0).length / steps.length
    const { mean, spread } = deviation(steps)
    const evenness = mean > 0 ? Math.max(0, 1 - spread / mean / 1.5) : 0
    buyerSteadiness = Math.round((rising * 0.6 + evenness * 0.4) * 100) / 100
  }
  const volume5mGrowth = growth(coin, now - 5 * minute, now, 'volume')
  const volume5m = volume5mGrowth && volume5mGrowth.spanMs >= 2 * minute ? volume5mGrowth.amount * 5 * minute / volume5mGrowth.spanMs : null
  const volume15mGrowth = growth(coin, now - 15 * minute, now, 'volume')
  const volume15m = volume15mGrowth && volume15mGrowth.spanMs >= 5 * minute ? volume15mGrowth.amount * 15 * minute / volume15mGrowth.spanMs : null
  const hourStart = Math.max(oldest, now - 60 * minute)
  const hourGrowth = now - hourStart >= 15 * minute ? growth(coin, hourStart, now, 'volume') : null
  const volumeAvg5m1h = hourGrowth && hourGrowth.spanMs > 0 ? hourGrowth.amount * 5 * minute / hourGrowth.spanMs : null
  const volumeRatio = volume5m !== null && volumeAvg5m1h !== null && volumeAvg5m1h > 0 ? volume5m / volumeAvg5m1h : null
  const volumeEarlier = ratePerMin(coin, now - 5 * minute, now - 2 * minute, 'volume')
  const volumeRecent = ratePerMin(coin, now - 2 * minute, now, 'volume')
  const volumeAcceleration = volumeEarlier !== null && volumeRecent !== null && volumeEarlier > 0 ? volumeRecent / volumeEarlier : null

  const window5m = samplesSince(coin, now - 5 * minute)
  let weighted = 0
  let traded = 0
  for (let index = 1; index < window5m.length; index += 1) {
    const before = window5m[index - 1]
    const after = window5m[index]
    if (before.volume === null || after.volume === null || after.marketCap === null) continue
    const amount = after.volume - before.volume
    if (amount <= 0) continue
    weighted += amount * after.marketCap
    traded += amount
  }
  const vwap5m = traded > 0 ? weighted / traded : null
  const aboveVwap = vwap5m !== null && marketCap !== null ? marketCap >= vwap5m : null

  const buysGrowth = growth(coin, now - 5 * minute, now, 'buys')
  const sellsGrowth = growth(coin, now - 5 * minute, now, 'sells')
  const buys5m = buysGrowth && buysGrowth.spanMs >= minute ? buysGrowth.amount : null
  const sells5m = sellsGrowth && sellsGrowth.spanMs >= minute ? sellsGrowth.amount : null
  const orderFlowRatio = buys5m !== null && sells5m !== null && buys5m + sells5m >= 10 ? buys5m / Math.max(1, sells5m) : null
  const buyVolumeGrowth = growth(coin, now - 5 * minute, now, 'buyVolume')
  const avgBuyUsd5m = buyVolumeGrowth && buys5m ? buyVolumeGrowth.amount / buys5m : null
  const turnover15m = volume15m !== null && liquidity ? volume15m / liquidity : null

  const window10m = samplesSince(coin, now - 10 * minute).filter(sample => sample.marketCap !== null)
  let rise10m: number | null = null
  let retrace10m: number | null = null
  if (window10m.length >= 5 && marketCap !== null) {
    let low = Number.POSITIVE_INFINITY
    let peak = 0
    let riseToPeak = 0
    for (const sample of window10m) {
      const value = sample.marketCap as number
      low = Math.min(low, value)
      if (value > peak) { peak = value; riseToPeak = low > 0 ? value / low - 1 : 0 }
    }
    rise10m = Math.round(riseToPeak * 1000) / 1000
    retrace10m = peak > 0 ? Math.round((1 - marketCap / peak) * 1000) / 1000 : null
  }

  let distributionSteps = 0
  const intervals: Array<{ volume: number; high: number }> = []
  for (let step = 4; step >= 1; step -= 1) {
    const part = samplesSince(coin, now - step * minute).filter(sample => sample.t < now - (step - 1) * minute)
    const priced = part.filter(sample => sample.marketCap !== null)
    const volumes = part.filter(sample => sample.volume !== null)
    if (priced.length < 2 || volumes.length < 2) continue
    intervals.push({ volume: Math.max(0, (volumes.at(-1)!.volume as number) - (volumes[0].volume as number)), high: Math.max(...priced.map(sample => sample.marketCap as number)) })
  }
  for (let index = 1; index < intervals.length; index += 1) {
    if (intervals[index].volume > intervals[index - 1].volume && intervals[index].high < intervals[index - 1].high) distributionSteps += 1
    else distributionSteps = 0
  }

  const proNow = latest(coin, 'proTraders')?.value ?? null
  const proThen = valueAt(coin, now - 5 * minute, 'proTraders')?.value ?? null
  const proTradersDrop5m = proNow !== null && proThen !== null && proThen > 0 ? Math.max(0, 1 - proNow / proThen) : null

  const trades5m = coin.trades.filter(trade => now - trade.at <= 5 * minute)
  const buys = trades5m.filter(trade => trade.kind === 'buy')
  let sameBuyShare: number | null = null
  let sameBuySol: number | null = null
  let dustShare: number | null = null
  let uniqueBuyers5m: number | null = null
  let newBuyersPerMin: number | null = null
  if (buys.length >= CONFIG.disqualify.minBuysForSizes) {
    const counts = new Map<string, number>()
    for (const trade of buys) {
      if (trade.sol === null) continue
      const key = trade.sol.toFixed(trade.sol >= 1 ? 2 : 3)
      counts.set(key, (counts.get(key) ?? 0) + 1)
    }
    let topKey: string | null = null
    let topCount = 0
    for (const [key, count] of counts) if (count > topCount) { topKey = key; topCount = count }
    const sized = [...counts.values()].reduce((total, count) => total + count, 0)
    if (sized >= CONFIG.disqualify.minBuysForSizes && topKey !== null) {
      sameBuyShare = Math.round(topCount / sized * 1000) / 1000
      sameBuySol = Number(topKey)
    }
    dustShare = Math.round(buys.filter(trade => trade.usd < CONFIG.disqualify.dustUsd).length / buys.length * 1000) / 1000
  }
  if (buys.length) {
    const firstSeen = new Map<string, number>()
    for (const trade of coin.trades) if (trade.kind === 'buy' && !firstSeen.has(trade.wallet)) firstSeen.set(trade.wallet, trade.at)
    uniqueBuyers5m = new Set(buys.map(trade => trade.wallet)).size
    const coveredMs = Math.min(5 * minute, now - (coin.trades[0]?.at ?? now))
    const newcomers = [...firstSeen.values()].filter(at => now - at <= 5 * minute).length
    newBuyersPerMin = coveredMs >= minute ? Math.round(newcomers * minute / coveredMs * 10) / 10 : null
  }

  const ageMinutes = coin.fixed.createdAt ? Math.max(0, (now - coin.fixed.createdAt) / minute) : null
  return {
    ageMinutes, marketCap, liquidity, holders,
    buyerVelocity5m, buyerVelocityBaseline, buyerAcceleration, buyerSteadiness, uniqueBuyers5m, newBuyersPerMin,
    volume5m, volume15m, volumeAvg5m1h, volumeRatio, volumeAcceleration, vwap5m, aboveVwap,
    buys5m, sells5m, orderFlowRatio, turnover15m, rise10m, retrace10m, distributionSteps, proTradersDrop5m,
    trades5m: trades5m.length, sameBuyShare, sameBuySol, dustShare, avgBuyUsd5m,
  }
}
