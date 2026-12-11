import type { Sex } from '../../../lib/genealogy/types.js'
import { fetchJson, splitLocation, yearOf, type SourceContext } from './http.js'

export const WIKITREE_API = 'https://api.wikitree.com/api.php'
export const WIKITREE_APP_ID = 'thelibrary-genealogy'
const FIELDS = 'Id,Name,FirstName,MiddleName,LastNameAtBirth,LastNameCurrent,Gender,BirthDate,DeathDate,BirthLocation,DeathLocation,IsLiving,Privacy,Father,Mother'

export type RawWikiTreePerson = {
  Id: number
  Name?: string
  FirstName?: string
  MiddleName?: string
  LastNameAtBirth?: string
  LastNameCurrent?: string
  Gender?: string
  BirthDate?: string
  DeathDate?: string
  BirthLocation?: string
  DeathLocation?: string
  IsLiving?: number
  Privacy?: number
  Father?: number
  Mother?: number
}

export type WikiTreePerson = {
  id: number
  key: string | null
  given: string | null
  middle: string | null
  surname: string | null
  marriedSurname: string | null
  sex: Sex
  living: boolean
  birthYear: number | null
  deathYear: number | null
  birthDate: string | null
  deathDate: string | null
  birthPlace: ReturnType<typeof splitLocation>
  deathPlace: ReturnType<typeof splitLocation>
  fatherId: number | null
  motherId: number | null
  url: string | null
}

const text = (value: string | undefined) => value && value.trim() && value !== 'Unknown' ? value.trim() : null
const realDate = (value: string | undefined) => value && !/^0000/.test(value) ? value : null

/**
 * Normalizes a WikiTree profile as returned, privacy level and all: hidden fields stay missing and are never asked for
 * again. A profile WikiTree marks living (or that has no death date and was born under 100 years ago, decided later by
 * isLiving) keeps only names and sex here.
 */
export function normalizePerson(raw: RawWikiTreePerson): WikiTreePerson {
  const living = raw.IsLiving === 1
  const surname = text(raw.LastNameAtBirth)
  const current = text(raw.LastNameCurrent)
  const sex: Sex = raw.Gender === 'Male' ? 'M' : raw.Gender === 'Female' ? 'F' : 'U'
  const base = { id: raw.Id, key: raw.Name ?? null, given: text(raw.FirstName), middle: text(raw.MiddleName), surname, marriedSurname: current && current !== surname ? current : null, sex, living, url: raw.Name ? `https://www.wikitree.com/wiki/${encodeURIComponent(raw.Name)}` : null }
  if (living) return { ...base, birthYear: null, deathYear: null, birthDate: null, deathDate: null, birthPlace: null, deathPlace: null, fatherId: raw.Father || null, motherId: raw.Mother || null }
  return {
    ...base,
    birthYear: yearOf(realDate(raw.BirthDate)), deathYear: yearOf(realDate(raw.DeathDate)), birthDate: realDate(raw.BirthDate), deathDate: realDate(raw.DeathDate),
    birthPlace: splitLocation(raw.BirthLocation), deathPlace: splitLocation(raw.DeathLocation), fatherId: raw.Father || null, motherId: raw.Mother || null,
  }
}

function url(params: Record<string, string | number>) {
  const search = new URLSearchParams({ appId: WIKITREE_APP_ID, ...Object.fromEntries(Object.entries(params).map(([key, value]) => [key, String(value)])) })
  return `${WIKITREE_API}?${search}`
}

/** Profiles by WikiTree key or id, optionally with `ancestors` generations. */
export async function getPeople(context: SourceContext, keys: (string | number)[], ancestors = 0) {
  const { data, rawKey } = await fetchJson<[{ people?: Record<string, RawWikiTreePerson> }]>(context, 'wikitree', url({ action: 'getPeople', keys: keys.join(','), fields: FIELDS, ...(ancestors ? { ancestors } : {}) }))
  return { people: Object.values(data[0]?.people ?? {}).map(normalizePerson), rawKey }
}

export type WikiTreeRelatives = { person: WikiTreePerson | null; parents: WikiTreePerson[]; spouses: WikiTreePerson[]; children: WikiTreePerson[]; siblings: WikiTreePerson[]; rawKey: string }

type RawRelativesPerson = RawWikiTreePerson & { Parents?: Record<string, RawWikiTreePerson>; Spouses?: Record<string, RawWikiTreePerson>; Children?: Record<string, RawWikiTreePerson>; Siblings?: Record<string, RawWikiTreePerson> }

/** Parents, spouses, children and siblings of one profile. */
export async function getRelatives(context: SourceContext, key: string | number): Promise<WikiTreeRelatives> {
  const { data, rawKey } = await fetchJson<[{ items?: { person?: RawRelativesPerson }[] }]>(context, 'wikitree', url({ action: 'getRelatives', keys: String(key), getParents: 1, getSpouses: 1, getChildren: 1, getSiblings: 1, fields: FIELDS }))
  const raw = data[0]?.items?.[0]?.person
  const list = (group?: Record<string, RawWikiTreePerson>) => Object.values(group ?? {}).map(normalizePerson)
  return { person: raw ? normalizePerson(raw) : null, parents: list(raw?.Parents), spouses: list(raw?.Spouses), children: list(raw?.Children), siblings: list(raw?.Siblings), rawKey }
}

export type WikiTreeQuery = { lastName: string; firstName?: string | null; birthYear?: number | null; deathYear?: number | null; limit?: number }

/** WikiTree's own person search (public profiles only). */
export async function searchPerson(context: SourceContext, query: WikiTreeQuery) {
  const params: Record<string, string | number> = { action: 'searchPerson', LastName: query.lastName, limit: Math.min(query.limit ?? 10, 50), fields: FIELDS }
  if (query.firstName) params.FirstName = query.firstName
  if (query.birthYear) params.BirthDate = query.birthYear
  if (query.deathYear) params.DeathDate = query.deathYear
  const { data, rawKey } = await fetchJson<[{ matches?: RawWikiTreePerson[] }]>(context, 'wikitree', url(params))
  return { people: (data[0]?.matches ?? []).map(normalizePerson), rawKey }
}
