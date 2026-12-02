import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, binary, json, parseStored, readJson, requireSameOrigin } from '../http.js'
import { currentUser, requireUser } from '../auth.js'
import { claude, stoppedForSafety, textOf, toolInput } from '../claude.js'
import { looksLikeCode } from '../code-guard.js'
import { PAINT_DAILY_LIMIT, PAINT_MODEL, PAINT_REFUSAL, PAINT_SYSTEM, PAINT_TOOL, RESEARCH_SYSTEM, fieldRequest, paintTool } from '../shorttrack-paint.js'
import { SCHEME_LIMITS, sanitizeScheme } from '../../../modules-src/shorttrack/shared/PaintScheme'
import type { CustomScheme } from '../../../modules-src/shorttrack/shared/PaintScheme'
import { fieldRef, FIELD_REFS } from '../../../modules-src/shorttrack/shared/FieldRefs'
import { SKIN_ID, SKIN_LAYOUT_IDS } from '../../../modules-src/shorttrack/shared/SkinLayout'
import { ensurePcTables, queuePcPaint, waitingPcJobs, workerPaints, type PcPaintLink } from '../pc-jobs.js'
import { GARAGE_LIMITS, garageSchema, readGarage, readSkin, writeGarage } from '../shorttrack-skins.js'
import { pcHostOnlineWindowMs, pcJobLost, type PcHostReport } from '../../lib/pc-images.js'
import type { PaintNote } from './pc-images.js'

const schemeIds = z.enum(FIELD_REFS.map(f => f.scheme) as [string, ...string[]])
const input = z.union([
  z.object({ prompt: z.string().trim().min(2).max(SCHEME_LIMITS.prompt), layout: z.enum(SKIN_LAYOUT_IDS as [string, ...string[]]).optional(), quick: z.boolean().optional() }).strict(),
  z.object({ action: z.literal('garage'), garage: garageSchema }).strict(),
  z.object({ action: z.literal('field'), scheme: schemeIds, notes: z.string().trim().max(400).optional() }).strict(),
  z.object({ action: z.literal('field-clear'), scheme: schemeIds }).strict(),
])

let tableReady: Promise<unknown> | null = null
function ensureTables(env: Env) {
  tableReady ??= env.DB.batch([
    env.DB.prepare('CREATE TABLE IF NOT EXISTS shorttrack_paint_requests (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, at INTEGER NOT NULL)'),
    env.DB.prepare('CREATE INDEX IF NOT EXISTS shorttrack_paint_requests_user_at ON shorttrack_paint_requests (user_id, at)'),
    env.DB.prepare('CREATE TABLE IF NOT EXISTS shorttrack_field_schemes (scheme TEXT PRIMARY KEY, design TEXT NOT NULL, research TEXT, updated_at INTEGER NOT NULL)'),
  ]).catch(error => {
    tableReady = null
    throw error
  })
  return tableReady
}

type PaintAnswer = { status?: string; message?: string; scheme?: unknown }

async function design(env: Env, content: string) {
  let response
  try {
    response = await claude(env, {
      model: PAINT_MODEL,
      system: PAINT_SYSTEM,
      messages: [{ role: 'user', content }],
      maxTokens: 8000,
      tools: [paintTool],
      forceTool: PAINT_TOOL,
      timeoutMs: 120000,
    })
  } catch (error) {
    if (error instanceof HttpError) throw error
    throw new HttpError(502, 'The paint designer is busy right now. Try again in a moment.')
  }
  if (stoppedForSafety(response)) return { refused: true as const, message: PAINT_REFUSAL }
  const answer = toolInput<PaintAnswer>(response, PAINT_TOOL)
  const message = typeof answer?.message === 'string' && !looksLikeCode(answer.message) ? answer.message.slice(0, 160) : ''
  if (!answer || answer.status !== 'ok') return { refused: true as const, message: message || PAINT_REFUSAL }
  const scheme = sanitizeScheme(answer.scheme)
  if (!scheme) throw new HttpError(502, 'That design came back empty. Try describing it another way.')
  return { refused: false as const, scheme, message }
}

/** Looks the real car up on the web and describes its paint in detail, for the designer to recreate. */
async function research(env: Env, ref: string) {
  try {
    const response = await claude(env, {
      model: PAINT_MODEL,
      system: RESEARCH_SYSTEM,
      messages: [{ role: 'user', content: `Describe the paint scheme of ${ref}.` }],
      maxTokens: 2500,
      webSearch: 4,
      timeoutMs: 120000,
    })
    const text = textOf(response)
    return looksLikeCode(text) ? '' : text.slice(0, 6000)
  } catch {
    return ''
  }
}

async function fieldDesigns(env: Env) {
  const rows = await env.DB.prepare('SELECT scheme, design, research, updated_at FROM shorttrack_field_schemes').all<{ scheme: string; design: string; research: string | null; updated_at: number }>()
  const designs: Record<string, CustomScheme> = {}
  const info: Record<string, { updatedAt: number; research: string }> = {}
  for (const row of rows.results) {
    if (!fieldRef(row.scheme)) continue
    let parsed: unknown = null
    try { parsed = JSON.parse(row.design) } catch { parsed = null }
    const clean = sanitizeScheme(parsed)
    if (!clean) continue
    designs[row.scheme] = clean
    info[row.scheme] = { updatedAt: row.updated_at, research: row.research ?? '' }
  }
  return { designs, info }
}

type PaintJobRow = { id: string; prompt: string; status: string; note: string | null; error: string | null; paint: string | null; created_at: number; started_at: number | null; heartbeat_at: number | null }

/** Paint jobs the PC may have waiting before new requests go to the site's own designer instead. */
const PAINT_QUEUE_MAX = 6
/** A paint job that has waited this long with the PC not checking in is given to the site's own designer. */
const PAINT_WAIT_OFFLINE_MS = 75_000
const QUICK_NOTE = 'The paint shop’s PC could not take this one, so the site’s designer drew it.'

/** Whether the owner's PC can paint right now: its worker checked in lately, knows paint jobs, and has Claude Code and ChatGPT. */
async function pcPaints(env: Env, now: number) {
  const host = await env.DB.prepare("SELECT value, updated_at FROM pc_bridge_state WHERE key = 'host'").first<{ value: string; updated_at: number }>()
  if (!host || now - host.updated_at > pcHostOnlineWindowMs) return false
  const report = parseStored<PcHostReport | null>(host.value, null)
  return Boolean(report && report.claude && report.engines.includes('chatgpt') && workerPaints(report.version))
}

const quickMessage = (message: string) => [message, QUICK_NOTE].filter(Boolean).join(' ')

/**
 * A paint job the PC did not finish (off, asleep, out of pictures) is finished by the site's own designer. Only one
 * reader gets to do it (the status moves to `fallback` first); the others see it as still being painted.
 */
async function finishOnSite(env: Env, row: PaintJobRow, from: 'queued' | 'running' | 'failed') {
  const claimed = await env.DB.prepare("UPDATE pc_image_jobs SET status = 'fallback', heartbeat_at = ? WHERE id = ? AND status = ?").bind(Date.now(), row.id, from).run()
  if (!claimed.meta.changes) return json({ status: 'running' })
  let note: PaintNote, error: string | null = null
  try {
    const result = await design(env, `<request>\n${row.prompt.replace(/<\/?request>/gi, '')}\n</request>`)
    note = result.refused ? { refused: true } : { scheme: result.scheme, message: quickMessage(result.message) }
    if (result.refused) error = result.message || PAINT_REFUSAL
  } catch (failure) {
    note = { final: true }
    error = failure instanceof HttpError ? failure.message : 'The paint shop could not finish that. Try again.'
  }
  await env.DB.prepare("UPDATE pc_image_jobs SET status = ?, note = ?, error = ?, finished_at = ? WHERE id = ? AND status = 'fallback'")
    .bind(error ? 'failed' : 'done', JSON.stringify(note), error, Date.now(), row.id).run()
  return paintJobAnswer({ ...row, status: error ? 'failed' : 'done', note: JSON.stringify(note), error })
}

function paintJobAnswer(row: PaintJobRow) {
  const note = parseStored<PaintNote | null>(row.note, null)
  if (row.status === 'done' && note?.skin) return json({ status: 'done', skin: note.skin, message: note.message ?? '' })
  if (row.status === 'done' && note?.scheme) return json({ status: 'done', scheme: note.scheme, message: note.message ?? '' })
  if (note?.refused) return json({ status: 'refused', message: row.error || PAINT_REFUSAL })
  return json({ status: 'failed', error: row.error || 'The paint shop could not finish that. Try again.' })
}

/** How a driver's paint job is going, for the Garage waiting on it. */
async function paintJob(env: Env, userId: string, id: string) {
  await ensurePcTables(env)
  const row = await env.DB.prepare("SELECT id, prompt, status, note, error, paint, created_at, started_at, heartbeat_at FROM pc_image_jobs WHERE id = ? AND kind = 'paint'").bind(id).first<PaintJobRow>()
  if (!row || parseStored<PcPaintLink | null>(row.paint, null)?.userId !== userId) return json({ error: 'That paint job no longer exists.' }, 404)
  const now = Date.now()
  if (row.status === 'queued') {
    if (now - row.created_at > PAINT_WAIT_OFFLINE_MS && !await pcPaints(env, now)) return finishOnSite(env, row, 'queued')
    const ahead = await env.DB.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE status IN ('queued', 'running') AND created_at < ?").bind(row.created_at).first<{ n: number }>()
    return json({ status: 'queued', ahead: ahead?.n ?? 0 })
  }
  if (row.status === 'running') return pcJobLost({ status: 'running', heartbeat_at: row.heartbeat_at, started_at: row.started_at }, now) ? finishOnSite(env, row, 'running') : json({ status: 'running' })
  if (row.status === 'fallback') {
    if (now - (row.heartbeat_at ?? now) < 4 * 60_000) return json({ status: 'running' })
    await env.DB.prepare("UPDATE pc_image_jobs SET status = 'failed', note = ?, error = ?, finished_at = ? WHERE id = ? AND status = 'fallback'").bind(JSON.stringify({ final: true } satisfies PaintNote), 'The paint shop could not finish that. Try again.', now, row.id).run()
    return json({ status: 'failed', error: 'The paint shop could not finish that. Try again.' })
  }
  if (row.status === 'failed' && !parseStored<PaintNote | null>(row.note, null)) return finishOnSite(env, row, 'failed')
  if (row.status === 'cancelled') return json({ status: 'failed', error: 'That paint job was cancelled.' })
  return paintJobAnswer(row)
}

/**
 * GET `?field=1`: the AI field's designed schemes (public; the admin also gets the research notes).
 * GET `?skin=<id>`: a driver's AI paint sheet (public by its random id: the other drivers in a race draw it).
 * GET `?garage=1`: the signed-in driver's Garage (each vehicle's livery, the vehicle last used, the kept schemes).
 * GET `?job=<id>`: how the driver's paint job is going: `queued` (with how many are ahead), `running`, `done` (with
 * the `skin`, or the site designer's `scheme` when the PC could not paint it), `refused` or `failed`.
 * POST `{prompt, layout}`: a signed-in driver's paint. With the owner's PC checked in it is queued for the PC bridge
 * (Claude Code writes the art direction, ChatGPT paints the vehicle's layout sheet) and the answer is 202
 * `{pending: {job}}`; otherwise, or with `quick`, Claude Opus designs a scheme of shapes at once. Car paint requests only.
 * POST `{action:'garage', garage}`: saves the driver's Garage.
 * POST `{action:'field', scheme}` (admin): research the real car the AI field scheme recreates, design it, store it.
 * POST `{action:'field-clear', scheme}` (admin): go back to the hand-made scheme.
 */
export async function shorttrackPaint(request: Request, env: Env) {
  await ensureTables(env)
  if (request.method === 'GET') {
    const query = new URL(request.url).searchParams
    const skin = query.get('skin')
    if (skin) {
      const stored = SKIN_ID.test(skin) ? await readSkin(env, skin) : null
      if (!stored) return json({ error: 'That paint was not found.' }, 404)
      return binary(stored.bytes, stored.type, { 'Cache-Control': 'public, max-age=31536000, immutable' })
    }
    if (query.get('garage') === '1') {
      const user = await currentUser(request, env)
      return json({ signedIn: Boolean(user), garage: user ? await readGarage(env, user.id) : null })
    }
    const job = query.get('job')
    if (job) {
      const user = await requireUser(request, env, 'Sign in to use the AI paint shop.')
      return z.string().uuid().safeParse(job).success ? paintJob(env, user.id, job) : json({ error: 'That paint job no longer exists.' }, 404)
    }
    if (query.get('field') !== '1') return json({ error: 'Not found.' }, 404)
    const { designs, info } = await fieldDesigns(env)
    const user = await currentUser(request, env)
    return json({ designs, ...(user?.isAdmin ? { info } : {}) }, 200, { 'Cache-Control': 'no-store' })
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  requireSameOrigin(request)
  const user = await requireUser(request, env, 'Sign in to use the AI paint shop.')
  const parsed = input.safeParse(await readJson(request, GARAGE_LIMITS.bytes))
  if (!parsed.success) return json({ error: `Describe the paint scheme in 2 to ${SCHEME_LIMITS.prompt} characters.` }, 400)
  const body = parsed.data

  if ('action' in body && body.action === 'garage') {
    await writeGarage(env, user.id, body.garage)
    return json({ saved: true, at: body.garage.at })
  }
  if ('action' in body) {
    if (!user.isAdmin) return json({ error: 'Only the administrator can repaint the AI field.' }, 403)
    if (body.action === 'field-clear') {
      await env.DB.prepare('DELETE FROM shorttrack_field_schemes WHERE scheme = ?').bind(body.scheme).run()
      return json({ cleared: true })
    }
    const ref = fieldRef(body.scheme)!
    if (body.notes && looksLikeCode(body.notes)) return json({ error: 'Notes are plain words about the paint only.' }, 400)
    const notes = await research(env, ref.ref)
    const result = await design(env, fieldRequest(ref, notes, body.notes ?? ''))
    if (result.refused) return json({ error: result.message || 'The designer could not paint that car.' }, 502)
    await env.DB.prepare('INSERT INTO shorttrack_field_schemes (scheme, design, research, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(scheme) DO UPDATE SET design = excluded.design, research = excluded.research, updated_at = excluded.updated_at')
      .bind(body.scheme, JSON.stringify(result.scheme), notes, Date.now()).run()
    return json({ scheme: result.scheme, message: result.message, research: notes })
  }

  const { prompt } = body
  if (looksLikeCode(prompt)) return json({ refused: true, message: PAINT_REFUSAL })
  const now = Date.now()
  await ensurePcTables(env)
  const mine = await env.DB.prepare("SELECT id FROM pc_image_jobs WHERE kind = 'paint' AND status IN ('queued', 'running', 'fallback') AND json_extract(paint, '$.userId') = ? ORDER BY created_at DESC LIMIT 1").bind(user.id).first<{ id: string }>()
  if (mine) return json({ pending: { job: mine.id } }, 202)
  const since = now - 86400000
  if (!user.isAdmin) {
    const used = await env.DB.prepare('SELECT COUNT(*) AS n FROM shorttrack_paint_requests WHERE user_id = ? AND at > ?').bind(user.id, since).first<{ n: number }>()
    if ((used?.n ?? 0) >= PAINT_DAILY_LIMIT) return json({ error: `You have used today's ${PAINT_DAILY_LIMIT} AI paint jobs. Try again tomorrow.` }, 429)
  }
  await env.DB.batch([
    env.DB.prepare('INSERT INTO shorttrack_paint_requests (user_id, at) VALUES (?, ?)').bind(user.id, now),
    env.DB.prepare('DELETE FROM shorttrack_paint_requests WHERE at < ?').bind(since - 86400000),
  ])
  if (!body.quick && await pcPaints(env, now) && await waitingPcJobs(env) < PAINT_QUEUE_MAX) {
    const job = await queuePcPaint(env, { prompt, link: { userId: user.id, layout: body.layout === 'truck' ? 'truck' : 'car' } })
    return json({ pending: { job } }, 202)
  }
  const result = await design(env, `<request>\n${prompt.replace(/<\/?request>/gi, '')}\n</request>`)
  return result.refused ? json({ refused: true, message: result.message }) : json({ scheme: result.scheme, message: result.message })
}
