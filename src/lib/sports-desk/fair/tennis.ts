import { initialRating, toElo, updateRating, type GlickoRating } from '../glicko'
import { clamp, mulberry32 } from '../math'

export type Surface = 'hard' | 'clay' | 'grass' | 'indoor'
export type Tour = 'ATP' | 'WTA'

export interface TennisPlayer { id: string; name: string; short: string }

/** One player's serving line in one match (Sackmann's columns): service points, first serves in and won, second serves won, service games, break points. */
export interface ServeLine {
  svpt: number
  firstIn: number
  firstWon: number
  secondWon: number
  svGms: number
  bpSaved: number
  bpFaced: number
  ace: number
  df: number
}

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
  /** Serve statistics when the source has them (Sackmann's files do, ESPN's scoreboard does not). */
  stats?: { p1: ServeLine; p2: ServeLine }
  source?: 'espn' | 'sackmann' | 'kalshi'
  /** Kalshi event ticker, for matchups listed from Kalshi. */
  event?: string
  /** In play: sets won, games in the current set (player 1 first), the point score and whether the decider is a ten-point match tiebreak. */
  live?: { setsWon: [number, number]; games: [number, number]; points: [string, string] | null; matchTiebreak: boolean }
}

/** A set is over at 6 games with a two-game lead, or at 7 (after 7-5 or the 7-6 tiebreak). */
const setDone = ([a, b]: [number, number]) => (Math.max(a, b) >= 6 && Math.abs(a - b) >= 2) || Math.max(a, b) >= 7

/** Sets won and the current set's games from a games-per-set line whose last set may still be in play. */
export function scoreState(sets: readonly [number, number][]): { setsWon: [number, number]; games: [number, number] } {
  const won: [number, number] = [0, 0]
  let games: [number, number] = [0, 0]
  for (const set of sets) {
    if (setDone(set)) won[set[0] > set[1] ? 0 : 1]++
    else games = [set[0], set[1]]
  }
  return { setsWon: won, games }
}

/** One key per player across sources: the full name without accents, case or punctuation. */
export const nameKey = (name: string) => name.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/[^a-z]/g, '')

function shortName(name: string) {
  const parts = name.trim().split(/\s+/)
  return parts.length > 1 ? `${parts[0][0]}. ${parts.slice(1).join(' ')}` : name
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
  const name = text(athlete.displayName, 60) || text(athlete.fullName, 60)
  return { id: nameKey(name), name, short: text(athlete.shortName, 40) || shortName(name) }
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
        // ESPN reports format.regulation.periods = 5 on every ATP match, best of three or not, so only the men's slams are best of five.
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
          bestOf: mensSlam ? 5 : 3,
          p1,
          p2,
          sets,
          winner,
          detail: text(type.shortDetail ?? type.detail, 60),
          source: 'espn',
        })
      }
    }
  }
  return out.filter(match => match.id)
}

/** Splits CSV text into rows, honouring quoted fields. */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = []
  let row: string[] = []
  let field = ''
  let quoted = false
  for (let index = 0; index < text.length; index++) {
    const char = text[index]
    if (quoted) {
      if (char === '"') {
        if (text[index + 1] === '"') { field += '"'; index++ }
        else quoted = false
      } else field += char
    } else if (char === '"') quoted = true
    else if (char === ',') { row.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[index + 1] === '\n') index++
      row.push(field)
      if (row.length > 1 || row[0] !== '') rows.push(row)
      row = []
      field = ''
    } else field += char
  }
  if (field || row.length) { row.push(field); rows.push(row) }
  return rows
}

const ROUND_DAY: Record<string, number> = { Q1: -3, Q2: -2, Q3: -1, R128: 0, R64: 1, R32: 2, R16: 3, QF: 4, SF: 5, F: 6, RR: 2, BR: 5 }
const SURFACE_WORDS: Record<string, Surface> = { hard: 'hard', clay: 'clay', grass: 'grass', carpet: 'indoor' }

/**
 * Reads one of Jeff Sackmann's match files (the data behind Tennis Abstract) or TennisMyLife's copy in the same columns. A match's date is its
 * tournament's start plus a day per round, since the files carry no match date. Walkovers are left out; retirements keep their partial sets and stats.
 */
export function parseSackmannCsv(text: string, tour: Tour): TennisMatch[] {
  const rows = parseCsv(text)
  if (rows.length < 2) return []
  const header = rows[0].map(name => name.trim())
  const column = (name: string) => header.indexOf(name)
  const at = (row: string[], name: string) => { const index = column(name); return index >= 0 ? (row[index] ?? '').trim() : '' }
  const number = (row: string[], name: string) => { const value = Number(at(row, name)); return Number.isFinite(value) ? value : NaN }
  const serve = (row: string[], prefix: 'w' | 'l'): ServeLine | null => {
    const line = { svpt: number(row, `${prefix}_svpt`), firstIn: number(row, `${prefix}_1stIn`), firstWon: number(row, `${prefix}_1stWon`), secondWon: number(row, `${prefix}_2ndWon`), svGms: number(row, `${prefix}_SvGms`), bpSaved: number(row, `${prefix}_bpSaved`), bpFaced: number(row, `${prefix}_bpFaced`), ace: number(row, `${prefix}_ace`), df: number(row, `${prefix}_df`) }
    return Object.values(line).every(Number.isFinite) && line.svpt > 0 && line.svGms > 0 ? line : null
  }
  const out: TennisMatch[] = []
  for (const row of rows.slice(1)) {
    const score = at(row, 'score')
    const winner = at(row, 'winner_name')
    const loser = at(row, 'loser_name')
    if (!winner || !loser || !score || /W\/O|walkover|unfinished|def\./i.test(score)) continue
    const sets = score.split(/\s+/).map(set => /^(\d+)-(\d+)/.exec(set)).filter((found): found is RegExpExecArray => Boolean(found)).map(found => [Number(found[1]), Number(found[2])] as [number, number])
    if (!sets.length) continue
    const day = at(row, 'tourney_date')
    if (!/^\d{8}$/.test(day)) continue
    const round = at(row, 'round')
    const start = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)))
    const when = start + ((ROUND_DAY[round] ?? 2) + 3) * 86_400_000 / 2
    const tournament = at(row, 'tourney_name')
    const named = surfaceOf(tournament)
    const listed = SURFACE_WORDS[at(row, 'surface').toLowerCase()] ?? 'hard'
    const w = serve(row, 'w')
    const l = serve(row, 'l')
    out.push({
      id: `s-${at(row, 'tourney_id')}-${at(row, 'match_num')}`,
      tour,
      tournament,
      surface: listed === 'hard' && named === 'indoor' ? 'indoor' : listed,
      round,
      date: new Date(when).toISOString(),
      at: when,
      state: 'post',
      bestOf: number(row, 'best_of') === 5 ? 5 : 3,
      p1: { id: nameKey(winner), name: winner, short: shortName(winner) },
      p2: { id: nameKey(loser), name: loser, short: shortName(loser) },
      sets,
      winner: 1,
      detail: /RET/i.test(score) ? 'Retired' : 'Final',
      ...(w && l ? { stats: { p1: w, p2: l } } : {}),
      source: 'sackmann',
    })
  }
  return out
}

/** Joins sources: a match listed by Sackmann and by ESPN (same two players within ten days) keeps Sackmann's copy, which has the serve stats. */
export function mergeMatches(primary: readonly TennisMatch[], secondary: readonly TennisMatch[]): TennisMatch[] {
  const pair = (match: TennisMatch) => [match.p1.id, match.p2.id].sort().join('|')
  const index = new Map<string, number[]>()
  for (const match of primary) index.set(pair(match), [...(index.get(pair(match)) ?? []), match.at])
  const extra = secondary.filter(match => !(index.get(pair(match)) ?? []).some(at => Math.abs(at - match.at) < 10 * 86_400_000))
  return [...new Map([...primary, ...extra].map(match => [match.id, match])).values()]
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

/** Win chance in a tiebreak played to `target` points (7, or 10 for a match tiebreak), a serving first, from a given point score. */
export function tiebreakFrom(pa: number, pb: number, a = 0, b = 0, target = 7) {
  const serverIsA = (point: number) => Math.floor((point + 1) / 2) % 2 === 0
  const fromEven = pa * (1 - pb) / (pa * (1 - pb) + (1 - pa) * pb)
  const memo = new Map<number, number>()
  const at = (x: number, y: number): number => {
    if (x >= target && x - y >= 2) return 1
    if (y >= target && y - x >= 2) return 0
    if (x >= target - 1 && y >= target - 1) {
      if (x === y) return fromEven
      const win = serverIsA(x + y) ? pa : 1 - pb
      return x > y ? win + (1 - win) * fromEven : win * fromEven
    }
    const key = x * 64 + y
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const win = serverIsA(x + y) ? pa : 1 - pb
    const value = win * at(x + 1, y) + (1 - win) * at(x, y + 1)
    memo.set(key, value)
    return value
  }
  return at(a, b)
}

/** A set to six from a game score, a serving the next game when `aServesNext` (tiebreak at 6-6). */
export function setWinFrom(pa: number, pb: number, gamesA: number, gamesB: number, aServesNext: boolean) {
  const holdA = gameWin(pa)
  const holdB = gameWin(pb)
  const memo = new Map<number, number>()
  const at = (a: number, b: number, aServes: boolean): number => {
    if ((a >= 6 && a - b >= 2) || a >= 7) return 1
    if ((b >= 6 && b - a >= 2) || b >= 7) return 0
    if (a === 6 && b === 6) return aServes ? tiebreakFrom(pa, pb) : 1 - tiebreakFrom(pb, pa)
    const key = a * 32 + b * 2 + (aServes ? 1 : 0)
    const cached = memo.get(key)
    if (cached !== undefined) return cached
    const win = aServes ? holdA : 1 - holdB
    const value = win * at(a + 1, b, !aServes) + (1 - win) * at(a, b + 1, !aServes)
    memo.set(key, value)
    return value
  }
  return at(gamesA, gamesB, aServesNext)
}

/**
 * In-play match win chance for player a: the current set from its game score (who serves next is not known, so both are averaged), then the sets
 * still needed. With `matchTiebreak` the deciding set is a ten-point tiebreak, as at most Challenger and ITF events.
 */
export function liveMatchWin(pa: number, pb: number, bestOf: 3 | 5, setsWon: [number, number], games: [number, number], matchTiebreak = false) {
  const need = bestOf === 5 ? 3 : 2
  if (setsWon[0] >= need) return 1
  if (setsWon[1] >= need) return 0
  const fullSet = (setWin(pa, pb, true) + setWin(pa, pb, false)) / 2
  const decider = matchTiebreak ? (tiebreakFrom(pa, pb, 0, 0, 10) + 1 - tiebreakFrom(pb, pa, 0, 0, 10)) / 2 : fullSet
  const rest = (a: number, b: number): number => {
    if (a >= need) return 1
    if (b >= need) return 0
    const p = a === need - 1 && b === need - 1 ? decider : fullSet
    return p * rest(a + 1, b) + (1 - p) * rest(a, b + 1)
  }
  const [a, b] = setsWon
  const deciding = a === need - 1 && b === need - 1
  const current = deciding && matchTiebreak
    ? (tiebreakFrom(pa, pb, games[0], games[1], 10) + 1 - tiebreakFrom(pb, pa, games[1], games[0], 10)) / 2
    : (setWinFrom(pa, pb, games[0], games[1], true) + setWinFrom(pa, pb, games[0], games[1], false)) / 2
  return current * rest(a + 1, b) + (1 - current) * rest(a, b + 1)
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
  /** Measured, when the source has serve stats: share of service and return points won, and of service games held and return games broken. */
  serveWon?: number
  returnWon?: number
  held?: number
  broke?: number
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
  /** Matches among the ten with serve stats, and whether hold and break above are measured rather than estimated. */
  statMatches: number
  measured: boolean
  /**
   * Opponent-adjusted share of service and return points won over the matches with stats: each match's share plus how much better than the tour
   * that opponent returns (or serves), weighted like the form and shrunk toward the tour by points / (points + 300). NaN without stats.
   */
  serveAdj: number
  returnAdj: number
}

interface PointProfile { servePts: number; serveWon: number; returnPts: number; returnWon: number }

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
  /** Every player's service and return points over the window, for opponent adjustment. */
  profiles: Record<string, PointProfile>
  /** Tour share of service points won per surface, from the data when there are enough points. */
  serveBase: Record<Surface, number>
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
  // A match without a score (Kalshi's settled results) still moves the ratings by its result; only scored matches fit the game-share scale.
  const done = matches.filter(match => match.state === 'post' && match.winner).sort((a, b) => a.at - b.at)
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
    const tempRatings = { overall, surface, counts, before, names, shareScale: 2000, k: 0, evaluated: 0, logLoss: 0, profiles: {}, serveBase: SERVE_BASE[match.tour] }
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
  const profiles: Record<string, PointProfile> = {}
  const surfacePoints = emptySurface(() => ({ points: 0, won: 0 }))
  for (const match of done) {
    if (!match.stats) continue
    const lines: [string, ServeLine, ServeLine][] = [[match.p1.id, match.stats.p1, match.stats.p2], [match.p2.id, match.stats.p2, match.stats.p1]]
    for (const [player, own, other] of lines) {
      const profile = profiles[player] ??= { servePts: 0, serveWon: 0, returnPts: 0, returnWon: 0 }
      profile.servePts += own.svpt
      profile.serveWon += own.firstWon + own.secondWon
      profile.returnPts += other.svpt
      profile.returnWon += other.svpt - other.firstWon - other.secondWon
      surfacePoints[match.surface].points += own.svpt
      surfacePoints[match.surface].won += own.firstWon + own.secondWon
    }
  }
  const tour = done[0]?.tour ?? 'ATP'
  const serveBase = Object.fromEntries((Object.keys(surfacePoints) as Surface[]).map(name => [name, surfacePoints[name].points > 20_000 ? surfacePoints[name].won / surfacePoints[name].points : SERVE_BASE[tour][name]])) as Record<Surface, number>
  const ratings: TennisRatings = { overall, surface, counts, before, names, shareScale, k: 0, evaluated: 0, logLoss: 0, profiles, serveBase }
  ratings.k = calibrateK(ratings, done)
  return ratings
}

/** A player's share of service (or return) points won over the window, shrunk toward the tour by points / (points + 300). */
function profileRate(ratings: TennisRatings, player: string, side: 'serve' | 'return', base: number) {
  const profile = ratings.profiles[player]
  const prior = side === 'serve' ? base : 1 - base
  if (!profile) return prior
  const points = side === 'serve' ? profile.servePts : profile.returnPts
  const won = side === 'serve' ? profile.serveWon : profile.returnWon
  return (won + 300 * prior) / (points + 300)
}

/** (The fit uses at most the latest 1,500 held-out matches.) The serve-point shift per Elo point that a 200-point gap needs to reach the Elo win chance in a best-of-three on hard court; the fallback when there is too little to fit. */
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
  const held = done.slice(Math.floor(done.length * 0.4)).filter(match => ratings.before[match.id]).slice(-1500)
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
  const rows: (Last10Row & { opponentId: string; servePoints: number })[] = played.map((match, rank) => {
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
    const ownLine = match.stats ? (first ? match.stats.p1 : match.stats.p2) : null
    const otherLine = match.stats ? (first ? match.stats.p2 : match.stats.p1) : null
    const measured = ownLine && otherLine ? {
      serveWon: (ownLine.firstWon + ownLine.secondWon) / ownLine.svpt,
      returnWon: 1 - (otherLine.firstWon + otherLine.secondWon) / otherLine.svpt,
      held: clamp((ownLine.svGms - (ownLine.bpFaced - ownLine.bpSaved)) / ownLine.svGms, 0, 1),
      broke: clamp((otherLine.bpFaced - otherLine.bpSaved) / otherLine.svGms, 0, 1),
    } : {}
    return {
      ...measured,
      matchId: match.id,
      date: match.date,
      tournament: match.tournament,
      surface: match.surface,
      opponent: first ? match.p2.name : match.p1.name,
      opponentElo: Math.round(opponentElo),
      opponentId: first ? match.p2.id : match.p1.id,
      servePoints: ownLine?.svpt ?? 0,
      won,
      score: match.sets.length ? match.sets.map(([a, b]) => first ? `${a}-${b}` : `${b}-${a}`).join(' ') : '—',
      gameShare: share,
      expectedShare: expected,
      residual: match.sets.length ? share - expected : 0,
      // A result without a score (Kalshi's settled markets) counts in the record but not in the game-share form.
      weight: match.sets.length ? 0.35 * Math.pow(0.65, rank) * (match.surface === surface ? 1 : 0.5) * (0.75 + 0.5 * percentile(opponentElo)) : 0,
    }
  })
  const weightSum = rows.reduce((sum, row) => sum + row.weight, 0)
  const form = weightSum > 0 ? rows.reduce((sum, row) => sum + row.weight * row.residual, 0) / weightSum : 0
  const totals = played.reduce((sum, match) => {
    const [a, b] = gamesOf(match.sets)
    return match.p1.id === player ? [sum[0] + a, sum[1] + b] : [sum[0] + b, sum[1] + a]
  }, [0, 0])
  const share = totals[0] + totals[1] > 0 ? totals[0] / (totals[0] + totals[1]) : 0.5
  const base = ratings.serveBase[surface] ?? SERVE_BASE[tour][surface]
  const split = holdBreakFromShare(share, base)
  const withStats = rows.filter(row => row.serveWon !== undefined)
  const statWeight = withStats.reduce((sum, row) => sum + row.weight, 0)
  const weighted = (pick: (row: Last10Row & { opponentId: string; servePoints: number }) => number) => statWeight > 0 ? withStats.reduce((sum, row) => sum + row.weight * pick(row), 0) / statWeight : NaN
  const points = withStats.reduce((sum, row) => sum + row.servePoints, 0)
  const shrink = points / (points + 300)
  const rawServe = weighted(row => row.serveWon! + (profileRate(ratings, row.opponentId, 'return', base) - (1 - base)))
  const rawReturn = weighted(row => row.returnWon! + (profileRate(ratings, row.opponentId, 'serve', base) - base))
  const cleanRows = rows.map(({ opponentId: _opponent, servePoints: _points, ...row }) => row)
  return {
    playerId: player,
    rows: cleanRows,
    wins: rows.filter(row => row.won).length,
    form,
    opponentElo: rows.length ? Math.round(rows.reduce((sum, row) => sum + row.opponentElo, 0) / rows.length) : 0,
    gameDiff: totals[0] - totals[1],
    holdEstimate: withStats.length ? weighted(row => row.held!) : split.hold,
    breakEstimate: withStats.length ? weighted(row => row.broke!) : split.break,
    surfaceRecord,
    statMatches: withStats.length,
    measured: withStats.length > 0,
    serveAdj: withStats.length ? base + (rawServe - base) * shrink : NaN,
    returnAdj: withStats.length ? (1 - base) + (rawReturn - (1 - base)) * shrink : NaN,
  }
}

export interface TennisPrediction {
  pA: number
  /** serve-return: half the measured last-10 serve and return points, half the ratings; rating: the ratings and game-share form alone. */
  method: 'serve-return' | 'rating'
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
 * Serve points: p = μ_surface ± k·(θ_A − θ_B)/2; when both players have serve stats in at least four of their last ten, that is averaged with the
 * Barnett–Clarke combination of their opponent-adjusted serve and return points. Then the exact best-of-3 or best-of-5 chain.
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
  const base = ratings.serveBase[match.surface] ?? SERVE_BASE[match.tour][match.surface]
  const move = clamp(ratings.k * gap / 2, -0.2, 0.2)
  const measured = lastA.statMatches >= 4 && lastB.statMatches >= 4
  // Barnett–Clarke: f_AB = μ + (S_A − μ) − (R_B − (1 − μ)), from each player's opponent-adjusted last-10 serve and return points.
  const servePoints = measured
    ? { a: base + (lastA.serveAdj - base) - (lastB.returnAdj - (1 - base)), b: base + (lastB.serveAdj - base) - (lastA.returnAdj - (1 - base)) }
    : null
  const serveA = clamp(servePoints ? 0.5 * servePoints.a + 0.5 * (base + move) : base + move, 0.3, 0.9)
  const serveB = clamp(servePoints ? 0.5 * servePoints.b + 0.5 * (base - move) : base - move, 0.3, 0.9)
  const simulation = simulateMatch(serveA, serveB, match.bestOf, 5000, seed)
  return {
    pA: matchWin(serveA, serveB, match.bestOf),
    method: measured ? 'serve-return' : 'rating',
    eloA, eloB, formEloA, formEloB,
    h2h: { wins, losses: meetings.length - wins, shift },
    serveA, serveB, simulation, lastA, lastB,
  }
}
