import type { KinGraph, Relation } from './kinship'
import { sideOf } from './relatives'
import type { EventKind, TreeSnapshot } from './types'

export type Branch = 'paternal' | 'maternal' | 'other'
export type MapPoint = { id: string; personId: string; kind: EventKind; year: number; lat: number; lon: number; surname: string; place: string; branch: Branch }
export type MapArc = { personId: string; from: [number, number]; to: [number, number]; birthYear: number; deathYear: number; surname: string; branch: Branch }

export const MAP_START_YEAR = 1850

/**
 * Event dots and birth-to-death arcs for the migration map. Deceased people only (privacy rule 8: place filters and
 * maps are for historic events of the deceased), and only places that have coordinates.
 */
export function mapData(snapshot: TreeSnapshot, relations: Map<string, Relation>, graph: KinGraph) {
  const places = new Map(snapshot.places.map(place => [place.id, place]))
  const persons = new Map(snapshot.persons.map(person => [person.id, person]))
  const branchOf = (personId: string): Branch => {
    const relation = relations.get(personId)
    if (!relation) return 'other'
    const side = sideOf(relation, graph)
    return side === 'paternal' || side === 'maternal' ? side : 'other'
  }
  const points: MapPoint[] = []
  const firstLast = new Map<string, { birth?: MapPoint; death?: MapPoint }>()
  for (const event of snapshot.events) {
    const person = persons.get(event.personId)
    const place = event.placeId ? places.get(event.placeId) : undefined
    if (!person || person.living || event.year == null || !place || place.lat == null || place.lon == null) continue
    const surname = person.names.find(name => name.kind === 'birth')?.surname ?? person.names[0]?.surname ?? 'Unknown'
    const point: MapPoint = { id: event.id, personId: person.id, kind: event.kind, year: event.year, lat: place.lat, lon: place.lon, surname, place: [place.city, place.state, place.country].filter(Boolean).join(', '), branch: branchOf(person.id) }
    points.push(point)
    const entry = firstLast.get(person.id) ?? {}
    if (event.kind === 'birth' || (!entry.birth && event.kind === 'residence')) entry.birth = entry.birth?.kind === 'birth' ? entry.birth : point
    if (event.kind === 'death' || event.kind === 'burial') entry.death = entry.death?.kind === 'death' ? entry.death : point
    firstLast.set(person.id, entry)
  }
  const arcs: MapArc[] = []
  for (const [personId, { birth, death }] of firstLast) {
    if (!birth || !death || (birth.lat === death.lat && birth.lon === death.lon)) continue
    arcs.push({ personId, from: [birth.lon, birth.lat], to: [death.lon, death.lat], birthYear: birth.year, deathYear: death.year, surname: birth.surname, branch: birth.branch })
  }
  const years = points.map(point => point.year)
  return { points, arcs, firstYear: years.length ? Math.min(...years) : MAP_START_YEAR }
}

/** What the map shows at a year: events up to that year, and arcs once the person has died by then. */
export function atYear(data: ReturnType<typeof mapData>, year: number, branches: ReadonlySet<Branch>) {
  return {
    points: data.points.filter(point => point.year <= year && branches.has(point.branch)),
    arcs: data.arcs.filter(arc => arc.deathYear <= year && branches.has(arc.branch)),
  }
}

const PALETTE = ['#4e79a7', '#f28e2b', '#e15759', '#76b7b2', '#59a14f', '#edc948', '#b07aa1', '#ff9da7', '#9c755f', '#bab0ac']

/** A steady colour per surname. */
export function surnameColour(surname: string) {
  let hash = 0
  for (const char of surname.toLowerCase()) hash = (hash * 31 + char.charCodeAt(0)) >>> 0
  return PALETTE[hash % PALETTE.length]
}
