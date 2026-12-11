import type { EventKind, Sex } from './types'

export const LIVING_WINDOW_YEARS = 100

export type LivingInput = { birthYear: number | null | undefined; deathYear?: number | null }
export type LivingEvent = { kind: EventKind | string; year?: number | null }

/**
 * The single place that decides whether a person counts as living. A person is living when there is no death record
 * (no death year and no death event) and their birth year is unknown or within the last 100 years.
 */
export function isLiving(person: LivingInput, events: readonly LivingEvent[], currentYear: number) {
  if (person.deathYear != null) return false
  if (events.some(event => event.kind === 'death')) return false
  if (person.birthYear == null || !Number.isFinite(person.birthYear)) return true
  return currentYear - person.birthYear < LIVING_WINDOW_YEARS
}

export function currentYearNow() {
  return new Date().getUTCFullYear()
}

export type PlaceholderName = { given?: string | null; middle?: string | null; surname?: string | null }

export type LivingPlaceholder = {
  given: string | null
  middle: string | null
  surname: string | null
  sex: Sex
  relationship: string | null
  sourceId: string | null
}

const clip = (value: string | null | undefined, max = 60) => {
  const text = (value ?? '').replace(/\s+/g, ' ').trim()
  return text ? text.slice(0, max) : null
}

/**
 * Reduces anything said about a living person to a placeholder: names, sex, the relationship and the source that
 * named them. Places, dates, occupations, organizations, photos and every other detail are discarded.
 */
export function toLivingPlaceholder(input: PlaceholderName & { sex?: string | null; relationship?: string | null; sourceId?: string | null } & Record<string, unknown>): LivingPlaceholder {
  const sex: Sex = input.sex === 'M' || input.sex === 'F' ? input.sex : 'U'
  return {
    given: clip(input.given),
    middle: clip(input.middle),
    surname: clip(input.surname),
    sex,
    relationship: clip(input.relationship, 40),
    sourceId: clip(input.sourceId, 80),
  }
}

/** Splits a free-text name such as "John A. Smith" into given, middle and surname. */
export function splitName(full: string): PlaceholderName {
  const parts = full.replace(/[^\p{L}\p{M}'\-. ]/gu, ' ').replace(/\s+/g, ' ').trim().split(' ').filter(Boolean)
  if (!parts.length) return { given: null, middle: null, surname: null }
  if (parts.length === 1) return { given: null, middle: null, surname: parts[0] }
  const surname = parts[parts.length - 1]
  const given = parts[0]
  const middle = parts.slice(1, -1).join(' ') || null
  return { given, middle, surname }
}

const streetPattern = /\d+\s+[\p{L}'.\- ]*\b(st|street|ave|avenue|rd|road|ln|lane|dr|drive|blvd|boulevard|ct|court|way|pl|place|hwy|highway|pkwy|parkway|cir|circle|ter|terrace|apt|suite|unit|box)\b/iu
const poBoxPattern = /\b(p\.?\s*o\.?\s*box|rural route|rr\s*\d|apt\.?\s*\d|#\s*\d)/i
const zipPattern = /\b\d{5}(-\d{4})?\b/

/** True when a place field looks like a street address, PO box or postcode; places are kept at city level and above. */
export function looksLikeStreetAddress(value: string | null | undefined) {
  if (!value) return false
  return streetPattern.test(value) || poBoxPattern.test(value) || zipPattern.test(value)
}

export type PlaceFields = { city?: string | null; county?: string | null; state?: string | null; country?: string | null }

/** City, county, state and country only; any field that looks like a street address is dropped. */
export function cityLevelPlace(input: PlaceFields & Record<string, unknown>): Required<PlaceFields> {
  const keep = (value: unknown) => typeof value === 'string' && !looksLikeStreetAddress(value) ? clip(value, 80) : null
  return { city: keep(input.city), county: keep(input.county), state: keep(input.state), country: keep(input.country) }
}

export const MINOR_YEARS = 18
export const MINOR_PARENT_YEARS = 50

/**
 * A living person who may be under 18: born within the last 18 years, or with no birth year and a parent born within
 * the last 50 years. They show only their name, their relationship and "Living".
 */
export function possibleMinor(person: LivingInput & { living: boolean }, parentBirthYears: readonly (number | null | undefined)[], currentYear: number) {
  if (!person.living) return false
  if (person.birthYear != null) return currentYear - person.birthYear < MINOR_YEARS
  return parentBirthYears.some(year => year != null && currentYear - year < MINOR_PARENT_YEARS)
}
