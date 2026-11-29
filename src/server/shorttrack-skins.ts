import { z } from 'zod'
import type { Env } from './env.js'
import { parseStored } from './http.js'
import { looksLikeCode } from './code-guard.js'
import type { PcPaintLink } from './pc-jobs.js'
import { SCHEME_BRAND_PATTERN, sanitizeScheme } from '../../modules-src/shorttrack/shared/PaintScheme'
import { cleanSkinRef, isSkinLayout, type SkinLayoutId } from '../../modules-src/shorttrack/shared/SkinLayout'

/**
 * Short Track Showdown's AI paint sheets and the Garage's account copy.
 * - A paint sheet is the picture the owner's PC paints for a driver (PC bridge job of kind `paint`): KV
 *   `shorttrack-skin/<id>`, one row in D1 `shorttrack_skins`. Anyone may read a sheet by its id, because other
 *   drivers in a race have to draw it; the id is random and the row's owner is never sent.
 * - `shorttrack_garages` holds one JSON document per driver: each vehicle's livery, the vehicle last used and the
 *   kept schemes.
 */

export const skinKey = (id: string) => `shorttrack-skin/${id}`
export const SKIN_MAX_BYTES = 4 * 1024 * 1024
export const SKINS_KEPT_PER_DRIVER = 40

const HEX = /^#[0-9a-f]{6}$/i
const PLAIN = /^[\p{L}\p{N} .,'!?&#+\-/]*$/u
const hex = z.string().regex(HEX)
const vehicleKey = z.string().regex(/^(truck|car|custom:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/)

const livery = z.object({
  name: z.string().max(20),
  number: z.string().regex(/^\d{0,3}$/),
  primary: hex, secondary: hex, accent: hex,
  pattern: z.string().regex(/^[a-z]{1,12}$/),
  numStyle: z.string().regex(/^[a-z0-9-]{1,20}$/i),
  numFont: z.string().regex(/^[a-z0-9-]{1,28}$/i),
  numSlant: z.boolean(),
  numSize: z.number().min(60).max(150),
  numColor: hex, numOutline: hex, numAccent: hex,
  numDoors: z.boolean(), numRoof: z.boolean(), numTail: z.boolean(),
  veh: vehicleKey,
  sponsor: z.tuple([z.string().max(18), hex, hex]).optional(),
  scheme: z.string().regex(/^[a-z0-9_-]{1,40}$/i).optional(),
  custom: z.unknown().optional(),
  skin: z.unknown().optional(),
}).transform(({ custom, skin, ...rest }) => {
  const scheme = custom ? sanitizeScheme(custom) : null, sheet = cleanSkinRef(skin)
  return { ...rest, name: rest.name.replace(/[<>]/g, ''), ...(rest.sponsor ? { sponsor: [rest.sponsor[0].replace(/[<>]/g, ''), rest.sponsor[1], rest.sponsor[2]] } : {}), ...(scheme ? { custom: scheme } : {}), ...(sheet ? { skin: sheet } : {}) }
})

export const GARAGE_LIMITS = { vehicles: 12, saved: 12, bytes: 240_000 } as const

export const garageSchema = z.object({
  last: vehicleKey,
  liveries: z.record(vehicleKey, livery).refine(value => Object.keys(value).length <= GARAGE_LIMITS.vehicles),
  saved: z.array(z.object({ id: z.string().regex(/^[a-z0-9]{1,16}$/i), name: z.string().max(24).transform(value => value.replace(/[<>]/g, '')), lv: livery, auto: z.boolean().optional() })).max(GARAGE_LIMITS.saved),
  at: z.number().int().min(0).max(8_640_000_000_000_000),
})
export type Garage = z.infer<typeof garageSchema>

let tablesReady: Promise<unknown> | null = null

/** Creates the paint sheet and Garage tables on first use (migration 0056 holds the same schema). */
export function ensureSkinTables(env: Env) {
  tablesReady ??= env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS shorttrack_skins (id TEXT PRIMARY KEY, user_id TEXT NOT NULL, layout TEXT NOT NULL, name TEXT NOT NULL, prompt TEXT NOT NULL, palette TEXT NOT NULL, type TEXT NOT NULL, bytes INTEGER NOT NULL, created_at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS shorttrack_skins_user_idx ON shorttrack_skins (user_id, created_at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS shorttrack_garages (user_id TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
  ]).catch(error => { tablesReady = null; throw error })
  return tablesReady
}

export async function readGarage(env: Env, userId: string): Promise<Garage | null> {
  await ensureSkinTables(env)
  const row = await env.DB.prepare('SELECT data FROM shorttrack_garages WHERE user_id = ?').bind(userId).first<{ data: string }>()
  const parsed = garageSchema.safeParse(parseStored<unknown>(row?.data, null))
  return parsed.success ? parsed.data : null
}

export async function writeGarage(env: Env, userId: string, garage: Garage) {
  await ensureSkinTables(env)
  await env.DB.prepare('INSERT INTO shorttrack_garages (user_id, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at')
    .bind(userId, JSON.stringify(garage), Date.now()).run()
}

export type SkinPalette = { primary: string; secondary: string; accent: string; num: { fill: string; outline: string; accent: string; slant: boolean } }
/** What the page gets for a finished paint sheet. */
export type SkinResult = SkinPalette & { id: string; layout: SkinLayoutId; name: string }

/** The art director's own words about a paint sheet, as the PC worker reports them. */
export type PaintBrief = { refused: boolean; name?: string | null; message?: string | null; primary?: string | null; secondary?: string | null; accent?: string | null; num?: { fill?: string | null; outline?: string | null; accent?: string | null; slant?: boolean | null } | null }

const colour = (value: unknown, fallback: string) => typeof value === 'string' && HEX.test(value) ? value.toLowerCase() : fallback

/** A short plain line from the PC (a scheme's name or the sentence for the driver): no code, markup or real brand names. */
export function plainLine(value: unknown, max: number) {
  if (typeof value !== 'string') return ''
  const line = value.replace(/\s+/g, ' ').trim().slice(0, max)
  return line && !looksLikeCode(line) && !/[<>{}`]/.test(line) ? line : ''
}

export function skinName(value: unknown) {
  const name = plainLine(value, 32)
  return name && PLAIN.test(name) && !SCHEME_BRAND_PATTERN.test(name) ? name : 'AI paint'
}

export function paletteOf(brief: PaintBrief): SkinPalette {
  const primary = colour(brief.primary, '#8a8f98'), accent = colour(brief.accent, '#111111'), num = brief.num ?? {}
  return { primary, secondary: colour(brief.secondary, '#ffffff'), accent, num: { fill: colour(num.fill, '#ffffff'), outline: colour(num.outline, '#111111'), accent: colour(num.accent, accent), slant: num.slant === true } }
}

/** Stores a finished paint sheet for its driver and returns what the page needs to wear it. */
export async function saveSkin(env: Env, link: PcPaintLink, prompt: string, brief: PaintBrief, image: { bytes: Uint8Array; type: string }, now: number): Promise<SkinResult> {
  await ensureSkinTables(env)
  const id = crypto.randomUUID(), palette = paletteOf(brief), name = skinName(brief.name), layout: SkinLayoutId = isSkinLayout(link.layout) ? link.layout : 'car'
  await env.FILES.put(skinKey(id), image.bytes, { metadata: { type: image.type } })
  await env.DB.prepare('INSERT INTO shorttrack_skins (id, user_id, layout, name, prompt, palette, type, bytes, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, link.userId, layout, name, prompt.slice(0, 400), JSON.stringify(palette), image.type, image.bytes.length, now).run()
  await pruneSkins(env, link.userId)
  return { id, layout, name, ...palette }
}

export async function removeSkin(env: Env, id: string) {
  await Promise.all([env.FILES.delete(skinKey(id)), env.DB.prepare('DELETE FROM shorttrack_skins WHERE id = ?').bind(id).run()])
}

/** Keeps a driver's newest sheets and every sheet their Garage still uses; older ones are deleted. */
async function pruneSkins(env: Env, userId: string) {
  const { results } = await env.DB.prepare('SELECT id FROM shorttrack_skins WHERE user_id = ? ORDER BY created_at DESC LIMIT 200 OFFSET ?').bind(userId, SKINS_KEPT_PER_DRIVER).all<{ id: string }>()
  if (!results.length) return
  const garage = await env.DB.prepare('SELECT data FROM shorttrack_garages WHERE user_id = ?').bind(userId).first<{ data: string }>()
  const used = garage?.data ?? ''
  for (const row of results) if (!used.includes(row.id)) await removeSkin(env, row.id)
}

export async function readSkin(env: Env, id: string) {
  await ensureSkinTables(env)
  const row = await env.DB.prepare('SELECT type FROM shorttrack_skins WHERE id = ?').bind(id).first<{ type: string }>()
  if (!row) return null
  const { value: bytes } = await env.FILES.getWithMetadata<{ type?: string }>(skinKey(id), 'arrayBuffer')
  return bytes ? { bytes, type: row.type } : null
}
