import { foldName, foldVariants, isNickname, nameCodes, sharesCode } from './phonetics'

export type ScorePlace = { city?: string | null; county?: string | null; state?: string | null; country?: string | null }

/** One record's view of a person, as compared by the same-person score. */
export type PersonRecord = {
  given?: string | null
  middle?: string | null
  surnames: readonly (string | null | undefined)[]
  sex?: 'M' | 'F' | 'U' | null
  birthYear?: number | null
  deathYear?: number | null
  place?: ScorePlace | null
  parentNames?: readonly string[]
  spouseNames?: readonly string[]
  sourceIds?: readonly string[]
}

export type MatchScore = { score: number; rejected: boolean; reasons: string[]; independentSources: number }
export type MatchAction = 'merge' | 'review' | 'drop'

export const POINTS = {
  surnameExact: 3,
  surnamePhonetic: 2,
  givenExact: 2,
  givenPartial: 1,
  givenConflict: -3,
  middleMatch: 1,
  middleConflict: -3,
  yearSame: 2,
  yearClose: 1,
  yearNear: 0,
  yearFar: -4,
  sameCity: 1.5,
  sameCounty: 1,
  sameState: 0.5,
  sharedRelative: 2,
  extraSource: 0.5,
  extraSourceMax: 2,
  softFlag: -1,
} as const

export const AUTO_MERGE_SCORE = 8
export const REVIEW_SCORE = 4
export const SAME_PERSON_MAX_YEAR_GAP = 10

const clean = (value: string | null | undefined) => foldName(value ?? '')
const eq = (a: string | null | undefined, b: string | null | undefined) => !!a && !!b && clean(a) === clean(b)

function surnamePoints(left: PersonRecord, right: PersonRecord) {
  const a = left.surnames.filter((name): name is string => !!name && !!clean(name))
  const b = right.surnames.filter((name): name is string => !!name && !!clean(name))
  if (!a.length || !b.length) return { points: 0, reason: null }
  const folded = (names: string[]) => new Set(names.flatMap(name => foldVariants(name)))
  const fb = folded(b)
  if ([...folded(a)].some(name => fb.has(name))) return { points: POINTS.surnameExact, reason: 'same surname' }
  if (a.some(x => b.some(y => sharesCode(nameCodes(x), nameCodes(y))))) return { points: POINTS.surnamePhonetic, reason: 'surname sounds alike' }
  return { points: 0, reason: 'different surname' }
}

function givenPoints(left: PersonRecord, right: PersonRecord) {
  const a = clean(left.given).split(' ')[0] ?? ''
  const b = clean(right.given).split(' ')[0] ?? ''
  if (!a || !b) return { points: 0, reason: null }
  if (a === b) return { points: POINTS.givenExact, reason: 'same first name' }
  const initial = (a.length === 1 && b.startsWith(a)) || (b.length === 1 && a.startsWith(b))
  if (initial || isNickname(a, b)) return { points: POINTS.givenPartial, reason: initial ? 'first initial matches' : 'known nickname' }
  if (sharesCode(nameCodes(a), nameCodes(b)) && (a.startsWith(b) || b.startsWith(a) || a[0] === b[0])) return { points: POINTS.givenPartial, reason: 'first name spelled differently' }
  return { points: POINTS.givenConflict, reason: 'first names differ' }
}

function middlePoints(left: PersonRecord, right: PersonRecord) {
  const a = clean(left.middle)[0]
  const b = clean(right.middle)[0]
  if (!a || !b) return { points: 0, reason: null }
  return a === b ? { points: POINTS.middleMatch, reason: 'middle initial matches' } : { points: POINTS.middleConflict, reason: 'middle initials differ' }
}

function yearPoints(left: PersonRecord, right: PersonRecord) {
  if (left.birthYear == null || right.birthYear == null) return { points: 0, reason: null, gap: null }
  const gap = Math.abs(left.birthYear - right.birthYear)
  if (gap === 0) return { points: POINTS.yearSame, reason: 'same birth year', gap }
  if (gap <= 2) return { points: POINTS.yearClose, reason: `birth years ${gap} apart`, gap }
  if (gap <= 5) return { points: POINTS.yearNear, reason: `birth years ${gap} apart`, gap }
  return { points: POINTS.yearFar, reason: `birth years ${gap} apart`, gap }
}

function placePoints(left: PersonRecord, right: PersonRecord) {
  const a = left.place
  const b = right.place
  if (!a || !b) return { points: 0, reason: null }
  const sameState = eq(a.state, b.state) && (!a.country || !b.country || eq(a.country, b.country))
  if (sameState && eq(a.city, b.city)) return { points: POINTS.sameCity, reason: 'same city' }
  if (sameState && eq(a.county, b.county)) return { points: POINTS.sameCounty, reason: 'same county' }
  if (sameState) return { points: POINTS.sameState, reason: 'same state' }
  return { points: 0, reason: null }
}

function sharedNames(left: readonly string[] = [], right: readonly string[] = []) {
  const keyOf = (name: string) => foldName(name).split(' ').filter(Boolean)
  let shared = 0
  const used = new Set<number>()
  for (const name of left) {
    const a = keyOf(name)
    if (!a.length) continue
    const index = right.findIndex((other, i) => {
      if (used.has(i)) return false
      const b = keyOf(other)
      if (!b.length) return false
      const surnameMatch = a[a.length - 1] === b[b.length - 1] || sharesCode(nameCodes(a[a.length - 1]), nameCodes(b[b.length - 1]))
      const givenMatch = a.length === 1 || b.length === 1 || a[0] === b[0] || isNickname(a[0], b[0])
      return surnameMatch && givenMatch
    })
    if (index >= 0) { used.add(index); shared++ }
  }
  return shared
}

/** Additive same-person score with the reasons behind it; birth years more than 10 apart are a hard reject. */
export function samePersonScore(left: PersonRecord, right: PersonRecord): MatchScore {
  const reasons: string[] = []
  let score = 0
  const add = (part: { points: number; reason: string | null }) => {
    score += part.points
    if (part.reason) reasons.push(`${part.reason} (${part.points >= 0 ? '+' : ''}${part.points})`)
  }
  const years = yearPoints(left, right)
  if (years.gap != null && years.gap > SAME_PERSON_MAX_YEAR_GAP) return { score: -Infinity, rejected: true, reasons: [`birth years ${years.gap} apart (over ${SAME_PERSON_MAX_YEAR_GAP})`], independentSources: 0 }
  if (left.sex && right.sex && left.sex !== 'U' && right.sex !== 'U' && left.sex !== right.sex) return { score: -Infinity, rejected: true, reasons: ['different sex'], independentSources: 0 }
  if (left.deathYear != null && right.deathYear != null && Math.abs(left.deathYear - right.deathYear) > 2) return { score: -Infinity, rejected: true, reasons: [`death years ${Math.abs(left.deathYear - right.deathYear)} apart`], independentSources: 0 }
  add(surnamePoints(left, right))
  add(givenPoints(left, right))
  add(middlePoints(left, right))
  add(years)
  add(placePoints(left, right))
  const relatives = sharedNames(left.parentNames, right.parentNames) + sharedNames(left.spouseNames, right.spouseNames)
  if (relatives) add({ points: relatives * POINTS.sharedRelative, reason: `${relatives} shared ${relatives === 1 ? 'relative' : 'relatives'}` })
  const sources = new Set([...(left.sourceIds ?? []), ...(right.sourceIds ?? [])])
  const independentSources = sources.size
  const extra = Math.min(POINTS.extraSourceMax, Math.max(0, independentSources - 1) * POINTS.extraSource)
  if (extra) add({ points: extra, reason: `${independentSources} independent sources` })
  return { score: Math.round(score * 100) / 100, rejected: false, reasons, independentSources }
}

/** At least 8 with two independent sources merges; 4 to 8 (or 8+ on one source) goes to review; below 4 is dropped. */
export function matchAction(result: Pick<MatchScore, 'score' | 'rejected' | 'independentSources'>): MatchAction {
  if (result.rejected || result.score < REVIEW_SCORE) return 'drop'
  if (result.score >= AUTO_MERGE_SCORE && result.independentSources >= 2) return 'merge'
  return 'review'
}

export type LinkPerson = { id: string; sex?: 'M' | 'F' | 'U' | null; birthYear?: number | null; deathYear?: number | null; lat?: number | null; lon?: number | null }
export type LinkCheck = { ok: boolean; rejects: string[]; flags: string[]; penalty: number }

const done = (rejects: string[], flags: string[]): LinkCheck => ({ ok: rejects.length === 0, rejects, flags, penalty: flags.length * POINTS.softFlag })

/** Hard rules and soft flags for a parent-to-child link. Years only; a missing year skips the rule that needs it. */
export function checkParentLink(parent: LinkPerson, child: LinkPerson, options: { sameYearPlaces?: { parent: { lat: number; lon: number } | null; child: { lat: number; lon: number } | null; moved?: boolean } } = {}): LinkCheck {
  const rejects: string[] = []
  const flags: string[] = []
  if (parent.id === child.id) rejects.push('a person cannot be their own parent')
  const pb = parent.birthYear
  const cb = child.birthYear
  if (pb != null && cb != null) {
    const age = cb - pb
    if (age <= 0) rejects.push('the parent was born in or after the child\'s birth year')
    else if (parent.sex === 'F' && (age < 12 || age > 55)) rejects.push(`mother would be ${age} at the birth`)
    else if (parent.sex === 'M' && (age < 14 || age > 80)) rejects.push(`father would be ${age} at the birth`)
    else if (parent.sex !== 'M' && parent.sex !== 'F' && (age < 12 || age > 80)) rejects.push(`parent would be ${age} at the birth`)
    else if (parent.sex === 'F' && age >= 45) flags.push(`mother was ${age} at the birth`)
  }
  if (cb != null && parent.deathYear != null) {
    if (parent.sex === 'F' && cb > parent.deathYear) rejects.push('child born after the mother\'s death')
    if (parent.sex !== 'F' && cb > parent.deathYear + 1) rejects.push('child born more than 10 months after the father\'s death')
  }
  const places = options.sameYearPlaces
  if (places?.parent && places.child && !places.moved && distanceKm(places.parent, places.child) > 500) flags.push('parent and child more than 500 km apart in the same year')
  for (const person of [parent, child]) if (person.birthYear != null && person.deathYear != null && person.deathYear - person.birthYear > 105) flags.push('lifespan over 105 years')
  return done(rejects, [...new Set(flags)])
}

/** Hard rules and soft flags for a spouse link: marriage before 13 is rejected; an age gap over 25 years is flagged. */
export function checkSpouseLink(left: LinkPerson, right: LinkPerson, marriageYear?: number | null): LinkCheck {
  const rejects: string[] = []
  const flags: string[] = []
  if (left.id === right.id) rejects.push('a person cannot marry themselves')
  if (marriageYear != null) for (const person of [left, right]) if (person.birthYear != null && marriageYear - person.birthYear < 13) rejects.push('marriage before age 13')
  if (left.birthYear != null && right.birthYear != null && Math.abs(left.birthYear - right.birthYear) > 25) flags.push('spouses more than 25 years apart in age')
  return done(rejects, flags)
}

/** True when adding parent -> child would make someone their own ancestor (depth-first search up from the parent). */
export function createsCycle(parentId: string, childId: string, parentsOf: (id: string) => readonly string[]) {
  if (parentId === childId) return true
  const seen = new Set<string>()
  const stack = [parentId]
  while (stack.length) {
    const id = stack.pop()!
    if (id === childId) return true
    if (seen.has(id)) continue
    seen.add(id)
    for (const parent of parentsOf(id)) stack.push(parent)
  }
  return false
}

export function distanceKm(a: { lat: number; lon: number }, b: { lat: number; lon: number }) {
  const rad = Math.PI / 180
  const dLat = (b.lat - a.lat) * rad
  const dLon = (b.lon - a.lon) * rad
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * rad) * Math.cos(b.lat * rad) * Math.sin(dLon / 2) ** 2
  return 2 * 6371 * Math.asin(Math.min(1, Math.sqrt(h)))
}

export function confidenceBadge(score: number, independentSources: number) {
  if (score >= AUTO_MERGE_SCORE && independentSources >= 2) return 'High'
  if (score >= REVIEW_SCORE) return 'Medium'
  return 'Low'
}
