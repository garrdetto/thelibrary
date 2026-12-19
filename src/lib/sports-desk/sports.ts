import type { MetricDef, SportDef, SportId } from './types'

const m = (key: string, label: string, short: string, base: number, sd: number, higherIsBetter: boolean, side: MetricDef['side'], weight: number, digits: number, adjust = true): MetricDef =>
  ({ key, label, short, base, sd, higherIsBetter, side, weight, adjust, digits })

const basketball = (college: boolean): MetricDef[] => [
  m('ortg', 'Offensive rating (pts/100 poss)', 'ORtg', college ? 106 : 115, college ? 8 : 6, true, 'off', 1.0, 1),
  m('drtg', 'Defensive rating (pts/100 poss allowed)', 'DRtg', college ? 106 : 115, college ? 8 : 6, false, 'def', 1.0, 1),
  m('efg', 'Effective field goal %', 'eFG%', college ? 50.5 : 54.5, college ? 4 : 3.2, true, 'off', 0.8, 1),
  m('tov', 'Turnover rate %', 'TOV%', college ? 17 : 13, college ? 2.6 : 1.9, false, 'off', 0.5, 1),
  m('orb', 'Offensive rebound %', 'ORB%', college ? 29 : 26, 4, true, 'off', 0.45, 1),
  m('ftr', 'Free throw rate (FTA/FGA)', 'FTR', college ? 0.31 : 0.25, 0.05, true, 'off', 0.3, 3),
  m('pace', 'Pace (poss/48)', 'Pace', college ? 68 : 99, college ? 3.5 : 3, true, 'pace', 0, 1, false),
]

const football = (college: boolean): MetricDef[] => [
  m('epa', 'EPA per play', 'EPA/play', 0, college ? 0.16 : 0.12, true, 'off', 1.0, 3),
  m('success', 'Offensive success rate %', 'SR%', 44, college ? 6 : 5, true, 'off', 0.8, 1),
  m('defsuccess', 'Defensive success rate allowed %', 'DSR%', 44, college ? 6 : 5, false, 'def', 0.8, 1),
  m('explosive', 'Explosive play rate (20+ yd) %', 'XPL%', college ? 10 : 8.5, 2.6, true, 'off', 0.55, 1),
  m('redzone', 'Red zone TD %', 'RZ TD%', 57, 14, true, 'off', 0.4, 0),
  m('giveaways', 'Giveaways (TO margin input)', 'TO', 1.3, 0.95, false, 'off', 0.5, 0),
  m('plays', 'Plays per matchup', 'Plays', college ? 72 : 64, 5, true, 'pace', 0, 0, false),
]

export const SPORTS: Record<SportId, SportDef> = {
  NBA: {
    id: 'NBA', label: 'Pro basketball', teams: 20, gamesPlayed: 30, slate: 7, marginSd: 12.5, predictability: 0.56, homeEdge: 2.4,
    totalBase: 228, totalSd: 14, periods: 4, periodLabel: 'Q', periodSeconds: 720, simSecondsPerTick: 8, keyStat: 'ortg',
    metrics: basketball(false), bookDepth: 1,
    radar: { offense: ['ortg', 'efg'], defense: ['drtg'], tempo: ['pace'], discipline: ['tov', 'ftr'], possession: ['orb'], health: [] },
  },
  NCAAB: {
    id: 'NCAAB', label: 'College basketball', teams: 24, gamesPlayed: 20, slate: 8, marginSd: 11, predictability: 0.64, homeEdge: 3.2,
    totalBase: 142, totalSd: 13, periods: 2, periodLabel: 'H', periodSeconds: 1200, simSecondsPerTick: 7, keyStat: 'ortg',
    metrics: basketball(true), bookDepth: 0.45,
    radar: { offense: ['ortg', 'efg'], defense: ['drtg'], tempo: ['pace'], discipline: ['tov', 'ftr'], possession: ['orb'], health: [] },
  },
  NFL: {
    id: 'NFL', label: 'Pro football', teams: 32, gamesPlayed: 14, slate: 5, marginSd: 13.5, predictability: 0.5, homeEdge: 1.6,
    totalBase: 44, totalSd: 10, periods: 4, periodLabel: 'Q', periodSeconds: 900, simSecondsPerTick: 10, keyStat: 'epa',
    metrics: football(false), bookDepth: 1.4,
    radar: { offense: ['epa', 'explosive', 'redzone'], defense: ['defsuccess'], tempo: ['plays'], discipline: ['giveaways'], possession: ['success'], health: [] },
  },
  NCAAF: {
    id: 'NCAAF', label: 'College football', teams: 40, gamesPlayed: 12, slate: 5, marginSd: 16, predictability: 0.62, homeEdge: 2.6,
    totalBase: 54, totalSd: 13, periods: 4, periodLabel: 'Q', periodSeconds: 900, simSecondsPerTick: 10, keyStat: 'epa',
    metrics: football(true), bookDepth: 0.6,
    radar: { offense: ['epa', 'explosive', 'redzone'], defense: ['defsuccess'], tempo: ['plays'], discipline: ['giveaways'], possession: ['success'], health: [] },
  },
  MLB: {
    id: 'MLB', label: 'Pro baseball', teams: 16, gamesPlayed: 60, slate: 8, marginSd: 4.2, predictability: 0.3, homeEdge: 0.15,
    totalBase: 8.8, totalSd: 3.2, periods: 9, periodLabel: 'Inn', periodSeconds: 360, simSecondsPerTick: 12, keyStat: 'woba',
    bookDepth: 0.8,
    metrics: [
      m('woba', 'Weighted on-base average', 'wOBA', 0.315, 0.042, true, 'off', 1.0, 3),
      m('xwoba', 'Expected wOBA', 'xwOBA', 0.317, 0.03, true, 'off', 0.9, 3),
      m('fip', 'Starting pitcher FIP', 'FIP', 4.1, 1.05, false, 'def', 1.0, 2),
      m('xfip', 'Starting pitcher xFIP', 'xFIP', 4.05, 0.7, false, 'def', 0.6, 2),
      m('bullpen', 'Bullpen pitches, last 3 days', 'BP L3D', 95, 32, false, 'def', 0.35, 0, false),
    ],
    radar: { offense: ['woba', 'xwoba'], defense: ['fip', 'xfip'], tempo: [], discipline: ['xfip'], possession: ['xwoba'], health: ['bullpen'] },
  },
  NHL: {
    id: 'NHL', label: 'Pro hockey', teams: 16, gamesPlayed: 30, slate: 6, marginSd: 2.45, predictability: 0.34, homeEdge: 0.18,
    totalBase: 6.1, totalSd: 2.2, periods: 3, periodLabel: 'P', periodSeconds: 1200, simSecondsPerTick: 9, keyStat: 'xgf',
    bookDepth: 0.75,
    metrics: [
      m('xgf', '5v5 expected goals for %', 'xGF%', 50, 5.5, true, 'off', 1.0, 1),
      m('cf', '5v5 Corsi for %', 'CF%', 50, 4.2, true, 'off', 0.6, 1),
      m('hdcf', 'High-danger chances for %', 'HDCF%', 50, 7, true, 'off', 0.7, 1),
      m('gsax', 'Goalie goals saved above expected', 'GSAx', 0, 1.5, true, 'def', 0.9, 2),
    ],
    radar: { offense: ['xgf', 'hdcf'], defense: ['gsax'], tempo: ['cf'], discipline: ['cf'], possession: ['cf'], health: [] },
  },
}

export const SPORT_IDS = Object.keys(SPORTS) as SportId[]
export const KALSHI_SERIES: Record<SportId, string> = {
  NBA: 'KXNBAGAME', NFL: 'KXNFLGAME', MLB: 'KXMLBGAME', NHL: 'KXNHLGAME', NCAAB: 'KXNCAAMBGAME', NCAAF: 'KXNCAAFGAME',
}

export function totalSeconds(sport: SportDef) {
  return sport.periods * sport.periodSeconds
}
