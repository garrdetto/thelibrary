import assert from 'node:assert/strict'
import { test } from 'node:test'
import { axiomMeasures, axiomScore, dropPenalty, noteAxiomRow, resetAxiomScoreForTests, scaleMeasure } from './axiom-score.js'
import type { PulseRow } from './pulse-feed.js'

const row = (over: Partial<PulseRow>): PulseRow => ({
  column: 'newPairs', pairAddress: 'So11111111111111111111111111111111111111112', tokenAddress: 'So11111111111111111111111111111111111111112',
  marketCap: 100, volume: 50, buyVolume: 30, numHolders: 100, numTxns: 200, numBuys: 120, numSells: 80, userCount: 40,
  top10HoldersPercent: 20, devHoldsPercent: 2, snipersHoldPercent: 3, insidersHoldPercent: 1, bundlersHoldPercent: 5, freshWalletsHoldPercent: 4,
  proTradersHoldPercent: 10, kolCount: 1, devCreationCount: 1, devMigrationCount: 0, twitter: 'x', ...over,
} as PulseRow)

test('measures come only from the Pulse rows: changes, per-minute rates and shares', () => {
  resetAxiomScoreForTests()
  const mint = 'Mint1111111111111111111111111111111111111111'
  const t0 = 1_000_000
  noteAxiomRow(mint, row({ marketCap: 100, numHolders: 100, numTxns: 200, numBuys: 120, numSells: 80, userCount: 40 }), 70, t0)
  noteAxiomRow(mint, row({ marketCap: 105, numHolders: 110, numTxns: 230, numBuys: 145, numSells: 85, userCount: 50 }), 70, t0 + 30_000)
  noteAxiomRow(mint, row({ marketCap: 120, numHolders: 130, numTxns: 280, numBuys: 180, numSells: 100, userCount: 60 }), 70, t0 + 60_000)
  const measures = axiomMeasures(mint, t0 + 60_000)
  assert.equal(Math.round(measures.mcapChange1m!), 20)
  assert.equal(Math.round(measures.mcapChange30s!), 14)
  assert.equal(Math.round(measures.holdersPerMin!), 30)
  assert.equal(Math.round(measures.buyShare1m!), 75)
  assert.equal(measures.viewersChange1m, 50)
  assert.equal(measures.buyVolumeShare, 60)
  const score = axiomScore(mint, t0 + 60_000)
  assert.ok(score && score.score >= 0 && score.score <= 100)
  assert.ok(score!.parts.every(part => part.scaled >= 0 && part.scaled <= 100))
})

test('chasing a spike scores low on calm, and lower-is-better shares are flipped', () => {
  resetAxiomScoreForTests()
  const mint = 'Mint2222222222222222222222222222222222222222'
  noteAxiomRow(mint, row({ marketCap: 100 }), 70, 0)
  noteAxiomRow(mint, row({ marketCap: 140 }), 70, 30_000)
  assert.equal(axiomMeasures(mint, 30_000).calm, 0)
  assert.equal(scaleMeasure('bundlers', 30, 0), 70)
  assert.equal(scaleMeasure('buyShare1m', 80, 0), 80)
})

test('with enough coins seen, a measure is its rank among them', () => {
  resetAxiomScoreForTests()
  for (let index = 0; index < 100; index += 1) {
    const mint = `Coin-${index}`
    noteAxiomRow(mint, row({ userCount: index }), 70, 0)
  }
  assert.equal(scaleMeasure('viewers', 75, 1), 75.5)
  assert.equal(scaleMeasure('viewers', 0, 1), 0.5)
})

test('a tiny holder share ranks with the exact zeros, not above them', () => {
  resetAxiomScoreForTests()
  for (let index = 0; index < 100; index += 1) noteAxiomRow(`Zero-${index}`, row({ snipersHoldPercent: index < 80 ? 0 : 5 + index }), 70, 1_000_000)
  const tiny = scaleMeasure('snipers', 0.00004, 1_000_001)
  const zero = scaleMeasure('snipers', 0, 1_000_001)
  assert.equal(tiny, zero)
  assert.ok(tiny >= 50)
})

test('one pool per coin: the followed pool stays unless another is over twice as deep', async () => {
  const { deeperPool } = await import('./pulse-feed.js')
  const pool = (pairAddress: string, liquidityNative: number) => row({ pairAddress, liquidityNative } as Partial<PulseRow>)
  assert.equal(deeperPool(pool('B', 150), pool('A', 100), 'A'), false)
  assert.equal(deeperPool(pool('B', 250), pool('A', 100), 'A'), true)
  assert.equal(deeperPool(pool('B', 150), pool('A', 100), null), true)
})

test('action measures come from the 5-minute running totals, scaled to the market cap', () => {
  resetAxiomScoreForTests()
  const mint = 'Mint5555555555555555555555555555555555555555'
  noteAxiomRow(mint, row({ marketCap: 1_000, volume: 100, numTxns: 1_000, numBuys: 600, numSells: 400, liquidityNative: 50 }), 100, 0)
  noteAxiomRow(mint, row({ marketCap: 1_000, volume: 300, numTxns: 1_600, numBuys: 1_000, numSells: 600, liquidityNative: 50 }), 100, 300_000)
  const measures = axiomMeasures(mint, 300_000)
  assert.equal(measures.tradesPerK, 6)
  assert.equal(measures.volume5mToMcap, 0.2)
  assert.equal(measures.liquidityToMcap, 0.1)
  assert.equal(measures.buyShare5m, 400 / 600 * 100)
})

test('a coin that just tanked or has little action cannot score 80 or more', () => {
  resetAxiomScoreForTests()
  const busy = { numTxns: 0, numBuys: 0, numSells: 0, userCount: 400 }
  const tanked = 'Mint6666666666666666666666666666666666666666'
  noteAxiomRow(tanked, row({ ...busy, marketCap: 1_000 }), 100, 0)
  noteAxiomRow(tanked, row({ ...busy, marketCap: 1_000, numTxns: 2_000, numBuys: 900, numSells: 1_100 }), 100, 120_000)
  noteAxiomRow(tanked, row({ ...busy, marketCap: 700, numTxns: 2_400, numBuys: 1_000, numSells: 1_400 }), 100, 160_000)
  const score = axiomScore(tanked, 160_000)!
  assert.ok(score.score <= 50, `score ${score.score}`)
  assert.match(score.caps!.join(' '), /Tanked/)

  const quiet = 'Mint7777777777777777777777777777777777777777'
  noteAxiomRow(quiet, row({ marketCap: 1_000, numTxns: 0, userCount: 60 }), 100, 0)
  noteAxiomRow(quiet, row({ marketCap: 1_050, numTxns: 50, userCount: 60 }), 100, 120_000)
  const quietScore = axiomScore(quiet, 120_000)!
  assert.ok(quietScore.score <= 70)
  assert.match(quietScore.caps!.join(' '), /trades in 5 minutes/)
  assert.match(quietScore.caps!.join(' '), /viewers/)
})

test('a falling price costs points, the last 5 seconds most', () => {
  resetAxiomScoreForTests()
  const fast = 'Mint8888888888888888888888888888888888888888'
  for (let second = 0; second <= 60; second += 1) noteAxiomRow(fast, row({ marketCap: second < 56 ? 1_000 : 970 }), 100, second * 1_000)
  const slow = 'Mint9999999999999999999999999999999999999999'
  for (let second = 0; second <= 60; second += 1) noteAxiomRow(slow, row({ marketCap: second < 5 ? 1_000 : 970 }), 100, second * 1_000)
  const quick = dropPenalty(fast, 60_000)
  const old = dropPenalty(slow, 60_000)
  assert.equal(quick.drops[0].seconds, 5)
  assert.ok(quick.points > old.points, `${quick.points} vs ${old.points}`)
  assert.equal(quick.points, Math.round((0.4 * 1 + 0.3 * 0.6 + 0.2 * 0.3 + 0.1 * 0.2) * 60))
  const flat = 'MintAAAA9999999999999999999999999999999999999'
  for (let second = 0; second <= 60; second += 1) noteAxiomRow(flat, row({ marketCap: 1_000 + second }), 100, second * 1_000)
  assert.equal(dropPenalty(flat, 60_000).points, 0)
})

test('a 50% fall in 5 seconds with no rebound halves the score until viewers and holders keep rising for 30 s', () => {
  resetAxiomScoreForTests()
  const mint = 'MintCRASH999999999999999999999999999999999999'
  const feed = (second: number, marketCap: number, viewers: number, holders: number) => noteAxiomRow(mint, row({ marketCap, userCount: viewers, numHolders: holders }), 100, second * 1_000)
  for (let second = 0; second <= 30; second += 1) feed(second, 1_000, 300, 500)
  for (let second = 31; second <= 33; second += 1) feed(second, 1_000 - (second - 30) * 200, 300, 500)
  const before = axiomScore(mint, 33_000)!
  assert.ok(!before.caps!.some(reason => reason.startsWith('Crashed')), 'not confirmed until 5 s pass without a rebound')
  for (let second = 34; second <= 40; second += 1) feed(second, 420, 300, 500)
  const crashed = axiomScore(mint, 40_000)!
  assert.match(crashed.caps![0], /^Crashed 6\d% in 5 seconds/)
  for (let second = 41; second <= 60; second += 1) feed(second, 430, 300, 500)
  assert.match(axiomScore(mint, 60_000)!.caps![0], /^Crashed/)
  for (let second = 61; second <= 100; second += 1) feed(second, 450, 300 + (second - 60) * 2, 500 + (second - 60) * 3)
  assert.ok(!axiomScore(mint, 100_000)!.caps!.some(reason => reason.startsWith('Crashed')), 'lifted after 30 s of rising viewers and holders')
})

test('a fall that wins back half of the drop within 5 seconds is not a crash', () => {
  resetAxiomScoreForTests()
  const mint = 'MintBOUNCE99999999999999999999999999999999999'
  const feed = (second: number, marketCap: number) => noteAxiomRow(mint, row({ marketCap }), 100, second * 1_000)
  for (let second = 0; second <= 10; second += 1) feed(second, 1_000)
  feed(12, 450)
  feed(14, 800)
  for (let second = 15; second <= 25; second += 1) feed(second, 820)
  assert.ok(!axiomScore(mint, 25_000)!.caps!.some(reason => reason.startsWith('Crashed')))
})
