import type { Env } from '../env.js'
import { requirePerson, treeEdges } from './store.js'
import { enqueueResearch } from './jobs.js'

/**
 * Queues research for a person the tree was pivoted to and their parents, spouses, children and siblings. Living
 * people are skipped by enqueueResearch itself. Kinds already researched are not queued again.
 */
export async function expandAround(env: Pick<Env, 'DB'>, treeId: string, personId: string) {
  await requirePerson(env, treeId, personId)
  const edges = await treeEdges(env, treeId)
  const live = edges.filter(edge => edge.status !== 'rejected')
  const parents = live.filter(edge => edge.kind === 'parent_of' && edge.toId === personId).map(edge => edge.fromId)
  const children = live.filter(edge => edge.kind === 'parent_of' && edge.fromId === personId).map(edge => edge.toId)
  const spouses = live.filter(edge => edge.kind === 'spouse_of' && (edge.fromId === personId || edge.toId === personId)).map(edge => edge.fromId === personId ? edge.toId : edge.fromId)
  const siblings = live.filter(edge => edge.kind === 'parent_of' && parents.includes(edge.fromId) && edge.toId !== personId).map(edge => edge.toId)
  let queued = 0
  for (const id of new Set([personId, ...parents, ...spouses, ...children, ...siblings])) queued += await enqueueResearch(env, treeId, id)
  return queued
}
