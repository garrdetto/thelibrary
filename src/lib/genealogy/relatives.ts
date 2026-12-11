import type { KinGraph, Relation } from './kinship'
import type { Person } from './types'

export type KinType = 'ancestor' | 'descendant' | 'sibling' | 'aunt-uncle' | 'niece-nephew' | 'cousin' | 'marriage'
export type Side = 'paternal' | 'maternal' | 'both' | 'none'
export type Confidence = 'High' | 'Medium' | 'Low'

export const KIN_TYPES: { id: KinType; label: string }[] = [
  { id: 'ancestor', label: 'Ancestors' }, { id: 'descendant', label: 'Descendants' }, { id: 'sibling', label: 'Siblings' },
  { id: 'aunt-uncle', label: 'Aunts and uncles' }, { id: 'niece-nephew', label: 'Nieces and nephews' }, { id: 'cousin', label: 'Cousins' }, { id: 'marriage', label: 'By marriage' },
]

export type RelativeRow = { person: Person; relation: Relation; type: KinType; side: Side; confidence: Confidence; weakest: number }

export function kinType(relation: Relation): KinType {
  if (relation.marriages > 0 || relation.segments.length > 1) return 'marriage'
  const { u, d } = relation.segments[0] ?? { u: 0, d: 0 }
  if (d === 0) return 'ancestor'
  if (u === 0) return 'descendant'
  if (u === 1 && d === 1) return 'sibling'
  if (d === 1) return 'aunt-uncle'
  if (u === 1) return 'niece-nephew'
  return 'cousin'
}

/** Paternal or maternal by the home person's first step up (through father or mother); siblings share both. */
export function sideOf(relation: Relation, graph: KinGraph): Side {
  const { steps, nodes } = relation.path
  if (steps[0] !== 'up') return 'none'
  const { u, d } = relation.segments[0] ?? { u: 0, d: 0 }
  if (u === 1 && d >= 1 && !relation.half) return 'both'
  const sex = graph.sexOf(nodes[1])
  return sex === 'M' ? 'paternal' : sex === 'F' ? 'maternal' : 'none'
}

export const confidenceOf = (weakest: number): Confidence => weakest >= 0.9 ? 'High' : weakest >= 0.6 ? 'Medium' : 'Low'
const RANK: Record<Confidence, number> = { Low: 0, Medium: 1, High: 2 }

export function relativeRows(persons: readonly Person[], relations: Map<string, Relation>, graph: KinGraph, rootId: string): RelativeRow[] {
  const rows: RelativeRow[] = []
  for (const person of persons) {
    if (person.id === rootId) continue
    const relation = relations.get(person.id)
    if (!relation) continue
    const weakest = relation.path.edges.reduce((min, edge) => Math.min(min, edge.confidence), 1)
    rows.push({ person, relation, type: kinType(relation), side: sideOf(relation, graph), confidence: confidenceOf(weakest), weakest })
  }
  return rows
}

export type RelativeFilter = {
  types?: ReadonlySet<KinType>
  surname?: string
  side?: 'paternal' | 'maternal' | null
  generation?: number | null
  bornFrom?: number | null
  bornTo?: number | null
  status?: 'living' | 'deceased' | null
  minConfidence?: Confidence | null
}

const fold = (text: string) => text.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()

/** The Relatives table filters. There is deliberately no distance filter (privacy rule 8); birth years of living people never match a range. */
export function filterRows(rows: readonly RelativeRow[], filter: RelativeFilter) {
  const surname = filter.surname ? fold(filter.surname.trim()) : ''
  return rows.filter(row => {
    if (filter.types?.size && !filter.types.has(row.type)) return false
    if (surname && !row.person.names.some(name => name.surname && fold(name.surname).startsWith(surname))) return false
    if (filter.side && row.side !== filter.side && row.side !== 'both') return false
    if (filter.generation != null && row.relation.generation !== filter.generation) return false
    if (filter.bornFrom != null || filter.bornTo != null) {
      if (row.person.living || row.person.birthYear == null) return false
      if (filter.bornFrom != null && row.person.birthYear < filter.bornFrom) return false
      if (filter.bornTo != null && row.person.birthYear > filter.bornTo) return false
    }
    if (filter.status === 'living' && !row.person.living) return false
    if (filter.status === 'deceased' && row.person.living) return false
    if (filter.minConfidence && RANK[row.confidence] < RANK[filter.minConfidence]) return false
    return true
  })
}
