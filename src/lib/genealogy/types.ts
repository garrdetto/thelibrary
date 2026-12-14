export type Sex = 'M' | 'F' | 'U'
export type PersonStatus = 'confirmed' | 'candidate'
export type NameKind = 'birth' | 'married' | 'alias'
export type EventKind = 'birth' | 'death' | 'marriage' | 'residence' | 'census' | 'military' | 'immigration' | 'burial' | 'occupation'
export type EdgeKind = 'parent_of' | 'spouse_of'
export type EdgeStatus = 'confirmed' | 'candidate' | 'rejected'
export type SourceProvider = 'wikitree' | 'locgov' | 'wikidata' | 'user' | 'bridge' | 'openai' | 'gemini' | 'brave'

export const EVENT_KINDS: readonly EventKind[] = ['birth', 'death', 'marriage', 'residence', 'census', 'military', 'immigration', 'burial', 'occupation']
export const NAME_KINDS: readonly NameKind[] = ['birth', 'married', 'alias']

export type PersonName = {
  id: string
  kind: NameKind
  given: string | null
  middle: string | null
  surname: string | null
  folded: string
  dmCodes: string
  mpCodes: string
}

export type Person = {
  id: string
  treeId: string
  sex: Sex
  birthYear: number | null
  birthYearEst: boolean
  deathYear: number | null
  living: boolean
  status: PersonStatus
  knownFor: string | null
  photoKey: string | null
  names: PersonName[]
  /** Living and possibly under 18: shown with only name, relationship and "Living". */
  possibleMinor?: boolean
}

export type Place = {
  id: string
  city: string | null
  county: string | null
  state: string | null
  country: string | null
  lat: number | null
  lon: number | null
}

export type LifeEvent = {
  id: string
  personId: string
  kind: EventKind
  year: number | null
  dateText: string | null
  placeId: string | null
  detail: string | null
  sourceId: string | null
}

export type Edge = {
  id: string
  treeId: string
  fromId: string
  toId: string
  kind: EdgeKind
  confidence: number
  status: EdgeStatus
}

export type Source = {
  id: string
  provider: SourceProvider
  externalId: string | null
  url: string | null
  title: string | null
  citation: string | null
  retrievedAt: number
  sourceType?: string | null
  publisher?: string | null
  publishedYear?: number | null
  excerpt?: string | null
}

export type Evidence = {
  id: string
  subjectId: string
  field: string
  value: string
  sourceId: string
  weight: number
  spanStart: number | null
  spanEnd: number | null
}

export type Tree = {
  id: string
  name: string
  rootPersonId: string | null
  createdAt: number
  updatedAt: number
}

export type MatchItem = {
  id: string
  personA: string
  personB: string
  score: number
  reasons: string[]
  status: 'open' | 'merged' | 'rejected'
}

export type JobSummary = { queued: number; running: number; done: number; failed: number; waiting?: number }

export type ConflictItem = {
  id: string
  personId: string
  otherId: string | null
  field: string
  values: string[]
  evidence: { sourceId: string; value: string }[]
  createdAt: number
}

export type PersonResearch = 'queued' | 'researching' | 'verified' | 'no-records' | 'waiting-pc'

export type BridgeStatus = {
  online: boolean
  checkedInAt: number | null
  version: string | null
  researches: boolean
  pausedUntil: number | null
  queued: number
  running: number
}

export type TreeSnapshot = {
  tree: Tree
  persons: Person[]
  edges: Edge[]
  events: LifeEvent[]
  places: Place[]
  sources: Source[]
  evidence: Evidence[]
  matches: MatchItem[]
  jobs: JobSummary
  conflicts?: ConflictItem[]
  research?: Record<string, PersonResearch>
  bridge?: BridgeStatus | null
}

export function displayName(person: Pick<Person, 'names'>) {
  const birth = person.names.find(name => name.kind === 'birth') ?? person.names[0]
  const married = person.names.find(name => name.kind === 'married')
  if (!birth) return 'Unknown'
  const given = [birth.given, birth.middle].filter(Boolean).join(' ')
  if (married?.surname && married.surname !== birth.surname) return `${[given, married.surname].filter(Boolean).join(' ')} (${birth.surname ?? '?'})`
  return [given, birth.surname].filter(Boolean).join(' ') || 'Unknown'
}

export function primarySurname(person: Pick<Person, 'names'>) {
  return (person.names.find(name => name.kind === 'birth') ?? person.names[0])?.surname ?? null
}

/** The years shown for someone: "1809–1865"; a living person shows only the birth year ("b. 1962 · Living"); a possible minor only "Living". */
export function lifespan(person: Pick<Person, 'birthYear' | 'deathYear' | 'living' | 'birthYearEst'> & { possibleMinor?: boolean }) {
  if (person.possibleMinor) return 'Living'
  if (person.living) return person.birthYear == null ? 'Living' : `b. ${person.birthYearEst ? 'c. ' : ''}${person.birthYear} · Living`
  const born = person.birthYear == null ? '?' : `${person.birthYearEst ? 'c. ' : ''}${person.birthYear}`
  const died = person.deathYear == null ? '?' : String(person.deathYear)
  return `${born}–${died}`
}
