import { clamp, gamma, mulberry32, normal, type Rng } from '../math'

/** One finished matchup as the scoring model sees it: who played where, what each side scored, and when. */
export interface ScoreGame {
  home: string
  away: string
  homeScore: number
  awayScore: number
  at: number
  neutral?: boolean
}

/**
 * Log-linear scoring strengths (a weighted Maher / Dixon-Coles style fit without the low-score correction):
 *   log λ_home = μ + h + att_home − def_away,   log λ_away = μ + att_away − def_home.
 * Fitted by damped proportional updates (half a log step per pass, 80 passes). Each game is weighted by 0.5^(age / halfLife). Every team also carries `prior` pseudo-games at the league mean, which shrinks short records toward 0.
 */
export interface ScoringModel {
  mu: number
  home: number
  attack: Record<string, number>
  defense: Record<string, number>
  /** Negative Binomial size: Var = λ + λ²/φ. Infinity means Poisson. */
  phi: number
  games: number
  teams: number
  /** Mean points (runs, goals) per team per game in the fit. */
  average: number
}

export interface FitOptions {
  halfLifeDays?: number
  prior?: number
  iterations?: number
  now?: number
}

const DAY = 86_400_000

export function fitScoring(games: readonly ScoreGame[], options: FitOptions = {}): ScoringModel {
  const halfLife = options.halfLifeDays ?? 45
  const prior = options.prior ?? 3
  const now = options.now ?? games.reduce((latest, game) => Math.max(latest, game.at), 0)
  const teams = [...new Set(games.flatMap(game => [game.home, game.away]))]
  const attack: Record<string, number> = Object.fromEntries(teams.map(team => [team, 0]))
  const defense: Record<string, number> = Object.fromEntries(teams.map(team => [team, 0]))
  const weights = games.map(game => Math.pow(0.5, Math.max(0, now - game.at) / DAY / halfLife))
  const totalWeight = weights.reduce((sum, weight) => sum + weight, 0)
  const scored = games.reduce((sum, game, index) => sum + weights[index] * (game.homeScore + game.awayScore), 0)
  const average = totalWeight > 0 ? scored / (2 * totalWeight) : 1
  let mu = Math.log(Math.max(average, 0.05))
  let home = 0
  for (let iteration = 0; iteration < (options.iterations ?? 80); iteration++) {
    const homeScored = games.reduce((sum, game, index) => sum + (game.neutral ? 0 : weights[index] * game.homeScore), 0)
    const homeExpected = games.reduce((sum, game, index) => sum + (game.neutral ? 0 : weights[index] * Math.exp(mu + home + attack[game.home] - defense[game.away])), 0)
    if (homeScored > 0 && homeExpected > 0) home = clamp(home + Math.log(homeScored / homeExpected), -0.5, 0.5)
    const goalsFor: Record<string, number> = {}
    const expectedFor: Record<string, number> = {}
    const goalsAgainst: Record<string, number> = {}
    const expectedAgainst: Record<string, number> = {}
    games.forEach((game, index) => {
      const weight = weights[index]
      const edge = game.neutral ? 0 : home
      const homeRate = Math.exp(mu + edge + attack[game.home] - defense[game.away])
      const awayRate = Math.exp(mu + attack[game.away] - defense[game.home])
      goalsFor[game.home] = (goalsFor[game.home] ?? 0) + weight * game.homeScore
      expectedFor[game.home] = (expectedFor[game.home] ?? 0) + weight * homeRate
      goalsFor[game.away] = (goalsFor[game.away] ?? 0) + weight * game.awayScore
      expectedFor[game.away] = (expectedFor[game.away] ?? 0) + weight * awayRate
      goalsAgainst[game.away] = (goalsAgainst[game.away] ?? 0) + weight * game.homeScore
      expectedAgainst[game.away] = (expectedAgainst[game.away] ?? 0) + weight * homeRate
      goalsAgainst[game.home] = (goalsAgainst[game.home] ?? 0) + weight * game.awayScore
      expectedAgainst[game.home] = (expectedAgainst[game.home] ?? 0) + weight * awayRate
    })
    const base = Math.exp(mu)
    for (const team of teams) {
      const forRatio = ((goalsFor[team] ?? 0) + prior * base) / ((expectedFor[team] ?? 0) + prior * base)
      attack[team] = clamp(attack[team] + 0.5 * Math.log(forRatio), -2.5, 2.5)
      const againstRatio = ((expectedAgainst[team] ?? 0) + prior * base) / ((goalsAgainst[team] ?? 0) + prior * base)
      defense[team] = clamp(defense[team] + 0.5 * Math.log(againstRatio), -2.5, 2.5)
    }
    const meanAttack = teams.length ? teams.reduce((sum, team) => sum + attack[team], 0) / teams.length : 0
    const meanDefense = teams.length ? teams.reduce((sum, team) => sum + defense[team], 0) / teams.length : 0
    for (const team of teams) { attack[team] -= meanAttack; defense[team] -= meanDefense }
    const all = games.reduce((sum, game, index) => sum + weights[index] * (game.homeScore + game.awayScore), 0)
    const expected = games.reduce((sum, game, index) => sum + weights[index] * (Math.exp(mu + (game.neutral ? 0 : home) + attack[game.home] - defense[game.away]) + Math.exp(mu + attack[game.away] - defense[game.home])), 0)
    if (all > 0 && expected > 0) mu += Math.log(all / expected)
  }
  const model: ScoringModel = { mu, home, attack, defense, phi: Infinity, games: games.length, teams: teams.length, average }
  model.phi = fitDispersion(games, model)
  return model
}

/** Method of moments for the Negative Binomial size: 1/φ = Σ((y − λ)² − λ) / Σλ². A non-positive sum means the scores are no more spread than Poisson. */
export function fitDispersion(games: readonly ScoreGame[], model: ScoringModel) {
  let numerator = 0
  let denominator = 0
  for (const game of games) {
    const rates = expectedScores(model, game.home, game.away, { neutral: game.neutral })
    numerator += (game.homeScore - rates.home) ** 2 - rates.home + (game.awayScore - rates.away) ** 2 - rates.away
    denominator += rates.home ** 2 + rates.away ** 2
  }
  if (!(denominator > 0) || numerator <= 0) return Infinity
  return Math.max(denominator / numerator, 0.5)
}

export interface Adjustments {
  neutral?: boolean
  /** Multiplies both sides, e.g. 0.95 for strong wind. */
  totalFactor?: number
  /** Multiplies one side only, e.g. a back-to-back or a missing scorer. */
  homeFactor?: number
  awayFactor?: number
}

export function expectedScores(model: ScoringModel, home: string, away: string, adjust: Adjustments = {}) {
  const attack = (team: string) => model.attack[team] ?? 0
  const defense = (team: string) => model.defense[team] ?? 0
  const total = adjust.totalFactor ?? 1
  return {
    home: Math.exp(model.mu + (adjust.neutral ? 0 : model.home) + attack(home) - defense(away)) * total * (adjust.homeFactor ?? 1),
    away: Math.exp(model.mu + attack(away) - defense(home)) * total * (adjust.awayFactor ?? 1),
  }
}

/** Poisson draw: Knuth below 40, a rounded normal above (the error there is far below the model's). */
export function poissonDraw(rng: Rng, lambda: number) {
  if (!(lambda > 0)) return 0
  if (lambda > 40) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal(rng)))
  const limit = Math.exp(-lambda)
  let k = 0
  let p = 1
  do { k++; p *= rng() } while (p > limit)
  return k - 1
}

/** Negative Binomial as a gamma-mixed Poisson: λ' ~ Gamma(φ, λ/φ), then Poisson(λ'). */
export function negBinDraw(rng: Rng, lambda: number, phi: number) {
  if (!Number.isFinite(phi)) return poissonDraw(rng, lambda)
  return poissonDraw(rng, gamma(rng, phi) * lambda / phi)
}

export interface ScoreSimulation {
  trials: number
  homeMean: number
  awayMean: number
  totalMean: number
  marginMean: number
  totalSd: number
  pHome: number
  pAway: number
  pDraw: number
  /** Sorted totals and margins (home minus away), for any line. */
  totals: Float64Array
  margins: Float64Array
}

export interface SimulateOptions {
  trials?: number
  seed?: number
  /** Soccer keeps draws; every other sport breaks a tie in proportion to the two scoring rates (overtime or extra innings). */
  draws?: boolean
  /** Score already on the board when the matchup is in play; the rates are then for the time left. */
  offset?: { home: number; away: number }
}

export function simulateScores(homeRate: number, awayRate: number, phi: number, options: SimulateOptions = {}): ScoreSimulation {
  const trials = Math.max(1000, options.trials ?? 20000)
  const rng = mulberry32(options.seed ?? 1)
  const totals = new Float64Array(trials)
  const margins = new Float64Array(trials)
  let homeSum = 0
  let awaySum = 0
  let homeWins = 0
  let awayWins = 0
  let draws = 0
  const homeShare = homeRate + awayRate > 0 ? homeRate / (homeRate + awayRate) : 0.5
  for (let trial = 0; trial < trials; trial++) {
    let home = negBinDraw(rng, homeRate, phi) + (options.offset?.home ?? 0)
    let away = negBinDraw(rng, awayRate, phi) + (options.offset?.away ?? 0)
    if (home === away && !options.draws) {
      if (rng() < homeShare) home++
      else away++
    }
    homeSum += home
    awaySum += away
    if (home > away) homeWins++
    else if (away > home) awayWins++
    else draws++
    totals[trial] = home + away
    margins[trial] = home - away
  }
  totals.sort()
  margins.sort()
  const totalMean = (homeSum + awaySum) / trials
  let squares = 0
  for (const total of totals) squares += (total - totalMean) ** 2
  return {
    trials,
    homeMean: homeSum / trials,
    awayMean: awaySum / trials,
    totalMean,
    marginMean: (homeSum - awaySum) / trials,
    totalSd: Math.sqrt(squares / trials),
    pHome: homeWins / trials,
    pAway: awayWins / trials,
    pDraw: draws / trials,
    totals,
    margins,
  }
}

/** Share of a sorted sample strictly above a line (lines are usually x.5, so a push only happens on whole-number lines and counts as not over). */
export function shareAbove(sorted: Float64Array, line: number) {
  let low = 0
  let high = sorted.length
  while (low < high) {
    const middle = (low + high) >> 1
    if (sorted[middle] <= line) low = middle + 1
    else high = middle
  }
  return (sorted.length - low) / sorted.length
}

export const probabilityOver = (simulation: ScoreSimulation, line: number) => shareAbove(simulation.totals, line)
/** The home side covering `spread` points: home margin above the spread (spread 5.5 means win by 6 or more). */
export const probabilityHomeBy = (simulation: ScoreSimulation, spread: number) => shareAbove(simulation.margins, spread)
export function probabilityAwayBy(simulation: ScoreSimulation, spread: number) {
  const flipped = new Float64Array(simulation.margins.length)
  for (let index = 0; index < flipped.length; index++) flipped[index] = -simulation.margins[simulation.margins.length - 1 - index]
  return shareAbove(flipped, spread)
}
