import type { Env } from '../env.js'
import { newId } from './store.js'
import { currentYearNow, isLiving } from '../../lib/genealogy/living.js'

export const JOB_KINDS = ['wikitree-person', 'wikitree-relatives', 'locgov-obituary', 'locgov-marriage', 'locgov-mentions', 'extract', 'summarize', 'geocode'] as const
export type JobKind = (typeof JOB_KINDS)[number]

export const BACKOFF_MS = [30_000, 120_000, 600_000, 3_600_000, 21_600_000] as const
export const MAX_ATTEMPTS = 5

export const DEFAULT_RESEARCH: readonly JobKind[] = ['wikitree-person', 'wikitree-relatives', 'locgov-obituary', 'locgov-marriage', 'locgov-mentions']

type Db = Pick<Env, 'DB'>

/** Wait before the next try after `attempts` failures: 30 s, 2 min, 10 min, 1 h, 6 h. */
export function backoffAfter(attempts: number) {
  return BACKOFF_MS[Math.min(Math.max(attempts, 1), BACKOFF_MS.length) - 1]
}

/** Whether a person may be researched: decided by isLiving from their stored years and events, never by the caller. */
export async function researchable(env: Db, personId: string, currentYear = currentYearNow()) {
  const row = await env.DB.prepare('SELECT birth_year, death_year FROM gen_persons WHERE id = ?').bind(personId).first<{ birth_year: number | null; death_year: number | null }>()
  if (!row) return false
  const { results } = await env.DB.prepare('SELECT kind, year FROM gen_events WHERE person_id = ?').bind(personId).all<{ kind: string; year: number | null }>()
  return !isLiving({ birthYear: row.birth_year, deathYear: row.death_year }, results, currentYear)
}

/**
 * Queues research jobs for a person. Refuses (returns 0) for anyone isLiving classifies as living, so no job is ever
 * created for a living person. Kinds already queued or running for the person are not duplicated.
 */
export async function enqueueResearch(env: Db, treeId: string, personId: string, kinds: readonly JobKind[] = DEFAULT_RESEARCH, now = Date.now(), currentYear = currentYearNow()) {
  if (!(await researchable(env, personId, currentYear))) return 0
  const { results } = await env.DB.prepare('SELECT kind FROM gen_jobs WHERE person_id = ? AND status IN (\'queued\', \'running\', \'done\')').bind(personId).all<{ kind: string }>()
  const existing = new Set(results.map(row => row.kind))
  const fresh = kinds.filter(kind => !existing.has(kind))
  if (!fresh.length) return 0
  await env.DB.batch(fresh.map(kind => env.DB.prepare('INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES (?, ?, ?, ?, \'queued\', 0, ?, NULL)').bind(newId('job'), treeId, personId, kind, now)))
  return fresh.length
}

/** Queues a follow-up job (extract, summarize, geocode) again even when an earlier one of the same kind finished. */
export async function enqueueFollowUp(env: Db, treeId: string, personId: string, kind: JobKind, payloadKey: string | null = null, now = Date.now(), currentYear = currentYearNow()) {
  if (!(await researchable(env, personId, currentYear))) return false
  const label = payloadKey ? `${kind}:${payloadKey}` : kind
  const existing = await env.DB.prepare('SELECT id FROM gen_jobs WHERE person_id = ? AND kind = ? AND status IN (\'queued\', \'running\')').bind(personId, label).first<{ id: string }>()
  if (existing) return false
  await env.DB.prepare('INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES (?, ?, ?, ?, \'queued\', 0, ?, NULL)').bind(newId('job'), treeId, personId, label, now).run()
  return true
}
