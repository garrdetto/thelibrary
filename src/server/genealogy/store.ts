import type { Env } from '../env.js'
import { HttpError } from '../http.js'
import { ensureGenealogyTables } from './schema.js'
import { cityLevelPlace, currentYearNow, isLiving, possibleMinor, type PlaceFields } from '../../lib/genealogy/living.js'
import { redactContact, redactFullDates } from '../../lib/genealogy/redact.js'
import { researchStatus } from '../../lib/genealogy/verify.js'
import { foldName, nameCodes } from '../../lib/genealogy/phonetics.js'
import type { BridgeStatus, ConflictItem, Edge, EdgeKind, EdgeStatus, EventKind, Evidence, LifeEvent, MatchItem, NameKind, Person, PersonName, PersonResearch, Place, Sex, Source, SourceProvider, Tree, TreeSnapshot } from '../../lib/genealogy/types.js'

type Db = Pick<Env, 'DB'>

export const newId = (prefix: string) => `${prefix}_${crypto.randomUUID().replace(/-/g, '').slice(0, 20)}`

type TreeRow = { id: string; owner_user_id: string; name: string; root_person_id: string | null; created_at: number; updated_at: number }
type PersonRow = { id: string; tree_id: string; sex: Sex | null; birth_year: number | null; birth_year_est: number; death_year: number | null; living: number; status: 'confirmed' | 'candidate'; known_for: string | null; photo_key: string | null }
type NameRow = { id: string; person_id: string; kind: NameKind; given: string | null; middle: string | null; surname: string | null; folded: string; dm_codes: string; mp_codes: string }
type EventRow = { id: string; person_id: string; kind: EventKind; year: number | null; date_text: string | null; place_id: string | null; detail: string | null; source_id: string | null }
type EdgeRow = { id: string; tree_id: string; from_id: string; to_id: string; kind: EdgeKind; confidence: number; status: EdgeStatus }
type PlaceRow = { id: string; city: string | null; county: string | null; state: string | null; country: string | null; lat: number | null; lon: number | null }
type SourceRow = { id: string; provider: SourceProvider; external_id: string | null; url: string | null; title: string | null; citation: string | null; retrieved_at: number }
type RecordRow = { id: string; path: SourceProvider; url: string; host: string; publisher: string; source_type: string; title: string | null; published_year: number | null; excerpt: string | null; retrieved_at: number }
type ConflictRow = { id: string; person_id: string; other_id: string | null; field: string; detail: string; created_at: number }
type EvidenceRow = { id: string; subject_id: string; field: string; value: string; source_id: string; weight: number; span_start: number | null; span_end: number | null }
type MatchRow = { id: string; person_a: string; person_b: string; score: number; reasons: string; status: 'open' | 'merged' | 'rejected' }

const toTree = (row: TreeRow): Tree => ({ id: row.id, name: row.name, rootPersonId: row.root_person_id, createdAt: row.created_at, updatedAt: row.updated_at })
const toName = (row: NameRow): PersonName => ({ id: row.id, kind: row.kind, given: row.given, middle: row.middle, surname: row.surname, folded: row.folded, dmCodes: row.dm_codes, mpCodes: row.mp_codes })
const toEvent = (row: EventRow): LifeEvent => ({ id: row.id, personId: row.person_id, kind: row.kind, year: row.year, dateText: row.date_text, placeId: row.place_id, detail: row.detail, sourceId: row.source_id })
const toEdge = (row: EdgeRow): Edge => ({ id: row.id, treeId: row.tree_id, fromId: row.from_id, toId: row.to_id, kind: row.kind, confidence: row.confidence, status: row.status })
const toPlace = (row: PlaceRow): Place => ({ id: row.id, city: row.city, county: row.county, state: row.state, country: row.country, lat: row.lat, lon: row.lon })
const toSource = (row: SourceRow): Source => ({ id: row.id, provider: row.provider, externalId: row.external_id, url: row.url, title: row.title, citation: row.citation, retrievedAt: row.retrieved_at })
const toRecord = (row: RecordRow): Source => ({ id: row.id, provider: row.path, externalId: null, url: row.url, title: row.title, citation: row.publisher, retrievedAt: row.retrieved_at, sourceType: row.source_type, publisher: row.publisher, publishedYear: row.published_year, excerpt: row.excerpt })
const toConflict = (row: ConflictRow): ConflictItem => {
  let detail: { values?: string[]; evidence?: { sourceId: string; value: string }[] } = {}
  try { detail = JSON.parse(row.detail) } catch { detail = {} }
  return { id: row.id, personId: row.person_id, otherId: row.other_id, field: row.field, values: detail.values ?? [], evidence: detail.evidence ?? [], createdAt: row.created_at }
}
const toEvidence = (row: EvidenceRow): Evidence => ({ id: row.id, subjectId: row.subject_id, field: row.field, value: row.value, sourceId: row.source_id, weight: row.weight, spanStart: row.span_start, spanEnd: row.span_end })
const toMatch = (row: MatchRow): MatchItem => {
  let reasons: string[] = []
  try { reasons = JSON.parse(row.reasons) as string[] } catch { reasons = [] }
  return { id: row.id, personA: row.person_a, personB: row.person_b, score: row.score, reasons, status: row.status }
}

function toPerson(row: PersonRow, names: PersonName[]): Person {
  const living = row.living === 1
  return {
    id: row.id, treeId: row.tree_id, sex: row.sex ?? 'U', birthYear: row.birth_year, birthYearEst: row.birth_year_est === 1,
    deathYear: row.death_year, living, status: row.status, knownFor: row.known_for, photoKey: living ? null : row.photo_key, names,
  }
}

export async function listTrees(env: Db, ownerId: string) {
  await ensureGenealogyTables(env)
  const { results } = await env.DB.prepare('SELECT * FROM gen_trees WHERE owner_user_id = ? ORDER BY updated_at DESC').bind(ownerId).all<TreeRow>()
  return results.map(toTree)
}

export async function createTree(env: Db, ownerId: string, name: string) {
  await ensureGenealogyTables(env)
  const now = Date.now()
  const id = newId('tree')
  await env.DB.prepare('INSERT INTO gen_trees (id, owner_user_id, name, root_person_id, created_at, updated_at) VALUES (?, ?, ?, NULL, ?, ?)').bind(id, ownerId, name, now, now).run()
  return { id, name, rootPersonId: null, createdAt: now, updatedAt: now } satisfies Tree
}

export async function requireTree(env: Db, ownerId: string, treeId: string) {
  await ensureGenealogyTables(env)
  const row = await env.DB.prepare('SELECT * FROM gen_trees WHERE id = ? AND owner_user_id = ?').bind(treeId, ownerId).first<TreeRow>()
  if (!row) throw new HttpError(404, 'Not found.')
  return toTree(row)
}

export async function renameTree(env: Db, treeId: string, name: string) {
  await env.DB.prepare('UPDATE gen_trees SET name = ?, updated_at = ? WHERE id = ?').bind(name, Date.now(), treeId).run()
}

export async function setRoot(env: Db, treeId: string, personId: string | null) {
  await env.DB.prepare('UPDATE gen_trees SET root_person_id = ?, updated_at = ? WHERE id = ?').bind(personId, Date.now(), treeId).run()
}

export async function deleteTree(env: Db, treeId: string) {
  const persons = 'SELECT id FROM gen_persons WHERE tree_id = ?'
  await env.DB.batch([
    env.DB.prepare(`DELETE FROM gen_names WHERE person_id IN (${persons})`).bind(treeId),
    env.DB.prepare(`DELETE FROM gen_events WHERE person_id IN (${persons})`).bind(treeId),
    env.DB.prepare(`DELETE FROM gen_evidence WHERE subject_id IN (${persons})`).bind(treeId),
    env.DB.prepare('DELETE FROM gen_evidence WHERE subject_id IN (SELECT id FROM gen_edges WHERE tree_id = ?)').bind(treeId),
    env.DB.prepare('DELETE FROM gen_conflicts WHERE tree_id = ?').bind(treeId),
    env.DB.prepare('DELETE FROM gen_edges WHERE tree_id = ?').bind(treeId),
    env.DB.prepare('DELETE FROM gen_match_queue WHERE tree_id = ?').bind(treeId),
    env.DB.prepare('DELETE FROM gen_jobs WHERE tree_id = ?').bind(treeId),
    env.DB.prepare('DELETE FROM gen_persons WHERE tree_id = ?').bind(treeId),
    env.DB.prepare('DELETE FROM gen_trees WHERE id = ?').bind(treeId),
  ])
}

export type NameInput = { kind: NameKind; given?: string | null; middle?: string | null; surname?: string | null }
export type PersonInput = { sex: Sex; birthYear?: number | null; birthYearEst?: boolean; deathYear?: number | null; status?: 'confirmed' | 'candidate'; names: NameInput[] }

const clean = (value: string | null | undefined, max = 60) => {
  const text = redactContact((value ?? '').replace(/\s+/g, ' ').trim())
  return text ? text.slice(0, max) : null
}

function nameStatement(env: Db, personId: string, name: NameInput) {
  const given = clean(name.given)
  const middle = clean(name.middle)
  const surname = clean(name.surname)
  const codes = nameCodes(surname ?? '')
  const folded = foldName([given, middle, surname].filter(Boolean).join(' '))
  return env.DB.prepare('INSERT INTO gen_names (id, person_id, kind, given, middle, surname, folded, dm_codes, mp_codes) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(newId('nm'), personId, name.kind, given, middle, surname, folded, codes.dm.join(' '), codes.mp.join(' '))
}

async function eventKinds(env: Db, personId: string) {
  const { results } = await env.DB.prepare('SELECT kind, year FROM gen_events WHERE person_id = ?').bind(personId).all<{ kind: EventKind; year: number | null }>()
  return results
}

/** Recomputes `living` from the person's years and events (isLiving is the only judge). */
export async function refreshLiving(env: Db, personId: string, currentYear = currentYearNow()) {
  const row = await env.DB.prepare('SELECT birth_year, death_year FROM gen_persons WHERE id = ?').bind(personId).first<{ birth_year: number | null; death_year: number | null }>()
  if (!row) return null
  const living = isLiving({ birthYear: row.birth_year, deathYear: row.death_year }, await eventKinds(env, personId), currentYear)
  if (living) {
    await env.DB.batch([
      env.DB.prepare('UPDATE gen_persons SET living = 1, photo_key = NULL, updated_at = ? WHERE id = ?').bind(Date.now(), personId),
      env.DB.prepare("DELETE FROM gen_events WHERE person_id = ? AND kind = 'residence'").bind(personId),
      env.DB.prepare("UPDATE gen_events SET date_text = NULL WHERE person_id = ? AND kind = 'birth' AND date_text IS NOT NULL").bind(personId),
    ])
    const { results } = await env.DB.prepare('SELECT id, value FROM gen_evidence WHERE subject_id = ?').bind(personId).all<{ id: string; value: string }>()
    const dated = results.filter(row => redactFullDates(row.value) !== row.value)
    if (dated.length) await env.DB.batch(dated.map(row => env.DB.prepare('UPDATE gen_evidence SET value = ? WHERE id = ?').bind(redactFullDates(row.value), row.id)))
  } else await env.DB.prepare('UPDATE gen_persons SET living = 0, updated_at = ? WHERE id = ?').bind(Date.now(), personId).run()
  return living
}

export async function createPerson(env: Db, treeId: string, input: PersonInput, currentYear = currentYearNow()) {
  const id = newId('p')
  const now = Date.now()
  const living = isLiving({ birthYear: input.birthYear ?? null, deathYear: input.deathYear ?? null }, [], currentYear)
  await env.DB.batch([
    env.DB.prepare('INSERT INTO gen_persons (id, tree_id, sex, birth_year, birth_year_est, death_year, living, status, known_for, photo_key, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL, ?, ?)')
      .bind(id, treeId, input.sex, input.birthYear ?? null, input.birthYearEst ? 1 : 0, input.deathYear ?? null, living ? 1 : 0, input.status ?? 'confirmed', now, now),
    ...input.names.map(name => nameStatement(env, id, name)),
  ])
  return id
}

export async function updatePerson(env: Db, treeId: string, personId: string, input: PersonInput, currentYear = currentYearNow()) {
  await requirePerson(env, treeId, personId)
  await env.DB.batch([
    env.DB.prepare('UPDATE gen_persons SET sex = ?, birth_year = ?, birth_year_est = ?, death_year = ?, status = ?, updated_at = ? WHERE id = ?')
      .bind(input.sex, input.birthYear ?? null, input.birthYearEst ? 1 : 0, input.deathYear ?? null, input.status ?? 'confirmed', Date.now(), personId),
    env.DB.prepare('DELETE FROM gen_names WHERE person_id = ?').bind(personId),
    ...input.names.map(name => nameStatement(env, personId, name)),
  ])
  await refreshLiving(env, personId, currentYear)
}

export async function requirePerson(env: Db, treeId: string, personId: string) {
  const row = await env.DB.prepare('SELECT * FROM gen_persons WHERE id = ? AND tree_id = ?').bind(personId, treeId).first<PersonRow>()
  if (!row) throw new HttpError(404, 'Not found.')
  return row
}

export async function deletePerson(env: Db, treeId: string, personId: string) {
  await requirePerson(env, treeId, personId)
  await env.DB.batch([
    env.DB.prepare('DELETE FROM gen_names WHERE person_id = ?').bind(personId),
    env.DB.prepare('DELETE FROM gen_events WHERE person_id = ?').bind(personId),
    env.DB.prepare('DELETE FROM gen_evidence WHERE subject_id = ?').bind(personId),
    env.DB.prepare('DELETE FROM gen_evidence WHERE subject_id IN (SELECT id FROM gen_edges WHERE tree_id = ? AND (from_id = ? OR to_id = ?))').bind(treeId, personId, personId),
    env.DB.prepare('DELETE FROM gen_conflicts WHERE tree_id = ? AND (person_id = ? OR other_id = ?)').bind(treeId, personId, personId),
    env.DB.prepare('DELETE FROM gen_edges WHERE tree_id = ? AND (from_id = ? OR to_id = ?)').bind(treeId, personId, personId),
    env.DB.prepare('DELETE FROM gen_jobs WHERE person_id = ?').bind(personId),
    env.DB.prepare('DELETE FROM gen_match_queue WHERE person_a = ? OR person_b = ?').bind(personId, personId),
    env.DB.prepare('DELETE FROM gen_persons WHERE id = ?').bind(personId),
    env.DB.prepare('UPDATE gen_trees SET root_person_id = NULL WHERE id = ? AND root_person_id = ?').bind(treeId, personId),
  ])
}

export async function setKnownFor(env: Db, personId: string, text: string | null) {
  const row = await env.DB.prepare('SELECT id FROM gen_persons WHERE id = ?').bind(personId).first<{ id: string }>()
  if (!row) throw new HttpError(404, 'Not found.')
  await env.DB.prepare('UPDATE gen_persons SET known_for = ?, updated_at = ? WHERE id = ?').bind(redactContact(text)?.slice(0, 600) ?? null, Date.now(), personId).run()
}

export async function findOrCreatePlace(env: Db, fields: PlaceFields & Record<string, unknown>) {
  const place = cityLevelPlace(fields)
  if (!place.city && !place.county && !place.state && !place.country) return null
  const existing = await env.DB.prepare('SELECT id FROM gen_places WHERE IFNULL(city, \'\') = ? AND IFNULL(county, \'\') = ? AND IFNULL(state, \'\') = ? AND IFNULL(country, \'\') = ?')
    .bind(place.city ?? '', place.county ?? '', place.state ?? '', place.country ?? '').first<{ id: string }>()
  if (existing) return existing.id
  const id = newId('pl')
  await env.DB.prepare('INSERT INTO gen_places (id, city, county, state, country, lat, lon, geonames_id) VALUES (?, ?, ?, ?, ?, NULL, NULL, NULL)')
    .bind(id, place.city, place.county, place.state, place.country).run()
  return id
}

export async function setPlaceCoordinates(env: Db, placeId: string, lat: number, lon: number, geonamesId: number | null) {
  await env.DB.prepare('UPDATE gen_places SET lat = ?, lon = ?, geonames_id = ? WHERE id = ?').bind(lat, lon, geonamesId, placeId).run()
}

export type SourceInput = { provider: SourceProvider; externalId?: string | null; url?: string | null; title?: string | null; citation?: string | null; rawKey?: string | null }

export async function addSource(env: Db, input: SourceInput) {
  if (input.externalId) {
    const existing = await env.DB.prepare('SELECT id FROM gen_sources WHERE provider = ? AND external_id = ?').bind(input.provider, input.externalId).first<{ id: string }>()
    if (existing) return existing.id
  }
  const id = newId('src')
  await env.DB.prepare('INSERT INTO gen_sources (id, provider, external_id, url, title, citation, retrieved_at, raw_key) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, input.provider, input.externalId ?? null, input.url ?? null, clean(input.title, 300), clean(input.citation, 1000), Date.now(), input.rawKey ?? null).run()
  return id
}

export type EventInput = { kind: EventKind; year?: number | null; dateText?: string | null; place?: PlaceFields | null; detail?: string | null; sourceId?: string | null }


/** Adds an event for anyone, living or deceased. Places are kept at city level (findOrCreatePlace). */
export async function addEvent(env: Db, treeId: string, personId: string, input: EventInput, currentYear = currentYearNow()) {
  const person = await requirePerson(env, treeId, personId)
  const livingNow = person.living === 1 && input.kind !== 'death' && person.death_year == null
  if (livingNow && input.kind === 'residence') return null
  const placeId = input.place ? await findOrCreatePlace(env, input.place) : null
  const id = newId('ev')
  const dateText = livingNow ? redactFullDates(clean(input.dateText, 40)) : clean(input.dateText, 40)
  await env.DB.prepare('INSERT INTO gen_events (id, person_id, kind, year, date_text, place_id, detail, source_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, personId, input.kind, input.year ?? null, livingNow && input.kind === 'birth' ? null : dateText, placeId, clean(input.detail, 400), input.sourceId ?? null).run()
  if (input.kind === 'death' && input.year != null && person.death_year == null) await env.DB.prepare('UPDATE gen_persons SET death_year = ? WHERE id = ?').bind(input.year, personId).run()
  if (input.kind === 'birth' && input.year != null && person.birth_year == null) await env.DB.prepare('UPDATE gen_persons SET birth_year = ? WHERE id = ?').bind(input.year, personId).run()
  await refreshLiving(env, personId, currentYear)
  return id
}

export async function deleteEvent(env: Db, treeId: string, eventId: string, currentYear = currentYearNow()) {
  const row = await env.DB.prepare('SELECT e.person_id FROM gen_events e JOIN gen_persons p ON p.id = e.person_id WHERE e.id = ? AND p.tree_id = ?').bind(eventId, treeId).first<{ person_id: string }>()
  if (!row) throw new HttpError(404, 'Not found.')
  await env.DB.prepare('DELETE FROM gen_events WHERE id = ?').bind(eventId).run()
  await refreshLiving(env, row.person_id, currentYear)
}

export async function addEvidence(env: Db, input: Omit<Evidence, 'id'>) {
  const id = newId('evd')
  const living = await env.DB.prepare('SELECT living FROM gen_persons WHERE id = ?').bind(input.subjectId).first<{ living: number }>()
  const value = redactContact(input.value.replace(/\s+/g, ' ').trim())
  await env.DB.prepare('INSERT INTO gen_evidence (id, subject_id, field, value, source_id, weight, span_start, span_end) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, input.subjectId, input.field.slice(0, 40), (living?.living === 1 ? redactFullDates(value) : value).slice(0, 500), input.sourceId, input.weight, input.spanStart, input.spanEnd).run()
  return id
}

export type RecordInput = { path: Extract<SourceProvider, 'bridge' | 'openai' | 'gemini' | 'brave'>; url: string; host: string; publisher: string; sourceType: string; title?: string | null; publishedYear?: number | null; excerpt?: string | null }

/** A web record found by the ChatGPT bridge or a server search engine (already through the source policy); one row per link. */
export async function addRecord(env: Db, input: RecordInput) {
  const existing = await env.DB.prepare('SELECT id FROM gen_records WHERE url = ?').bind(input.url).first<{ id: string }>()
  if (existing) return existing.id
  const id = newId('rec')
  await env.DB.prepare('INSERT INTO gen_records (id, path, url, host, publisher, source_type, title, published_year, excerpt, retrieved_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, input.path, input.url.slice(0, 600), input.host.slice(0, 120), input.publisher.slice(0, 120), input.sourceType.slice(0, 30), clean(input.title, 300), input.publishedYear ?? null, clean(input.excerpt, 300), Date.now()).run()
  return id
}

export type ConflictInput = { personId: string; otherId?: string | null; field: string; values: string[]; evidence: { sourceId: string; value: string }[] }

/** Opens a review item for a conflict (two fathers, birth years 6+ apart, a death before a survivor listing); never overwrites. */
export async function addConflict(env: Db, treeId: string, input: ConflictInput) {
  const values = input.values.map(value => clean(value, 120)).filter((value): value is string => !!value)
  const open = await env.DB.prepare("SELECT id, detail FROM gen_conflicts WHERE tree_id = ? AND person_id = ? AND field = ? AND IFNULL(other_id, '') = ? AND status = 'open'").bind(treeId, input.personId, input.field, input.otherId ?? '').first<{ id: string; detail: string }>()
  const evidence = input.evidence.slice(0, 12).map(item => ({ sourceId: item.sourceId, value: clean(item.value, 300) ?? '' }))
  if (open) {
    const merged = toConflict({ id: open.id, person_id: input.personId, other_id: input.otherId ?? null, field: input.field, detail: open.detail, created_at: 0 })
    const detail = { values: [...new Set([...merged.values, ...values])].slice(0, 6), evidence: [...merged.evidence, ...evidence].slice(0, 12) }
    await env.DB.prepare('UPDATE gen_conflicts SET detail = ? WHERE id = ?').bind(JSON.stringify(detail), open.id).run()
    return open.id
  }
  const id = newId('cf')
  await env.DB.prepare("INSERT INTO gen_conflicts (id, tree_id, person_id, other_id, field, detail, status, created_at) VALUES (?, ?, ?, ?, ?, ?, 'open', ?)")
    .bind(id, treeId, input.personId, input.otherId ?? null, clean(input.field, 40) ?? 'fact', JSON.stringify({ values, evidence }), Date.now()).run()
  return id
}

export async function resolveConflict(env: Db, treeId: string, conflictId: string, status: 'resolved' | 'dismissed') {
  const result = await env.DB.prepare("UPDATE gen_conflicts SET status = ? WHERE id = ? AND tree_id = ? AND status = 'open'").bind(status, conflictId, treeId).run()
  if (!result.meta.changes) throw new HttpError(404, 'Not found.')
}

export async function treeEdges(env: Db, treeId: string) {
  const { results } = await env.DB.prepare('SELECT * FROM gen_edges WHERE tree_id = ?').bind(treeId).all<EdgeRow>()
  return results.map(toEdge)
}

export async function insertEdge(env: Db, treeId: string, fromId: string, toId: string, kind: EdgeKind, confidence: number, status: EdgeStatus) {
  const existing = await env.DB.prepare('SELECT id FROM gen_edges WHERE tree_id = ? AND kind = ? AND ((from_id = ? AND to_id = ?) OR (? = \'spouse_of\' AND from_id = ? AND to_id = ?))')
    .bind(treeId, kind, fromId, toId, kind, toId, fromId).first<{ id: string }>()
  if (existing) {
    await env.DB.prepare('UPDATE gen_edges SET confidence = MAX(confidence, ?), status = CASE WHEN status = \'confirmed\' THEN status ELSE ? END WHERE id = ?').bind(confidence, status, existing.id).run()
    return existing.id
  }
  const id = newId('ed')
  await env.DB.prepare('INSERT INTO gen_edges (id, tree_id, from_id, to_id, kind, confidence, status, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)')
    .bind(id, treeId, fromId, toId, kind, confidence, status, Date.now()).run()
  return id
}

export async function setEdgeStatus(env: Db, treeId: string, edgeId: string, status: EdgeStatus) {
  const result = await env.DB.prepare('UPDATE gen_edges SET status = ? WHERE id = ? AND tree_id = ?').bind(status, edgeId, treeId).run()
  if (!result.meta.changes) throw new HttpError(404, 'Not found.')
}

export async function deleteEdge(env: Db, treeId: string, edgeId: string) {
  const result = await env.DB.prepare('DELETE FROM gen_edges WHERE id = ? AND tree_id = ?').bind(edgeId, treeId).run()
  if (!result.meta.changes) throw new HttpError(404, 'Not found.')
  await env.DB.prepare('DELETE FROM gen_evidence WHERE subject_id = ?').bind(edgeId).run()
}

export async function treePersons(env: Db, treeId: string) {
  const [persons, names] = await Promise.all([
    env.DB.prepare('SELECT * FROM gen_persons WHERE tree_id = ?').bind(treeId).all<PersonRow>(),
    env.DB.prepare('SELECT n.* FROM gen_names n JOIN gen_persons p ON p.id = n.person_id WHERE p.tree_id = ?').bind(treeId).all<NameRow>(),
  ])
  const byPerson = new Map<string, PersonName[]>()
  for (const row of names.results) {
    const list = byPerson.get(row.person_id) ?? []
    list.push(toName(row))
    byPerson.set(row.person_id, list)
  }
  const order: Record<NameKind, number> = { birth: 0, married: 1, alias: 2 }
  return persons.results.map(row => toPerson(row, (byPerson.get(row.id) ?? []).sort((a, b) => order[a.kind] - order[b.kind])))
}

export async function treeSnapshot(env: Db, tree: Tree, bridge: BridgeStatus | null = null, currentYear = currentYearNow()): Promise<TreeSnapshot> {
  const id = tree.id
  const personIds = 'SELECT id FROM gen_persons WHERE tree_id = ?'
  const subjects = 'SELECT id FROM gen_persons WHERE tree_id = ? UNION SELECT id FROM gen_edges WHERE tree_id = ?'
  const [allPersons, edges, events, places, sources, records, evidence, matches, jobs, conflicts, personJobs] = await Promise.all([
    treePersons(env, id),
    treeEdges(env, id),
    env.DB.prepare(`SELECT * FROM gen_events WHERE person_id IN (${personIds}) ORDER BY year`).bind(id).all<EventRow>(),
    env.DB.prepare(`SELECT DISTINCT pl.* FROM gen_places pl JOIN gen_events e ON e.place_id = pl.id WHERE e.person_id IN (${personIds})`).bind(id).all<PlaceRow>(),
    env.DB.prepare(`SELECT DISTINCT s.id, s.provider, s.external_id, s.url, s.title, s.citation, s.retrieved_at FROM gen_sources s WHERE s.id IN (SELECT source_id FROM gen_events WHERE person_id IN (${personIds}) UNION SELECT source_id FROM gen_evidence WHERE subject_id IN (${subjects}))`).bind(id, id, id).all<SourceRow>(),
    env.DB.prepare(`SELECT DISTINCT r.* FROM gen_records r WHERE r.id IN (SELECT source_id FROM gen_evidence WHERE subject_id IN (${subjects}))`).bind(id, id).all<RecordRow>(),
    env.DB.prepare(`SELECT * FROM gen_evidence WHERE subject_id IN (${subjects})`).bind(id, id).all<EvidenceRow>(),
    env.DB.prepare('SELECT * FROM gen_match_queue WHERE tree_id = ? AND status = \'open\' ORDER BY score DESC LIMIT 200').bind(id).all<MatchRow>(),
    env.DB.prepare('SELECT status, COUNT(*) AS n FROM gen_jobs WHERE tree_id = ? GROUP BY status').bind(id).all<{ status: string; n: number }>(),
    env.DB.prepare("SELECT id, person_id, other_id, field, detail, created_at FROM gen_conflicts WHERE tree_id = ? AND status = 'open' ORDER BY created_at DESC LIMIT 200").bind(id).all<ConflictRow>(),
    env.DB.prepare('SELECT person_id, kind, status FROM gen_jobs WHERE tree_id = ?').bind(id).all<{ person_id: string; kind: string; status: string }>(),
  ])
  const jobCounts = { queued: 0, running: 0, done: 0, failed: 0, waiting: 0 }
  for (const row of jobs.results) if (row.status in jobCounts) jobCounts[row.status as keyof typeof jobCounts] = Number(row.n)
  const live = edges.filter(edge => edge.status !== 'rejected')
  const byId = new Map(allPersons.map(person => [person.id, person]))
  const minors = new Set(allPersons.filter(person => possibleMinor(person, live.filter(edge => edge.kind === 'parent_of' && edge.toId === person.id).map(edge => byId.get(edge.fromId)?.birthYear), currentYear)).map(person => person.id))
  const livingIds = new Set(allPersons.filter(person => person.living).map(person => person.id))
  const persons = allPersons.map(person => minors.has(person.id) ? { ...person, birthYear: null, birthYearEst: false, knownFor: null, photoKey: null, possibleMinor: true } : person)
  const keptEvents = events.results.map(toEvent).filter(event => !minors.has(event.personId) && !(livingIds.has(event.personId) && event.kind === 'residence')).map(event => livingIds.has(event.personId) && event.kind === 'birth' ? { ...event, dateText: null } : event)
  const keptEvidence = evidence.results.map(toEvidence).filter(item => !minors.has(item.subjectId))
  const jobsByPerson = new Map<string, { kind: string; status: string }[]>()
  for (const row of personJobs.results) jobsByPerson.set(row.person_id, [...(jobsByPerson.get(row.person_id) ?? []), row])
  const sourceCount = new Map<string, Set<string>>()
  for (const item of evidence.results) sourceCount.set(item.subject_id, (sourceCount.get(item.subject_id) ?? new Set()).add(item.source_id))
  const research: Record<string, PersonResearch> = {}
  for (const person of persons) research[person.id] = researchStatus(jobsByPerson.get(person.id) ?? [], sourceCount.get(person.id)?.size ?? 0)
  return {
    tree,
    persons,
    edges: live,
    events: keptEvents,
    places: places.results.map(toPlace),
    sources: [...sources.results.map(toSource), ...records.results.map(toRecord)],
    evidence: keptEvidence,
    matches: matches.results.map(toMatch),
    jobs: jobCounts,
    conflicts: conflicts.results.map(toConflict),
    research,
    bridge,
  }
}
