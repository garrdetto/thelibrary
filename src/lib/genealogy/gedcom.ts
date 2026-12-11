import type { EventKind, Person, TreeSnapshot } from './types'

const TAGS: Record<EventKind, string> = { birth: 'BIRT', death: 'DEAT', marriage: 'MARR', residence: 'RESI', census: 'CENS', military: 'EVEN', immigration: 'IMMI', burial: 'BURI', occupation: 'OCCU' }
const MONTHS = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC']

const clean = (text: string) => text.replace(/[\r\n]+/g, ' ').replace(/@/g, '@@').trim()

function gedDate(year: number | null, text: string | null) {
  if (text) {
    const match = text.match(/^(\d{1,2})\s+([A-Za-z]{3})[a-z]*\.?\s+(\d{4})$/)
    if (match && MONTHS.includes(match[2].toUpperCase())) return `${Number(match[1])} ${match[2].toUpperCase()} ${match[3]}`
  }
  return year != null ? String(year) : null
}

export type GedcomOptions = { includeLiving?: boolean; now?: Date }

/**
 * GEDCOM 5.5.1 (lineage-linked, UTF-8). Living people are left out unless `includeLiving` is set; when included they
 * keep birth years only and no residence, and a possible minor keeps only the name, family links and "Living". Places
 * are city, county, state, country; no addresses or pictures are written.
 */
export function exportGedcom(snapshot: TreeSnapshot, options: GedcomOptions = {}) {
  const included = snapshot.persons.filter(person => !person.living || options.includeLiving)
  const ids = new Map(included.map((person, index) => [person.id, `@I${index + 1}@`]))
  const sourceIds = new Map(snapshot.sources.map((source, index) => [source.id, `@S${index + 1}@`]))
  const places = new Map(snapshot.places.map(place => [place.id, [place.city, place.county, place.state, place.country].filter(Boolean).join(', ')]))
  const lines: string[] = []
  const add = (level: number, tag: string, value?: string | null) => lines.push(`${level} ${tag}${value ? ` ${clean(value)}` : ''}`)
  const now = options.now ?? new Date()

  add(0, 'HEAD')
  add(1, 'SOUR', 'THELIBRARY')
  add(2, 'NAME', 'the library genealogy')
  add(1, 'DATE', `${now.getUTCDate()} ${MONTHS[now.getUTCMonth()]} ${now.getUTCFullYear()}`)
  add(1, 'GEDC')
  add(2, 'VERS', '5.5.1')
  add(2, 'FORM', 'LINEAGE-LINKED')
  add(1, 'CHAR', 'UTF-8')

  const families = new Map<string, { husband?: string; wife?: string; children: Set<string>; marriage?: { year: number | null; dateText: string | null; place: string | null } }>()
  const familyKey = (a?: string, b?: string) => [a ?? '', b ?? ''].sort().join('+')
  const parentsOf = new Map<string, string[]>()
  for (const edge of snapshot.edges) {
    if (edge.kind === 'parent_of') parentsOf.set(edge.toId, [...(parentsOf.get(edge.toId) ?? []), edge.fromId])
  }
  const byId = new Map(snapshot.persons.map(person => [person.id, person]))
  const roles = (a: string | undefined, b: string | undefined) => {
    const pa = a ? byId.get(a) : undefined
    const pb = b ? byId.get(b) : undefined
    if (pa?.sex === 'F' || pb?.sex === 'M') return { husband: b, wife: a }
    return { husband: a, wife: b }
  }
  for (const edge of snapshot.edges) {
    if (edge.kind !== 'spouse_of' || !ids.has(edge.fromId) || !ids.has(edge.toId)) continue
    const key = familyKey(edge.fromId, edge.toId)
    if (!families.has(key)) families.set(key, { ...roles(edge.fromId, edge.toId), children: new Set() })
  }
  for (const [child, parents] of parentsOf) {
    if (!ids.has(child)) continue
    const kept = parents.filter(parent => ids.has(parent)).slice(0, 2)
    if (!kept.length) continue
    const key = familyKey(kept[0], kept[1])
    const family = families.get(key) ?? { ...roles(kept[0], kept[1]), children: new Set<string>() }
    family.children.add(child)
    families.set(key, family)
  }
  const familyIds = new Map([...families.keys()].map((key, index) => [key, `@F${index + 1}@`]))
  for (const event of snapshot.events) {
    if (event.kind !== 'marriage') continue
    for (const family of families.values()) if (family.husband === event.personId || family.wife === event.personId) family.marriage ??= { year: event.year, dateText: event.dateText, place: event.placeId ? places.get(event.placeId) ?? null : null }
  }

  const writeName = (person: Person) => {
    const birth = person.names.find(name => name.kind === 'birth') ?? person.names[0]
    for (const name of [birth, ...person.names.filter(item => item !== birth)]) {
      if (!name) continue
      const given = [name.given, name.middle].filter(Boolean).join(' ')
      add(1, 'NAME', `${given} /${name.surname ?? ''}/`.trim())
      if (name.kind === 'married') add(2, 'TYPE', 'married')
      if (name.kind === 'alias') add(2, 'TYPE', 'aka')
    }
  }

  for (const person of included) {
    add(0, `${ids.get(person.id)} INDI`)
    writeName(person)
    if (person.possibleMinor) {
      add(1, 'NOTE', 'Living')
      for (const [key, family] of families) {
        if (family.husband === person.id || family.wife === person.id) add(1, 'FAMS', familyIds.get(key)!)
        if (family.children.has(person.id)) add(1, 'FAMC', familyIds.get(key)!)
      }
      continue
    }
    add(1, 'SEX', person.sex)
    for (const event of snapshot.events.filter(item => item.personId === person.id && item.kind !== 'marriage' && !(person.living && item.kind === 'residence'))) {
      const tag = TAGS[event.kind]
      add(1, tag, event.kind === 'occupation' ? event.detail : null)
      if (event.kind === 'military') add(2, 'TYPE', 'Military service')
      const date = gedDate(event.year, person.living ? null : event.dateText)
      if (date) add(2, 'DATE', date)
      const place = event.placeId ? places.get(event.placeId) : null
      if (place) add(2, 'PLAC', place)
      if (event.detail && event.kind !== 'occupation') add(2, 'NOTE', event.detail)
      if (event.sourceId && sourceIds.has(event.sourceId)) add(2, 'SOUR', sourceIds.get(event.sourceId)!)
    }
    if (person.knownFor) add(1, 'NOTE', person.knownFor)
    for (const [key, family] of families) {
      if (family.husband === person.id || family.wife === person.id) add(1, 'FAMS', familyIds.get(key)!)
      if (family.children.has(person.id)) add(1, 'FAMC', familyIds.get(key)!)
    }
  }
  for (const [key, family] of families) {
    add(0, `${familyIds.get(key)} FAM`)
    if (family.husband && ids.has(family.husband)) add(1, 'HUSB', ids.get(family.husband)!)
    if (family.wife && ids.has(family.wife)) add(1, 'WIFE', ids.get(family.wife)!)
    if (family.marriage) {
      add(1, 'MARR')
      const date = gedDate(family.marriage.year, family.marriage.dateText)
      if (date) add(2, 'DATE', date)
      if (family.marriage.place) add(2, 'PLAC', family.marriage.place)
    }
    for (const child of family.children) add(1, 'CHIL', ids.get(child)!)
  }
  const usedSources = new Set(snapshot.events.filter(event => ids.has(event.personId)).map(event => event.sourceId).filter(Boolean))
  for (const source of snapshot.sources) {
    if (!usedSources.has(source.id)) continue
    add(0, `${sourceIds.get(source.id)} SOUR`)
    add(1, 'TITL', source.title ?? source.provider)
    if (source.citation) add(1, 'TEXT', source.citation.slice(0, 240))
    if (source.url) add(1, 'NOTE', source.url)
  }
  add(0, 'TRLR')
  return lines.join('\r\n') + '\r\n'
}
