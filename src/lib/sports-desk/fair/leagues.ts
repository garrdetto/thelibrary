import type { SportId } from '../types'

export type ProKind = 'team' | 'tennis'

/** Every league the analyzer can price. `sport` links the six desk sports to their trained models; the rest are priced by the scoring model alone. */
export interface ProLeague {
  key: string
  label: string
  short: string
  kind: ProKind
  sport: SportId | null
  /** ESPN site-API path, e.g. soccer/eng.1. */
  espn: string
  /** Kalshi series tickers start with one of these, or their titles contain one of the words. */
  kalshiPrefixes: string[]
  kalshiWords: RegExp
  draws: boolean
  historyDays: number
  periods: number
  periodSeconds: number
  outdoor: boolean
  /** Loaded when the page opens; the rest load when their chip is picked. */
  initial: boolean
}

export const PRO_LEAGUES: ProLeague[] = [
  { key: 'NBA', label: 'Pro basketball', short: 'NBA', kind: 'team', sport: 'NBA', espn: 'basketball/nba', kalshiPrefixes: ['KXNBA'], kalshiWords: /\bNBA\b|pro basketball/i, draws: false, historyDays: 56, periods: 4, periodSeconds: 720, outdoor: false, initial: true },
  { key: 'NFL', label: 'Pro football', short: 'NFL', kind: 'team', sport: 'NFL', espn: 'football/nfl', kalshiPrefixes: ['KXNFL'], kalshiWords: /\bNFL\b|pro football/i, draws: false, historyDays: 0, periods: 4, periodSeconds: 900, outdoor: true, initial: true },
  { key: 'NHL', label: 'Pro hockey', short: 'NHL', kind: 'team', sport: 'NHL', espn: 'hockey/nhl', kalshiPrefixes: ['KXNHL'], kalshiWords: /\bNHL\b|pro hockey/i, draws: false, historyDays: 56, periods: 3, periodSeconds: 1200, outdoor: false, initial: true },
  { key: 'NCAAB', label: 'College basketball', short: 'NCAAB', kind: 'team', sport: 'NCAAB', espn: 'basketball/mens-college-basketball', kalshiPrefixes: ['KXNCAAMB'], kalshiWords: /college basketball|NCAA men/i, draws: false, historyDays: 42, periods: 2, periodSeconds: 1200, outdoor: false, initial: true },
  { key: 'NCAAF', label: 'College football', short: 'NCAAF', kind: 'team', sport: 'NCAAF', espn: 'football/college-football', kalshiPrefixes: ['KXNCAAF'], kalshiWords: /college football/i, draws: false, historyDays: 0, periods: 4, periodSeconds: 900, outdoor: true, initial: false },
  { key: 'MLB', label: 'Pro baseball', short: 'MLB', kind: 'team', sport: 'MLB', espn: 'baseball/mlb', kalshiPrefixes: ['KXMLB'], kalshiWords: /\bMLB\b|pro baseball/i, draws: false, historyDays: 56, periods: 9, periodSeconds: 360, outdoor: true, initial: false },
  { key: 'EPL', label: 'Premier League', short: 'EPL', kind: 'team', sport: null, espn: 'soccer/eng.1', kalshiPrefixes: ['KXEPL'], kalshiWords: /premier league|\bEPL\b/i, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: true },
  { key: 'LALIGA', label: 'La Liga', short: 'LIGA', kind: 'team', sport: null, espn: 'soccer/esp.1', kalshiPrefixes: ['KXLALIGA'], kalshiWords: /la liga/i, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'SERIEA', label: 'Serie A', short: 'SERIE A', kind: 'team', sport: null, espn: 'soccer/ita.1', kalshiPrefixes: ['KXSERIEA'], kalshiWords: /serie a/i, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'BUNDESLIGA', label: 'Bundesliga', short: 'BUNDES', kind: 'team', sport: null, espn: 'soccer/ger.1', kalshiPrefixes: ['KXBUNDESLIGA'], kalshiWords: /bundesliga/i, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'LIGUE1', label: 'Ligue 1', short: 'LIGUE 1', kind: 'team', sport: null, espn: 'soccer/fra.1', kalshiPrefixes: ['KXLIGUE1'], kalshiWords: /ligue 1/i, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'UCL', label: 'Champions League', short: 'UCL', kind: 'team', sport: null, espn: 'soccer/uefa.champions', kalshiPrefixes: ['KXUCL'], kalshiWords: /champions league/i, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'MLS', label: 'MLS', short: 'MLS', kind: 'team', sport: null, espn: 'soccer/usa.1', kalshiPrefixes: ['KXMLS'], kalshiWords: /\bMLS\b|major league soccer/i, draws: true, historyDays: 98, periods: 2, periodSeconds: 2700, outdoor: true, initial: false },
  { key: 'ATP', label: "Men's tennis: ATP, Challenger, ITF", short: 'ATP', kind: 'tennis', sport: null, espn: 'tennis/atp', kalshiPrefixes: ['KXATP', 'KXCHALLENGER', 'KXITFMATCH'], kalshiWords: /\bATP\b|challenger/i, draws: false, historyDays: 84, periods: 0, periodSeconds: 0, outdoor: true, initial: true },
  { key: 'WTA', label: "Women's tennis: WTA, WTA 125, ITF", short: 'WTA', kind: 'tennis', sport: null, espn: 'tennis/wta', kalshiPrefixes: ['KXWTA', 'KXITFW'], kalshiWords: /\bWTA\b/i, draws: false, historyDays: 84, periods: 0, periodSeconds: 0, outdoor: true, initial: true },
]

export const LEAGUE_BY_KEY: Record<string, ProLeague> = Object.fromEntries(PRO_LEAGUES.map(league => [league.key, league]))

/** Leagues the server may read from ESPN for the analyzer that the desk's own ESPN route does not cover. */
export const EXTRA_ESPN_PATHS: Record<string, string> = Object.fromEntries(PRO_LEAGUES.filter(league => !league.sport).map(league => [league.key, league.espn]))
