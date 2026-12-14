import { isLiving, MINOR_YEARS } from './living'
import { samePersonScore, type PersonRecord } from './score'
import type { SanitizedEvidence, SanitizedResearch } from './bridge-schema'

export type CandidatePath = 'wikitree' | 'bridge' | 'openai' | 'gemini' | 'brave'

/** One person a search found, as the start form shows it. Living people carry their birth year only; possible minors carry nothing but their name. */
export type SearchCandidate = {
  key: string
  name: string
  given: string | null
  middle: string | null
  surname: string | null
  sex: 'M' | 'F' | 'U'
  birthYear: number | null
  deathYear: number | null
  living: boolean
  possibleMinor: boolean
  birthPlace: string | null
  deathPlace: string | null
  confidence: number
  sourceCount: number
  sourceTypes: string[]
  links: { url: string; title: string }[]
  paths: CandidatePath[]
  hidden: boolean
}

export const CANDIDATE_PATH_LABELS: Record<CandidatePath, string> = { wikitree: 'WikiTree', bridge: 'PC research', openai: 'ChatGPT web search', gemini: 'Gemini web search', brave: 'Brave web search' }

type PlaceLike = { city?: string | null; county?: string | null; state?: string | null; country?: string | null } | null | undefined
export const placeLine = (place: PlaceLike) => place ? [place.city, place.county, place.state, place.country].filter(Boolean).join(', ') || null : null

/**
 * Applies the display rules every candidate passes before it leaves the server: someone not known to be deceased is
 * living (by the same 100-year rule as the tree); a living person keeps the birth year and city-level birthplace but no
 * death place; a possible minor (living and born within 18 years) keeps only the name and "Living".
 */
export function privateCandidate(candidate: SearchCandidate, currentYear: number): SearchCandidate {
  const living = candidate.deathYear == null && (candidate.living || isLiving({ birthYear: candidate.birthYear, deathYear: candidate.deathYear }, [], currentYear))
  const minor = living && candidate.birthYear != null && currentYear - candidate.birthYear < MINOR_YEARS
  if (minor) return { ...candidate, living: true, possibleMinor: true, birthYear: null, deathYear: null, birthPlace: null, deathPlace: null, links: [], hidden: candidate.hidden }
  if (living) return { ...candidate, living: true, possibleMinor: false, deathYear: null, deathPlace: null }
  return { ...candidate, living: false, possibleMinor: false }
}

/** The years a candidate card shows: "1809–1865", "b. 1962" for the living, "Living" for a possible minor or a living person with no year. */
export function candidateYears(candidate: Pick<SearchCandidate, 'birthYear' | 'deathYear' | 'living' | 'possibleMinor'>) {
  if (candidate.possibleMinor) return 'Living'
  if (candidate.living) return candidate.birthYear != null ? `b. ${candidate.birthYear} · Living` : 'Living'
  if (candidate.birthYear == null && candidate.deathYear == null) return 'Years unknown'
  return `${candidate.birthYear ?? '?'}–${candidate.deathYear ?? '?'}`
}

const evidenceLinks = (items: readonly SanitizedEvidence[]) => {
  const seen = new Map<string, { url: string; title: string }>()
  for (const item of items) if (!seen.has(item.url)) seen.set(item.url, { url: item.url, title: item.title ?? item.publisher })
  return [...seen.values()].slice(0, 6)
}

/** Candidates from a research result (search mode), keyed `bridge:<jobId>:<index>` for "Build tree". */
export function researchCandidates(research: SanitizedResearch, jobId: string, path: CandidatePath, currentYear: number): SearchCandidate[] {
  return research.candidates.map((item, index) => {
    const name = [item.given, item.middle, item.surname].filter(Boolean).join(' ') + (item.maidenName && item.maidenName !== item.surname ? ` (born ${item.maidenName})` : '')
    return privateCandidate({
      key: `bridge:${jobId}:${index}`, name: name || 'Name not given', given: item.given, middle: item.middle, surname: item.surname ?? item.maidenName, sex: item.sex,
      birthYear: item.birthYear, deathYear: item.deathYear, living: item.status === 'living', possibleMinor: false,
      birthPlace: placeLine(item.birthPlace), deathPlace: placeLine(item.deathPlace), confidence: item.matchConfidence,
      sourceCount: new Set(item.evidence.map(evidence => evidence.publisher)).size, sourceTypes: [...new Set(item.evidence.map(evidence => evidence.sourceType))],
      links: evidenceLinks(item.evidence), paths: [path], hidden: !item.given,
    }, currentYear)
  })
}

const recordOf = (candidate: SearchCandidate): PersonRecord => ({ given: candidate.given, middle: candidate.middle, surnames: [candidate.surname], sex: candidate.sex, birthYear: candidate.birthYear, deathYear: candidate.deathYear })

/** Score at which two search results are shown as one person (names, sex and years must agree; no sources needed). */
export const SAME_CANDIDATE_SCORE = 7

/**
 * Merges new candidates into a list, removing duplicates by the same-person score: a duplicate keeps the first key
 * (WikiTree's, when it came first), adds its sources and links, and takes the higher confidence.
 */
export function mergeCandidates(existing: readonly SearchCandidate[], incoming: readonly SearchCandidate[]) {
  const out = existing.map(item => ({ ...item }))
  for (const candidate of incoming) {
    if (out.some(item => item.key === candidate.key)) continue
    const match = candidate.possibleMinor ? -1 : out.findIndex(item => {
      if (item.possibleMinor) return false
      const score = samePersonScore(recordOf(item), recordOf(candidate))
      return !score.rejected && score.score >= SAME_CANDIDATE_SCORE
    })
    if (match < 0) { out.push({ ...candidate }); continue }
    const held = out[match]
    const links = [...held.links, ...candidate.links.filter(link => !held.links.some(other => other.url === link.url))].slice(0, 8)
    out[match] = {
      ...held,
      birthYear: held.birthYear ?? candidate.birthYear, deathYear: held.deathYear ?? candidate.deathYear,
      birthPlace: held.birthPlace ?? candidate.birthPlace, deathPlace: held.deathPlace ?? candidate.deathPlace,
      confidence: Math.max(held.confidence, candidate.confidence), sourceCount: held.sourceCount + candidate.sourceCount,
      sourceTypes: [...new Set([...held.sourceTypes, ...candidate.sourceTypes])], links, paths: [...new Set([...held.paths, ...candidate.paths])],
    }
  }
  return out.sort((a, b) => b.confidence - a.confidence || b.sourceCount - a.sourceCount)
}
