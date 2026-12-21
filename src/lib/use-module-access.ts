import { useEffect, useState } from 'react'
import type { ModuleAccess } from '../../engine/tuning/spec'

export type ModuleAccessMap = Record<string, ModuleAccess>

let current: ModuleAccessMap = {}
let loading: Promise<void> | null = null
const listeners = new Set<(access: ModuleAccessMap) => void>()

function publish(access: ModuleAccessMap) {
  current = access
  listeners.forEach(listener => listener(access))
}

/** Loads which modules the administrator has closed or limited to administrators (`/api/module-tuning?access=1`); `force` reloads after a change in the admin console. */
export function loadModuleAccess(force = false) {
  if (loading && !force) return loading
  loading = fetch('/api/module-tuning?access=1', { credentials: 'same-origin', cache: 'no-store' })
    .then(response => response.ok ? response.json() as Promise<{ access?: ModuleAccessMap }> : { access: current })
    .then(result => publish(result.access && typeof result.access === 'object' ? result.access : {}))
    .catch(() => publish(current))
  return loading
}

export function useModuleAccess(): ModuleAccessMap {
  const [access, setAccess] = useState<ModuleAccessMap>(current)
  useEffect(() => {
    listeners.add(setAccess)
    void loadModuleAccess()
    return () => { listeners.delete(setAccess) }
  }, [])
  return access
}

const counted = new Map<string, number>()

/** Counts one open of a module for the signed-in account; a second open of the same module within a minute is not sent. */
export function recordModulePlay(id: string) {
  const now = Date.now()
  if (now - (counted.get(id) ?? 0) < 60_000) return
  counted.set(id, now)
  void fetch('/api/module-plays', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ module: id }) }).catch(() => {})
}
