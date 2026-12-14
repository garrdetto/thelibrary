import type { Env } from '../env.js'
import { currentYearNow, possibleMinor } from '../../lib/genealogy/living.js'
import type { BridgeRelative, BridgeRequest, SanitizedEvidence, SanitizedResearch } from '../../lib/genealogy/bridge-schema.js'
import { addConflict, addEvent, addRecord, createPerson, type RecordInput } from './store.js'
import { attachEvidence, placeRelative, type FoundEvidence, type FoundPerson } from './apply.js'
import { placementsFor, resolvePlaceholders } from './placement.js'
import { bridgeCacheKey, BRIDGE_WAIT_MS, cancelPcResearch, MAX_PERSON_RUNS, pcResearchJob, personRuns, readCache, readMeta, requestBridge, writeCache } from './bridge.js'
import { backoffAfter, enqueueResearch, MAX_ATTEMPTS, OUTCOME_NOTE_MAX, queueNoticeReads } from './jobs.js'
import { Deferred } from './limiter.js'
import type { WebEngine } from './web-research.js'

type Db = Pick<Env, 'DB' | 'FILES'>

/** The facts research works from, read fresh for each job. */
export type PersonFacts = { id: string; treeId: string; sex: 'M' | 'F' | 'U'; birthYear: number | null; deathYear: number | null; living: boolean; given: string | null; middle: string | null; surname: string | null; marriedSurname: string | null }

export type PersonResearchDeps = { bridge?: boolean; web?: readonly WebEngine[]; now?: () => number; currentYear?: number; crawlLimit: number }

/** A job either finishes with a note, or waits (for the PC) until a time. */
export type JobOutcome = string | { waitUntil: number; note: string }

export const SUBJECT_MIN_CONFIDENCE = 0.6
export const WEB_HOURLY_KEY = 'genealogy.webHourly'
export const DEFAULT_WEB_HOURLY = 150
const WEB_USAGE_KEY = 'genealogy.webUsage'
const PC_FAILURES_BEFORE_FAIL = 3

async function parentYears(env: Db, person: PersonFacts) {
  const { results } = await env.DB.prepare("SELECT p.birth_year FROM gen_edges e JOIN gen_persons p ON p.id = e.from_id WHERE e.kind = 'parent_of' AND e.status <> 'rejected' AND e.to_id = ?").bind(person.id).all<{ birth_year: number | null }>()
  return results.map(row => row.birth_year)
}

/**
 * The request a person's research sends: their names, years and birth place (city level), the names of the relatives
 * already in the tree and the links already known. Possible minors are never sent anywhere (null).
 */
export async function personRequest(env: Db, person: PersonFacts, priority: 0 | 1, currentYear: number): Promise<BridgeRequest | null> {
  if (!person.surname) return null
  if (possibleMinor(person, await parentYears(env, person), currentYear)) return null
  const place = await env.DB.prepare("SELECT pl.city, pl.county, pl.state, pl.country FROM gen_events e JOIN gen_places pl ON pl.id = e.place_id WHERE e.person_id = ? AND e.kind = 'birth' LIMIT 1").bind(person.id).first<{ city: string | null; county: string | null; state: string | null; country: string | null }>()
  const { results: relatives } = await env.DB.prepare(`SELECT e.kind, e.from_id, e.to_id, n.given, n.surname FROM gen_edges e JOIN gen_names n ON n.person_id = CASE WHEN e.from_id = ? THEN e.to_id ELSE e.from_id END AND n.kind = 'birth'
    WHERE e.tree_id = ? AND e.status <> 'rejected' AND (e.from_id = ? OR e.to_id = ?) LIMIT 20`).bind(person.id, person.treeId, person.id, person.id).all<{ kind: string; from_id: string; to_id: string; given: string | null; surname: string | null }>()
  const { results: links } = await env.DB.prepare(`SELECT DISTINCT url FROM (SELECT s.url FROM gen_evidence e JOIN gen_sources s ON s.id = e.source_id WHERE e.subject_id = ? AND s.url IS NOT NULL
    UNION SELECT r.url FROM gen_evidence e JOIN gen_records r ON r.id = e.source_id WHERE e.subject_id = ?) LIMIT 20`).bind(person.id, person.id).all<{ url: string }>()
  const status = person.deathYear != null ? 'deceased' : person.living ? 'living' : 'deceased'
  return {
    mode: 'person', treeId: person.treeId, personId: person.id,
    identity: {
      given: person.given, middle: person.middle, surname: person.surname, maidenName: null, otherSurnames: person.marriedSurname ? [person.marriedSurname] : [],
      sex: person.sex, birthYear: person.birthYear, birthRange: person.birthYear == null ? 0 : 2, deathYear: person.deathYear, deathRange: person.deathYear == null ? 0 : 1,
      status, birthPlace: place && (place.city || place.county || place.state || place.country) ? place : null,
    },
    knownRelatives: relatives.map(row => ({
      name: [row.given, row.surname].filter(Boolean).join(' ').slice(0, 120) || 'unnamed',
      relationship: row.kind === 'spouse_of' ? 'spouse' : row.from_id === person.id ? 'child' : 'parent',
    })),
    knownSources: links.map(row => row.url.slice(0, 600)),
    priority,
  }
}

async function records(env: Db, path: RecordInput['path'], items: readonly SanitizedEvidence[], field: string): Promise<FoundEvidence[]> {
  const out: FoundEvidence[] = []
  for (const item of items) {
    const sourceId = await addRecord(env, { path, url: item.url, host: item.host, publisher: item.publisher, sourceType: item.sourceType, title: item.title, publishedYear: item.publishedYear, excerpt: item.excerpt })
    out.push({ sourceId, field, value: [item.claim, item.excerpt].filter(Boolean).join(' | ').slice(0, 500), weight: item.sourceType === 'public-tree' ? 0.5 : 0.75 })
  }
  return out
}

function foundFrom(relative: BridgeRelative): FoundPerson {
  const birthSurname = relative.maidenName ?? relative.surname
  return {
    given: relative.given, middle: relative.middle, surname: birthSurname, marriedSurname: relative.maidenName && relative.surname !== relative.maidenName ? relative.surname : null,
    otherSurnames: relative.otherSurnames, sex: relative.sex, birthYear: relative.birthYear, birthYearEst: relative.birthYearEstimated, deathYear: relative.deathYear,
    birthPlace: relative.birthPlace, deathPlace: relative.deathPlace,
  }
}

async function treeSize(env: Db, treeId: string) {
  const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM gen_persons WHERE tree_id = ?').bind(treeId).first<{ n: number }>()
  return Number(row?.n ?? 0)
}

/**
 * Saves a person's research from the PC or a server engine through the verification pipeline. Research that cannot
 * tell the person apart from others (low match confidence) adds nothing. Every relationship is placed where
 * `placementsFor` says, with an unnamed placeholder standing in for a parent or child no source has named yet, and
 * placeholders are merged into the real person once one is found (`resolvePlaceholders`). The result names every
 * relative that could not be placed and why. Nearest relatives are placed first, so a grandparent hangs from the parent the
 * same answer names rather than from a stand-in. New people are researched in turn (breadth first).
 */
export async function applyResearch(env: Db, deps: PersonResearchDeps, person: PersonFacts, research: SanitizedResearch, path: RecordInput['path']) {
  const currentYear = deps.currentYear ?? currentYearNow()
  if (research.mode !== 'person') return 'ignored: not person research'
  if (research.subject && research.subject.matchConfidence < SUBJECT_MIN_CONFIDENCE) return 'records found could not be told apart from other people; nothing added'
  if (research.subject?.identityEvidence.length) {
    await attachEvidence(env, person.id, await records(env, path, research.subject.identityEvidence, 'identity'))
    await queueNoticeReads(env, person.treeId, person.id, deps.now?.())
  }
  const counts = { added: 0, matched: 0, review: 0, refused: 0, conflict: 0 }
  const unplaced: string[] = []
  const crawl = async (id: string | null) => { if (id && (await treeSize(env, person.treeId)) < deps.crawlLimit) await enqueueResearch(env, person.treeId, id, undefined, deps.now?.(), currentYear) }
  const order = ['spouse', 'parent', 'child', 'sibling', 'half-sibling', 'step-parent', 'step-child', 'grandparent', 'grandchild']
  const nearestFirst = [...research.relatives].sort((a, b) => order.indexOf(a.relationship) - order.indexOf(b.relationship))
  for (const relative of nearestFirst) {
    const found = foundFrom(relative)
    const plan = await placementsFor(env, person.treeId, person.id, relative)
    if (!plan.placements.length) { unplaced.push(`${relative.relationship} ${[found.given, found.surname].filter(Boolean).join(' ') || 'unnamed'} (${plan.reason ?? 'no place in the tree'})`); continue }
    const evidence = await records(env, path, relative.evidence, `named-as-${relative.relationship}`)
    const listedLivingIn = relative.status === 'living' ? Math.max(0, ...relative.evidence.map(item => item.publishedYear ?? 0)) || null : null
    const options = { confidence: 0.6, currentYear, listedLivingIn }
    let placedId: string | null = null
    for (const placement of plan.placements) {
      const result = await placeRelative(env, person.treeId, placement.anchor, placement.relation, found, evidence, { ...options, linkedId: placedId })
      counts[result.outcome === 'added' ? 'added' : result.outcome]++
      if (result.personId) placedId = result.personId
      if (result.created) await crawl(result.personId)
    }
  }
  for (const conflict of research.conflicts) {
    const evidence = await records(env, path, conflict.evidence, `conflict-${conflict.field}`)
    await addConflict(env, person.treeId, { personId: person.id, field: conflict.field, values: conflict.values, evidence: evidence.map(item => ({ sourceId: item.sourceId, value: item.value })) })
    counts.conflict++
  }
  const merged = await resolvePlaceholders(env, person.treeId)
  const summary = `${research.relatives.length} relatives checked: ${counts.added} added, ${counts.matched} matched, ${counts.review} to review, ${counts.conflict} conflicts, ${counts.refused} refused${merged ? `, ${merged} unnamed ${merged === 1 ? 'link' : 'links'} named` : ''}`
  return unplaced.length ? `${summary}; not placed: ${unplaced.join('; ')}` : summary
}

/**
 * One person's PC research: queued while the PC can take it (the job then waits for the answer), answered at once from
 * the 30-day cache, or, while the PC is offline, paused or over budget, handed to the server engines meanwhile and
 * asked again later.
 */
export async function bridgePersonJob(env: Db, deps: PersonResearchDeps, person: PersonFacts, job: { id: string; next_run_at: number }): Promise<JobOutcome> {
  const now = deps.now?.() ?? Date.now()
  const currentYear = deps.currentYear ?? currentYearNow()
  if (!deps.bridge) return 'skipped: the PC bridge is not used here'
  if (await personRuns(env, person.id) >= MAX_PERSON_RUNS) return 'skipped: PC research limit reached for this person'
  const request = await personRequest(env, person, job.next_run_at === 0 ? 1 : 0, currentYear)
  if (!request) return 'skipped: not researched online (no surname, or a possible minor)'
  const outcome = await requestBridge(env, { request, genJobId: job.id, now, currentYear })
  if (outcome.kind === 'cached') return applyResearch(env, deps, person, outcome.research, 'bridge')
  if (outcome.kind === 'queued') return { waitUntil: now + BRIDGE_WAIT_MS, note: `pc:${outcome.pcJobId}` }
  await enqueueResearch(env, person.treeId, person.id, ['web-person'], now, currentYear)
  return { waitUntil: outcome.retryAt, note: `waiting for PC (${outcome.reason})` }
}

/**
 * Checks a tree's jobs parked on the PC. A finished PC job is applied; a failed, cancelled or timed-out one falls back
 * to the server engines and counts an attempt (three and the job fails); a job that was only waiting for the PC to come
 * back is queued again once its wait is over.
 */
export async function resumeWaiting(env: Db, deps: PersonResearchDeps, treeId: string, loadFacts: (personId: string) => Promise<PersonFacts | null>) {
  const now = deps.now?.() ?? Date.now()
  const currentYear = deps.currentYear ?? currentYearNow()
  const { results } = await env.DB.prepare("SELECT id, person_id, attempts, next_run_at, last_error FROM gen_jobs WHERE tree_id = ? AND status = 'waiting' ORDER BY next_run_at LIMIT 40").bind(treeId).all<{ id: string; person_id: string; attempts: number; next_run_at: number; last_error: string | null }>()
  let resumed = 0
  for (const job of results) {
    const pcJobId = job.last_error?.startsWith('pc:') ? job.last_error.slice(3) : null
    const pc = pcJobId ? await pcResearchJob(env, pcJobId) : null
    const fallBack = async (reason: string) => {
      await enqueueResearch(env, treeId, job.person_id, ['web-person'], now, currentYear)
      const attempts = job.attempts + 1
      if (attempts >= PC_FAILURES_BEFORE_FAIL) await env.DB.prepare("UPDATE gen_jobs SET status = 'failed', attempts = ?, last_error = ? WHERE id = ? AND status = 'waiting'").bind(attempts, reason, job.id).run()
      else await env.DB.prepare("UPDATE gen_jobs SET status = 'queued', attempts = ?, next_run_at = ?, last_error = ? WHERE id = ? AND status = 'waiting'").bind(attempts, now + backoffAfter(attempts), reason, job.id).run()
      resumed++
    }
    if (!pcJobId) {
      if (now >= job.next_run_at) { await env.DB.prepare("UPDATE gen_jobs SET status = 'queued' WHERE id = ? AND status = 'waiting'").bind(job.id).run(); resumed++ }
      continue
    }
    if (!pc || pc.status === 'failed' || pc.status === 'cancelled') { await fallBack('PC research did not finish; server sources used'); continue }
    if (pc.status === 'done') {
      const claimed = await env.DB.prepare("UPDATE gen_jobs SET status = 'running', next_run_at = ? WHERE id = ? AND status = 'waiting'").bind(now, job.id).run()
      if (!claimed.meta.changes) continue
      const person = await loadFacts(job.person_id)
      const result = readMeta(pc.research)?.result
      try {
        const note = person && result ? await applyResearch(env, deps, person, result, 'bridge') : 'skipped: removed'
        await env.DB.prepare("UPDATE gen_jobs SET status = 'done', last_error = ? WHERE id = ?").bind(note.slice(0, OUTCOME_NOTE_MAX), job.id).run()
      } catch {
        const attempts = job.attempts + 1
        await env.DB.prepare("UPDATE gen_jobs SET status = ?, attempts = ?, next_run_at = ?, last_error = ? WHERE id = ?")
          .bind(attempts >= MAX_ATTEMPTS ? 'failed' : 'queued', attempts, now + backoffAfter(attempts), 'the PC answer could not be saved', job.id).run()
      }
      resumed++
      continue
    }
    if (now >= job.next_run_at) { await cancelPcResearch(env, pc.id, now); await fallBack('PC research timed out; server sources used') }
  }
  return resumed
}

async function settingNumber(env: Db, key: string, fallback: number) {
  await env.DB.prepare('CREATE TABLE IF NOT EXISTS library_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)').run()
  const row = await env.DB.prepare('SELECT value FROM library_settings WHERE key = ?').bind(key).first<{ value: string }>()
  return row?.value ?? String(fallback)
}

/** Takes one run from the server engines' hourly budget (`genealogy.webHourly`, default 150 engine runs); false when it is spent. */
export async function takeWebRun(env: Db, now: number) {
  const limit = Math.min(Math.max(Number.parseInt(await settingNumber(env, WEB_HOURLY_KEY, DEFAULT_WEB_HOURLY), 10) || 0, 0), 500)
  const hour = Math.floor(now / 3_600_000)
  const [storedHour, storedCount] = (await settingNumber(env, WEB_USAGE_KEY, 0)).split(':').map(Number)
  const used = storedHour === hour ? storedCount || 0 : 0
  if (used >= limit) return false
  await env.DB.prepare('INSERT INTO library_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at').bind(WEB_USAGE_KEY, `${hour}:${used + 1}`, now).run()
  return true
}

/**
 * One person's research through every server engine at once (ChatGPT web search, Gemini grounding and Brave), each
 * answer cached 30 days. The answers are saved one engine after another, so a relative two engines both name is matched
 * to the same person and counts as a second independent source.
 */
export async function webPersonJob(env: Db, deps: PersonResearchDeps, person: PersonFacts): Promise<string> {
  const now = deps.now?.() ?? Date.now()
  const currentYear = deps.currentYear ?? currentYearNow()
  const engines = deps.web ?? []
  if (!engines.length) return 'skipped: no server search engine is set up'
  const request = await personRequest(env, person, 0, currentYear)
  if (!request) return 'skipped: not researched online (no surname, or a possible minor)'
  const plans: { engine: WebEngine; key: string; cached: SanitizedResearch | null }[] = []
  for (const engine of engines) {
    const key = await bridgeCacheKey(request, `genealogy/web/${engine.path}`)
    plans.push({ engine, key, cached: await readCache(env, key) })
  }
  for (const plan of plans) if (!plan.cached && !(await takeWebRun(env, now))) throw new Deferred(Math.max(60_000, 3_600_000 - (now % 3_600_000)))
  const answers = await Promise.allSettled(plans.map(async plan => {
    if (plan.cached) return plan.cached
    const research = await plan.engine.run(request, currentYear)
    if (research) await writeCache(env, plan.key, research)
    return research
  }))
  const notes: string[] = []
  let failed = 0
  for (const [index, plan] of plans.entries()) {
    const answer = answers[index]
    if (answer.status === 'rejected') { failed++; notes.push(`${plan.engine.path}: could not be reached`); continue }
    notes.push(answer.value ? `${plan.engine.path}: ${await applyResearch(env, deps, person, answer.value, plan.engine.path)}` : `${plan.engine.path}: no records`)
  }
  if (failed === plans.length) throw new Error('web search unavailable')
  return notes.join('; ')
}

/**
 * Starts a tree's home person from a candidate a search found (PC research or a server engine): their names, years and
 * city-level birthplace, the evidence links, then the full research pass. The owner picked them, so they start confirmed.
 */
export async function startFromCandidate(env: Db, deps: PersonResearchDeps, treeId: string, research: SanitizedResearch, index: number, path: RecordInput['path']) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const candidate = research.mode === 'search' ? research.candidates[index] : undefined
  if (!candidate) return null
  const birthSurname = candidate.maidenName ?? candidate.surname
  const names = [
    { kind: 'birth' as const, given: candidate.given, middle: candidate.middle, surname: birthSurname },
    ...(candidate.maidenName && candidate.surname && candidate.surname !== candidate.maidenName ? [{ kind: 'married' as const, given: candidate.given, middle: candidate.middle, surname: candidate.surname }] : []),
  ]
  const id = await createPerson(env, treeId, { sex: candidate.sex, birthYear: candidate.birthYear, birthYearEst: candidate.birthYearEstimated, deathYear: candidate.deathYear, status: 'confirmed', names }, currentYear)
  const evidence = await records(env, path, candidate.evidence, 'identity')
  await attachEvidence(env, id, evidence)
  await queueNoticeReads(env, treeId, id, deps.now?.())
  const first = evidence[0]?.sourceId ?? null
  if (candidate.birthYear != null || candidate.birthPlace) await addEvent(env, treeId, id, { kind: 'birth', year: candidate.birthYear, place: candidate.birthPlace, sourceId: first }, currentYear)
  if (candidate.deathYear != null || candidate.deathPlace) await addEvent(env, treeId, id, { kind: 'death', year: candidate.deathYear, place: candidate.deathPlace, sourceId: first }, currentYear)
  await enqueueResearch(env, treeId, id, undefined, deps.now?.(), currentYear)
  return id
}
