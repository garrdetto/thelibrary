import { z } from 'zod'
import type { Env } from '../env.js'
import { json, parseStored, readJson, readText, requireSameOrigin } from '../http.js'
import { currentUser } from '../auth.js'
import { tokenMatches } from './axiom-radar.js'
import { saveStudioPicture, studioItemFor } from './studio.js'
import { ensurePcTables, GENEALOGY_PAUSE_KEY, queuePcPicture, waitingPcJobs, workerExcels, workerPaints, workerPromptCurrent, workerResearches, type PcPaintLink, type PcStudioLink } from '../pc-jobs.js'
import { acceptResearch, BRIDGE_RUN_TIMEOUT_MS, readMeta } from '../genealogy/bridge.js'
import { kickResearch } from '../genealogy/research-do.js'
import { SKIN_MAX_BYTES, plainLine, saveSkin, type SkinResult } from '../shorttrack-skins.js'
import { PAINT_REFUSAL } from '../shorttrack-paint.js'
import type { CustomScheme } from '../../../modules-src/shorttrack/shared/PaintScheme'
import {
  pcHostOnlineWindowMs, pcImageAspects, pcImageEngines, pcImageMaxCount, pcImagePromptMax, pcJobLost, pcWorkerEngines,
  type PcHostReport, type PcImageEngine, type PcImageFile, type PcImageJob, type PcImagesView,
} from '../../lib/pc-images.js'

type JobRow = {
  id: string
  prompt: string
  aspect: string
  engine: string
  count: number
  status: string
  note: string | null
  error: string | null
  images: string
  cost_usd: number | null
  host: string | null
  created_at: number
  started_at: number | null
  heartbeat_at: number | null
  finished_at: number | null
  studio: string | null
  source_key: string | null
  kind: string | null
  paint: string | null
  research: string | null
}

/** What a paint job's `note` holds once it is over: the sheet (or the site designer's scheme when the PC could not paint it) and the sentence for the driver. */
export type PaintNote = { skin?: SkinResult; scheme?: CustomScheme; message?: string; refused?: boolean; final?: boolean }

const imageTypes = ['image/png', 'image/jpeg', 'image/webp'] as const
const maxImageBytes = 8 * 1024 * 1024
const text = (max: number) => z.string().transform(value => value.trim().slice(0, max))
const engineOf = (value: string): PcImageEngine => (pcImageEngines as readonly string[]).includes(value) ? value as PcImageEngine : 'claude'

const createInput = z.object({
  action: z.literal('create'),
  prompt: z.string().trim().min(3, 'Describe the picture in a few words.').max(pcImagePromptMax, 'That description is too long.'),
  aspect: z.enum(pcImageAspects),
  engine: z.enum(pcImageEngines),
  count: z.number().int().min(1).max(pcImageMaxCount),
}).strict()
const colourText = z.string().max(9).nullable().optional()
const paintBrief = z.object({
  refused: z.boolean(),
  name: z.string().max(80).nullable().optional(),
  message: z.string().max(400).nullable().optional(),
  primary: colourText, secondary: colourText, accent: colourText,
  num: z.object({ fill: colourText, outline: colourText, accent: colourText, slant: z.boolean().nullable().optional() }).nullable().optional(),
})
const jobAction = z.object({ action: z.enum(['cancel', 'delete', 'retry']), id: z.string().uuid() }).strict()
const ownerInput = z.discriminatedUnion('action', [createInput, jobAction])

const syncInput = z.object({
  report: z.object({
    host: text(80),
    version: text(20),
    claude: text(60).nullable(),
    engines: z.array(z.enum(pcWorkerEngines)).max(pcWorkerEngines.length),
    busy: z.string().uuid().nullable(),
  }).strict(),
  result: z.object({
    id: z.string().uuid(),
    status: z.enum(['done', 'failed']),
    note: text(1_500).nullable(),
    error: text(600).nullable(),
    costUsd: z.number().finite().min(0).max(100).nullable(),
    images: z.array(z.object({ type: z.enum(imageTypes), data: z.string().max(Math.ceil(maxImageBytes / 3) * 4 + 4) })).max(pcImageMaxCount),
    paint: paintBrief.optional(),
    research: z.unknown().optional(),
    excel: z.unknown().optional(),
    usageLimit: z.object({ retryAfterMs: z.number().int().min(0).max(7 * 24 * 3_600_000) }).strict().optional(),
  }).strict().optional(),
  wantJob: z.boolean(),
}).strict()

function toJob(row: JobRow): PcImageJob {
  const files = parseStored<PcImageFile[]>(row.images, [])
  if (row.kind === 'paint') {
    const note = parseStored<PaintNote | null>(row.note, null)
    return {
      id: row.id, prompt: row.prompt, aspect: '4:3', engine: engineOf(row.engine), count: 1, status: (row.status === 'fallback' ? 'running' : row.status) as PcImageJob['status'],
      note: note?.message ?? null, error: row.error,
      images: note?.skin ? [{ url: `/api/shorttrack-paint?skin=${note.skin.id}`, type: 'image/webp', bytes: 0 }] : [],
      costUsd: row.cost_usd, host: row.host, fromStudio: false, paint: true, createdAt: row.created_at, startedAt: row.started_at, finishedAt: row.finished_at,
    }
  }
  return {
    id: row.id,
    prompt: row.prompt,
    aspect: row.aspect as PcImageJob['aspect'],
    engine: engineOf(row.engine),
    count: row.count,
    status: row.status as PcImageJob['status'],
    note: row.note,
    error: row.error,
    images: files.map((file, index) => ({ url: `/api/pc-images?image=${row.id}&n=${index}`, type: file.type, bytes: file.bytes })),
    costUsd: row.cost_usd,
    host: row.host,
    fromStudio: Boolean(row.studio),
    createdAt: row.created_at,
    startedAt: row.started_at,
    finishedAt: row.finished_at,
  }
}

async function failLostJobs(env: Env, now: number) {
  const { results } = await env.DB.prepare("SELECT id, status, heartbeat_at, started_at FROM pc_image_jobs WHERE status = 'running'").all<Pick<JobRow, 'id' | 'status' | 'heartbeat_at' | 'started_at'>>()
  const lost = results.filter(row => pcJobLost(row, now))
  if (!lost.length) return
  await env.DB.batch(lost.map(row => env.DB.prepare("UPDATE pc_image_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'running'")
    .bind('Your PC stopped answering while it was working on this (closed, asleep or restarted). Try again.', now, row.id)))
}

async function hostState(env: Env, now: number) {
  const host = await env.DB.prepare("SELECT value, updated_at FROM pc_bridge_state WHERE key = 'host'").first<{ value: string; updated_at: number }>()
  return {
    online: Boolean(host && now - host.updated_at < pcHostOnlineWindowMs),
    checkedInAt: host?.updated_at ?? null,
    report: parseStored<PcHostReport | null>(host?.value, null),
  }
}

async function view(env: Env): Promise<PcImagesView> {
  const now = Date.now()
  await failLostJobs(env, now)
  const [host, jobs] = await Promise.all([hostState(env, now), env.DB.prepare("SELECT * FROM pc_image_jobs WHERE IFNULL(kind, '') NOT IN ('genealogy', 'excel') ORDER BY created_at DESC LIMIT 40").all<JobRow>()])
  return { now, ...host, jobs: jobs.results.map(toJob) }
}

/** One request, for the Image Studio waiting on it: its state, the PC's check-in, and the studio creation once it is made. */
async function oneJob(env: Env, id: string) {
  const now = Date.now()
  await failLostJobs(env, now)
  const row = await env.DB.prepare("SELECT * FROM pc_image_jobs WHERE id = ? AND IFNULL(kind, '') NOT IN ('genealogy', 'excel')").bind(id).first<JobRow>()
  if (!row) return json({ error: 'That picture request no longer exists.' }, 404)
  const link = parseStored<PcStudioLink | null>(row.studio, null)
  const item = row.status === 'done' && link ? await studioItemFor(env, link.userId, link.creationId) : null
  return json({ now, ...(await hostState(env, now)), job: toJob(row), item })
}

async function removeFiles(env: Env, row: JobRow | null) {
  if (!row) return
  await Promise.all(parseStored<PcImageFile[]>(row.images, []).map(file => env.FILES.delete(file.key)))
}

async function ownerAction(request: Request, env: Env) {
  requireSameOrigin(request)
  const parsed = ownerInput.safeParse(await readJson(request, 6_000))
  if (!parsed.success) return json({ error: parsed.error.issues[0]?.message ?? 'That request could not be read.' }, 400)
  const input = parsed.data
  const now = Date.now()
  if (input.action === 'create') {
    if (await waitingPcJobs(env) >= 10) return json({ error: 'Ten pictures are already waiting for your PC. Let some finish first.' }, 429)
    await queuePcPicture(env, { prompt: input.prompt, aspect: input.aspect, engine: input.engine, count: input.count })
    return json(await view(env))
  }
  const row = await env.DB.prepare("SELECT * FROM pc_image_jobs WHERE id = ? AND IFNULL(kind, '') NOT IN ('genealogy', 'excel')").bind(input.id).first<JobRow>()
  if (!row) return json({ error: 'That picture request no longer exists.' }, 404)
  if (input.action === 'cancel') {
    await env.DB.prepare("UPDATE pc_image_jobs SET status = 'cancelled', finished_at = ? WHERE id = ? AND status IN ('queued', 'running')").bind(now, input.id).run()
  } else if (input.action === 'retry') {
    if (row.kind === 'paint') return json({ error: 'A Short Track paint job is asked for again from the Garage.' }, 400)
    await queuePcPicture(env, { prompt: row.prompt, aspect: row.aspect as PcImageJob['aspect'], engine: engineOf(row.engine), count: row.count, sourceKey: row.source_key })
  } else {
    await removeFiles(env, row)
    await env.DB.prepare('DELETE FROM pc_image_jobs WHERE id = ?').bind(input.id).run()
  }
  return json(await view(env))
}

async function serveImage(env: Env, id: string, index: number) {
  const row = await env.DB.prepare('SELECT images FROM pc_image_jobs WHERE id = ?').bind(id).first<{ images: string }>()
  const file = parseStored<PcImageFile[]>(row?.images, [])[index]
  if (!file) return json({ error: 'That picture was not found.' }, 404)
  const { value: bytes } = await env.FILES.getWithMetadata<{ type?: string }>(file.key, 'arrayBuffer')
  if (!bytes) return json({ error: 'That picture was not found.' }, 404)
  return new Response(bytes, { headers: { 'Content-Type': file.type, 'Cache-Control': 'private, max-age=86400', 'X-Content-Type-Options': 'nosniff' } })
}

function decodeBase64(data: string) {
  const binary = atob(data)
  const bytes = new Uint8Array(binary.length)
  for (let index = 0; index < binary.length; index++) bytes[index] = binary.charCodeAt(index)
  return bytes
}

function looksLikeImage(bytes: Uint8Array, type: string) {
  if (type === 'image/png') return bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47
  if (type === 'image/jpeg') return bytes[0] === 0xff && bytes[1] === 0xd8
  return bytes[0] === 0x52 && bytes[1] === 0x49 && bytes[8] === 0x57 && bytes[9] === 0x45
}

/** A paint job's answer: the painted layout sheet becomes the driver's paint sheet; a refusal or failure is kept for the Garage to read. */
async function savePaintResult(env: Env, row: JobRow, result: NonNullable<z.infer<typeof syncInput>['result']>, now: number) {
  const link = parseStored<PcPaintLink | null>(row.paint, null)
  const fail = (error: string, note: PaintNote | null) => env.DB.prepare("UPDATE pc_image_jobs SET status = 'failed', note = ?, error = ?, cost_usd = ?, finished_at = ? WHERE id = ? AND status = 'running'")
    .bind(note ? JSON.stringify(note) : null, error, result.costUsd, now, row.id).run()
  if (!link) { await fail('This paint job lost its driver.', { final: true }); return }
  if (result.paint?.refused) { await fail(plainLine(result.paint.message, 200) || PAINT_REFUSAL, { refused: true }); return }
  const image = result.images[0], bytes = image ? decodeBase64(image.data) : null
  if (result.status !== 'done' || !result.paint || !image || !bytes || !bytes.length || bytes.length > SKIN_MAX_BYTES || !looksLikeImage(bytes, image.type)) {
    await fail(result.error || 'The PC finished without painting it.', null)
    return
  }
  const still = await env.DB.prepare("SELECT status FROM pc_image_jobs WHERE id = ?").bind(row.id).first<{ status: string }>()
  if (still?.status !== 'running') return
  const skin = await saveSkin(env, link, row.prompt, result.paint, { bytes, type: image.type }, now)
  const note: PaintNote = { skin, message: plainLine(result.paint.message, 200) || `Painted: ${skin.name}.` }
  await env.DB.prepare("UPDATE pc_image_jobs SET status = 'done', note = ?, error = NULL, cost_usd = ?, finished_at = ? WHERE id = ? AND status = 'running'")
    .bind(JSON.stringify(note), result.costUsd, now, row.id).run()
}

/** An Excel workbench answer replaces the question in `research` (so the prompt is gone) until the page reads and deletes it. */
async function saveExcelResult(env: Env, row: JobRow, result: NonNullable<z.infer<typeof syncInput>['result']>, now: number) {
  const answer = result.status === 'done' && result.excel && typeof result.excel === 'object' ? result.excel : null
  const body = answer ? JSON.stringify({ answer }) : null
  if (body && body.length > 400_000) {
    await env.DB.prepare("UPDATE pc_image_jobs SET status = 'failed', research = NULL, error = ?, finished_at = ? WHERE id = ? AND status = 'running'").bind('The answer was too long. Ask about a smaller part.', now, row.id).run()
    return
  }
  await env.DB.prepare("UPDATE pc_image_jobs SET status = ?, research = ?, error = ?, cost_usd = ?, finished_at = ? WHERE id = ? AND status = 'running'")
    .bind(body ? 'done' : 'failed', body, body ? null : (result.error || 'No answer came back from the PC.'), result.costUsd, now, row.id).run()
}

async function saveResult(env: Env, result: NonNullable<z.infer<typeof syncInput>['result']>, now: number, workerVersion: string) {
  const row = await env.DB.prepare('SELECT * FROM pc_image_jobs WHERE id = ?').bind(result.id).first<JobRow>()
  if (!row || row.status !== 'running') return
  if (row.kind === 'paint') { await savePaintResult(env, row, result, now); return }
  if (row.kind === 'excel') { await saveExcelResult(env, row, result, now); return }
  if (row.kind === 'genealogy') {
    await acceptResearch(env, row, { status: result.status, error: result.error, research: result.research, usageLimit: result.usageLimit }, now, undefined, workerPromptCurrent(workerVersion))
    const treeId = readMeta(row.research)?.treeId
    if (treeId && !result.usageLimit) await kickResearch(env, treeId)
    return
  }
  const files: PcImageFile[] = []
  let first: { bytes: Uint8Array; type: string } | null = null
  for (const [index, image] of result.images.entries()) {
    const bytes = decodeBase64(image.data)
    if (!bytes.length || bytes.length > maxImageBytes || !looksLikeImage(bytes, image.type)) continue
    const key = `pc-images/${row.id}/${index}`
    await env.FILES.put(key, bytes, { metadata: { type: image.type } })
    files.push({ key, type: image.type, bytes: bytes.length })
    first ??= { bytes, type: image.type }
  }
  const status = files.length ? 'done' : 'failed'
  const error = status === 'failed' ? (result.error || 'The PC finished without making a picture.') : null
  const saved = await env.DB.prepare("UPDATE pc_image_jobs SET status = ?, note = ?, error = ?, images = ?, cost_usd = ?, finished_at = ? WHERE id = ? AND status = 'running'")
    .bind(status, result.note, error, JSON.stringify(files), result.costUsd, now, row.id).run()
  if (!saved.meta.changes) { await Promise.all(files.map(file => env.FILES.delete(file.key))); return }
  const link = parseStored<PcStudioLink | null>(row.studio, null)
  if (link && first) await saveStudioPicture(env, link, first.bytes, first.type)
}

async function genealogyPaused(env: Env, now: number) {
  const row = await env.DB.prepare('SELECT value FROM pc_bridge_state WHERE key = ?').bind(GENEALOGY_PAUSE_KEY).first<{ value: string }>()
  return Number(row?.value ?? 0) > now
}

/**
 * Hands out the next waiting request: pictures and paint first, oldest first (paint only to a worker new enough to
 * paint); then genealogy research, pivoted branches first and then oldest, only to a worker that researches and only
 * while no usage limit has paused it.
 */
async function claimNext(env: Env, host: string, now: number, paints: boolean, researches: boolean, excels: string[]) {
  for (let attempt = 0; attempt < 3; attempt++) {
    let next = excels.length ? await env.DB.prepare(`SELECT * FROM pc_image_jobs WHERE status = 'queued' AND kind = 'excel' AND engine IN (${excels.map(() => '?').join(', ')}) ORDER BY created_at LIMIT 1`).bind(...excels).first<JobRow>() : null
    next ??= await env.DB.prepare(`SELECT * FROM pc_image_jobs WHERE status = 'queued' AND ${paints ? "(kind IS NULL OR kind = 'paint')" : 'kind IS NULL'} ORDER BY created_at LIMIT 1`).first<JobRow>()
    if (!next && researches && !(await genealogyPaused(env, now))) {
      next = await env.DB.prepare("SELECT * FROM pc_image_jobs WHERE status = 'queued' AND kind = 'genealogy' ORDER BY IFNULL(json_extract(research, '$.priority'), 0) DESC, created_at LIMIT 1").first<JobRow>()
    }
    if (!next) return null
    const claimed = await env.DB.prepare("UPDATE pc_image_jobs SET status = 'running', host = ?, started_at = ?, heartbeat_at = ? WHERE id = ? AND status = 'queued'")
      .bind(host, now, now, next.id).run()
    if (!claimed.meta.changes) continue
    if (next.kind === 'excel') {
      const question = parseStored<{ prompt?: string; schema?: unknown } | null>(next.research, null)
      if (!question?.prompt) { await env.DB.prepare("UPDATE pc_image_jobs SET status = 'failed', error = 'This question lost its text.', finished_at = ? WHERE id = ?").bind(now, next.id).run(); continue }
      return { id: next.id, kind: 'excel' as const, prompt: '', aspect: next.aspect, engine: engineOf(next.engine), count: 0, source: false, excel: { prompt: question.prompt, schema: question.schema ?? null } }
    }
    if (next.kind === 'genealogy') {
      const meta = readMeta(next.research)
      if (!meta) { await env.DB.prepare("UPDATE pc_image_jobs SET status = 'failed', error = 'This research job lost its request.', finished_at = ? WHERE id = ?").bind(now, next.id).run(); continue }
      return { id: next.id, kind: 'genealogy' as const, prompt: next.prompt, aspect: next.aspect, engine: 'chatgpt' as const, count: 0, source: false, research: meta.request, timeoutMs: BRIDGE_RUN_TIMEOUT_MS }
    }
    const base = { id: next.id, prompt: next.prompt, aspect: next.aspect, engine: engineOf(next.engine), count: next.count, source: Boolean(next.source_key) }
    if (next.kind !== 'paint') return base
    return { ...base, kind: 'paint' as const, layout: parseStored<PcPaintLink | null>(next.paint, null)?.layout ?? 'car' }
  }
  return null
}

/** The picture a running request edits, for the PC worker only. */
async function serveSource(env: Env, id: string) {
  const row = await env.DB.prepare("SELECT source_key FROM pc_image_jobs WHERE id = ? AND status = 'running'").bind(id).first<{ source_key: string | null }>()
  if (!row?.source_key) return json({ error: 'There is no picture to edit for this request.' }, 404)
  const stored = await env.FILES.getWithMetadata<{ mime?: string }>(row.source_key, 'arrayBuffer')
  if (!stored.value) return json({ error: 'The picture to edit is gone.' }, 404)
  return new Response(stored.value, { headers: { 'Content-Type': stored.metadata?.mime ?? 'image/png', 'Cache-Control': 'no-store' } })
}

async function sync(request: Request, env: Env) {
  if (!await tokenMatches(request, env)) return json({ error: 'Unauthorized.' }, 401)
  await ensurePcTables(env)
  if (request.method === 'GET') {
    const source = new URL(request.url).searchParams.get('source') ?? ''
    return z.string().uuid().safeParse(source).success ? serveSource(env, source) : json({ error: 'Not found.' }, 404)
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  const parsed = syncInput.safeParse(JSON.parse(await readText(request, 48 * 1024 * 1024)))
  if (!parsed.success) return json({ error: 'The PC update could not be read.' }, 400)
  const now = Date.now()
  const { report, result, wantJob } = parsed.data
  await env.DB.prepare("INSERT INTO pc_bridge_state (key, value, updated_at) VALUES ('host', ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at")
    .bind(JSON.stringify(report), now).run()
  if (result) await saveResult(env, result, now, report.version)
  let keepGoing = true
  if (report.busy && report.busy !== result?.id) {
    await env.DB.prepare("UPDATE pc_image_jobs SET heartbeat_at = ? WHERE id = ? AND status = 'running'").bind(now, report.busy).run()
    const current = await env.DB.prepare('SELECT status FROM pc_image_jobs WHERE id = ?').bind(report.busy).first<{ status: string }>()
    keepGoing = current?.status === 'running'
  }
  const researches = report.engines.includes('genealogy') && workerResearches(report.version)
  const excels = report.engines.includes('excel') && workerExcels(report.version) ? [report.claude ? 'claude' : '', report.engines.includes('chatgpt') ? 'chatgpt' : ''].filter(Boolean) : []
  const job = wantJob && !report.busy ? await claimNext(env, report.host, now, workerPaints(report.version), researches, excels) : null
  return json({ ok: true, now, keepGoing, job })
}

/**
 * Pictures made on the owner's PC with their own subscriptions (Claude Code, ChatGPT through Codex, Gemini through Antigravity).
 * GET `/api/pc-images` (owner): the PC's check-in and the latest requests; `?image=<id>&n=<index>` serves one picture;
 * `?job=<id>` is one request plus, for an Image Studio request that is done, its studio creation.
 * POST `/api/pc-images` (owner, same origin): `{ action: 'create', prompt, aspect, engine, count }`, or `{ action: 'cancel' | 'retry' | 'delete', id }`.
 * `/api/pc-images/sync` (server-to-server, `Authorization: Bearer AXIOM_RADAR_TOKEN`): POST checks the PC worker in, takes finished
 * pictures and genealogy research and hands out the next waiting request; GET `?source=<id>` returns the picture a running request edits.
 * Genealogy research jobs (kind `genealogy`) never show in the picture list; the genealogy module reads them.
 */
export async function pcImages(request: Request, env: Env) {
  const url = new URL(request.url)
  if (url.pathname.endsWith('/sync')) return sync(request, env)
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return json({ error: 'This request is not allowed.' }, 403)
  const user = await currentUser(request, env)
  if (!user?.isOwner) return json({ error: 'Only the owner can make pictures on their PC.' }, 403)
  await ensurePcTables(env)
  if (request.method === 'POST') return ownerAction(request, env)
  if (request.method !== 'GET') return json({ error: 'Method not allowed.' }, 405)
  const image = url.searchParams.get('image')
  if (image) {
    const index = Number(url.searchParams.get('n') ?? 0)
    if (!z.string().uuid().safeParse(image).success || !Number.isInteger(index) || index < 0 || index >= pcImageMaxCount) return json({ error: 'That picture was not found.' }, 404)
    return serveImage(env, image, index)
  }
  const job = url.searchParams.get('job')
  if (job) return z.string().uuid().safeParse(job).success ? oneJob(env, job) : json({ error: 'That picture request no longer exists.' }, 404)
  return json(await view(env))
}
