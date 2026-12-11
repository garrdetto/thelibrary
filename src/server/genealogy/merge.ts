import type { Env } from '../env.js'
import { HttpError } from '../http.js'
import { newId, refreshLiving, requirePerson, treeEdges, treePersons } from './store.js'
import { checkParentLink, checkSpouseLink, createsCycle, matchAction, samePersonScore, type LinkCheck, type PersonRecord } from '../../lib/genealogy/score.js'
import { displayName, type Edge, type LifeEvent, type Person, type Place, type TreeSnapshot } from '../../lib/genealogy/types.js'
import { foldName } from '../../lib/genealogy/phonetics.js'
import { generationCheck } from '../../lib/genealogy/verify.js'

type Db = Pick<Env, 'DB'>

function placeOf(events: LifeEvent[], places: Map<string, Place>) {
  const event = events.find(item => item.kind === 'birth' && item.placeId) ?? events.find(item => item.placeId)
  return event?.placeId ? places.get(event.placeId) ?? null : null
}

/** The same-person view of a tree member: names, years, birth place, parents' and spouses' names and their sources. */
export function recordOf(snapshot: Pick<TreeSnapshot, 'persons' | 'edges' | 'events' | 'places' | 'evidence'>, person: Person): PersonRecord {
  const byId = new Map(snapshot.persons.map(item => [item.id, item]))
  const places = new Map(snapshot.places.map(item => [item.id, item]))
  const events = snapshot.events.filter(item => item.personId === person.id)
  const birth = person.names.find(name => name.kind === 'birth') ?? person.names[0]
  const parents = snapshot.edges.filter(edge => edge.kind === 'parent_of' && edge.toId === person.id).map(edge => byId.get(edge.fromId)).filter((item): item is Person => !!item)
  const spouses = snapshot.edges.filter(edge => edge.kind === 'spouse_of' && (edge.fromId === person.id || edge.toId === person.id)).map(edge => byId.get(edge.fromId === person.id ? edge.toId : edge.fromId)).filter((item): item is Person => !!item)
  const sourceIds = [...new Set([...events.map(item => item.sourceId), ...snapshot.evidence.filter(item => item.subjectId === person.id).map(item => item.sourceId)].filter((id): id is string => !!id))]
  return {
    given: birth?.given ?? null, middle: birth?.middle ?? null, surnames: person.names.map(name => name.surname), sex: person.sex,
    birthYear: person.birthYear, deathYear: person.deathYear, place: placeOf(events, places),
    parentNames: parents.map(item => displayName(item)), spouseNames: spouses.map(item => displayName(item)), sourceIds,
  }
}

const bucketKeys = (person: Person) => [...new Set(person.names.flatMap(name => name.dmCodes.split(' ').filter(Boolean)))]

export type DuplicateCandidate = { a: string; b: string; score: number; reasons: string[]; action: 'merge' | 'review' }

/** Pairs in a tree that may be the same person: people sharing a surname code, scored, dropped below 4. */
export function findDuplicates(snapshot: TreeSnapshot, bucketLimit = 200): DuplicateCandidate[] {
  const buckets = new Map<string, Person[]>()
  for (const person of snapshot.persons) for (const key of bucketKeys(person)) {
    const list = buckets.get(key) ?? []
    if (list.length < bucketLimit) list.push(person)
    buckets.set(key, list)
  }
  const linked = new Set(snapshot.edges.map(edge => `${edge.fromId}|${edge.toId}`))
  const seen = new Set<string>()
  const out: DuplicateCandidate[] = []
  const records = new Map<string, PersonRecord>()
  const record = (person: Person) => { let value = records.get(person.id); if (!value) { value = recordOf(snapshot, person); records.set(person.id, value) } return value }
  for (const list of buckets.values()) {
    for (let i = 0; i < list.length; i++) for (let j = i + 1; j < list.length; j++) {
      const [a, b] = [list[i], list[j]].sort((x, y) => x.id.localeCompare(y.id))
      const key = `${a.id}|${b.id}`
      if (seen.has(key) || linked.has(key) || linked.has(`${b.id}|${a.id}`)) continue
      seen.add(key)
      const result = samePersonScore(record(a), record(b))
      const action = matchAction(result)
      if (action === 'drop') continue
      out.push({ a: a.id, b: b.id, score: result.score, reasons: result.reasons, action })
    }
  }
  return out.sort((x, y) => y.score - x.score)
}

export async function queueMatch(env: Db, treeId: string, candidate: DuplicateCandidate) {
  const existing = await env.DB.prepare('SELECT id FROM gen_match_queue WHERE tree_id = ? AND ((person_a = ? AND person_b = ?) OR (person_a = ? AND person_b = ?))')
    .bind(treeId, candidate.a, candidate.b, candidate.b, candidate.a).first<{ id: string }>()
  if (existing) return existing.id
  const id = newId('mq')
  await env.DB.prepare('INSERT INTO gen_match_queue (id, tree_id, person_a, person_b, score, reasons, status) VALUES (?, ?, ?, ?, ?, ?, \'open\')')
    .bind(id, treeId, candidate.a, candidate.b, candidate.score, JSON.stringify(candidate.reasons)).run()
  return id
}

/**
 * Folds `dropId` into `keepId`: names the keeper lacks become aliases, events, evidence and links move across
 * (duplicates and self-links removed), queued research for the dropped person is cancelled, and it is deleted.
 */
export async function mergePersons(env: Db, treeId: string, keepId: string, dropId: string) {
  if (keepId === dropId) throw new HttpError(400, 'Choose two different people.')
  const keep = await requirePerson(env, treeId, keepId)
  const drop = await requirePerson(env, treeId, dropId)
  const { results: names } = await env.DB.prepare('SELECT id, person_id, folded FROM gen_names WHERE person_id IN (?, ?)').bind(keepId, dropId).all<{ id: string; person_id: string; folded: string }>()
  const keptNames = new Set(names.filter(name => name.person_id === keepId).map(name => foldName(name.folded)))
  const statements = []
  for (const name of names.filter(item => item.person_id === dropId)) {
    if (keptNames.has(foldName(name.folded))) statements.push(env.DB.prepare('DELETE FROM gen_names WHERE id = ?').bind(name.id))
    else statements.push(env.DB.prepare('UPDATE gen_names SET person_id = ?, kind = CASE WHEN kind = \'birth\' THEN \'alias\' ELSE kind END WHERE id = ?').bind(keepId, name.id))
  }
  statements.push(
    env.DB.prepare('UPDATE gen_events SET person_id = ? WHERE person_id = ?').bind(keepId, dropId),
    env.DB.prepare('UPDATE gen_evidence SET subject_id = ? WHERE subject_id = ?').bind(keepId, dropId),
    env.DB.prepare('UPDATE gen_edges SET from_id = ? WHERE tree_id = ? AND from_id = ?').bind(keepId, treeId, dropId),
    env.DB.prepare('UPDATE gen_edges SET to_id = ? WHERE tree_id = ? AND to_id = ?').bind(keepId, treeId, dropId),
    env.DB.prepare('DELETE FROM gen_edges WHERE tree_id = ? AND from_id = to_id').bind(treeId),
    env.DB.prepare('DELETE FROM gen_edges WHERE tree_id = ? AND id NOT IN (SELECT MIN(id) FROM gen_edges WHERE tree_id = ? GROUP BY kind, CASE WHEN kind = \'spouse_of\' AND from_id > to_id THEN to_id ELSE from_id END, CASE WHEN kind = \'spouse_of\' AND from_id > to_id THEN from_id ELSE to_id END)').bind(treeId, treeId),
    env.DB.prepare('DELETE FROM gen_jobs WHERE person_id = ? AND status IN (\'queued\', \'failed\')').bind(dropId),
    env.DB.prepare('UPDATE gen_jobs SET person_id = ? WHERE person_id = ?').bind(keepId, dropId),
    env.DB.prepare('UPDATE gen_match_queue SET status = \'merged\' WHERE tree_id = ? AND ((person_a = ? AND person_b = ?) OR (person_a = ? AND person_b = ?))').bind(treeId, keepId, dropId, dropId, keepId),
    env.DB.prepare('DELETE FROM gen_match_queue WHERE tree_id = ? AND status = \'open\' AND (person_a = ? OR person_b = ?)').bind(treeId, dropId, dropId),
    env.DB.prepare('UPDATE gen_persons SET birth_year = COALESCE(birth_year, ?), death_year = COALESCE(death_year, ?), sex = CASE WHEN sex = \'U\' THEN ? ELSE sex END, status = CASE WHEN ? = \'confirmed\' THEN \'confirmed\' ELSE status END, photo_key = COALESCE(photo_key, ?), updated_at = ? WHERE id = ?')
      .bind(drop.birth_year, drop.death_year, drop.sex ?? 'U', drop.status, drop.photo_key, Date.now(), keepId),
    env.DB.prepare('UPDATE gen_trees SET root_person_id = ? WHERE id = ? AND root_person_id = ?').bind(keepId, treeId, dropId),
    env.DB.prepare('DELETE FROM gen_persons WHERE id = ?').bind(dropId),
  )
  await env.DB.batch(statements)
  if (keep.living === 1 && drop.living === 0) await env.DB.prepare('UPDATE gen_persons SET known_for = NULL WHERE id = ?').bind(keepId).run()
  await refreshLiving(env, keepId)
}

/** Scans a tree for duplicates: queues reviews and merges the clear cases (8+ points with two independent sources). */
export async function scanDuplicates(env: Db, snapshot: TreeSnapshot) {
  const candidates = findDuplicates(snapshot)
  const removed = new Set<string>()
  let merged = 0
  let queued = 0
  for (const candidate of candidates) {
    if (removed.has(candidate.a) || removed.has(candidate.b)) continue
    if (candidate.action === 'merge') {
      const [keep, drop] = keepOrder(snapshot, candidate.a, candidate.b)
      await mergePersons(env, snapshot.tree.id, keep, drop)
      removed.add(drop)
      merged++
    } else {
      await queueMatch(env, snapshot.tree.id, candidate)
      queued++
    }
  }
  return { merged, queued }
}

function keepOrder(snapshot: TreeSnapshot, a: string, b: string): [string, string] {
  if (snapshot.tree.rootPersonId === b) return [b, a]
  if (snapshot.tree.rootPersonId === a) return [a, b]
  const weight = (id: string) => snapshot.events.filter(event => event.personId === id).length + snapshot.edges.filter(edge => edge.fromId === id || edge.toId === id).length + (snapshot.persons.find(person => person.id === id)?.status === 'confirmed' ? 5 : 0)
  return weight(b) > weight(a) ? [b, a] : [a, b]
}

/** Hard rules for a new link between two tree members; throws with the reasons when a rule is broken. */
export async function validateLink(env: Db, treeId: string, kind: 'parent_of' | 'spouse_of', fromId: string, toId: string): Promise<LinkCheck> {
  const [persons, edges] = await Promise.all([treePersons(env, treeId), treeEdges(env, treeId)])
  const byId = new Map(persons.map(person => [person.id, person]))
  const from = byId.get(fromId)
  const to = byId.get(toId)
  if (!from || !to) throw new HttpError(404, 'Not found.')
  const link = (person: Person) => ({ id: person.id, sex: person.sex, birthYear: person.birthYear, deathYear: person.deathYear })
  let check: LinkCheck
  if (kind === 'parent_of') {
    check = checkParentLink(link(from), link(to))
    const parentsOf = (id: string) => edges.filter((edge: Edge) => edge.kind === 'parent_of' && edge.status !== 'rejected' && edge.toId === id).map(edge => edge.fromId)
    if (createsCycle(fromId, toId, parentsOf)) check = { ...check, ok: false, rejects: [...check.rejects, 'this would make someone their own ancestor'] }
    if (parentsOf(toId).filter(id => id !== fromId).length >= 2) check = { ...check, ok: false, rejects: [...check.rejects, 'this person already has two parents'] }
    const childrenOf = (id: string) => edges.filter((edge: Edge) => edge.kind === 'parent_of' && edge.status !== 'rejected' && edge.fromId === id).map(edge => edge.toId)
    const generations = generationCheck(fromId, toId, parentsOf, childrenOf, id => byId.get(id)?.birthYear ?? null)
    check = { ...check, ok: check.ok && generations.ok, rejects: [...check.rejects, ...generations.rejects.filter(reason => !reason.startsWith('parent and child'))], flags: [...new Set([...check.flags, ...generations.flags])] }
  } else {
    check = checkSpouseLink(link(from), link(to))
  }
  if (!check.ok) throw new HttpError(400, `That link breaks a rule: ${check.rejects.join('; ')}.`)
  return check
}
