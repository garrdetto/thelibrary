import type { Env } from '../env.js'
import { currentYearNow } from '../../lib/genealogy/living.js'
import { foldName, isNameCandidate } from '../../lib/genealogy/phonetics.js'
import type { EdgeKind, EventKind, Sex } from '../../lib/genealogy/types.js'
import { backoffAfter, enqueueFollowUp, enqueueResearch, MAX_ATTEMPTS, OUTCOME_NOTE_MAX, researchable, type JobKind } from './jobs.js'
import { Deferred } from './limiter.js'
import { extractNotice, type CleanExtraction } from './extract.js'
import { summarize } from './summaries.js'
import type { JsonModel } from './model.js'
import type { PlaceFields } from '../../lib/genealogy/living.js'
import { addEvent, addEvidence, addSource, createPerson, setKnownFor, setPlaceCoordinates } from './store.js'
import { confirmIfSupported, placeRelative, type FoundPerson } from './apply.js'
import { placementsFor, resolvePlaceholders } from './placement.js'
import type { BridgeRelationship } from '../../lib/genealogy/bridge-schema.js'
import { bridgePersonJob, resumeWaiting, webPersonJob, type JobOutcome, type PersonFacts } from './person-research.js'
import type { WebEngine } from './web-research.js'
import { redactContact } from '../../lib/genealogy/redact.js'
import { rawKey, sha256, type SourceContext } from './sources/http.js'
import { getPeople, getRelatives, searchAll, searchPerson, WIKITREE_LAST_SEARCHABLE_BIRTH_YEAR, type WikiTreePerson } from './sources/wikitree.js'
import { buildQuery, pageText, searchNewspapers, textWindow, type LocTemplate } from './sources/locgov.js'
import { findNotable } from './sources/wikidata.js'
import { geocode } from './sources/geonames.js'
import { readNoticeJob } from './notice-reader.js'

type Db = Pick<Env, 'DB'>

export type ResearchDeps = {
  context: SourceContext
  model?: JsonModel | null
  geonamesUser?: string
  now?: () => number
  currentYear?: number
  /** Queue person research on the owner's PC (ChatGPT through Codex) when it is online. */
  bridge?: boolean
  /** Server search engines (Gemini grounding, Brave) for when the PC cannot research. */
  web?: readonly WebEngine[]
}

type JobRow = { id: string; tree_id: string; person_id: string; kind: string; attempts: number; next_run_at: number }

export const JOBS_PER_ALARM = 20
const HITS_PER_QUERY = 3
export const CRAWL_LIMIT = 3000

export async function facts(env: Db, personId: string): Promise<PersonFacts | null> {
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
  else if (person.surname) {
    const { people } = await searchPerson(deps.context, { lastName: person.surname, firstName: person.given, birthYear: person.birthYear, deathYear: person.deathYear, limit: 25 })
    const matches = people.filter(candidate => profileMatches(person, candidate))
    if (matches.length === 1) profile = matches[0]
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

const foundFromProfile = (profile: WikiTreePerson): FoundPerson => ({
  given: profile.given, middle: profile.middle, surname: profile.surname, marriedSurname: profile.marriedSurname, sex: profile.sex,
  birthYear: profile.birthYear, deathYear: profile.deathYear, birthPlace: profile.birthPlace, deathPlace: profile.deathPlace,
})

async function wikitreeRelatives(env: Db, deps: ResearchDeps, person: PersonFacts) {
  const currentYear = deps.currentYear ?? currentYearNow()
  let key = await linkedKey(env, person.id)
  if (!key) {
    await wikitreePerson(env, deps, person)
    key = await linkedKey(env, person.id)
  }
  if (!key) return 'no linked profile'
  const found = await getRelatives(deps.context, key)
  const anchorSource = await addSource(env, { provider: 'wikitree', externalId: key, url: `https://www.wikitree.com/wiki/${encodeURIComponent(key)}`, title: `WikiTree profile ${key}`, citation: 'WikiTree, the free family tree' })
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
      const result = await placeRelative(env, person.treeId, person.id, relation, foundFromProfile(profile), [{ sourceId: anchorSource, field: `listed-as-${relation}`, value: `WikiTree profile ${key} lists ${profile.key} as ${relation}`, weight: 1 }], { confidence: 0.85, currentYear, linkedId: linked })
      if (!result.personId || result.outcome === 'refused' || result.outcome === 'conflict') continue
      if (result.created) added++
      const target = await facts(env, result.personId)
      if (!target) continue
      await applyProfile(env, deps, target, profile)
      if (crawl) await enqueueResearch(env, person.treeId, result.personId, undefined, deps.now?.(), currentYear)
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
  const edge = await env.DB.prepare('SELECT id FROM gen_edges WHERE tree_id = ? AND kind = ? AND ((from_id = ? AND to_id = ?) OR (? = \'spouse_of\' AND from_id = ? AND to_id = ?))').bind(treeId, kind, from, to, kind, to, from).first<{ id: string }>()
  if (edge) await confirmIfSupported(env, treeId, edge.id, true)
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

const RELATION_WORDS: [RegExp, BridgeRelationship | null][] = [
  [/in[- ]?laws?\b|great[- ]?grand|\b(nephews?|nieces?|cousins?|aunts?|uncles?|friends?)\b/i, null],
  [/\bgrand(sons?|daughters?|child|children)\b/i, 'grandchild'],
  [/\bgrand(mothers?|fathers?|parents?)\b/i, 'grandparent'],
  [/\bstep[- ]?(sons?|daughters?|child|children)\b/i, 'step-child'],
  [/\bstep[- ]?(mothers?|fathers?|parents?)\b/i, 'step-parent'],
  [/\bhalf[- ](brothers?|sisters?|siblings?)\b/i, 'half-sibling'],
  [/\b(brothers?|sisters?|siblings?)\b/i, 'sibling'],
  [/\b(sons?|daughters?|child|children)\b/i, 'child'],
  [/\b(wife|husband|widow|widower|spouse)\b/i, 'spouse'],
  [/\b(mother|father|parents?)\b/i, 'parent'],
]

/** The relationship a notice's own words give (son-in-law, grandson, half-sister), or null when they name none or one the tree does not place. */
export function noticeRelation(label: string | null): BridgeRelationship | null | undefined {
  if (!label) return undefined
  for (const [pattern, relation] of RELATION_WORDS) if (pattern.test(label)) return relation
  return undefined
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
  const eventYear = deathYear ? Number(deathYear) : person.deathYear
  if (d.deathDate && !(await hasEvent(env, person.id, 'death', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'death', year: eventYear, dateText: d.deathDate.value.slice(0, 40), sourceId }, currentYear)
  const age = parseAge(d.age?.value)
  if (d.birthPlace && !(await hasEvent(env, person.id, 'birth', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'birth', year: age && eventYear ? eventYear - age : null, place: placeFrom(d.birthPlace.value), sourceId }, currentYear)
  if (d.burialPlace && !(await hasEvent(env, person.id, 'burial', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'burial', year: eventYear, place: placeFrom(d.burialPlace.value), sourceId }, currentYear)
  if (d.occupation && !(await hasEvent(env, person.id, 'occupation', sourceId))) await addEvent(env, person.treeId, person.id, { kind: 'occupation', detail: d.occupation.value.slice(0, 120), sourceId }, currentYear)
  for (const item of d.military.slice(0, 2)) await addEvent(env, person.treeId, person.id, { kind: 'military', detail: item.value.slice(0, 120), sourceId }, currentYear)
  let added = 0
  const year = deathYear ? Number(deathYear) : person.deathYear
  for (const relative of result.relatives) {
    const worded = noticeRelation(relative.label)
    const relationship = worded === undefined ? (relative.relation === 'survivor' ? null : relative.relation) : worded
    if (!relationship) continue
    const plan = await placementsFor(env, person.treeId, person.id, { relationship, surname: relative.surname, maidenName: null, otherSurnames: [] })
    const evidence = [{ sourceId, field: 'named-in-notice', value: relative.name, weight: 0.5, spanStart: relative.span.spanStart, spanEnd: relative.span.spanEnd }]
    let placedId: string | null = null
    for (const placement of plan.placements) {
      const placed = await placeRelative(env, person.treeId, placement.anchor, placement.relation, { given: relative.given, middle: relative.middle, surname: relative.surname, sex: 'U', birthYear: null, deathYear: null }, evidence, { confidence: 0.5, currentYear, listedLivingIn: relative.relation === 'survivor' ? year : null, linkedId: placedId })
      if (placed.personId) placedId = placed.personId
      if (placed.created && placed.personId) {
        await enqueueResearch(env, person.treeId, placed.personId, undefined, deps.now?.(), currentYear)
        added++
      }
    }
  }
  await resolvePlaceholders(env, person.treeId)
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
  const found = textWindow(page.text, names)
  if (!found) return 'name not on page'
  const window = redactContact(found)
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

/** Runs one job for a person still in the tree; PC research may come back as a wait instead of a note. */
export async function runJob(env: Db & Pick<Env, 'FILES'>, deps: ResearchDeps, job: JobRow): Promise<JobOutcome> {
  const currentYear = deps.currentYear ?? currentYearNow()
  const [kind, payload] = job.kind.split(':') as [JobKind, string | undefined]
  if (kind === 'geocode' && payload) return geocodeJob(env, deps, payload)
  if (!(await researchable(env, job.person_id, currentYear))) return 'skipped: removed'
  const person = await facts(env, job.person_id)
  if (!person) return 'skipped: removed'
  const personDeps = { bridge: deps.bridge, web: deps.web, now: deps.now, currentYear, crawlLimit: CRAWL_LIMIT }
  switch (kind) {
    case 'wikitree-person': return wikitreePerson(env, deps, person)
    case 'wikitree-relatives': return wikitreeRelatives(env, deps, person)
    case 'bridge-person': return bridgePersonJob(env, personDeps, person, job)
    case 'web-person': return webPersonJob(env, personDeps, person)
    case 'locgov-obituary': case 'locgov-marriage': case 'locgov-mentions': return locgov(env, deps, person, kind)
    case 'extract': return payload ? extract(env, deps, person, payload) : 'no source'
    case 'summarize': return summarizeJob(env, deps, person)
    case 'read-notice': return payload ? readNoticeJob(env, { ...personDeps, model: deps.model, fetch: (url, init) => deps.context.fetch(url, init), loadFacts: id => facts(env, id) }, person, payload) : 'no source'
    default: return 'unknown kind'
  }
}

/** A running job not finished after this long was lost (the request that ran it ended); it is put back in the queue. */
export const STALE_RUNNING_MS = 360_000

/**
 * Drains up to `limit` due jobs for a tree. Jobs parked on the PC are checked first. Each job is claimed with a
 * conditional update, so two pages running research at once never run the same job; only jobs left running for over two
 * minutes are put back. Failures back off (30 s, 2 min, 10 min, 1 h, 6 h) and fail for good after five attempts; a rate
 * limit or spent budget puts the job back without counting an attempt. Returns when the next job is due.
 */
export async function runDueJobs(env: Db & Pick<Env, 'FILES'>, deps: ResearchDeps, treeId: string, limit = JOBS_PER_ALARM, budgetMs = Infinity) {
  const clock = deps.now ?? Date.now
  const started = Date.now()
  await env.DB.prepare("UPDATE gen_jobs SET status = 'queued' WHERE tree_id = ? AND status = 'running' AND next_run_at < ?").bind(treeId, clock() - STALE_RUNNING_MS).run()
  await resumeWaiting(env, { bridge: deps.bridge, web: deps.web, now: deps.now, currentYear: deps.currentYear, crawlLimit: CRAWL_LIMIT }, treeId, personId => facts(env, personId))
  let ran = 0
  for (let tries = 0; ran < limit && tries < limit * 3 && Date.now() - started < budgetMs; tries++) {
    const now = clock()
    const job = await env.DB.prepare("SELECT id, tree_id, person_id, kind, attempts, next_run_at FROM gen_jobs WHERE tree_id = ? AND status = 'queued' AND next_run_at <= ? ORDER BY next_run_at, kind NOT LIKE 'wikitree-%', kind <> 'bridge-person', id LIMIT 1").bind(treeId, now).first<JobRow>()
    if (!job) break
    const claimed = await env.DB.prepare("UPDATE gen_jobs SET status = 'running', next_run_at = ? WHERE id = ? AND status = 'queued'").bind(now, job.id).run()
    if (!claimed.meta.changes) continue
    ran++
    try {
      const outcome = await runJob(env, deps, job)
      if (typeof outcome === 'string') await env.DB.prepare("UPDATE gen_jobs SET status = 'done', last_error = ? WHERE id = ?").bind(outcome.slice(0, OUTCOME_NOTE_MAX), job.id).run()
      else await env.DB.prepare("UPDATE gen_jobs SET status = 'waiting', next_run_at = ?, last_error = ? WHERE id = ?").bind(outcome.waitUntil, outcome.note.slice(0, 200), job.id).run()
    } catch (error) {
      if (error instanceof Deferred) {
        await env.DB.prepare("UPDATE gen_jobs SET status = 'queued', next_run_at = ? WHERE id = ?").bind(now + error.waitMs, job.id).run()
        continue
      }
      const attempts = job.attempts + 1
      const message = redactContact(error instanceof Error ? error.message.slice(0, 200) : 'failed')
      if (attempts >= MAX_ATTEMPTS) await env.DB.prepare("UPDATE gen_jobs SET status = 'failed', attempts = ?, last_error = ? WHERE id = ?").bind(attempts, message, job.id).run()
      else await env.DB.prepare("UPDATE gen_jobs SET status = 'queued', attempts = ?, next_run_at = ?, last_error = ? WHERE id = ?").bind(attempts, now + backoffAfter(attempts), message, job.id).run()
    }
  }
  const next = await env.DB.prepare("SELECT MIN(next_run_at) AS at FROM gen_jobs WHERE tree_id = ? AND status IN ('queued', 'waiting')").bind(treeId).first<{ at: number | null }>()
  return { ran, nextAt: next?.at ?? null }
}

/**
 * Adds WikiTree search matches (living or deceased) to a tree as candidates and queues research for them. Profiles
 * already in the tree are skipped.
 */
export async function seedFromWikiTree(env: Db, deps: ResearchDeps, treeId: string, query: { lastName: string; firstName?: string | null; birthYear?: number | null; yearRange?: number }) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const { people } = await searchPerson(deps.context, { lastName: query.lastName, firstName: query.firstName, birthYear: query.birthYear ?? null, limit: 25 })
  const range = query.yearRange ?? 2
  const wanted = people.filter(profile => profile.key && (query.birthYear == null || (profile.birthYear != null && Math.abs(profile.birthYear - query.birthYear) <= range))).slice(0, 10)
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

export type OnlineMatch = { key: string; name: string; given: string | null; middle: string | null; surname: string | null; sex: Sex; birthYear: number | null; deathYear: number | null; birthPlace: string | null; deathPlace: string | null; url: string | null; living: boolean; hidden: boolean }

const folded = (value: string | null | undefined) => (value ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/**
 * Looks a person up on WikiTree for the first search of a new tree: living and deceased public profiles. Profiles
 * whose known years are too far off are dropped; profiles that hide their years (most living people) are kept after
 * the year matches. Exact surname and first name come first. Nothing is saved.
 */
export async function findOnline(deps: ResearchDeps, query: { lastName: string; firstName?: string | null; birthYear?: number | null; deathYear?: number | null; yearRange?: number }) {
  const range = query.yearRange ?? 5
  const base = { lastName: query.lastName, firstName: query.firstName, birthYear: query.birthYear ?? null, deathYear: query.deathYear ?? null, yearSpread: range }
  const recent = query.birthYear != null && query.birthYear > WIKITREE_LAST_SEARCHABLE_BIRTH_YEAR && query.deathYear == null
  const [general, living] = await Promise.all([searchAll(deps.context, base), recent ? searchAll(deps.context, { ...base, livingOnly: true }) : null])
  const birthYearSent = general.birthYearSent
  const people = [...new Map([...(living?.people ?? []), ...general.people].map(profile => [profile.key ?? profile.id, profile])).values()]
  const fits = (wanted: number | null | undefined, found: number | null) => wanted == null || found == null || Math.abs(found - wanted) <= range
  const yearGap = (profile: WikiTreePerson) => {
    const gaps = [[query.birthYear, profile.birthYear], [query.deathYear, profile.deathYear]].filter(([wanted]) => wanted != null).map(([wanted, found]) => found == null ? 50 : Math.abs(found - wanted!))
    return gaps.length ? Math.max(...gaps) : 0
  }
  const surname = folded(query.lastName)
  const given = folded(query.firstName)
  const rank = (profile: WikiTreePerson) => (folded(profile.surname) === surname || folded(profile.marriedSurname) === surname ? 0 : 100) + (given && !folded(profile.given).startsWith(given) ? 60 : 0) + yearGap(profile)
  const matches = people
    .filter(profile => profile.key && fits(query.birthYear, profile.birthYear) && fits(query.deathYear, profile.deathYear))
    .sort((a, b) => rank(a) - rank(b) || (a.birthYear ?? 9999) - (b.birthYear ?? 9999))
    .slice(0, 40)
    .map((profile): OnlineMatch => {
      const name = [profile.given, profile.middle, profile.surname].filter(Boolean).join(' ') || profile.key!
      return { key: profile.key!, name: name + (profile.marriedSurname ? ` (${profile.marriedSurname})` : ''), given: profile.given, middle: profile.middle, surname: profile.surname, sex: profile.sex, birthYear: profile.birthYear, deathYear: profile.deathYear, birthPlace: placeText(profile.birthPlace), deathPlace: placeText(profile.deathPlace), url: profile.url, living: profile.living, hidden: !profile.given && profile.birthYear == null }
    })
  const notes: string[] = []
  if (query.birthYear != null && !birthYearSent) notes.push(`WikiTree only lets signed-in members search birth years after ${WIKITREE_LAST_SEARCHABLE_BIRTH_YEAR}, so these matches are by name.`)
  if (query.deathYear != null && !general.deathYearSent) notes.push(`WikiTree only lets signed-in members search death years after ${WIKITREE_LAST_SEARCHABLE_BIRTH_YEAR}; matches were narrowed here instead.`)
  if (matches.some(match => match.hidden)) notes.push('Some living people keep their first name and years private on WikiTree; they show by profile id.')
  return { matches, note: notes.join(' ') || null }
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
