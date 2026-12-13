import { useMemo } from 'react'
import { KinGraph, relationshipsFrom, type Relation } from '../../../lib/genealogy/kinship'
import { computeLayout, type Layout, type LayoutView } from '../../../lib/genealogy/layout'
import type { Person, TreeSnapshot } from '../../../lib/genealogy/types'
import { personVerification } from '../../../lib/genealogy/verify'
import type { CardData } from '../PersonCard'

export function personNames(person: Person) {
  if (!person.names.length) return { name: 'Not yet named', maiden: null }
  const birth = person.names.find(name => name.kind === 'birth') ?? person.names[0]
  const married = person.names.find(name => name.kind === 'married')
  const given = [birth?.given, birth?.middle].filter(Boolean).join(' ')
  if (married?.surname && birth?.surname && married.surname !== birth.surname) return { name: [given, married.surname].filter(Boolean).join(' ') || 'Unknown', maiden: birth.surname }
  return { name: [given, birth?.surname].filter(Boolean).join(' ') || 'Unknown', maiden: null }
}

export function photoUrl(treeId: string, person: Person) {
  return person.photoKey ? `/api/genealogy/photo?tree=${encodeURIComponent(treeId)}&person=${encodeURIComponent(person.id)}` : null
}

export function useGraph(snapshot: TreeSnapshot) {
  return useMemo(() => new KinGraph(snapshot.persons, snapshot.edges), [snapshot])
}

export function useRelations(graph: KinGraph, rootId: string | null) {
  return useMemo(() => rootId ? relationshipsFrom(graph, rootId) : new Map<string, Relation>(), [graph, rootId])
}

export function useCardData(snapshot: TreeSnapshot, relations: Map<string, Relation>) {
  return useMemo(() => {
    const places = new Map(snapshot.places.map(place => [place.id, place]))
    const cityOf = new Map<string, string>()
    const sources = new Map<string, Set<string>>()
    for (const event of snapshot.events) {
      if (event.placeId && (event.kind === 'birth' || (event.kind === 'death' && !cityOf.has(event.personId)))) {
        const place = places.get(event.placeId)
        const city = place?.city ?? place?.county ?? place?.state ?? null
        if (city) cityOf.set(event.personId, city)
      }
      if (event.sourceId) sources.set(event.personId, (sources.get(event.personId) ?? new Set()).add(event.sourceId))
    }
    for (const item of snapshot.evidence) sources.set(item.subjectId, (sources.get(item.subjectId) ?? new Set()).add(item.sourceId))
    const conflicts = new Map<string, number>()
    for (const item of snapshot.conflicts ?? []) conflicts.set(item.personId, (conflicts.get(item.personId) ?? 0) + 1)
    const data = new Map<string, CardData>()
    for (const person of snapshot.persons) {
      const names = personNames(person)
      data.set(person.id, {
        person, ...names, city: cityOf.get(person.id) ?? null, relation: relations.get(person.id)?.label ?? 'Not connected', sources: sources.get(person.id)?.size ?? 0,
        verification: personVerification(person.status, conflicts.get(person.id) ?? 0), conflicts: conflicts.get(person.id) ?? 0,
        research: snapshot.research?.[person.id] ?? null, photoUrl: photoUrl(snapshot.tree.id, person),
      })
    }
    return data
  }, [snapshot, relations])
}

export function useLayout(snapshot: TreeSnapshot, graph: KinGraph, relations: Map<string, Relation>, rootId: string | null, view: LayoutView): Layout | null {
  return useMemo(() => {
    if (!rootId) return null
    const birth = new Map(snapshot.persons.map(person => [person.id, person.birthYear]))
    const candidate = new Set(snapshot.edges.filter(edge => edge.status === 'candidate').map(edge => edge.id))
    return computeLayout({ graph, rootId, relations, birthYear: id => birth.get(id) ?? null, candidateEdges: candidate, view })
  }, [snapshot, graph, relations, rootId, view])
}
