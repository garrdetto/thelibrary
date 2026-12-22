import { test } from 'node:test'
import assert from 'node:assert/strict'
import { polymarketSlug, readPolymarket, scanCards } from '../src/lib/sports-desk/fair/benchmarks'
import { buildFairBoard, fairCents, pricing, priceCombo, remainingShare, smartCombos, weatherFactor, type FairBoard, type FairEvent, type FairRow } from '../src/lib/sports-desk/fair/board'
import { buildEventCards, tickerDate } from '../src/lib/sports-desk/fair/events'
import { applyLiveData, liveIndex, readMilestone } from '../src/lib/sports-desk/fair/live'
import { impliedLine, liveWatches } from '../src/lib/sports-desk/fair/live-watch'
import { americanOdds, breakoutScore, liveOdds } from '../src/lib/sports-desk/fair/live-odds'
import { feePerContract } from '../src/lib/sports-desk/orderbook'
import { resultMonths, tennisHistoryDays } from '../src/lib/sports-desk/fair/client'
import { LEAGUE_BY_KEY, leagueSeries, PRO_LEAGUES } from '../src/lib/sports-desk/fair/leagues'
import { classifySeries, competitionOf, eventFor, resultsToMatches, settledMatches, kalshiTennisMatches, resolvePlayer, spreadLine, tennisMatchFor, totalLine, winnerSide, type KalshiQuote } from '../src/lib/sports-desk/fair/markets'
import { expectedScores, fitScoring, negBinDraw, probabilityAwayBy, probabilityHomeBy, probabilityOver, simulateScores, type ScoreGame } from '../src/lib/sports-desk/fair/scoring'
import { blendedElo, gameWin, holdBreakFromShare, lastTen, liveMatchWin, matchWin, scoreState, setWinFrom, tiebreakFrom, mergeMatches, nameKey, parseCsv, parseSackmannCsv, parseTennisScoreboard, predictTennis, rateTennis, setWin, simulateMatch, surfaceOf, tiebreakWin, type ServeLine, type TennisMatch } from '../src/lib/sports-desk/fair/tennis'
import { fatigueShift, MIN_RATED, rankResearch, researchTennis } from '../src/lib/sports-desk/fair/research'
import { mulberry32, normal } from '../src/lib/sports-desk/math'
import type { EspnEvent } from '../src/lib/sports-desk/espn'

const blendedEloOf = (ratings: ReturnType<typeof rateTennis>, id: string) => blendedElo(ratings, id, 'hard')
const close = (actual: number, expected: number, tolerance: number, message?: string) => assert.ok(Math.abs(actual - expected) <= tolerance, `${message ?? ''} expected ${expected}, got ${actual}`)

function league(teams: number, perTeam: number, base: number, phi: number, seed: number, spread = 0.25) {
  const rng = mulberry32(seed)
  const strength = Array.from({ length: teams }, () => ({ att: spread * normal(rng), def: spread * normal(rng) }))
  const games: ScoreGame[] = []
  const start = Date.UTC(2026, 9, 1)
  for (let round = 0; round < perTeam; round++) {
    for (let index = 0; index < teams; index += 2) {
      const order = (index + round) % teams
      const home = order
      const away = (order + 1 + round) % teams
      if (home === away) continue
      const homeRate = Math.exp(Math.log(base) + 0.1 + strength[home].att - strength[away].def)
      const awayRate = Math.exp(Math.log(base) + strength[away].att - strength[home].def)
      games.push({ home: `t${home}`, away: `t${away}`, homeScore: negBinDraw(rng, homeRate, phi), awayScore: negBinDraw(rng, awayRate, phi), at: start + round * 86_400_000 })
    }
  }
  return { strength, games }
}

test('the scoring fit recovers attack, defense, home edge and the Negative Binomial size', () => {
  const { strength, games } = league(20, 60, 1.4, 6, 3)
  const model = fitScoring(games, { halfLifeDays: 10_000, prior: 1 })
  close(model.home, 0.1, 0.06, 'home edge')
  const attack = strength.map((_, index) => model.attack[`t${index}`])
  const truth = strength.map(item => item.att)
  const mean = (values: number[]) => values.reduce((sum, value) => sum + value, 0) / values.length
  const ma = mean(attack)
  const mt = mean(truth)
  const correlation = attack.reduce((sum, value, index) => sum + (value - ma) * (truth[index] - mt), 0) / Math.sqrt(attack.reduce((sum, value) => sum + (value - ma) ** 2, 0) * truth.reduce((sum, value) => sum + (value - mt) ** 2, 0))
  assert.ok(correlation > 0.8, `attack correlation ${correlation}`)
  assert.ok(model.phi > 2 && model.phi < 20, `phi ${model.phi}`)
  const poisson = fitScoring(league(16, 50, 2.6, Infinity, 5).games)
  assert.ok(poisson.phi > 20, 'Poisson scores fit as nearly Poisson')
})

test('the score simulation matches its rates and answers totals, spreads and draws', () => {
  const sim = simulateScores(1.6, 1.1, Infinity, { trials: 40000, seed: 9, draws: true })
  close(sim.homeMean, 1.6, 0.03)
  close(sim.totalMean, 2.7, 0.04)
  close(sim.pHome + sim.pAway + sim.pDraw, 1, 1e-9)
  assert.ok(sim.pDraw > 0.2 && sim.pDraw < 0.3)
  close(probabilityOver(sim, 2.5), 1 - [0, 1, 2].reduce((sum, k) => sum + Math.exp(-2.7) * 2.7 ** k / [1, 1, 2][k], 0), 0.01, 'Poisson over 2.5')
  const basketball = simulateScores(116, 110, 400, { trials: 20000, seed: 2 })
  assert.equal(basketball.pDraw, 0, 'ties go to overtime')
  close(probabilityHomeBy(basketball, 0), basketball.pHome, 0.02)
  close(probabilityAwayBy(basketball, 0) + probabilityHomeBy(basketball, 0), 1, 0.001)
  const live = simulateScores(10, 10, Infinity, { trials: 5000, seed: 4, offset: { home: 90, away: 70 } })
  assert.ok(live.pHome > 0.99, 'a 20-point lead with little left')
})

test('fair price, edge and net EV after the Kalshi fee', () => {
  assert.equal(fairCents(0.641), 64)
  assert.equal(fairCents(0.001), 1)
  assert.equal(fairCents(0.999), 99)
  const value = pricing(0.64, 0.51)
  close(value.edge, 0.13, 1e-9)
  close(value.unit, 0.51 + 0.07 * 0.51 * 0.49, 1e-9)
  close(value.ev, 0.64 / value.unit - 1, 1e-9)
})

test('the exact tennis chain: games, tiebreaks, sets and matches, checked against the Monte Carlo', () => {
  close(gameWin(0.5), 0.5, 1e-12)
  close(gameWin(0.64), 0.8126, 0.001)
  close(tiebreakWin(0.6, 0.6), 0.5, 1e-9)
  close(setWin(0.62, 0.62), 0.5, 1e-9)
  const exact = matchWin(0.66, 0.62, 3)
  const sim = simulateMatch(0.66, 0.62, 3, 40000, 7)
  close(sim.pA, exact, 0.012)
  assert.ok(matchWin(0.66, 0.62, 5) > exact, 'best of five favours the stronger player more')
  close(sim.setScores.reduce((sum, item) => sum + item.share, 0), 1, 1e-9)
  const split = holdBreakFromShare(0.55, 0.64)
  assert.ok(split.hold > gameWin(0.64) && split.break > 1 - gameWin(0.64))
  assert.equal(surfaceOf('Roland Garros'), 'clay')
  assert.equal(surfaceOf('Wimbledon'), 'grass')
  assert.equal(surfaceOf('Nitto ATP Finals'), 'indoor')
  assert.equal(surfaceOf('Brisbane International'), 'hard')
})

function tennisSeason(seed: number) {
  const rng = mulberry32(seed)
  const skill = Array.from({ length: 24 }, (_, index) => 0.6 + index * 0.004)
  const matches: TennisMatch[] = []
  const start = Date.UTC(2026, 8, 1)
  for (let index = 0; index < 900; index++) {
    const a = Math.floor(rng() * 24)
    let b = Math.floor(rng() * 24)
    if (b === a) b = (b + 1) % 24
    const pa = skill[a] + 0.02
    const pb = skill[b] + 0.02
    const sim = simulateMatch(pa, pb, 3, 1, Math.floor(rng() * 1e9))
    const won = sim.pA === 1
    const loserGames = Math.floor(rng() * 5)
    const sets: [number, number][] = won ? [[6, loserGames], [6, Math.floor(rng() * 5)]] : [[loserGames, 6], [Math.floor(rng() * 5), 6]]
    matches.push({ id: `m${index}`, tour: 'ATP', tournament: 'Test Open', surface: 'hard', round: 'R32', date: new Date(start + index * 3_600_000 * 2).toISOString(), at: start + index * 3_600_000 * 2, state: 'post', bestOf: 3, p1: { id: `p${a}`, name: `Player ${a} Alpha${a}`, short: `P. Alpha${a}` }, p2: { id: `p${b}`, name: `Player ${b} Beta${b}`, short: `P. Beta${b}` }, sets, winner: won ? 1 : 2, detail: 'Final' })
  }
  return matches
}

test('tennis ratings, the last-10 opponent analysis and the match prediction', () => {
  const matches = tennisSeason(11)
  const ratings = rateTennis(matches)
  assert.ok(ratings.k > 0 && ratings.k < 0.002, `k ${ratings.k}`)
  assert.ok(ratings.evaluated >= 100)
  const now = matches[matches.length - 1].at + 3_600_000
  const best = lastTen(ratings, matches, 'p23', 'hard', 'ATP', now)
  const worst = lastTen(ratings, matches, 'p0', 'hard', 'ATP', now)
  assert.equal(best.rows.length, 10)
  assert.ok(best.rows.every((row, index) => index === 0 || Date.parse(row.date) <= Date.parse(best.rows[index - 1].date)), 'newest first')
  assert.ok(best.rows[0].weight > best.rows[9].weight)
  assert.ok(best.wins >= worst.wins)
  const upcoming: TennisMatch = { ...matches[0], id: 'next', state: 'pre', at: now + 3_600_000, date: new Date(now + 3_600_000).toISOString(), winner: null, sets: [], p1: { id: 'p23', name: 'Player 23 Alpha23', short: 'P. Alpha23' }, p2: { id: 'p0', name: 'Player 0 Beta0', short: 'P. Beta0' } }
  const prediction = predictTennis(ratings, [...matches, upcoming], upcoming, now)
  assert.ok(prediction.pA > 0.6, `the stronger player is favoured: ${prediction.pA}`)
  close(prediction.simulation.pA, prediction.pA, 0.05)
})

test('ESPN tennis scoreboards read singles matches, sets and winners', () => {
  const athlete = (id: string, name: string) => ({ id, displayName: name, shortName: name.replace(/^(\w)\w+/, '$1.') })
  const matches = parseTennisScoreboard({ events: [{ name: 'Australian Open', groupings: [
    { grouping: { slug: 'mens-singles' }, competitions: [{ id: '77', date: '2027-01-20T09:00Z', status: { type: { state: 'post', shortDetail: 'Final' } }, round: { displayName: 'Round 2' },
      competitors: [{ id: '1', order: 1, winner: true, athlete: athlete('1', 'Jannik Sinner'), linescores: [{ value: 6 }, { value: 7 }, { value: 6 }] }, { id: '2', order: 2, winner: false, athlete: athlete('2', 'Ben Shelton'), linescores: [{ value: 3 }, { value: 6 }, { value: 4 }] }] }] },
    { grouping: { slug: 'mens-doubles' }, competitions: [{ id: '78', competitors: [{ id: '3', roster: [] }, { id: '4', roster: [] }] }] },
  ] }] }, 'ATP')
  assert.equal(matches.length, 1)
  assert.equal(matches[0].bestOf, 5, "men's slams are best of five")
  assert.deepEqual(matches[0].sets, [[6, 3], [7, 6], [6, 4]])
  assert.equal(matches[0].winner, 1)
  assert.equal(matches[0].surface, 'hard')
  // ESPN's real ATP feed says five periods on a best-of-three 250 (Stockholm, November 2026).
  const [stockholm] = parseTennisScoreboard({ events: [{ name: 'Bybit Stockholm Open', groupings: [
    { grouping: { slug: 'mens-singles', displayName: "Men's Singles" }, competitions: [{ id: '187447', date: '2026-11-07T11:30Z', format: { regulation: { periods: 5 } }, status: { type: { state: 'post', shortDetail: 'Final' } }, round: { displayName: 'Qualifying 1st Round' },
      competitors: [{ id: '3052', order: 2, winner: true, athlete: athlete('3052', 'Lorenzo Sonego'), linescores: [{ value: 6 }, { value: 7, tiebreak: 8 }] }, { id: '16687', order: 1, winner: false, athlete: athlete('16687', 'Olle Wallin'), linescores: [{ value: 4 }, { value: 6, tiebreak: 6 }] }] }] },
  ] }] }, 'ATP')
  assert.equal(stockholm.bestOf, 3, 'an ATP 250 is best of three whatever ESPN says about periods')
  assert.equal(stockholm.p1.name, 'Olle Wallin')
  assert.deepEqual(stockholm.sets, [[4, 6], [6, 7]])
  assert.equal(stockholm.winner, 2)
  assert.equal(stockholm.surface, 'indoor')
})

const team = (id: string, location: string, name: string, abbr: string) => ({ id, abbr, name, location, displayName: `${location} ${name}`, shortName: name, score: 0 })
const quote = (overrides: Partial<KalshiQuote>): KalshiQuote => ({ ticker: 'KXNBAGAME-26DEC20BOSGS-GS', event: 'KXNBAGAME-26DEC20BOSGS', series: 'KXNBAGAME', title: 'Boston at Golden State Winner?', side: 'Golden State', closes: '2026-12-21T06:00:00Z', yesBid: 0.55, yesAsk: 0.57, noBid: 0.42, noAsk: 0.45, last: 0.56, previous: 0.5, volume: 10000, volume24h: 4000, openInterest: 900, strikeType: null, floor: null, cap: null, hourAgo: 0.53, ...overrides })

test('Kalshi series and markets classify and match to ESPN matchups', () => {
  assert.equal(classifySeries({ ticker: 'KXNBAGAME', title: 'Pro Basketball Game', tags: [] }, PRO_LEAGUES)?.kind, 'winner')
  assert.equal(classifySeries({ ticker: 'KXNBATOTAL', title: 'Pro Basketball Total Points', tags: [] }, PRO_LEAGUES)?.kind, 'total')
  assert.equal(classifySeries({ ticker: 'KXNFLSPREAD', title: 'Pro Football Spread', tags: [] }, PRO_LEAGUES)?.kind, 'spread')
  assert.equal(classifySeries({ ticker: 'KXATPMATCH', title: 'ATP Tennis Match', tags: [] }, PRO_LEAGUES)?.league.key, 'ATP')
  assert.equal(classifySeries({ ticker: 'KXNBAMVP', title: 'NBA MVP', tags: [] }, PRO_LEAGUES), null)
  const event: EspnEvent = { id: '401', date: '2026-12-21T03:30:00Z', state: 'pre', completed: false, period: 0, clock: 0, detail: '', neutral: false, home: team('9', 'Golden State', 'Warriors', 'GS'), away: team('2', 'Boston', 'Celtics', 'BOS'), possession: null, week: null, seasonType: 2 }
  assert.equal(eventFor(quote({}), [event])?.id, '401')
  assert.equal(winnerSide(quote({}), event), 'home')
  assert.equal(winnerSide(quote({ side: 'Boston', ticker: 'KXNBAGAME-26DEC20BOSGS-BOS' }), event), 'away')
  assert.equal(winnerSide(quote({ side: 'Tie' }), event), 'draw')
  assert.deepEqual(totalLine(quote({ side: 'Over 224.5 points', floor: 224.5, strikeType: 'greater' })), { line: 224.5, yesIsOver: true })
  assert.deepEqual(totalLine(quote({ side: 'Under 220.5 points' })), { line: 220.5, yesIsOver: false })
  assert.deepEqual(spreadLine(quote({ side: 'Golden State wins by over 5.5 points', floor: 5.5 }), event), { side: 'home', line: 5.5 })
  const tennis: TennisMatch = { id: '9', tour: 'ATP', tournament: 'Brisbane International', surface: 'hard', round: 'R1', date: '2026-12-30T01:00:00Z', at: Date.parse('2026-12-30T01:00:00Z'), state: 'pre', bestOf: 3, p1: { id: '1', name: 'Jannik Sinner', short: 'J. Sinner' }, p2: { id: '2', name: 'Ben Shelton', short: 'B. Shelton' }, sets: [], winner: null, detail: '' }
  const found = tennisMatchFor(quote({ title: 'Will Ben Shelton beat Jannik Sinner?', side: 'Ben Shelton', event: 'KXATPMATCH-26DEC30SINSHE', closes: '2026-12-30T06:00:00Z' }), [tennis])
  assert.equal(found?.yesIs, 2)
})

test('the board prices every matched quote on both sides, with projections and in-play scores', () => {
  const { games } = league(12, 40, 112, 300, 21, 0.04)
  const toEvent = (game: ScoreGame, index: number): EspnEvent => ({ id: `h${index}`, date: new Date(game.at).toISOString(), state: 'post', completed: true, period: 4, clock: 0, detail: 'Final', neutral: false, home: { ...team(game.home, `City${game.home}`, `Club${game.home}`, game.home.toUpperCase()), score: game.homeScore }, away: { ...team(game.away, `City${game.away}`, `Club${game.away}`, game.away.toUpperCase()), score: game.awayScore }, possession: null, week: null, seasonType: 2 })
  const history = games.map(toEvent)
  const now = games[games.length - 1].at + 86_400_000
  const tonight: EspnEvent = { ...history[0], id: 'tonight', state: 'pre', completed: false, date: new Date(now + 3_600_000).toISOString(), home: { ...history[0].home, score: 0 }, away: { ...history[0].away, score: 0 } }
  const homeName = tonight.home.location
  const awayName = tonight.away.location
  const base = { event: 'KXNBAGAME-X', closes: new Date(now + 6 * 3_600_000).toISOString(), title: `${awayName} at ${homeName}` }
  const quotes = [
    { quote: quote({ ...base, ticker: 'KXNBAGAME-X-H', side: homeName }), kind: 'winner' as const },
    { quote: quote({ ...base, ticker: 'KXNBATOTAL-X-224', series: 'KXNBATOTAL', side: 'Over 224.5 points', floor: 224.5, strikeType: 'greater', yesAsk: 0.5, noAsk: 0.52 }), kind: 'total' as const },
    { quote: quote({ ...base, ticker: 'KXNBASPREAD-X-5', series: 'KXNBASPREAD', side: `${homeName} wins by over 5.5 points`, floor: 5.5, yesAsk: 0.4, noAsk: 0.62 }), kind: 'spread' as const },
    { quote: quote({ ticker: 'KXNBAGAME-OTHER', title: 'Nobody at Nowhere', side: 'Nowhere' }), kind: 'winner' as const },
  ]
  const board = buildFairBoard({ now, trials: 8000, team: [{ league: LEAGUE_BY_KEY.NBA, events: [tonight], history, injuries: [], quotes, stack: { tonight: 0.6 }, weather: {} }], tennis: [] })
  assert.equal(board.events.length, 1)
  assert.equal(board.rows.length, 6)
  assert.equal(board.unmatched, 1)
  const [fair] = board.events
  close(fair.pHome, 0.6 * 0.6 + 0.4 * fair.simHome, 1e-9, 'stacked model and simulation blend 60/40')
  for (const item of board.rows) {
    assert.ok(item.modelP > 0 && item.modelP < 1)
    assert.equal(item.fair, fairCents(item.modelP))
    close(item.edge, item.modelP - item.ask, 1e-9)
  }
  const over = board.rows.find(item => item.market === 'Over 224.5')!
  const under = board.rows.find(item => item.market === 'Under 224.5')!
  close(over.modelP + under.modelP, 1, 1e-9)
  assert.ok(board.rows.every((item, index) => index === 0 || board.rows[index - 1].ev >= item.ev), 'sorted by EV')
  const nba = LEAGUE_BY_KEY.NBA
  close(remainingShare(nba, { ...tonight, state: 'in', period: 3, clock: 360 }), 1 - (2 * 720 + 360) / 2880, 1e-9)
  close(remainingShare(LEAGUE_BY_KEY.EPL, { ...tonight, state: 'in', period: 2, clock: 4050 }), 0.25, 1e-9)
  assert.equal(weatherFactor(LEAGUE_BY_KEY.NFL, { tempF: 50, windMph: 25, precipMm: 0 }).factor, 0.9)
  assert.equal(weatherFactor(nba, { tempF: 10, windMph: 40, precipMm: 9 }).factor, 1, 'indoor sports ignore weather')
  const rates = expectedScores(fitScoring(games), tonight.home.id, tonight.away.id)
  assert.ok(rates.home > 80 && rates.home < 150 && rates.away > 80 && rates.away < 150, `rates ${rates.home} ${rates.away}`)
  close(fair.projTotal, rates.home + rates.away, 12)
})

test('live odds keep the pre-match projection beside the live model and Kalshi before and now', () => {
  close(impliedLine([{ line: 220.5, above: 0.5 }], 15)!, 220.5, 1e-9, 'a 50¢ over at 220.5 implies 220.5')
  assert.ok(impliedLine([{ line: 220.5, above: 0.7 }, { line: 230.5, above: 0.4 }], 15)! > 220.5)
  assert.equal(impliedLine([], 10), null)
  const { games } = league(12, 40, 112, 300, 21, 0.04)
  const toEvent = (game: ScoreGame, index: number): EspnEvent => ({ id: `h${index}`, date: new Date(game.at).toISOString(), state: 'post', completed: true, period: 4, clock: 0, detail: 'Final', neutral: false, home: { ...team(game.home, `City${game.home}`, `Club${game.home}`, game.home.toUpperCase()), score: game.homeScore }, away: { ...team(game.away, `City${game.away}`, `Club${game.away}`, game.away.toUpperCase()), score: game.awayScore }, possession: null, week: null, seasonType: 2 })
  const history = games.map(toEvent)
  const now = games[games.length - 1].at + 86_400_000
  const live: EspnEvent = { ...history[0], id: 'live', state: 'in', completed: false, period: 3, clock: 360, detail: 'Q3 6:00', date: new Date(now - 3_600_000).toISOString(), home: { ...history[0].home, score: 90 }, away: { ...history[0].away, score: 60 } }
  const homeName = live.home.location
  const awayName = live.away.location
  const base = { event: 'KXNBAGAME-L', closes: new Date(now + 6 * 3_600_000).toISOString(), title: `${awayName} at ${homeName}` }
  const quotes = [
    { quote: quote({ ...base, ticker: 'KXNBAGAME-L-H', side: homeName, yesAsk: 0.7, yesBid: 0.68, noAsk: 0.32, previous: 0.5 }), kind: 'winner' as const },
    { quote: quote({ ...base, ticker: 'KXNBATOTAL-L-224', series: 'KXNBATOTAL', side: 'Over 224.5 points', floor: 224.5, strikeType: 'greater', yesAsk: 0.5, yesBid: 0.48, noAsk: 0.52, previous: 0.5 }), kind: 'total' as const },
  ]
  const board = buildFairBoard({ now, trials: 8000, team: [{ league: LEAGUE_BY_KEY.NBA, events: [live], history, injuries: [], quotes, stack: { live: 0.5 }, weather: {} }], tennis: [] })
  const [fair] = board.events
  assert.ok(fair.pre, 'a live matchup keeps its pre-match projection')
  assert.ok(fair.projTotal >= 150, 'the live projection includes the points already scored')
  assert.ok(fair.pHome > fair.pre!.pHome, 'a 30-point lead raises the live home chance above the pre-match one')
  close(fair.remaining!, 1 - (2 * 720 + 360) / 2880, 1e-9)
  const home = board.rows.find(row => row.kind === 'winner' && row.side === 'yes')!
  close(home.preModelP!, fair.pre!.pHome, 1e-9)
  const over = board.rows.find(row => row.market === 'Over 224.5')!
  assert.deepEqual(over.line, { value: 224.5, yes: 'over' })
  const cards = buildEventCards(board, [], { minEdge: 0.03, now })
  const [watch] = liveWatches(cards, { minEdge: 0.03 })
  assert.equal(watch.card.state, 'in')
  const homeSide = watch.sides.find(side => side.key === 'home')!
  close(homeSide.kalshiPre!, 0.5, 1e-9)
  close(homeSide.kalshiNow!, 0.69, 1e-9)
  close(watch.total!.kalshiNow!, 224.5, 0.5)
  close(watch.total!.pace!, 150 / (1 - fair.remaining!), 1e-9)
  for (const signal of watch.signals) {
    assert.ok(signal.row.edge >= 0.04 && signal.row.ev > 0)
    assert.equal(signal.backed, signal.row.preModelP! > signal.row.ask)
  }
  const lines = liveOdds([watch])
  const homeWin = lines.find(line => line.id.endsWith(':win-home'))!
  close(homeWin.start!, 0.5, 1e-9)
  close(homeWin.now!, 0.69, 1e-9)
  close(homeWin.move!, 0.19, 1e-9)
  assert.ok(homeWin.reasons.some(reason => reason.startsWith('Odds started at 50%')))
  assert.ok(lines.some(line => line.kind === 'total' && line.label.startsWith('Over')) && lines.some(line => line.kind === 'total' && line.label.startsWith('Under')))
  for (let index = 1; index < lines.length; index++) assert.ok(lines[index - 1].score >= lines[index].score, 'live odds are ranked by breakout score')
})

test('breakout ratings need research above the odds, and the research before the start for Breakout', () => {
  assert.equal(americanOdds(0.4), '+150')
  assert.equal(americanOdds(0.6), '−150')
  assert.equal(breakoutScore({ now: 0.3, preModel: 0.45, liveModel: 0.4, start: 0.45, remaining: 0.6 }).grade, 'breakout')
  assert.equal(breakoutScore({ now: 0.3, preModel: 0.25, liveModel: 0.35, start: 0.3, remaining: 0.6 }).grade, 'watch')
  assert.equal(breakoutScore({ now: 0.5, preModel: 0.45, liveModel: 0.48, start: 0.5, remaining: 0.6 }).grade, 'steady')
  const early = breakoutScore({ now: 0.3, preModel: 0.45, liveModel: 0.4, start: 0.45, remaining: 0.8 }).score
  const late = breakoutScore({ now: 0.3, preModel: 0.45, liveModel: 0.4, start: 0.45, remaining: 0.1 }).score
  assert.ok(early > late, 'more time left ranks higher')
})

const fairRow = (id: string, eventId: string, modelP: number, ask: number, extra: Partial<FairRow> = {}): FairRow => ({ id, league: 'NBA', leagueLabel: 'NBA', eventId, event: eventId, startsAt: 0, state: 'pre', kind: 'winner', market: id, ticker: `T-${id}`, side: 'yes', ask, bid: ask - 0.02, modelP, fair: fairCents(modelP), ...pricing(modelP, ask), projection: '', volume24h: 100, volume: 1000, last: ask, previous: ask, hourAgo: ask, underdog: false, eventTicker: `KXNBAGAME-${eventId}`, series: 'KXNBAGAME', outcome: 'home', openInterest: 0, expires: null, ...extra })

test('smart combos keep distinct matchups, positive EV and the payout range', () => {
  const rows = [fairRow('a', 'e1', 0.9, 0.82), fairRow('a2', 'e1', 0.95, 0.85), fairRow('b', 'e2', 0.88, 0.8), fairRow('c', 'e3', 0.85, 0.78), fairRow('d', 'e4', 0.6, 0.62)]
  const combos = smartCombos(rows, { count: 5, maxLegs: 3, minLegEdge: 0, payoutMin: 1.2, payoutMax: 2.2 })
  assert.ok(combos.length > 0)
  for (const combo of combos) {
    assert.equal(new Set(combo.legs.map(leg => leg.eventId)).size, combo.legs.length)
    assert.ok(combo.ev > 0)
    assert.ok(combo.payout >= 1.2 && combo.payout <= 2.2)
    assert.ok(combo.legs.every(leg => leg.id !== 'd'), 'a −EV leg is never used')
  }
  const priced = priceCombo([rows[0], rows[2]])
  close(priced.modelP, 0.9 * 0.88, 1e-9)
  close(priced.price, 0.82 * 0.8, 1e-9)
})

const SACKMANN_HEADER = 'tourney_id,tourney_name,surface,draw_size,tourney_level,tourney_date,match_num,winner_id,winner_seed,winner_entry,winner_name,winner_hand,winner_ht,winner_ioc,winner_age,loser_id,loser_seed,loser_entry,loser_name,loser_hand,loser_ht,loser_ioc,loser_age,score,best_of,round,minutes,w_ace,w_df,w_svpt,w_1stIn,w_1stWon,w_2ndWon,w_SvGms,w_bpSaved,w_bpFaced,l_ace,l_df,l_svpt,l_1stIn,l_1stWon,l_2ndWon,l_SvGms,l_bpSaved,l_bpFaced,winner_rank,winner_rank_points,loser_rank,loser_rank_points'

test("Jeff Sackmann's match files read with serve stats, dates by round and accents ignored in names", () => {
  const csv = [SACKMANN_HEADER,
    '2026-0339,"Brisbane, Queensland",Hard,32,A,20261229,300,1,,,Novak Djokovic,R,188,SRB,39,2,,,Gaël Monfils,R,193,FRA,40,6-3 7-6(4),3,F,95,8,1,70,45,35,14,10,2,3,5,4,72,40,28,15,10,4,7,4,1200,30,800',
    '2026-0339,"Brisbane, Queensland",Hard,32,A,20261229,290,3,,,Player Three,R,,USA,25,4,,,Player Four,R,,USA,25,W/O,3,SF,,,,,,,,,,,,,,,,,,,,,,,',
    '2026-0580,Australian Open,Hard,128,G,20270112,100,5,,,Player Five,R,,USA,25,6,,,Player Six,R,,USA,25,6-4 2-1 RET,5,R64,60,,,,,,,,,,,,,,,,,,,,,,'].join('\n')
  assert.equal(parseCsv('a,"b, c",d\n1,2,3').length, 2)
  const matches = parseSackmannCsv(csv, 'ATP')
  assert.equal(matches.length, 2, 'the walkover is left out')
  const [final, retired] = matches
  assert.equal(final.tournament, 'Brisbane, Queensland')
  assert.equal(final.p1.id, nameKey('Novak Djokovic'))
  assert.equal(final.p2.id, 'gaelmonfils')
  assert.deepEqual(final.sets, [[6, 3], [7, 6]])
  assert.equal(final.winner, 1)
  assert.equal(final.stats?.p1.svpt, 70)
  assert.equal(final.stats?.p2.bpFaced, 7)
  assert.ok(final.at > Date.UTC(2026, 11, 29), 'a final is dated after the start of the event')
  assert.equal(retired.detail, 'Retired')
  assert.equal(retired.stats, undefined)
  assert.equal(retired.bestOf, 5)
  const espnCopy: TennisMatch = { ...final, id: 'espn-1', source: 'espn', stats: undefined, at: final.at + 86_400_000 }
  const merged = mergeMatches(matches, [espnCopy, { ...espnCopy, id: 'espn-2', p2: { id: 'someoneelse', name: 'Someone Else', short: 'S. Else' } }])
  assert.deepEqual(merged.map(match => match.id).sort(), [final.id, retired.id, 'espn-2'].sort(), 'the ESPN copy of a Sackmann match is dropped')
  assert.equal(resolvePlayer(nameKey('N. Djokovic'), 'N. Djokovic', { [nameKey('Novak Djokovic')]: 'Novak Djokovic' }), nameKey('Novak Djokovic'))
})

const line = (svpt: number, won: number, svGms: number, broken: number): ServeLine => ({ svpt, firstIn: Math.round(svpt * 0.62), firstWon: Math.round(won * 0.7), secondWon: won - Math.round(won * 0.7), svGms, bpSaved: 2, bpFaced: 2 + broken, ace: 5, df: 2 })

test('the last-10 analysis measures hold, break and opponent-adjusted serve and return points when the files have them', () => {
  const season = tennisSeason(13).map(match => {
    const strongFirst = Number(match.p1.id.slice(1)) > Number(match.p2.id.slice(1))
    return { ...match, stats: { p1: line(80, strongFirst ? 56 : 50, 12, match.winner === 1 ? 1 : 3), p2: line(80, strongFirst ? 48 : 52, 12, match.winner === 1 ? 3 : 1) } }
  })
  const ratings = rateTennis(season)
  assert.ok(Object.keys(ratings.profiles).length >= 20)
  const now = season[season.length - 1].at + 3_600_000
  const best = lastTen(ratings, season, 'p23', 'hard', 'ATP', now)
  assert.ok(best.measured && best.statMatches === 10)
  assert.ok(best.rows.every(row => row.serveWon !== undefined && row.held !== undefined))
  assert.ok(best.serveAdj > 0.5 && best.serveAdj < 0.8 && best.returnAdj > 0.2 && best.returnAdj < 0.5, `${best.serveAdj} ${best.returnAdj}`)
  const upcoming: TennisMatch = { ...season[0], id: 'next', state: 'pre', at: now + 3_600_000, date: new Date(now + 3_600_000).toISOString(), winner: null, sets: [], stats: undefined, p1: { id: 'p23', name: 'Player 23 Alpha23', short: 'P. Alpha23' }, p2: { id: 'p0', name: 'Player 0 Beta0', short: 'P. Beta0' } }
  const prediction = predictTennis(ratings, season, upcoming, now)
  assert.equal(prediction.method, 'serve-return')
  assert.ok(prediction.serveA > prediction.serveB)
  assert.ok(prediction.pA > 0.6)
})

test('tennis matchups come from Kalshi match events, with ESPN supplying the start and live score when it lists the match', () => {
  const expires = '2026-12-30T05:00:00Z'
  const quotes = [
    { quote: quote({ ticker: 'KXATPMATCH-26DEC30SINSHE-SIN', event: 'KXATPMATCH-26DEC30SINSHE', series: 'KXATPMATCH', title: 'Sinner vs Shelton: Brisbane International', side: 'Jannik Sinner', expires, closes: expires, yesAsk: 0.7, noAsk: 0.32 }), kind: 'winner' as const },
    { quote: quote({ ticker: 'KXATPMATCH-26DEC30SINSHE-SHE', event: 'KXATPMATCH-26DEC30SINSHE', series: 'KXATPMATCH', title: 'Sinner vs Shelton: Brisbane International', side: 'Ben Shelton', expires, closes: expires, yesAsk: 0.32, noAsk: 0.7 }), kind: 'winner' as const },
    { quote: quote({ ticker: 'KXATPMATCH-26DEC30ONLY-X', event: 'KXATPMATCH-26DEC30ONLY', series: 'KXATPMATCH', title: 'Lonely market', side: 'Somebody', expires, closes: expires }), kind: 'winner' as const },
  ]
  const listed = kalshiTennisMatches(quotes, 'ATP', [])
  assert.equal(listed.length, 1, 'an event needs two players')
  assert.equal(listed[0].tournament, 'Brisbane International')
  assert.equal(listed[0].surface, 'hard')
  assert.equal(listed[0].source, 'kalshi')
  close(listed[0].at, Date.parse(expires) - 2.5 * 3_600_000, 1)
  const espn: TennisMatch = { id: '77', tour: 'ATP', tournament: 'Brisbane International', surface: 'hard', round: 'QF', date: '2026-12-30T01:00:00Z', at: Date.parse('2026-12-30T01:00:00Z'), state: 'in', bestOf: 3, p1: { id: nameKey('Ben Shelton'), name: 'Ben Shelton', short: 'B. Shelton' }, p2: { id: nameKey('Jannik Sinner'), name: 'Jannik Sinner', short: 'J. Sinner' }, sets: [[3, 6], [2, 1]], winner: null, detail: '2nd set' }
  const [live] = kalshiTennisMatches(quotes, 'ATP', [espn])
  assert.equal(live.state, 'in')
  assert.equal(live.round, 'QF')
  assert.equal(live.p1.name, 'Ben Shelton')
  assert.deepEqual(live.sets, [[3, 6], [2, 1]])
  const history = tennisSeason(17).map(match => ({ ...match, p1: match.p1.id === 'p23' ? { id: nameKey('Jannik Sinner'), name: 'Jannik Sinner', short: 'J. Sinner' } : match.p1, p2: match.p2.id === 'p23' ? { id: nameKey('Jannik Sinner'), name: 'Jannik Sinner', short: 'J. Sinner' } : match.p2 }))
  const board = buildFairBoard({ now: Date.parse('2026-12-29T12:00:00Z'), team: [], tennis: [{ league: LEAGUE_BY_KEY.ATP, matches: history, espn: [], quotes, statsSource: 'test' }] })
  assert.equal(board.tennis.length, 1)
  assert.equal(board.tennis[0].ask1 !== null || board.tennis[0].ask2 !== null, true)
  assert.equal(board.rows.filter(row => row.league === 'ATP').length, 4)
  assert.equal(board.unmatched, 1)
  // Kalshi's real total-games markets name neither player: "Over 28.5 games" in event KXATPGTOTAL-<same suffix as the match event>.
  const total = { quote: quote({ ticker: 'KXATPGTOTAL-26DEC30SINSHE-23', event: 'KXATPGTOTAL-26DEC30SINSHE', series: 'KXATPGTOTAL', title: 'Over 22.5 games', side: 'Over 22.5 games', expires, closes: expires, strikeType: 'greater', floor: 22.5, yesAsk: 0.55, yesBid: 0.53, noAsk: 0.47, noBid: 0.45 }), kind: 'games' as const }
  const withTotal = buildFairBoard({ now: Date.parse('2026-12-29T12:00:00Z'), team: [], tennis: [{ league: LEAGUE_BY_KEY.ATP, matches: history, espn: [], quotes: [...quotes, total], statsSource: 'test' }] })
  const games = withTotal.rows.filter(row => row.kind === 'games')
  assert.equal(games.length, 2, 'over and under priced')
  assert.ok(games.some(row => row.market === 'Over 22.5 games'))
  assert.equal(withTotal.unmatched, 1)
})

test('tennis research flags a player Kalshi underprices and calls a fair price fair', () => {
  const season = tennisSeason(11)
  const ratings = rateTennis(season)
  const now = season[season.length - 1].at + 3_600_000
  const upcoming: TennisMatch = { ...season[0], id: 'next', state: 'pre', at: now + 3_600_000, date: new Date(now + 3_600_000).toISOString(), winner: null, sets: [], p1: { id: 'p23', name: 'Player 23 Alpha23', short: 'P. Alpha23' }, p2: { id: 'p0', name: 'Player 0 Beta0', short: 'P. Beta0' } }
  const prediction = predictTennis(ratings, season, upcoming, now)
  const book = (yesAsk: number, yesBid: number) => [{ quote: quote({ ticker: 'KXATPMATCH-X-A', event: 'KXATPMATCH-X', series: 'KXATPMATCH', side: 'Player 23 Alpha23', yesAsk, yesBid, noAsk: 1 - yesBid, noBid: 1 - yesAsk, last: yesAsk, hourAgo: yesAsk, previous: yesAsk }), yesIs: 1 as const }]
  const cheap = researchTennis(ratings, season, upcoming, prediction, now, book(0.45, 0.43), 'ATP')
  assert.ok(cheap.signals.length >= 3, 'form, surface Elo and surface record at least')
  assert.ok(cheap.signals.every(signal => signal.pA > 0.5), 'every model favours the stronger player')
  assert.ok(cheap.fair > 0.6 && cheap.sigma > 0 && cheap.sigma < 0.2, `${cheap.fair} ± ${cheap.sigma}`)
  assert.equal(cheap.pick, 1)
  assert.equal(cheap.verdict, 'underestimated')
  assert.equal(cheap.agree, cheap.signals.length)
  assert.ok(cheap.grade === 'A' || cheap.grade === 'B', `grade ${cheap.grade}`)
  assert.ok(cheap.kelly > 0 && cheap.kelly <= 0.05)
  close(cheap.market.devig ?? 0, 0.44, 1e-9)
  assert.ok(cheap.flags.some(flag => flag.includes('models price')))
  const fairAsk = Math.round(cheap.fair * 100) / 100
  const fair = researchTennis(ratings, season, upcoming, prediction, now, book(fairAsk + 0.01, fairAsk - 0.01), 'ATP')
  assert.equal(fair.verdict, 'fair')
  assert.equal(fair.pick, null, 'no positive side once the fee is paid')
  assert.deepEqual(rankResearch([fair, cheap]).map(item => item.ev), [cheap.ev, fair.ev])
  const rested = { matches6d: 0, sets6d: 0, restDays: 5, rated: 40 }
  assert.equal(fatigueShift({ matches6d: 4, sets6d: 10, restDays: 0.5, rated: 40 }, rested), -40)
  assert.equal(fatigueShift(rested, { ...rested, restDays: 60 }), 25)
})

test('tennis history samples a day every six days back a full year, before the recent window', () => {
  const days = tennisHistoryDays('20261220')
  assert.equal(days[0], '20261126', 'starts just before the 21 days read one by one')
  assert.ok(days.at(-1)! <= '20251221', `reaches a year back: ${days.at(-1)}`)
  const at = (day: string) => Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)))
  assert.ok(days.every((day, index) => index === 0 || (at(days[index - 1]) - at(day)) / 86_400_000 === 6), 'no gap longer than six days, shorter than any tour event')
})

test("Kalshi's real tennis series: only singles match winners and total games are priced", () => {
  const kind = (ticker: string, title: string, tags: string[] = ['Tennis']) => classifySeries({ ticker, title, tags }, PRO_LEAGUES)
  assert.deepEqual([kind('KXATPMATCH', 'ATP Singles Match')?.kind, kind('KXATPMATCH', 'ATP Singles Match')?.league.key], ['winner', 'ATP'])
  assert.equal(kind('KXWTAMATCH', 'WTA Singles Match')?.league.key, 'WTA')
  assert.equal(kind('KXATPCHALLENGERMATCH', 'ATP Challenger Singles Match ')?.kind, 'winner')
  assert.equal(kind('KXATPGAMETOTAL', 'ATP Total Games')?.kind, 'games')
  assert.equal(kind('KXWTAGTOTAL', 'WTA Total Games')?.kind, 'games')
  assert.equal(kind('KXITFMATCH', "ITF Men's Singles Match")?.league.key, 'ATP')
  assert.equal(kind('KXITFWMATCH', "ITF Women's Singles Match")?.league.key, 'WTA')
  assert.equal(kind('KXCHALLENGERMATCH', 'Challenger ATP ')?.league.key, 'ATP')
  assert.equal(kind('KXWTACHALLENGERMATCH', 'WTA Challenger Singles Match')?.league.key, 'WTA')
  assert.equal(kind('KXITFSETWINNER', "ITF Men's Singles Set Winner"), null)
  assert.equal(kind('KXITFWDOUBLES', "ITF Women's Doubles Match"), null)
  // Each of these used to pass as a match winner or total games.
  for (const [ticker, title] of [['KXWTABLETENNISMATCH', "Women's Table Tennis Match"], ['KXATPSETWINNER', 'ATP Set Winner'], ['KXATPGWINNER', 'ATP Game Winner'], ['KXATPS2GWINNER', 'ATP set 2 game winner'], ['KXATPEXACTMATCH', 'ATP Exact Match Score'], ['KXATPDOUBLES', 'ATP Doubles Match'], ['KXATPTOTALSETS', 'ATP Total Sets'], ['KXATPTIEBREAK', 'Tiebreak to occur in Match'], ['KXATPFINALS', 'ATP Finals Winner'], ['KXATPANYSET', 'ATP Any Set Winner'], ['KXATPGAMESPREAD', 'ATP Game Spread']]) {
    assert.equal(kind(ticker, title), null, ticker)
  }
  assert.equal(competitionOf("If Martin Landaluce wins the Martin Landaluce vs Darwin Blanch professional men's tennis match in the 2026 Next Gen ATP Finals Men Singles Final, then the market resolves to Yes."), 'Next Gen ATP Finals Men Singles Final')
  assert.equal(competitionOf('If Diane Parry wins the Parry vs Gibson professional tennis match in the 2026 Billie Jean King Cup Qualifiers Round after a ball has been played, then the market resolves to Yes.'), 'Billie Jean King Cup Qualifiers Round')
  assert.equal(competitionOf(undefined), null)
})

test('tennis research makes no call when a player has too few rated matches', () => {
  const season = tennisSeason(11)
  const ratings = rateTennis(season)
  const now = season[season.length - 1].at + 3_600_000
  const rookie = { id: 'new', name: 'New Player', short: 'N. Player' }
  const upcoming: TennisMatch = { ...season[0], id: 'rookie', state: 'pre', at: now + 3_600_000, date: new Date(now + 3_600_000).toISOString(), winner: null, sets: [], p1: { id: 'p23', name: 'Player 23 Alpha23', short: 'P. Alpha23' }, p2: rookie }
  const prediction = predictTennis(ratings, season, upcoming, now)
  const books = [{ quote: quote({ ticker: 'KXATPMATCH-R-N', event: 'KXATPMATCH-R', series: 'KXATPMATCH', side: 'New Player', yesAsk: 0.2, yesBid: 0.18, noAsk: 0.82, noBid: 0.8 }), yesIs: 2 as const }]
  const research = researchTennis(ratings, season, upcoming, prediction, now, books, 'ATP')
  assert.ok(research.work2.rated < MIN_RATED)
  assert.equal(research.verdict, 'thin')
  assert.equal(research.pick, null)
  assert.equal(research.grade, null)
  assert.ok(research.flags.some(flag => flag.includes('Too little data')))
})

test("Kalshi's settled ITF markets become results that rate players", () => {
  const rules = (a: string, b: string) => `If ${a} wins the ${a} vs ${b} professional men's tennis match in the 2026 M25 Lima Final, then the market resolves to Yes.`
  const markets = [
    { event: 'KXITFMATCH-26DEC20LOPDAR', side: 'Noah Lopez', result: 'yes', competition: competitionOf(rules('Noah Lopez', 'Vito Antonio Darderi')), closes: '2026-12-20T19:19:53Z' },
    { event: 'KXITFMATCH-26DEC20LOPDAR', side: 'Vito Antonio Darderi', result: 'no', competition: competitionOf(rules('Vito Antonio Darderi', 'Noah Lopez')), closes: '2026-12-20T19:19:53Z' },
    { event: 'KXITFMATCH-26DEC19VOID', side: 'A Player', result: 'scalar', competition: null, closes: '2026-12-19T10:00:00Z' },
    { event: 'KXITFMATCH-26DEC19VOID', side: 'B Player', result: 'scalar', competition: null, closes: '2026-12-19T10:00:00Z' },
    { event: 'KXITFMATCH-26DEC18ONE', side: 'Lonely Player', result: 'yes', competition: null, closes: '2026-12-18T10:00:00Z' },
  ]
  const results = settledMatches(markets)
  assert.deepEqual(results, [['26DEC20LOPDAR', 'Noah Lopez', 'Vito Antonio Darderi', 1, 'M25 Lima Final', Date.parse('2026-12-20T19:19:53Z') / 1000]])
  const [match] = resultsToMatches(results, 'ATP')
  assert.equal(match.id, 'kalshi:26DEC20LOPDAR')
  assert.equal(match.state, 'post')
  assert.equal(match.winner, 1)
  assert.equal(match.bestOf, 3)
  assert.deepEqual(match.sets, [])
  assert.equal(match.p2.id, nameKey('Vito Antonio Darderi'))
  // Results without a score move the ratings and the record, but not the game-share form.
  const loser = { id: 'l', name: 'Lo Ser', short: 'L. Ser' }
  const winner = { id: 'w', name: 'Win Ner', short: 'W. Ner' }
  const unscored: TennisMatch[] = Array.from({ length: 12 }, (_, index) => ({ ...match, id: `k${index}`, at: Date.UTC(2026, 10, 1 + index), date: new Date(Date.UTC(2026, 10, 1 + index)).toISOString(), p1: winner, p2: loser, winner: 1 as const }))
  const ratings = rateTennis(unscored)
  assert.ok(blendedEloOf(ratings, 'w') > blendedEloOf(ratings, 'l') + 100)
  const last = lastTen(ratings, unscored, 'w', 'hard', 'ATP', Date.UTC(2026, 11, 1))
  assert.equal(last.wins, 10)
  assert.equal(last.form, 0)
  assert.ok(last.rows.every(row => row.score === '—' && row.weight === 0))
  // A Kalshi result for a match ESPN already has is dropped in favour of the scored copy.
  const espnCopy: TennisMatch = { ...unscored[0], id: 'espn-1', sets: [[6, 3], [6, 4]] }
  assert.deepEqual(mergeMatches([espnCopy], [unscored[0]]).map(item => item.id), ['espn-1'])
  assert.deepEqual(resultMonths(Date.UTC(2026, 11, 21)), ['202612', '202611', '202610', '202609', '202608'])
  assert.deepEqual(resultMonths(Date.UTC(2027, 1, 3)).slice(0, 3), ['202702', '202701', '202612'])
})

test('only the named full-matchup series are read: no quarters, halves, other leagues or props', () => {
  const kind = (ticker: string) => classifySeries({ ticker, title: '', tags: [] }, PRO_LEAGUES)
  assert.equal(kind('KXNBAGAME')?.kind, 'winner')
  assert.equal(kind('KXEPLSPREAD')?.league.key, 'EPL')
  for (const ticker of ['KXNBA1QWINNER', 'KXNBA2HTOTAL', 'KXWNBAGAME', 'KXIPLGAME', 'KXEGYPLGAME', 'KXNFLTEAMTOTAL', 'KXNHL1PTOTAL', 'KXNBAGAMEHIGHSCORE', 'KXMLBF5']) assert.equal(kind(ticker), null, ticker)
  for (const league of PRO_LEAGUES) assert.ok(leagueSeries(league).length >= 2, league.key)
})

test("Kalshi's live feed reads team scores, clocks and tennis sets", () => {
  const now = Date.parse('2026-12-21T03:00:00Z')
  const base = readMilestone({ id: 'm1', title: 'DET Pistons at BOS Celtics', start_date: '2026-12-21T01:00:00Z', primary_event_tickers: ['KXNBAGAME-26DEC20DETBOS', 'KXNBATOTAL-26DEC20DETBOS'], details: { main_game_event_ticker: 'KXNBAGAME-26DEC20DETBOS', status: 'created', home_last_games: [{ winner: true }, { winner: false }], venue: { name: 'TD Garden' } } }, now)!
  assert.equal(base.event, 'KXNBAGAME-26DEC20DETBOS')
  assert.deepEqual(base.homeForm, ['W', 'L'])
  const live = applyLiveData(base, { details: { away_points: 99, home_points: 101, period: 4, period_remaining_time: '6:45', period_type: 'quarter', possession: 'home', status: 'inprogress', widget_status: 'live', winner: '', last_play: 'Shooting foul' } }, 'basketball_game')
  assert.equal(live.state, 'in')
  assert.deepEqual([live.away, live.home, live.detail, live.possession], [99, 101, 'Q4 6:45', 'home'])
  assert.equal(liveIndex([live]).get('KXNBATOTAL-26DEC20DETBOS')?.id, 'm1', 'every event of the matchup finds its scoreboard')
  const final = applyLiveData(base, { details: { away_points: 3, home_points: 4, status: 'closed', widget_status: 'finished', winner: 'home' } }, 'hockey_match')
  assert.equal(final.state, 'post')
  const tennisBase = readMilestone({ id: 't1', title: 'Ionel vs Werner', start_date: '2026-12-21T02:30:00Z', details: { main_game_event_ticker: 'KXITFMATCH-26DEC20IONWER', status: 'P', tournament_name: 'M15 Bali', round: 'Round of 16', first_competitor_id: 'ion', second_competitor_id: 'wer' } }, now)!
  assert.equal(tennisBase.state, 'in')
  const tennis = applyLiveData(tennisBase, { details: { competitor1_id: 'ion', competitor2_id: 'wer', competitor1_overall_score: 1, competitor2_overall_score: 0, competitor1_round_scores: [{ outcome: 'winner', score: 7 }, { outcome: 'ongoing', score: 2 }], competitor2_round_scores: [{ outcome: 'loser', score: 6 }, { outcome: 'ongoing', score: 1 }], last_set_scoring_type: 'MatchTiebreak', status: 'started', widget_status: 'live', winner: '' } }, 'tennis_tournament_singles')
  assert.deepEqual(tennis.sets, [[7, 6], [2, 1]])
  assert.deepEqual(tennis.setsWon, [1, 0])
  assert.deepEqual(tennis.games, [2, 1])
  assert.equal(tennis.matchTiebreak, true)
})

test('in-play tennis: the chain from the current score agrees with the pre-match chain and moves with the score', () => {
  close(liveMatchWin(0.64, 0.62, 3, [0, 0], [0, 0]), matchWin(0.64, 0.62, 3), 1e-9, 'at love-all it is the pre-match chance')
  close(liveMatchWin(0.64, 0.62, 5, [0, 0], [0, 0]), matchWin(0.64, 0.62, 5), 1e-9)
  const even = liveMatchWin(0.63, 0.63, 3, [0, 0], [0, 0])
  close(even, 0.5, 1e-9)
  assert.ok(liveMatchWin(0.63, 0.63, 3, [1, 0], [0, 0]) > 0.7, 'a set up')
  assert.ok(liveMatchWin(0.63, 0.63, 3, [1, 0], [5, 2]) > liveMatchWin(0.63, 0.63, 3, [1, 0], [2, 5]))
  assert.equal(liveMatchWin(0.6, 0.6, 3, [2, 0], [0, 0]), 1)
  close(liveMatchWin(0.63, 0.63, 3, [1, 1], [0, 0], true), 0.5, 1e-9, 'an even match tiebreak')
  assert.ok(liveMatchWin(0.63, 0.63, 3, [1, 1], [8, 3], true) > 0.9, 'up 8-3 in a match tiebreak')
  close(tiebreakFrom(0.6, 0.6, 0, 0, 7), tiebreakWin(0.6, 0.6), 1e-9)
  close(setWinFrom(0.62, 0.6, 0, 0, true), setWin(0.62, 0.6, true), 1e-9)
  assert.deepEqual(scoreState([[6, 4], [3, 6], [2, 1]]), { setsWon: [1, 1], games: [2, 1] })
})

test("tennis matchups take Kalshi's live score, oriented by player ids, and price in play from it", () => {
  const event = 'KXITFMATCH-26DEC20IONWER'
  const quotes = [
    { quote: quote({ ticker: `${event}-ION`, event, series: 'KXITFMATCH', title: 'Ionel wins', side: 'Nicholas David Ionel', strikeId: 'ion', yesAsk: 0.88, yesBid: 0.86, noAsk: 0.14, noBid: 0.12 }), kind: 'winner' as const },
    { quote: quote({ ticker: `${event}-WER`, event, series: 'KXITFMATCH', title: 'Werner wins', side: 'Elias Julian Werner', strikeId: 'wer', yesAsk: 0.13, yesBid: 0.11, noAsk: 0.89, noBid: 0.87 }), kind: 'winner' as const },
  ]
  const now = Date.parse('2026-12-21T03:00:00Z')
  const base = readMilestone({ id: 't1', title: 'Ionel vs Werner', start_date: '2026-12-21T02:30:00Z', details: { main_game_event_ticker: event, status: 'P', tournament_name: 'M15 Bali', round: 'Round of 16' } }, now)!
  const live = applyLiveData(base, { details: { competitor1_id: 'ion', competitor2_id: 'wer', competitor1_overall_score: 1, competitor2_overall_score: 0, competitor1_round_scores: [{ outcome: 'winner', score: 7 }, { outcome: 'ongoing', score: 2 }], competitor2_round_scores: [{ outcome: 'loser', score: 6 }, { outcome: 'ongoing', score: 1 }], status: 'started', widget_status: 'live' } }, 'tennis_tournament_singles')
  const [match] = kalshiTennisMatches(quotes, 'ATP', [], [live])
  assert.equal(match.state, 'in')
  assert.equal(match.tournament, 'M15 Bali')
  assert.equal(match.round, 'Round of 16')
  const ionelFirst = match.p1.name.includes('Ionel')
  assert.deepEqual(match.sets, ionelFirst ? [[7, 6], [2, 1]] : [[6, 7], [1, 2]], 'sets follow the players, not the order Kalshi lists them')
  assert.deepEqual(match.live?.setsWon, ionelFirst ? [1, 0] : [0, 1])
  const board = buildFairBoard({ now, team: [], tennis: [{ league: LEAGUE_BY_KEY.ATP, matches: [], espn: [], quotes, statsSource: null, live: [live] }] })
  const card = board.tennis[0]
  assert.ok(card.livePA !== null)
  const ionel = board.rows.find(row => row.ticker === `${event}-ION` && row.side === 'yes')!
  assert.ok(ionel.modelP > 0.6, 'a set and a break up makes Ionel a clear favourite in play')
  assert.equal(ionel.outcome, ionelFirst ? 'p1' : 'p2')
  assert.equal(ionel.underdog, false, 'no underdog flags in play')
  assert.equal(board.research.length, 0, 'research is pre-match only')
})

test('matchup cards: Kalshi prices per outcome, the model beside them, suggestions and unmodelled Kalshi events', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const event = (id: string, home: string, away: string): FairEvent => ({ id, league: 'NBA', leagueLabel: 'NBA', label: `${away} @ ${home}`, startsAt: now + 3_600_000, state: 'pre', detail: '7:00 PM', home: { abbr: home, name: `${home} City`, score: 0 }, away: { abbr: away, name: `${away} Town`, score: 0 }, projHome: 110, projAway: 105, projTotal: 215, totalSd: 15, pHome: 0.4, pAway: 0.6, pDraw: 0, simHome: 0.38, stackHome: 0.41, factors: [] })
  const yesHome = fairRow('h:yes', 'e1', 0.4, 0.3, { eventTicker: 'KXNBAGAME-26DEC20AAABBB', ticker: 'KXNBAGAME-26DEC20AAABBB-BBB', outcome: 'home', market: 'BBB to win', bid: 0.29 })
  const noHome = fairRow('h:no', 'e1', 0.6, 0.71, { eventTicker: 'KXNBAGAME-26DEC20AAABBB', ticker: 'KXNBAGAME-26DEC20AAABBB-BBB', outcome: 'home', side: 'no', market: 'BBB not to win', bid: 0.7 })
  const yesAway = fairRow('a:yes', 'e1', 0.6, 0.71, { eventTicker: 'KXNBAGAME-26DEC20AAABBB', ticker: 'KXNBAGAME-26DEC20AAABBB-AAA', outcome: 'away', market: 'AAA to win', bid: 0.7 })
  const orphanQuote = (ticker: string, side: string) => quote({ ticker, event: 'KXNBAGAME-26DEC23CCCDDD', side, yesAsk: 0.55, yesBid: 0.53, last: 0.54 })
  const board: FairBoard = { rows: [yesHome, noHome, yesAway], events: [event('e1', 'BBB', 'AAA')], tennis: [], research: [], diagnostics: [], unmatched: 2, orphans: [
    { league: 'NBA', leagueLabel: 'NBA', kind: 'winner', quote: orphanQuote('KXNBAGAME-26DEC23CCCDDD-DDD', 'Dee') },
    { league: 'NBA', leagueLabel: 'NBA', kind: 'winner', quote: orphanQuote('KXNBAGAME-26DEC23CCCDDD-CCC', 'Cee') },
  ] }
  const cards = buildEventCards(board, [], { minEdge: 0.03, now })
  assert.equal(cards.length, 2)
  const [priced, orphan] = cards
  assert.deepEqual(priced.sides.map(side => side.key), ['away', 'home'])
  const home = priced.sides[1]
  assert.equal(home.yes?.id, 'h:yes')
  assert.equal(home.no?.id, 'h:no', 'the No side of the same market')
  close(home.chance!, 0.295, 1e-9)
  assert.equal(priced.suggestion?.kind, 'underdog')
  assert.equal(priced.suggestion?.row.id, 'h:yes', 'trained model 41% and simulation 38% are both above the 30¢ ask')
  assert.equal(orphan.priced, false)
  assert.deepEqual(orphan.sides.map(side => side.short), ['CCC', 'DDD'], 'ordered as the event ticker lists them')
  assert.equal(orphan.startsAt, tickerDate('KXNBAGAME-26DEC23CCCDDD'))
  const disagree = buildEventCards({ ...board, events: [{ ...board.events[0], stackHome: 0.28 }] }, [], { minEdge: 0.03, now })
  assert.equal(disagree[0].suggestion, null, 'no suggestion when the trained model is below the price')
})

test('the odds scan flags asks beaten by more than four points on a tight book, with EV, quarter Kelly and APY', () => {
  const now = Date.parse('2026-12-20T12:00:00Z')
  const fair: FairEvent = { id: 'e1', league: 'NBA', leagueLabel: 'NBA', label: 'AAA @ BBB', startsAt: now + 3_600_000, state: 'pre', detail: '', home: { abbr: 'BBB', name: 'Bee City Bees', score: 0 }, away: { abbr: 'AAA', name: 'Ay Town Aces', score: 0 }, projHome: 0, projAway: 0, projTotal: 0, totalSd: 0, pHome: 0.62, pAway: 0.38, pDraw: 0, simHome: 0.6, stackHome: 0.63, factors: [] }
  const rows = [
    fairRow('h:yes', 'e1', 0.62, 0.55, { eventTicker: 'KXNBAGAME-26DEC20AAABBB', ticker: 'KXNBAGAME-26DEC20AAABBB-BBB', outcome: 'home', bid: 0.53, expires: now + 4 * 3_600_000 }),
    fairRow('a:yes', 'e1', 0.38, 0.46, { eventTicker: 'KXNBAGAME-26DEC20AAABBB', ticker: 'KXNBAGAME-26DEC20AAABBB-AAA', outcome: 'away', bid: 0.36 }),
  ]
  const board: FairBoard = { rows, events: [fair], tennis: [], research: [], diagnostics: [], unmatched: 0, orphans: [] }
  const cards = buildEventCards(board, [], { minEdge: 0.03, now })
  const slug = polymarketSlug('NBA', 'KXNBAGAME-26DEC20AAABBB', ['KXNBAGAME-26DEC20AAABBB-AAA', 'KXNBAGAME-26DEC20AAABBB-BBB'])
  assert.equal(slug, 'nba-aaa-bbb-2026-12-20')
  const lines = readPolymarket([{ slug, title: 'Aces vs. Bees', markets: [{ sportsMarketType: 'moneyline', outcomes: '["Aces", "Bees"]', outcomePrices: '["0.36", "0.64"]' }] }])
  assert.deepEqual(lines[slug!].prices, [0.36, 0.64])
  const flags = scanCards(cards, lines, now)
  const home = flags.find(flag => flag.id === 'h:yes')!
  close(home.estimated_true_prob, (0.62 + 0.64) / 2, 1e-9, 'mean of the model and Polymarket')
  assert.equal(home.benchmark_source, 'Analyzer model + Polymarket')
  assert.equal(home.is_underestimated, true)
  const cost = 0.55 + feePerContract(0.55)
  close(home.ev_per_dollar, 0.63 / cost - 1, 1e-9)
  close(home.kelly_fraction, 0.25 * (0.63 - cost) / (1 - cost), 1e-9)
  close(home.apy!, home.ev_per_dollar * 365 / (4 / 24), 1e-6)
  const away = flags.find(flag => flag.id === 'a:yes')!
  assert.equal(away.is_underestimated, false, 'a ten-cent spread is too wide even when the edge is not there')
  assert.equal(flags[0].id, 'h:yes', 'underestimated first')
})
