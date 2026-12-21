import { initialRating, updateRating, type GlickoRating, type GlickoResult } from './glicko'
import { clamp, mulberry32, normal, type Rng } from './math'
import { SPORTS } from './sports'
import type { GameRecord, InjuryStatus, MetricDef, Player, SportDef, SportId, Team } from './types'

const PLACES: [string, number][] = [
  ['Harbor City', -5], ['Red Mesa', -7], ['Glenmoor', -6], ['Pine Hollow', -6], ['Coldwater', -5], ['Sable Bay', -8], ['Ironridge', -5], ['Marrow Falls', -6],
  ['Lantern Point', -8], ['Copper Basin', -7], ['Eastvale', -5], ['Thornfield', -6], ['Bluehaven', -5], ['Dry Creek', -7], ['Northport', -5], ['Kestrel Lake', -6],
  ['Ashford', -5], ['Silver Plains', -7], ['Westbrook', -8], ['Granite Peak', -7], ['Oakmere', -6], ['Rivermouth', -5], ['Saltmarsh', -8], ['Cinder Hills', -7],
  ['Fallow Creek', -6], ['Stonegate', -5], ['Brightwater', -8], ['Holloway', -6], ['Juniper Flats', -7], ['Mill Harbor', -5], ['Crescent Shore', -8], ['Wolf Run', -6],
  ['Larkspur', -7], ['Elm Crossing', -5], ['Fenwick', -6], ['Quarry Bend', -6], ['Tidewater', -5], ['Highmoor', -7], ['Sunset Ridge', -8], ['Badger Hollow', -6],
]
const NAMES = ['Gulls', 'Comets', 'Foxes', 'Ironclads', 'Herons', 'Riveters', 'Lanterns', 'Thunder', 'Owls', 'Pioneers', 'Marlins', 'Ravens', 'Cyclones', 'Stags', 'Rockets', 'Wolves',
  'Kestrels', 'Anchors', 'Sentinels', 'Bison', 'Mariners', 'Embers', 'Monarchs', 'Pilots', 'Otters', 'Glaciers', 'Vipers', 'Hawks', 'Rangers', 'Badgers', 'Jackals', 'Tritons',
  'Lynx', 'Summit', 'Drovers', 'Cardinals', 'Coyotes', 'Falcons', 'Mustangs', 'Pelicans']
const FIRST = ['Avery', 'Jordan', 'Rowan', 'Casey', 'Emerson', 'Quinn', 'Riley', 'Sasha', 'Taylor', 'Morgan', 'Devon', 'Reese', 'Skyler', 'Parker', 'Hayden', 'Kendall', 'Logan', 'Marlowe']
const LAST = ['Okafor', 'Lindqvist', 'Castellano', 'Mbeki', 'Hartwell', 'Novak', 'Achterberg', 'Ferreira', 'Halloran', 'Ivanova', 'Kowalczyk', 'Delacroix', 'Nakamura', 'Ostrowski', 'Pemberton', 'Ruiz', 'Sorensen', 'Whitlock']
const ROLES: Record<SportId, string[]> = {
  NBA: ['G', 'F', 'C'], NCAAB: ['G', 'F', 'C'], NFL: ['QB', 'WR', 'EDGE'], NCAAF: ['QB', 'RB', 'LB'], MLB: ['SP', 'SS', 'CF'], NHL: ['G', 'C', 'D'],
}

export interface League {
  sport: SportDef
  teams: Team[]
  games: GameRecord[]
  ratingsBefore: Record<string, GlickoRating>[]
  ratings: Record<string, GlickoRating>
  days: number
}

const pick = <T>(rng: Rng, list: readonly T[]) => list[Math.floor(rng() * list.length)]

function shuffle<T>(rng: Rng, list: T[]) {
  for (let index = list.length - 1; index > 0; index--) {
    const other = Math.floor(rng() * (index + 1))
    ;[list[index], list[other]] = [list[other], list[index]]
  }
  return list
}

export function eloToMargin(elo: number, sport: SportDef) {
  return elo / 400 * 1.34 * sport.marginSd
}

function restDays(rng: Rng, sport: SportDef) {
  if (sport.id === 'NFL' || sport.id === 'NCAAF') return rng() < 0.12 ? 4 : rng() < 0.1 ? 13 : 6
  if (sport.id === 'MLB') return rng() < 0.82 ? 0 : 1
  const roll = rng()
  return roll < 0.2 ? 0 : roll < 0.78 ? 1 : roll < 0.94 ? 2 : 3
}

export function restEdge(sport: SportDef, homeRest: number, awayRest: number) {
  const scale = sport.id === 'NFL' || sport.id === 'NCAAF' ? 0.06 : 0.55
  const cap = (days: number) => Math.min(days, sport.id === 'NFL' || sport.id === 'NCAAF' ? 13 : 3)
  return (cap(homeRest) - cap(awayRest)) * scale * sport.marginSd / 12
}

export function travelPenalty(sport: SportDef, shift: number) {
  return Math.abs(shift) * 0.22 * sport.marginSd / 12
}

function makeRoster(rng: Rng, sport: SportId, current: boolean): Player[] {
  return [90, 48, 26].map((impact, index) => {
    const roll = rng()
    const status: InjuryStatus = !current ? 'ACTIVE' : roll < 0.09 ? 'OUT' : roll < 0.22 ? 'QUESTIONABLE' : 'ACTIVE'
    return { name: `${pick(rng, FIRST)} ${pick(rng, LAST)}`, role: ROLES[sport][index], impact: Math.round(impact * (0.7 + rng() * 0.6)), status }
  })
}

export function injuryElo(roster: readonly Player[]) {
  return roster.reduce((sum, player) => sum + player.impact * (player.status === 'OUT' ? 1 : player.status === 'QUESTIONABLE' ? 0.45 : 0), 0)
}

function abbreviation(city: string, used: Set<string>) {
  const words = city.split(' ')
  const candidates = [words.length > 1 ? (words[0][0] + words[1].slice(0, 2)) : city.slice(0, 3), city.slice(0, 3), words[0].slice(0, 2) + (words[1]?.[0] ?? city[3] ?? 'X')]
  for (const candidate of candidates) {
    const upper = candidate.toUpperCase()
    if (!used.has(upper)) { used.add(upper); return upper }
  }
  let index = 1
  while (used.has(`${city.slice(0, 2).toUpperCase()}${index}`)) index++
  used.add(`${city.slice(0, 2).toUpperCase()}${index}`)
  return `${city.slice(0, 2).toUpperCase()}${index}`
}

export function makeTeams(sport: SportDef, rng: Rng): Team[] {
  const places = shuffle(rng, [...PLACES]).slice(0, sport.teams)
  const names = shuffle(rng, [...NAMES])
  const used = new Set<string>()
  return places.map(([city, tz], index) => ({
    id: `${sport.id}-${index}`,
    sport: sport.id,
    city,
    name: names[index % names.length],
    abbr: abbreviation(city, used),
    tz,
    offense: normal(rng),
    defense: normal(rng),
    pace: normal(rng),
    roster: makeRoster(rng, sport.id, true),
  }))
}

const LOAD = 0.84
const SHARED = 0.22

function metricValue(metric: MetricDef, driver: number, marginShock: number, rng: Rng) {
  const direction = metric.higherIsBetter ? 1 : -1
  const signal = LOAD * driver + SHARED * marginShock + Math.sqrt(Math.max(1 - LOAD * LOAD - SHARED * SHARED, 0.05)) * normal(rng)
  const value = metric.base + metric.sd * direction * (metric.side === 'pace' ? driver * LOAD + normal(rng) * 0.75 : signal)
  return metric.key === 'bullpen' ? clamp(Math.round(value), 0, 220) : value
}

export interface MatchupTruth {
  meanMargin: number
  noiseSd: number
  pHome: number
  total: number
}

/** The simulator's true expected margin for a matchup, which the market sees with noise and the model has to estimate. */
export function matchupTruth(sport: SportDef, home: Team, away: Team, homeRest: number, awayRest: number, travel: number, homeInjury: number, awayInjury: number): MatchupTruth {
  const k = sport.predictability
  const delta = ((home.offense - away.defense) - (away.offense - home.defense)) / 2
  const meanMargin = sport.marginSd * k * delta + sport.homeEdge + eloToMargin(awayInjury - homeInjury, sport) + restEdge(sport, homeRest, awayRest) + travelPenalty(sport, travel)
  const noiseSd = sport.marginSd * Math.sqrt(1 - k * k)
  const pHome = 0.5 * (1 + erfApprox(meanMargin / (noiseSd * Math.SQRT2)))
  const total = sport.totalBase + sport.totalSd * 0.35 * (home.pace + away.pace) / Math.SQRT2
  return { meanMargin, noiseSd, pHome, total }
}

function erfApprox(x: number) {
  const sign = x < 0 ? -1 : 1
  const t = 1 / (1 + 0.3275911 * Math.abs(x))
  return sign * (1 - (((((1.061405429 * t - 1.453152027) * t) + 1.421413741) * t - 0.284496736) * t + 0.254829592) * t * Math.exp(-x * x))
}

function playGame(sport: SportDef, home: Team, away: Team, day: number, index: number, rng: Rng): GameRecord {
  const homeRest = restDays(rng, sport)
  const awayRest = restDays(rng, sport)
  const travel = Math.abs(home.tz - away.tz)
  const injuries = (roster: Player[]) => roster.reduce((sum, player) => sum + (rng() < 0.08 ? player.impact : 0), 0)
  const homeInjury = injuries(home.roster)
  const awayInjury = injuries(away.roster)
  const truth = matchupTruth(sport, home, away, homeRest, awayRest, travel, homeInjury, awayInjury)
  const shock = normal(rng)
  let margin = truth.meanMargin + truth.noiseSd * shock
  const total = Math.max(truth.total + sport.totalSd * 0.85 * normal(rng), Math.abs(margin) + 1)
  let homeScore = Math.max(0, Math.round((total + margin) / 2))
  let awayScore = Math.max(0, Math.round((total - margin) / 2))
  if (homeScore === awayScore) {
    if (margin === 0) margin = rng() < 0.5 ? 1 : -1
    if (margin > 0) homeScore++
    else awayScore++
  }
  if (Math.sign(homeScore - awayScore) !== Math.sign(margin)) {
    if (margin > 0) homeScore = awayScore + 1
    else awayScore = homeScore + 1
  }
  const sideShock = shock / 1.4
  const metrics: GameRecord['metrics'] = {}
  for (const metric of sport.metrics) {
    const driverFor = (team: Team, other: Team) => metric.side === 'off' ? (team.offense - other.defense) / Math.SQRT2 : metric.side === 'def' ? (team.defense - other.offense) / Math.SQRT2 : (team.pace + other.pace) / Math.SQRT2
    metrics[metric.key] = {
      home: metricValue(metric, driverFor(home, away), sideShock, rng),
      away: metricValue(metric, driverFor(away, home), -sideShock, rng),
    }
  }
  return { id: `${sport.id}-g${day}-${index}`, sport: sport.id, day, home: home.id, away: away.id, homeScore, awayScore, metrics, homeRest, awayRest, homeInjury, awayInjury, travel }
}

/** Builds a deterministic season for one sport: teams, every game so far with sport-specific box scores, and Glicko-2 ratings before each day. */
export function buildLeague(sportId: SportId, seed: number, days?: number): League {
  const sport = SPORTS[sportId]
  const rng = mulberry32(seed)
  const teams = makeTeams(sport, rng)
  const games: GameRecord[] = []
  let ratings: Record<string, GlickoRating> = Object.fromEntries(teams.map(team => [team.id, initialRating()]))
  const ratingsBefore: Record<string, GlickoRating>[] = []
  const drift = sport.gamesPlayed > 40 ? 0.035 : 0.07
  const seasonDays = days ?? sport.gamesPlayed
  for (let day = 0; day < seasonDays; day++) {
    ratingsBefore.push(ratings)
    const order = shuffle(rng, [...teams])
    const results: Record<string, GlickoResult[]> = Object.fromEntries(teams.map(team => [team.id, []]))
    for (let index = 0; index + 1 < order.length; index += 2) {
      const [home, away] = rng() < 0.5 ? [order[index], order[index + 1]] : [order[index + 1], order[index]]
      const game = playGame(sport, home, away, day, index / 2, rng)
      games.push(game)
      const homeWon = game.homeScore > game.awayScore ? 1 : 0
      results[home.id].push({ opponent: ratings[away.id], score: homeWon })
      results[away.id].push({ opponent: ratings[home.id], score: 1 - homeWon })
    }
    ratings = Object.fromEntries(teams.map(team => [team.id, updateRating(ratings[team.id], results[team.id])]))
    for (const team of teams) {
      team.offense = team.offense * 0.996 + drift * normal(rng)
      team.defense = team.defense * 0.996 + drift * normal(rng)
    }
  }
  return { sport, teams, games, ratingsBefore, ratings, days: seasonDays }
}
