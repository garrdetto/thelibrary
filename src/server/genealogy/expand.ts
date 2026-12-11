import type { Env } from '../env.js'
import { requirePerson, treeEdges } from './store.js'
import { enqueueResearch } from './jobs.js'

/**
 * Queues research for a person the tree was pivoted to and their parents, spouses, children and siblings, and moves
 * their queued research to the front so that branch fills in first. Living people are skipped by enqueueResearch itself.
 * Kinds already researched are not queued again, except that a pivoted person with no linked WikiTree profile yet has
 * their WikiTree lookup tried again (the search may have improved, or a relative's profile may now point at them).
 */
export async function expandAround(env: Pick<Env, 'DB'>, treeId: string, personId: string) {
  await requirePerson(env, treeId, personId)
  const edges = await treeEdges(env, treeId)
  const live = edges.filter(edge => edge.status !== 'rejected')
  const parents = live.filter(edge => edge.kind === 'parent_of' && edge.toId === personId).map(edge => edge.fromId)
  const children = live.filter(edge => edge.kind === 'parent_of' && edge.fromId === personId).map(edge => edge.toId)
  const spouses = live.filter(edge => edge.kind === 'spouse_of' && (edge.fromId === personId || edge.toId === personId)).map(edge => edge.fromId === personId ? edge.toId : edge.fromId)
  const siblings = live.filter(edge => edge.kind === 'parent_of' && parents.includes(edge.fromId) && edge.toId !== personId).map(edge => edge.toId)
  const linked = await env.DB.prepare('SELECT id FROM gen_evidence WHERE subject_id = ? AND field = \'profile\' LIMIT 1').bind(personId).first()
  if (!linked) await env.DB.prepare('DELETE FROM gen_jobs WHERE tree_id = ? AND person_id = ? AND status = \'done\' AND kind IN (\'wikitree-person\', \'wikitree-relatives\')').bind(treeId, personId).run()
  const ids = [...new Set([personId, ...parents, ...spouses, ...children, ...siblings])]
  let queued = 0
  for (const id of ids) queued += await enqueueResearch(env, treeId, id)
  const front = ids.slice(0, 90)
  await env.DB.prepare(`UPDATE gen_jobs SET next_run_at = 0 WHERE tree_id = ? AND status = 'queued' AND attempts = 0 AND person_id IN (${front.map(() => '?').join(', ')})`).bind(treeId, ...front).run()
  return queued
}
