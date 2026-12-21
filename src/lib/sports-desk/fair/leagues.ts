import type { SportId } from '../types'

export type ProKind = 'team' | 'tennis'
export type SportGroup = 'Basketball' | 'Football' | 'Hockey' | 'Baseball' | 'Soccer' | 'Tennis'
export type SeriesKind = 'winner' | 'total' | 'spread' | 'games'

/** Every league the analyzer can price. `sport` links the six desk sports to their trained models; the rest are priced by the scoring model alone. */
export interface ProLeague {
  key: string
  label: string
  short: string
  group: SportGroup
  kind: ProKind
  sport: SportId | null
  /** ESPN site-API path, e.g. soccer/eng.1. */
  espn: string
  /**
   * The Kalshi series the analyzer reads, by kind: only full-matchup winners, totals and spreads (tennis: singles match winners and total games).
   * Kalshi lists hundreds of other series under the same prefixes (quarters, halves, props, futures, other leagues), so these are named one by one.
   */
  series: Partial<Record<SeriesKind, string[]>>
  /** How Kalshi's live-score feed names this league: a milestone competition, or for tennis the milestone type and gender. */
  milestones: { competition?: string; type?: string; gender?: 'men' | 'women' }
  draws: boolean
  historyDays: number
  periods: number
  periodSeconds: number
  outdoor: boolean
  /** Loaded when the page opens; the rest load when their league is picked. */
  initial: boolean
}

const team = (prefix: string) => ({ winner: [`${prefix}GAME`], total: [`${prefix}TOTAL`], spread: [`${prefix}SPREAD`] })

export const PRO_LEAGUES: ProLeague[] = [
  { key: 'NBA', label: 'Pro basketball', short: 'NBA', group: 'Basketball', kind: 'team', sport: 'NBA', espn: 'basketball/nba', series: team('KXNBA'), milestones: { competition: 'NBA' }, draws: false, historyDays: 56, periods: 4, periodSeconds: 720, outdoor: false, initial: true },
  { key: 'NCAAB', label: 'College basketball', short: 'NCAAB', group: 'Basketball', kind: 'team', sport: 'NCAAB', espn: 'basketball/mens-college-basketball', series: team('KXNCAAMB'), milestones: { competition: 'NCAAMB' }, draws: false, historyDays: 42, periods: 2, periodSeconds: 1200, outdoor: false, initial: true },
  { key: 'NCAAW', label: "Women's college basketball", short: 'NCAAW', group: 'Basketball', kind: 'team', sport: null, espn: 'basketball/womens-college-basketball', series: team('KXNCAAWB'), milestones: { competition: 'NCAAWB' }, draws: false, historyDays: 42, periods: 4, periodSeconds: 600, outdoor: false, initial: false },
  { key: 'NFL', label: 'Pro football', short: 'NFL', group: 'Football', kind: 'team', sport: 'NFL', espn: 'football/nfl', series: team('KXNFL'), milestones: { competition: 'NFL' }, draws: false, historyDays: 0, periods: 4, periodSeconds: 900, outdoor: true, initial: true },
  { key: 'NCAAF', label: 'College football', short: 'NCAAF', group: 'Football', kind: 'team', sport: 'NCAAF', espn: 'football/college-football', series: team('KXNCAAF'), milestones: { competition: 'NCAAFB' }, draws: false, historyDays: 0, periods: 4, periodSeconds: 900, outdoor: true, initial: false },
  { key: 'NHL', label: 'Pro hockey', short: 'NHL', group: 'Hockey', kind: 'team', sport: 'NHL', espn: 'hockey/nhl', series: team('KXNHL'), milestones: { competition: 'NHL' }, draws: false, historyDays: 56, periods: 3, periodSeconds: 1200, outdoor: false, initial: true },
  { key: 'MLB', label: 'Pro baseball', short: 'MLB', group: 'Baseball', kind: 'team', sport: 'MLB', espn: 'baseball/mlb', series: team('KXMLB'), milestones: { competition: 'MLB' }, draws: false, historyDays: 56, periods: 9, periodSeconds: 360, outdoor: true, initial: false },
  { key: 'EPL', label: 'Premier League', short: 'EPL', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/eng.1', series: team('KXEPL'), milestones: { competition: 'EPL' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: true },
  { key: 'UCL', label: 'Champions League', short: 'UCL', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/uefa.champions', series: team('KXUCL'), milestones: { competition: 'Champions League' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'LALIGA', label: 'La Liga', short: 'La Liga', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/esp.1', series: team('KXLALIGA'), milestones: { competition: 'La Liga' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'SERIEA', label: 'Serie A', short: 'Serie A', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/ita.1', series: team('KXSERIEA'), milestones: { competition: 'Serie A' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'BUNDESLIGA', label: 'Bundesliga', short: 'Bundesliga', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/ger.1', series: team('KXBUNDESLIGA'), milestones: { competition: 'Bundesliga' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'LIGUE1', label: 'Ligue 1', short: 'Ligue 1', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/fra.1', series: team('KXLIGUE1'), milestones: { competition: 'Ligue 1' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'MLS', label: 'MLS', short: 'MLS', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/usa.1', series: team('KXMLS'), milestones: { competition: 'MLS' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'EFL', label: 'EFL Championship', short: 'EFL Champ.', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/eng.2', series: team('KXEFLCHAMPIONSHIP'), milestones: { competition: 'EFL Championship' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'SCOTPREM', label: 'Scottish Premiership', short: 'Scot. Prem.', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/sco.1', series: team('KXSCOTTISHPREM'), milestones: { competition: 'Scottish Premiership' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'EREDIVISIE', label: 'Eredivisie', short: 'Eredivisie', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/ned.1', series: team('KXEREDIVISIE'), milestones: { competition: 'Eredivisie' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'LIGAPORTUGAL', label: 'Liga Portugal', short: 'Liga Portugal', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/por.1', series: team('KXLIGAPORTUGAL'), milestones: { competition: 'Liga Portugal' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'SUPERLIG', label: 'Turkish Süper Lig', short: 'Süper Lig', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/tur.1', series: team('KXSUPERLIG'), milestones: { competition: 'Super Lig' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'SAUDIPL', label: 'Saudi Pro League', short: 'Saudi PL', group: 'Soccer', kind: 'team', sport: null, espn: 'soccer/ksa.1', series: team('KXSAUDIPL'), milestones: { competition: 'Saudi Pro League' }, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'ATP', label: "Men's tennis: ATP, Challenger, ITF", short: 'ATP', group: 'Tennis', kind: 'tennis', sport: null, espn: 'tennis/atp', series: { winner: ['KXATPMATCH', 'KXATPCHALLENGERMATCH', 'KXCHALLENGERMATCH', 'KXITFMATCH'], games: ['KXATPGTOTAL', 'KXATPGAMETOTAL'] }, milestones: { type: 'tennis_tournament_singles', gender: 'men' }, draws: false, historyDays: 84, periods: 0, periodSeconds: 0, outdoor: true, initial: true },
  { key: 'WTA', label: "Women's tennis: WTA, WTA 125, ITF", short: 'WTA', group: 'Tennis', kind: 'tennis', sport: null, espn: 'tennis/wta', series: { winner: ['KXWTAMATCH', 'KXWTACHALLENGERMATCH', 'KXITFWMATCH'], games: ['KXWTAGTOTAL'] }, milestones: { type: 'tennis_tournament_singles', gender: 'women' }, draws: false, historyDays: 84, periods: 0, periodSeconds: 0, outdoor: true, initial: true },
]

export const LEAGUE_BY_KEY: Record<string, ProLeague> = Object.fromEntries(PRO_LEAGUES.map(league => [league.key, league]))

export const SPORT_GROUPS: SportGroup[] = ['Basketball', 'Football', 'Hockey', 'Soccer', 'Tennis', 'Baseball']

/** Every series a league reads, with its kind. */
export const leagueSeries = (league: ProLeague) => (Object.entries(league.series) as [SeriesKind, string[]][]).flatMap(([kind, list]) => list.map(ticker => ({ ticker, kind })))

/** Leagues the server may read from ESPN for the analyzer that the desk's own ESPN route does not cover. */
export const EXTRA_ESPN_PATHS: Record<string, string> = Object.fromEntries(PRO_LEAGUES.filter(league => !league.sport).map(league => [league.key, league.espn]))
