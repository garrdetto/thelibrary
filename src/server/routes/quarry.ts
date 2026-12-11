import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http.js'
import { currentUser, requireUser } from '../auth.js'
import { defaultQuarryOutfits, quarryOutfitsSchema, type QuarryOutfits } from '../../lib/quarry-outfits.js'
import { defaultQuarryTuning, normalizeQuarryTuning, tuningLines } from '../../lib/quarry-tuning.js'
import { readQuarryTuning, TUNING_KEY } from '../quarry-settings.js'

const WORLD_NAME = 'quarry'
const BODY_LIMIT = 24 * 1024
const OUTFITS_KEY = 'outfits'

const lookSchema = z.object({ s: z.number().int().min(1).max(8), h: z.number().int().min(0).max(4), c: z.number().int().min(0).max(7), v: z.number().int().min(1).max(99).optional() })
const outfitChoice = z.object({ vest: z.string().regex(/^[a-z0-9-]{1,32}$/), trim: z.string().regex(/^[a-z0-9-]{1,32}$/) })
const progressText = z.string().max(16 * 1024).regex(/^q[23]( [-+0-9.eE]+)*$/)
const actions = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), progress: progressText.optional(), look: lookSchema.optional(), outfit: outfitChoice.optional() }),
  z.object({ action: z.literal('outfits'), outfits: quarryOutfitsSchema }),
  z.object({ action: z.literal('reset-outfits') }),
  z.object({ action: z.literal('tuning'), tuning: z.unknown() }),
  z.object({ action: z.literal('reset-tuning') }),
])
const guestParams = z.object({ guest: z.string().regex(/^[A-Za-z0-9]{12,64}$/) })

let tablesReady: Promise<unknown> | null = null

function ensureTables(env: Env) {
  tablesReady ??= env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_profiles (user_id TEXT PRIMARY KEY, progress TEXT, look TEXT, outfit TEXT, updated_at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS quarry_settings (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
  ]).catch(error => { tablesReady = null; throw error })
  return tablesReady
}

export async function readQuarryOutfits(env: Env): Promise<QuarryOutfits> {
  await ensureTables(env)
  const row = await env.DB.prepare('SELECT value FROM quarry_settings WHERE key = ?').bind(OUTFITS_KEY).first<{ value: string }>()
  const parsed = quarryOutfitsSchema.safeParse(parseStored<unknown>(row?.value, null))
  return parsed.success ? parsed.data : defaultQuarryOutfits
}

async function connect(request: Request, env: Env, url: URL) {
  if (!env.QUARRY_WORLD) throw new HttpError(503, 'The shared quarry is not available right now.')
  if (request.headers.get('origin') !== url.origin) throw new HttpError(403, 'This request is not allowed.')
  const user = await currentUser(request, env)
  let identity: { key: string; name: string; member: boolean }
  if (user) {
    identity = { key: `member:${user.id}`, name: user.username, member: true }
  } else {
    const parsed = guestParams.safeParse({ guest: url.searchParams.get('guest') ?? '' })
    if (!parsed.success) throw new HttpError(400, 'Please reload the page and try again.')
    identity = { key: `guest:${parsed.data.guest}`, name: `Guest-${parsed.data.guest.slice(0, 5)}`, member: false }
  }
  const headers = new Headers(request.headers)
  headers.set('x-quarry-identity', JSON.stringify(identity))
  const stub = env.QUARRY_WORLD.get(env.QUARRY_WORLD.idFromName(WORLD_NAME))
  return stub.fetch(new Request(new URL('/connect', url), { headers }))
}

export async function quarry(request: Request, env: Env) {
  const url = new URL(request.url)
  if (request.headers.get('upgrade')?.toLowerCase() === 'websocket') return connect(request, env, url)
  await ensureTables(env)

  if (request.method === 'GET') {
    const action = url.searchParams.get('action')
    if (action === 'status') {
      if (!env.QUARRY_WORLD) return json({ online: 0 })
      const response = await env.QUARRY_WORLD.get(env.QUARRY_WORLD.idFromName(WORLD_NAME)).fetch(new Request(new URL('/status', url)))
      return json(await response.json())
    }
    const user = await currentUser(request, env)
    const outfits = await readQuarryOutfits(env)
    if (action === 'outfits') return json({ outfits, isDefault: outfits === defaultQuarryOutfits })
    const { tuning, isDefault } = await readQuarryTuning(env)
    if (action === 'tuning') return json({ tuning, isDefault, defaults: defaultQuarryTuning })
    const tuneText = tuningLines(tuning)
    if (!user) return json({ signedIn: false, name: '', progress: '', look: null, outfit: null, outfits, tuning, tuneText })
    const row = await env.DB.prepare('SELECT progress, look, outfit FROM quarry_profiles WHERE user_id = ?').bind(user.id).first<{ progress: string | null; look: string | null; outfit: string | null }>()
    return json({
      signedIn: true,
      name: user.username,
      progress: row?.progress ?? '',
      look: parseStored(row?.look, null),
      outfit: parseStored(row?.outfit, null),
      outfits,
      tuning,
      tuneText,
    })
  }

  if (request.method !== 'POST') throw new HttpError(405, 'This request is not allowed.')
  requireSameOrigin(request)
  const user = await requireUser(request, env, 'Sign in to keep your quarry progress.')
  const input = actions.parse(await readJson(request, BODY_LIMIT))
  const now = Date.now()

  if (input.action === 'tuning' || input.action === 'reset-tuning') {
    if (!user.isAdmin) throw new HttpError(403, 'Only administrators can change Quarry Works settings.')
    if (input.action === 'reset-tuning') {
      await env.DB.prepare('DELETE FROM quarry_settings WHERE key = ?').bind(TUNING_KEY).run()
      return json({ ok: true, tuning: defaultQuarryTuning })
    }
    const parsed = normalizeQuarryTuning(input.tuning)
    if (!parsed.success) throw new HttpError(400, parsed.error.issues[0]?.message ?? 'Those settings are not valid.')
    await env.DB.prepare('INSERT INTO quarry_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .bind(TUNING_KEY, JSON.stringify(parsed.data), now).run()
    return json({ ok: true, tuning: parsed.data })
  }

  if (input.action === 'outfits' || input.action === 'reset-outfits') {
    if (!user.isAdmin) throw new HttpError(403, 'Only administrators can change outfit schemes.')
    if (input.action === 'reset-outfits') {
      await env.DB.prepare('DELETE FROM quarry_settings WHERE key = ?').bind(OUTFITS_KEY).run()
      return json({ ok: true, outfits: defaultQuarryOutfits })
    }
    await env.DB.prepare('INSERT INTO quarry_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
      .bind(OUTFITS_KEY, JSON.stringify(input.outfits), now).run()
    return json({ ok: true, outfits: input.outfits })
  }

  await env.DB.prepare(`INSERT INTO quarry_profiles (user_id, progress, look, outfit, updated_at) VALUES (?, ?, ?, ?, ?)
    ON CONFLICT(user_id) DO UPDATE SET
      progress = COALESCE(excluded.progress, quarry_profiles.progress),
      look = COALESCE(excluded.look, quarry_profiles.look),
      outfit = COALESCE(excluded.outfit, quarry_profiles.outfit),
      updated_at = excluded.updated_at`)
    .bind(user.id, input.progress ?? null, input.look ? JSON.stringify(input.look) : null, input.outfit ? JSON.stringify(input.outfit) : null, now).run()
  return json({ ok: true })
}
