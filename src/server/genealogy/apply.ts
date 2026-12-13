import type { Env } from '../env.js'
import { HttpError } from '../http.js'
import { currentYearNow, type PlaceFields } from '../../lib/genealogy/living.js'
import { foldName, isNameCandidate } from '../../lib/genealogy/phonetics.js'
import { matchAction, REVIEW_SCORE, samePersonScore, type PersonRecord } from '../../lib/genealogy/score.js'
import { independentCount, type EvidenceRef } from '../../lib/genealogy/source-policy.js'
import { birthYearConflict, linkConfirmed, survivorConflict } from '../../lib/genealogy/verify.js'
import { displayName, type EdgeKind, type Person, type Sex } from '../../lib/genealogy/types.js'
import { addConflict, addEvent, addEvidence, createPerson, deletePerson, insertEdge, treeEdges, treePersons } from './store.js'
import { mergePersons, queueMatch, validateLink } from './merge.js'
import { isPlaceholder } from './placement.js'

type Db = Pick<Env, 'DB'>

export type Relation = 'parent' | 'child' | 'spouse'

/** A person a source names, before the tree decides who they are. */
export type FoundPerson = {
  given: string | null
  middle: string | null
  surname: string | null
  marriedSurname?: string | null
  otherSurnames?: readonly string[]
  sex: Sex
  birthYear: number | null
  birthYearEst?: boolean
  deathYear: number | null
  birthPlace?: PlaceFields | null
  deathPlace?: PlaceFields | null
}

/** One piece of evidence for a found person and their link: a stored source (gen_sources or gen_records) and what it says. */
export type FoundEvidence = { sourceId: string; field: string; value: string; weight: number; spanStart?: number | null; spanEnd?: number | null }

export type PlaceOutcome = 'added' | 'matched' | 'review' | 'refused' | 'conflict'
export type PlaceResult = { personId: string | null; edgeId: string | null; outcome: PlaceOutcome; created: boolean; confirmed: boolean; reasons: string[] }

export type PlaceOptions = {
  confidence: number
  currentYear?: number
  /** A tree person the source itself identifies (a WikiTree key already linked); skips the identity search. */
  linkedId?: string | null
  /** The newest year a source listed this person as living (an obituary's survivors), for the survivor conflict. */
  listedLivingIn?: number | null
}

const nameRecord = (person: Person, persons: Map<string, Person>, parents: string[], spouses: string[], sourceIds: string[]): PersonRecord => {
  const birth = person.names.find(name => name.kind === 'birth') ?? person.names[0]
  return {
    given: birth?.given ?? null, middle: birth?.middle ?? null, surnames: person.names.map(name => name.surname), sex: person.sex,
    birthYear: person.birthYear, deathYear: person.deathYear,
    parentNames: parents.map(id => persons.get(id)).filter((item): item is Person => !!item).map(item => displayName(item)),
    spouseNames: spouses.map(id => persons.get(id)).filter((item): item is Person => !!item).map(item => displayName(item)),
    sourceIds,
  }
}

async function sourceIdsOf(env: Db, personId: string) {
  const { results } = await env.DB.prepare('SELECT DISTINCT source_id FROM gen_evidence WHERE subject_id = ? UNION SELECT DISTINCT source_id FROM gen_events WHERE person_id = ? AND source_id IS NOT NULL').bind(personId, personId).all<{ source_id: string }>()
  return results.map(row => row.source_id)
}

/** The sources behind a link (or a person) as the independence check reads them: publisher, provider and excerpt. */
export async function evidenceRefs(env: Db, subjectId: string): Promise<EvidenceRef[]> {
  const { results } = await env.DB.prepare(`SELECT e.value, s.provider, s.url, s.citation, r.publisher, r.url AS record_url, r.excerpt FROM gen_evidence e
    LEFT JOIN gen_sources s ON s.id = e.source_id LEFT JOIN gen_records r ON r.id = e.source_id WHERE e.subject_id = ?`).bind(subjectId).all<{ value: string; provider: string | null; url: string | null; citation: string | null; publisher: string | null; record_url: string | null; excerpt: string | null }>()
  return results.map(row => row.publisher
    ? { url: row.record_url, publisher: row.publisher, provider: 'web', excerpt: row.excerpt ?? row.value }
    : { url: row.url, publisher: row.provider === 'locgov' ? `locgov:${row.citation?.split(',')[0] ?? row.url}` : row.provider, provider: row.provider, excerpt: row.value })
}

/** Confirms a link (and both people) once two independent sources support it, or it was cross-confirmed. */
export async function confirmIfSupported(env: Db, treeId: string, edgeId: string, crossConfirmed = false) {
  const refs = await evidenceRefs(env, edgeId)
  if (!linkConfirmed(refs, crossConfirmed)) return false
  const edge = await env.DB.prepare("UPDATE gen_edges SET status = 'confirmed', confidence = MAX(confidence, 0.95) WHERE id = ? AND tree_id = ? AND status = 'candidate' RETURNING from_id, to_id").bind(edgeId, treeId).first<{ from_id: string; to_id: string }>()
  if (edge) await env.DB.prepare("UPDATE gen_persons SET status = 'confirmed' WHERE tree_id = ? AND id IN (?, ?) AND status = 'candidate'").bind(treeId, edge.from_id, edge.to_id).run()
  return true
}

export async function attachEvidence(env: Db, subjectId: string, evidence: readonly FoundEvidence[]) {
  for (const item of evidence) {
    const known = await env.DB.prepare('SELECT id FROM gen_evidence WHERE subject_id = ? AND source_id = ? AND field = ?').bind(subjectId, item.sourceId, item.field).first()
    if (!known) await addEvidence(env, { subjectId, field: item.field, value: item.value, sourceId: item.sourceId, weight: item.weight, spanStart: item.spanStart ?? null, spanEnd: item.spanEnd ?? null })
  }
}

function edgeFor(relation: Relation, anchorId: string, otherId: string): [string, string, EdgeKind] {
  return relation === 'parent' ? [otherId, anchorId, 'parent_of'] : relation === 'child' ? [anchorId, otherId, 'parent_of'] : [anchorId, otherId, 'spouse_of']
}

/** Whether a tree person can be the person a source names: some surname alike and the first name alike, where both are known. */
export function namesAgree(person: Person, found: FoundPerson) {
  const surnames = [found.surname, found.marriedSurname, ...(found.otherSurnames ?? [])].filter((value): value is string => !!value)
  const held = person.names.map(name => name.surname).filter((value): value is string => !!value)
  const surnameOk = !surnames.length || !held.length || surnames.some(surname => held.some(other => isNameCandidate(surname, other)))
  const givens = person.names.map(name => name.given).filter((value): value is string => !!value)
  const givenOk = !found.given || !givens.length || givens.some(given => foldName(given) === foldName(found.given!) || isNameCandidate(given, found.given!))
  return surnameOk && givenOk
}

const foundLabel = (found: FoundPerson) => [found.given, found.middle, found.surname].filter(Boolean).join(' ') || 'unnamed person'

/**
 * Places one person a source names next to an anchor, with every check the tree runs before it trusts a link:
 * identity (the anchor's own relatives first, then the whole tree by the same-person score, where only 8 or more with
 * two independent sources and a shared birth or death year joins an existing person, 4 to 8 adds a new person and a
 * review item, and a shared name, even with same-named relatives, never joins), placement (the link rules, cycles and the generation check: hard failures are refused with their
 * reasons, a second father or mother becomes a conflict), and confirmation (two independent sources, syndicated copies
 * counting once). Conflicting facts open review items; nothing is overwritten.
 */
export async function placeRelative(env: Db, treeId: string, anchorId: string, relation: Relation, found: FoundPerson, evidence: readonly FoundEvidence[], options: PlaceOptions): Promise<PlaceResult> {
  const currentYear = options.currentYear ?? currentYearNow()
  const [persons, edges] = await Promise.all([treePersons(env, treeId), treeEdges(env, treeId)])
  const byId = new Map(persons.map(person => [person.id, person]))
  const anchor = byId.get(anchorId)
  if (!anchor) throw new HttpError(404, 'Not found.')
  const live = edges.filter(edge => edge.status !== 'rejected')
  const parentsOf = (id: string) => live.filter(edge => edge.kind === 'parent_of' && edge.toId === id).map(edge => edge.fromId)
  const childrenOf = (id: string) => live.filter(edge => edge.kind === 'parent_of' && edge.fromId === id).map(edge => edge.toId)
  const spousesOf = (id: string) => live.filter(edge => edge.kind === 'spouse_of' && (edge.fromId === id || edge.toId === id)).map(edge => edge.fromId === id ? edge.toId : edge.fromId)
  const pool = relation === 'parent' ? parentsOf(anchorId) : relation === 'child' ? childrenOf(anchorId) : spousesOf(anchorId)
  const evidenceSources = [...new Set(evidence.map(item => item.sourceId))]
  const surnames = [found.surname, found.marriedSurname, ...(found.otherSurnames ?? [])]
  const foundRecord: PersonRecord = {
    given: found.given, middle: found.middle, surnames, sex: found.sex, birthYear: found.birthYear, deathYear: found.deathYear,
    parentNames: relation === 'child' ? [displayName(anchor)] : [],
    spouseNames: relation === 'spouse' ? [displayName(anchor)] : [], sourceIds: evidenceSources,
  }
  const scoreAgainst = async (person: Person) => samePersonScore(nameRecord(person, byId, parentsOf(person.id), spousesOf(person.id), await sourceIdsOf(env, person.id)), foundRecord)
  const reasons: string[] = []
  let targetId: string | null = options.linkedId && byId.has(options.linkedId) ? options.linkedId : null
  let review: { id: string; score: number; reasons: string[] } | null = null

  if (!targetId) {
    let best: { id: string; score: number } | null = null
    for (const id of pool) {
      const person = byId.get(id)
      if (!person) continue
      const score = await scoreAgainst(person)
      const yearsClash = person.birthYear != null && found.birthYear != null && Math.abs(person.birthYear - found.birthYear) > 2
      if (!namesAgree(person, found)) continue
      if (!score.rejected && !yearsClash && score.score >= REVIEW_SCORE && (!best || score.score > best.score)) best = { id, score: score.score }
    }
    if (best) targetId = best.id
  }
  if (!targetId && relation !== 'spouse' && found.given) {
    const standIn = await placeholderFor(persons, live, byId, anchorId, relation, found, scoreAgainst)
    if (standIn) {
      await mergePersons(env, treeId, standIn.keep, standIn.drop)
      return placeRelative(env, treeId, anchorId, relation, found, evidence, { ...options, linkedId: standIn.linked })
    }
  }
  if (!targetId) {
    const named = persons.filter(person => person.id !== anchorId && !pool.includes(person.id) && person.names.some(name => surnames.some(surname => surname && name.surname && isNameCandidate(surname, name.surname))))
    let best: { id: string; score: number; reasons: string[]; action: ReturnType<typeof matchAction> } | null = null
    const dated = (birth: number | null, death: number | null) => birth != null || death != null
    for (const person of named) {
      const score = await scoreAgainst(person)
      if (score.rejected) continue
      const yearsAgree = dated(found.birthYear, found.deathYear) && dated(person.birthYear, person.deathYear)
        && (found.birthYear == null || person.birthYear == null || Math.abs(found.birthYear - person.birthYear) <= 2)
        && (found.deathYear == null || person.deathYear == null || Math.abs(found.deathYear - person.deathYear) <= 1)
        && ((found.birthYear != null && person.birthYear != null) || (found.deathYear != null && person.deathYear != null))
      const scored = matchAction(score)
      const action = scored === 'merge' && !yearsAgree ? 'review' : scored
      if (action !== 'drop' && (!best || score.score > best.score)) best = { id: person.id, score: score.score, reasons: score.reasons, action }
    }
    if (best?.action === 'merge') { targetId = best.id; reasons.push(`same person as someone already in the tree (score ${best.score})`) }
    else if (best) review = { id: best.id, score: best.score, reasons: best.reasons }
  }

  let created = false
  if (!targetId) {
    const names = [
      { kind: 'birth' as const, given: found.given, middle: found.middle, surname: found.surname },
      ...(found.marriedSurname && found.marriedSurname !== found.surname ? [{ kind: 'married' as const, given: found.given, middle: found.middle, surname: found.marriedSurname }] : []),
      ...(found.otherSurnames ?? []).filter(surname => surname !== found.surname && surname !== found.marriedSurname).slice(0, 3).map(surname => ({ kind: 'alias' as const, given: found.given, middle: found.middle, surname })),
    ]
    targetId = await createPerson(env, treeId, { sex: found.sex, birthYear: found.birthYear, birthYearEst: found.birthYearEst, deathYear: found.deathYear, status: 'candidate', names }, currentYear)
    created = true
  }
  const target = byId.get(targetId) ?? null

  const [from, to, kind] = edgeFor(relation, anchorId, targetId)
  let edgeId = live.find(edge => edge.kind === kind && ((edge.fromId === from && edge.toId === to) || (kind === 'spouse_of' && edge.fromId === to && edge.toId === from)))?.id ?? null
  const firstSource = evidence[0]?.sourceId ?? null
  const conflictEvidence = evidence.slice(0, 6).map(item => ({ sourceId: item.sourceId, value: item.value }))
  const undo = async () => { if (created) await deletePerson(env, treeId, targetId!) }

  if (!edgeId) {
    if (kind === 'parent_of') {
      const child = to
      const existingParents = parentsOf(child).filter(id => id !== from)
      const parentSex = relation === 'parent' ? found.sex : anchor.sex
      const sameSide = existingParents.filter(id => { const other = byId.get(id); return other && parentSex !== 'U' && other.sex === parentSex })
      if (sameSide.length || existingParents.length >= 2) {
        const rivals = (sameSide.length ? sameSide : existingParents).map(id => byId.get(id)).filter((item): item is Person => !!item)
        const parentName = relation === 'parent' ? foundLabel(found) : displayName(anchor)
        await addConflict(env, treeId, { personId: child, otherId: rivals[0]?.id ?? null, field: parentSex === 'M' ? 'father' : parentSex === 'F' ? 'mother' : 'parent', values: [...rivals.map(item => displayName(item)), parentName], evidence: conflictEvidence })
        await undo()
        return { personId: created ? null : targetId, edgeId: null, outcome: 'conflict', created: false, confirmed: false, reasons: [`a source names another ${parentSex === 'M' ? 'father' : parentSex === 'F' ? 'mother' : 'parent'}`] }
      }
    }
    try {
      const check = await validateLink(env, treeId, kind as 'parent_of' | 'spouse_of', from, to)
      reasons.push(...check.flags)
    } catch (error) {
      await undo()
      const message = error instanceof Error ? error.message : 'the link breaks a rule'
      return { personId: created ? null : targetId, edgeId: null, outcome: 'refused', created: false, confirmed: false, reasons: [message] }
    }
    edgeId = await insertEdge(env, treeId, from, to, kind, options.confidence, 'candidate')
  }

  await attachEvidence(env, targetId, evidence)
  await attachEvidence(env, edgeId, evidence.map(item => ({ ...item, field: 'link', value: `${relation}: ${item.value}`.slice(0, 500) })))

  if (target) {
    const years = birthYearConflict(target.birthYear, found.birthYear)
    if (years) await addConflict(env, treeId, { personId: targetId, field: years.field, values: years.values, evidence: conflictEvidence })
    const survivor = survivorConflict(target.deathYear, options.listedLivingIn ?? null)
    if (survivor) await addConflict(env, treeId, { personId: targetId, field: survivor.field, values: survivor.values, evidence: conflictEvidence })
  }
  if (created && firstSource) {
    if (found.birthYear != null || found.birthPlace) await addEvent(env, treeId, targetId, { kind: 'birth', year: found.birthYear, place: found.birthPlace ?? null, sourceId: firstSource }, currentYear)
    if (found.deathYear != null || found.deathPlace) await addEvent(env, treeId, targetId, { kind: 'death', year: found.deathYear, place: found.deathPlace ?? null, sourceId: firstSource }, currentYear)
  }
  if (review && created) await queueMatch(env, treeId, { a: targetId, b: review.id, score: review.score, reasons: review.reasons, action: 'review' })
  const confirmed = await confirmIfSupported(env, treeId, edgeId)
  return { personId: targetId, edgeId, outcome: created ? (review ? 'review' : 'added') : 'matched', created, confirmed, reasons }
}

type ScoreAgainst = (person: Person) => Promise<{ score: number; rejected: boolean }>

/**
 * A placeholder that turns out to be this anchor or this relative: when a source names a child of the anchor who
 * already hangs below a placeholder sharing a parent with the anchor (or names a parent of the anchor who shares a
 * parent with the anchor's placeholder parent), the placeholder is that person. Returns which person keeps the links.
 */
async function placeholderFor(persons: Person[], live: { kind: EdgeKind; fromId: string; toId: string }[], byId: Map<string, Person>, anchorId: string, relation: 'parent' | 'child', found: FoundPerson, scoreAgainst: ScoreAgainst) {
  const parentsOf = (id: string) => live.filter(edge => edge.kind === 'parent_of' && edge.toId === id).map(edge => edge.fromId)
  const standIns = (id: string) => parentsOf(id).filter(parentId => { const parent = byId.get(parentId); return !!parent && isPlaceholder(parent) })
  const anchorParents = parentsOf(anchorId)
  let best: { keep: string; drop: string; linked: string; score: number } | null = null
  for (const person of persons) {
    if (person.id === anchorId || !person.names.length || !namesAgree(person, found)) continue
    const drop = relation === 'child'
      ? standIns(person.id).find(placeholder => parentsOf(placeholder).some(id => anchorParents.includes(id)))
      : standIns(anchorId).find(placeholder => parentsOf(placeholder).some(id => parentsOf(person.id).includes(id)))
    if (!drop) continue
    const score = await scoreAgainst(person)
    if (score.rejected || (best && score.score <= best.score)) continue
    best = relation === 'child' ? { keep: anchorId, drop, linked: person.id, score: score.score } : { keep: person.id, drop, linked: person.id, score: score.score }
  }
  return best
}

/** How many independent sources support a person or link (for badges and tests). */
export async function independentSources(env: Db, subjectId: string) {
  return independentCount(await evidenceRefs(env, subjectId))
}
