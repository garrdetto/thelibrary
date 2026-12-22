import type { EspnEvent, EspnInjury } from '../espn'
import { clamp, hashSeed } from '../math'
import { feePerContract } from '../orderbook'
import type { ProLeague } from './leagues'
import type { KalshiLive } from './live'
import { eventFor, kalshiTennisMatches, resolvePlayer, spreadLine, tennisMatchFor, totalLine, winnerSide, type KalshiQuote, type MarketKind } from './markets'
import { expectedScores, fitScoring, probabilityAwayBy, probabilityHomeBy, probabilityOver, simulateScores, type ScoreGame, type ScoringModel, type ScoreSimulation } from './scoring'
import { rankResearch, researchTennis, type TennisResearch } from './research'
import { liveMatchWin, nameKey, predictTennis, rateTennis, scoreState, type Last10, type TennisMatch, type TennisPrediction } from './tennis'

export interface WeatherReading { tempF: number; windMph: number; precipMm: number }

export interface TeamLeagueInput {
  league: ProLeague
  events: EspnEvent[]
  history: EspnEvent[]
  injuries: EspnInjury[]
  quotes: { quote: KalshiQuote; kind: MarketKind }[]
  /** Home win probability from the desk's trained model (the six desk sports only), by ESPN event id. */
  stack: Record<string, number>
  weather: Record<string, WeatherReading>
}

export interface TennisLeagueInput {
  league: ProLeague
  /** Finished matches for ratings and the last-10 analysis: Sackmann's files (with serve stats) joined with ESPN's recent results. */
  matches: TennisMatch[]
  /** ESPN's scoreboard around today, for start times, live scores and a fallback list when Kalshi lists nothing. */
  espn: TennisMatch[]
  quotes: { quote: KalshiQuote; kind: MarketKind }[]
  /** Where the serve statistics came from, for the page's credit line. */
  statsSource: string | null
  /** Kalshi's live scoreboard: start times, tournaments and rounds, and set scores for matches ESPN does not carry. */
  live?: KalshiLive[]
}

export interface BoardInput {
  now: number
  team: TeamLeagueInput[]
  tennis: TennisLeagueInput[]
  trials?: number
}

export type RowKind = MarketKind

/** Which outcome of its matchup a winner market's YES names. */
export type Outcome = 'home' | 'away' | 'draw' | 'p1' | 'p2'

/** One buyable side of one Kalshi market, priced by the analyzer's own model. */
export interface FairRow {
  id: string
  league: string
  leagueLabel: string
  eventId: string
  event: string
  startsAt: number
  state: 'pre' | 'in' | 'post'
  kind: RowKind
  market: string
  ticker: string
  side: 'yes' | 'no'
  ask: number
  bid: number | null
  modelP: number
  fair: number
  edge: number
  ev: number
  unit: number
  projection: string
  volume24h: number
  volume: number
  last: number | null
  previous: number | null
  hourAgo: number | null
  underdog: boolean
  /** Kalshi's event and series tickers, the outcome a winner market's YES names (on both of its rows), and contracts open. */
  eventTicker: string
  series: string
  outcome: Outcome | null
  openInterest: number
  /** Kalshi's expected expiry (ms), when it gives one. */
  expires: number | null
  /** In play: the model's chance for this side from the pre-match projection, before any of the live score was known. */
  preModelP?: number | null
  /** Totals and spreads: the line, and what this market's YES side needs (over or under it; the home or away side to win by more). */
  line?: { value: number; yes: 'over' | 'under' | 'home' | 'away' } | null
}

/** The matchup as the model saw it before the start: projected score, total and margin spread, and the win chances. */
export interface PreMatch {
  projHome: number
  projAway: number
  projTotal: number
  totalSd: number
  marginSd: number
  pHome: number
  pAway: number
  pDraw: number
}

export interface FairEvent {
  id: string
  league: string
  leagueLabel: string
  label: string
  startsAt: number
  state: 'pre' | 'in' | 'post'
  detail: string
  home: { abbr: string; name: string; score: number }
  away: { abbr: string; name: string; score: number }
  projHome: number
  projAway: number
  projTotal: number
  totalSd: number
  pHome: number
  pAway: number
  pDraw: number
  simHome: number
  stackHome: number | null
  factors: string[]
  /** Spread of the simulated final margin (home minus away). */
  marginSd?: number
  /** Share of regulation still to play (1 before the start). */
  remaining?: number
  /** In play only: the pre-match projection, for comparing with the live score and Kalshi's live price. */
  pre?: PreMatch | null
}

export interface TennisCard {
  id: string
  league: string
  tournament: string
  surface: string
  round: string
  startsAt: number
  state: 'pre' | 'in' | 'post'
  detail: string
  p1: string
  p2: string
  prediction: Omit<TennisPrediction, 'lastA' | 'lastB' | 'simulation'> & { setScores: { score: string; share: number }[]; gamesMean: number }
  last1: Last10
  last2: Last10
  ask1: number | null
  ask2: number | null
  underdog: 1 | 2 | null
  /** In play: player 1's chance from the current score through the same serve-point chain; null before the match. */
  livePA: number | null
  live: TennisMatch['live'] | null
  sets: [number, number][]
}

export interface LeagueDiagnostics { league: string; games: number; teams: number; phi: number; average: number; homeEdge: number; note?: string }

export interface FairBoard {
  rows: FairRow[]
  events: FairEvent[]
  tennis: TennisCard[]
  /** Every priced tennis matchup researched for mispricing, best first. */
  research: TennisResearch[]
  diagnostics: LeagueDiagnostics[]
  unmatched: number
  /** Kalshi winner markets the analyzer could not price (no listed matchup to model), kept so the page can still show Kalshi's prices. */
  orphans: { league: string; leagueLabel: string; kind: MarketKind; quote: KalshiQuote }[]
}

/** A Kalshi event ticker without its series: KXATPMATCH-26NOV22ZVEALC and KXATPGTOTAL-26NOV22ZVEALC are the same match. */
export const eventSuffix = (event: string) => event.slice(event.indexOf('-') + 1)

/** Fair contract price in whole cents, 1¢ to 99¢. */
export const fairCents = (p: number) => clamp(Math.round(p * 100), 1, 99)

/** Edge = model probability − price; net EV per dollar = P / (price + Kalshi fee) − 1, with the fee 0.07·P·(1 − P) per contract. */
export function pricing(modelP: number, ask: number) {
  const unit = ask + feePerContract(ask)
  return { edge: modelP - ask, ev: unit > 0 && unit < 1 ? modelP / unit - 1 : -1, unit }
}

const DAY = 86_400_000

const toGame = (event: EspnEvent): ScoreGame => ({ home: event.home.id, away: event.away.id, homeScore: event.home.score, awayScore: event.away.score, at: Date.parse(event.date), neutral: event.neutral })

/** Share of regulation left from ESPN's period and clock; soccer's clock counts seconds played, the others count down. */
export function remainingShare(league: ProLeague, event: EspnEvent) {
  if (event.state !== 'in') return 1
  const total = league.periods * league.periodSeconds
  if (!total) return 1
  let elapsed: number
  if (league.key === 'MLB') elapsed = (Math.max(event.period, 1) - 1 + (/bot|end/i.test(event.detail) ? 0.5 : 0.25)) * league.periodSeconds
  else if (league.draws) elapsed = Math.min(event.clock, total)
  else elapsed = (Math.max(event.period, 1) - 1) * league.periodSeconds + (league.periodSeconds - clamp(event.clock, 0, league.periodSeconds))
  return clamp(1 - elapsed / total, 0.02, 1)
}

/** Rules of thumb for outdoor scoring: wind over 15 mph takes 1% a mph off a football total (up to 12%), rain 3%, below 25°F 3%; baseball runs move 0.3% a degree from 70°F. */
export function weatherFactor(league: ProLeague, reading: WeatherReading | undefined) {
  if (!reading || !league.outdoor) return { factor: 1, note: null as string | null }
  if (league.key === 'NFL' || league.key === 'NCAAF') {
    let factor = 1
    const notes: string[] = []
    if (reading.windMph > 15) { factor *= 1 - Math.min((reading.windMph - 15) * 0.01, 0.12); notes.push(`${Math.round(reading.windMph)} mph wind`) }
    if (reading.precipMm > 0.5) { factor *= 0.97; notes.push('rain') }
    if (reading.tempF < 25) { factor *= 0.97; notes.push(`${Math.round(reading.tempF)}°F`) }
    return { factor, note: notes.length ? `${notes.join(', ')}: total ×${factor.toFixed(2)}` : null }
  }
  if (league.key === 'MLB') {
    const factor = clamp(1 + 0.003 * (reading.tempF - 70), 0.9, 1.1)
    return { factor, note: Math.abs(factor - 1) >= 0.02 ? `${Math.round(reading.tempF)}°F: runs ×${factor.toFixed(2)}` : null }
  }
  return { factor: 1, note: null }
}

/** Players listed out cost their team 1.2% of its scoring each in basketball (up to 6%) and 0.6% elsewhere (up to 4%). */
function injuryFactor(league: ProLeague, injuries: readonly EspnInjury[], team: EspnEvent['home']) {
  const out = injuries.filter(item => item.status === 'OUT' && (item.teamId === team.id || item.teamName === team.displayName)).length
  if (!out) return { factor: 1, out }
  const basketball = league.key === 'NBA' || league.key === 'NCAAB'
  return { factor: 1 - Math.min(out * (basketball ? 0.012 : 0.006), basketball ? 0.06 : 0.04), out }
}

/** A team that played the day before scores 2% less and allows 1.5% more (basketball and hockey back-to-backs). */
function restFactor(league: ProLeague, history: readonly EspnEvent[], team: string, at: number) {
  if (league.key !== 'NBA' && league.key !== 'NHL' && league.key !== 'NCAAB') return false
  return history.some(game => (game.home.id === team || game.away.id === team) && at - Date.parse(game.date) < 1.4 * DAY && at - Date.parse(game.date) > 0)
}

const row = (input: Omit<FairRow, 'fair' | 'edge' | 'ev' | 'unit'>): FairRow => ({ ...input, fair: fairCents(input.modelP), ...pricing(input.modelP, input.ask) })

type RowBase = Pick<FairRow, 'league' | 'leagueLabel' | 'eventId' | 'event' | 'startsAt' | 'state' | 'kind' | 'projection'> & { outcome?: Outcome | null; line?: FairRow['line'] }

/** Both sides of one quote. An underdog flag (price under 40¢, model at least 7 points above) is only raised before the start. */
function quoteRows(base: RowBase, quote: KalshiQuote, yesP: number, yesLabel: string, noLabel: string, preYesP: number | null = null): FairRow[] {
  const out: FairRow[] = []
  const shared = { ...base, outcome: base.outcome ?? null, line: base.line ?? null, expires: Date.parse(quote.expires ?? '') || null, ticker: quote.ticker, eventTicker: quote.event, series: quote.series, openInterest: quote.openInterest, volume24h: quote.volume24h, volume: quote.volume, last: quote.last, previous: quote.previous, hourAgo: quote.hourAgo ?? null }
  const pre = base.state === 'pre'
  if (quote.yesAsk !== null && quote.yesAsk > 0 && quote.yesAsk < 1) out.push(row({ ...shared, id: `${quote.ticker}:yes`, side: 'yes', ask: quote.yesAsk, bid: quote.yesBid, modelP: yesP, preModelP: preYesP, market: yesLabel, underdog: pre && quote.yesAsk < 0.4 && yesP - quote.yesAsk >= 0.07 }))
  const noAsk = quote.noAsk ?? (quote.yesBid !== null && quote.yesBid > 0 ? 1 - quote.yesBid : null)
  if (noAsk !== null && noAsk > 0 && noAsk < 1) out.push(row({ ...shared, id: `${quote.ticker}:no`, side: 'no', ask: noAsk, bid: quote.noBid ?? (quote.yesAsk !== null ? 1 - quote.yesAsk : null), modelP: 1 - yesP, preModelP: preYesP === null ? null : 1 - preYesP, market: noLabel, underdog: pre && noAsk < 0.4 && 1 - yesP - noAsk >= 0.07 }))
  return out
}

const orphan = (board: FairBoard, league: ProLeague, kind: MarketKind, quote: KalshiQuote) => {
  board.unmatched++
  if (kind === 'winner' && board.orphans.length < 600) board.orphans.push({ league: league.key, leagueLabel: league.short, kind, quote })
}

const one = (value: number, digits = 1) => value.toFixed(digits)

function marginSpread(sim: ScoreSimulation) {
  const mean = sim.marginMean
  let squares = 0
  for (const margin of sim.margins) squares += (margin - mean) ** 2
  return Math.sqrt(squares / Math.max(sim.margins.length, 1))
}

function priceTeamLeague(input: TeamLeagueInput, now: number, trials: number, board: FairBoard) {
  const { league } = input
  const finished = input.history.filter(event => event.state === 'post' && event.completed !== false)
  const model: ScoringModel = fitScoring(finished.map(toGame), { now, halfLifeDays: league.draws ? 120 : 45, prior: league.draws ? 4 : 3 })
  board.diagnostics.push({ league: league.key, games: model.games, teams: model.teams, phi: model.phi, average: model.average, homeEdge: Math.exp(model.home) - 1, note: model.games < 40 ? 'Few results in the window, so ratings lean on the league average.' : undefined })
  const sims = new Map<string, { event: EspnEvent; sim: ScoreSimulation; preSim: ScoreSimulation | null; fair: FairEvent }>()
  for (const event of input.events) {
    if (event.state === 'post') continue
    const at = Date.parse(event.date)
    const homeInjury = injuryFactor(league, input.injuries, event.home)
    const awayInjury = injuryFactor(league, input.injuries, event.away)
    const homeTired = restFactor(league, input.history, event.home.id, at)
    const awayTired = restFactor(league, input.history, event.away.id, at)
    const weather = weatherFactor(league, input.weather[event.id])
    const remaining = remainingShare(league, event)
    const rates = expectedScores(model, event.home.id, event.away.id, {
      neutral: event.neutral,
      totalFactor: weather.factor,
      homeFactor: homeInjury.factor * (homeTired ? 0.98 : 1) * (awayTired ? 1.015 : 1),
      awayFactor: awayInjury.factor * (awayTired ? 0.98 : 1) * (homeTired ? 1.015 : 1),
    })
    const live = event.state === 'in'
    const sim = simulateScores(rates.home * remaining, rates.away * remaining, model.phi, {
      trials, seed: hashSeed(`fair:${event.id}`), draws: league.draws,
      offset: live ? { home: event.home.score, away: event.away.score } : undefined,
    })
    const stack = input.stack[event.id]
    const stackHome = Number.isFinite(stack) && !live ? stack : null
    const simHome = league.draws ? sim.pHome : sim.pHome / Math.max(sim.pHome + sim.pAway, 1e-9)
    const pHome = league.draws ? sim.pHome : stackHome !== null ? 0.6 * stackHome + 0.4 * simHome : simHome
    const preSim = live ? simulateScores(rates.home, rates.away, model.phi, { trials, seed: hashSeed(`fair:${event.id}`), draws: league.draws }) : null
    let pre: PreMatch | null = null
    if (preSim) {
      const preSimHome = league.draws ? preSim.pHome : preSim.pHome / Math.max(preSim.pHome + preSim.pAway, 1e-9)
      const preHome = league.draws ? preSim.pHome : Number.isFinite(stack) ? 0.6 * stack + 0.4 * preSimHome : preSimHome
      pre = { projHome: preSim.homeMean, projAway: preSim.awayMean, projTotal: preSim.totalMean, totalSd: preSim.totalSd, marginSd: marginSpread(preSim), pHome: preHome, pAway: league.draws ? preSim.pAway : 1 - preHome, pDraw: league.draws ? preSim.pDraw : 0 }
    }
    const factors = [
      homeInjury.out ? `${event.home.abbr}: ${homeInjury.out} out` : null,
      awayInjury.out ? `${event.away.abbr}: ${awayInjury.out} out` : null,
      homeTired ? `${event.home.abbr} on a back-to-back` : null,
      awayTired ? `${event.away.abbr} on a back-to-back` : null,
      weather.note,
      live ? `In play, ${Math.round(remaining * 100)}% left` : null,
    ].filter((item): item is string => Boolean(item))
    const fair: FairEvent = {
      id: event.id, league: league.key, leagueLabel: league.short, label: `${event.away.abbr} @ ${event.home.abbr}`, startsAt: at, state: event.state, detail: event.detail,
      home: { abbr: event.home.abbr, name: event.home.displayName, score: event.home.score },
      away: { abbr: event.away.abbr, name: event.away.displayName, score: event.away.score },
      projHome: sim.homeMean, projAway: sim.awayMean, projTotal: sim.totalMean, totalSd: sim.totalSd,
      pHome, pAway: league.draws ? sim.pAway : 1 - pHome, pDraw: league.draws ? sim.pDraw : 0, simHome, stackHome, factors,
      marginSd: marginSpread(sim), remaining, pre,
    }
    board.events.push(fair)
    sims.set(event.id, { event, sim, preSim, fair })
  }
  for (const { quote, kind } of input.quotes) {
    const event = eventFor(quote, input.events)
    const entry = event ? sims.get(event.id) : undefined
    if (!event || !entry) { orphan(board, league, kind, quote); continue }
    const { sim, preSim, fair } = entry
    const base = { league: league.key, leagueLabel: league.short, eventId: event.id, event: fair.label, startsAt: fair.startsAt, state: fair.state, kind }
    if (kind === 'winner') {
      const side = winnerSide(quote, event)
      if (!side) { orphan(board, league, kind, quote); continue }
      const p = side === 'home' ? fair.pHome : side === 'away' ? fair.pAway : fair.pDraw
      const name = side === 'home' ? event.home.abbr : side === 'away' ? event.away.abbr : 'Draw'
      const projection = `Proj ${event.away.abbr} ${one(fair.projAway)}, ${event.home.abbr} ${one(fair.projHome)}`
      const preP = fair.pre ? (side === 'home' ? fair.pre.pHome : side === 'away' ? fair.pre.pAway : fair.pre.pDraw) : null
      board.rows.push(...quoteRows({ ...base, projection, outcome: side }, quote, p, side === 'draw' ? 'Draw' : `${name} to win`, side === 'draw' ? 'No draw' : `No on ${name}`, preP))
    } else if (kind === 'total') {
      const line = totalLine(quote)
      if (!line) { board.unmatched++; continue }
      const over = probabilityOver(sim, line.line)
      const projection = `Proj total ${one(fair.projTotal)} (±${one(fair.totalSd)})`
      const preOver = preSim ? probabilityOver(preSim, line.line) : null
      const preYes = preOver === null ? null : line.yesIsOver ? preOver : 1 - preOver
      board.rows.push(...quoteRows({ ...base, projection, line: { value: line.line, yes: line.yesIsOver ? 'over' : 'under' } }, quote, line.yesIsOver ? over : 1 - over, `${line.yesIsOver ? 'Over' : 'Under'} ${line.line}`, `${line.yesIsOver ? 'Under' : 'Over'} ${line.line}`, preYes))
    } else if (kind === 'spread') {
      const spread = spreadLine(quote, event)
      if (!spread) { board.unmatched++; continue }
      const p = spread.side === 'home' ? probabilityHomeBy(sim, spread.line) : probabilityAwayBy(sim, spread.line)
      const team = spread.side === 'home' ? event.home.abbr : event.away.abbr
      const margin = fair.projHome - fair.projAway
      const projection = `Proj ${margin >= 0 ? event.home.abbr : event.away.abbr} by ${one(Math.abs(margin))}`
      const preP = preSim ? (spread.side === 'home' ? probabilityHomeBy(preSim, spread.line) : probabilityAwayBy(preSim, spread.line)) : null
      board.rows.push(...quoteRows({ ...base, projection, line: { value: spread.line, yes: spread.side } }, quote, p, `${team} by ${spread.line}+`, `${team} not by ${spread.line}+`, preP))
    }
  }
}

function priceTennisLeague(input: TennisLeagueInput, now: number, board: FairBoard) {
  const { league } = input
  const ratings = rateTennis(input.matches)
  const withStats = input.matches.filter(match => match.stats).length
  board.diagnostics.push({ league: league.key, games: Object.keys(ratings.before).length, teams: Object.keys(ratings.overall).length, phi: Infinity, average: ratings.shareScale, homeEdge: ratings.k, note: `${withStats} matches with serve stats${input.statsSource ? ` (${input.statsSource})` : ''}. ${ratings.evaluated ? `k fitted on ${ratings.evaluated} held-out matches (log loss ${ratings.logLoss.toFixed(3)}).` : 'Too few matches to fit k; it is set so a 200-point gap gives the Elo win chance.'}` })
  const listed = kalshiTennisMatches(input.quotes, league.key === 'WTA' ? 'WTA' : 'ATP', input.espn, input.live ?? [])
  const fixtures = (listed.length ? listed : input.espn.filter(match => match.state !== 'post'))
    .filter(match => match.state !== 'post' && match.at > now - 2 * DAY && match.at < now + 8 * DAY)
    .map(match => ({ ...match, p1: { ...match.p1, id: resolvePlayer(match.p1.id, match.p1.name, ratings.names) }, p2: { ...match.p2, id: resolvePlayer(match.p2.id, match.p2.name, ratings.names) } }))
  const cards = new Map<string, TennisCard>()
  const predictions = new Map<string, TennisPrediction>()
  const liveP = new Map<string, number>()
  for (const match of fixtures) {
    const prediction = predictTennis(ratings, input.matches, match, Math.min(now, match.at), hashSeed(`tennis:${match.id}`))
    predictions.set(match.id, prediction)
    const live = match.state === 'in' ? match.live ?? (match.sets.length ? { ...scoreState(match.sets), points: null, matchTiebreak: false } : null) : null
    const livePA = live ? liveMatchWin(prediction.serveA, prediction.serveB, match.bestOf, live.setsWon, live.games, live.matchTiebreak) : null
    if (livePA !== null) liveP.set(match.id, livePA)
    const { lastA, lastB, simulation, ...rest } = prediction
    cards.set(match.id, {
      id: match.id, league: league.key, tournament: match.tournament, surface: match.surface, round: match.round, startsAt: match.at, state: match.state, detail: match.detail,
      p1: match.p1.name, p2: match.p2.name,
      prediction: { ...rest, setScores: simulation.setScores, gamesMean: simulation.gamesMean },
      last1: lastA, last2: lastB, ask1: null, ask2: null, underdog: null,
      livePA, live, sets: match.sets,
    })
  }
  const byEvent = new Map(fixtures.map(match => [match.event ?? match.id, match]))
  const bySuffix = new Map(fixtures.filter(match => match.event).map(match => [eventSuffix(match.event!), match]))
  const books = new Map<string, { quote: KalshiQuote; yesIs: 1 | 2 }[]>()
  for (const { quote, kind } of input.quotes) {
    let match: TennisMatch | undefined
    let yesIs: 1 | 2 | null = null
    if (kind === 'winner' && byEvent.has(quote.event)) {
      match = byEvent.get(quote.event)
      const key = resolvePlayer(nameKey(quote.side), quote.side, ratings.names)
      yesIs = match && key === match.p1.id ? 1 : match && key === match.p2.id ? 2 : null
    } else if (kind === 'games' && bySuffix.has(eventSuffix(quote.event))) {
      // A total-games market ("Over 28.5 games") names neither player; its event (KXATPGTOTAL-26NOV22ZVEALC) shares the match event's suffix.
      match = bySuffix.get(eventSuffix(quote.event))
    } else {
      const found = tennisMatchFor(quote, fixtures)
      match = found?.match
      yesIs = found?.yesIs ?? null
    }
    const card = match ? cards.get(match.id) : undefined
    const prediction = match ? predictions.get(match.id) : undefined
    if (!match || !card || !prediction) { orphan(board, league, kind, quote); continue }
    const base = { league: league.key, leagueLabel: league.short, eventId: match.id, event: `${match.p1.short} v ${match.p2.short}`, startsAt: match.at, state: match.state, kind }
    if (kind === 'winner') {
      if (!yesIs) { orphan(board, league, kind, quote); continue }
      const pA = liveP.get(match.id) ?? prediction.pA
      const p = yesIs === 1 ? pA : 1 - pA
      const name = yesIs === 1 ? match.p1.short : match.p2.short
      const other = yesIs === 1 ? match.p2.short : match.p1.short
      const top = prediction.simulation.setScores[0]
      const projection = liveP.has(match.id) ? 'In play: from the current score' : top ? `Likeliest ${top.score} (${Math.round(top.share * 100)}%)` : ''
      const preP = liveP.has(match.id) ? (yesIs === 1 ? prediction.pA : 1 - prediction.pA) : null
      board.rows.push(...quoteRows({ ...base, projection, outcome: yesIs === 1 ? 'p1' : 'p2' }, quote, p, `${name} to win`, `${other} to win`, preP))
      books.set(match.id, [...(books.get(match.id) ?? []), { quote, yesIs }])
      if (quote.yesAsk !== null) {
        if (yesIs === 1) card.ask1 = quote.yesAsk
        else card.ask2 = quote.yesAsk
      }
    } else if (kind === 'games') {
      if (match.state !== 'pre') { board.unmatched++; continue }
      const line = totalLine(quote)
      if (!line) { board.unmatched++; continue }
      const over = probabilityOver({ totals: prediction.simulation.games } as ScoreSimulation, line.line)
      board.rows.push(...quoteRows({ ...base, projection: `Proj ${prediction.simulation.gamesMean.toFixed(1)} games` }, quote, line.yesIsOver ? over : 1 - over, `${line.yesIsOver ? 'Over' : 'Under'} ${line.line} games`, `${line.yesIsOver ? 'Under' : 'Over'} ${line.line} games`))
    }
  }
  for (const card of cards.values()) {
    const { pA } = card.prediction
    if (card.state !== 'pre') { board.tennis.push(card); continue }
    if (card.ask1 !== null && card.ask1 < 0.5 && pA - card.ask1 >= 0.07) card.underdog = 1
    else if (card.ask2 !== null && card.ask2 < 0.5 && 1 - pA - card.ask2 >= 0.07) card.underdog = 2
    board.tennis.push(card)
  }
  const researched: TennisResearch[] = []
  for (const match of fixtures) {
    const prediction = predictions.get(match.id)
    const sided = books.get(match.id)
    if (match.state === 'pre' && prediction && sided?.length) researched.push(researchTennis(ratings, input.matches, match, prediction, now, sided, league.key))
  }
  board.research = rankResearch([...board.research, ...researched])
}

/**
 * Prices every league: fits the scoring model, simulates every open matchup (in play from the live score; the desk's trained model is read once
 * when a league loads, so it only joins the blend before the start), rates tennis players, then turns each matched Kalshi quote into two rows.
 */
export function buildFairBoard(input: BoardInput): FairBoard {
  const board: FairBoard = { rows: [], events: [], tennis: [], research: [], diagnostics: [], unmatched: 0, orphans: [] }
  const trials = input.trials ?? 20000
  for (const league of input.team) priceTeamLeague(league, input.now, trials, board)
  for (const league of input.tennis) priceTennisLeague(league, input.now, board)
  board.rows.sort((a, b) => b.ev - a.ev)
  board.events.sort((a, b) => a.startsAt - b.startsAt)
  board.tennis.sort((a, b) => a.startsAt - b.startsAt)
  return board
}

// ---- Combos ----------------------------------------------------------------------------------------

export interface SmartCombo {
  id: string
  legs: FairRow[]
  modelP: number
  price: number
  unit: number
  payout: number
  edge: number
  ev: number
  fair: number
}

export interface ComboFilter { count: number; maxLegs: number; minLegEdge: number; payoutMin: number; payoutMax: number }

/** A slip of independent legs from different matchups: P = ∏P, price = ∏ask, cost = price + fee(price), edge = P − price, EV = P / cost − 1. */
export function priceCombo(legs: readonly FairRow[]): SmartCombo {
  const modelP = legs.reduce((product, leg) => product * leg.modelP, 1)
  const price = legs.reduce((product, leg) => product * leg.ask, 1)
  const { unit, edge, ev } = pricing(modelP, price)
  return { id: legs.map(leg => leg.id).sort().join('|'), legs: [...legs], modelP, price, unit, payout: unit > 0 ? 1 / unit : 0, edge, ev, fair: fairCents(modelP) }
}

/** +EV combos from the best +EV legs (at most 30, one side per matchup), two legs up to `maxLegs`, inside the payout range, each leg in at most two combos. */
export function smartCombos(rows: readonly FairRow[], filter: ComboFilter): SmartCombo[] {
  const best = new Map<string, FairRow>()
  for (const item of rows) {
    if (item.state === 'post' || item.ev <= 0 || item.edge < filter.minLegEdge) continue
    const key = `${item.league}:${item.eventId}`
    const current = best.get(key)
    if (!current || item.ev > current.ev) best.set(key, item)
  }
  const pool = [...best.values()].sort((a, b) => b.ev - a.ev).slice(0, 30)
  const found: SmartCombo[] = []
  const chosen: FairRow[] = []
  const floor = 1 / Math.max(filter.payoutMax, 1.0001) - 0.02
  let nodes = 0
  const visit = (start: number, price: number) => {
    for (let index = start; index < pool.length && nodes < 60000; index++) {
      nodes++
      const next = price * pool[index].ask
      if (next < floor) continue
      chosen.push(pool[index])
      if (chosen.length >= 2) {
        const combo = priceCombo(chosen)
        if (combo.ev > 0 && combo.payout >= filter.payoutMin - 1e-9 && combo.payout <= filter.payoutMax + 1e-9) found.push(combo)
      }
      if (chosen.length < filter.maxLegs) visit(index + 1, next)
      chosen.pop()
    }
  }
  visit(0, 1)
  found.sort((a, b) => b.ev * Math.sqrt(b.modelP) - a.ev * Math.sqrt(a.modelP))
  const usage = new Map<string, number>()
  const out: SmartCombo[] = []
  for (const combo of found) {
    if (out.length >= filter.count) break
    if (combo.legs.some(leg => (usage.get(leg.id) ?? 0) >= 2)) continue
    out.push(combo)
    for (const leg of combo.legs) usage.set(leg.id, (usage.get(leg.id) ?? 0) + 1)
  }
  return out
}
