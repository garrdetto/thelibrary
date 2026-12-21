export type SportId = 'NBA' | 'NFL' | 'MLB' | 'NHL' | 'NCAAB' | 'NCAAF'
export type MatchupState = 'PRE' | 'LIVE' | 'FINAL'
export type InjuryStatus = 'ACTIVE' | 'QUESTIONABLE' | 'OUT'
export type LegSide = 'yes' | 'no'
export type StateMode = 'live' | 'pre' | 'hybrid'
export type Objective = 'sharpe' | 'ev' | 'anchor'

export interface MetricDef {
  key: string
  label: string
  short: string
  base: number
  sd: number
  higherIsBetter: boolean
  side: 'off' | 'def' | 'pace'
  weight: number
  adjust: boolean
  digits: number
}

export interface SportDef {
  id: SportId
  label: string
  teams: number
  gamesPlayed: number
  slate: number
  marginSd: number
  predictability: number
  homeEdge: number
  totalBase: number
  totalSd: number
  periods: number
  periodLabel: string
  periodSeconds: number
  simSecondsPerTick: number
  keyStat: string
  metrics: MetricDef[]
  radar: Record<RadarAxis, string[]>
  bookDepth: number
}

export type RadarAxis = 'offense' | 'defense' | 'tempo' | 'discipline' | 'possession' | 'health'

export interface Player {
  name: string
  role: string
  impact: number
  status: InjuryStatus
}

export interface Team {
  id: string
  sport: SportId
  city: string
  name: string
  abbr: string
  tz: number
  offense: number
  defense: number
  pace: number
  roster: Player[]
}

export interface GameRecord {
  id: string
  sport: SportId
  day: number
  home: string
  away: string
  homeScore: number
  awayScore: number
  metrics: Record<string, { home: number; away: number }>
  homeRest: number
  awayRest: number
  homeInjury: number
  awayInjury: number
  travel: number
}

export interface L5Row {
  gameId: string
  day: number
  opponent: string
  opponentRating: number
  opponentRank: number
  home: boolean
  scoreFor: number
  scoreAgainst: number
  keyStat: number
  residual: number
  residualZ: number
}

export interface TeamForm {
  teamId: string
  offense: number
  defense: number
  season: number
  perMetric: Record<string, number>
  volatility: number
  rows: L5Row[]
  injuryElo: number
  rest: number
  radar: Record<RadarAxis, number>
}

export interface LiveState {
  homeScore: number
  awayScore: number
  elapsed: number
  total: number
  possession: 'home' | 'away' | null
  pace: number
  /** Points (runs, goals) scored in each period so far, for the line score. */
  lines?: { home: number[]; away: number[] }
}

export interface Probability {
  p: number
  low: number
  high: number
  prior: number
  model: number
  weight: number
  pregame: number
}

export interface BookLevel { price: number; size: number }
export interface OrderBook { yes: BookLevel[]; no: BookLevel[] }

export interface Matchup {
  id: string
  ticker: string
  sport: SportId
  home: string
  away: string
  startsAt: number
  state: MatchupState
  live: LiveState | null
  homeRest: number
  awayRest: number
  travelShift: number
  book: OrderBook
  volume: number
  lastYes: number
  trueHome: number
  result: 'home' | 'away' | null
  finishedAt?: number
  /** Scoreboard extras the real board reads from ESPN. */
  board?: BoardInfo
}

export interface BoardSide {
  record?: string
  rank?: number
  line?: number[]
}

export interface BoardInfo {
  eventId: string
  detail: string
  home: BoardSide
  away: BoardSide
  note?: string
  venue?: string
  broadcast?: string
}

export interface Fill {
  contracts: number
  cost: number
  fee: number
  vwap: number
  bestAsk: number
  slippage: number
  levels: number
  complete: boolean
}

export interface Leg {
  id: string
  matchupId: string
  ticker: string
  sport: SportId
  side: LegSide
  teamId: string
  opponentId: string
  label: string
  state: MatchupState
  prob: Probability
  bestAsk: number
  bestBid: number
  vwap: number
  costPerContract: number
  edge: number
  kelly: number
  injuryFlag: boolean
  netEfficiency: number
}

export interface ComboStats {
  modelProb: number
  bandLow: number
  bandHigh: number
  marketProb: number
  price: number
  fee: number
  costPerContract: number
  payout: number
  edge: number
  returnSd: number
  edgeToVariance: number
  winShare: number
  kellyFraction: number
  stake: number
  contracts: number
  trials: number
}

export interface Combo {
  id: string
  rank: number
  score: number
  legs: Leg[]
  stats: ComboStats
}

export interface ComboRequest {
  sports: SportId[]
  mode: StateMode
  count: number
  /** Legs per slip; 0 lets the solver pick anything from 2 to 6. */
  legs: number
  legFloor: number
  /** Each slip's payout per dollar staked, after the fee (1.25 means $1 returns $1.25 if every leg wins). */
  payoutMin: number
  payoutMax: number
  minEdge: number
  exposureCap: number
  objective: Objective
  bankroll: number
  kellyMultiplier: number
  trials: number
  seed: number
}
