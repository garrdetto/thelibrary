import type { Env } from '../env.js'
import { parseStored } from '../http.js'
import type { BridgeRequest, SanitizedResearch } from '../../lib/genealogy/bridge-schema.js'
import { mergeCandidates, privateCandidate, researchCandidates, type CandidatePath, type SearchCandidate } from '../../lib/genealogy/candidates.js'
import { currentYearNow } from '../../lib/genealogy/living.js'
import { foldName } from '../../lib/genealogy/phonetics.js'
import { bridgeStatus, bridgeUsable, BRIDGE_CACHE_TTL_SECONDS, pcResearchJob, readMeta, requestBridge } from './bridge.js'
import { takeWebRun } from './person-research.js'
import { findOnline, type OnlineMatch, type ResearchDeps } from './research.js'
import { WikiTreeRefused } from './sources/wikitree.js'
import { RateLimited } from './limiter.js'

type DbKv = Pick<Env, 'DB' | 'FILES'>

/** The start form, after Zod: names, sex, years with ranges, living status, a city-level birthplace and known relatives. */
export type SearchForm = {
  lastName: string
  firstName?: string | null
  middleName?: string | null
  otherSurnames: string[]
  sex: 'M' | 'F' | 'U'
  birthYear?: number | null
  birthRange: number
  deathYear?: number | null
  deathRange: number
  status: 'living' | 'deceased' | 'unknown'
  birthPlace?: { city?: string | null; county?: string | null; state?: string | null; country?: string | null } | null
  relatives: { name: string; relationship: string }[]
}

export const SEARCH_PREFIX = 'genealogy/search'

/** The research request a search form becomes: every value goes to the researcher as quoted data. */
export function searchRequest(form: SearchForm): BridgeRequest {
  const place = form.birthPlace && (form.birthPlace.city || form.birthPlace.county || form.birthPlace.state || form.birthPlace.country)
    ? { city: form.birthPlace.city ?? null, county: form.birthPlace.county ?? null, state: form.birthPlace.state ?? null, country: form.birthPlace.country ?? null } : null
  return {
    mode: 'search', treeId: null, personId: null,
    identity: {
      given: form.firstName ?? null, middle: form.middleName ?? null, surname: form.lastName, maidenName: null, otherSurnames: form.otherSurnames.slice(0, 6),
      sex: form.sex, birthYear: form.birthYear ?? null, birthRange: form.birthRange, deathYear: form.status === 'living' ? null : form.deathYear ?? null, deathRange: form.deathRange,
      status: form.status, birthPlace: place,
    },
    knownRelatives: form.relatives.slice(0, 10),
    knownSources: [],
    priority: 1,
  }
}

/** WikiTree matches as start-form candidates, filtered by the living status asked for. */
export function wikitreeCandidates(matches: readonly OnlineMatch[], form: SearchForm, currentYear: number): SearchCandidate[] {
  const surname = foldName(form.lastName)
  const given = foldName(form.firstName ?? '')
  return matches
    .filter(match => form.status === 'unknown' || (form.status === 'living' ? match.deathYear == null : !match.living))
    .map(match => {
      const exact = foldName(match.surname ?? '') === surname && (!given || foldName(match.given ?? '').startsWith(given))
      return privateCandidate({
        key: match.key, name: match.name, given: match.given, middle: match.middle, surname: match.surname, sex: match.sex,
        birthYear: match.birthYear, deathYear: match.deathYear, living: match.living, possibleMinor: false, birthPlace: match.birthPlace, deathPlace: match.deathPlace,
        confidence: exact ? 0.7 : 0.4, sourceCount: 1, sourceTypes: ['public-tree'], links: match.url ? [{ url: match.url, title: 'WikiTree profile' }] : [], paths: ['wikitree'], hidden: match.hidden,
      }, currentYear)
    })
}

/** Keeps a server engine's (or a cached) search answer for 30 days so its candidates can start a tree. */
export async function storeSearchResult(env: DbKv, research: SanitizedResearch, path: CandidatePath) {
  const id = crypto.randomUUID()
  await env.FILES.put(`${SEARCH_PREFIX}/${id}`, new TextEncoder().encode(JSON.stringify({ path, research })), { expirationTtl: BRIDGE_CACHE_TTL_SECONDS })
  return id
}

/** A search answer by its id: a PC search job, or a stored server answer. */
export async function searchResearch(env: DbKv, id: string): Promise<{ research: SanitizedResearch; path: 'bridge' | 'openai' | 'gemini' | 'brave' } | null> {
  const job = await pcResearchJob(env, id)
  const result = job ? readMeta(job.research)?.result : null
  if (result?.mode === 'search') return { research: result, path: 'bridge' }
  const stored = await env.FILES.getWithMetadata<unknown>(`${SEARCH_PREFIX}/${id}`, 'arrayBuffer')
  const kept = stored.value ? parseStored<{ path: 'bridge' | 'openai' | 'gemini' | 'brave'; research: SanitizedResearch } | null>(new TextDecoder().decode(stored.value), null) : null
  return kept?.research?.mode === 'search' && Array.isArray(kept.research.candidates) ? kept : null
}

const ENGINE_NAMES = { openai: 'ChatGPT web search', gemini: 'Gemini web search', brave: 'Brave web search' } as const

/** Every server engine at once (ChatGPT, Gemini and Brave web search); their candidates are merged, the same person once. */
async function serverSearch(env: DbKv, deps: ResearchDeps, request: BridgeRequest, currentYear: number) {
  let candidates: SearchCandidate[] = []
  const notes: string[] = []
  const engines = []
  for (const engine of deps.web ?? []) {
    if (!(await takeWebRun(env, Date.now()))) { notes.push('The hourly web search budget is spent; try again later.'); break }
    engines.push(engine)
  }
  const answers = await Promise.allSettled(engines.map(engine => engine.run(request, currentYear)))
  for (const [index, engine] of engines.entries()) {
    const answer = answers[index]
    if (answer.status === 'rejected') { notes.push(`${ENGINE_NAMES[engine.path]} could not be reached.`); continue }
    const research = answer.value
    if (!research?.candidates.length) continue
    const id = await storeSearchResult(env, research, engine.path)
    candidates = mergeCandidates(candidates, researchCandidates(research, id, engine.path, currentYear))
  }
  return { candidates, notes }
}

/**
 * The start search: WikiTree matches at once, a PC research job queued for the bridge (it runs when the PC is next
 * online), and every server engine (ChatGPT, Gemini and Brave web search) at the same time. Every candidate passes the living and minor
 * display rules before it is returned.
 */
export async function findEverywhere(env: DbKv, deps: ResearchDeps, form: SearchForm) {
  const currentYear = deps.currentYear ?? currentYearNow()
  const notes: string[] = []
  let matches: SearchCandidate[] = []
  try {
    const online = await findOnline(deps, { lastName: form.lastName, firstName: form.firstName, birthYear: form.birthYear ?? null, deathYear: form.status === 'living' ? null : form.deathYear ?? null, yearRange: Math.max(form.birthRange, form.deathRange, 1) })
    matches = wikitreeCandidates(online.matches, form, currentYear)
    if (online.note) notes.push(online.note)
  } catch (error) {
    notes.push(error instanceof RateLimited ? 'WikiTree asked us to slow down, so its matches are missing this time.' : error instanceof WikiTreeRefused ? 'WikiTree would not run that search.' : 'WikiTree could not be reached.')
  }
  const request = searchRequest(form)
  const outcome = await requestBridge(env, { request, genJobId: null, currentYear, queueWhenOffline: true })
  let bridgeJobId: string | null = null
  if (outcome.kind === 'cached') {
    const id = await storeSearchResult(env, outcome.research, 'bridge')
    matches = mergeCandidates(matches, researchCandidates(outcome.research, id, 'bridge', currentYear))
  } else if (outcome.kind === 'queued') bridgeJobId = outcome.pcJobId
  else notes.push(outcome.reason === 'budget' ? 'The PC research budget for this hour is used up.' : 'The PC research queue is full.')
  const status = await bridgeStatus(env)
  const bridgeOnline = bridgeUsable(status, Date.now())
  const server = await serverSearch(env, deps, request, currentYear)
  matches = mergeCandidates(matches, server.candidates)
  notes.push(...server.notes)
  if (!bridgeOnline && bridgeJobId) notes.push('Your PC is offline, so its research waits until it is back; the other sources ran meanwhile.')
  return { matches: matches.map(item => privateCandidate(item, currentYear)), note: notes.join(' ') || null, bridgeJobId, bridgeOnline }
}

/** What the start form polls: one PC search job's state and its candidates once done. */
export async function bridgeSearchView(env: DbKv, pcJobId: string, currentYear = currentYearNow()) {
  const job = await pcResearchJob(env, pcJobId)
  const meta = job ? readMeta(job.research) : null
  if (!job || meta?.request.mode !== 'search') return null
  const status = await bridgeStatus(env)
  const candidates = job.status === 'done' && meta.result ? researchCandidates(meta.result, job.id, 'bridge', currentYear) : []
  return { status: job.status, candidates, online: status.online, researches: status.researches, pausedUntil: status.pausedUntil, error: job.status === 'failed' ? job.error : null }
}
