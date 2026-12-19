import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitIsotonic, isotonicPredict, trainBooster, boosterScore, fitLogistic } from '../src/lib/sports-desk/boost'
import { generateCombos, simulateCombo, swapWeakestLeg, DEFAULT_REQUEST } from '../src/lib/sports-desk/combos'
import { buildSportBook, indexLeague, liveProbability, opponentBaseline, teamForm } from '../src/lib/sports-desk/engine'
import { toDeviation, toElo, updateRating } from '../src/lib/sports-desk/glicko'
import { buildLeague } from '../src/lib/sports-desk/league'
import { createDesk, buildLegs, tickDesk, buildBooks } from '../src/lib/sports-desk/market'
import { betaFromInterval, beta, ewmaWeights, mulberry32 } from '../src/lib/sports-desk/math'
import { asksFor, fillForStake, kalshiFee, kellyFraction, netEdge, orderPayloads, parseKalshiBook, sizeStake } from '../src/lib/sports-desk/orderbook'
import { SPORTS } from '../src/lib/sports-desk/sports'
import type { Leg, Probability } from '../src/lib/sports-desk/types'

const close = (actual: number, expected: number, tolerance: number, message?: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} expected ${expected}, got ${actual}`)

test('Kalshi fee is 7% of contracts × P × (1 − P), rounded up to the cent', () => {
  assert.equal(kalshiFee(100, 0.5), 1.75)
  assert.equal(kalshiFee(1, 0.5), 0.02)
  assert.equal(kalshiFee(10, 0.9), 0.07)
  assert.equal(kalshiFee(0, 0.5), 0)
})

test('YES asks come from NO bids and the stake walks the book', () => {
  const book = { yes: [{ price: 0.4, size: 50 }, { price: 0.41, size: 10 }], no: [{ price: 0.55, size: 100 }, { price: 0.57, size: 10 }] }
  const asks = asksFor(book, 'yes')
  assert.deepEqual(asks.map(level => level.price), [0.43, 0.45])
  const small = fillForStake(asks, 2)
  assert.equal(small.contracts, 4)
  close(small.vwap, 0.43, 1e-9)
  const large = fillForStake(asks, 40)
  assert.equal(large.contracts, 10 + Math.floor((40 - 10 * (0.43 + 0.07 * 0.43 * 0.57)) / (0.45 + 0.07 * 0.45 * 0.55)))
  assert.ok(large.vwap > 0.43 && large.slippage > 0)
  assert.equal(large.levels, 2)
})

test('edge, Kelly and stake sizing agree', () => {
  close(netEdge(0.6, 0.5), 0.2, 1e-12)
  close(kellyFraction(0.6, 0.5), 0.2, 1e-12)
  assert.equal(kellyFraction(0.4, 0.5), 0)
  const asks = [{ price: 0.5, size: 100000 }]
  const sized = sizeStake(asks, 0.6, 10000, 0.25)
  close(sized.stake, 10000 * 0.25 * kellyFraction(0.6, sized.unit), 2)
})

test('Kalshi books read in both the dollar and the older cent format', () => {
  const dollars = parseKalshiBook({ orderbook_fp: { yes_dollars: [['0.4200', '13.00']], no_dollars: [['0.5600', '17.00']] } })
  assert.deepEqual(dollars, { yes: [{ price: 0.42, size: 13 }], no: [{ price: 0.56, size: 17 }] })
  const centsBook = parseKalshiBook({ orderbook: { yes: [[42, 13]], no: null } })
  assert.deepEqual(centsBook, { yes: [{ price: 0.42, size: 13 }], no: [] })
  assert.deepEqual(parseKalshiBook('nonsense'), { yes: [], no: [] })
})

test('order payloads are display bodies in both request shapes', () => {
  const [events, portfolio] = orderPayloads('KXNBAGAME-26DEC19HARRED-HAR', 'no', 12, 0.38, 'paper-1')
  assert.equal(events.endpoint, 'POST /trade-api/v2/portfolio/events/orders')
  assert.equal(events.body.side, 'ask')
  assert.equal(events.body.price, '0.6200')
  assert.equal(events.body.count, '12.00')
  assert.equal(portfolio.body.side, 'no')
  assert.equal(portfolio.body.no_price, 38)
})

test('Glicko-2 matches the worked example in Glickman (2012)', () => {
  const scale = 173.7178
  const player = { mu: 0, phi: 200 / scale, sigma: 0.06 }
  const opponent = (rating: number, rd: number) => ({ mu: (rating - 1500) / scale, phi: rd / scale, sigma: 0.06 })
  const next = updateRating(player, [{ opponent: opponent(1400, 30), score: 1 }, { opponent: opponent(1550, 100), score: 0 }, { opponent: opponent(1700, 300), score: 0 }])
  close(toElo(next), 1464.06, 0.05)
  close(toDeviation(next), 151.52, 0.05)
  close(next.sigma, 0.05999, 0.00001)
})

test('EWMA weights favour the newest game and sum to one', () => {
  const weights = ewmaWeights(5, 0.35)
  close(weights.reduce((sum, value) => sum + value, 0), 1, 1e-12)
  assert.ok(weights[4] > weights[0])
  close(weights[4] / weights[0], 1 / 0.65 ** 4, 1e-9)
})

test('isotonic fit is monotone and the booster learns a threshold', () => {
  const iso = fitIsotonic([0.1, 0.2, 0.3, 0.4, 0.5, 0.6], [0, 1, 0, 1, 1, 1])
  for (let index = 1; index < iso.y.length; index++) assert.ok(iso.y[index] >= iso.y[index - 1])
  assert.ok(isotonicPredict(iso, 0.55) > isotonicPredict(iso, 0.15))
  const rng = mulberry32(5)
  const rows = Array.from({ length: 600 }, () => [rng() * 2 - 1, rng()])
  const labels = rows.map(row => (row[0] > 0.2 ? 1 : 0))
  const booster = trainBooster(rows, labels)
  assert.ok(boosterScore(booster, [0.8, 0.5]) > 1)
  assert.ok(boosterScore(booster, [-0.8, 0.5]) < -1)
  const weights = fitLogistic(rows.map(row => [row[0]]), labels)
  assert.ok(weights[0] > 2)
})

test('Beta fitted to a credible interval keeps its mean', () => {
  const shape = betaFromInterval(0.62, 0.52, 0.71)
  close(shape.a / (shape.a + shape.b), 0.62, 1e-9)
  const rng = mulberry32(9)
  let sum = 0
  for (let index = 0; index < 4000; index++) sum += beta(rng, shape.a, shape.b)
  close(sum / 4000, 0.62, 0.01)
})

test('L5 residuals subtract the opponent’s season-to-date allowed baseline', () => {
  const index = indexLeague(buildLeague('NBA', 77))
  const team = index.league.teams[3].id
  const form = teamForm(index, team, index.league.days, { injury: 0, rest: 1 })!
  assert.equal(form.rows.length, 5)
  const row = form.rows[4]
  const game = index.league.games.find(item => item.id === row.gameId)!
  const own = game.home === team ? game.metrics.ortg.home : game.metrics.ortg.away
  close(row.residual, own - opponentBaseline(index, row.opponent, 'ortg', game.day), 1e-9)
  assert.ok(Number.isFinite(form.offense) && Number.isFinite(form.season) && form.volatility >= 0)
})

test('each sport model is scored out of sample and beats the Glicko-2 prior alone on basketball', () => {
  const book = buildSportBook('NBA', 4242)
  assert.ok(book.model.evaluated > 100)
  assert.ok(book.model.brier.blend < book.model.brier.prior, `blend ${book.model.brier.blend} vs prior ${book.model.brier.prior}`)
  assert.ok(book.model.calibration.length >= 4)
})

test('the in-play bridge settles at the horn and starts near the pre-match posterior', () => {
  const sport = SPORTS.NBA
  const pregame: Probability = { p: 0.62, low: 0.52, high: 0.71, prior: 0.6, model: 0.63, weight: 0.7, pregame: 0.62 }
  const start = liveProbability(pregame, sport, { homeScore: 0, awayScore: 0, elapsed: 0, total: 2880, possession: null, pace: 1 })
  close(start.p, 0.62, 0.005)
  const late = liveProbability(pregame, sport, { homeScore: 100, awayScore: 90, elapsed: 2800, total: 2880, possession: null, pace: 1 })
  assert.ok(late.p > 0.97)
  const done = liveProbability(pregame, sport, { homeScore: 90, awayScore: 100, elapsed: 2880, total: 2880, possession: null, pace: 1 })
  assert.equal(done.p, 0)
})

const books = buildBooks(31)

test('the desk ticks deterministically and keeps every board full', () => {
  const start = Date.UTC(2026, 11, 19, 20)
  let a = createDesk(31, start, books)
  let b = createDesk(31, start, books)
  for (let step = 0; step < 400; step++) {
    a = tickDesk(a, start + step * 1500)
    b = tickDesk(b, start + step * 1500)
  }
  assert.deepEqual(a.matchups.map(item => [item.id, item.state, item.live?.homeScore]), b.matchups.map(item => [item.id, item.state, item.live?.homeScore]))
  for (const sport of Object.values(SPORTS)) assert.ok(a.matchups.filter(item => item.sport === sport.id && item.state !== 'FINAL').length >= sport.slate)
  assert.ok(a.matchups.some(item => item.state === 'FINAL' && item.result))
})

test('combos respect K, distinct matchups, the probability band and the exposure cap', () => {
  const desk = createDesk(31, Date.UTC(2026, 11, 19, 20), books)
  const legs = buildLegs(desk, 25000, 0.25)
  const request = { ...DEFAULT_REQUEST, count: 10, legs: 3, legFloor: 0.5, minEdge: -0.2, comboMin: 0.05, comboMax: 0.6, exposureCap: 0.35, trials: 2000 }
  const result = generateCombos(legs, request)
  assert.ok(result.combos.length > 0, result.note ?? '')
  const use = new Map<string, number>()
  for (const combo of result.combos) {
    assert.equal(combo.legs.length, 3)
    assert.equal(new Set(combo.legs.map(leg => leg.matchupId)).size, 3)
    const product = combo.legs.reduce((value, leg) => value * leg.prob.p, 1)
    assert.ok(product >= request.comboMin && product <= request.comboMax)
    for (const leg of combo.legs) use.set(leg.id, (use.get(leg.id) ?? 0) + 1)
    close(combo.stats.modelProb, product, 0.05)
    assert.ok(combo.stats.bandLow <= combo.stats.modelProb && combo.stats.modelProb <= combo.stats.bandHigh)
  }
  for (const value of use.values()) assert.ok(value <= Math.floor(request.exposureCap * request.count))
  const again = generateCombos(legs, request)
  assert.deepEqual(again.combos.map(combo => combo.id), result.combos.map(combo => combo.id))
  const swapped = swapWeakestLeg(result.combos[0], legs, request)
  if (swapped) assert.notDeepEqual(swapped.legs.map(leg => leg.id).sort(), result.combos[0].legs.map(leg => leg.id).sort())
})

test('the Monte Carlo price of a combo is the product of its VWAPs plus the fee', () => {
  const leg = (id: string, p: number, vwap: number): Leg => ({ id, matchupId: id, ticker: `SIM-${id}`, sport: 'NBA', side: 'yes', teamId: 'a', opponentId: 'b', label: id, state: 'PRE', prob: { p, low: p - 0.05, high: p + 0.05, prior: p, model: p, weight: 0.5, pregame: p }, bestAsk: vwap, bestBid: vwap - 0.01, vwap, costPerContract: vwap, edge: p / vwap - 1, kelly: 0, injuryFlag: false, netEfficiency: 0 })
  const stats = simulateCombo([leg('a', 0.7, 0.6), leg('b', 0.65, 0.55)], { bankroll: 1000, kellyMultiplier: 0.25, trials: 10000 }, 3)
  close(stats.price, 0.33, 1e-9)
  close(stats.costPerContract, 0.33 + 0.07 * 0.33 * 0.67, 1e-9)
  close(stats.modelProb, 0.455, 0.01)
  assert.equal(stats.trials, 10000)
  assert.ok(stats.edge > 0 && stats.stake > 0)
})
