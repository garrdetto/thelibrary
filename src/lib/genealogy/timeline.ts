import history from './history-context.json'
import type { KinGraph, Relation } from './kinship'
import type { EventKind, Person, Source, TreeSnapshot } from './types'

export type HistoryEvent = { year: number; endYear?: number; title: string; regions: string[] }
export const HISTORY_CONTEXT = history as HistoryEvent[]

export type Lane = { id: string; label: string }
export type Chip = { id: string; personId: string; name: string; kind: EventKind; year: number; source: Source | null }
export type Excerpt = { id: string; personId: string; name: string; year: number; text: string; source: Source }
export type DecadeBand = { decade: number; cells: Map<string, Chip[]>; excerpts: Excerpt[]; background: HistoryEvent[] }

const yearIn = (text: string | null | undefined) => { const match = /\b(1[5-9]\d\d|20\d\d)\b/.exec(text ?? ''); return match ? Number(match[1]) : null }

/**
 * Lanes by branch: one per grandparent line of the home person (the four ways back), one for the close family, and one
 * for anyone else. A person belongs to the grandparent their path to the home person runs through.
 */
export function laneOf(relation: Relation | undefined, rootId: string | null): string {
  if (!relation || !rootId) return 'other'
  const { steps, nodes } = relation.path
  if (steps[0] === 'up' && steps[1] === 'up' && nodes[2]) return `gp:${nodes[2]}`
  if (steps.length <= 2) return 'close'
  return 'other'
}

/** Regions a tree touches: countries and US states of its places ("US-wisconsin"), plus "world". */
export function treeRegions(snapshot: TreeSnapshot) {
  const regions = new Set<string>(['world'])
  for (const place of snapshot.places) {
    if (place.country) regions.add(/united states|usa/i.test(place.country) ? 'US' : place.country)
    if (place.state) { regions.add(place.state); if (!place.country || /united states|usa/i.test(place.country)) { regions.add('US'); regions.add(`US-${place.state.toLowerCase()}`) } }
  }
  return regions
}

const nameOf = (person: Person) => {
  const birth = person.names.find(name => name.kind === 'birth') ?? person.names[0]
  return [birth?.given, birth?.surname].filter(Boolean).join(' ') || 'Unknown'
}

/**
 * Decade bands from the first to the last dated record of a deceased person, with each lane's event chips, loc.gov
 * excerpts (snippet and link) and background events for the tree's regions. Living people are left out.
 */
export function timeline(snapshot: TreeSnapshot, relations: Map<string, Relation>, graph: KinGraph, history: HistoryEvent[] = HISTORY_CONTEXT) {
  const rootId = snapshot.tree.rootPersonId
  const persons = new Map(snapshot.persons.filter(person => !person.living).map(person => [person.id, person]))
  const sources = new Map(snapshot.sources.map(source => [source.id, source]))
  const lanes = new Map<string, Lane>([['close', { id: 'close', label: 'Close family' }]])
  for (const person of persons.values()) {
    const lane = laneOf(relations.get(person.id), rootId)
    if (lane.startsWith('gp:') && !lanes.has(lane)) {
      const grandparent = snapshot.persons.find(item => item.id === lane.slice(3))
      const side = graph.sexOf(relations.get(person.id)!.path.nodes[1]) === 'F' ? "mother's side" : "father's side"
      lanes.set(lane, { id: lane, label: `${grandparent ? nameOf(grandparent) : 'Grandparent'} (${side})` })
    }
  }
  lanes.set('other', { id: 'other', label: 'Others' })
  const chips: (Chip & { lane: string })[] = []
  for (const event of snapshot.events) {
    const person = persons.get(event.personId)
    if (!person || event.year == null) continue
    chips.push({ id: event.id, personId: person.id, name: nameOf(person), kind: event.kind, year: event.year, source: event.sourceId ? sources.get(event.sourceId) ?? null : null, lane: laneOf(relations.get(person.id), rootId) })
  }
  const excerpts: Excerpt[] = []
  for (const item of snapshot.evidence) {
    const person = persons.get(item.subjectId)
    const source = sources.get(item.sourceId)
    if (!person || !source || source.provider !== 'locgov') continue
    const year = yearIn(source.citation) ?? yearIn(source.title)
    if (year == null) continue
    excerpts.push({ id: item.id, personId: person.id, name: nameOf(person), year, text: item.value.slice(0, 400), source })
  }
  const years = [...chips.map(chip => chip.year), ...excerpts.map(excerpt => excerpt.year)]
  if (!years.length) return { lanes: [...lanes.values()], bands: [] as DecadeBand[] }
  const first = Math.floor(Math.min(...years) / 10) * 10
  const last = Math.floor(Math.max(...years) / 10) * 10
  const regions = treeRegions(snapshot)
  const bands: DecadeBand[] = []
  for (let decade = first; decade <= last; decade += 10) {
    const cells = new Map<string, Chip[]>()
    for (const chip of chips) if (chip.year >= decade && chip.year < decade + 10) cells.set(chip.lane, [...(cells.get(chip.lane) ?? []), chip])
    for (const list of cells.values()) list.sort((a, b) => a.year - b.year)
    bands.push({
      decade, cells,
      excerpts: excerpts.filter(excerpt => excerpt.year >= decade && excerpt.year < decade + 10),
      background: history.filter(item => item.year < decade + 10 && (item.endYear ?? item.year) >= decade && item.regions.some(region => regions.has(region))),
    })
  }
  const used = new Set(chips.map(chip => chip.lane))
  return { lanes: [...lanes.values()].filter(lane => used.has(lane.id)), bands }
}
