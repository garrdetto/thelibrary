/** Kalshi's own live scoreboard for one matchup (its "milestone"), as the analyzer reads it. */
export interface KalshiLive {
  /** Kalshi's milestone id. */
  id: string
  /** The matchup's main event ticker (KXNBAGAME-26DEC20DETBOS) and every event Kalshi files under it (spreads, totals). */
  event: string
  events: string[]
  title: string
  start: string
  state: 'pre' | 'in' | 'post'
  /** Scoreboard line: "Q4 6:45", "45+2'", "Set 2", "Final". */
  detail: string
  home: number | null
  away: number | null
  period: number | null
  clock: string | null
  lastPlay: string | null
  possession: 'home' | 'away' | null
  winner: string | null
  /** Each side's last five results as W or L, newest first, when Kalshi lists them. */
  homeForm: string[]
  awayForm: string[]
  venue: string | null
  /** Tennis: the tournament and round, the two players' Kalshi ids, games per set, sets won and the point score in the current game. */
  tournament: string | null
  round: string | null
  p1Id: string | null
  p2Id: string | null
  sets: [number, number][]
  setsWon: [number, number] | null
  /** Games (or match-tiebreak points) in the set being played, player 1 first. */
  games: [number, number] | null
  points: [string, string] | null
  /** The deciding set is a ten-point match tiebreak (most Challenger and ITF events). */
  matchTiebreak: boolean
  delayed: boolean
}

type Loose = Record<string, unknown>
const obj = (value: unknown): Loose => value && typeof value === 'object' && !Array.isArray(value) ? value as Loose : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []
const text = (value: unknown, max = 120) => typeof value === 'string' ? value.slice(0, max) : typeof value === 'number' ? String(value) : ''
const numberOr = (...values: unknown[]) => {
  for (const value of values) {
    if (value === null || value === undefined || value === '') continue
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

const FINAL = /^(closed|complete|completed|ended|final|finished|co|ft|aet|ap)$/i
const LIVE = /^(live|inprogress|in_progress|started|halftime|p|1h|2h|ht|ot)$/i

function form(games: unknown) {
  return list(games).slice(0, 5).map(game => obj(game).winner === true ? 'W' : obj(game).winner === false ? 'L' : '').filter(Boolean)
}

/** One milestone from Kalshi's `/milestones` list, before any live data is joined to it. */
export function readMilestone(raw: unknown, now: number): KalshiLive | null {
  const milestone = obj(raw)
  const details = obj(milestone.details)
  const id = text(milestone.id, 60)
  const event = text(details.main_game_event_ticker, 80) || text(list(milestone.primary_event_tickers)[0], 80)
  if (!id || !event) return null
  const start = text(milestone.start_date, 40)
  const status = text(details.status, 20)
  const started = Date.parse(start) <= now
  const state: KalshiLive['state'] = FINAL.test(status) ? 'post' : LIVE.test(status) || (started && /^(p|started)$/i.test(status)) ? 'in' : 'pre'
  const venue = obj(details.venue)
  return {
    id, event,
    events: list(milestone.primary_event_tickers).map(item => text(item, 80)).filter(Boolean).slice(0, 40),
    title: text(milestone.title, 120),
    start, state,
    detail: state === 'post' ? 'Final' : '',
    home: null, away: null, period: null, clock: null, lastPlay: null, possession: null, winner: null,
    homeForm: form(details.home_last_games), awayForm: form(details.away_last_games),
    venue: text(venue.name, 80) || null,
    tournament: text(details.tournament_name, 80) || null,
    round: text(details.round, 40) || null,
    p1Id: text(details.first_competitor_id, 60) || null,
    p2Id: text(details.second_competitor_id, 60) || null,
    sets: [], setsWon: null, games: null, points: null, matchTiebreak: false, delayed: false,
  }
}

function periodLabel(type: string, period: number | null, sport: string) {
  if (period === null) return ''
  if (/quarter/i.test(type) || sport === 'football') return period > 4 ? 'OT' : `Q${period}`
  if (/half/i.test(type)) return period > 2 ? 'ET' : `H${period}`
  if (sport === 'hockey') return period > 3 ? 'OT' : `P${period}`
  return `P${period}`
}

/** Joins one `/live_data` reading onto its milestone: scores, period and clock, last play, possession; for tennis the games per set and the point score. */
export function applyLiveData(base: KalshiLive, raw: unknown, type: string): KalshiLive {
  const details = obj(obj(raw).details)
  const status = text(details.status, 20)
  const widget = text(details.widget_status, 20)
  const winner = text(details.winner, 60) || null
  const ended = Boolean(winner) || FINAL.test(status) || FINAL.test(widget) || /^(ended|closed)$/i.test(text(details.match_status, 20)) || /^ft$/i.test(text(details.half, 10))
  const live = !ended && (LIVE.test(status) || LIVE.test(widget))
  const state: KalshiLive['state'] = ended ? 'post' : live ? 'in' : base.state
  if (/tennis/.test(type)) {
    const one = list(details.competitor1_round_scores).map(obj)
    const two = list(details.competitor2_round_scores).map(obj)
    const sets = one.map((set, index) => [numberOr(set.score) ?? 0, numberOr(two[index]?.score) ?? 0] as [number, number])
    const won = [numberOr(details.competitor1_overall_score) ?? 0, numberOr(details.competitor2_overall_score) ?? 0] as [number, number]
    const points = [text(obj(details.competitor1_statistics).gamescore, 4), text(obj(details.competitor2_statistics).gamescore, 4)] as [string, string]
    const current = sets.length
    const ongoing = one.findIndex(set => set.outcome === 'ongoing')
    return {
      ...base, state, winner,
      p1Id: text(details.competitor1_id, 60) || base.p1Id,
      p2Id: text(details.competitor2_id, 60) || base.p2Id,
      sets, setsWon: won,
      games: ongoing >= 0 ? sets[ongoing] : live ? [0, 0] : null,
      points: live && (points[0] || points[1]) ? points : null,
      matchTiebreak: /matchtiebreak/i.test(text(details.last_set_scoring_type, 30)),
      delayed: details.live_data_delayed === true,
      detail: ended ? 'Final' : live ? `Set ${Math.max(current, 1)}` : base.detail,
    }
  }
  const sport = /basketball/.test(type) ? 'basketball' : /football/.test(type) ? 'football' : /hockey/.test(type) ? 'hockey' : /soccer/.test(type) ? 'soccer' : 'other'
  const home = numberOr(details.home_points, details.home_same_game_score, details.home_score, details.home_regulation_score)
  const away = numberOr(details.away_points, details.away_same_game_score, details.away_score, details.away_regulation_score)
  const period = numberOr(details.period, details.quarter)
  const clock = text(details.period_remaining_time, 12) || text(details.clock, 12) || text(details.match_time, 12) || null
  const half = text(details.half, 8)
  const lastPlay = typeof details.last_play === 'string' ? details.last_play.slice(0, 160) : text(obj(details.last_play).description, 160) || null
  const possession = details.possession === 'home' || details.possession === 'away' ? details.possession : null
  const label = sport === 'soccer' ? (half && !/^ft$/i.test(half) ? half.toUpperCase() : '') : periodLabel(text(details.period_type, 20), period, sport)
  return {
    ...base, state, winner, home, away, period, clock, lastPlay, possession,
    delayed: details.live_data_delayed === true,
    detail: ended ? 'Final' : live ? [label, clock && clock !== '00:00' ? clock : ''].filter(Boolean).join(' ') || 'Live' : base.detail,
  }
}

/** Kalshi's live score for an event ticker of any of the matchup's markets (game, total, spread). */
export function liveIndex(items: readonly KalshiLive[]) {
  const index = new Map<string, KalshiLive>()
  for (const item of items) for (const event of [item.event, ...item.events]) if (!index.has(event)) index.set(event, item)
  return index
}
