import type { Env } from './env.js'
import type { PcImageAspect, PcImageEngine } from '../lib/pc-images.js'
import type { SkinLayoutId } from '../../modules-src/shorttrack/shared/SkinLayout'

/** What a picture asked for in the Image Studio needs to become a studio creation once the PC sends it back. */
export type PcStudioLink = { userId: string; creationId: string; title: string; prompt: string; content: string; parentId: string | null }

/** What a Short Track paint job (kind `paint`) needs to become a driver's paint sheet: who asked and for which paint layout. */
export type PcPaintLink = { userId: string; layout: SkinLayoutId }

/** The PC worker version that knows paint jobs; older workers are only handed pictures. */
export const pcPaintWorkerVersion = [1, 2, 0] as const

export function workerPaints(version: string | null | undefined) {
  const parts = String(version ?? '').split('.').map(part => Number.parseInt(part, 10))
  for (let index = 0; index < 3; index++) {
    const have = Number.isFinite(parts[index]) ? parts[index] : 0
    if (have !== pcPaintWorkerVersion[index]) return have > pcPaintWorkerVersion[index]
  }
  return true
}

let tablesReady: Promise<unknown> | null = null

/** Creates the PC picture tables on first use (migrations 0054 to 0056 hold the same schema) and adds columns older tables lack. */
export function ensurePcTables(env: Env) {
  tablesReady ??= (async () => {
    await env.DB.batch([
      env.DB.prepare("CREATE TABLE IF NOT EXISTS pc_image_jobs (id TEXT PRIMARY KEY, prompt TEXT NOT NULL, aspect TEXT NOT NULL, engine TEXT NOT NULL DEFAULT 'claude', count INTEGER NOT NULL, status TEXT NOT NULL, note TEXT, error TEXT, images TEXT NOT NULL DEFAULT '[]', cost_usd REAL, host TEXT, created_at INTEGER NOT NULL, started_at INTEGER, heartbeat_at INTEGER, finished_at INTEGER, studio TEXT, source_key TEXT, kind TEXT, paint TEXT)"),
      env.DB.prepare('CREATE INDEX IF NOT EXISTS pc_image_jobs_status_idx ON pc_image_jobs (status, created_at)'),
      env.DB.prepare('CREATE TABLE IF NOT EXISTS pc_bridge_state (key TEXT PRIMARY KEY, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'),
    ])
    const { results } = await env.DB.prepare('PRAGMA table_info(pc_image_jobs)').all<{ name: string }>()
    const have = new Set(results.map(column => column.name))
    for (const column of ['studio', 'source_key', 'kind', 'paint']) if (!have.has(column)) await env.DB.prepare(`ALTER TABLE pc_image_jobs ADD COLUMN ${column} TEXT`).run()
  })().catch(error => { tablesReady = null; throw error })
  return tablesReady
}

export async function waitingPcJobs(env: Env) {
  await ensurePcTables(env)
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE status IN ('queued', 'running')").first<{ n: number }>()
  return row?.n ?? 0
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
