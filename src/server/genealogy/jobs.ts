import type { Env } from '../env.js'
import { newId } from './store.js'
import { currentYearNow } from '../../lib/genealogy/living.js'

export const JOB_KINDS = ['wikitree-person', 'wikitree-relatives', 'bridge-person', 'locgov-obituary', 'locgov-marriage', 'locgov-mentions', 'web-person', 'extract', 'summarize', 'geocode', 'read-notice'] as const
export type JobKind = (typeof JOB_KINDS)[number]

export const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000, 21_600_000] as const
export const MAX_ATTEMPTS = 5
/** How much of a finished job's outcome is kept for the research log. */
export const OUTCOME_NOTE_MAX = 1_000

/** Every person's own pass, every source at once: WikiTree, the PC bridge (ChatGPT through Codex), the server's web search engines (`web-person`: ChatGPT, Gemini and Brave) and loc.gov newspapers. */
export const DEFAULT_RESEARCH: readonly JobKind[] = ['wikitree-person', 'wikitree-relatives', 'bridge-person', 'web-person', 'locgov-obituary', 'locgov-marriage', 'locgov-mentions']

/** Kinds a pivot may run again when they finished without a match (WikiTree had no profile then, or the PC found no records). */
export const RETRY_ON_PIVOT: readonly JobKind[] = ['wikitree-person', 'wikitree-relatives', 'bridge-person', 'web-person']

/**
 * Puts back the WikiTree and PC research of these people that failed or finished finding nothing (no profile, no
 * records, no relatives, or records that could not be told apart), so a pivot or "Research this person" asks again.
 */
export async function retryUnmatched(env: Db, treeId: string, personIds: readonly string[]) {
  if (!personIds.length) return 0
  const kinds = RETRY_ON_PIVOT.map(() => '?').join(', ')
  const marks = personIds.map(() => '?').join(', ')
  const result = await env.DB.prepare(`UPDATE gen_jobs SET status = 'queued', attempts = 0, next_run_at = 0, last_error = NULL WHERE tree_id = ? AND kind IN (${kinds}) AND person_id IN (${marks})
    AND (status = 'failed' OR (status = 'done' AND (last_error LIKE 'no %' OR last_error LIKE '%no records%' OR last_error LIKE '0 relatives checked%' OR last_error LIKE 'records found could not be told apart%')))`)
    .bind(treeId, ...RETRY_ON_PIVOT, ...personIds).run()
  return result.meta.changes
}

type Db = Pick<Env, 'DB'>

/** Wait before the next try after `attempts` failures: 30 s, 2 min, 10 min, 1 h, 6 h. */
export function backoffAfter(attempts: number) {
  return BACKOFF_MS[Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1]
}

/** Whether a person may be researched: anyone still in the tree, living or deceased. */
export async function researchable(env: Db, personId: string, _currentYear = currentYearNow()) {
  const row = await env.DB.prepare('SELECT id FROM gen_persons WHERE id = ?').bind(personId).first<{ id: string }>()
  return !!row
}

/**
 * Queues research jobs for a person, living or deceased. Kinds already queued or running for the person are not
 * duplicated.
 */
export async function enqueueResearch(env: Db, treeId: string, personId: string, kinds: readonly JobKind[] = DEFAULT_RESEARCH, now = Date.now(), currentYear = currentYearNow()) {
  if (!(await researchable(env, personId, currentYear))) return 0
  const { results } = await env.DB.prepare('SELECT kind FROM gen_jobs WHERE person_id = ? AND status IN (\'queued\', \'running\', \'waiting\', \'done\')').bind(personId).all<{ kind: string }>()
  const existing = new Set(results.map(row => row.kind))
  const fresh = kinds.filter(kind => !existing.has(kind))
  if (!fresh.length) return 0
  await env.DB.batch(fresh.map(kind => env.DB.prepare('INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES (?, ?, ?, ?, \'queued\', 0, ?, NULL)').bind(newId('job'), treeId, personId, kind, now)))
  return fresh.length
}

/**
 * Queues a read of each notice-type record behind a person's evidence (obituaries, funeral-home notices, grave memorials,
 * newspaper articles) that has not been read for them yet. A failed read may be queued again.
 */
export async function queueNoticeReads(env: Db, treeId: string, personId: string, now = Date.now()) {
  const { results } = await env.DB.prepare(`SELECT DISTINCT r.id FROM gen_evidence e JOIN gen_records r ON r.id = e.source_id WHERE e.subject_id = ? AND r.source_type IN ('obituary', 'funeral-home', 'newspaper', 'grave-memorial') LIMIT 6`).bind(personId).all<{ id: string }>()
  let queued = 0
  for (const row of results) {
    const kind = `read-notice:${row.id}`
    const existing = await env.DB.prepare("SELECT id FROM gen_jobs WHERE person_id = ? AND kind = ? AND status <> 'failed'").bind(personId, kind).first<{ id: string }>()
    if (existing) continue
    await env.DB.prepare("INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES (?, ?, ?, ?, 'queued', 0, ?, NULL)").bind(newId('job'), treeId, personId, kind, now).run()
    queued++
  }
  return queued
}

/** Queues a follow-up job (extract, summarize, geocode) again even when an earlier one of the same kind finished. */
export async function enqueueFollowUp(env: Db, treeId: string, personId: string, kind: JobKind, payloadKey: string | null = null, now = Date.now(), currentYear = currentYearNow()) {
  if (!(await researchable(env, personId, currentYear))) return false
  const label = payloadKey ? `${kind}:${payloadKey}` : kind
  const existing = await env.DB.prepare('SELECT id FROM gen_jobs WHERE person_id = ? AND kind = ? AND status IN (\'queued\', \'running\', \'waiting\')').bind(personId, label).first<{ id: string }>()
  if (existing) return false
  await env.DB.prepare('INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES (?, ?, ?, ?, \'queued\', 0, ?, NULL)').bind(newId('job'), treeId, personId, label, now).run()
  return true
}

export type ResearchLogEntry = { kind: string; status: string; attempts: number; note: string | null }

const LOG_ORDER = "CASE status WHEN 'running' THEN 0 WHEN 'waiting' THEN 1 WHEN 'queued' THEN 2 WHEN 'failed' THEN 3 ELSE 4 END"
const OWN_ERRORS = /^(web search unavailable|model unavailable|the PC answer could not be saved|PC research (did not finish|timed out); server sources used)$/

const reason = (error: string | null) => error && OWN_ERRORS.test(error) ? `: ${error}` : ''

/**
 * One person's research jobs for the drawer: what ran and what each found. Notes are the job's own outcome; a
 * failure shows only the site's own plain reasons (`OWN_ERRORS`), never a raw error.
 */
export async function researchLog(env: Db, treeId: string, personId: string): Promise<ResearchLogEntry[]> {
  const { results } = await env.DB.prepare(`SELECT kind, status, attempts, last_error FROM gen_jobs WHERE tree_id = ? AND person_id = ? ORDER BY ${LOG_ORDER}, next_run_at DESC LIMIT 60`)
    .bind(treeId, personId).all<{ kind: string; status: string; attempts: number; last_error: string | null }>()
  return results.map(row => {
    const note = row.status === 'done' ? row.last_error
      : row.status === 'waiting' ? (row.last_error?.startsWith('pc:') ? 'waiting for the PC to answer' : row.last_error)
        : row.status === 'failed' ? `failed after ${row.attempts} ${row.attempts === 1 ? 'try' : 'tries'}${reason(row.last_error)}`
          : row.attempts ? `retrying (try ${row.attempts + 1})${reason(row.last_error)}` : null
    return { kind: row.kind.split(':')[0], status: row.status, attempts: row.attempts, note }
  })
}
