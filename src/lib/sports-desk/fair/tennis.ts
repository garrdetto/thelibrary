import { initialRating, toElo, updateRating, type GlickoRating } from '../glicko'
import { clamp, mulberry32 } from '../math'

export type Surface = 'hard' | 'clay' | 'grass' | 'indoor'
export type Tour = 'ATP' | 'WTA'

export interface TennisPlayer { id: string; name: string; short: string }

export interface TennisMatch {
  id: string
  tour: Tour
  tournament: string
  surface: Surface
  round: string
  date: string
  at: number
  state: 'pre' | 'in' | 'post'
  bestOf: 3 | 5
  p1: TennisPlayer
  p2: TennisPlayer
  /** Games per set, player 1 first. */
  sets: [number, number][]
  winner: 1 | 2 | null
  detail: string
}

type Loose = Record<string, unknown>
const obj = (value: unknown): Loose => value && typeof value === 'object' && !Array.isArray(value) ? value as Loose : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const text = (value: unknown, max = 80) => typeof value === 'string' ? value.slice(0, max) : typeof value === 'number' ? String(value) : ''
const num = (value: unknown) => { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0 }

const SURFACES: [RegExp, Surface][] = [
  [/roland|french open|monte.?carlo|madrid|rome|internazionali|barcelona|hamburg|kitzb|gstaad|bastad|umag|estoril|munich|geneva|lyon|rio|buenos aires|santiago|cordoba|houston|marrakech|bucharest|charleston|bogot|palermo|prague|rabat|strasbourg|parma|budapest|iasi|lausanne|clay/i, 'clay'],
  [/wimbledon|queen|halle|s-hertogenbosch|hertogenbosch|stuttgart open|mallorca|eastbourne|newport|birmingham|nottingham|bad homburg|berlin|grass/i, 'grass'],
  [/paris masters|rolex paris|atp finals|nitto|wta finals|vienna|basel|stockholm|antwerp|metz|sofia|astana|rotterdam|marseille|montpellier|dallas|davis cup|billie jean|ostrava|linz|cluj|indoor/i, 'indoor'],
]

/** Surface from the tournament's name; anything not listed is hard court, which most of the calendar is. */
export function surfaceOf(tournament: string): Surface {
  for (const [pattern, surface] of SURFACES) if (pattern.test(tournament)) return surface
  return 'hard'
}

function readPlayer(raw: Loose): TennisPlayer {
  const athlete = obj(raw.athlete)
  return {
    id: text(raw.id, 24) || text(athlete.id, 24),
    name: text(athlete.displayName, 60) || text(athlete.fullName, 60),
    short: text(athlete.shortName, 40) || text(athlete.displayName, 40),
  }
}

/** Reads one ESPN tennis scoreboard (tournaments, each with groupings of matches) into singles matches; doubles are left out. */
export function parseTennisScoreboard(raw: unknown, tour: Tour): TennisMatch[] {
  const out: TennisMatch[] = []
  for (const item of list(obj(raw).events)) {
    const event = obj(item)
    const tournament = text(event.name ?? event.shortName, 80)
    const groupings = list(event.groupings).length ? list(event.groupings).map(obj) : [{ grouping: { slug: 'singles' }, competitions: event.competitions }]
    for (const grouping of groupings) {
      const slug = `${text(obj(grouping.grouping).slug, 40)} ${text(obj(grouping.grouping).displayName, 40)}`.toLowerCase()
      if (slug.includes('doubles')) continue
      for (const entry of list(grouping.competitions)) {
        const competition = obj(entry)
        const competitors = list(competition.competitors).map(obj)
        if (competitors.length !== 2 || competitors.some(competitor => Array.isArray(obj(competitor).roster))) continue
        const ordered = [...competitors].sort((a, b) => num(a.order) - num(b.order))
        const p1 = readPlayer(ordered[0])
        const p2 = readPlayer(ordered[1])
        if (!p1.id || !p2.id || !p1.name || !p2.name) continue
        const status = obj(competition.status)
        const type = obj(status.type)
        const state = (['pre', 'in', 'post'] as const).find(value => value === type.state) ?? 'pre'
        const lines = ordered.map(competitor => list(competitor.linescores).map(set => num(obj(set).value)))
        const sets: [number, number][] = lines[0].map((games, index) => [games, lines[1][index] ?? 0])
        const winner = ordered[0].winner === true ? 1 : ordered[1].winner === true ? 2 : null
        const date = text(competition.date ?? competition.startDate ?? event.date, 40)
        const periods = num(obj(obj(competition.format).regulation).periods)
        const mensSlam = tour === 'ATP' && /australian open|roland|french open|wimbledon|us open/i.test(tournament)
        out.push({
          id: text(competition.id, 24),
          tour,
          tournament,
          surface: surfaceOf(tournament),
          round: text(obj(competition.round).displayName ?? obj(competition.type).text, 40),
          date,
          at: Date.parse(date) || 0,
          state,
          bestOf: periods === 5 || (periods !== 3 && mensSlam) ? 5 : 3,
          p1,
          p2,
          sets,
          winner,
          detail: text(type.shortDetail ?? type.detail, 60),
        })
      }
    }
  }
  return out.filter(match => match.id)
}

// ---- Point-level match model (exact) ------------------------------------------------------------

/** Probability the server holds when winning each point with probability p: p⁴(1 + 4q + 10q²) + 20p³q³·p²/(1 − 2pq). */
export function gameWin(p: number) {
  const q = 1 - p
  return p ** 4 * (1 + 4 * q + 10 * q * q) + 20 * p ** 3 * q ** 3 * (p * p / (1 - 2 * p * q))
}

/** Seven-point tiebreak, a serving first; a then b win points on their own serve with pa and pb. */
export function tiebreakWin(pa: number, pb: number) {
  const serverIsA = (point: number) => Math.floor((point + 1) / 2) % 2 === 0
  const memo = new Map<number, number>()
  const fromEven = pa * (1 - pb) / (pa * (1 - pb) + (1 - pa) * pb)
  const at = (a: number, b: number): number => {
    if (a >= 7 && a - b >= 2) return 1
    if (b >= 7 && b - a >= 2) return 0
    if (a >= 6 && b >= 6) {
      if (a === b) return fromEven
      const win = serverIsA(a + b) ? pa : 1 - pb
      return a > b ? win + (1 - win) * fromEven : win * fromEven
    }
    const key = a * 32 + b
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const win = serverIsA(a + b) ? pa : 1 - pb
    const value = win * at(a + 1, b) + (1 - win) * at(a, b + 1)
    memo.set(key, value)
    return value
  }
  return at(0, 0)
}

/** A set to six games (win by two, tiebreak at 6-6); a serves the first game. */
export function setWin(pa: number, pb: number, aServesFirst = true) {
  const holdA = gameWin(pa)
  const holdB = gameWin(pb)
  const tiebreak = aServesFirst ? tiebreakWin(pa, pb) : 1 - tiebreakWin(pb, pa)
  const memo = new Map<number, number>()
  const at = (a: number, b: number): number => {
    if ((a >= 6 && a - b >= 2) || a === 7) return 1
    if ((b >= 6 && b - a >= 2) || b === 7) return 0
    if (a === 6 && b === 6) return tiebreak
    const key = a * 16 + b
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const aServing = ((a + b) % 2 === 0) === aServesFirst
    const win = aServing ? holdA : 1 - holdB
    const value = win * at(a + 1, b) + (1 - win) * at(a, b + 1)
    memo.set(key, value)
    return value
  }
  return at(0, 0)
}

export function matchWin(pa: number, pb: number, bestOf: 3 | 5 = 3) {
  const set = (setWin(pa, pb, true) + setWin(pa, pb, false)) / 2
  const need = bestOf === 5 ? 3 : 2
  const memo = new Map<number, number>()
  const at = (a: number, b: number): number => {
    if (a === need) return 1
    if (b === need) return 0
    const key = a * 8 + b
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const value = set * at(a + 1, b) + (1 - set) * at(a, b + 1)
    memo.set(key, value)
    return value
  }
  return at(0, 0)
}

export interface MatchSimulation {
  pA: number
  setScores: { score: string; share: number }[]
  gamesMean: number
  /** Sorted total games per simulated match, for games over/under lines. */
  games: Float64Array
}

/** Game-by-game Monte Carlo of the match, for the set-score distribution and total games. */
export function simulateMatch(pa: number, pb: number, bestOf: 3 | 5, trials = 5000, seed = 1): MatchSimulation {
  const rng = mulberry32(seed)
  const holdA = gameWin(pa)
  const holdB = gameWin(pb)
  const tiebreakA = tiebreakWin(pa, pb)
  const tiebreakB = 1 - tiebreakWin(pb, pa)
  const need = bestOf === 5 ? 3 : 2
  const scores = new Map<string, number>()
  const games = new Float64Array(trials)
  let wins = 0
  for (let trial = 0; trial < trials; trial++) {
    let setsA = 0
    let setsB = 0
    let total = 0
    let aServes = rng() < 0.5
    while (setsA < need && setsB < need) {
      let a = 0
      let b = 0
      const firstA = aServes
      for (;;) {
        if (a === 6 && b === 6) {
          if (rng() < (firstA ? tiebreakA : tiebreakB)) a++
          else b++
          total++
          break
        }
        const win = aServes ? holdA : 1 - holdB
        if (rng() < win) a++
        else b++
        total++
        aServes = !aServes
        if ((a >= 6 && a - b >= 2) || a === 7 || (b >= 6 && b - a >= 2) || b === 7) break
      }
      if (a > b) setsA++
      else setsB++
    }
    if (setsA > setsB) wins++
    const key = `${setsA}-${setsB}`
    scores.set(key, (scores.get(key) ?? 0) + 1)
    games[trial] = total
  }
  games.sort()
  const gamesMean = games.reduce((sum, value) => sum + value, 0) / trials
  return { pA: wins / trials, setScores: [...scores.entries()].map(([score, hits]) => ({ score, share: hits / trials })).sort((x, y) => y.share - x.share), gamesMean, games }
}

/** Typical share of service points won on each surface, by tour. */
export const SERVE_BASE: Record<Tour, Record<Surface, number>> = {
  ATP: { hard: 0.64, clay: 0.62, grass: 0.67, indoor: 0.655 },
  WTA: { hard: 0.565, clay: 0.555, grass: 0.575, indoor: 0.57 },
}

// ---- Ratings and last-10 analysis --------------------------------------------------------------

export interface Last10Row {
  matchId: string
  date: string
  tournament: string
  surface: Surface
  opponent: string
  opponentElo: number
  won: boolean
  score: string
  gameShare: number
  expectedShare: number
  residual: number
  weight: number
}

export interface Last10 {
  playerId: string
  rows: Last10Row[]
  wins: number
  form: number
  opponentElo: number
  gameDiff: number
  /** Estimated from game share by splitting the edge evenly between serve and return; ESPN has no serve stats. */
  holdEstimate: number
  breakEstimate: number
  surfaceRecord: Record<Surface, [number, number]>
}

export interface TennisRatings {
  overall: Record<string, GlickoRating>
  surface: Record<string, Record<Surface, GlickoRating>>
  counts: Record<string, Record<Surface, number>>
  /** Pre-match Elo of both players, by match id. */
  before: Record<string, [number, number]>
  names: Record<string, string>
  /** ĝ(d) = 1 / (1 + 10^(−d / scale)) is the expected share of games for an Elo gap d. */
  shareScale: number
  /** Serve-point shift per Elo point, fitted on held-out matches. */
  k: number
  evaluated: number
  logLoss: number
}

const emptySurface = <T>(make: () => T): Record<Surface, T> => ({ hard: make(), clay: make(), grass: make(), indoor: make() })
const gamesOf = (sets: readonly [number, number][]) => sets.reduce((sum, [a, b]) => [sum[0] + a, sum[1] + b], [0, 0])

export function expectedShare(eloGap: number, scale: number) {
  return 1 / (1 + Math.pow(10, -eloGap / scale))
}

export function blendedElo(ratings: TennisRatings, player: string, surface: Surface) {
  const overall = toElo(ratings.overall[player] ?? initialRating())
  const played = ratings.counts[player]?.[surface] ?? 0
  const onSurface = ratings.surface[player]?.[surface]
  if (!onSurface || !played) return overall
  const weight = played / (played + 8)
  return overall * (1 - weight) + toElo(onSurface) * weight
}

/** Glicko-2 per player overall and per surface, updated match by match in date order, then the game-share scale and the serve-point factor k fitted on the later 60% of matches. */
export function rateTennis(matches: readonly TennisMatch[]): TennisRatings {
  const done = matches.filter(match => match.state === 'post' && match.winner && match.sets.length).sort((a, b) => a.at - b.at)
  const overall: Record<string, GlickoRating> = {}
  const surface: Record<string, Record<Surface, GlickoRating>> = {}
  const counts: Record<string, Record<Surface, number>> = {}
  const before: Record<string, [number, number]> = {}
  const names: Record<string, string> = {}
  const shares: { gap: number; share: number }[] = []
  for (const match of done) {
    const a = match.p1.id
    const b = match.p2.id
    names[a] = match.p1.name
    names[b] = match.p2.name
    overall[a] ??= initialRating()
    overall[b] ??= initialRating()
    surface[a] ??= emptySurface(initialRating)
    surface[b] ??= emptySurface(initialRating)
    counts[a] ??= emptySurface(() => 0)
    counts[b] ??= emptySurface(() => 0)
    const tempRatings = { overall, surface, counts, before, names, shareScale: 2000, k: 0, evaluated: 0, logLoss: 0 }
    const eloA = blendedElo(tempRatings, a, match.surface)
    const eloB = blendedElo(tempRatings, b, match.surface)
    before[match.id] = [eloA, eloB]
    const [gamesA, gamesB] = gamesOf(match.sets)
    if (gamesA + gamesB > 0) shares.push({ gap: eloA - eloB, share: gamesA / (gamesA + gamesB) })
    const score = match.winner === 1 ? 1 : 0
    const nextA = updateRating(overall[a], [{ opponent: overall[b], score }])
    const nextB = updateRating(overall[b], [{ opponent: overall[a], score: 1 - score }])
    const surfaceA = updateRating(surface[a][match.surface], [{ opponent: surface[b][match.surface], score }])
    const surfaceB = updateRating(surface[b][match.surface], [{ opponent: surface[a][match.surface], score: 1 - score }])
    overall[a] = nextA
    overall[b] = nextB
    surface[a] = { ...surface[a], [match.surface]: surfaceA }
    surface[b] = { ...surface[b], [match.surface]: surfaceB }
    counts[a][match.surface]++
    counts[b][match.surface]++
  }
  let shareScale = 2000
  let bestError = Infinity
  for (let scale = 600; scale <= 6000; scale += 100) {
    let error = 0
    for (const item of shares) error += (item.share - expectedShare(item.gap, scale)) ** 2
    if (error < bestError) { bestError = error; shareScale = scale }
  }
  const ratings: TennisRatings = { overall, surface, counts, before, names, shareScale, k: 0, evaluated: 0, logLoss: 0 }
  ratings.k = calibrateK(ratings, done)
  return ratings
}

/** The serve-point shift per Elo point that a 200-point gap needs to reach the Elo win chance in a best-of-three on hard court; the fallback when there is too little to fit. */
function anchorK(tour: Tour) {
  const target = 1 / (1 + Math.pow(10, -200 / 400))
  let low = 0
  let high = 0.002
  for (let step = 0; step < 40; step++) {
    const middle = (low + high) / 2
    const base = SERVE_BASE[tour].hard
    if (matchWin(base + middle * 100, base - middle * 100, 3) < target) low = middle
    else high = middle
  }
  return (low + high) / 2
}

function calibrateK(ratings: TennisRatings, done: readonly TennisMatch[]) {
  const held = done.slice(Math.floor(done.length * 0.4)).filter(match => ratings.before[match.id])
  if (held.length < 100) return anchorK(done[0]?.tour ?? 'ATP')
  let best = { k: anchorK(held[0].tour), loss: Infinity }
  for (let k = 0.0001; k <= 0.0016; k += 0.0001) {
    let loss = 0
    for (const match of held) {
      const [eloA, eloB] = ratings.before[match.id]
      const base = SERVE_BASE[match.tour][match.surface]
      const shift = clamp(k * (eloA - eloB) / 2, -0.2, 0.2)
      const p = clamp(matchWin(base + shift, base - shift, match.bestOf), 0.001, 0.999)
      loss -= match.winner === 1 ? Math.log(p) : Math.log(1 - p)
    }
    loss /= held.length
    if (loss < best.loss) best = { k, loss }
  }
  ratings.evaluated = held.length
  ratings.logLoss = best.loss
  return best.k
}

/** Hold and break chances that reproduce a game share when the edge over the tour is split evenly between serve and return. */
export function holdBreakFromShare(share: number, base: number) {
  let low = -0.3
  let high = 0.3
  for (let step = 0; step < 40; step++) {
    const delta = (low + high) / 2
    const value = (gameWin(clamp(base + delta / 2, 0.01, 0.99)) + 1 - gameWin(clamp(base - delta / 2, 0.01, 0.99))) / 2
    if (value < share) low = delta
    else high = delta
  }
  const delta = (low + high) / 2
  return { hold: gameWin(clamp(base + delta / 2, 0.01, 0.99)), break: 1 - gameWin(clamp(base - delta / 2, 0.01, 0.99)) }
}

/**
 * A player's last ten finished matches before `now`: for each, r = g − ĝ(Elo − opponent Elo) with g the share of games won and both Elos taken before
 * that match. Form F = Σwr / Σw with w = 0.35 · 0.65^(age rank) × (1 on this surface, 0.5 elsewhere) × (0.75 + 0.5 × opponent quality), where opponent
 * quality is the opponent's Elo percentile among everyone rated.
 */
export function lastTen(ratings: TennisRatings, matches: readonly TennisMatch[], player: string, surface: Surface, tour: Tour, now: number): Last10 {
  const played = matches.filter(match => match.state === 'post' && match.winner && match.at < now && (match.p1.id === player || match.p2.id === player)).sort((a, b) => b.at - a.at).slice(0, 10)
  const all = Object.keys(ratings.overall).map(id => toElo(ratings.overall[id])).sort((a, b) => a - b)
  const percentile = (elo: number) => all.length ? all.filter(value => value <= elo).length / all.length : 0.5
  const surfaceRecord = emptySurface<[number, number]>(() => [0, 0])
  const rows: Last10Row[] = played.map((match, rank) => {
    const first = match.p1.id === player
    const [eloA, eloB] = ratings.before[match.id] ?? [1500, 1500]
    const own = first ? eloA : eloB
    const opponentElo = first ? eloB : eloA
    const [gamesA, gamesB] = gamesOf(match.sets)
    const mine = first ? gamesA : gamesB
    const theirs = first ? gamesB : gamesA
    const share = mine + theirs > 0 ? mine / (mine + theirs) : 0.5
    const expected = expectedShare(own - opponentElo, ratings.shareScale)
    const won = (match.winner === 1) === first
    surfaceRecord[match.surface][won ? 0 : 1]++
    return {
      matchId: match.id,
      date: match.date,
      tournament: match.tournament,
      surface: match.surface,
      opponent: first ? match.p2.name : match.p1.name,
      opponentElo: Math.round(opponentElo),
      won,
      score: match.sets.map(([a, b]) => first ? `${a}-${b}` : `${b}-${a}`).join(' '),
      gameShare: share,
      expectedShare: expected,
      residual: share - expected,
      weight: 0.35 * Math.pow(0.65, rank) * (match.surface === surface ? 1 : 0.5) * (0.75 + 0.5 * percentile(opponentElo)),
    }
  })
  const weightSum = rows.reduce((sum, row) => sum + row.weight, 0)
  const form = weightSum > 0 ? rows.reduce((sum, row) => sum + row.weight * row.residual, 0) / weightSum : 0
  const totals = played.reduce((sum, match) => {
    const [a, b] = gamesOf(match.sets)
    return match.p1.id === player ? [sum[0] + a, sum[1] + b] : [sum[0] + b, sum[1] + a]
  }, [0, 0])
  const share = totals[0] + totals[1] > 0 ? totals[0] / (totals[0] + totals[1]) : 0.5
  const split = holdBreakFromShare(share, SERVE_BASE[tour][surface])
  return {
    playerId: player,
    rows,
    wins: rows.filter(row => row.won).length,
    form,
    opponentElo: rows.length ? Math.round(rows.reduce((sum, row) => sum + row.opponentElo, 0) / rows.length) : 0,
    gameDiff: totals[0] - totals[1],
    holdEstimate: split.hold,
    breakEstimate: split.break,
    surfaceRecord,
  }
}

export interface TennisPrediction {
  pA: number
  eloA: number
  eloB: number
  formEloA: number
  formEloB: number
  h2h: { wins: number; losses: number; shift: number }
  serveA: number
  serveB: number
  simulation: MatchSimulation
  lastA: Last10
  lastB: Last10
}

/**
 * θ = surface-blended Elo + form in Elo (F × 2·scale / ln 10, half the slope of ĝ at zero), plus a head-to-head shift of 200·(wins − expected)/(n + 5).
 * Serve points: p = μ_surface ± k·(θ_A − θ_B)/2, then the exact best-of-3 or best-of-5 chain.
 */
export function predictTennis(ratings: TennisRatings, matches: readonly TennisMatch[], match: TennisMatch, now: number, seed = 1): TennisPrediction {
  const a = match.p1.id
  const b = match.p2.id
  const eloA = blendedElo(ratings, a, match.surface)
  const eloB = blendedElo(ratings, b, match.surface)
  const lastA = lastTen(ratings, matches, a, match.surface, match.tour, now)
  const lastB = lastTen(ratings, matches, b, match.surface, match.tour, now)
  const toElo = (form: number) => form * 2 * ratings.shareScale / Math.LN10
  const formEloA = toElo(lastA.form)
  const formEloB = toElo(lastB.form)
  const meetings = matches.filter(item => item.state === 'post' && item.winner && item.at < now && ((item.p1.id === a && item.p2.id === b) || (item.p1.id === b && item.p2.id === a)))
  const wins = meetings.filter(item => (item.winner === 1) === (item.p1.id === a)).length
  const expectedWins = meetings.reduce((sum, item) => {
    const [first, second] = ratings.before[item.id] ?? [1500, 1500]
    const own = item.p1.id === a ? first - second : second - first
    return sum + 1 / (1 + Math.pow(10, -own / 400))
  }, 0)
  const shift = meetings.length ? 200 * (wins - expectedWins) / (meetings.length + 5) : 0
  const gap = (eloA + formEloA) - (eloB + formEloB) + shift
  const base = SERVE_BASE[match.tour][match.surface]
  const move = clamp(ratings.k * gap / 2, -0.2, 0.2)
  const serveA = base + move
  const serveB = base - move
  const simulation = simulateMatch(serveA, serveB, match.bestOf, 5000, seed)
  return {
    pA: matchWin(serveA, serveB, match.bestOf),
    eloA, eloB, formEloA, formEloB,
    h2h: { wins, losses: meetings.length - wins, shift },
    serveA, serveB, simulation, lastA, lastB,
  }
}
