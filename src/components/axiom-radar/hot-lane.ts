import { useSyncExternalStore } from 'react'
import type { RadarHotPatch, RadarMomentum, RadarMomentumPoint } from '@/lib/axiom-radar-types'

const localOrigin = 'http://127.0.0.1:8791'
const keepMs = 10 * 60_000

export type HotCoin = { mint: string; momentum: RadarMomentum | null; points: RadarMomentumPoint[] }
export type HotLane = { connected: boolean; at: number; order: string[]; coins: Record<string, HotCoin> }

let state: HotLane = { connected: false, at: 0, order: [], coins: {} }
const listeners = new Set<() => void>()
let source: EventSource | null = null
let retryTimer: ReturnType<typeof setTimeout> | null = null

function emit(next: HotLane) {
  state = next
  for (const listener of listeners) listener()
}

/** Merges one fast-lane message: the current top coins in order, their momentum and the chart points since the last message. */
export function mergeHotPatch(current: HotLane, patch: RadarHotPatch): HotLane {
  const coins: Record<string, HotCoin> = {}
  for (const coin of patch.coins) {
    const before = current.coins[coin.mint]?.points ?? []
    const newest = before.at(-1)?.t ?? 0
    const merged = [...before, ...coin.points.filter(point => point.t > newest)].filter(point => patch.at - point.t <= keepMs)
    coins[coin.mint] = { mint: coin.mint, momentum: coin.momentum, points: merged }
  }
  return { connected: true, at: patch.at, order: patch.coins.map(coin => coin.mint), coins }
}

function connect() {
  if (source || typeof EventSource === 'undefined') return
  source = new EventSource(`${localOrigin}/live/hot`)
  source.onmessage = event => {
    try { emit(mergeHotPatch(state, JSON.parse(event.data) as RadarHotPatch)) } catch { }
  }
  source.onerror = () => {
    if (state.connected) emit({ ...state, connected: false })
    source?.close()
    source = null
    if (listeners.size && !retryTimer) retryTimer = setTimeout(() => { retryTimer = null; if (listeners.size) connect() }, state.at ? 2_000 : 30_000)
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener)
  connect()
  return () => {
    listeners.delete(listener)
    if (listeners.size) return
    source?.close()
    source = null
    if (retryTimer) clearTimeout(retryTimer)
    retryTimer = null
    state = { connected: false, at: 0, order: [], coins: {} }
  }
}

const empty: HotLane = { connected: false, at: 0, order: [], coins: {} }

/** The tracker's fast lane for the top momentum coins, read straight from the tracker when the Radar is open on its PC. */
export function useHotLane() {
  return useSyncExternalStore(subscribe, () => state, () => empty)
}
