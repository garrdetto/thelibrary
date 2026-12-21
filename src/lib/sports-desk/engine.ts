import { boosterScore, fitIsotonic, fitLogistic, fitPlatt, isotonicPredict, trainBooster, type Booster, type Isotonic, type Platt } from './boost'
import { g, toElo, type GlickoRating } from './glicko'
import { buildLeague, injuryElo, type League } from './league'
import { clamp, ewma, logit, mean, mulberry32, normalCdf, normalInv, sigmoid, stdev } from './math'
import { SPORTS, totalSeconds } from './sports'
import type { GameRecord, L5Row, LiveState, Probability, RadarAxis, SportDef, SportId, Team, TeamForm } from './types'

export const EWMA_ALPHA = 0.35
const WINDOW = 5
const BAGS = 7
const SHRINK = 3
const Z90 = 1.645

export interface ScoredGame {
  game: GameRecord
  opponent: string
  offZ: number
  defZ: number
  z: Record<string, number>
  keyResidual: number
  keyZ: number
}

export interface LeagueIndex {
  league: League
  byTeam: Record<string, GameRecord[]>
  scored: Record<string, ScoredGame[]>
  teamById: Record<string, Team>
  ranks: Record<string, number>[]
}

const own = (game: GameRecord, teamId: string, key: string) => game.home === teamId ? game.metrics[key].home : game.metrics[key].away
const against = (game: GameRecord, teamId: string, key: string) => game.home === teamId ? game.metrics[key].away : game.metrics[key].home
const opponentOf = (game: GameRecord, teamId: string) => game.home === teamId ? game.away : game.home

/**
 * Scores every team-game once. Each metric is compared with what that opponent had allowed in it before that day
 * (season to date, shrunk toward the league mean by three pseudo-games), signed so higher is better and divided by the metric's spread.
 */
export function indexLeague(league: League): LeagueIndex {
  const sport = league.sport
  const byTeam: Record<string, GameRecord[]> = Object.fromEntries(league.teams.map(team => [team.id, []]))
  for (const game of league.games) {
    byTeam[game.home].push(game)
    byTeam[game.away].push(game)
  }
  const allowedSum: Record<string, Record<string, number>> = Object.fromEntries(league.teams.map(team => [team.id, Object.fromEntries(sport.metrics.map(metric => [metric.key, 0]))]))
  const allowedCount: Record<string, number> = Object.fromEntries(league.teams.map(team => [team.id, 0]))
  const scored: Record<string, ScoredGame[]> = Object.fromEntries(league.teams.map(team => [team.id, []]))
  let day = -1
  let pending: GameRecord[] = []
  const flush = () => {
    for (const game of pending) {
      for (const teamId of [game.home, game.away]) {
        const opponent = opponentOf(game, teamId)
        for (const metric of sport.metrics) allowedSum[opponent][metric.key] += own(game, teamId, metric.key)
      }
      allowedCount[game.home]++
      allowedCount[game.away]++
    }
    pending = []
  }
  for (const game of league.games) {
    if (game.day !== day) { flush(); day = game.day }
    pending.push(game)
    for (const teamId of [game.home, game.away]) {
      const opponent = opponentOf(game, teamId)
      const z: Record<string, number> = {}
      let offSum = 0
      let offWeight = 0
      let defSum = 0
      let defWeight = 0
      let keyResidual = 0
      for (const metric of sport.metrics) {
        const value = own(game, teamId, metric.key)
        const baseline = metric.adjust ? (allowedSum[opponent][metric.key] + SHRINK * metric.base) / (allowedCount[opponent] + SHRINK) : metric.base
        const residual = value - baseline
        const score = (metric.higherIsBetter ? 1 : -1) * residual / metric.sd
        z[metric.key] = score
        if (metric.side === 'off') { offSum += score * metric.weight; offWeight += metric.weight }
        if (metric.side === 'def') { defSum += score * metric.weight; defWeight += metric.weight }
        if (metric.key === sport.keyStat) keyResidual = residual
      }
      scored[teamId].push({ game, opponent, offZ: offWeight ? offSum / offWeight : 0, defZ: defWeight ? defSum / defWeight : 0, z, keyResidual, keyZ: z[sport.keyStat] ?? 0 })
    }
  }
  const ranks = [...league.ratingsBefore, league.ratings].map(ratings => {
    const order = [...league.teams].sort((a, b) => ratings[b.id].mu - ratings[a.id].mu)
    return Object.fromEntries(order.map((team, position) => [team.id, position + 1]))
  })
  return { league, byTeam, scored, teamById: Object.fromEntries(league.teams.map(team => [team.id, team])), ranks }
}

/** What teams recorded against `teamId` in `key` before `beforeDay`, shrunk toward the league mean by three pseudo-games. */
export function opponentBaseline(index: LeagueIndex, teamId: string, key: string, beforeDay: number) {
  const metric = index.league.sport.metrics.find(item => item.key === key)!
  let sum = 0
  let count = 0
  for (const game of index.byTeam[teamId]) {
    if (game.day >= beforeDay) break
    sum += against(game, teamId, key)
    count++
  }
  return (sum + SHRINK * metric.base) / (count + SHRINK)
}

const axisScore = (z: number) => Math.round(clamp(50 + 18 * z, 4, 96))

export interface FormContext {
  injury: number
  rest: number
}

/** Opponent-adjusted last-five form: each game's residuals, exponentially weighted toward the newest game, plus the shrunk season-to-date composite. */
export function teamForm(index: LeagueIndex, teamId: string, beforeDay: number, context: FormContext, alpha = EWMA_ALPHA): TeamForm | null {
  const sport = index.league.sport
  const history = index.scored[teamId]
  let end = 0
  while (end < history.length && history[end].game.day < beforeDay) end++
  if (end < WINDOW) return null
  const window = history.slice(end - WINDOW, end)
  let seasonSum = 0
  for (let position = 0; position < end; position++) seasonSum += history[position].offZ + history[position].defZ
  const offZ = window.map(item => item.offZ)
  const defZ = window.map(item => item.defZ)
  const rows: L5Row[] = window.map(item => {
    const ratings = index.league.ratingsBefore[item.game.day] ?? index.league.ratings
    const isHome = item.game.home === teamId
    return {
      gameId: item.game.id,
      day: item.game.day,
      opponent: item.opponent,
      opponentRating: Math.round(toElo(ratings[item.opponent])),
      opponentRank: index.ranks[item.game.day]?.[item.opponent] ?? 0,
      home: isHome,
      scoreFor: isHome ? item.game.homeScore : item.game.awayScore,
      scoreAgainst: isHome ? item.game.awayScore : item.game.homeScore,
      keyStat: own(item.game, teamId, sport.keyStat),
      residual: item.keyResidual,
      residualZ: item.keyZ,
    }
  })
  const perMetric = Object.fromEntries(sport.metrics.map(metric => [metric.key, ewma(window.map(item => item.z[metric.key]), alpha)]))
  const axis = (names: string[]) => names.length ? mean(names.map(name => perMetric[name] ?? 0)) : 0
  const restBonus = clamp((Math.min(context.rest, 3) - 1) * 0.35, -0.6, 0.7)
  const health = -context.injury / 70 + restBonus + (sport.radar.health.length ? axis(sport.radar.health) : 0)
  const radar = {
    offense: axisScore(axis(sport.radar.offense)),
    defense: axisScore(axis(sport.radar.defense)),
    tempo: axisScore(axis(sport.radar.tempo)),
    discipline: axisScore(axis(sport.radar.discipline)),
    possession: axisScore(axis(sport.radar.possession)),
    health: axisScore(health),
  } satisfies Record<RadarAxis, number>
  return {
    teamId,
    offense: ewma(offZ, alpha),
    defense: ewma(defZ, alpha),
    season: seasonSum / (end + SHRINK),
    perMetric,
    volatility: stdev(offZ.map((value, position) => value + defZ[position])),
    rows,
    injuryElo: context.injury,
    rest: context.rest,
    radar,
  }
}

export interface MatchContext {
  travel: number
  homeRating: GlickoRating
  awayRating: GlickoRating
}

export function featureNames(sport: SportDef) {
  return ['L5 adj. offense', 'L5 adj. defense', 'L5 net', 'Season adj. net', 'Glicko-2 rating', 'Rest days', 'Travel time zones', 'Injury shock', 'L5 volatility',
    ...sport.metrics.filter(metric => metric.weight > 0).map(metric => metric.short)]
}

export function features(sport: SportDef, home: TeamForm, away: TeamForm, context: MatchContext) {
  const longRest = sport.id === 'NFL' || sport.id === 'NCAAF'
  const rest = (days: number) => Math.min(days, longRest ? 13 : 3)
  return [
    home.offense - away.offense,
    home.defense - away.defense,
    home.offense + home.defense - away.offense - away.defense,
    home.season - away.season,
    context.homeRating.mu - context.awayRating.mu,
    rest(home.rest) - rest(away.rest),
    context.travel,
    (away.injuryElo - home.injuryElo) / 100,
    home.volatility + away.volatility,
    ...sport.metrics.filter(metric => metric.weight > 0).map(metric => (home.perMetric[metric.key] ?? 0) - (away.perMetric[metric.key] ?? 0)),
  ]
}

export interface CalibrationBin {
  predicted: number
  observed: number
  count: number
}

export interface SportModel {
  sport: SportId
  bags: Booster[]
  iso: Isotonic
  weight: number
  platt: Platt
  stack: { model: number; prior: number; bias: number }
  brier: { model: number; prior: number; blend: number; climate: number }
  logLoss: number
  calibration: CalibrationBin[]
  evaluated: number
  trained: number
  importance: { name: string; gain: number }[]
}

export interface Sample { x: number[]; y: number; glicko: number }

/** The raw Glicko-2 expected-score logit for home minus away, with both deviations combined. */
export const glickoLogit = (home: GlickoRating, away: GlickoRating) => g(Math.hypot(home.phi, away.phi)) * (home.mu - away.mu)
export const priorFrom = (platt: Platt, home: GlickoRating, away: GlickoRating) => sigmoid(platt.a * glickoLogit(home, away) + platt.b)

export function samplesFrom(index: LeagueIndex): Sample[] {
  const { league } = index
  const out: Sample[] = []
  for (const game of league.games) {
    const home = teamForm(index, game.home, game.day, { injury: game.homeInjury, rest: game.homeRest })
    const away = teamForm(index, game.away, game.day, { injury: game.awayInjury, rest: game.awayRest })
    if (!home || !away) continue
    const ratings = league.ratingsBefore[game.day]
    const context = { travel: game.travel, homeRating: ratings[game.home], awayRating: ratings[game.away] }
    out.push({
      x: features(league.sport, home, away, context),
      y: game.homeScore > game.awayScore ? 1 : 0,
      glicko: glickoLogit(context.homeRating, context.awayRating),
    })
  }
  return out
}

const brier = (pairs: { p: number; y: number }[]) => mean(pairs.map(pair => (pair.p - pair.y) ** 2))

function ensembleLogits(bags: readonly Booster[], row: readonly number[]) {
  return bags.map(bag => boosterScore(bag, row))
}

export function calibrationBins(pairs: { p: number; y: number }[], bins = 10): CalibrationBin[] {
  const out: CalibrationBin[] = []
  for (let bin = 0; bin < bins; bin++) {
    const inside = pairs.filter(pair => Math.min(Math.floor(pair.p * bins), bins - 1) === bin)
    if (inside.length) out.push({ predicted: mean(inside.map(pair => pair.p)), observed: mean(inside.map(pair => pair.y)), count: inside.length })
  }
  return out
}

/**
 * Trains one sport's model. Boosted stumps are bagged on earlier seasons, calibrated with isotonic regression on their out-of-bag predictions,
 * stacked with a Platt-calibrated Glicko-2 prior, then scored out of sample on the current season.
 */
export function trainSportModel(current: LeagueIndex, archive: LeagueIndex, seed: number): SportModel {
  return trainModel(current.league.sport, samplesFrom(archive), samplesFrom(current), seed)
}

/** Same as trainSportModel for one season of real results: the first part trains, the rest scores it. With too few games it keeps only the Glicko-2 prior. */
export function trainOnSeason(index: LeagueIndex, seed: number, holdout = 0.25): SportModel {
  const samples = samplesFrom(index)
  const cut = Math.floor(samples.length * (1 - holdout))
  return trainModel(index.league.sport, samples.slice(0, cut), samples.slice(cut), seed)
}

const MIN_TRAIN = 80

export function trainModel(sport: SportDef, archiveSamples: Sample[], evaluation: Sample[], seed: number): SportModel {
  const platt = archiveSamples.length >= 20 ? fitPlatt(archiveSamples.map(item => item.glicko), archiveSamples.map(item => item.y)) : { a: 1, b: 0.1 }
  const rng = mulberry32(seed)
  const count = archiveSamples.length
  const outOfBag: number[][] = Array.from({ length: count }, () => [])
  const bags = count < MIN_TRAIN ? [] : Array.from({ length: BAGS }, () => {
    const picks = Array.from({ length: count }, () => Math.floor(rng() * count))
    const inBag = new Uint8Array(count)
    for (const pick of picks) inBag[pick] = 1
    const booster = trainBooster(picks.map(pick => archiveSamples[pick].x), picks.map(pick => archiveSamples[pick].y))
    for (let index = 0; index < count; index++) if (!inBag[index]) outOfBag[index].push(boosterScore(booster, archiveSamples[index].x))
    return booster
  })
  const calibrate = archiveSamples.map((item, index) => ({ item, logits: outOfBag[index] })).filter(entry => entry.logits.length)
  const iso = calibrate.length ? fitIsotonic(calibrate.map(entry => sigmoid(mean(entry.logits))), calibrate.map(entry => entry.item.y)) : { x: [0.5], y: [0.5] }
  const archivePrior = (item: Sample) => logit(sigmoid(platt.a * item.glicko + platt.b))
  const weights = bags.length && calibrate.length >= 30
    ? fitLogistic(calibrate.map(entry => [logit(clamp(isotonicPredict(iso, sigmoid(mean(entry.logits))), 0.01, 0.99)), archivePrior(entry.item)]), calibrate.map(entry => entry.item.y), 0.5)
    : [0, 1, 0]
  const stack = { model: weights[0], prior: weights[1], bias: weights[2] }
  const rawProb = (row: number[]) => bags.length ? sigmoid(mean(ensembleLogits(bags, row))) : 0.5
  const modelPairs = evaluation.map(item => ({ p: bags.length ? clamp(isotonicPredict(iso, rawProb(item.x)), 0.01, 0.99) : 0.5, y: item.y }))
  const priors = evaluation.map(item => sigmoid(platt.a * item.glicko + platt.b))
  const priorPairs = evaluation.map((item, position) => ({ p: priors[position], y: item.y }))
  const climate = mean(evaluation.map(item => item.y))
  const climateBrier = brier(evaluation.map(item => ({ p: climate, y: item.y })))
  const modelBrier = brier(modelPairs)
  const priorBrier = brier(priorPairs)
  const totalWeight = Math.abs(stack.model) + Math.abs(stack.prior) || 1
  const weight = clamp(stack.model / totalWeight, 0, 1)
  const blendPairs = evaluation.map((item, position) => ({ p: sigmoid(stack.model * logit(modelPairs[position].p) + stack.prior * logit(priors[position]) + stack.bias), y: item.y }))
  const train = archiveSamples
  const names = featureNames(sport)
  const gains = new Array(names.length).fill(0)
  for (const bag of bags) for (const stump of bag.stumps) gains[stump.feature] += Math.abs(stump.left - stump.right)
  const totalGain = gains.reduce((sum, value) => sum + value, 0) || 1
  return {
    sport: sport.id,
    bags,
    iso,
    weight,
    platt,
    stack,
    brier: { model: modelBrier, prior: priorBrier, blend: brier(blendPairs), climate: climateBrier },
    logLoss: mean(blendPairs.map(pair => -(pair.y * Math.log(clamp(pair.p, 1e-6, 1)) + (1 - pair.y) * Math.log(clamp(1 - pair.p, 1e-6, 1))))),
    calibration: calibrationBins(blendPairs),
    evaluated: evaluation.length,
    trained: train.length,
    importance: names.map((name, position) => ({ name, gain: gains[position] / totalGain })).sort((a, b) => b.gain - a.gain),
  }
}

/** Posterior win probability for the home side: the calibrated model and the Glicko-2 prior blended in logit space, with a 90% credible interval from bag spread, rating deviation and L5 volatility. */
export function predict(model: SportModel, sport: SportDef, home: TeamForm, away: TeamForm, context: MatchContext): Probability {
  const row = features(sport, home, away, context)
  const logits = ensembleLogits(model.bags, row)
  const prior = priorFrom(model.platt, context.homeRating, context.awayRating)
  const calibrated = logits.length ? clamp(isotonicPredict(model.iso, sigmoid(mean(logits))), 0.02, 0.98) : prior
  const { stack } = model
  const center = stack.model * logit(calibrated) + stack.prior * logit(prior) + stack.bias
  const bagVar = logits.length > 1 ? stdev(logits) ** 2 : 0
  const phiVar = (model.platt.a * g(Math.hypot(context.homeRating.phi, context.awayRating.phi))) ** 2 * (context.homeRating.phi ** 2 + context.awayRating.phi ** 2) * 0.25
  const volatilityVar = (0.12 * (home.volatility + away.volatility) / 2) ** 2
  const sd = Math.sqrt(stack.model ** 2 * (bagVar + 0.03) + stack.prior ** 2 * phiVar + volatilityVar)
  const p = sigmoid(center)
  return { p, low: sigmoid(center - Z90 * sd), high: sigmoid(center + Z90 * sd), prior, model: calibrated, weight: model.weight, pregame: p }
}

const POSSESSION_VALUE: Partial<Record<SportId, number>> = { NBA: 1.0, NCAAB: 1.0, NFL: 2.2, NCAAF: 2.4 }

/**
 * In-play bridge: treats the remaining margin as Brownian motion whose drift is the pregame spread implied by the posterior and whose variance shrinks with the time left,
 * scaled by live pace. The interval endpoints go through the same map so the band narrows as the clock runs.
 */
export function liveProbability(pregame: Probability, sport: SportDef, live: LiveState): Probability {
  const total = live.total || totalSeconds(sport)
  const remaining = clamp(1 - live.elapsed / total, 0, 1)
  const margin = live.homeScore - live.awayScore
  if (remaining <= 1e-6) {
    const settled = margin > 0 ? 1 : margin < 0 ? 0 : 0.5
    return { ...pregame, p: settled, low: settled, high: settled }
  }
  const sigma = sport.marginSd * Math.sqrt(clamp(live.pace, 0.6, 1.6))
  const possession = (POSSESSION_VALUE[sport.id] ?? 0) * (live.possession === 'home' ? 1 : live.possession === 'away' ? -1 : 0) * Math.min(1, remaining * 8)
  const map = (p: number) => {
    const spread = sigma * normalInv(clamp(p, 0.001, 0.999))
    return clamp(normalCdf((margin + spread * remaining + possession) / (sigma * Math.sqrt(remaining))), 0.001, 0.999)
  }
  return { ...pregame, p: map(pregame.p), low: map(pregame.low), high: map(pregame.high), pregame: pregame.p }
}

export interface SportBook {
  sport: SportDef
  index: LeagueIndex
  model: SportModel
  forms: Record<string, TeamForm>
}

export function buildSportBook(sportId: SportId, seed: number): SportBook {
  const sport = SPORTS[sportId]
  const index = indexLeague(buildLeague(sportId, seed))
  const archive = indexLeague(buildLeague(sportId, seed ^ 0x5bd1e995, Math.max(sport.gamesPlayed * 3, 42)))
  const model = trainSportModel(index, archive, seed ^ 0x9e3779b9)
  const today = index.league.days
  const forms: Record<string, TeamForm> = {}
  for (const team of index.league.teams) {
    const form = teamForm(index, team.id, today, { injury: injuryElo(team.roster), rest: 1 })
    if (form) forms[team.id] = form
  }
  return { sport, index, model, forms }
}

export function withContext(book: SportBook, teamId: string, rest: number) {
  const team = book.index.teamById[teamId]
  return teamForm(book.index, teamId, book.index.league.days, { injury: injuryElo(team.roster), rest }) ?? book.forms[teamId]
}
