import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitIsotonic, isotonicPredict, trainBooster, boosterScore, fitLogistic } from '../src/lib/sports-desk/boost'
import { generateCombos, legSizes, rangeLegs, simulateCombo, swapWeakestLeg, DEFAULT_REQUEST } from '../src/lib/sports-desk/combos'
import { buildSportBook, indexLeague, liveProbability, opponentBaseline, teamForm } from '../src/lib/sports-desk/engine'
import { toDeviation, toElo, updateRating } from '../src/lib/sports-desk/glicko'
import { buildLeague } from '../src/lib/sports-desk/league'
import { createDesk, buildLegs, tickDesk, buildBooks } from '../src/lib/sports-desk/market'
import { betaFromInterval, beta, ewmaWeights, mulberry32 } from '../src/lib/sports-desk/math'
import { asksFor, fillForStake, kalshiFee, kellyFraction, netEdge, orderPayloads, parseKalshiBook, sizeStake } from '../src/lib/sports-desk/orderbook'
import { SPORTS } from '../src/lib/sports-desk/sports'
import type { Leg, Probability } from '../src/lib/sports-desk/types'
import { parseInjuries, parseScoreboard, parseSummary, easternDay, shiftDay, type EspnEvent } from '../src/lib/sports-desk/espn'
import { buildRealBook, buildRealDesk, liveFromEspn, matchKalshi, teamKey } from '../src/lib/sports-desk/real'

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

test('combos respect K, distinct matchups, the payout range and the exposure cap', () => {
  const desk = createDesk(31, Date.UTC(2026, 11, 19, 20), books)
  const legs = buildLegs(desk, 25000, 0.25)
  const request = { ...DEFAULT_REQUEST, count: 10, legs: 3, legFloor: 0.5, minEdge: -0.2, payoutMin: 1.8, payoutMax: 12, exposureCap: 0.35, trials: 2000 }
  const result = generateCombos(legs, request)
  assert.ok(result.combos.length > 0, result.note ?? '')
  const use = new Map<string, number>()
  for (const combo of result.combos) {
    assert.equal(combo.legs.length, 3)
    assert.equal(new Set(combo.legs.map(leg => leg.matchupId)).size, 3)
    assert.ok(combo.stats.payout >= request.payoutMin - 1e-9 && combo.stats.payout <= request.payoutMax + 1e-9, `payout ${combo.stats.payout}`)
    close(combo.stats.payout, 1 / combo.stats.costPerContract, 1e-9)
    const product = combo.legs.reduce((value, leg) => value * leg.prob.p, 1)
    for (const leg of combo.legs) use.set(leg.id, (use.get(leg.id) ?? 0) + 1)
    close(combo.stats.modelProb, product, 0.05)
    assert.ok(combo.stats.bandLow <= combo.stats.modelProb && combo.stats.modelProb <= combo.stats.bandHigh)
  }
  for (const value of use.values()) assert.ok(value <= Math.floor(request.exposureCap * request.count))
  const again = generateCombos(legs, request)
  assert.deepEqual(again.combos.map(combo => combo.id), result.combos.map(combo => combo.id))
  const swapped = swapWeakestLeg(result.combos[0], legs, request)
  if (swapped) {
    assert.notDeepEqual(swapped.legs.map(leg => leg.id).sort(), result.combos[0].legs.map(leg => leg.id).sort())
    assert.ok(swapped.stats.payout >= request.payoutMin - 1e-9 && swapped.stats.payout <= request.payoutMax + 1e-9)
  }
})

test('a tight payout range like 1.05x to 1.4x finds short slips of heavy favourites, any leg count on auto', () => {
  const leg = (id: string, p: number, vwap: number): Leg => ({ id, matchupId: `m-${id}`, ticker: `SIM-${id}`, sport: 'NBA', side: 'yes', teamId: 'a', opponentId: 'b', label: id, state: 'PRE', prob: { p, low: p - 0.03, high: Math.min(p + 0.03, 0.99), prior: p, model: p, weight: 0.5, pregame: p }, bestAsk: vwap, bestBid: vwap - 0.01, vwap, costPerContract: vwap, edge: p / vwap - 1, kelly: 0, injuryFlag: false, netEfficiency: 0 })
  const legs = [leg('a', 0.97, 0.93), leg('b', 0.95, 0.9), leg('c', 0.93, 0.88), leg('d', 0.92, 0.86), leg('e', 0.9, 0.84), leg('f', 0.7, 0.62), leg('g', 0.55, 0.45)]
  const request = { ...DEFAULT_REQUEST, sports: ['NBA' as const], count: 6, legs: 0, payoutMin: 1.05, payoutMax: 1.4, legFloor: 0.5, minEdge: 0, exposureCap: 1, trials: 1000 }
  assert.deepEqual(legSizes(request), [2, 3, 4, 5, 6])
  const result = generateCombos(legs, request)
  assert.ok(result.combos.length > 0, result.note ?? '')
  for (const combo of result.combos) {
    assert.ok(combo.stats.payout >= 1.05 - 1e-9 && combo.stats.payout <= 1.4 + 1e-9, `payout ${combo.stats.payout}`)
    assert.ok(combo.legs.length >= 2)
    assert.ok(combo.legs.every(item => item.id !== 'f' && item.id !== 'g'), 'a leg that pays more than 1.4x alone never fits')
  }
  assert.ok(new Set(result.combos.map(combo => combo.legs.length)).size > 1, 'auto mixes leg counts')
  const fixed = generateCombos(legs, { ...request, legs: 2 })
  assert.ok(fixed.combos.every(combo => combo.legs.length === 2))
  assert.deepEqual(rangeLegs(legs, request).map(item => item.id).sort(), ['a', 'b', 'c', 'd', 'e'])
  const none = generateCombos(legs, { ...request, payoutMin: 1.01, payoutMax: 1.02 })
  assert.equal(none.combos.length, 0)
  assert.ok(none.note && /1\.01x to 1\.02x/.test(none.note))
})

test('the simulated line score adds up to the score in every period played', () => {
  const start = Date.UTC(2026, 11, 19, 20)
  let desk = createDesk(31, start, books)
  for (let step = 0; step < 300; step++) desk = tickDesk(desk, start + step * 1500)
  const withLines = desk.matchups.filter(item => item.live?.lines)
  assert.ok(withLines.length > 5)
  for (const matchup of withLines) {
    const lines = matchup.live!.lines!
    assert.equal(lines.home.reduce((sum, value) => sum + value, 0), matchup.live!.homeScore, matchup.id)
    assert.equal(lines.away.reduce((sum, value) => sum + value, 0), matchup.live!.awayScore, matchup.id)
    assert.ok(lines.home.length <= SPORTS[matchup.sport].periods)
  }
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


const espnTeam = (id: string, location: string, name: string, abbr: string) => ({ id, location, name, abbreviation: abbr, displayName: `${location} ${name}`, shortDisplayName: name })

test('ESPN scoreboards and injury reports read into plain events', () => {
  const board = parseScoreboard({
    week: { number: 16 }, season: { type: 2, year: 2026 },
    events: [{
      id: '401', date: '2026-12-20T01:00Z', status: { period: 3, clock: 412, type: { state: 'in', completed: false, shortDetail: '6:52 - 3rd' } },
      competitions: [{ situation: { possession: '17' }, competitors: [
        { id: '17', homeAway: 'home', score: '71', team: espnTeam('17', 'Golden State', 'Warriors', 'GS'), records: [{ name: 'overall', type: 'total', summary: '18-9' }], linescores: [{ value: 30 }, { value: 22 }, { value: 19 }], curatedRank: { current: 99 } },
        { id: '2', homeAway: 'away', score: '66', team: espnTeam('2', 'Boston', 'Celtics', 'BOS'), linescores: [{ value: 25 }, { value: 24 }, { value: 17 }] },
      ], venue: { fullName: 'Chase Center' }, broadcasts: [{ names: ['ESPN'] }] }],
    }, { id: '402', competitions: [{ competitors: [] }] }],
  })
  assert.equal(board.events.length, 1)
  assert.equal(board.week, 16)
  const [event] = board.events
  assert.equal(event.state, 'in')
  assert.equal(event.home.score, 71)
  assert.equal(event.possession, 'home')
  assert.equal(event.home.record, '18-9')
  assert.equal(event.home.rank, undefined, 'rank 99 means unranked')
  assert.deepEqual(event.away.line, [25, 24, 17])
  assert.equal(event.venue, 'Chase Center')
  assert.equal(event.broadcast, 'ESPN')
  const injuries = parseInjuries({ injuries: [{ id: '17', displayName: 'Golden State Warriors', injuries: [
    { status: 'Out', athlete: { displayName: 'Player One', position: { abbreviation: 'G' } } },
    { status: 'Day-To-Day', athlete: { displayName: 'Player Two', position: { abbreviation: 'F' } } },
    { status: 'Active', athlete: { displayName: 'Player Three' } },
  ] }] })
  assert.deepEqual(injuries.map(item => [item.teamId, item.status]), [['17', 'OUT'], ['17', 'QUESTIONABLE']])
  assert.equal(shiftDay('20260301', -1), '20260228')
  assert.equal(easternDay(Date.UTC(2026, 11, 20, 3)), '20261219')
})

function simToEspn(seed: number) {
  const league = buildLeague('NBA', seed)
  const start = Date.UTC(2026, 9, 21, 23)
  const events: EspnEvent[] = league.games.map(game => {
    const team = (id: string, score: number) => {
      const source = league.teams.find(item => item.id === id)!
      return { id: id.split('-')[1], abbr: source.abbr, name: source.name, location: source.city, displayName: `${source.city} ${source.name}`, shortName: source.name, score }
    }
    return { id: game.id.replace(/\D/g, ''), date: new Date(start + game.day * 86_400_000).toISOString(), state: 'post', completed: true, period: 4, clock: 0, detail: 'Final', neutral: false, home: team(game.home, game.homeScore), away: team(game.away, game.awayScore), possession: null, week: null, seasonType: 2 }
  })
  return { league, events }
}

test('the real board rates ESPN results and prices a matched Kalshi market', () => {
  const { events } = simToEspn(61)
  const book = buildRealBook('NBA', events, [], 7)
  assert.ok(book.games > 200)
  assert.ok(book.model.bags.length > 0, 'enough results to train the boosted model')
  assert.ok(book.model.evaluated > 30)
  const [home, away] = [events[0].home, events[0].away]
  const tonight: EspnEvent = { ...events[0], id: '9001', date: new Date(Date.now() + 3_600_000).toISOString(), state: 'pre', completed: false, home: { ...home, score: 0 }, away: { ...away, score: 0 } }
  const market = { ticker: `KXNBAGAME-26DEC20${away.abbr}${home.abbr}-${home.abbr}`, event: `KXNBAGAME-26DEC20${away.abbr}${home.abbr}`, title: `${away.location} at ${home.location} Winner?`, side: home.location, closes: new Date(Date.now() + 6 * 3_600_000).toISOString(), yesBid: 0.55, yesAsk: 0.57, last: 0.56, volume: 1000, volume24h: 100, openInterest: 50 }
  const decoy = { ...market, ticker: `${market.event}-${away.abbr}`, side: away.location }
  assert.equal(matchKalshi(tonight, [decoy, market])?.ticker, market.ticker)
  const orderBook = { yes: [{ price: 0.55, size: 400 }], no: [{ price: 0.43, size: 400 }] }
  const desk = buildRealDesk({ NBA: book }, { NBA: [tonight] }, { NBA: [decoy, market] }, { [market.ticker]: orderBook }, { NBA: [] }, Date.now())
  assert.equal(desk.matchups.length, 1)
  const [matchup] = desk.matchups
  assert.equal(matchup.ticker, market.ticker)
  assert.equal(matchup.home, teamKey('NBA', home.id))
  const legs = buildLegs(desk, 10000, 0.25)
  assert.equal(legs.length, 2)
  assert.ok(legs.every(leg => leg.prob.p > 0 && leg.prob.p < 1 && Number.isFinite(leg.edge)))
  const finished = buildRealDesk({ NBA: book }, { NBA: [{ ...tonight, state: 'post', completed: true, home: { ...tonight.home, score: 101 }, away: { ...tonight.away, score: 99 } }] }, { NBA: [market] }, {}, { NBA: [] }, Date.now(), desk)
  assert.equal(finished.matchups[0].result, 'home')
  assert.equal(finished.pregame[matchup.id].p, desk.pregame[matchup.id].p)
})

test('ESPN period and clock become seconds played', () => {
  const nba = liveFromEspn(SPORTS.NBA, { id: '1', date: '', state: 'in', completed: false, period: 3, clock: 300, detail: '5:00 - 3rd', neutral: false, home: { id: 'a', abbr: 'A', name: '', location: '', displayName: '', shortName: '', score: 70 }, away: { id: 'b', abbr: 'B', name: '', location: '', displayName: '', shortName: '', score: 60 }, possession: null, week: null, seasonType: null })
  assert.equal(nba.elapsed, 2 * 720 + 420)
  const mlb = liveFromEspn(SPORTS.MLB, { ...({} as EspnEvent), id: '2', date: '', state: 'in', completed: false, period: 7, clock: 0, detail: 'Bot 7th', neutral: false, home: { id: 'a', abbr: 'A', name: '', location: '', displayName: '', shortName: '', score: 3 }, away: { id: 'b', abbr: 'B', name: '', location: '', displayName: '', shortName: '', score: 2 }, possession: null, week: null, seasonType: null })
  assert.equal(mlb.elapsed, 6 * 360 + 180 + 90)
})

test('an ESPN summary reads into a line score, box score, leaders and the latest plays', () => {
  const competitor = (id: string, side: string, score: string, line: number[]) => ({ id, homeAway: side, score, team: { id, abbreviation: side === 'home' ? 'GS' : 'BOS', displayName: side === 'home' ? 'Golden State Warriors' : 'Boston Celtics' }, record: [{ type: 'total', summary: side === 'home' ? '18-9' : '20-7' }], linescores: line.map(value => ({ displayValue: String(value) })) })
  const summary = parseSummary({
    header: { competitions: [{ status: { type: { state: 'in', shortDetail: '6:52 - 3rd' } }, competitors: [competitor('17', 'home', '71', [30, 22, 19]), competitor('2', 'away', '66', [25, 24, 17])] }] },
    boxscore: {
      teams: [
        { team: { id: '2' }, statistics: [{ name: 'fieldGoalPct', label: 'Field Goal %', displayValue: '44.1' }, { name: 'turnovers', label: 'Turnovers', displayValue: '9' }] },
        { team: { id: '17' }, statistics: [{ name: 'fieldGoalPct', label: 'Field Goal %', displayValue: '48.0' }, { name: 'turnovers', label: 'Turnovers', displayValue: '7' }] },
      ],
      players: [{ team: { id: '17' }, statistics: [{ labels: ['MIN', 'PTS', 'REB'], totals: ['', '71', '30'], athletes: [
        { athlete: { displayName: 'Player One', shortName: 'P. One', position: { abbreviation: 'G' } }, starter: true, stats: ['28', '24', '5'] },
        { athlete: { displayName: 'Bench Player' }, didNotPlay: true, stats: [] },
      ] }] }],
    },
    leaders: [{ team: { id: '17' }, leaders: [{ displayName: 'Points', leaders: [{ displayValue: '24 PTS', athlete: { displayName: 'Player One' } }] }] }],
    plays: [{ text: 'Tip-off', period: { number: 1 }, clock: { displayValue: '12:00' }, homeScore: 0, awayScore: 0 }, { text: 'Player One makes 3-pt jumper', period: { number: 3 }, clock: { displayValue: '6:52' }, homeScore: 71, awayScore: 66, scoringPlay: true, team: { id: '17' } }],
    winprobability: [{ homeWinPercentage: 0.6 }, { homeWinPercentage: 0.71 }],
    gameInfo: { venue: { fullName: 'Chase Center' }, attendance: 18064 },
    pickcenter: [{ details: 'GS -4.5', overUnder: 226.5 }],
  }, '401')
  assert.ok(summary)
  assert.equal(summary.state, 'in')
  assert.deepEqual(summary.home.line, [30, 22, 19])
  assert.equal(summary.away.record, '20-7')
  assert.deepEqual(summary.teamStats[0], { label: 'Field Goal %', home: '48.0', away: '44.1' })
  assert.equal(summary.players.length, 1)
  assert.equal(summary.players[0].side, 'home')
  assert.deepEqual(summary.players[0].rows.map(row => row.name), ['P. One'])
  assert.deepEqual(summary.leaders[0], { side: 'home', category: 'Points', player: 'Player One', value: '24 PTS' })
  assert.equal(summary.plays[0].text, 'Player One makes 3-pt jumper', 'newest play first')
  assert.equal(summary.plays[0].side, 'home')
  assert.ok(summary.plays[0].scoring)
  assert.equal(summary.winProbability, 0.71)
  assert.equal(summary.attendance, 18064)
  assert.equal(summary.odds, 'Line GS -4.5 · O/U 226.5')
  const grouped = parseSummary({
    header: { competitions: [{ status: { type: { state: 'post' } }, competitors: [competitor('1', 'home', '5', [1, 0, 4]), competitor('2', 'away', '3', [0, 3, 0])] }] },
    boxscore: { teams: [{ homeAway: 'home', team: { id: '1' }, statistics: [{ name: 'batting', displayName: 'Batting', stats: [{ name: 'hits', displayName: 'Hits', displayValue: '9' }] }] }, { homeAway: 'away', team: { id: '2' }, statistics: [{ name: 'batting', displayName: 'Batting', stats: [{ name: 'hits', displayName: 'Hits', displayValue: '6' }] }] }] },
  }, '402')
  assert.deepEqual(grouped?.teamStats, [{ label: 'Hits (batting)', home: '9', away: '6' }])
  assert.equal(parseSummary({ header: {} }, '403'), null)
})
