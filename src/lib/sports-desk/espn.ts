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
  home: EspnTeam & { score: number }
  away: EspnTeam & { score: number }
  possession: string | null
  week: number | null
  seasonType: number | null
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
    const home = { ...readTeam(homeRaw.team), score: number(homeRaw.score) }
    const away = { ...readTeam(awayRaw.team), score: number(awayRaw.score) }
    if (!home.id || !away.id) continue
    const state = (['pre', 'in', 'post'] as const).find(value => value === type.state) ?? 'pre'
    const situation = obj(competition.situation)
    const possession = text(situation.possession, 20) || null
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
