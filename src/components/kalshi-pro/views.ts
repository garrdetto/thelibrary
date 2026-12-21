import type { ViewOption } from './ViewSettings'

export type GamesView = 'suggested' | 'model' | 'payout' | 'lines' | 'lastPlay' | 'suggestion' | 'volume'
export const GAMES_DEFAULTS: Record<GamesView, boolean> = { suggested: true, model: true, payout: true, lines: true, lastPlay: true, suggestion: true, volume: true }
export const GAMES_OPTIONS: ViewOption<GamesView>[] = [
  { id: 'suggested', label: 'Suggested strip' },
  { id: 'model', label: 'Model chance and edge' },
  { id: 'payout', label: 'Payout (1.04x) on Yes / No' },
  { id: 'lines', label: 'Spread and total lines' },
  { id: 'suggestion', label: 'Suggestion box on cards' },
  { id: 'lastPlay', label: 'Last play' },
  { id: 'volume', label: 'Volume' },
]

export type UnderView = 'about' | 'readings' | 'odds' | 'stats' | 'apy'
export const UNDER_DEFAULTS: Record<UnderView, boolean> = { about: true, readings: true, odds: true, stats: true, apy: true }
export const UNDER_OPTIONS: ViewOption<UnderView>[] = [
  { id: 'about', label: 'How flags are chosen' },
  { id: 'odds', label: 'Kalshi odds and percentages' },
  { id: 'readings', label: 'Readings and sources' },
  { id: 'stats', label: 'EV, Kelly and spread' },
  { id: 'apy', label: 'APY and bias' },
]

export type CombosView = 'quick' | 'legOdds' | 'note'
export const COMBOS_DEFAULTS: Record<CombosView, boolean> = { quick: true, legOdds: true, note: true }
export const COMBOS_OPTIONS: ViewOption<CombosView>[] = [
  { id: 'quick', label: 'One-tap combos' },
  { id: 'legOdds', label: 'Each leg’s odds and percentages' },
  { id: 'note', label: 'Explanation' },
]

export type MarketsView = 'odds' | 'volume' | 'starts' | 'projection'
export const MARKETS_DEFAULTS: Record<MarketsView, boolean> = { odds: true, volume: true, starts: true, projection: true }
export const MARKETS_OPTIONS: ViewOption<MarketsView>[] = [
  { id: 'odds', label: 'Payout and implied %' },
  { id: 'volume', label: 'Volume' },
  { id: 'starts', label: 'Start time' },
  { id: 'projection', label: 'Projection' },
]

export type ResearchView = 'about' | 'odds' | 'stats' | 'flags'
export const RESEARCH_DEFAULTS: Record<ResearchView, boolean> = { about: true, odds: true, stats: true, flags: true }
export const RESEARCH_OPTIONS: ViewOption<ResearchView>[] = [
  { id: 'about', label: 'How the research works' },
  { id: 'odds', label: 'Kalshi odds and percentages' },
  { id: 'stats', label: 'EV, z and stake' },
  { id: 'flags', label: 'Reasons list' },
]

export type ProjectionsView = 'adjustments' | 'modelSim' | 'fit'
export const PROJECTIONS_DEFAULTS: Record<ProjectionsView, boolean> = { adjustments: true, modelSim: true, fit: true }
export const PROJECTIONS_OPTIONS: ViewOption<ProjectionsView>[] = [
  { id: 'modelSim', label: 'Model / simulation split' },
  { id: 'adjustments', label: 'Adjustments' },
  { id: 'fit', label: 'Model fit by league' },
]
