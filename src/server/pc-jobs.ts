import type { Env } from './env.js'
import type { PcImageAspect, PcImageEngine } from '../lib/pc-images.js'
import type { SkinLayoutId } from '../../modules-src/shorttrack/shared/SkinLayout'

/** What a picture asked for in the Image Studio needs to become a studio creation once the PC sends it back. */
export type PcStudioLink = { userId: string; creationId: string; title: string; prompt: string; content: string; parentId: string | null }

/** What a Short Track paint job (kind `paint`) needs to become a driver's paint sheet: who asked and for which paint layout. */
export type PcPaintLink = { userId: string; layout: SkinLayoutId }

/** The PC worker version that knows paint jobs; older workers are only handed pictures. */
export const pcPaintWorkerVersion = [1, 2, 0] as const

/** The PC worker version that knows genealogy research jobs (kind `genealogy`); older workers are never handed one. */
export const pcResearchWorkerVersion = [1, 3, 0] as const

function atLeast(version: string | null | undefined, wanted: readonly number[]) {
  const parts = String(version ?? '').split('.').map(part => Number.parseInt(part, 10))
  for (let index = 0; index < 3; index++) {
    const have = Number.isFinite(parts[index]) ? parts[index] : 0
    if (have !== wanted[index]) return have > wanted[index]
  }
  return true
}

export function workerPaints(version: string | null | undefined) {
  return atLeast(version, pcPaintWorkerVersion)
}

export function workerResearches(version: string | null | undefined) {
  return atLeast(version, pcResearchWorkerVersion)
}

/** The PC worker version that answers Excel workbench questions (kind `excel`) with Claude Code or ChatGPT. */
export const pcExcelWorkerVersion = [1, 4, 0] as const

export function workerExcels(version: string | null | undefined) {
  return atLeast(version, pcExcelWorkerVersion)
}

/** The first worker whose person research asks for grandparents, grandchildren and survivor notices; only its answers are cached. */
export const pcResearchPromptVersion = [1, 3, 1] as const

export function workerPromptCurrent(version: string | null | undefined) {
  return atLeast(version, pcResearchPromptVersion)
}

/** Genealogy research jobs waiting on the PC; capped apart from pictures so a big tree never blocks the Image Studio. */
export const PC_GENEALOGY_CAP = 200

/** The bridge state key that pauses genealogy dispatch after a ChatGPT usage limit; its value is the epoch ms it lifts. */
export const GENEALOGY_PAUSE_KEY = 'genealogy-pause'

const tablesReady = new WeakMap<object, Promise<unknown>>()

/** Creates the PC picture tables on first use (migrations 0054 to 0056 and 0063 hold the same schema) and adds columns older tables lack. */
export function ensurePcTables(env: Pick<Env, 'DB'>) {
  const pending = tablesReady.get(env.DB)
  if (pending) return pending
  const created = (async () => {
    await env.DB.batch([
      env.DB.prepare("CREATE TABLE IF NOT EXISTS pc_image_jobs (id TEXT PRIMARY KEY, prompt TEXT NOT NULL, aspect TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'claude', count INTEGER NOT NULL, status TEXT NOT NULL, note TEXT, error TEXT, images TEXT NOT NULL DEFAULT '[]', cost_usd REAL, host TEXT, created_at INTEGER NOT NULL, started_at INTEGER, heartbeat_at INTEGER, finished_at INTEGER, studio TEXT, source_key TEXT, kind TEXT, paint TEXT, research TEXT)"),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS pc_image_jobs_status_idx ON pc_image_jobs (status, created_at)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS pc_bridge_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
    ])
    const { results } = await env.DB.prepare('PRAGMA table_info(pc_image_jobs)').all<{ name: string }>()
    const have = new Set(results.map(column => column.name))
    for (const column of ['studio', 'source_key', 'kind', 'paint', 'research']) if (!have.has(column)) await env.DB.prepare(`ALTER TABLE pc_image_jobs ADD COLUMN ${column} TEXT`).run()
  })().catch(error => { tablesReady.delete(env.DB); throw error })
  tablesReady.set(env.DB, created)
  return created
}

export async function waitingPcJobs(env: Pick<Env, 'DB'>) {
  await ensurePcTables(env)
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE status IN ('queued', 'running') AND IFNULL(kind, '') NOT IN ('genealogy', 'excel')").first<{ n: number }>()
  return row?.n ?? 0
}

export async function waitingGenealogyJobs(env: Pick<Env, 'DB'>) {
  await ensurePcTables(env)
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE status IN ('queued', 'running') AND kind = 'genealogy'").first<{ n: number }>()
  return row?.n ?? 0
}

/** Queues one genealogy research job (search or person) for the PC; the research JSON carries the request, the gen job it resumes and its priority. */
export async function queuePcResearch(env: Pick<Env, 'DB'>, research: { request: unknown; genJobId: string | null; treeId: string | null; priority: 0 | 1; cacheKey: string }) {
  await ensurePcTables(env)
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO pc_image_jobs (id, prompt, aspect, engine, count, status, created_at, kind, research) VALUES (?, 'Genealogy research', '1:1', 'genealogy', 0, 'queued', ?, 'genealogy', ?)")
    .bind(id, Date.now(), JSON.stringify(research)).run()
  return id
}

/** Queues a picture for the owner's PC and returns its id. */
export async function queuePcPicture(env: Env, job: { prompt: string; aspect: PcImageAspect; engine: PcImageEngine; count: number; studio?: PcStudioLink | null; sourceKey?: string | null }) {
  await ensurePcTables(env)
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO pc_image_jobs (id, prompt, aspect, engine, count, status, created_at, studio, source_key) VALUES (?, ?, ?, ?, ?, 'queued', ?, ?, ?)")
    .bind(id, job.prompt, job.aspect, job.engine, job.count, Date.now(), job.studio ? JSON.stringify(job.studio) : null, job.sourceKey ?? null).run()
  return id
}

/** Queues a Short Track paint job: Claude Code on the PC writes the art direction, then ChatGPT paints the vehicle's layout sheet. */
export async function queuePcPaint(env: Env, job: { prompt: string; link: PcPaintLink }) {
  await ensurePcTables(env)
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO pc_image_jobs (id, prompt, aspect, engine, count, status, created_at, kind, paint) VALUES (?, ?, '3:2', 'chatgpt', 1, 'queued', ?, 'paint', ?)")
    .bind(id, job.prompt, Date.now(), JSON.stringify(job.link)).run()
  return id
}

/** Queues an Excel workbench question for the PC: the full prompt (workbook structure only, never cell values) and the answer schema. Deleted once the page reads the answer. */
export async function queuePcExcel(env: Pick<Env, 'DB'>, job: { engine: 'claude' | 'chatgpt'; prompt: string; schema: unknown }) {
  await ensurePcTables(env)
  const id = crypto.randomUUID()
  await env.DB.prepare("INSERT INTO pc_image_jobs (id, prompt, aspect, engine, count, status, created_at, kind, research) VALUES (?, 'Excel workbench', '1:1', ?, 0, 'queued', ?, 'excel', ?)")
    .bind(id, job.engine, Date.now(), JSON.stringify({ prompt: job.prompt, schema: job.schema })).run()
  return id
}
