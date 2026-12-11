import { foldName, isNameCandidate, jaroWinkler } from './phonetics'
import { distanceKm } from './score'
import type { Person, TreeSnapshot } from './types'

export type PersonQuery = {
  lastName: string
  firstName?: string
  middleInitial?: string
  birthYear?: number | null
  yearRange?: number
  city?: string
  state?: string
  radiusMiles?: number
}

export type PersonHit = { person: Person; score: number; reasons: string[] }

const KM_PER_MILE = 1.609344

/**
 * Finds people in a tree: the last name is required and matches by sound (Daitch–Mokotoff or Metaphone) or close
 * spelling; the other fields narrow the list. Living people match on name only, since their places are never shown.
 */
export function searchPersons(snapshot: TreeSnapshot, query: PersonQuery): PersonHit[] {
  const last = foldName(query.lastName)
  if (!last) return []
  const first = query.firstName ? foldName(query.firstName) : ''
  const initial = query.middleInitial ? foldName(query.middleInitial).slice(0, 1) : ''
  const range = Math.max(0, query.yearRange ?? 2)
  const places = new Map(snapshot.places.map(place => [place.id, place]))
  const placesOf = new Map<string, string[]>()
  for (const event of snapshot.events) if (event.placeId) placesOf.set(event.personId, [...(placesOf.get(event.personId) ?? []), event.placeId])
  const city = query.city ? foldName(query.city) : ''
  const state = query.state ? foldName(query.state) : ''
  const anchor = city ? snapshot.places.find(place => place.lat != null && place.lon != null && foldName(place.city ?? '') === city && (!state || foldName(place.state ?? '') === state)) : undefined
  const hits: PersonHit[] = []
  for (const person of snapshot.persons) {
    let best = 0
    const reasons: string[] = []
    let firstOk = !first
    let initialOk = !initial
    for (const name of person.names) {
      const surname = foldName(name.surname ?? '')
      if (!surname) continue
      const exact = surname === last
      const similar = exact || isNameCandidate(query.lastName, name.surname ?? '')
      if (!similar) continue
      best = Math.max(best, exact ? 3 : 1 + jaroWinkler(surname, last))
      if (first) {
        const given = foldName(name.given ?? '')
        if (given && (given === first || given.startsWith(first) || isNameCandidate(query.firstName!, name.given ?? ''))) firstOk = true
      }
      if (initial && foldName(name.middle ?? '').startsWith(initial)) initialOk = true
    }
    if (!best || !firstOk || !initialOk) continue
    reasons.push(best >= 3 ? 'same last name' : 'last name sounds alike')
    let score = best + (first ? 2 : 0) + (initial ? 1 : 0)
    if (query.birthYear != null) {
      if (person.living || person.birthYear == null || Math.abs(person.birthYear - query.birthYear) > range) continue
      score += 2 - Math.abs(person.birthYear - query.birthYear) / (range + 1)
      reasons.push(`born ${person.birthYear}`)
    }
    if (city || state) {
      if (person.living) continue
      const ids = placesOf.get(person.id) ?? []
      const near = ids.some(placeId => {
        const place = places.get(placeId)
        if (!place) return false
        if (anchor && query.radiusMiles && place.lat != null && place.lon != null) return distanceKm(anchor as { lat: number; lon: number }, place as { lat: number; lon: number }) <= query.radiusMiles * KM_PER_MILE
        return (!city || foldName(place.city ?? '') === city) && (!state || foldName(place.state ?? '') === state)
      })
      if (!near) continue
      score += 1
      reasons.push(query.radiusMiles && anchor ? `within ${query.radiusMiles} miles` : 'same place')
    }
    hits.push({ person, score, reasons })
  }
  return hits.sort((a, b) => b.score - a.score).slice(0, 50)
}
