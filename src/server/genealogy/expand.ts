import type { Env } from '../env.js'
import { requirePerson, treeEdges } from './store.js'
import { enqueueResearch, RETRY_ON_PIVOT } from './jobs.js'
import { prioritizePcResearch } from './bridge.js'

/**
 * Queues research for a person the tree was pivoted to and their parents, spouses, children and siblings, living or
 * deceased, and moves their queued research (here and on the PC) to the front so that branch fills in first. Kinds
 * already researched are not queued again, except WikiTree and PC research that finished without a match or failed:
 * a pivot asks those again.
 */
export async function expandAround(env: Pick<Env, 'DB'>, treeId: string, personId: string) {
  await requirePerson(env, treeId, personId)
  const edges = await treeEdges(env, treeId)
  const live = edges.filter(edge => edge.status !== 'rejected')
  const parents = live.filter(edge => edge.kind === 'parent_of' && edge.toId === personId).map(edge => edge.fromId)
  const children = live.filter(edge => edge.kind === 'parent_of' && edge.fromId === personId).map(edge => edge.toId)
  const spouses = live.filter(edge => edge.kind === 'spouse_of' && (edge.fromId === personId || edge.toId === personId)).map(edge => edge.fromId === personId ? edge.toId : edge.fromId)
  const siblings = live.filter(edge => edge.kind === 'parent_of' && parents.includes(edge.fromId) && edge.toId !== personId).map(edge => edge.toId)
  const ids = [...new Set([personId, ...parents, ...spouses, ...children, ...siblings])]
  const front = ids.slice(0, 90)
  const marks = front.map(() => '?').join(', ')
  const kinds = RETRY_ON_PIVOT.map(() => '?').join(', ')
  const retried = await env.DB.prepare(`UPDATE gen_jobs SET status = 'queued', attempts = 0, next_run_at = 0, last_error = NULL WHERE tree_id = ? AND kind IN (${kinds}) AND person_id IN (${marks}) AND (status = 'failed' OR (status = 'done' AND (last_error LIKE 'no %' OR last_error LIKE '%no records%')))`).bind(treeId, ...RETRY_ON_PIVOT, ...front).run()
  let queued = retried.meta.changes
  for (const id of ids) queued += await enqueueResearch(env, treeId, id)
  await env.DB.prepare(`UPDATE gen_jobs SET next_run_at = 0 WHERE tree_id = ? AND status = 'queued' AND attempts = 0 AND person_id IN (${marks})`).bind(treeId, ...front).run()
  await prioritizePcResearch(env, front)
  return queued
}
