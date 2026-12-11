import { fetchJson, type SourceContext } from './http.js'

export const WIKIDATA_SPARQL = 'https://query.wikidata.org/sparql'

export type NotablePerson = { qid: string; label: string; description: string | null; birthYear: number | null; deathYear: number | null }

/** Exact English label and a birth year within a year of ours; a death date, when given, must match too. */
export function notableQuery(name: string, birthYear: number, deathYear: number | null) {
  const label = name.replace(/["\\]/g, '')
  return `SELECT ?person ?personLabel ?personDescription ?birth ?death WHERE {
  ?person rdfs:label "${label}"@en; wdt:P31 wd:Q5; wdt:P569 ?birth.
  OPTIONAL { ?person wdt:P570 ?death. }
  FILTER(YEAR(?birth) >= ${birthYear - 1} && YEAR(?birth) <= ${birthYear + 1})${deathYear ? `\n  FILTER(YEAR(?death) >= ${deathYear - 1} && YEAR(?death) <= ${deathYear + 1})` : ''}
  SERVICE wikibase:label { bd:serviceParam wikibase:language "en". }
} LIMIT 3`
}

type Binding = { value: string }
type Row = { person: Binding; personLabel?: Binding; personDescription?: Binding; birth?: Binding; death?: Binding }

/** Wikidata entries for a notable person, living or deceased; empty when none or more than one match. */
export async function findNotable(context: SourceContext, name: string, birthYear: number | null, deathYear: number | null): Promise<{ match: NotablePerson | null; rawKey: string | null }> {
  if (!birthYear || !name.trim()) return { match: null, rawKey: null }
  const url = `${WIKIDATA_SPARQL}?${new URLSearchParams({ query: notableQuery(name, birthYear, deathYear), format: 'json' })}`
  const { data, rawKey } = await fetchJson<{ results?: { bindings?: Row[] } }>(context, 'wikidata', url)
  const rows = data.results?.bindings ?? []
  if (rows.length !== 1) return { match: null, rawKey }
  const row = rows[0]
  const year = (binding?: Binding) => binding ? Number(binding.value.slice(0, 4)) || null : null
  return { match: { qid: row.person.value.split('/').pop()!, label: row.personLabel?.value ?? name, description: row.personDescription?.value ?? null, birthYear: year(row.birth), deathYear: year(row.death) }, rawKey }
}
