import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http.js'
import { requireUser } from '../auth.js'
import { askStudio } from '../studio-ai.js'
import { ensurePcTables, queuePcExcel, workerExcels } from '../pc-jobs.js'
import { answerJsonSchema, askSchema, excelSystemPrompt, excelUserPrompt, readAnswer, type ExcelAnswer } from '../../lib/excel/ai.js'
import { pcHostOnlineWindowMs, pcJobLost, type PcHostReport } from '../../lib/pc-images.js'

const EXCEL_JOB_TTL_MS = 30 * 60_000
const cancelSchema = z.object({ action: z.literal('cancel'), id: z.string().uuid() }).strict()
const LIBRARY_KEY = 'excel-rule-library'
const style = z.object({ fill: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(), font: z.string().regex(/^#[0-9A-Fa-f]{6}$/).nullable().optional(), bold: z.boolean().optional(), italic: z.boolean().optional(), underline: z.boolean().optional(), strike: z.boolean().optional() }).strict()
const templateSchema = z.object({
  id: z.string().uuid(), name: z.string().trim().min(1).max(80), type: z.string().max(40), operator: z.string().max(40).nullable(), formulas: z.array(z.string().max(8_192)).max(3),
  text: z.string().max(255).nullable(), stopIfTrue: z.boolean(), anchor: z.string().max(16), extras: z.string().max(4_000).refine(value => !value || /^<(colorScale|dataBar|iconSet)\b/.test(value)), style,
}).strict()
const librarySchema = z.object({ action: z.literal('library'), templates: z.array(templateSchema).max(200) }).strict()
const postSchema = z.discriminatedUnion('action', [askSchema, cancelSchema, librarySchema])

type ExcelRow = { id: string; status: string; engine: string; error: string | null; research: string | null; created_at: number; started_at: number | null; heartbeat_at: number | null }

function anyOfNull(schema: unknown): unknown {
  if (Array.isArray(schema)) return schema.map(anyOfNull)
  if (!schema || typeof schema !== 'object') return schema
  const entries = Object.entries(schema as Record<string, unknown>).map(([key, value]) => [key, key === 'properties' ? Object.fromEntries(Object.entries(value as Record<string, unknown>).map(([name, item]) => [name, anyOfNull(item)])) : key === 'items' ? anyOfNull(value) : value])
  const object = Object.fromEntries(entries) as Record<string, unknown>
  if (Array.isArray(object.type) && object.type.includes('null')) {
    const { type, ...rest } = object
    const base = (type as string[]).find(item => item !== 'null')
    return { anyOf: [{ ...rest, type: base }, { type: 'null' }] }
  }
  return object
}

const geminiSchema = anyOfNull(answerJsonSchema) as Record<string, unknown>

async function purge(env: Env, now: number) {
  await env.DB.prepare("DELETE FROM pc_image_jobs WHERE kind = 'excel' AND created_at < ?").bind(now - EXCEL_JOB_TTL_MS).run()
}

async function hostReport(env: Env, now: number) {
  const host = await env.DB.prepare("SELECT value, updated_at FROM pc_bridge_state WHERE key = 'host'").first<{ value: string; updated_at: number }>()
  return { online: Boolean(host && now - host.updated_at < pcHostOnlineWindowMs), report: parseStored<PcHostReport | null>(host?.value, null) }
}

async function readJob(env: Env, id: string) {
  const now = Date.now()
  const row = await env.DB.prepare("SELECT id, status, engine, error, research, created_at, started_at, heartbeat_at FROM pc_image_jobs WHERE id = ? AND kind = 'excel'").bind(id).first<ExcelRow>()
  if (!row) return json({ status: 'gone', error: 'That request is no longer waiting. Ask again.' }, 404)
  if (row.status === 'running' && pcJobLost(row, now)) {
    await env.DB.prepare('DELETE FROM pc_image_jobs WHERE id = ?').bind(id).run()
    return json({ status: 'failed', error: 'Your PC stopped answering while it was working on this. Try again.' })
  }
  if (row.status === 'done' || row.status === 'failed' || row.status === 'cancelled') {
    await env.DB.prepare('DELETE FROM pc_image_jobs WHERE id = ?').bind(id).run()
    const answer = row.status === 'done' ? readAnswer(parseStored<{ answer?: unknown }>(row.research, {}).answer) : null
    if (row.status === 'done' && answer) return json({ status: 'done', answer })
    return json({ status: 'failed', error: row.error ?? (row.status === 'cancelled' ? 'Cancelled.' : 'The answer could not be read. Try again.') })
  }
  const { online, report } = await hostReport(env, now)
  return json({ status: row.status, online, busy: Boolean(report?.busy && report.busy !== id), engines: report?.engines ?? [] })
}

async function askSite(env: Env, ask: z.infer<typeof askSchema>): Promise<ExcelAnswer> {
  const reply = await askStudio(env, { system: excelSystemPrompt(), messages: [{ role: 'user', content: excelUserPrompt(ask) }], maxTokens: 16_000, json: { name: 'excel_answer', schema: geminiSchema } })
  const answer = readAnswer(reply.data)
  if (!answer) throw new HttpError(502, reply.refused ? 'Gemini would not answer that. Rephrase the request.' : 'Gemini’s answer could not be read. Try again.')
  return answer
}

/**
 * The admin Excel workbench's assistant. Only the structure the browser builds (`buildOutline`: formulas, rules,
 * names, macro code) reaches this route; it never receives cell values. Site answers (Gemini) are returned at once
 * and nothing is stored. PC answers (Claude Code or ChatGPT on the owner's PC) wait in `pc_image_jobs` (kind `excel`)
 * only until the page reads them, and are deleted then or after 30 minutes.
 * POST `{ action: 'ask', engine, task, instruction, focus, outline }` → `{ answer }` or `{ job }`; POST `{ action: 'cancel', id }`;
 * GET `?job=<id>` → `{ status, answer?, error?, online }`. GET `?library=1` / POST `{ action: 'library', templates }`: saved conditional-format rule styles (formulas and colours only), D1 `library_settings` key `excel-rule-library`.
 */
export async function excelAssist(request: Request, env: Env) {
  const site = request.headers.get('sec-fetch-site')
  if (site && site !== 'same-origin' && site !== 'none') return json({ error: 'This request is not allowed.' }, 403)
  const user = await requireUser(request, env, 'Sign in as an administrator to use the Excel workbench.')
  if (!user.isAdmin) throw new HttpError(403, 'Administrator access required.')
  const url = new URL(request.url)
  if (request.method === 'GET') {
    if (url.searchParams.get('library')) {
      const row = await env.DB.prepare('SELECT value FROM library_settings WHERE key = ?').bind(LIBRARY_KEY).first<{ value: string }>().catch(() => null)
      const parsed = z.array(templateSchema).safeParse(parseStored(row?.value, []))
      return json({ templates: parsed.success ? parsed.data : [] })
    }
    if (!url.searchParams.get('status')) {
      const id = url.searchParams.get('job') ?? ''
      if (!z.string().uuid().safeParse(id).success) return json({ error: 'Not found.' }, 404)
      if (!user.isOwner) throw new HttpError(403, 'Only the owner can use their PC.')
      await ensurePcTables(env)
      return readJob(env, id)
    }
    if (!user.isOwner) return json({ owner: false, online: false, ready: [] })
    await ensurePcTables(env)
    const { online, report } = await hostReport(env, Date.now())
    const excel = Boolean(report?.engines.includes('excel') && workerExcels(report.version))
    const ready = excel ? [report?.claude ? 'claude' : '', report?.engines.includes('chatgpt') ? 'chatgpt' : ''].filter(Boolean) : []
    return json({ owner: true, online, ready, version: report?.version ?? null, needsUpdate: Boolean(report && !excel) })
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  requireSameOrigin(request)
  const parsed = postSchema.safeParse(await readJson(request, 1_500_000))
  if (!parsed.success) return json({ error: 'That request could not be read. Try a smaller selection.' }, 400)
  const input = parsed.data
  if (input.action === 'library') {
    await env.DB.prepare('INSERT INTO library_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(LIBRARY_KEY, JSON.stringify(input.templates), Date.now()).run()
    return json({ templates: input.templates })
  }
  if (input.action === 'cancel') {
    if (!user.isOwner) throw new HttpError(403, 'Only the owner can use their PC.')
    await ensurePcTables(env)
    await env.DB.prepare("DELETE FROM pc_image_jobs WHERE id = ? AND kind = 'excel' AND status = 'queued'").bind(input.id).run()
    await env.DB.prepare("UPDATE pc_image_jobs SET status = 'cancelled', research = NULL, finished_at = ? WHERE id = ? AND kind = 'excel' AND status = 'running'").bind(Date.now(), input.id).run()
    return json({ ok: true })
  }
  if (input.engine === 'gemini') return json({ answer: await askSite(env, input) })
  if (!user.isOwner) throw new HttpError(403, 'Only the owner can use their PC. Pick Gemini instead.')
  await ensurePcTables(env)
  const now = Date.now()
  await purge(env, now)
  const waiting = await env.DB.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE kind = 'excel' AND status IN ('queued', 'running')").first<{ n: number }>()
  if ((waiting?.n ?? 0) >= 3) return json({ error: 'Three questions are already waiting for your PC. Let them finish first.' }, 429)
  const job = await queuePcExcel(env, { engine: input.engine, prompt: `${excelSystemPrompt()}\n\n${excelUserPrompt(input)}`, schema: answerJsonSchema })
  const { online } = await hostReport(env, now)
  return json({ job, online })
}
