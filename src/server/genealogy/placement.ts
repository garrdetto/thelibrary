import type { Env } from '../env.js'
import { isNameCandidate } from '../../lib/genealogy/phonetics.js'
import type { BridgeRelationship } from '../../lib/genealogy/bridge-schema.js'
import type { Person } from '../../lib/genealogy/types.js'
import type { Relation } from './apply.js'
import { createPerson, deletePerson, insertEdge, treeEdges, treePersons } from './store.js'
import { mergePersons } from './merge.js'

type Db = Pick<Env, 'DB'>

export const PLACEHOLDER_CONFIDENCE = 0.5

/** A person research added only to connect two relatives (a parent or child no source has named yet): no names, a candidate. */
export function isPlaceholder(person: Pick<Person, 'names' | 'status'>) {
  return person.status === 'candidate' && person.names.length === 0
}

export type PlacementRelative = { relationship: BridgeRelationship; surname: string | null; maidenName: string | null; otherSurnames: readonly string[] }
export type Placement = { anchor: string; relation: Relation }
export type PlacementPlan = { placements: Placement[]; reason: string | null }

type Family = { id: string; placeholder: boolean; surnames: string[] }

async function family(env: Db, personId: string, kind: 'parents' | 'children' | 'spouses'): Promise<Family[]> {
  const query = kind === 'parents'
    ? "SELECT e.from_id AS id FROM gen_edges e WHERE e.kind = 'parent_of' AND e.status <> 'rejected' AND e.to_id = ?1"
    : kind === 'children'
      ? "SELECT e.to_id AS id FROM gen_edges e WHERE e.kind = 'parent_of' AND e.status <> 'rejected' AND e.from_id = ?1"
      : "SELECT CASE WHEN e.from_id = ?1 THEN e.to_id ELSE e.from_id END AS id FROM gen_edges e WHERE e.kind = 'spouse_of' AND e.status <> 'rejected' AND (e.from_id = ?1 OR e.to_id = ?1)"
  const { results: rows } = await env.DB.prepare(`SELECT DISTINCT p.id, p.status FROM (${query}) r JOIN gen_persons p ON p.id = r.id`).bind(personId).all<{ id: string; status: string }>()
  if (!rows.length) return []
  const { results: names } = await env.DB.prepare(`SELECT person_id, surname FROM gen_names WHERE person_id IN (${rows.map(() => '?').join(', ')})`).bind(...rows.map(row => row.id)).all<{ person_id: string; surname: string | null }>()
  return rows.map(row => {
    const own = names.filter(name => name.person_id === row.id)
    return { id: row.id, placeholder: row.status === 'candidate' && own.length === 0, surnames: own.map(name => name.surname).filter((value): value is string => !!value) }
  })
}

const relativeSurnames = (relative: PlacementRelative) => [relative.surname, relative.maidenName, ...relative.otherSurnames].filter((value): value is string => !!value)
const sharesSurname = (surnames: readonly string[], others: readonly string[]) => surnames.some(surname => others.some(other => isNameCandidate(surname, other)))

async function createPlaceholder(env: Db, treeId: string, link: { parentOf: string } | { childOf: string }) {
  const id = await createPerson(env, treeId, { sex: 'U', birthYear: null, deathYear: null, status: 'candidate', names: [] })
  if ('parentOf' in link) await insertEdge(env, treeId, id, link.parentOf, 'parent_of', PLACEHOLDER_CONFIDENCE, 'candidate')
  else await insertEdge(env, treeId, link.childOf, id, 'parent_of', PLACEHOLDER_CONFIDENCE, 'candidate')
  return id
}

/** The placeholder parent of the subject a relative hangs from: one whose own parents share the relative's surname, else an empty one, else a new one while the subject has a parent slot free. */
async function placeholderParent(env: Db, treeId: string, subjectId: string, parents: Family[], relative: PlacementRelative | null) {
  const placeholders = parents.filter(parent => parent.placeholder)
  if (relative) {
    const surnames = relativeSurnames(relative)
    for (const placeholder of placeholders) {
      const above = await family(env, placeholder.id, 'parents')
      if (above.some(grandparent => sharesSurname(grandparent.surnames, surnames))) return placeholder.id
    }
    for (const placeholder of placeholders) if (!(await family(env, placeholder.id, 'parents')).length) return placeholder.id
  } else if (placeholders.length) return placeholders[0].id
  return parents.length < 2 ? createPlaceholder(env, treeId, { parentOf: subjectId }) : null
}

/**
 * Where a relative research found goes in the tree. Parents, children and spouses hang from the subject. Siblings go
 * under the subject's parents and grandparents under the parent whose surname they share. While no parent (or, for a
 * grandchild, no child) is named yet, a placeholder person stands in so the family still connects; it is merged into
 * the real person once research names them (`placeRelative`, `resolvePlaceholders`). Step relatives hang from the one
 * parent or spouse they must belong to. Anything that could sit in more than one place is not placed, with the reason.
 */
export async function placementsFor(env: Db, treeId: string, subjectId: string, relative: PlacementRelative): Promise<PlacementPlan> {
  const relationship = relative.relationship
  if (relationship === 'parent' || relationship === 'child' || relationship === 'spouse') return { placements: [{ anchor: subjectId, relation: relationship }], reason: null }
  const none = (reason: string): PlacementPlan => ({ placements: [], reason })
  if (relationship === 'sibling' || relationship === 'half-sibling') {
    const parents = await family(env, subjectId, 'parents')
    if (relationship === 'sibling' && parents.length) return { placements: parents.map(parent => ({ anchor: parent.id, relation: 'child' as const })), reason: null }
    if (relationship === 'half-sibling' && parents.length === 1) return { placements: [{ anchor: parents[0].id, relation: 'child' }], reason: null }
    if (parents.length) return none('could not tell which parent a half-sibling shares')
    const anchor = await placeholderParent(env, treeId, subjectId, parents, null)
    return anchor ? { placements: [{ anchor, relation: 'child' }], reason: null } : none('no parent slot is free')
  }
  if (relationship === 'grandparent') {
    const parents = await family(env, subjectId, 'parents')
    const surnames = relativeSurnames(relative)
    const sameName = parents.filter(parent => !parent.placeholder && sharesSurname(parent.surnames, surnames))
    if (sameName.length === 1) return { placements: [{ anchor: sameName[0].id, relation: 'parent' }], reason: null }
    if (parents.some(parent => !parent.placeholder)) return none('could not tell which parent\'s side a grandparent is on')
    const anchor = await placeholderParent(env, treeId, subjectId, parents, relative)
    return anchor ? { placements: [{ anchor, relation: 'parent' }], reason: null } : none('no parent slot is free')
  }
  if (relationship === 'grandchild') {
    const children = await family(env, subjectId, 'children')
    const surnames = relativeSurnames(relative)
    const sameName = children.filter(child => sharesSurname(child.surnames, surnames))
    if (sameName.length === 1) return { placements: [{ anchor: sameName[0].id, relation: 'child' }], reason: null }
    if (children.some(child => !child.placeholder)) return none('could not tell which child a grandchild belongs to')
    for (const child of children) {
      const below = await family(env, child.id, 'children')
      if (!below.length || below.some(grandchild => sharesSurname(grandchild.surnames, surnames))) return { placements: [{ anchor: child.id, relation: 'child' }], reason: null }
    }
    return { placements: [{ anchor: await createPlaceholder(env, treeId, { childOf: subjectId }), relation: 'child' }], reason: null }
  }
  if (relationship === 'step-parent') {
    const parents = (await family(env, subjectId, 'parents')).filter(parent => !parent.placeholder)
    return parents.length === 1 ? { placements: [{ anchor: parents[0].id, relation: 'spouse' }], reason: null } : none('a step-parent needs exactly one known parent')
  }
  const spouses = await family(env, subjectId, 'spouses')
  return spouses.length === 1 ? { placements: [{ anchor: spouses[0].id, relation: 'child' }], reason: null } : none('a step-child needs exactly one known spouse')
}

/**
 * Merges each placeholder into the named person it stands for: someone who shares one of its parents and one of its
 * children (the same parent and the same child can only be one person between them). A placeholder left linking
 * fewer than two people (its relative was refused or merged away) connects nothing and is removed.
 */
export async function resolvePlaceholders(env: Db, treeId: string) {
  let merged = 0
  for (let round = 0; round < 50; round++) {
    const [persons, edges] = await Promise.all([treePersons(env, treeId), treeEdges(env, treeId)])
    const links = edges.filter(edge => edge.kind === 'parent_of' && edge.status !== 'rejected')
    const parents = (id: string) => links.filter(edge => edge.toId === id).map(edge => edge.fromId)
    const children = (id: string) => links.filter(edge => edge.fromId === id).map(edge => edge.toId)
    let match: { keep: string; drop: string } | null = null
    for (const placeholder of persons.filter(isPlaceholder)) {
      const above = parents(placeholder.id), below = children(placeholder.id)
      if (!above.length || !below.length) continue
      const named = persons.find(other => other.id !== placeholder.id && other.names.length > 0 && parents(other.id).some(id => above.includes(id)) && children(other.id).some(id => below.includes(id)))
      if (named) { match = { keep: named.id, drop: placeholder.id }; break }
    }
    if (!match) {
      for (const placeholder of persons.filter(isPlaceholder)) if (parents(placeholder.id).length + children(placeholder.id).length < 2) await deletePerson(env, treeId, placeholder.id)
      break
    }
    await mergePersons(env, treeId, match.keep, match.drop)
    merged++
  }
  return merged
}
