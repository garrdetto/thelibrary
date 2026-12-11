import { z } from 'zod'
import { cityLevelPlace } from './living'
import { redactContact, redactFullDates } from './redact'
import { classifySource, denylistText, publisherOf, SOURCE_TYPES, type SourceType } from './source-policy'

export const BRIDGE_RESEARCH_MAX_BYTES = 512 * 1024
export const RELATIONSHIPS = ['parent', 'child', 'spouse', 'sibling', 'half-sibling', 'step-parent', 'step-child', 'grandparent', 'grandchild'] as const
export type BridgeRelationship = (typeof RELATIONSHIPS)[number]
export const RESEARCH_STATUSES = ['living', 'deceased', 'unknown'] as const

const text = (max: number) => z.string().max(max)
const nullableText = (max: number) => text(max).nullable()
const year = z.number().int().min(1000).max(2200).nullable()

export const bridgePlace = z.object({ city: nullableText(80), county: nullableText(80), state: nullableText(80), country: nullableText(80) }).strict()

export const bridgeEvidence = z.object({
  url: text(600),
  title: nullableText(300),
  publisher: nullableText(120),
  sourceType: z.enum(SOURCE_TYPES),
  publishedYear: year,
  excerpt: nullableText(300),
  claim: text(300),
}).strict()

const personCore = {
  given: nullableText(60),
  middle: nullableText(60),
  surname: nullableText(60),
  maidenName: nullableText(60),
  otherSurnames: z.array(text(60)).max(6),
  sex: z.enum(['M', 'F', 'U']),
  birthYear: year,
  birthYearEstimated: z.boolean(),
  deathYear: year,
  status: z.enum(RESEARCH_STATUSES),
  birthPlace: bridgePlace.nullable(),
  deathPlace: bridgePlace.nullable(),
}

export const bridgeRelative = z.object({ ...personCore, relationship: z.enum(RELATIONSHIPS), evidence: z.array(bridgeEvidence).max(12) }).strict()
export const bridgeCandidate = z.object({ ...personCore, matchConfidence: z.number().min(0).max(1), evidence: z.array(bridgeEvidence).max(12) }).strict()
export const bridgeConflict = z.object({ field: text(40), values: z.array(text(120)).max(6), evidence: z.array(bridgeEvidence).max(6) }).strict()

/**
 * What a research run returns, from the ChatGPT bridge or a server search engine. There is deliberately no field for
 * an address, phone number, email, social handle, workplace, school, residence or a day or month of birth: extra keys
 * are refused.
 */
export const bridgeResearch = z.object({
  mode: z.enum(['search', 'person']),
  subject: z.object({ matchConfidence: z.number().min(0).max(1), identityEvidence: z.array(bridgeEvidence).max(12) }).strict().nullable(),
  candidates: z.array(bridgeCandidate).max(25),
  relatives: z.array(bridgeRelative).max(60),
  conflicts: z.array(bridgeConflict).max(20),
  searchesRun: z.array(text(200)).max(60),
}).strict()

export type BridgeEvidence = z.infer<typeof bridgeEvidence>
export type BridgeRelative = z.infer<typeof bridgeRelative>
export type BridgeCandidate = z.infer<typeof bridgeCandidate>
export type BridgeResearch = z.infer<typeof bridgeResearch>
export type BridgePlace = z.infer<typeof bridgePlace>

/** What the site asks a research run: one person to verify (mode `person`) or a search form to match (mode `search`). */
export const bridgeRequest = z.object({
  mode: z.enum(['search', 'person']),
  treeId: z.string().max(40).nullable(),
  personId: z.string().max(40).nullable(),
  identity: z.object({
    given: nullableText(60), middle: nullableText(60), surname: text(60), maidenName: nullableText(60), otherSurnames: z.array(text(60)).max(6),
    sex: z.enum(['M', 'F', 'U']), birthYear: year, birthRange: z.number().int().min(0).max(20), deathYear: year, deathRange: z.number().int().min(0).max(20),
    status: z.enum(RESEARCH_STATUSES), birthPlace: bridgePlace.nullable(),
  }).strict(),
  knownRelatives: z.array(z.object({ name: text(120), relationship: text(40) }).strict()).max(20),
  knownSources: z.array(text(600)).max(20),
  priority: z.number().int().min(0).max(1),
}).strict()
export type BridgeRequest = z.infer<typeof bridgeRequest>

const STRIP_KEYS = new Set(['maxLength', 'minLength', 'maxItems', 'minItems', 'minimum', 'maximum', 'exclusiveMinimum', 'exclusiveMaximum', 'pattern', 'format', '$schema', 'default'])

function strictSchema(node: unknown): unknown {
  if (Array.isArray(node)) return node.map(strictSchema)
  if (!node || typeof node !== 'object') return node
  const out: Record<string, unknown> = {}
  for (const [key, value] of Object.entries(node)) if (!STRIP_KEYS.has(key)) out[key] = strictSchema(value)
  if (out.type === 'object' && out.properties && typeof out.properties === 'object') {
    out.additionalProperties = false
    out.required = Object.keys(out.properties)
  }
  return out
}

/**
 * The contract as a JSON Schema for `codex exec --output-schema`: every object closed and every key required (the
 * structured-output rules), with length and count limits left to the server's own check.
 */
export function bridgeJsonSchema() {
  return strictSchema(z.toJSONSchema(bridgeResearch, { target: 'draft-7', unrepresentable: 'any' })) as Record<string, unknown>
}

/** Everything the PC worker needs from this file: the schema it hands Codex and the denylist its prompt carries. */
export function workerContract() {
  return { version: 1, maxBytes: BRIDGE_RESEARCH_MAX_BYTES, schema: bridgeJsonSchema(), denylist: denylistText().split(', '), sourceTypes: [...SOURCE_TYPES] }
}

export type SanitizedEvidence = BridgeEvidence & { publisher: string; host: string }
export type SanitizeReport = { droppedEvidence: number; droppedRelatives: number; droppedCandidates: number }

const clip = (value: string | null | undefined, max: number) => {
  const cleaned = redactContact((value ?? '').replace(/\s+/g, ' ').trim())
  return cleaned ? cleaned.slice(0, max) : null
}
const cleanName = (value: string | null | undefined) => {
  const cleaned = clip(value, 60)
  return cleaned && /\p{L}/u.test(cleaned) && !/\d/.test(cleaned) && !cleaned.includes('[removed]') ? cleaned : null
}

function cleanPlace(place: BridgePlace | null): BridgePlace | null {
  if (!place) return null
  const kept = cityLevelPlace({ city: clip(place.city, 80), county: clip(place.county, 80), state: clip(place.state, 80), country: clip(place.country, 80) })
  const tidy = (value: string | null) => value && !value.includes('[removed]') ? value : null
  const result = { city: tidy(kept.city), county: tidy(kept.county), state: tidy(kept.state), country: tidy(kept.country) }
  return result.city || result.county || result.state || result.country ? result : null
}

function cleanEvidence(items: readonly BridgeEvidence[], living: boolean, report: SanitizeReport): SanitizedEvidence[] {
  const out: SanitizedEvidence[] = []
  const seen = new Set<string>()
  for (const item of items) {
    const policy = classifySource(item.url)
    if (!policy.allowed) { report.droppedEvidence++; continue }
    const key = `${item.url}|${item.claim}`
    if (seen.has(key)) continue
    seen.add(key)
    const dates = living ? redactFullDates : (value: string | null) => value
    const sourceType: SourceType = policy.knownType ?? item.sourceType
    out.push({
      url: item.url, host: policy.host, publisher: publisherOf(policy.host), sourceType,
      title: dates(clip(item.title, 300)), excerpt: dates(clip(item.excerpt, 300)), claim: dates(clip(item.claim, 300)) ?? '',
      publishedYear: item.publishedYear,
    })
  }
  return out
}

type CleanPerson<T> = Omit<T, 'evidence'> & { evidence: SanitizedEvidence[] }

function cleanPerson<T extends BridgeRelative | BridgeCandidate>(person: T, currentYear: number, report: SanitizeReport): CleanPerson<T> | null {
  const notDead = person.status !== 'deceased' && person.deathYear == null
  const evidence = cleanEvidence(person.evidence, notDead, report)
  if (!evidence.length) return null
  const given = cleanName(person.given)
  const surname = cleanName(person.surname)
  if (!given && !surname) return null
  const birthYear = person.birthYear != null && person.birthYear <= currentYear ? person.birthYear : null
  const deathYear = person.deathYear != null && person.deathYear <= currentYear && (birthYear == null || person.deathYear >= birthYear) ? person.deathYear : null
  return {
    ...person, given, surname, middle: cleanName(person.middle), maidenName: cleanName(person.maidenName),
    otherSurnames: person.otherSurnames.map(cleanName).filter((value): value is string => !!value),
    birthYear, deathYear, birthPlace: cleanPlace(person.birthPlace), deathPlace: person.status === 'deceased' || deathYear != null ? cleanPlace(person.deathPlace) : null,
    evidence,
  } as unknown as CleanPerson<T>
}

export type SanitizedResearch = Omit<BridgeResearch, 'subject' | 'candidates' | 'relatives' | 'conflicts'> & {
  subject: { matchConfidence: number; identityEvidence: SanitizedEvidence[] } | null
  candidates: CleanPerson<BridgeCandidate>[]
  relatives: CleanPerson<BridgeRelative>[]
  conflicts: { field: string; values: string[]; evidence: SanitizedEvidence[] }[]
}

/**
 * Parses and cleans a research result from any path. The shape is checked strictly (extra keys refused), then every
 * evidence item passes the source policy, every text loses contact details, places stop at the city, people supported
 * only by denied evidence are dropped, and anything said about someone not known to be deceased loses full dates.
 */
export function sanitizeResearch(input: unknown, currentYear: number): { ok: true; research: SanitizedResearch; report: SanitizeReport } | { ok: false; error: string } {
  const size = new TextEncoder().encode(JSON.stringify(input ?? null)).byteLength
  if (size > BRIDGE_RESEARCH_MAX_BYTES) return { ok: false, error: 'research result is too large' }
  const parsed = bridgeResearch.safeParse(input)
  if (!parsed.success) return { ok: false, error: 'research result does not match the contract' }
  const raw = parsed.data
  const report: SanitizeReport = { droppedEvidence: 0, droppedRelatives: 0, droppedCandidates: 0 }
  const relatives = raw.relatives.map(item => cleanPerson(item, currentYear, report))
  const candidates = raw.candidates.map(item => cleanPerson(item, currentYear, report))
  report.droppedRelatives = relatives.filter(item => !item).length
  report.droppedCandidates = candidates.filter(item => !item).length
  return {
    ok: true,
    report,
    research: {
      mode: raw.mode,
      subject: raw.subject ? { matchConfidence: raw.subject.matchConfidence, identityEvidence: cleanEvidence(raw.subject.identityEvidence, true, report) } : null,
      candidates: candidates.filter((item): item is CleanPerson<BridgeCandidate> => !!item),
      relatives: relatives.filter((item): item is CleanPerson<BridgeRelative> => !!item),
      conflicts: raw.conflicts.map(conflict => ({ field: clip(conflict.field, 40) ?? 'fact', values: conflict.values.map(value => clip(value, 120)).filter((value): value is string => !!value), evidence: cleanEvidence(conflict.evidence, true, report) })).filter(conflict => conflict.evidence.length && conflict.values.length >= 2),
      searchesRun: raw.searchesRun.map(query => clip(query, 200)).filter((value): value is string => !!value),
    },
  }
}

/**
 * Keeps only the evidence `keep` allows (a grounded answer may cite only the domains its search returned; a Brave answer
 * only the links Brave returned), then drops the people and conflicts left with no evidence.
 */
export function restrictEvidence(research: SanitizedResearch, keep: (evidence: SanitizedEvidence) => boolean): SanitizedResearch {
  const filter = (items: SanitizedEvidence[]) => items.filter(keep)
  return {
    ...research,
    subject: research.subject ? { ...research.subject, identityEvidence: filter(research.subject.identityEvidence) } : null,
    candidates: research.candidates.map(item => ({ ...item, evidence: filter(item.evidence) })).filter(item => item.evidence.length),
    relatives: research.relatives.map(item => ({ ...item, evidence: filter(item.evidence) })).filter(item => item.evidence.length),
    conflicts: research.conflicts.map(item => ({ ...item, evidence: filter(item.evidence) })).filter(item => item.evidence.length),
  }
}
