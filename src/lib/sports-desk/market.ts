import { buildSportBook, liveProbability, predict, withContext, type SportBook } from './engine'
import { injuryElo, matchupTruth } from './league'
import { clamp, hashSeed, mulberry32, normal, normalCdf, type Rng } from './math'
import { asksFor, bestBid, costPerContract, fillForStake, kellyFraction, netEdge, sizeStake } from './orderbook'
import { SPORTS, SPORT_IDS, totalSeconds } from './sports'
import type { BookLevel, Leg, LegSide, LiveState, Matchup, OrderBook, Probability, SportDef, SportId, Team } from './types'

export interface Truth {
  meanMargin: number
  noiseSd: number
  total: number
  marketError: number
  marketBias: number
}

export interface DeskState {
  seed: number
  tick: number
  now: number
  books: Record<SportId, SportBook>
  matchups: Matchup[]
  pregame: Record<string, Probability>
  truth: Record<string, Truth>
  serial: number
}

const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']
export const TICK_MS = 1500

function poisson(rng: Rng, lambda: number) {
  if (lambda <= 0) return 0
  if (lambda > 30) return Math.max(0, Math.round(lambda + Math.sqrt(lambda) * normal(rng)))
  const limit = Math.exp(-lambda)
  let k = 0
  let p = 1
  do { k++; p *= rng() } while (p > limit)
  return k - 1
}

function scoreBurst(sport: SportDef, rng: Rng, expected: number) {
  if (sport.id === 'NFL' || sport.id === 'NCAAF') {
    let points = 0
    const drives = poisson(rng, expected / 5.9)
    for (let index = 0; index < drives; index++) points += rng() < 0.72 ? 7 : 3
    return points
  }
  if (sport.id === 'NBA' || sport.id === 'NCAAB') {
    const baskets = poisson(rng, expected / 2.15)
    let points = 0
    for (let index = 0; index < baskets; index++) points += rng() < 0.36 ? 3 : 2
    return points + (rng() < expected * 0.04 ? 1 : 0)
  }
  return poisson(rng, expected)
}

function periodOf(sport: SportDef, elapsed: number) {
  return clamp(Math.floor(elapsed / sport.periodSeconds), 0, sport.periods - 1)
}

/** Spreads a score already on the board across the periods played so far, for a matchup that is listed mid-way. */
function spreadScore(score: number, periods: number, rng: Rng, unit: number) {
  const lines = Array.from({ length: periods }, () => 0)
  let left = score
  while (left > 0) {
    const chunk = left >= unit ? unit : left
    lines[Math.floor(rng() * periods)] += chunk
    left -= chunk
  }
  return lines
}

/** Adds this tick's scoring to the period it happened in. */
function addToLines(lines: number[], period: number, points: number) {
  const next = [...lines]
  while (next.length <= period) next.push(0)
  next[period] += points
  return next
}

/** True live home win probability from the simulator's own margin process. */
export function trueLiveProbability(truth: Truth, live: LiveState) {
  const remaining = clamp(1 - live.elapsed / live.total, 0, 1)
  const margin = live.homeScore - live.awayScore
  if (remaining <= 1e-6) return margin > 0 ? 1 : margin < 0 ? 0 : 0.5
  return normalCdf((margin + truth.meanMargin * remaining) / (truth.noiseSd * Math.sqrt(remaining)))
}

function buildBook(sport: SportDef, mid: number, rng: Rng, previous?: OrderBook): OrderBook {
  const cents = clamp(Math.round(mid * 100), 3, 97)
  const college = sport.id === 'NCAAB' || sport.id === 'NCAAF'
  const spread = 1 + (rng() < 0.45 ? 1 : 0) + (college && rng() < 0.6 ? 1 : 0)
  const yesTop = clamp(cents - Math.floor(spread / 2), 1, 97)
  const noTop = clamp(100 - (yesTop + spread), 1, 97)
  const keep = (list: BookLevel[] | undefined, price: number) => list?.find(level => Math.abs(level.price - price) < 1e-6)?.size
  const ladder = (top: number, old?: BookLevel[]) => {
    const levels: BookLevel[] = []
    let price = top
    for (let level = 0; level < 9 && price >= 1; level++) {
      const fresh = Math.round(380 * sport.bookDepth * Math.exp(0.6 * normal(rng)) * (level === 0 ? 0.35 : 1 + level * 0.28))
      const prior = keep(old, price / 100)
      levels.push({ price: price / 100, size: Math.max(5, prior ? Math.round(prior * 0.72 + fresh * 0.28) : fresh) })
      price -= rng() < 0.18 ? 2 : 1
    }
    return levels.sort((a, b) => a.price - b.price)
  }
  return { yes: ladder(yesTop, previous?.yes), no: ladder(noTop, previous?.no) }
}

function tickerFor(sport: SportId, home: string, away: string, now: number) {
  const date = new Date(now)
  const stamp = `${String(date.getUTCFullYear()).slice(2)}${MONTHS[date.getUTCMonth()]}${String(date.getUTCDate()).padStart(2, '0')}`
  return `SIM${sport}-${stamp}${away.replace(/[^A-Z0-9]/g, '')}${home.replace(/[^A-Z0-9]/g, '')}`
}

export function buildBooks(seed: number) {
  return Object.fromEntries(SPORT_IDS.map(id => [id, buildSportBook(id, hashSeed(`${seed}:${id}`))])) as Record<SportId, SportBook>
}

function restFor(sportId: SportId, rng: Rng) {
  if (sportId === 'NFL' || sportId === 'NCAAF') return rng() < 0.15 ? 4 : 6
  if (sportId === 'MLB') return rng() < 0.8 ? 0 : 1
  return Math.floor(rng() * 3.4)
}

function addMatchup(state: Pick<DeskState, 'books' | 'pregame' | 'truth'>, sportId: SportId, home: Team, away: Team, id: string, now: number, rng: Rng, liveChance: number): Matchup {
  const book = state.books[sportId]
  const sport = SPORTS[sportId]
  const homeRest = restFor(sportId, rng)
  const awayRest = restFor(sportId, rng)
  const travel = Math.abs(home.tz - away.tz)
  const real = matchupTruth(sport, home, away, homeRest, awayRest, travel, injuryElo(home.roster), injuryElo(away.roster))
  const total = totalSeconds(sport)
  const homeForm = withContext(book, home.id, homeRest)
  const awayForm = withContext(book, away.id, awayRest)
  const ratings = book.index.league.ratings
  state.pregame[id] = predict(book.model, sport, homeForm, awayForm, { travel, homeRating: ratings[home.id], awayRating: ratings[away.id] })
  const marketBias = 0.045 * normal(rng)
  state.truth[id] = { meanMargin: real.meanMargin, noiseSd: real.noiseSd, total: real.total, marketError: marketBias, marketBias }
  let live: LiveState | null = null
  let startsAt = now + Math.round((2 + rng() * 40) * 60_000)
  if (rng() < liveChance) {
    const elapsed = Math.round(total * (0.08 + rng() * 0.7))
    const share = elapsed / total
    const homeScore = scoreBurst(sport, rng, (real.total + real.meanMargin) / 2 * share)
    const awayScore = scoreBurst(sport, rng, (real.total - real.meanMargin) / 2 * share)
    const played = periodOf(sport, elapsed) + 1
    const lineRng = mulberry32(hashSeed(`lines:${id}`))
    const unit = sport.id === 'NFL' || sport.id === 'NCAAF' ? 7 : sport.id === 'NBA' || sport.id === 'NCAAB' ? 2 : 1
    live = {
      homeScore,
      awayScore,
      elapsed,
      total,
      possession: sport.id === 'MLB' || sport.id === 'NHL' ? null : rng() < 0.5 ? 'home' : 'away',
      pace: clamp(1 + 0.12 * normal(rng), 0.75, 1.3),
      lines: { home: spreadScore(homeScore, played, lineRng, unit), away: spreadScore(awayScore, played, lineRng, unit) },
    }
    startsAt = now - Math.round(elapsed / sport.simSecondsPerTick * TICK_MS)
  }
  const fair = live ? trueLiveProbability(state.truth[id], live) : real.pHome
  const mid = clamp(fair + state.truth[id].marketError, 0.03, 0.97)
  return {
    id,
    ticker: tickerFor(sportId, home.abbr, away.abbr, startsAt),
    sport: sportId,
    home: home.id,
    away: away.id,
    startsAt,
    state: live ? 'LIVE' : 'PRE',
    live,
    homeRest,
    awayRest,
    travelShift: travel,
    book: buildBook(sport, mid, rng),
    volume: Math.round(2000 + rng() * 60000 * sport.bookDepth),
    lastYes: Math.round(mid * 100) / 100,
    trueHome: fair,
    result: null,
  }
}

function pairings(teams: readonly Team[], busy: Set<string>, rng: Rng) {
  return teams.filter(team => !busy.has(team.id)).map(team => ({ team, key: rng() })).sort((a, b) => a.key - b.key).map(item => item.team)
}

/** Today's slate for every sport: matchups, some already in play, each with a model posterior and a simulated Kalshi-style order book. */
export function createDesk(seed: number, now: number, books = buildBooks(seed)): DeskState {
  const rng = mulberry32(hashSeed(`slate:${seed}`))
  const state = { books, pregame: {} as Record<string, Probability>, truth: {} as Record<string, Truth> }
  const matchups: Matchup[] = []
  for (const sportId of SPORT_IDS) {
    const order = pairings(books[sportId].index.league.teams, new Set(), rng)
    for (let index = 0; index < SPORTS[sportId].slate && index * 2 + 1 < order.length; index++) {
      matchups.push(addMatchup(state, sportId, order[index * 2], order[index * 2 + 1], `${sportId}-${index}`, now, rng, 0.38))
    }
  }
  return { seed, tick: 0, now, books, matchups, pregame: state.pregame, truth: state.truth, serial: matchups.length }
}

/** Keeps every sport's board full: when matchups finish, new ones are listed a few minutes out, and long-finished ones fall off after settling. */
function replenish(state: DeskState, rng: Rng): DeskState {
  let serial = state.serial
  const pregame = { ...state.pregame }
  const truth = { ...state.truth }
  const kept = state.matchups.filter(matchup => matchup.state !== 'FINAL' || state.now - (matchup.finishedAt ?? state.now) < 15 * 60_000)
  const added: Matchup[] = []
  for (const sportId of SPORT_IDS) {
    const open = kept.filter(matchup => matchup.sport === sportId && matchup.state !== 'FINAL')
    const missing = SPORTS[sportId].slate - open.length
    if (missing <= 0) continue
    const busy = new Set(open.flatMap(matchup => [matchup.home, matchup.away]))
    const order = pairings(state.books[sportId].index.league.teams, busy, rng)
    for (let index = 0; index < missing && index * 2 + 1 < order.length; index++) {
      added.push(addMatchup({ books: state.books, pregame, truth }, sportId, order[index * 2], order[index * 2 + 1], `${sportId}-${serial++}`, state.now, rng, 0))
    }
  }
  if (!added.length && kept.length === state.matchups.length) return state
  return { ...state, matchups: [...kept, ...added], pregame, truth, serial }
}

/** One market tick: clocks run, scores change, matchups start and finish, and every book re-quotes around its fair price plus a slowly mean-reverting market error. */
export function tickDesk(state: DeskState, now: number): DeskState {
  const tick = state.tick + 1
  const rng = mulberry32(hashSeed(`tick:${state.seed}:${tick}`))
  const truth = { ...state.truth }
  const matchups = state.matchups.map(matchup => {
    if (matchup.state === 'FINAL') return matchup
    const sport = SPORTS[matchup.sport]
    const real = truth[matchup.id]
    const decay = matchup.state === 'LIVE' ? 0.9 : 0.97
    const target = matchup.state === 'LIVE' ? real.marketBias * 0.4 : real.marketBias
    truth[matchup.id] = { ...real, marketError: real.marketError * decay + target * (1 - decay) + 0.004 * normal(rng) }
    let phase: Matchup['state'] = matchup.state
    let live = matchup.live
    let result = matchup.result
    if (phase === 'PRE' && now >= matchup.startsAt) {
      phase = 'LIVE'
      live = { homeScore: 0, awayScore: 0, elapsed: 0, total: totalSeconds(sport), possession: sport.id === 'MLB' || sport.id === 'NHL' ? null : 'home', pace: clamp(1 + 0.1 * normal(rng), 0.8, 1.25), lines: { home: [0], away: [0] } }
    }
    if (phase === 'LIVE' && live) {
      const step = Math.min(sport.simSecondsPerTick, live.total - live.elapsed)
      const share = step / live.total
      const homeScored = scoreBurst(sport, rng, (real.total + real.meanMargin) / 2 * share * live.pace)
      const awayScored = scoreBurst(sport, rng, (real.total - real.meanMargin) / 2 * share * live.pace)
      const possession = live.possession === null ? null : rng() < 0.35 ? (live.possession === 'home' ? 'away' : 'home') : live.possession
      const period = periodOf(sport, live.elapsed)
      const lines = live.lines ?? { home: [], away: [] }
      const nextLines = { home: addToLines(lines.home, period, homeScored), away: addToLines(lines.away, period, awayScored) }
      const elapsed = live.elapsed + step
      if (elapsed < live.total) {
        const upcoming = periodOf(sport, elapsed)
        while (nextLines.home.length <= upcoming) nextLines.home.push(0)
        while (nextLines.away.length <= upcoming) nextLines.away.push(0)
      }
      live = { ...live, homeScore: live.homeScore + homeScored, awayScore: live.awayScore + awayScored, elapsed, possession, lines: nextLines }
      if (live.elapsed >= live.total) {
        if (live.homeScore === live.awayScore) {
          const last = sport.periods - 1
          if (rng() < normalCdf(real.meanMargin / real.noiseSd)) live = { ...live, homeScore: live.homeScore + 1, lines: { ...nextLines, home: addToLines(nextLines.home, last, 1) } }
          else live = { ...live, awayScore: live.awayScore + 1, lines: { ...nextLines, away: addToLines(nextLines.away, last, 1) } }
        }
        phase = 'FINAL'
        result = live.homeScore > live.awayScore ? 'home' : 'away'
      }
    }
    const fair = phase === 'FINAL' ? (result === 'home' ? 1 : 0) : live ? trueLiveProbability(truth[matchup.id], live) : normalCdf(real.meanMargin / real.noiseSd)
    const book = phase === 'FINAL' ? { yes: [], no: [] } : buildBook(sport, clamp(fair + truth[matchup.id].marketError, 0.03, 0.97), rng, matchup.book)
    const traded = phase === 'FINAL' ? 0 : poisson(rng, 6 * sport.bookDepth) * Math.round(5 + rng() * 40)
    const lastYes = traded && book.yes.length ? (rng() < 0.5 ? book.yes[book.yes.length - 1].price : Math.round((1 - book.no[book.no.length - 1].price) * 100) / 100) : matchup.lastYes
    const finishedAt = phase === 'FINAL' ? matchup.finishedAt ?? now : undefined
    return { ...matchup, state: phase, live, result, book, trueHome: fair, volume: matchup.volume + traded, lastYes: phase === 'FINAL' ? (result === 'home' ? 1 : 0) : lastYes, finishedAt }
  })
  return replenish({ ...state, tick, now, matchups, truth }, rng)
}

export function homeProbability(state: DeskState, matchup: Matchup): Probability {
  const pregame = state.pregame[matchup.id]
  if (matchup.state === 'FINAL') {
    const settled = matchup.result === 'home' ? 1 : 0
    return { ...pregame, p: settled, low: settled, high: settled }
  }
  if (matchup.state === 'LIVE' && matchup.live) return liveProbability(pregame, SPORTS[matchup.sport], matchup.live)
  return pregame
}

export const sideProbability = (home: Probability, side: LegSide): Probability => side === 'yes' ? home : { ...home, p: 1 - home.p, low: 1 - home.high, high: 1 - home.low, prior: 1 - home.prior, model: 1 - home.model, pregame: 1 - home.pregame }

export function teamLabel(state: DeskState, teamId: string) {
  const sport = teamId.split('-')[0] as SportId
  const team = state.books[sport].index.teamById[teamId]
  return team ? `${team.city} ${team.name}` : teamId
}

export function teamAbbr(state: DeskState, teamId: string) {
  const sport = teamId.split('-')[0] as SportId
  return state.books[sport].index.teamById[teamId]?.abbr ?? teamId
}

/** Every buyable side of every open matchup, priced at the fractional-Kelly stake it would take against the current book. */
export function buildLegs(state: DeskState, bankroll: number, kellyMultiplier: number): Leg[] {
  const legs: Leg[] = []
  for (const matchup of state.matchups) {
    if (matchup.state === 'FINAL') continue
    const book = state.books[matchup.sport]
    const home = homeProbability(state, matchup)
    for (const side of ['yes', 'no'] as const) {
      const prob = sideProbability(home, side)
      const asks = asksFor(matchup.book, side)
      if (!asks.length) continue
      const sized = sizeStake(asks, prob.p, bankroll, kellyMultiplier)
      const fill = sized.stake > 0 ? sized.fill : fillForStake(asks, Math.max(asks[0].price * 10, 1))
      const unit = costPerContract(fill)
      const teamId = side === 'yes' ? matchup.home : matchup.away
      const opponentId = side === 'yes' ? matchup.away : matchup.home
      const team = book.index.teamById[teamId]
      const opponent = book.index.teamById[opponentId]
      const form = book.forms[teamId]
      const opponentForm = book.forms[opponentId]
      legs.push({
        id: `${matchup.id}:${side}`,
        matchupId: matchup.id,
        ticker: matchup.ticker,
        sport: matchup.sport,
        side,
        teamId,
        opponentId,
        label: `${team.abbr} ${side === 'yes' ? 'vs' : '@'} ${opponent.abbr}`,
        state: matchup.state,
        prob,
        bestAsk: asks[0].price,
        bestBid: bestBid(matchup.book, side),
        vwap: fill.vwap,
        costPerContract: unit,
        edge: netEdge(prob.p, unit),
        kelly: sized.stake > 0 ? sized.stake : bankroll * kellyMultiplier * kellyFraction(prob.p, unit),
        injuryFlag: team.roster.some(player => player.status !== 'ACTIVE'),
        netEfficiency: (form ? form.offense + form.defense : 0) - (opponentForm ? opponentForm.offense + opponentForm.defense : 0),
      })
    }
  }
  return legs
}
