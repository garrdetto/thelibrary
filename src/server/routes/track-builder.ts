import { z } from 'zod'
import type { Env } from '../env'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http'
import { requireUser } from '../auth'
import { normalizeDellsLayout } from '../../../modules-src/shorttrack/shared/DellsScenery'

const KEY = 'track-builder:dells'
const num = z.number().finite()
const area = z.object({ id: z.string().max(40), name: z.string().max(60), from: num, to: num, inner: num, outer: num, height: num, grade: num }).strict()
const layoutInput = z.object({
  hill: z.record(z.string().max(20), num),
  boards: z.record(z.string().max(20), num),
  metal: z.record(z.string().max(20), num),
  pits: z.unknown().optional(),
  areas: z.array(area).max(40),
  items: z.array(z.object({
    id: z.string().max(40), kind: z.string().max(20), name: z.string().max(60), q: num, lat: num, yaw: num, w: num, d: num, h: num, rise: num,
    color: z.string().max(10), surface: z.string().max(12),
  }).strict()).max(80).optional(),
  strokes: z.array(z.object({ q: num, lat: num, r: num, h: num, mode: z.enum(['add', 'level']), k: num }).strict()).max(800).optional(),
}).passthrough()
const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), layout: layoutInput }).strict(),
  z.object({ action: z.literal('reset') }).strict(),
])

async function ensureTable(env: Env) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS library_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)').run()
}

export async function trackBuilder(request: Request, env: Env) {
  if (request.method === 'GET') {
    const row = await env.DB.prepare('SELECT value, updated_at FROM library_settings WHERE key = ?').bind(KEY).first<{ value: string; updated_at: number }>()
      .catch(error => { if (String(error).includes('no such table')) return null; throw error })
    if (!row) return json({ layout: null, updatedAt: null })
    return json({ layout: normalizeDellsLayout(parseStored<unknown>(row.value, null)), updatedAt: new Date(row.updated_at).toISOString() })
  }
  if (request.method !== 'POST') return json({ error: 'Not found.' }, 404)
  requireSameOrigin(request)
  const user = await requireUser(request, env, 'Sign in as an administrator to use the track builder.')
  if (!user.isAdmin) throw new HttpError(403, 'Administrator access required.')
  const body = input.parse(await readJson(request, 200000))
  await ensureTable(env)
  if (body.action === 'reset') {
    await env.DB.prepare('DELETE FROM library_settings WHERE key = ?').bind(KEY).run()
    return json({ layout: null, updatedAt: null })
  }
  const layout = normalizeDellsLayout(body.layout), now = Date.now()
  await env.DB.prepare('INSERT INTO library_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(KEY, JSON.stringify(layout), now).run()
  return json({ layout, updatedAt: new Date(now).toISOString() })
}
