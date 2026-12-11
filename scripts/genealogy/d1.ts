import { DatabaseSync } from 'node:sqlite'
import type { D1Database, D1PreparedStatement, Env, KVNamespace } from '../../src/server/env'

type Value = string | number | bigint | null | Uint8Array

const toValue = (value: unknown): Value => {
  if (value === undefined || value === null) return null
  if (typeof value === 'boolean') return value ? 1 : 0
  if (typeof value === 'string' || typeof value === 'number' || typeof value === 'bigint' || value instanceof Uint8Array) return value
  return String(value)
}

/** An in-memory D1 stand-in backed by node:sqlite, close enough for the genealogy store and route tests. */
export function memoryD1(): D1Database & { raw: DatabaseSync } {
  const raw = new DatabaseSync(':memory:')
  const statement = (sql: string, values: Value[] = []): D1PreparedStatement & { exec(): unknown } => ({
    bind: (...next: unknown[]) => statement(sql, next.map(toValue)),
    async first<T>() { return (raw.prepare(sql).get(...values) as T | undefined) ?? null },
    async all<T>() { return { results: raw.prepare(sql).all(...values) as T[] } },
    async run() { const result = raw.prepare(sql).run(...values); return { meta: { changes: Number(result.changes) } } },
    exec() { return raw.prepare(sql).run(...values) },
  })
  return {
    raw,
    prepare: (sql: string) => statement(sql),
    async batch(statements: D1PreparedStatement[]) {
      raw.exec('BEGIN')
      try {
        const out = statements.map(item => (item as D1PreparedStatement & { exec(): unknown }).exec())
        raw.exec('COMMIT')
        return out
      } catch (error) {
        raw.exec('ROLLBACK')
        throw error
      }
    },
  }
}

export function memoryKv(): KVNamespace & { store: Map<string, Uint8Array> } {
  const store = new Map<string, Uint8Array>()
  return {
    store,
    async getWithMetadata<M>(key: string) { const value = store.get(key); return { value: value ? value.slice().buffer as ArrayBuffer : null, metadata: null as M | null } },
    async put(key: string, value: ArrayBuffer | Uint8Array) { store.set(key, value instanceof Uint8Array ? value : new Uint8Array(value)) },
    async delete(key: string) { store.delete(key) },
    async list(options: { prefix: string }) { return { keys: [...store.keys()].filter(key => key.startsWith(options.prefix)).map(name => ({ name })), list_complete: true } },
  }
}

const sha256 = async (text: string) => [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('')

/** An env with users and sessions tables plus a signed-in owner, admin and member; returns their cookies. */
export async function testEnv() {
  const DB = memoryD1()
  DB.raw.exec(`CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT, pin_hash TEXT, pin_salt TEXT, is_admin INTEGER NOT NULL DEFAULT 0, pages TEXT NOT NULL DEFAULT '[]', settings TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE sessions (token_hash TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at INTEGER NOT NULL);`)
  const cookies: Record<'owner' | 'admin' | 'member', string> = { owner: '', admin: '', member: '' }
  const levels = { owner: 2, admin: 1, member: 0 }
  for (const role of ['owner', 'admin', 'member'] as const) {
    const token = (role.charCodeAt(0).toString(16) + '0'.repeat(64)).slice(0, 64)
    DB.raw.prepare('INSERT INTO users (id, username, is_admin) VALUES (?, ?, ?)').run(`u-${role}`, `${role}name`, levels[role])
    DB.raw.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(await sha256(token), `u-${role}`, Date.now() + 86_400_000)
    cookies[role] = `tl_session=${token}`
  }
  const env = { DB, FILES: memoryKv() } as unknown as Env & { DB: ReturnType<typeof memoryD1>; FILES: ReturnType<typeof memoryKv> }
  return { env, cookies }
}

export function request(path: string, options: { cookie?: string; method?: string; body?: unknown; origin?: string } = {}) {
  const headers: Record<string, string> = { Accept: 'application/json' }
  if (options.cookie) headers.cookie = options.cookie
  if (options.body !== undefined) headers['content-type'] = 'application/json'
  if (options.origin) headers.origin = options.origin
  return new Request(`https://thelibrary.test${path}`, { method: options.method ?? (options.body !== undefined ? 'POST' : 'GET'), headers, body: options.body !== undefined ? JSON.stringify(options.body) : undefined })
}
