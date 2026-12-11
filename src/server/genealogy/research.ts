import type { Env } from '../env.js'
import { currentYearNow } from '../../lib/genealogy/living.js'
import { foldName, isNameCandidate } from '../../lib/genealogy/phonetics.js'
import type { EdgeKind, EventKind, Sex } from '../../lib/genealogy/types.js'
import { backoffAfter, enqueueFollowUp, enqueueResearch, MAX_ATTEMPTS, researchable, type JobKind } from './jobs.js'
import { RateLimited } from './limiter.js'
import { extractNotice, type CleanExtraction } from './extract.js'
import { summarize } from './summaries.js'
import type { JsonModel } from './model.js'
import type { PlaceFields } from '../../lib/genealogy/living.js'
import { addEvent, addEvidence, addSource, createPerson, insertEdge, setKnownFor, setPlaceCoordinates } from './store.js'
import { validateLink } from './merge.js'
import { rawKey, sha256, type SourceContext } from './sources/http.js'
import { getPeople, getRelatives, searchPerson, WIKITREE_PAGE, type WikiTreePerson, type WikiTreeQuery } from './sources/wikitree.js'
import { buildQuery, pageText, searchNewspapers, textWindow, type LocTemplate } from './sources/locgov.js'
import { findNotable } from './sources/wikidata.js'
import { geocode } from './sources/geonames.js'

type Db = Pick<Env, 'DB'>

export type ResearchDeps = {
  context: SourceContext
  model?: JsonModel | null
  geonamesUser?: string
  now?: () => number
  currentYear?: number
}

type JobRow = { id: string; tree_id: string; person_id: string; kind: string; attempts: number }
type PersonFacts = { id: string; treeId: string; sex: Sex; birthYear: number | null; deathYear: number | null; living: boolean; given: string | null; middle: string | null; surname: string | null; marriedSurname: string | null }

export const JOBS_PER_ALARM = 20
const HITS_PER_QUERY = 3
export const CRAWL_LIMIT = 3000

async function facts(env: Db, personId: string): Promise<PersonFacts | null> {
  const row = await env.DB.prepare('SELECT id, tree_id, sex, birth_year, death_year, living FROM gen_persons WHERE id = ?').bind(personId).first<{ id: string; tree_id: string; sex: Sex; birth_year: number | null; death_year: number | null; living: number }>()
  if (!row) return null
  const { results } = await env.DB.prepare('SELECT kind, given, middle, surname FROM gen_names WHERE person_id = ?').bind(personId).all<{ kind: string; given: string | null; middle: string | null; surname: string | null }>()
  const birth = results.find(name => name.kind === 'birth') ?? results[0]
  const married = results.find(name => name.kind === 'married')
  return { id: row.id, treeId: row.tree_id, sex: row.sex, birthYear: row.birth_year, deathYear: row.death_year, living: row.living === 1, given: birth?.given ?? null, middle: birth?.middle ?? null, surname: birth?.surname ?? null, marriedSurname: married?.surname ?? null }
}

async function linkedKey(env: Db, personId: string) {
  const row = await env.DB.prepare('SELECT s.external_id FROM gen_evidence e JOIN gen_sources s ON s.id = e.source_id WHERE e.subject_id = ? AND e.field = \'profile\' AND s.provider = \'wikitree\' LIMIT 1').bind(personId).first<{ external_id: string }>()
  return row?.external_id ?? null
}

async function personForKey(env: Db, treeId: string, key: string) {
  const row = await env.DB.prepare('SELECT e.subject_id FROM gen_evidence e JOIN gen_sources s ON s.id = e.source_id JOIN gen_persons p ON p.id = e.subject_id WHERE p.tree_id = ? AND e.field = \'profile\' AND s.provider = \'wikitree\' AND s.external_id = ? LIMIT 1').bind(treeId, key).first<{ subject_id: string }>()
  return row?.subject_id ?? null
}

async function hasEvent(env: Db, personId: string, kind: EventKind, sourceId: string) {
  return !!(await env.DB.prepare('SELECT id FROM gen_events WHERE person_id = ? AND kind = ? AND source_id = ?').bind(personId, kind, sourceId).first())
}

async function queueGeocode(env: Db, deps: ResearchDeps, person: PersonFacts) {
  if (!deps.geonamesUser) return
  const { results } = await env.DB.prepare('SELECT DISTINCT pl.id FROM gen_events e JOIN gen_places pl ON pl.id = e.place_id WHERE e.person_id = ? AND pl.lat IS NULL').bind(person.id).all<{ id: string }>()
  for (const row of results) await enqueueFollowUp(env, person.treeId, person.id, 'geocode', row.id, deps.now?.(), deps.currentYear)
}

/** Records a WikiTree profile against a tree person: the link, and birth and death with their places (city level). */
async function applyProfile(env: Db, deps: ResearchDeps, person: PersonFacts, profile: WikiTreePerson) {
  const currentYear = deps.currentYear ?? currentYearNow()
  if (!profile.key) return
  const sourceId = await addSource(env, { provider: 'wikitree', externalId: profile.key, url: profile.url, title: `WikiTree profile ${profile.key}`, citation: 'WikiTree, the free family tree' })
  const already = await env.DB.prepare('SELECT id FROM gen_evidence WHERE subject_id = ? AND field = \'profile\' AND source_id = ?').bind(person.id, sourceId).first()
  if (!already) await addEvidence(env, { subjectId: person.id, field: 'profile', value: profile.key, sourceId, weight: 1, spanStart: null, spanEnd: null })
  if (profile.birthYear != null && !(await hasEvent(env, person.id, 'birth', sourceId))) {
    await addEvent(env, person.treeId, person.id, { kind: 'birth', year: profile.birthYear, dateText: profile.birthDate, place: profile.birthPlace as PlaceFields | null, sourceId }, currentYear)
    await addEvidence(env, { subjectId: person.id, field: 'birth', value: [profile.birthDate, placeText(profile.birthPlace)].filter(Boolean).join(', '), sourceId, weight: 1, spanStart: null, spanEnd: null })
  }
  if (profile.deathYear != null && !(await hasEvent(env, person.id, 'death', sourceId))) {
    await addEvent(env, person.treeId, person.id, { kind: 'death', year: profile.deathYear, dateText: profile.deathDate, place: profile.deathPlace as PlaceFields | null, sourceId }, currentYear)
    await addEvidence(env, { subjectId: person.id, field: 'death', value: [profile.deathDate, placeText(profile.deathPlace)].filter(Boolean).join(', '), sourceId, weight: 1, spanStart: null, spanEnd: null })
  }
}

const placeText = (place: WikiTreePerson['birthPlace']) => place ? [place.city, place.county, place.state, place.country].filter(Boolean).join(', ') : null

function profileMatches(person: PersonFacts, profile: WikiTreePerson) {
  if (!profile.surname || !person.surname || !(isNameCandidate(profile.surname, person.surname) || (person.marriedSurname && profile.marriedSurname && isNameCandidate(profile.marriedSurname, person.marriedSurname)))) return false
  if (person.given && profile.given && foldName(person.given) !== foldName(profile.given) && !isNameCandidate(person.given, profile.given)) return false
  if (person.sex !== 'U' && profile.sex !== 'U' && person.sex !== profile.sex) return false
  if (person.birthYear != null && profile.birthYear != null && Math.abs(person.birthYear - profile.birthYear) > 2) return false
  if (person.deathYear != null && profile.deathYear != null && Math.abs(person.deathYear - profile.deathYear) > 1) return false
  return person.birthYear != null || person.deathYear != null
}

async function wikitreePerson(env: Db, deps: ResearchDeps, person: PersonFacts) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const key = await linkedKey(env, person.id)
  let profile: WikiTreePerson | undefined
  if (key) profile = (await getPeople(deps.context, [key])).people[0]
  else {
    for (const surname of [person.surname, person.marriedSurname]) {
      if (!surname || profile) continue
      const people = await searchProfiles(deps, { lastName: surname, firstName: person.given, birthYear: person.birthYear, deathYear: person.deathYear, yearSpread: 2 }, { pages: 2, living: person.living })
      const matches = people.filter(candidate => profileMatches(person, candidate))
      const dated = matches.filter(candidate => candidate.birthYear != null || candidate.deathYear != null)
      if (matches.length === 1) profile = matches[0]
      else if (dated.length === 1) profile = dated[0]
    }
  }
  if (!profile) return 'no matching public profile'
  await applyProfile(env, deps, person, profile)
  const name = [person.given, person.surname].filter(Boolean).join(' ')
  const notable = await findNotable(deps.context, name, profile.birthYear ?? person.birthYear, profile.deathYear ?? person.deathYear)
  if (notable.match?.description) {
    const sourceId = await addSource(env, { provider: 'wikidata', externalId: notable.match.qid, url: `https://www.wikidata.org/wiki/${notable.match.qid}`, title: notable.match.label, citation: 'Wikidata', rawKey: notable.rawKey })
    const known = await env.DB.prepare('SELECT id FROM gen_evidence WHERE subject_id = ? AND source_id = ?').bind(person.id, sourceId).first()
    if (!known) await addEvidence(env, { subjectId: person.id, field: 'notable', value: notable.match.description, sourceId, weight: 1, spanStart: null, spanEnd: null })
  }
  const after = await facts(env, person.id)
  if (after) {
    await enqueueResearch(env, person.treeId, person.id, ['wikitree-relatives'], deps.now?.(), currentYear)
    await enqueueFollowUp(env, person.treeId, person.id, 'summarize', null, deps.now?.(), currentYear)
    await queueGeocode(env, deps, after)
  }
  return 'linked'
}

async function relativesOf(env: Db, treeId: string, personId: string) {
  const { results } = await env.DB.prepare('SELECT from_id, to_id, kind FROM gen_edges WHERE tree_id = ? AND status <> \'rejected\' AND (from_id = ? OR to_id = ?)').bind(treeId, personId, personId).all<{ from_id: string; to_id: string; kind: EdgeKind }>()
  return {
    parents: results.filter(edge => edge.kind === 'parent_of' && edge.to_id === personId).map(edge => edge.from_id),
    children: results.filter(edge => edge.kind === 'parent_of' && edge.from_id === personId).map(edge => edge.to_id),
    spouses: results.filter(edge => edge.kind === 'spouse_of').map(edge => edge.from_id === personId ? edge.to_id : edge.from_id),
  }
}

async function findByName(env: Db, ids: string[], name: { given: string | null; surname: string | null }) {
  for (const id of ids) {
    const other = await facts(env, id)
    if (!other) continue
    const surnameOk = !name.surname || !other.surname || isNameCandidate(name.surname, other.surname) || (!!other.marriedSurname && isNameCandidate(name.surname, other.marriedSurname))
    const givenOk = !name.given || !other.given || foldName(name.given) === foldName(other.given) || isNameCandidate(name.given, other.given)
    if (surnameOk && givenOk && (name.given || name.surname)) return other
  }
  return null
}

/**
 * Adds a relative found by a source, living or deceased, with the years the source gives. Links are candidate (dashed)
 * until the admin confirms them, and a link that breaks a rule is skipped rather than saved.
 */
async function addRelative(env: Db, deps: ResearchDeps, treeId: string, anchorId: string, relation: 'parent' | 'spouse' | 'child', found: { given: string | null; middle: string | null; surname: string | null; marriedSurname?: string | null; sex: Sex; birthYear: number | null; deathYear: number | null; living: boolean }, confidence: number) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const names = [{ kind: 'birth' as const, given: found.given, middle: found.middle, surname: found.surname }, ...(found.marriedSurname ? [{ kind: 'married' as const, given: found.given, middle: found.middle, surname: found.marriedSurname }] : [])]
  const id = await createPerson(env, treeId, { sex: found.sex, birthYear: found.birthYear, deathYear: found.deathYear, status: 'candidate', names }, currentYear)
  const [from, to, kind]: [string, string, EdgeKind] = relation === 'parent' ? [id, anchorId, 'parent_of'] : relation === 'child' ? [anchorId, id, 'parent_of'] : [anchorId, id, 'spouse_of']
  try {
    await validateLink(env, treeId, kind as 'parent_of' | 'spouse_of', from, to)
  } catch {
    await env.DB.batch([env.DB.prepare('DELETE FROM gen_names WHERE person_id = ?').bind(id), env.DB.prepare('DELETE FROM gen_persons WHERE id = ?').bind(id)])
    return null
  }
  await insertEdge(env, treeId, from, to, kind, confidence, 'candidate')
  return id
}

async function wikitreeRelatives(env: Db, deps: ResearchDeps, person: PersonFacts) {
  const currentYear = deps.currentYear ?? currentYearNow()
  let key = await linkedKey(env, person.id)
  if (!key) {
    await wikitreePerson(env, deps, person)
    key = await linkedKey(env, person.id)
  }
  if (!key) return 'no linked profile'
  const found = await getRelatives(deps.context, key)
  const size = await env.DB.prepare('SELECT COUNT(*) AS n FROM gen_persons WHERE tree_id = ?').bind(person.treeId).first<{ n: number }>()
  const crawl = Number(size?.n ?? 0) < CRAWL_LIMIT
  let added = 0
  const groups: ['parent' | 'spouse' | 'child', WikiTreePerson[]][] = [['parent', found.parents], ['spouse', found.spouses], ['child', found.children]]
  for (const [relation, list] of groups) {
    for (const profile of list) {
      if (!profile.key) continue
      const linked = await personForKey(env, person.treeId, profile.key)
      const current = await relativesOf(env, person.treeId, person.id)
      const pool = relation === 'parent' ? current.parents : relation === 'child' ? current.children : current.spouses
      if (linked && pool.includes(linked)) {
        await crossConfirm(env, person.treeId, person.id, linked, relation)
        continue
      }
      const existing = linked ? await facts(env, linked) : await findByName(env, pool, profile)
      let id = existing?.id ?? null
      if (!id) {
        id = await addRelative(env, deps, person.treeId, person.id, relation, profile, 0.85)
        if (!id) continue
        added++
      } else if (linked && !pool.includes(linked)) {
        const [from, to, kind]: [string, string, EdgeKind] = relation === 'parent' ? [linked, person.id, 'parent_of'] : relation === 'child' ? [person.id, linked, 'parent_of'] : [person.id, linked, 'spouse_of']
        try { await validateLink(env, person.treeId, kind as 'parent_of' | 'spouse_of', from, to); await insertEdge(env, person.treeId, from, to, kind, 0.85, 'candidate') } catch { continue }
      }
      const target = await facts(env, id)
      if (!target) continue
      await applyProfile(env, deps, target, profile)
      if (crawl) await enqueueResearch(env, person.treeId, id, undefined, deps.now?.(), currentYear)
    }
  }
  return `${added} relatives added`
}

/**
 * A link both people's own profiles agree on: found from one side, then listed again when the other person was
 * researched on their own. The link becomes confirmed, and so do both people.
 */
async function crossConfirm(env: Db, treeId: string, personId: string, otherId: string, relation: 'parent' | 'spouse' | 'child') {
  const [from, to] = relation === 'parent' ? [otherId, personId] : [personId, otherId]
  const kind = relation === 'spouse' ? 'spouse_of' : 'parent_of'
  const result = await env.DB.prepare('UPDATE gen_edges SET status = \'confirmed\', confidence = MAX(confidence, 0.95) WHERE tree_id = ? AND kind = ? AND status = \'candidate\' AND ((from_id = ? AND to_id = ?) OR (? = \'spouse_of\' AND from_id = ? AND to_id = ?))')
    .bind(treeId, kind, from, to, kind, to, from).run()
  if (result.meta.changes) await env.DB.prepare('UPDATE gen_persons SET status = \'confirmed\' WHERE tree_id = ? AND id IN (?, ?) AND status = \'candidate\'').bind(treeId, personId, otherId).run()
}

function locTemplates(kind: JobKind): LocTemplate[] {
  return kind === 'locgov-obituary' ? ['obituary', 'married-woman'] : kind === 'locgov-marriage' ? ['marriage'] : ['mentions']
}

async function deathState(env: Db, personId: string) {
  const row = await env.DB.prepare('SELECT pl.state, pl.country FROM gen_events e JOIN gen_places pl ON pl.id = e.place_id WHERE e.person_id = ? AND e.kind IN (\'death\', \'burial\', \'residence\') ORDER BY e.kind = \'death\' DESC LIMIT 1').bind(personId).first<{ state: string | null; country: string | null }>()
  return row && (!row.country || /united states/i.test(row.country)) ? row.state : null
}

async function locgov(env: Db, deps: ResearchDeps, person: PersonFacts, kind: JobKind) {
  const currentYear = deps.currentYear ?? currentYearNow()
  if (!person.surname) return 'no surname'
  const state = await deathState(env, person.id)
  const spouses = (await relativesOf(env, person.treeId, person.id)).spouses
  const husband = person.sex === 'F' && spouses.length ? await facts(env, spouses[0]) : null
  const surnames = [...new Set([person.surname, person.marriedSurname].filter((value): value is string => !!value))]
  let saved = 0
  for (const surname of surnames) {
    for (const template of locTemplates(kind)) {
      const query = buildQuery(template, { given: person.given, surname, birthYear: person.birthYear, deathYear: person.deathYear, state, husbandGiven: template === 'married-woman' ? husband?.given ?? null : null })
      if (!query) continue
      const { hits } = await searchNewspapers(deps.context, query)
      for (const hit of hits.slice(0, HITS_PER_QUERY)) {
        const citation = [hit.paper, hit.date].filter(Boolean).join(', ')
        const sourceId = await addSource(env, { provider: 'locgov', externalId: hit.id, url: hit.url, title: hit.title, citation })
        const known = await env.DB.prepare('SELECT id FROM gen_evidence WHERE subject_id = ? AND source_id = ?').bind(person.id, sourceId).first()
        if (!known) {
          await addEvidence(env, { subjectId: person.id, field: template === 'marriage' ? 'marriage-notice' : template === 'mentions' ? 'mention' : 'obituary', value: `${hit.title}${hit.snippet ? `: ${hit.snippet.slice(0, 300)}` : ''}`, sourceId, weight: template === 'mentions' ? 0.25 : 0.5, spanStart: null, spanEnd: null })
          saved++
        }
        if (template !== 'obituary' && template !== 'married-woman') continue
        const extracted = await env.DB.prepare('SELECT id FROM gen_jobs WHERE person_id = ? AND kind = ?').bind(person.id, `extract:${sourceId}`).first()
        if (!extracted) await enqueueFollowUp(env, person.treeId, person.id, 'extract', sourceId, deps.now?.(), currentYear)
      }
    }
  }
  return `${saved} newspaper pages`
}

const RELATION_WORDS: [RegExp, 'parent' | 'spouse' | 'child' | null][] = [
  [/\b(son|daughter|child|children)\b/i, 'child'], [/\b(wife|husband|widow|widower|spouse)\b/i, 'spouse'], [/\b(mother|father|parent)\b/i, 'parent'],
]

function survivorRelation(label: string | null) {
  for (const [pattern, relation] of RELATION_WORDS) if (label && pattern.test(label)) return relation
  return null
}

function parseAge(value: string | undefined) {
  const age = Number(/\d{1,3}/.exec(value ?? '')?.[0])
  return Number.isFinite(age) && age > 0 && age < 115 ? age : null
}

/** Saves an extraction: the deceased person's facts with their spans, and names only for relatives. */
export async function applyExtraction(env: Db, deps: ResearchDeps, person: PersonFacts, sourceId: string, result: CleanExtraction) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const d = result.deceased
  const evidence = (field: string, item: { value: string; spanStart: number; spanEnd: number }) => addEvidence(env, { subjectId: person.id, field, value: item.value, sourceId, weight: 1, spanStart: item.spanStart, spanEnd: item.spanEnd })
  for (const key of ['deathDate', 'age', 'birthPlace', 'burialPlace', 'occupation', 'maidenName'] as const) { const item = d[key]; if (item) await evidence(key, item) }
  for (const item of d.military) await evidence('military', item)
  for (const item of d.organizations) await evidence('organization', item)
  const deathYear = /\b(1[6-9]\d\d|20\d\d)\b/.exec(d.deathDate?.value ?? '')?.[1]
  const year = deathYear ? Number(deathYear) : person.deathYear
  if (d.deathDate && !(await hasEvent(env, person.id, 'death', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'death', year, dateText: d.deathDate.value.slice(0, 40), sourceId }, currentYear)
  const age = parseAge(d.age?.value)
  if (d.birthPlace && !(await hasEvent(env, person.id, 'birth', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'birth', year: age && year ? year - age : null, place: placeFrom(d.birthPlace.value), sourceId }, currentYear)
  if (d.burialPlace && !(await hasEvent(env, person.id, 'burial', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'burial', year, place: placeFrom(d.burialPlace.value), sourceId }, currentYear)
  if (d.occupation && !(await hasEvent(env, person.id, 'occupation', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'occupation', detail: d.occupation.value.slice(0, 120), sourceId }, currentYear)
  for (const item of d.military.slice(0, 2)) await addEvent(env, person.treeId, person.id, { kind: 'military', detail: item.value.slice(0, 120), sourceId }, currentYear)
  let added = 0
  for (const relative of result.relatives) {
    const relation = relative.relation === 'survivor' ? survivorRelation(relative.label) : relative.relation === 'sibling' ? null : relative.relation
    const current = await relativesOf(env, person.treeId, person.id)
    const pool = relation === 'parent' ? current.parents : relation === 'child' ? current.children : relation === 'spouse' ? current.spouses : [...current.parents, ...current.children, ...current.spouses]
    const match = await findByName(env, pool, relative)
    if (match) {
      await addEvidence(env, { subjectId: match.id, field: 'named-in-notice', value: relative.name, sourceId, weight: 0.5, spanStart: relative.span.spanStart, spanEnd: relative.span.spanEnd })
      continue
    }
    if (!relation) continue
    const id = await addRelative(env, deps, person.treeId, person.id, relation, { given: relative.given, middle: relative.middle, surname: relative.surname, sex: 'U', birthYear: null, deathYear: null, living: true }, 0.5)
    if (id) {
      await addEvidence(env, { subjectId: id, field: 'named-in-notice', value: relative.name, sourceId, weight: 0.5, spanStart: relative.span.spanStart, spanEnd: relative.span.spanEnd })
      await enqueueResearch(env, person.treeId, id, undefined, deps.now?.(), currentYear)
      added++
    }
  }
  return added
}

function placeFrom(text: string): PlaceFields | null {
  const parts = text.replace(/^(in|at|near)\s+/i, '').split(',').map(part => part.trim()).filter(Boolean)
  if (!parts.length) return null
  return parts.length === 1 ? { city: parts[0] } : parts.length === 2 ? { city: parts[0], state: parts[1] } : { city: parts[0], state: parts[parts.length - 2], country: parts[parts.length - 1] }
}

async function extract(env: Db & Pick<Env, 'FILES'>, deps: ResearchDeps, person: PersonFacts, sourceId: string) {
  if (!deps.model) return 'skipped: no AI key'
  const source = await env.DB.prepare('SELECT external_id FROM gen_sources WHERE id = ? AND provider = \'locgov\'').bind(sourceId).first<{ external_id: string }>()
  if (!source?.external_id) return 'no page'
  const page = await pageText(deps.context, source.external_id)
  if (!page) return 'no text'
  const names = [[person.given, person.surname].filter(Boolean).join(' '), [person.given, person.marriedSurname].filter(Boolean).join(' '), person.surname ?? ''].filter(name => name.trim().length > 2)
  const window = textWindow(page.text, names)
  if (!window) return 'name not on page'
  const key = rawKey(await sha256(`${sourceId}:${window}`))
  await env.FILES.put(key, new TextEncoder().encode(window), { expirationTtl: 90 * 24 * 3600 })
  await env.DB.prepare('UPDATE gen_sources SET raw_key = ? WHERE id = ?').bind(key, sourceId).run()
  const result = await extractNotice(deps.model, window, { given: person.given, surname: person.surname ?? person.marriedSurname ?? '' })
  if (!result) return 'not about this person'
  const added = await applyExtraction(env, deps, person, sourceId, result)
  await enqueueFollowUp(env, person.treeId, person.id, 'summarize', null, deps.now?.(), deps.currentYear)
  await queueGeocode(env, deps, person)
  return `extracted; ${added} relatives`
}

async function summarizeJob(env: Db, deps: ResearchDeps, person: PersonFacts) {
  if (!deps.model) return 'skipped: no AI key'
  const { results } = await env.DB.prepare('SELECT source_id, field, value FROM gen_evidence WHERE subject_id = ? AND field <> \'profile\' ORDER BY weight DESC LIMIT 60').bind(person.id).all<{ source_id: string; field: string; value: string }>()
  const text = await summarize(deps.model, [person.given, person.middle, person.surname].filter(Boolean).join(' '), results.map(row => ({ sourceId: row.source_id, field: row.field, value: row.value })))
  if (!text) return 'nothing to say'
  const still = await facts(env, person.id)
  if (!still) return 'skipped: removed'
  await setKnownFor(env, person.id, text)
  return 'summarized'
}

async function geocodeJob(env: Db, deps: ResearchDeps, placeId: string) {
  const place = await env.DB.prepare('SELECT city, county, state, country, lat FROM gen_places WHERE id = ?').bind(placeId).first<{ city: string | null; county: string | null; state: string | null; country: string | null; lat: number | null }>()
  if (!place || place.lat != null) return 'already mapped'
  const hit = await geocode(deps.context, deps.geonamesUser, place)
  if (!hit) return 'not found'
  await setPlaceCoordinates(env, placeId, hit.lat, hit.lon, hit.geonamesId)
  return 'mapped'
}

/** Runs one job for a person still in the tree. */
export async function runJob(env: Db & Pick<Env, 'FILES'>, deps: ResearchDeps, job: JobRow) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const [kind, payload] = job.kind.split(':') as [JobKind, string | undefined]
  if (kind === 'geocode' && payload) return geocodeJob(env, deps, payload)
  if (!(await researchable(env, job.person_id, currentYear))) return 'skipped: removed'
  const person = await facts(env, job.person_id)
  if (!person) return 'skipped: removed'
  switch (kind) {
    case 'wikitree-person': return wikitreePerson(env, deps, person)
    case 'wikitree-relatives': return wikitreeRelatives(env, deps, person)
    case 'locgov-obituary': case 'locgov-marriage': case 'locgov-mentions': return locgov(env, deps, person, kind)
    case 'extract': return payload ? extract(env, deps, person, payload) : 'no source'
    case 'summarize': return summarizeJob(env, deps, person)
    default: return 'unknown kind'
  }
}

/**
 * Drains up to `limit` due jobs for a tree. Failures back off (30 s, 2 min, 10 min, 1 h, 6 h) and fail for good after
 * five attempts; a rate limit puts the job back without counting an attempt. Returns when the next job is due.
 */
export async function runDueJobs(env: Db & Pick<Env, 'FILES'>, deps: ResearchDeps, treeId: string, limit = JOBS_PER_ALARM, budgetMs = Infinity) {
  const clock = deps.now ?? Date.now
  const started = Date.now()
  await env.DB.prepare("UPDATE gen_jobs SET status = 'queued' WHERE tree_id = ? AND status = 'running'").bind(treeId).run()
  let ran = 0
  for (; ran < limit && Date.now() - started < budgetMs; ran++) {
    const now = clock()
    const job = await env.DB.prepare('SELECT id, tree_id, person_id, kind, attempts FROM gen_jobs WHERE tree_id = ? AND status = \'queued\' AND next_run_at <= ? ORDER BY kind NOT LIKE \'wikitree-%\', next_run_at, id LIMIT 1').bind(treeId, now).first<JobRow>()
    if (!job) break
    await env.DB.prepare('UPDATE gen_jobs SET status = \'running\' WHERE id = ?').bind(job.id).run()
    try {
      const note = await runJob(env, deps, job)
      await env.DB.prepare('UPDATE gen_jobs SET status = \'done\', last_error = ? WHERE id = ?').bind(note.slice(0, 200), job.id).run()
    } catch (error) {
      if (error instanceof RateLimited) {
        await env.DB.prepare('UPDATE gen_jobs SET status = \'queued\', next_run_at = ? WHERE id = ?').bind(now + error.waitMs, job.id).run()
        continue
      }
      const attempts = job.attempts + 1
      const message = error instanceof Error ? error.message.slice(0, 200) : 'failed'
      if (attempts >= MAX_ATTEMPTS) await env.DB.prepare('UPDATE gen_jobs SET status = \'failed\', attempts = ?, last_error = ? WHERE id = ?').bind(attempts, message, job.id).run()
      else await env.DB.prepare('UPDATE gen_jobs SET status = \'queued\', attempts = ?, next_run_at = ?, last_error = ? WHERE id = ?').bind(attempts, now + backoffAfter(attempts), message, job.id).run()
    }
  }
  const next = await env.DB.prepare('SELECT MIN(next_run_at) AS at FROM gen_jobs WHERE tree_id = ? AND status = \'queued\'').bind(treeId).first<{ at: number | null }>()
  return { ran, nextAt: next?.at ?? null }
}


/**
 * Adds WikiTree search matches (living or deceased) to a tree as candidates and queues research for them. Profiles
 * already in the tree are skipped.
 */
export async function seedFromWikiTree(env: Db, deps: ResearchDeps, treeId: string, query: { lastName: string; firstName?: string | null; birthYear?: number | null; yearRange?: number }) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const range = query.yearRange ?? 2
  const people = await searchProfiles(deps, { lastName: query.lastName, firstName: query.firstName, birthYear: query.birthYear ?? null, yearSpread: range }, { pages: 1, living: true })
  const wanted = people.filter(profile => profile.key && (query.birthYear == null || (profile.birthYear != null && Math.abs(profile.birthYear - query.birthYear) <= range))).slice(0, 25)
  const added: string[] = []
  for (const profile of wanted) {
    if (await personForKey(env, treeId, profile.key!)) continue
    const names = [{ kind: 'birth' as const, given: profile.given, middle: profile.middle, surname: profile.surname }, ...(profile.marriedSurname ? [{ kind: 'married' as const, given: profile.given, middle: profile.middle, surname: profile.marriedSurname }] : [])]
    const id = await createPerson(env, treeId, { sex: profile.sex, birthYear: profile.birthYear, deathYear: profile.deathYear, status: 'candidate', names }, currentYear)
    const person = await facts(env, id)
    if (!person) continue
    await applyProfile(env, deps, person, profile)
    await enqueueResearch(env, treeId, id, ['wikitree-relatives', 'locgov-obituary', 'locgov-marriage', 'locgov-mentions'], deps.now?.(), currentYear)
    await enqueueFollowUp(env, treeId, id, 'summarize', null, deps.now?.(), currentYear)
    added.push(id)
  }
  return { found: people.length, added }
}

export type OnlineMatch = { key: string; name: string; birthYear: number | null; deathYear: number | null; birthPlace: string | null; deathPlace: string | null; url: string | null; living: boolean; hidden: boolean }

/**
 * Every WikiTree profile for a name, not just the first page: up to `pages` pages of 100, plus one page asking for
 * living profiles (most living people are only found that way). Duplicates are dropped; the order is WikiTree's.
 */
export async function searchProfiles(deps: ResearchDeps, query: WikiTreeQuery, options: { pages?: number; living?: boolean } = {}) {
  const seen = new Map<string, WikiTreePerson>()
  const add = (people: WikiTreePerson[]) => { for (const profile of people) if (profile.key && !seen.has(profile.key)) seen.set(profile.key, profile) }
  const pages = Math.max(1, options.pages ?? 1)
  for (let page = 0; page < pages; page++) {
    const result = await searchPerson(deps.context, { ...query, limit: WIKITREE_PAGE, start: page * WIKITREE_PAGE })
    const before = seen.size
    add(result.people)
    if (result.refused || result.people.length < WIKITREE_PAGE || (page + 1) * WIKITREE_PAGE >= result.total || seen.size === before) break
  }
  if (options.living && query.deathYear == null) add((await searchPerson(deps.context, { lastName: query.lastName, firstName: query.firstName, limit: WIKITREE_PAGE, living: true })).people)
  return [...seen.values()]
}

const ONLINE_RESULTS = 500

/**
 * Looks a person up on WikiTree for the first search of a new tree: every living and deceased profile under the name
 * (several pages, living profiles asked for separately), the closest birth year first and an exact first name ahead of
 * a similar one. Profiles whose years are private stay in the list after the dated ones. Nothing is saved.
 */
export async function findOnline(deps: ResearchDeps, query: { lastName: string; firstName?: string | null; birthYear?: number | null; deathYear?: number | null; yearRange?: number }) {
  const range = query.yearRange ?? 5
  const people = await searchProfiles(deps, { lastName: query.lastName, firstName: query.firstName, birthYear: query.birthYear ?? null, deathYear: query.deathYear ?? null, yearSpread: range }, { pages: query.firstName ? 2 : 4, living: true })
  const near = (wanted: number | null | undefined, found: number | null, hidden: boolean) => wanted == null || (found == null ? hidden : Math.abs(found - wanted) <= range)
  const first = query.firstName ? foldName(query.firstName) : ''
  const rank = (profile: WikiTreePerson) => {
    const hidden = profile.birthYear == null && profile.deathYear == null
    const given = foldName(profile.given ?? '')
    const nameRank = !first ? 0 : given === first ? 0 : !given || given.startsWith(first) || first.startsWith(given) ? 1 : 2
    const yearRank = query.birthYear != null ? (profile.birthYear == null ? 999 : Math.abs(profile.birthYear - query.birthYear)) : query.deathYear != null ? (profile.deathYear == null ? 999 : Math.abs(profile.deathYear - query.deathYear)) : (hidden ? 99999 : 0)
    return { hidden, nameRank, yearRank, birth: profile.birthYear ?? 9999 }
  }
  return people
    .map(profile => ({ profile, ...rank(profile) }))
    .filter(({ profile, hidden }) => profile.key && near(query.birthYear, profile.birthYear, hidden || profile.living) && near(query.deathYear, profile.deathYear, hidden))
    .sort((a, b) => a.nameRank - b.nameRank || a.yearRank - b.yearRank || a.birth - b.birth)
    .slice(0, ONLINE_RESULTS)
    .map(({ profile, hidden }): OnlineMatch => {
      const given = profile.given ?? (query.firstName && profile.living ? query.firstName : null)
      return { key: profile.key!, name: [given, profile.middle, profile.surname ?? profile.marriedSurname ?? query.lastName].filter(Boolean).join(' ') + (profile.marriedSurname && profile.surname ? ` (${profile.marriedSurname})` : ''), birthYear: profile.birthYear, deathYear: profile.deathYear, birthPlace: placeText(profile.birthPlace), deathPlace: placeText(profile.deathPlace), url: profile.url, living: profile.living, hidden: hidden || !profile.given }
    })
}

/**
 * Starts a tree's home person from one WikiTree profile and queues their research, which then crawls every parent,
 * spouse and child outward (up to CRAWL_LIMIT people). Returns the new person's id, or null for a missing profile.
 */
export async function startFromProfile(env: Db, deps: ResearchDeps, treeId: string, key: string) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const profile = (await getPeople(deps.context, [key])).people[0]
  if (!profile?.key) return null
  const existing = await personForKey(env, treeId, profile.key)
  if (existing) return existing
  const names = [{ kind: 'birth' as const, given: profile.given, middle: profile.middle, surname: profile.surname }, ...(profile.marriedSurname ? [{ kind: 'married' as const, given: profile.given, middle: profile.middle, surname: profile.marriedSurname }] : [])]
  const id = await createPerson(env, treeId, { sex: profile.sex, birthYear: profile.birthYear, deathYear: profile.deathYear, status: 'confirmed', names }, currentYear)
  const person = await facts(env, id)
  if (!person) return null
  await applyProfile(env, deps, person, profile)
  await enqueueResearch(env, treeId, id, undefined, deps.now?.(), currentYear)
  await enqueueFollowUp(env, treeId, id, 'summarize', null, deps.now?.(), currentYear)
  return id
}
