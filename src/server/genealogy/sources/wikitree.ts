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

/** WikiTree privacy levels below 50 (Public) keep the profile's dates and family private; their full birth date is never kept. */
export const WIKITREE_PUBLIC_PRIVACY = 50

const text = (value: string | undefined) => value && value.trim() && value !== 'Unknown' ? value.trim() : null
const realDate = (value: string | undefined) => value && !/^0000/.test(value) ? value : null

/**
 * Normalizes a WikiTree profile as returned, privacy level and all: hidden fields stay missing and are never asked for
 * again. A full birth date is kept only for a public profile of someone with a recorded death; everyone else keeps the
 * year alone. Places are cut to city level.
 */
export function normalizePerson(raw: RawWikiTreePerson): WikiTreePerson {
  const living = raw.IsLiving === 1
  const privateProfile = raw.Privacy != null && raw.Privacy < WIKITREE_PUBLIC_PRIVACY
  const surname = text(raw.LastNameAtBirth)
  const current = text(raw.LastNameCurrent)
  const sex: Sex = raw.Gender === 'Male' ? 'M' : raw.Gender === 'Female' ? 'F' : 'U'
  const base = { id: raw.Id, key: raw.Name ?? null, given: text(raw.FirstName), middle: text(raw.MiddleName), surname, marriedSurname: current && current !== surname ? current : null, sex, living, url: raw.Name ? `https://www.wikitree.com/wiki/${encodeURIComponent(raw.Name)}` : null }
  return {
    ...base,
    birthYear: yearOf(realDate(raw.BirthDate)), deathYear: yearOf(realDate(raw.DeathDate)),
    birthDate: living || privateProfile || !realDate(raw.DeathDate) ? null : realDate(raw.BirthDate), deathDate: realDate(raw.DeathDate),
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

export type WikiTreeQuery = { lastName: string; firstName?: string | null; birthYear?: number | null; deathYear?: number | null; yearSpread?: number; livingOnly?: boolean; limit?: number; start?: number }

export const WIKITREE_LAST_SEARCHABLE_BIRTH_YEAR = 1940
export const WIKITREE_PAGE = 100
export const WIKITREE_MAX_RESULTS = 500

export class WikiTreeRefused extends Error {}

type SearchAnswer = [{ status?: number | string; total?: number | string; matches?: RawWikiTreePerson[] }]
const refusedAnswer = (data: SearchAnswer) => typeof data[0]?.status === 'string' && !!data[0].status && !data[0].matches

/**
 * WikiTree's own person search (public profiles only). WikiTree refuses birth and death years after 1940 from anyone
 * not signed in, so those are left out of the request and callers filter by year themselves; any other refusal is
 * thrown, and never cached. `start` pages through the results, `limit` at most 100 a page.
 */
export async function searchPerson(context: SourceContext, query: WikiTreeQuery) {
  const params: Record<string, string | number> = { action: 'searchPerson', LastName: query.lastName, lastNameMatch: 'all', limit: Math.max(1, Math.min(query.limit ?? 10, WIKITREE_PAGE)), fields: FIELDS }
  if (query.firstName) params.FirstName = query.firstName
  if (query.livingOnly) params.isLiving = 1
  const datable = (value: number | null | undefined) => value != null && value <= WIKITREE_LAST_SEARCHABLE_BIRTH_YEAR
  const birthSearchable = datable(query.birthYear)
  const deathSearchable = datable(query.deathYear)
  if (birthSearchable) params.BirthDate = query.birthYear!
  if (deathSearchable) params.DeathDate = query.deathYear!
  if ((birthSearchable || deathSearchable) && query.yearSpread) { params.dateSpread = Math.min(Math.max(query.yearSpread, 1), 20); params.dateInclude = 'both' }
  if (query.start) params.start = query.start
  const { data, rawKey } = await fetchJson<SearchAnswer>(context, 'wikitree', url(params), answer => !refusedAnswer(answer))
  const status = data[0]?.status
  if (refusedAnswer(data)) throw new WikiTreeRefused(String(status))
  const matches = data[0]?.matches ?? []
  return { people: matches.filter(raw => raw.Id || raw.Name).map(normalizePerson), rawKey, birthYearSent: birthSearchable, deathYearSent: deathSearchable, total: Number(data[0]?.total ?? matches.length) || matches.length }
}

/** Every page of a search, up to `max` profiles (WikiTree pages by 100). */
export async function searchAll(context: SourceContext, query: Omit<WikiTreeQuery, 'start' | 'limit'>, max = WIKITREE_MAX_RESULTS) {
  const first = await searchPerson(context, { ...query, limit: WIKITREE_PAGE })
  const people = [...first.people]
  const total = Math.min(first.total, max)
  for (let start = WIKITREE_PAGE; start < total && people.length < max; start += WIKITREE_PAGE) {
    const page = await searchPerson(context, { ...query, limit: WIKITREE_PAGE, start })
    if (!page.people.length) break
    people.push(...page.people)
  }
  return { ...first, people: people.slice(0, max), total: first.total }
}
