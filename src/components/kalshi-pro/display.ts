import { useCallback, useEffect, useState } from 'react'

export type DisplayPage = 'games' | 'live' | 'underestimated' | 'combos' | 'markets' | 'research' | 'projections'

export interface DisplayOption { key: string; label: string }

/** What each page can show or hide from its Show menu. Everything is on until it is switched off. */
export const DISPLAY_OPTIONS: Record<DisplayPage, DisplayOption[]> = {
  games: [
    { key: 'suggested', label: 'Suggested strip' },
    { key: 'payout', label: 'Payout (1.04x) under prices' },
    { key: 'model', label: 'Model chance and edge' },
    { key: 'move', label: '24-hour price move' },
    { key: 'volume', label: 'Volume' },
    { key: 'lines', label: 'Spread, total and games' },
    { key: 'lastPlay', label: 'Last play' },
    { key: 'suggestion', label: 'Suggestion box on cards' },
  ],
  live: [
    { key: 'intro', label: 'Explanation at the top' },
    { key: 'winner', label: 'Win chances' },
    { key: 'total', label: 'Total' },
    { key: 'margin', label: 'Margin' },
    { key: 'pace', label: 'Scoring pace' },
    { key: 'signals', label: 'Live opportunities' },
    { key: 'reasons', label: 'Reasons under each opportunity' },
  ],
  underestimated: [
    { key: 'intro', label: 'Explanation at the top' },
    { key: 'chances', label: 'Kalshi chance and estimate' },
    { key: 'payout', label: 'Payout (1.04x)' },
    { key: 'stats', label: 'Numbers (edge, return, stake)' },
    { key: 'readings', label: 'Readings and sources' },
    { key: 'bias', label: 'Favourite / longshot note' },
  ],
  combos: [
    { key: 'quick', label: 'One-tap combos' },
    { key: 'controls', label: 'Payout controls' },
    { key: 'legChance', label: "Each leg's chance and payout" },
    { key: 'legEdge', label: "Each leg's edge" },
    { key: 'note', label: 'Explanation at the bottom' },
  ],
  markets: [
    { key: 'chance', label: 'Kalshi chance' },
    { key: 'payout', label: 'Payout' },
    { key: 'fair', label: 'Model fair price' },
    { key: 'edge', label: 'Edge' },
    { key: 'ev', label: '+EV' },
    { key: 'volume', label: '24-hour volume' },
    { key: 'starts', label: 'Start time' },
    { key: 'projection', label: 'Projection' },
  ],
  research: [
    { key: 'intro', label: 'Explanation at the top' },
    { key: 'headline', label: 'Summary line' },
    { key: 'numbers', label: 'Research numbers' },
    { key: 'reasons', label: 'Reasons' },
  ],
  projections: [
    { key: 'status', label: 'Status' },
    { key: 'projected', label: 'Projected score' },
    { key: 'total', label: 'Total' },
    { key: 'margin', label: 'Margin' },
    { key: 'chances', label: 'Away / draw / home chances' },
    { key: 'modelSim', label: 'Model / simulation' },
    { key: 'adjustments', label: 'Adjustments' },
    { key: 'diagnostics', label: 'Model fit by league' },
  ],
}

/** Whether a display option is on: anything not switched off is shown. */
export type Shown = (key: string) => boolean

type Hidden = Partial<Record<DisplayPage, string[]>>

const STORAGE_KEY = 'kpa-display'
const VIEW_KEY = 'kpa-under-view'

function readHidden(): Hidden {
  try {
    const raw = JSON.parse(localStorage.getItem(STORAGE_KEY) ?? '{}') as unknown
    if (!raw || typeof raw !== 'object') return {}
    const out: Hidden = {}
    for (const page of Object.keys(DISPLAY_OPTIONS) as DisplayPage[]) {
      const list = (raw as Record<string, unknown>)[page]
      if (Array.isArray(list)) out[page] = list.filter((item): item is string => typeof item === 'string')
    }
    return out
  } catch {
    return {}
  }
}

/** The page's show/hide choices, remembered in this browser. */
export function useDisplay() {
  const [hidden, setHidden] = useState<Hidden>({})
  useEffect(() => { setHidden(readHidden()) }, [])
  const save = (next: Hidden) => { try { localStorage.setItem(STORAGE_KEY, JSON.stringify(next)) } catch { /* storage unavailable */ } }
  const toggle = useCallback((page: DisplayPage, key: string, on: boolean) => setHidden(current => {
    const list = new Set(current[page] ?? [])
    if (on) list.delete(key); else list.add(key)
    const next = { ...current, [page]: [...list] }
    save(next)
    return next
  }), [])
  const reset = useCallback((page: DisplayPage) => setHidden(current => { const next = { ...current, [page]: [] }; save(next); return next }), [])
  const shown = useCallback((page: DisplayPage): Shown => { const off = new Set(hidden[page] ?? []); return key => !off.has(key) }, [hidden])
  return { hidden, toggle, reset, shown }
}

export type UnderView = 'simple' | 'advanced'

/** Simple or Advanced on the Underestimated Odds tab, remembered in this browser; Simple until changed. */
export function useUnderView() {
  const [view, setView] = useState<UnderView>('simple')
  useEffect(() => { try { if (localStorage.getItem(VIEW_KEY) === 'advanced') setView('advanced') } catch { /* storage unavailable */ } }, [])
  const choose = useCallback((next: UnderView) => { setView(next); try { localStorage.setItem(VIEW_KEY, next) } catch { /* storage unavailable */ } }, [])
  return [view, choose] as const
}

const LIVE_SPORTS_KEY = 'kpa-live-sports'

/** The sports switched off on the Live odds tab, remembered in this browser; every sport is on until switched off. */
export function useLiveSports() {
  const [off, setOff] = useState<Set<string>>(() => new Set())
  useEffect(() => {
    try {
      const raw = JSON.parse(localStorage.getItem(LIVE_SPORTS_KEY) ?? '[]') as unknown
      if (Array.isArray(raw)) setOff(new Set(raw.filter((item): item is string => typeof item === 'string')))
    } catch { /* storage unavailable */ }
  }, [])
  const toggle = useCallback((sport: string, on: boolean) => setOff(current => {
    const next = new Set(current)
    if (on) next.delete(sport); else next.add(sport)
    try { localStorage.setItem(LIVE_SPORTS_KEY, JSON.stringify([...next])) } catch { /* storage unavailable */ }
    return next
  }), [])
  return [off, toggle] as const
}
