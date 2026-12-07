import { CONFIG } from './config.js'

export type MomentumSample = {
  t: number
  marketCap: number | null
  volume: number | null
  buyVolume: number | null
  liquidity: number | null
  holders: number | null
  txns: number | null
  buys: number | null
  sells: number | null
  viewers: number | null
  proTraders: number | null
}

export type MomentumStatic = {
  t: number
  column: 'newPairs' | 'finalStretch' | 'migrated'
  protocol: string | null
  createdAt: number | null
  top10: number | null
  dev: number | null
  snipers: number | null
  insiders: number | null
  bundlers: number | null
  fresh: number | null
  proTraders: number | null
  kols: number | null
  twitter: boolean
  telegram: boolean
  website: boolean
  twitterFollowers: number | null
  imageReused: boolean
}

export type MomentumTrade = { tx: string; wallet: string; kind: 'buy' | 'sell'; sol: number | null; usd: number; at: number }

export type MomentumCoin = { fine: MomentumSample[]; coarse: MomentumSample[]; fixed: MomentumStatic; trades: MomentumTrade[]; tradeIds: Set<string>; seenAt: number }

const coins = new Map<string, MomentumCoin>()
const tradeKeepMs = 15 * 60_000

export function momentumCoins() {
  return coins
}

export function momentumCoin(mint: string) {
  return coins.get(mint) ?? null
}

/** Adds one reading to the coin's rolling window: fine samples (at most one per `fineEveryMs`) and one coarse sample per `coarseEveryMs` bucket. */
export function noteSample(mint: string, sample: MomentumSample, fixed: MomentumStatic) {
  const { fineEveryMs, fineKeepMs, coarseEveryMs, coarseKeepMs } = CONFIG.sampling
  let coin = coins.get(mint)
  if (!coin) {
    coin = { fine: [], coarse: [], fixed, trades: [], tradeIds: new Set(), seenAt: sample.t }
    coins.set(mint, coin)
  }
  coin.fixed = fixed
  coin.seenAt = sample.t
  const lastFine = coin.fine.at(-1)
  if (lastFine && sample.t < lastFine.t) return
  if (lastFine && sample.t - lastFine.t < fineEveryMs) coin.fine[coin.fine.length - 1] = sample
  else coin.fine.push(sample)
  while (coin.fine.length && sample.t - coin.fine[0].t > fineKeepMs) coin.fine.shift()
  const lastCoarse = coin.coarse.at(-1)
  if (lastCoarse && Math.floor(lastCoarse.t / coarseEveryMs) === Math.floor(sample.t / coarseEveryMs)) coin.coarse[coin.coarse.length - 1] = sample
  else coin.coarse.push(sample)
  while (coin.coarse.length && sample.t - coin.coarse[0].t > coarseKeepMs) coin.coarse.shift()
}

/** Keeps the coin's recent swaps from Axiom's trades feed, newest last, without repeats. */
export function noteTrades(mint: string, trades: MomentumTrade[], now: number) {
  const coin = coins.get(mint)
  if (!coin) return 0
  let added = 0
  for (const trade of trades) {
    if (coin.tradeIds.has(trade.tx) || now - trade.at > tradeKeepMs) continue
    coin.tradeIds.add(trade.tx)
    coin.trades.push(trade)
    added += 1
  }
  if (added) coin.trades.sort((first, second) => first.at - second.at)
  while (coin.trades.length && now - coin.trades[0].at > tradeKeepMs) coin.tradeIds.delete(coin.trades.shift()!.tx)
  return added
}

export function forgetQuietCoins(now: number) {
  for (const [mint, coin] of coins) if (now - coin.seenAt > CONFIG.sampling.forgetAfterMs) coins.delete(mint)
}

export function resetMomentumState() {
  coins.clear()
}

/** The newest sample at or before `target` that has `field`, within `toleranceMs`; samples are oldest first. */
export function sampleAt(samples: MomentumSample[], target: number, field: keyof Omit<MomentumSample, 't'>, toleranceMs = 20_000) {
  for (let index = samples.length - 1; index >= 0; index -= 1) {
    const sample = samples[index]
    if (sample.t > target || sample[field] === null) continue
    return target - sample.t <= toleranceMs ? sample : null
  }
  return null
}

/** The window's samples: fine ones for the last 10 minutes, coarse ones before that. */
export function samplesSince(coin: MomentumCoin, since: number) {
  const fineStart = coin.fine[0]?.t ?? Number.POSITIVE_INFINITY
  const older = since < fineStart ? coin.coarse.filter(sample => sample.t >= since && sample.t < fineStart) : []
  return [...older, ...coin.fine.filter(sample => sample.t >= since)]
}
