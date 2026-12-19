import type { Env } from './env.js'
import { ensureSettingsTable } from './darts-settings.js'
import { accessOf, changedTuning, isClosedToPlayers, sanitizeTuning, tuningSpec } from '../../engine/tuning/spec'
import type { ModuleAccess, TuningValues } from '../../engine/tuning/spec'

export const MODULE_TUNING_KEY = 'module-tuning'
export const HISTORY_LIMIT = 12

export interface TuningVersion {
  values: TuningValues
  savedAt: number
  by: string
  note: string
}

export interface ModuleTuningRecord {
  values: TuningValues
  updatedAt: number
  by: string
  note: string
  history: TuningVersion[]
}

export type TuningStore = Record<string, ModuleTuningRecord>

function cleanVersion(id: string, raw: unknown): TuningVersion | null {
  if (!raw || typeof raw !== 'object') return null
  const item = raw as Record<string, unknown>
  const savedAt = Number(item.savedAt ?? item.updatedAt)
  if (!Number.isFinite(savedAt)) return null
  return { values: changedTuning(tuningSpec(id), item.values), savedAt, by: typeof item.by === 'string' ? item.by.slice(0, 40) : '', note: typeof item.note === 'string' ? item.note.slice(0, 160) : '' }
}

function cleanStore(raw: unknown): TuningStore {
  const store: TuningStore = {}
  if (!raw || typeof raw !== 'object') return store
  for (const [id, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!/^[a-z0-9-]{1,32}$/.test(id)) continue
    const current = cleanVersion(id, entry)
    if (!current) continue
    const history = Array.isArray((entry as { history?: unknown }).history) ? ((entry as { history: unknown[] }).history.map(item => cleanVersion(id, item)).filter((item): item is TuningVersion => item !== null)) : []
    store[id] = { values: current.values, updatedAt: current.savedAt, by: current.by, note: current.note, history: history.slice(0, HISTORY_LIMIT) }
  }
  return store
}

export async function readTuningStore(env: Env): Promise<TuningStore> {
  const row = await env.DB.prepare('SELECT value FROM library_settings WHERE key = ?').bind(MODULE_TUNING_KEY).first<{ value: string }>()
    .catch(error => { if (String(error).includes('no such table')) return null; throw error })
  if (!row) return {}
  try { return cleanStore(JSON.parse(row.value)) } catch { return {} }
}

async function writeTuningStore(env: Env, store: TuningStore): Promise<void> {
  await ensureSettingsTable(env)
  await env.DB.prepare('INSERT INTO library_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(MODULE_TUNING_KEY, JSON.stringify(store), Date.now()).run()
}

/** Publishes a module's values (only those off the defaults are kept) and pushes the version it replaces onto that module's history. An all-default save removes the module's live profile but keeps the history. */
export async function saveModuleTuning(env: Env, id: string, input: unknown, by: string, note: string): Promise<{ store: TuningStore; record: ModuleTuningRecord | null }> {
  const store = await readTuningStore(env)
  const values = changedTuning(tuningSpec(id), input)
  const previous = store[id]
  const history = previous ? [{ values: previous.values, savedAt: previous.updatedAt, by: previous.by, note: previous.note }, ...previous.history].slice(0, HISTORY_LIMIT) : []
  const now = Date.now()
  if (Object.keys(values).length === 0 && history.length === 0) delete store[id]
  else store[id] = { values, updatedAt: now, by, note, history }
  await writeTuningStore(env, store)
  return { store, record: store[id] ?? null }
}

export function liveValues(store: TuningStore, id: string): TuningValues {
  return sanitizeTuning(tuningSpec(id), store[id]?.values ?? null)
}

/** Access settings for every module that is closed or limited, for the hub. */
export function accessSummary(store: TuningStore): Record<string, ModuleAccess> {
  const out: Record<string, ModuleAccess> = {}
  for (const id of Object.keys(store)) {
    const access = accessOf(liveValues(store, id))
    if (isClosedToPlayers(access)) out[id] = access
  }
  return out
}

let playsReady: Promise<unknown> | null = null
export function ensurePlaysTable(env: Env) {
  playsReady ??= env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS module_plays (module TEXT NOT NULL, day TEXT NOT NULL, user_id TEXT NOT NULL, plays INTEGER NOT NULL, last_at INTEGER NOT NULL, PRIMARY KEY (module, day, user_id))'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS module_plays_day ON module_plays (day)'),
  ]).catch(error => {
    playsReady = null
    throw error
  })
  return playsReady
}

export const PLAY_REPEAT_MS = 60_000

export function dayOf(time: number): string {
  return new Date(time).toISOString().slice(0, 10)
}
