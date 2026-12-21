import type { ViewOption } from '../kalshi-pro/ViewSettings'

export type DeskCombosView = 'stats' | 'band' | 'legOdds' | 'clock' | 'note'
export const DESK_COMBOS_DEFAULTS: Record<DeskCombosView, boolean> = { stats: true, band: true, legOdds: true, clock: true, note: true }
export const DESK_COMBOS_OPTIONS: ViewOption<DeskCombosView>[] = [
  { id: 'stats', label: 'Slip numbers' },
  { id: 'band', label: '90% band' },
  { id: 'legOdds', label: 'Each leg’s Kalshi odds and %' },
  { id: 'clock', label: 'Leg clock and score' },
  { id: 'note', label: 'Solve note' },
]

export type DeskScoreView = 'probability' | 'quotes' | 'records' | 'broadcast' | 'note'
export const DESK_SCORE_DEFAULTS: Record<DeskScoreView, boolean> = { probability: true, quotes: true, records: true, broadcast: true, note: true }
export const DESK_SCORE_OPTIONS: ViewOption<DeskScoreView>[] = [
  { id: 'probability', label: 'Model win probability' },
  { id: 'quotes', label: 'Kalshi prices and odds' },
  { id: 'records', label: 'Team records' },
  { id: 'broadcast', label: 'Broadcast' },
  { id: 'note', label: 'Last play and situation' },
]

export type DeskScanView = 'interval' | 'odds' | 'vwap' | 'kelly' | 'eff' | 'volume'
export const DESK_SCAN_DEFAULTS: Record<DeskScanView, boolean> = { interval: true, odds: true, vwap: true, kelly: true, eff: true, volume: true }
export const DESK_SCAN_OPTIONS: ViewOption<DeskScanView>[] = [
  { id: 'odds', label: 'Kalshi odds (1.04x) and %' },
  { id: 'interval', label: 'Model 90% interval' },
  { id: 'vwap', label: 'VWAP' },
  { id: 'kelly', label: 'Kelly $' },
  { id: 'eff', label: 'L5 efficiency' },
  { id: 'volume', label: 'Volume' },
]

export type DeskBlotterView = 'kpis' | 'calibration'
export const DESK_BLOTTER_DEFAULTS: Record<DeskBlotterView, boolean> = { kpis: true, calibration: true }
export const DESK_BLOTTER_OPTIONS: ViewOption<DeskBlotterView>[] = [
  { id: 'kpis', label: 'Totals' },
  { id: 'calibration', label: 'Calibration chart' },
]
