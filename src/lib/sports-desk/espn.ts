import type { InjuryStatus, SportId } from './types'

export interface EspnLeague {
  path: string
  groups?: string
  limit?: number
  football: boolean
  historyDays: number
}

export const ESPN_LEAGUES: Record<SportId, EspnLeague> = {
  NBA: { path: 'basketball/nba', football: false, historyDays: 56 },
  NCAAB: { path: 'basketball/mens-college-basketball', groups: '50', limit: 400, football: false, historyDays: 42 },
  NFL: { path: 'football/nfl', football: true, historyDays: 0 },
  NCAAF: { path: 'football/college-football', groups: '80', limit: 300, football: true, historyDays: 0 },
  MLB: { path: 'baseball/mlb', football: false, historyDays: 56 },
  NHL: { path: 'hockey/nhl', football: false, historyDays: 56 },
}

export interface EspnTeam {
  id: string
  abbr: string
  name: string
  location: string
  displayName: string
  shortName: string
}

export type EspnState = 'pre' | 'in' | 'post'

export interface EspnEvent {
  id: string
  date: string
  state: EspnState
  completed: boolean
  period: number
  clock: number
  detail: string
  neutral: boolean
  home: EspnSide
  away: EspnSide
  possession: string | null
  week: number | null
  seasonType: number | null
  /** Down and distance or the last play, while the matchup is on. */
  note?: string
  venue?: string
  broadcast?: string
  /** Where it is played, for the weather read; indoor venues skip it. */
  city?: string
  region?: string
  indoor?: boolean
}

export interface EspnSide extends EspnTeam {
  score: number
  record?: string
  rank?: number
  line?: number[]
}

export interface EspnScoreboard {
  events: EspnEvent[]
  week: number | null
  seasonType: number | null
  season: number | null
}

export interface EspnInjury {
  teamId: string
  teamName: string
  player: string
  position: string
  status: InjuryStatus
  detail: string
}

const text = (value: unknown, max = 80) => typeof value === 'string' ? value.slice(0, max) : typeof value === 'number' ? String(value) : ''
const number = (value: unknown) => {
  const parsed = typeof value === 'number' ? value : Number(typeof value === 'object' && value && 'value' in value ? (value as { value: unknown }).value : value)
  return Number.isFinite(parsed) ? parsed : 0
}
type Loose = Record<string, unknown>
const obj = (value: unknown): Loose => value && typeof value === 'object' && !Array.isArray(value) ? value as Loose : {}
const list = (value: unknown): unknown[] => Array.isArray(value) ? value : []

function readLine(raw: unknown) {
  const line = list(raw).map(entry => number(obj(entry).value ?? obj(entry).displayValue))
  return line.length ? line.slice(0, 20) : undefined
}

function readRecord(raw: unknown) {
  const records = list(raw).map(obj)
  const overall = records.find(entry => entry.type === 'total' || entry.name === 'overall' || entry.name === 'All Splits') ?? records[0]
  const summary = overall ? text(overall.summary ?? overall.displayValue, 16) : ''
  return summary || undefined
}

function readRank(raw: unknown) {
  const rank = number(obj(raw).current)
  return rank >= 1 && rank <= 25 ? rank : undefined
}

/** One competitor's team, score, record, poll rank and line score. */
function readSide(raw: Loose): EspnSide {
  return {
    ...readTeam(raw.team),
    score: number(raw.score),
    record: readRecord(raw.records ?? raw.record),
    rank: readRank(raw.curatedRank),
    line: readLine(raw.linescores),
  }
}

function readTeam(raw: unknown): EspnTeam {
  const team = obj(raw)
  return {
    id: text(team.id, 20),
    abbr: text(team.abbreviation, 8).toUpperCase(),
    name: text(team.name),
    location: text(team.location),
    displayName: text(team.displayName) || [text(team.location), text(team.name)].filter(Boolean).join(' '),
    shortName: text(team.shortDisplayName),
  }
}

/** Reads one ESPN site-API scoreboard into plain events; anything without two competitors and ids is left out. */
export function parseScoreboard(raw: unknown): EspnScoreboard {
  const root = obj(raw)
  const events: EspnEvent[] = []
  for (const item of list(root.events)) {
    const event = obj(item)
    const competition = obj(list(event.competitions)[0])
    const competitors = list(competition.competitors).map(obj)
    const homeRaw = competitors.find(entry => entry.homeAway === 'home')
    const awayRaw = competitors.find(entry => entry.homeAway === 'away')
    if (!homeRaw || !awayRaw) continue
    const status = obj(event.status ?? competition.status)
    const type = obj(status.type)
    const home = readSide(homeRaw)
    const away = readSide(awayRaw)
    if (!home.id || !away.id) continue
    const state = (['pre', 'in', 'post'] as const).find(value => value === type.state) ?? 'pre'
    const situation = obj(competition.situation)
    const possession = text(situation.possession, 20) || null
    const note = text(situation.downDistanceText, 80) || text(obj(situation.lastPlay).text, 140)
    const venueRaw = obj(competition.venue)
    const venue = text(venueRaw.fullName, 80)
    const address = obj(venueRaw.address)
    const city = text(address.city, 60)
    const region = text(address.state, 40) || text(address.country, 40)
    const broadcast = list(competition.broadcasts).flatMap(entry => list(obj(entry).names)).map(name => text(name, 24)).filter(Boolean).slice(0, 2).join(', ')
    events.push({
      id: text(event.id, 24),
      date: text(event.date, 40),
      state,
      completed: type.completed === true,
      period: number(status.period),
      clock: number(status.clock),
      detail: text(type.shortDetail ?? type.detail, 60),
      neutral: competition.neutralSite === true,
      home,
      away,
      possession: possession === home.id ? 'home' : possession === away.id ? 'away' : null,
      week: obj(event.week).number !== undefined ? number(obj(event.week).number) : null,
      seasonType: obj(event.season).type !== undefined ? number(obj(event.season).type) : null,
      ...(note && state === 'in' ? { note } : {}),
      ...(venue ? { venue } : {}),
      ...(broadcast ? { broadcast } : {}),
      ...(city ? { city } : {}),
      ...(region ? { region } : {}),
      ...(venueRaw.indoor === true ? { indoor: true } : {}),
    })
  }
  const week = obj(root.week).number !== undefined ? number(obj(root.week).number) : null
  const season = obj(root.season)
  return { events: events.filter(event => event.id), week, seasonType: season.type !== undefined ? number(season.type) : null, season: season.year !== undefined ? number(season.year) : null }
}

export function injuryStatus(value: string): InjuryStatus | null {
  const lower = value.toLowerCase()
  if (/\bout\b|injured reserve|\bir\b|suspend|season/.test(lower)) return 'OUT'
  if (/question|doubt|day-to-day|probable|game-time/.test(lower)) return 'QUESTIONABLE'
  return null
}

/** Reads ESPN's league injury report, which lists teams with their injured players, or a flat list of injuries. */
export function parseInjuries(raw: unknown): EspnInjury[] {
  const root = obj(raw)
  const out: EspnInjury[] = []
  const readOne = (entry: Loose, teamId: string, teamName: string) => {
    const athlete = obj(entry.athlete)
    const status = injuryStatus(text(entry.status) || text(obj(entry.type).description) || text(obj(entry.fantasy).status))
    if (!status) return
    const team = obj(athlete.team)
    out.push({
      teamId: teamId || text(team.id, 20),
      teamName: teamName || text(team.displayName),
      player: text(athlete.displayName),
      position: text(obj(athlete.position).abbreviation, 6),
      status,
      detail: text(entry.shortComment ?? entry.detail ?? entry.longComment, 120),
    })
  }
  for (const item of list(root.injuries)) {
    const entry = obj(item)
    if (Array.isArray(entry.injuries)) {
      const team = obj(entry.team)
      const teamId = text(entry.id, 20) || text(team.id, 20)
      const teamName = text(entry.displayName) || text(team.displayName)
      for (const injury of entry.injuries) readOne(obj(injury), teamId, teamName)
    } else readOne(entry, '', '')
  }
  return out.filter(item => item.player && (item.teamId || item.teamName))
}

/** A scoreboard on any ESPN site-API path (soccer and tennis for the analyzer), by date. */
export function espnPathUrl(path: string, date?: string) {
  return `https://site.api.espn.com/apis/site/v2/sports/${path}/scoreboard${date ? `?dates=${date}` : ''}`
}

export function espnUrl(sport: SportId, query: { date?: string; week?: number; seasonType?: number }) {
  const league = ESPN_LEAGUES[sport]
  const params = new URLSearchParams()
  if (query.date) params.set('dates', query.date)
  if (query.week) params.set('week', String(query.week))
  if (query.seasonType) params.set('seasontype', String(query.seasonType))
  if (league.groups) params.set('groups', league.groups)
  if (league.limit) params.set('limit', String(league.limit))
  const search = params.toString()
  return `https://site.api.espn.com/apis/site/v2/sports/${league.path}/scoreboard${search ? `?${search}` : ''}`
}

export const summaryUrl = (sport: SportId, eventId: string) => `https://site.api.espn.com/apis/site/v2/sports/${ESPN_LEAGUES[sport].path}/summary?event=${encodeURIComponent(eventId)}`

export interface SummaryTeam extends EspnSide { side: 'home' | 'away' }
export interface SummaryStat { label: string; home: string; away: string }
export interface SummaryPlayers { side: 'home' | 'away'; title: string; labels: string[]; rows: { name: string; position: string; starter: boolean; stats: string[] }[]; totals: string[] }
export interface SummaryLeader { side: 'home' | 'away'; category: string; player: string; value: string }
export interface SummaryPlay { text: string; period: number; clock: string; home: number | null; away: number | null; scoring: boolean; side: 'home' | 'away' | null }

/** One matchup's live detail from ESPN's summary feed: line score, team box score, player tables, leaders, the latest plays and ESPN's own win probability. */
export interface EspnSummary {
  eventId: string
  state: EspnState
  detail: string
  home: SummaryTeam
  away: SummaryTeam
  teamStats: SummaryStat[]
  players: SummaryPlayers[]
  leaders: SummaryLeader[]
  plays: SummaryPlay[]
  winProbability: number | null
  situation: string | null
  venue: string | null
  attendance: number | null
  odds: string | null
}

const MAX_ROWS = 14
const MAX_COLUMNS = 16

/** Flattens a team's statistics, which ESPN sends either flat ({ label, displayValue }) or in groups ({ name, stats: [...] }). */
function teamStatList(raw: unknown) {
  const out: { key: string; label: string; value: string }[] = []
  for (const item of list(raw)) {
    const entry = obj(item)
    if (Array.isArray(entry.stats)) {
      const group = text(entry.displayName ?? entry.name, 30)
      for (const inner of entry.stats) {
        const stat = obj(inner)
        const label = text(stat.label ?? stat.displayName ?? stat.abbreviation ?? stat.name, 40)
        if (label) out.push({ key: `${group}:${text(stat.name, 40) || label}`, label: group ? `${label} (${group.toLowerCase()})` : label, value: text(stat.displayValue ?? stat.value, 24) })
      }
      continue
    }
    const label = text(entry.label ?? entry.displayName ?? entry.abbreviation ?? entry.name, 40)
    if (label) out.push({ key: text(entry.name, 40) || label, label, value: text(entry.displayValue ?? entry.value, 24) })
  }
  return out
}

export function parseSummary(raw: unknown, eventId: string): EspnSummary | null {
  const root = obj(raw)
  const header = obj(root.header)
  const competition = obj(list(header.competitions)[0])
  const competitors = list(competition.competitors).map(obj)
  const homeRaw = competitors.find(entry => entry.homeAway === 'home')
  const awayRaw = competitors.find(entry => entry.homeAway === 'away')
  if (!homeRaw || !awayRaw) return null
  const home: SummaryTeam = { ...readSide(homeRaw), side: 'home' }
  const away: SummaryTeam = { ...readSide(awayRaw), side: 'away' }
  if (!home.id || !away.id) return null
  const sideOf = (raw: unknown): 'home' | 'away' | null => {
    const entry = obj(raw)
    const listed = entry.homeAway
    if (listed === 'home' || listed === 'away') return listed
    const id = text(obj(entry.team).id, 20) || text(entry.id, 20)
    return id === home.id ? 'home' : id === away.id ? 'away' : null
  }
  const status = obj(competition.status ?? header.status)
  const type = obj(status.type)
  const state = (['pre', 'in', 'post'] as const).find(value => value === type.state) ?? 'pre'
  const box = obj(root.boxscore)
  const statsBySide: Partial<Record<'home' | 'away', ReturnType<typeof teamStatList>>> = {}
  for (const team of list(box.teams)) {
    const side = sideOf(team)
    if (side) statsBySide[side] = teamStatList(obj(team).statistics)
  }
  const teamStats: SummaryStat[] = []
  const awayStats = new Map((statsBySide.away ?? []).map(stat => [stat.key, stat.value]))
  for (const stat of statsBySide.home ?? []) {
    if (teamStats.length >= 40) break
    teamStats.push({ label: stat.label, home: stat.value, away: awayStats.get(stat.key) ?? '—' })
  }
  const players: SummaryPlayers[] = []
  for (const team of list(box.players)) {
    const side = sideOf(team)
    if (!side) continue
    for (const group of list(obj(team).statistics)) {
      const table = obj(group)
      const labels = list(table.labels).map(label => text(label, 12)).slice(0, MAX_COLUMNS)
      const rows = list(table.athletes).map(obj).filter(entry => list(entry.stats).length && entry.didNotPlay !== true).slice(0, MAX_ROWS).map(entry => {
        const athlete = obj(entry.athlete)
        return {
          name: text(athlete.shortName ?? athlete.displayName, 40) || text(athlete.displayName, 40),
          position: text(obj(athlete.position).abbreviation, 6),
          starter: entry.starter === true,
          stats: list(entry.stats).map(value => text(value, 12)).slice(0, MAX_COLUMNS),
        }
      }).filter(row => row.name)
      if (!labels.length || !rows.length) continue
      players.push({ side, title: text(table.text ?? table.displayName ?? table.name, 30) || 'Players', labels, rows, totals: list(table.totals).map(value => text(value, 12)).slice(0, MAX_COLUMNS) })
    }
  }
  const leaders: SummaryLeader[] = []
  for (const team of list(root.leaders)) {
    const side = sideOf(team)
    if (!side) continue
    for (const category of list(obj(team).leaders).slice(0, 4)) {
      const entry = obj(category)
      const top = obj(list(entry.leaders)[0])
      const player = text(obj(top.athlete).displayName, 40)
      if (player) leaders.push({ side, category: text(entry.displayName ?? entry.name, 30), player, value: text(top.displayValue, 60) })
    }
  }
  const drives = obj(root.drives)
  const rawPlays = list(root.plays).length ? list(root.plays)
    : list(obj(drives.current).plays).length ? list(obj(drives.current).plays)
      : list(root.scoringPlays)
  const plays: SummaryPlay[] = rawPlays.slice(-10).reverse().map(obj).map(play => ({
    text: text(play.text ?? play.shortText, 160),
    period: number(obj(play.period).number),
    clock: text(obj(play.clock).displayValue, 10),
    home: play.homeScore !== undefined ? number(play.homeScore) : null,
    away: play.awayScore !== undefined ? number(play.awayScore) : null,
    scoring: play.scoringPlay === true,
    side: sideOf(play.team ? { team: play.team } : {}),
  })).filter(play => play.text)
  const probabilities = list(root.winprobability).map(obj)
  const last = probabilities[probabilities.length - 1]
  const winProbability = last && last.homeWinPercentage !== undefined ? Math.min(Math.max(number(last.homeWinPercentage), 0), 1) : null
  const situation = obj(root.situation)
  const info = obj(root.gameInfo)
  const pick = obj(list(root.pickcenter)[0])
  const spread = text(pick.details, 30)
  const total = pick.overUnder !== undefined ? number(pick.overUnder) : 0
  const odds = [spread && `Line ${spread}`, total && `O/U ${total}`].filter(Boolean).join(' · ')
  return {
    eventId,
    state,
    detail: text(type.shortDetail ?? type.detail, 60),
    home,
    away,
    teamStats,
    players,
    leaders,
    plays,
    winProbability,
    situation: (text(situation.downDistanceText, 80) || text(obj(situation.lastPlay).text, 160) || text(obj(drives.current).description, 80)) || null,
    venue: text(obj(info.venue).fullName, 80) || null,
    attendance: info.attendance !== undefined && number(info.attendance) > 0 ? number(info.attendance) : null,
    odds: odds || null,
  }
}

export const injuriesUrl = (sport: SportId) => `https://site.api.espn.com/apis/site/v2/sports/${ESPN_LEAGUES[sport].path}/injuries`

export function dateKey(date: Date) {
  return `${date.getUTCFullYear()}${String(date.getUTCMonth() + 1).padStart(2, '0')}${String(date.getUTCDate()).padStart(2, '0')}`
}

/** ESPN dates its scoreboards by US Eastern day; this is that day for a moment in time. */
export function easternDay(at: number) {
  const parts = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).formatToParts(new Date(at))
  const get = (type: string) => parts.find(part => part.type === type)?.value ?? ''
  return `${get('year')}${get('month')}${get('day')}`
}

export function shiftDay(day: string, offset: number) {
  const date = new Date(Date.UTC(Number(day.slice(0, 4)), Number(day.slice(4, 6)) - 1, Number(day.slice(6, 8)) + offset))
  return dateKey(date)
}
