import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import type { PulseRow } from '../pulse-feed.js'
import { alertFor, notePersistence, resetAlertsForTests } from './alerts.js'
import { CONFIG } from './config.js'
import { deriveMomentum } from './derive.js'
import { evaluateMomentum, momentumChart, noteMomentumAuthorities, noteMomentumRow, noteMomentumTrades, resetMomentumEngineForTests, runMomentumCycle } from './engine.js'
import { momentumCoin, resetMomentumState } from './rolling-state.js'
import { penaltyPoints, regimeFor } from './score.js'

const pumpMint = 'So11111111111111111111111111111111111pump'
const otherMint = 'Gh9ZwEmdLJ8DscKNTkTqPbNwLNNjH7e7SjBgasSBn2kW'
const pair = '9xQeWvG816bUx9EPjHmaT23yvVM2ZWbrrpZb9PusVFin'
const wallet = (index: number) => `Wa11et${String(index).padStart(38, 'A')}`
const usdPerSol = 100
const t0 = Date.UTC(2026, 11, 7, 12)

type Shape = { mcap: number; volume: number; holders: number; buys: number; sells: number; top10?: number; bundlers?: number; snipers?: number; insiders?: number; dev?: number; liquidity?: number; column?: PulseRow['column'] }

function row(mint: string, shape: Shape): PulseRow {
  return {
    column: shape.column ?? 'newPairs',
    pairAddress: pair,
    tokenAddress: mint,
    tokenTicker: 'TEST',
    tokenName: 'Test',
    createdAt: t0 - 20 * 60_000,
    marketCap: shape.mcap / usdPerSol,
    volume: shape.volume / usdPerSol,
    buyVolume: shape.volume * 0.6 / usdPerSol,
    liquidityNative: (shape.liquidity ?? 20_000) / usdPerSol / 2,
    numHolders: shape.holders,
    numTxns: shape.buys + shape.sells,
    numBuys: shape.buys,
    numSells: shape.sells,
    userCount: 50,
    top10HoldersPercent: shape.top10 ?? 18,
    devHoldsPercent: shape.dev ?? 0,
    snipersHoldPercent: shape.snipers ?? 1,
    insidersHoldPercent: shape.insiders ?? 1,
    bundlersHoldPercent: shape.bundlers ?? 2,
    freshWalletsHoldPercent: 3,
    proTradersHoldPercent: 8,
    kolCount: 1,
    twitter: 'https://x.com/test',
    telegram: 'https://t.me/test',
    website: null,
  } as PulseRow
}

/** Feeds `minutes` of one-second rows; `at(fraction)` gives the coin's figures at that point of the run (0 = start, 1 = now). */
function feed(mint: string, minutes: number, at: (fraction: number) => Shape) {
  const steps = minutes * 60
  for (let step = 0; step <= steps; step += 1) noteMomentumRow(row(mint, at(step / steps)), usdPerSol, t0 - (steps - step) * 1000)
}

beforeEach(() => {
  resetMomentumState()
  resetAlertsForTests()
  resetMomentumEngineForTests()
})

test('a steady, accelerating climb with real buyers scores well and holds above VWAP', () => {
  feed(pumpMint, 40, fraction => {
    const late = Math.max(0, fraction - 0.85) / 0.15
    return { mcap: 40_000 + 60_000 * late, volume: 20_000 + 30_000 * fraction + 80_000 * late, holders: Math.round(100 + 40 * 40 * fraction + 120 * late * late), buys: Math.round(500 + 2_000 * fraction + 900 * late), sells: Math.round(300 + 1_200 * fraction + 450 * late) }
  })
  const evaluated = evaluateMomentum(pumpMint, t0)
  assert.ok(evaluated)
  const { momentum } = evaluated
  assert.equal(momentum.disqualified, null)
  assert.equal(momentum.regime, 'EARLY_TRENCHES')
  assert.ok((momentum.buyerVelocity ?? 0) > (momentum.buyerBaseline ?? 0), 'recent buyer velocity beats the baseline')
  assert.equal(momentum.aboveVwap, true)
  assert.ok((momentum.volumeRatio ?? 0) > 2, `volume ratio ${momentum.volumeRatio}`)
  assert.ok(momentum.score >= 50, `score ${momentum.score}`)
})

test('heavy turnover on thin holders is disqualified as wash trading', () => {
  feed(pumpMint, 20, fraction => ({ mcap: 60_000, volume: 1_000 + 400_000 * fraction, holders: 80, buys: Math.round(4_000 * fraction), sells: Math.round(3_900 * fraction), liquidity: 15_000 }))
  const momentum = evaluateMomentum(pumpMint, t0)!.momentum
  assert.equal(momentum.score, 0)
  assert.equal(momentum.disqualified?.code, 'wash-trading')
})

test('bundlers, top 10 and live authorities are hard disqualifiers', () => {
  feed(pumpMint, 6, fraction => ({ mcap: 50_000, volume: 10_000 * fraction, holders: 200, buys: 100, sells: 50, bundlers: 14 }))
  assert.equal(evaluateMomentum(pumpMint, t0)!.momentum.disqualified?.code, 'bundled')
  feed(pumpMint, 6, fraction => ({ mcap: 50_000, volume: 10_000 * fraction, holders: 200, buys: 100, sells: 50, top10: 41 }))
  assert.equal(evaluateMomentum(pumpMint, t0)!.momentum.disqualified?.code, 'top10')
  feed(otherMint, 6, fraction => ({ mcap: 50_000, volume: 10_000 * fraction, holders: 200, buys: 100, sells: 50 }))
  noteMomentumAuthorities(otherMint, true, false)
  assert.equal(evaluateMomentum(otherMint, t0)!.momentum.disqualified?.code, 'mint-authority')
})

test('a coin whose authorities have not been read is named in the rug-risk summary, not zeroed', () => {
  feed(otherMint, 6, fraction => ({ mcap: 50_000, volume: 10_000 * fraction, holders: 200 + 100 * fraction, buys: 100, sells: 50 }))
  const momentum = evaluateMomentum(otherMint, t0)!.momentum
  assert.equal(momentum.disqualified, null)
  assert.match(momentum.rugRisk, /authority not read/)
})

test('identical bot buy sizes in the trades feed disqualify the coin', () => {
  feed(pumpMint, 6, fraction => ({ mcap: 50_000, volume: 10_000 * fraction, holders: 200, buys: 100, sells: 50 }))
  const trades = Array.from({ length: 40 }, (_, index) => ({
    signature: `sig${index}`, type: 'buy', tokenAddress: pumpMint, walletAddress: wallet(index), createdAt: new Date(t0 - index * 3_000).toISOString(),
    amountNative: index % 5 === 0 ? 0.37 + index / 100 : 0.15, amountToken: 1_000, transactionPriceUsd: 0.015,
  }))
  noteMomentumTrades(trades, t0)
  const momentum = evaluateMomentum(pumpMint, t0)!.momentum
  assert.equal(momentum.disqualified?.code, 'bot-sizes')
  assert.equal(momentum.uniqueBuyers5m, 40)
})

test('a blow-off top that gave back a third of its peak is penalised as exhaustion', () => {
  feed(pumpMint, 10, fraction => ({ mcap: fraction < 0.8 ? 20_000 + 70_000 * (fraction / 0.8) : 90_000 - 35_000 * ((fraction - 0.8) / 0.2), volume: 100_000 * fraction, holders: 300, buys: 100, sells: 50 }))
  const coin = momentumCoin(pumpMint)!
  const exhaustion = penaltyPoints(coin.fixed, deriveMomentum(coin, t0)).find(item => item.key === 'exhaustion')!
  assert.equal(exhaustion.points, CONFIG.penalties.exhaustion)
})

test('regimes follow the Pulse column and market cap band', () => {
  feed(pumpMint, 1, () => ({ mcap: 90_000, volume: 1, holders: 10, buys: 1, sells: 1 }))
  const coin = momentumCoin(pumpMint)!
  assert.equal(regimeFor(coin.fixed, 90_000), 'EARLY_TRENCHES')
  assert.equal(regimeFor({ ...coin.fixed, column: 'migrated' }, 900_000), 'BONDED_RUNNERS')
  assert.equal(regimeFor({ ...coin.fixed, column: 'migrated' }, 180_000), 'BONDED_RUNNERS')
  assert.equal(regimeFor({ ...coin.fixed, column: 'migrated' }, 9_000_000), null)
})

test('alerts need persistence, fire once, and re-fire only on +10 points or a doubled market cap', () => {
  const cycle = CONFIG.persistence.cycleMs
  assert.equal(notePersistence(pumpMint, 85, t0), 1)
  assert.equal(alertFor(pumpMint, 85, 'A', 100_000, 1, '', t0), null)
  assert.equal(notePersistence(pumpMint, 85, t0 + cycle), 2)
  const cycles = notePersistence(pumpMint, 85, t0 + 2 * cycle)
  assert.equal(cycles, 3)
  assert.equal(alertFor(pumpMint, 85, 'A', 100_000, cycles, '', t0)?.kind, 'first')
  assert.equal(alertFor(pumpMint, 88, 'A', 120_000, cycles, '', t0 + 1), null)
  assert.equal(alertFor(pumpMint, 95, 'S', 120_000, cycles, '', t0 + 2)?.kind, 'rescored')
  assert.equal(alertFor(pumpMint, 95, 'S', 250_000, cycles, '', t0 + 3)?.kind, 'doubled')
  assert.equal(notePersistence(pumpMint, 40, t0 + 3 * cycle), 0)
})

test('the cycle ranks the fast lane and the chart carries per-step volume', () => {
  feed(pumpMint, 12, fraction => ({ mcap: 40_000 + 50_000 * fraction, volume: 60_000 * fraction, holders: Math.round(100 + 300 * fraction), buys: Math.round(1_000 * fraction), sells: Math.round(500 * fraction) }))
  runMomentumCycle(t0)
  const points = momentumChart(pumpMint, 60_000, t0)
  assert.ok(points.length >= 50)
  assert.ok(points.slice(1).every(point => point.volume >= 0))
  assert.ok(points.at(-1)!.marketCap > points[0].marketCap)
})
