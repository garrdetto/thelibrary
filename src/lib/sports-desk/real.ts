import { indexLeague, predict, trainOnSeason, withContext, type SportBook } from './engine'
import type { EspnEvent, EspnInjury } from './espn'
import { initialRating, updateRating, type GlickoRating, type GlickoResult } from './glicko'
import { injuryElo, type League } from './league'
import type { DeskState } from './market'
import { clamp, logit, mean, sigmoid, stdev } from './math'
import type { KalshiMarketRow } from './client'
import { SPORTS, totalSeconds } from './sports'
import type { GameRecord, LiveState, Matchup, MetricDef, OrderBook, Player, Probability, SportDef, SportId, Team } from './types'

const DAY = 86_400_000
const SCORE_WORD: Record<SportId, string> = { NBA: 'Points', NCAAB: 'Points', NFL: 'Points', NCAAF: 'Points', MLB: 'Runs', NHL: 'Goals' }

/** The real board rates teams on what ESPN publishes for every matchup: the score. Points for and against are opponent-adjusted the same way as the simulated box scores. */
export function realSport(sportId: SportId, games: readonly EspnEvent[]): SportDef {
  const base = SPORTS[sportId]
  const scores = games.flatMap(game => [game.home.score, game.away.score])
  const totals = games.map(game => game.home.score + game.away.score)
  const average = scores.length ? mean(scores) : base.totalBase / 2
  const spread = Math.max(stdev(scores), 0.5)
  const word = SCORE_WORD[sportId]
  const metric = (key: string, label: string, short: string, higherIsBetter: boolean, side: MetricDef['side'], weight: number, center: number, sd: number, adjust: boolean): MetricDef =>
    ({ key, label, short, base: center, sd, higherIsBetter, side, weight, adjust, digits: 0 })
  return {
    ...base,
    keyStat: 'pf',
    metrics: [
      metric('pf', `${word} scored`, word.slice(0, 3).toUpperCase(), true, 'off', 1, average, spread, true),
      metric('pa', `${word} allowed`, `${word.slice(0, 3).toUpperCase()} AGN`, false, 'def', 1, average, spread, true),
      metric('total', `Total ${word.toLowerCase()}`, 'TOT', true, 'pace', 0, totals.length ? mean(totals) : base.totalBase, Math.max(stdev(totals), 0.5), false),
    ],
    radar: { offense: ['pf'], defense: ['pa'], tempo: ['total'], discipline: [], possession: [], health: [] },
  }
}

export const teamKey = (sport: SportId, espnId: string) => `${sport}-${espnId}`

function rosterFor(injuries: readonly EspnInjury[], espnId: string, displayName: string): Player[] {
  return injuries.filter(item => item.teamId === espnId || (!item.teamId && item.teamName === displayName)).slice(0, 12)
    .map(item => ({ name: item.player, role: item.position || '—', impact: 25, status: item.status }))
}

export interface RealBook extends SportBook {
  windowStart: number
  lastPlayed: Record<string, number>
  games: number
}

/** Builds one sport's ratings, last-five forms and model from ESPN's finished results in the window. */
export function buildRealBook(sportId: SportId, finished: readonly EspnEvent[], injuries: readonly EspnInjury[], seed: number): RealBook {
  const games = [...finished].filter(game => game.state === 'post' && game.home.score !== game.away.score).sort((a, b) => Date.parse(a.date) - Date.parse(b.date))
  const sport = realSport(sportId, games)
  const windowStart = games.length ? Math.floor(Date.parse(games[0].date) / DAY) * DAY : Math.floor(Date.now() / DAY) * DAY
  const teams = new Map<string, Team>()
  const ensure = (team: EspnEvent['home']) => {
    const id = teamKey(sportId, team.id)
    if (!teams.has(id)) teams.set(id, { id, sport: sportId, city: team.location || team.displayName, name: team.name || '', abbr: team.abbr || team.shortName.slice(0, 4).toUpperCase(), tz: 0, offense: 0, defense: 0, pace: 0, roster: rosterFor(injuries, team.id, team.displayName) })
    return id
  }
  const lastPlayed: Record<string, number> = {}
  const records: GameRecord[] = games.map((game, position) => {
    const home = ensure(game.home)
    const away = ensure(game.away)
    const at = Date.parse(game.date)
    const day = Math.floor((at - windowStart) / DAY)
    const rest = (team: string) => lastPlayed[team] === undefined ? 2 : Math.max(0, Math.floor((at - lastPlayed[team]) / DAY) - 1)
    const record: GameRecord = {
      id: `${sportId}-e${game.id || position}`,
      sport: sportId,
      day,
      home,
      away,
      homeScore: game.home.score,
      awayScore: game.away.score,
      metrics: {
        pf: { home: game.home.score, away: game.away.score },
        pa: { home: game.away.score, away: game.home.score },
        total: { home: game.home.score + game.away.score, away: game.home.score + game.away.score },
      },
      homeRest: rest(home),
      awayRest: rest(away),
      homeInjury: 0,
      awayInjury: 0,
      travel: 0,
    }
    lastPlayed[home] = at
    lastPlayed[away] = at
    return record
  })
  const days = records.length ? records[records.length - 1].day + 1 : 0
  let ratings: Record<string, GlickoRating> = Object.fromEntries([...teams.keys()].map(id => [id, initialRating()]))
  const ratingsBefore: Record<string, GlickoRating>[] = []
  let cursor = 0
  for (let day = 0; day < days; day++) {
    ratingsBefore.push(ratings)
    const results: Record<string, GlickoResult[]> = {}
    while (cursor < records.length && records[cursor].day === day) {
      const game = records[cursor++]
      const homeWon = game.homeScore > game.awayScore ? 1 : 0
      ;(results[game.home] ??= []).push({ opponent: ratings[game.away], score: homeWon })
      ;(results[game.away] ??= []).push({ opponent: ratings[game.home], score: 1 - homeWon })
    }
    ratings = Object.fromEntries([...teams.keys()].map(id => [id, updateRating(ratings[id], results[id] ?? [])]))
  }
  const league: League = { sport, teams: [...teams.values()], games: records, ratingsBefore, ratings, days }
  const index = indexLeague(league)
  const model = trainOnSeason(index, seed)
  const book: RealBook = { sport, index, model, forms: {}, windowStart, lastPlayed, games: records.length }
  for (const team of league.teams) {
    const form = withContext(book, team.id, 1)
    if (form) book.forms[team.id] = form
  }
  return book
}

/** Adds a team that has no finished matchup in the window, so a matchup can still be listed with the prior alone. */
function ensureTeam(book: RealBook, sportId: SportId, team: EspnEvent['home'], injuries: readonly EspnInjury[]) {
  const id = teamKey(sportId, team.id)
  if (book.index.teamById[id]) return id
  const created: Team = { id, sport: sportId, city: team.location || team.displayName, name: team.name || '', abbr: team.abbr, tz: 0, offense: 0, defense: 0, pace: 0, roster: rosterFor(injuries, team.id, team.displayName) }
  book.index.teamById[id] = created
  book.index.league.teams.push(created)
  book.index.league.ratings[id] = initialRating()
  book.index.scored[id] = []
  book.index.byTeam[id] = []
  return id
}

const normalize = (value: string) => value.toLowerCase().replace(/[^a-z0-9]/g, '')
const variants = (team: EspnEvent['home']) => [team.displayName, team.location, team.name, team.shortName, team.abbr, `${team.location}${team.name}`].map(normalize).filter(item => item.length >= 2)

/** Finds the Kalshi market whose YES is the home team winning this matchup: its YES side names the home team, its title names the away team, and it closes within three days. */
export function matchKalshi(event: EspnEvent, markets: readonly KalshiMarketRow[]): KalshiMarketRow | null {
  const home = variants(event.home)
  const away = variants(event.away)
  const at = Date.parse(event.date)
  let best: { market: KalshiMarketRow; score: number } | null = null
  for (const market of markets) {
    if (market.closes && Math.abs(Date.parse(market.closes) - at) > 3 * DAY) continue
    const side = normalize(market.side)
    const suffix = normalize(market.ticker.split('-').pop() ?? '')
    const title = normalize(market.title)
    const homeSide = home.some(name => side === name || (side.length >= 4 && (name.includes(side) || side.includes(name)))) || suffix === normalize(event.home.abbr)
    if (!homeSide) continue
    const mentionsAway = away.some(name => name.length >= 3 && title.includes(name)) || normalize(market.event).includes(normalize(event.away.abbr))
    const mentionsHome = home.some(name => name.length >= 3 && title.includes(name)) || normalize(market.event).includes(normalize(event.home.abbr))
    const score = (mentionsAway ? 2 : 0) + (mentionsHome ? 1 : 0) + (suffix === normalize(event.home.abbr) ? 1 : 0)
    if (score >= 2 && (!best || score > best.score)) best = { market, score }
  }
  return best?.market ?? null
}

/** Turns ESPN's period and clock into seconds played, for the in-play bridge. */
export function liveFromEspn(sport: SportDef, event: EspnEvent): LiveState {
  const total = totalSeconds(sport)
  let elapsed: number
  if (sport.id === 'MLB') {
    const inning = Math.max(1, event.period)
    const lower = /bot|end/i.test(event.detail) ? 1 : 0
    elapsed = (inning - 1) * sport.periodSeconds + lower * sport.periodSeconds / 2 + sport.periodSeconds / 4
  } else {
    const period = Math.max(1, event.period)
    const left = clamp(event.clock, 0, sport.periodSeconds)
    elapsed = (period - 1) * sport.periodSeconds + (sport.periodSeconds - left)
  }
  return {
    homeScore: event.home.score,
    awayScore: event.away.score,
    elapsed: event.state === 'post' ? total : clamp(elapsed, 0, total - 1),
    total,
    possession: event.possession === 'home' || event.possession === 'away' ? event.possession : null,
    pace: 1,
  }
}

const ELO_LOGIT = Math.LN10 / 400

/** The real board as a desk state: today's ESPN matchups, the model's pre-match posterior with a rule-of-thumb injury shift, live scores and the matched Kalshi books. */
export function buildRealDesk(books: Partial<Record<SportId, RealBook>>, slate: Partial<Record<SportId, EspnEvent[]>>, markets: Partial<Record<SportId, KalshiMarketRow[]>>, orderBooks: Record<string, OrderBook>, injuries: Partial<Record<SportId, EspnInjury[]>>, now: number, previous?: DeskState): DeskState {
  const matchups: Matchup[] = []
  const pregame: Record<string, Probability> = { ...(previous?.pregame ?? {}) }
  for (const sportId of Object.keys(slate) as SportId[]) {
    const book = books[sportId]
    if (!book) continue
    const sport = book.sport
    for (const event of slate[sportId] ?? []) {
      const home = ensureTeam(book, sportId, event.home, injuries[sportId] ?? [])
      const away = ensureTeam(book, sportId, event.away, injuries[sportId] ?? [])
      const id = `${sportId}-e${event.id}`
      const at = Date.parse(event.date)
      const restFor = (team: string) => book.lastPlayed[team] === undefined ? 2 : Math.max(0, Math.floor((at - book.lastPlayed[team]) / DAY) - 1)
      if (!pregame[id]) {
        const homeForm = withContext(book, home, restFor(home))
        const awayForm = withContext(book, away, restFor(away))
        const ratings = book.index.league.ratings
        const context = { travel: 0, homeRating: ratings[home], awayRating: ratings[away] }
        const base: Probability = homeForm && awayForm
          ? predict(book.model, sport, homeForm, awayForm, context)
          : (() => {
            const p = sigmoid(book.model.platt.a * 0 + book.model.platt.b)
            return { p, low: clamp(p - 0.2, 0.02, 0.98), high: clamp(p + 0.2, 0.02, 0.98), prior: p, model: p, weight: 0, pregame: p }
          })()
        const shift = (injuryElo(book.index.teamById[away].roster) - injuryElo(book.index.teamById[home].roster)) * ELO_LOGIT
        const move = (p: number) => sigmoid(logit(p) + shift)
        pregame[id] = { ...base, p: move(base.p), low: move(base.low), high: move(base.high), pregame: move(base.p) }
      }
      const market = matchKalshi(event, markets[sportId] ?? [])
      const orderBook = market ? orderBooks[market.ticker] : undefined
      const live = event.state === 'pre' ? null : liveFromEspn(sport, event)
      const final = event.state === 'post' && event.home.score !== event.away.score
      matchups.push({
        id,
        ticker: market?.ticker ?? `ESPN-${event.id}`,
        sport: sportId,
        home,
        away,
        startsAt: at,
        state: final ? 'FINAL' : event.state === 'in' ? 'LIVE' : 'PRE',
        live,
        homeRest: restFor(home),
        awayRest: restFor(away),
        travelShift: 0,
        book: final ? { yes: [], no: [] } : orderBook ?? { yes: [], no: [] },
        volume: market?.volume ?? 0,
        lastYes: market?.last ?? NaN,
        trueHome: NaN,
        result: final ? (event.home.score > event.away.score ? 'home' : 'away') : null,
        finishedAt: final ? now : undefined,
        board: {
          eventId: event.id,
          detail: event.detail,
          home: { record: event.home.record, rank: event.home.rank, line: event.home.line },
          away: { record: event.away.record, rank: event.away.rank, line: event.away.line },
          note: event.note,
          venue: event.venue,
          broadcast: event.broadcast,
        },
      })
    }
  }
  return { seed: 0, tick: (previous?.tick ?? 0) + 1, now, books: books as DeskState['books'], matchups, pregame, truth: {}, serial: matchups.length }
}
