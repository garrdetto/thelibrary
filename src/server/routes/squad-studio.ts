import { z } from 'zod'
import { requireUser, sha256 } from '../auth.js'
import type { Env } from '../env.js'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http.js'

/** The PC counts as connected when it checked in this recently (it checks in at least every 15 s). */
const PC_ONLINE_MS = 45_000
const WAITING_MAX = 20
const SCENE_MAX = 600_000
const NAMED_CLIPS_MAX = 500

type MessageRow = { id: number; from_pc: number; body: string; has_scene: number; created_at: number; delivered_at: number | null }
type PcState = { host: string; listening: boolean }

const codePattern = /^[A-Z2-7]{16}$/
const plainCode = (value: string) => value.toUpperCase().replace(/[^A-Z2-7]/g, '')

const ownerInput = z.discriminatedUnion('action', [
  z.object({ action: z.literal('send'), text: z.string().trim().min(1, 'Write something first.').max(3_000, 'That is too long. Please shorten it.') }).strict(),
  z.object({ action: z.literal('connect'), code: z.string().max(60).transform(plainCode).refine(value => codePattern.test(value), 'That code does not look right. Copy all of it.') }).strict(),
  z.object({ action: z.literal('disconnect') }).strict(),
  /** The owner's own name for a clip. An empty name brings back the one it came with. */
  z.object({ action: z.literal('name-clip'), file: z.string().regex(/^[\w-][\w .-]{0,119}\.mp4$/i, 'That is not a clip.'), name: z.string().transform(value => value.replace(/\s+/g, ' ').trim()).refine(value => value.length <= 80, 'That name is too long. Use up to 80 letters.') }).strict(),
])

const syncInput = z.object({
  host: z.string().trim().max(80),
  listening: z.boolean(),
  /** The last message this PC has safely handed over. */
  through: z.number().int().min(0),
  replies: z.array(z.object({ key: z.string().min(1).max(80), text: z.string().trim().min(1).max(4_000), scene: z.record(z.string(), z.unknown()).nullable().optional() }).strict()).max(10),
}).strict()

const ready = new WeakSet<object>()

/** Also in migrations/0069_squad_studio.sql; made on first use so the page never waits for a migration. */
async function ensureTables(env: Env) {
  if (ready.has(env.DB)) return
  await env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS squad_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, from_pc INTEGER NOT NULL, body TEXT NOT NULL, scene TEXT, reply_key TEXT UNIQUE, created_at INTEGER NOT NULL, delivered_at INTEGER)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS squad_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
  ])
  ready.add(env.DB)
}

const readState = (env: Env, key: string) => env.DB.prepare('SELECT value, updated_at FROM squad_state WHERE key = ?').bind(key).first<{ value: string; updated_at: number }>()
const writeState = (env: Env, key: string, value: string) => env.DB.prepare('INSERT INTO squad_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(key, value, Date.now())

const clipNames = async (env: Env) => parseStored<Record<string, string>>((await readState(env, 'clip-names'))?.value, {})

/** The short code a PC shows for its own private key: 80 bits of the key's hash, written in base 32. */
export async function connectCode(key: string) {
  const hash = await sha256(key), letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = BigInt(`0x${hash.slice(0, 20)}`), code = ''
  for (let index = 0; index < 16; index++) { code = letters[Number(bits & 31n)] + code; bits >>= 5n }
  return code
}

async function view(env: Env, after: number) {
  const [connected, pc, messages] = await Promise.all([
    readState(env, 'code'), readState(env, 'pc'),
    env.DB.prepare('SELECT * FROM (SELECT id, from_pc, body, scene IS NOT NULL AS has_scene, created_at, delivered_at FROM squad_messages WHERE id > ? ORDER BY id DESC LIMIT 60) ORDER BY id').bind(after).all<MessageRow>(),
  ])
  const state = parseStored<PcState | null>(pc?.value, null), online = Boolean(connected && pc && Date.now() - pc.updated_at < PC_ONLINE_MS)
  return {
    pc: { connected: Boolean(connected), online, listening: online && Boolean(state?.listening), host: state?.host ?? null, checkedInAt: pc?.updated_at ?? null },
    messages: messages.results.map(row => ({ id: row.id, from: row.from_pc ? 'claude' : 'you', text: row.body, scene: Boolean(row.has_scene), at: row.created_at, delivered: Boolean(row.from_pc || row.delivered_at) })),
  }
}

/** The PC side. The bridge proves itself with its private key, whose code the owner pasted on the page. */
async function sync(request: Request, env: Env) {
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  const key = (request.headers.get('authorization') ?? '').replace(/^Bearer /, ''), connected = await readState(env, 'code')
  if (key.length < 40 || key.length > 200 || !connected || await connectCode(key) !== connected.value) return json({ error: 'This PC is not connected.' }, 401)
  const input = syncInput.parse(await readJson(request, 2_000_000)), now = Date.now()
  const replies = input.replies.map(reply => {
    const scene = reply.scene ? JSON.stringify(reply.scene) : null
    if (scene && scene.length > SCENE_MAX) throw new HttpError(413, 'That scene is too big.')
    return env.DB.prepare('INSERT INTO squad_messages (from_pc, body, scene, reply_key, created_at) VALUES (1, ?, ?, ?, ?) ON CONFLICT(reply_key) DO NOTHING').bind(reply.text, scene, reply.key, now)
  })
  await env.DB.batch([
    writeState(env, 'pc', JSON.stringify({ host: input.host, listening: input.listening } satisfies PcState)),
    env.DB.prepare('UPDATE squad_messages SET delivered_at = ? WHERE from_pc = 0 AND delivered_at IS NULL AND id <= ?').bind(now, input.through),
    ...replies,
  ])
  const { results } = await env.DB.prepare('SELECT id, body, created_at FROM squad_messages WHERE from_pc = 0 AND delivered_at IS NULL AND id > ? ORDER BY id LIMIT 20').bind(input.through).all<{ id: number; body: string; created_at: number }>()
  return json({ messages: results.map(row => ({ id: row.id, text: row.body, at: row.created_at })) })
}

/** /api/squad-studio: the "Write a scene" box on /squad-studio/. What the owner writes waits here until their PC's bridge collects it; answers come back the same way. */
export async function squadStudio(request: Request, env: Env) {
  await ensureTables(env)
  const url = new URL(request.url)
  if (url.pathname === '/api/squad-studio/sync') return sync(request, env)
  const user = await requireUser(request, env)
  if (!user.isOwner) throw new HttpError(403, 'Only the site owner can use this.')

  if (request.method === 'GET') {
    if (url.searchParams.has('clips')) return json({ names: await clipNames(env) })
    const scene = Number(url.searchParams.get('scene'))
    if (scene) {
      const row = await env.DB.prepare('SELECT scene FROM squad_messages WHERE id = ? AND scene IS NOT NULL').bind(scene).first<{ scene: string }>()
      return row ? json(JSON.parse(row.scene)) : json({ error: 'That scene no longer exists.' }, 404)
    }
    return json(await view(env, Math.max(0, Math.floor(Number(url.searchParams.get('after')) || 0))))
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  requireSameOrigin(request)
  const parsed = ownerInput.safeParse(await readJson(request, 20_000))
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'Please check your input and try again.' }, 400)
  const input = parsed.data
  if (input.action === 'connect') {
    await env.DB.batch([writeState(env, 'code', input.code), env.DB.prepare("DELETE FROM squad_state WHERE key = 'pc'")])
  } else if (input.action === 'disconnect') {
    await env.DB.prepare("DELETE FROM squad_state WHERE key IN ('code', 'pc')").run()
  } else if (input.action === 'name-clip') {
    const { [input.file]: _before, ...names } = await clipNames(env)
    if (input.name) names[input.file] = input.name
    if (Object.keys(names).length > NAMED_CLIPS_MAX) throw new HttpError(409, 'Too many clips have their own name.')
    await writeState(env, 'clip-names', JSON.stringify(names)).run()
    return json({ names })
  } else {
    const waiting = await env.DB.prepare('SELECT COUNT(*) AS n FROM squad_messages WHERE from_pc = 0 AND delivered_at IS NULL').first<{ n: number }>()
    if ((waiting?.n ?? 0) >= WAITING_MAX) throw new HttpError(429, 'Your PC has not collected your earlier messages yet. Start the bridge on it first.')
    await env.DB.prepare('INSERT INTO squad_messages (from_pc, body, created_at) VALUES (0, ?, ?)').bind(input.text, Date.now()).run()
  }
  return json({ ok: true })
}
