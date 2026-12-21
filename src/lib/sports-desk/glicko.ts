export interface GlickoRating {
  mu: number
  phi: number
  sigma: number
}

export interface GlickoResult {
  opponent: GlickoRating
  score: number
}

const SCALE = 173.7178
const TAU = 0.5
const EPSILON = 1e-6

export const initialRating = (): GlickoRating => ({ mu: 0, phi: 350 / SCALE, sigma: 0.06 })
export const toElo = (rating: GlickoRating) => 1500 + rating.mu * SCALE
export const toDeviation = (rating: GlickoRating) => rating.phi * SCALE

export const g = (phi: number) => 1 / Math.sqrt(1 + 3 * phi * phi / (Math.PI * Math.PI))
export const expected = (mu: number, opponentMu: number, opponentPhi: number) => 1 / (1 + Math.exp(-g(opponentPhi) * (mu - opponentMu)))

/** One Glicko-2 rating period (Glickman 2012), including the volatility update by the Illinois method. A period with no results only widens phi. */
export function updateRating(rating: GlickoRating, results: readonly GlickoResult[]): GlickoRating {
  if (!results.length) return { ...rating, phi: Math.min(Math.sqrt(rating.phi ** 2 + rating.sigma ** 2), 350 / SCALE) }
  let inverseV = 0
  let deltaSum = 0
  for (const result of results) {
    const weight = g(result.opponent.phi)
    const e = expected(rating.mu, result.opponent.mu, result.opponent.phi)
    inverseV += weight * weight * e * (1 - e)
    deltaSum += weight * (result.score - e)
  }
  const v = 1 / inverseV
  const delta = v * deltaSum
  const a = Math.log(rating.sigma ** 2)
  const f = (x: number) => {
    const ex = Math.exp(x)
    return ex * (delta ** 2 - rating.phi ** 2 - v - ex) / (2 * (rating.phi ** 2 + v + ex) ** 2) - (x - a) / (TAU * TAU)
  }
  let upper = a
  let lower: number
  if (delta ** 2 > rating.phi ** 2 + v) lower = Math.log(delta ** 2 - rating.phi ** 2 - v)
  else {
    let k = 1
    while (f(a - k * TAU) < 0 && k < 60) k++
    lower = a - k * TAU
  }
  let fUpper = f(upper)
  let fLower = f(lower)
  let guard = 0
  while (Math.abs(lower - upper) > EPSILON && guard++ < 100) {
    const c = upper + (upper - lower) * fUpper / (fLower - fUpper)
    const fc = f(c)
    if (fc * fLower <= 0) { upper = lower; fUpper = fLower }
    else fUpper /= 2
    lower = c
    fLower = fc
  }
  const sigma = Math.exp(upper / 2)
  const phiStar = Math.sqrt(rating.phi ** 2 + sigma ** 2)
  const phi = 1 / Math.sqrt(1 / (phiStar ** 2) + 1 / v)
  const mu = rating.mu + phi * phi * deltaSum
  return { mu, phi, sigma }
}

/** Win probability for the home side with both deviations combined, plus a home edge in Glicko-2 units. */
export function priorProbability(home: GlickoRating, away: GlickoRating, homeEdge: number) {
  const phi = Math.sqrt(home.phi ** 2 + away.phi ** 2)
  return 1 / (1 + Math.exp(-g(phi) * (home.mu - away.mu + homeEdge)))
}
