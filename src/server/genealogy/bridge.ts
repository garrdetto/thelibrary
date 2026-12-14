import type { Env } from '../env.js'
import { parseStored } from '../http.js'
import { ensurePcTables, GENEALOGY_PAUSE_KEY, PC_GENEALOGY_CAP, queuePcResearch, waitingGenealogyJobs, workerResearches } from '../pc-jobs.js'
import { pcHostOnlineWindowMs, type PcHostReport } from '../../lib/pc-images.js'
import { sanitizeResearch, type BridgeRequest, type SanitizedResearch } from '../../lib/genealogy/bridge-schema.js'
import { redactContact } from '../../lib/genealogy/redact.js'
import { currentYearNow } from '../../lib/genealogy/living.js'
import type { BridgeStatus } from '../../lib/genealogy/types.js'
import { sha256 } from './sources/http.js'

type Db = Pick<Env, 'DB'>
type DbKv = Pick<Env, 'DB' | 'FILES'>

export const BRIDGE_HOURLY_KEY = 'genealogy.bridgeHourly'
export const DEFAULT_BRIDGE_HOURLY = 30
export const BRIDGE_CACHE_TTL_SECONDS = 30 * 24 * 3600
/** How long a person's job waits for its PC research before the server sources take over. */
export const BRIDGE_WAIT_MS = 6 * 3_600_000
/** How long a person's job waits before asking again while the PC is offline, paused or over its hourly budget. */
export const PC_RETRY_MS = 30 * 60_000
/** The worker stops a research run after this long. */
export const BRIDGE_RUN_TIMEOUT_MS = 15 * 60_000
/** At most this many PC research runs per person (a changed record can ask again, up to the limit). */
export const MAX_PERSON_RUNS = 3
export const USAGE_PAUSE_MIN_MS = 60_000
export const USAGE_PAUSE_MAX_MS = 24 * 3_600_000

/** What a genealogy PC job keeps in `pc_image_jobs.research`: the request, the gen job it resumes, and once done the sanitized result. */
export type ResearchMeta = { request: BridgeRequest; genJobId: string | null; treeId: string | null; priority: 0 | 1; cacheKey: string; result?: SanitizedResearch; finishedAt?: number }

export const readMeta = (value: string | null | undefined) => parseStored<ResearchMeta | null>(value ?? null, null)

/** The KV key of a cached research result: the request without its tree, person and priority, so a repeated question is free. */
/** Bumped whenever the research prompts change, so answers to an older prompt are not served from the cache. */
export const RESEARCH_PROMPT_VERSION = 2

export async function bridgeCacheKey(request: BridgeRequest, prefix = 'genealogy/bridge') {
  const { mode, identity, knownRelatives, knownSources } = request
  return `${prefix}/${await sha256(JSON.stringify({ prompt: RESEARCH_PROMPT_VERSION, mode, identity, knownRelatives, knownSources }))}`
}

async function settingsTable(env: Db) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS library_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)').run()
}

/** The hourly PC research budget from `library_settings` (`genealogy.bridgeHourly`, default 30, 0 turns the bridge off). */
export async function bridgeHourly(env: Db) {
  await settingsTable(env)
  const row = await env.DB.prepare('SELECT value FROM library_settings WHERE key = ?').bind(BRIDGE_HOURLY_KEY).first<{ value: string }>()
  const value = Number.parseInt(row?.value ?? '', 10)
  return Number.isFinite(value) ? Math.min(Math.max(value, 0), 500) : DEFAULT_BRIDGE_HOURLY
}

async function usedThisHour(env: Db, now: number) {
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE kind = 'genealogy' AND created_at > ?").bind(now - 3_600_000).first<{ n: number }>()
  return Number(row?.n ?? 0)
}

export async function pausedUntil(env: Db, now: number) {
  const row = await env.DB.prepare('SELECT value FROM pc_bridge_state WHERE key = ?').bind(GENEALOGY_PAUSE_KEY).first<{ value: string }>()
  const until = Number(row?.value ?? 0)
  return until > now ? until : null
}

/** The PC bridge as the tree header shows it: online within 45 s, able to research (worker 1.3.0 with the genealogy engine), paused, and its queue. */
export async function bridgeStatus(env: Db, now = Date.now()): Promise<BridgeStatus> {
  await ensurePcTables(env)
  const [host, paused, counts] = await Promise.all([
    env.DB.prepare("SELECT value, updated_at FROM pc_bridge_state WHERE key = 'host'").first<{ value: string; updated_at: number }>(),
    pausedUntil(env, now),
    env.DB.prepare("SELECT status, COUNT(*) AS n FROM pc_image_jobs WHERE kind = 'genealogy' AND status IN ('queued', 'running') GROUP BY status").all<{ status: string; n: number }>(),
  ])
  const report = parseStored<PcHostReport | null>(host?.value ?? null, null)
  const online = Boolean(host && now - host.updated_at < pcHostOnlineWindowMs)
  const count = (status: string) => Number(counts.results.find(row => row.status === status)?.n ?? 0)
  return {
    online, checkedInAt: host?.updated_at ?? null, version: report?.version ?? null,
    researches: Boolean(report && report.engines.includes('genealogy') && workerResearches(report.version)),
    pausedUntil: paused, queued: count('queued'), running: count('running'),
  }
}

export const bridgeUsable = (status: BridgeStatus, now: number) => status.online && status.researches && !(status.pausedUntil && status.pausedUntil > now)

/** A cached result: only ever written sanitized by writeCache, so it is read back as it is (shape checked). */
export async function readCache(env: DbKv, key: string) {
  const stored = await env.FILES.getWithMetadata<unknown>(key, 'arrayBuffer')
  if (!stored.value) return null
  const research = parseStored<SanitizedResearch | null>(new TextDecoder().decode(stored.value), null)
  return research && (research.mode === 'person' || research.mode === 'search') && Array.isArray(research.relatives) && Array.isArray(research.candidates) && Array.isArray(research.conflicts) ? research : null
}

export async function writeCache(env: DbKv, key: string, research: SanitizedResearch) {
  await env.FILES.put(key, new TextEncoder().encode(JSON.stringify(research)), { expirationTtl: BRIDGE_CACHE_TTL_SECONDS })
}

export type BridgeOutcome =
  | { kind: 'cached'; research: SanitizedResearch }
  | { kind: 'queued'; pcJobId: string }
  | { kind: 'unavailable'; reason: 'offline' | 'paused' | 'budget' | 'cap'; retryAt: number }

/**
 * Asks the PC for research. A cached answer (30 days, sanitized) is returned at once. A person's research is only
 * queued while the PC can take it; a search form is queued even while the PC is offline, so it runs when the PC is back.
 * The hourly budget and the 200-job cap apply to both.
 */
export async function requestBridge(env: DbKv, input: { request: BridgeRequest; genJobId: string | null; now?: number; currentYear?: number; queueWhenOffline?: boolean }): Promise<BridgeOutcome> {
  const now = input.now ?? Date.now()
  const cacheKey = await bridgeCacheKey(input.request)
  const cached = await readCache(env, cacheKey)
  if (cached) return { kind: 'cached', research: cached }
  const status = await bridgeStatus(env, now)
  if (!input.queueWhenOffline) {
    if (!status.online || !status.researches) return { kind: 'unavailable', reason: 'offline', retryAt: now + PC_RETRY_MS }
    if (status.pausedUntil) return { kind: 'unavailable', reason: 'paused', retryAt: Math.max(status.pausedUntil, now + 60_000) }
  }
  if (await usedThisHour(env, now) >= await bridgeHourly(env)) return { kind: 'unavailable', reason: 'budget', retryAt: now + PC_RETRY_MS }
  if (await waitingGenealogyJobs(env) >= PC_GENEALOGY_CAP) return { kind: 'unavailable', reason: 'cap', retryAt: now + PC_RETRY_MS }
  const pcJobId = await queuePcResearch(env, { request: input.request, genJobId: input.genJobId, treeId: input.request.treeId, priority: input.request.priority === 1 ? 1 : 0, cacheKey })
  return { kind: 'queued', pcJobId }
}

export type ResearchResultInput = { status: 'done' | 'failed'; error: string | null; research?: unknown; usageLimit?: { retryAfterMs: number } }

/**
 * Takes a genealogy result from the PC. A usage limit pauses genealogy dispatch until it lifts and puts the job back in
 * the queue without counting an attempt. Anything else is checked against the contract and sanitized; a malformed or
 * oversized result fails the job and nothing from it is kept. The sanitized result alone is cached, and only when it
 * came from a worker running the current prompt (`cache`).
 */
export async function acceptResearch(env: DbKv, row: { id: string; research: string | null }, result: ResearchResultInput, now = Date.now(), currentYear = currentYearNow(), cache = true) {
  if (result.usageLimit) {
    const wait = Math.min(Math.max(result.usageLimit.retryAfterMs, USAGE_PAUSE_MIN_MS), USAGE_PAUSE_MAX_MS)
    await env.DB.batch([
      env.DB.prepare('INSERT INTO pc_bridge_state (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(GENEALOGY_PAUSE_KEY, String(now + wait), now),
      env.DB.prepare("UPDATE pc_image_jobs SET status = 'queued', host = NULL, started_at = NULL, heartbeat_at = NULL WHERE id = ? AND status = 'running'").bind(row.id),
    ])
    return 'paused'
  }
  const meta = readMeta(row.research)
  const fail = (error: string) => env.DB.prepare("UPDATE pc_image_jobs SET status = 'failed', error = ?, finished_at = ? WHERE id = ? AND status = 'running'").bind(error, now, row.id).run()
  if (!meta) { await fail('This research job lost its request.'); return 'failed' }
  if (result.status !== 'done' || result.research === undefined) {
    await fail(redactContact((result.error ?? '').slice(0, 300)) || 'The PC finished without research.')
    return 'failed'
  }
  const checked = sanitizeResearch(result.research, currentYear)
  if (!checked.ok || checked.research.mode !== meta.request.mode) {
    await fail('The research result did not match the contract, so none of it was kept.')
    return 'failed'
  }
  const kept: ResearchMeta = { ...meta, result: checked.research, finishedAt: now }
  const saved = await env.DB.prepare("UPDATE pc_image_jobs SET status = 'done', research = ?, note = ?, error = NULL, finished_at = ? WHERE id = ? AND status = 'running'")
    .bind(JSON.stringify(kept), `${checked.research.relatives.length + checked.research.candidates.length} people, ${checked.report.droppedEvidence} sources dropped`, now, row.id).run()
  if (saved.meta.changes && cache) await writeCache(env, meta.cacheKey, checked.research)
  return 'done'
}

export type PcResearchRow = { id: string; status: string; research: string | null; error: string | null; created_at: number }

export async function pcResearchJob(env: Db, pcJobId: string) {
  await ensurePcTables(env)
  return env.DB.prepare("SELECT id, status, research, error, created_at FROM pc_image_jobs WHERE id = ? AND kind = 'genealogy'").bind(pcJobId).first<PcResearchRow>()
}

export async function pcJobForGenJob(env: Db, genJobId: string) {
  await ensurePcTables(env)
  return env.DB.prepare("SELECT id, status, research, error, created_at FROM pc_image_jobs WHERE kind = 'genealogy' AND json_extract(research, '$.genJobId') = ? ORDER BY created_at DESC LIMIT 1").bind(genJobId).first<PcResearchRow>()
}

export async function personRuns(env: Db, personId: string) {
  await ensurePcTables(env)
  const row = await env.DB.prepare("SELECT COUNT(*) AS n FROM pc_image_jobs WHERE kind = 'genealogy' AND json_extract(research, '$.request.personId') = ?").bind(personId).first<{ n: number }>()
  return Number(row?.n ?? 0)
}

export async function cancelPcResearch(env: Db, pcJobId: string, now = Date.now()) {
  await env.DB.prepare("UPDATE pc_image_jobs SET status = 'cancelled', finished_at = ? WHERE id = ? AND kind = 'genealogy' AND status IN ('queued', 'running')").bind(now, pcJobId).run()
}

/** Cancels every queued or running PC research job for a tree (the tree was deleted). */
export async function cancelTreeResearch(env: Db, treeId: string, now = Date.now()) {
  await ensurePcTables(env)
  await env.DB.prepare("UPDATE pc_image_jobs SET status = 'cancelled', finished_at = ? WHERE kind = 'genealogy' AND status IN ('queued', 'running') AND json_extract(research, '$.treeId') = ?").bind(now, treeId).run()
}

/** Moves a person's queued PC research to the front (the tree was pivoted to them or their close kin). */
export async function prioritizePcResearch(env: Db, personIds: readonly string[]) {
  if (!personIds.length) return
  await ensurePcTables(env)
  await env.DB.prepare(`UPDATE pc_image_jobs SET research = json_set(research, '$.priority', 1) WHERE kind = 'genealogy' AND status = 'queued' AND json_extract(research, '$.request.personId') IN (${personIds.map(() => '?').join(', ')})`).bind(...personIds).run()
}
