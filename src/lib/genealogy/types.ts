export type Sex = 'M' | 'F' | 'U'
export type PersonStatus = 'confirmed' | 'candidate'
export type NameKind = 'birth' | 'married' | 'alias'
export type EventKind = 'birth' | 'death' | 'marriage' | 'residence' | 'census' | 'military' | 'immigration' | 'burial' | 'occupation'
export type EdgeKind = 'parent_of' | 'spouse_of'
export type EdgeStatus = 'confirmed' | 'candidate' | 'rejected'
export type SourceProvider = 'wikitree' | 'locgov' | 'wikidata' | 'user'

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

export type JobSummary = { queued: number; running: number; done: number; failed: number }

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

export function lifespan(person: Pick<Person, 'birthYear' | 'deathYear' | 'living' | 'birthYearEst'>) {
  if (person.living) return person.birthYear == null ? 'Living' : `${person.birthYearEst ? 'c. ' : ''}${person.birthYear}–living`
  const born = person.birthYear == null ? '?' : `${person.birthYearEst ? 'c. ' : ''}${person.birthYear}`
  const died = person.deathYear == null ? '?' : String(person.deathYear)
  return `${born}–${died}`
}
