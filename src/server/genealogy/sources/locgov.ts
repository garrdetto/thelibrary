import { fetchJson, type SourceContext } from './http.js'

export const LOC_SEARCH = 'https://www.loc.gov/collections/chronicling-america/'
const TEXT_HOST = 'https://tile.loc.gov/text-services/'
const PAGE_HOST = /^https?:\/\/www\.loc\.gov\/resource\//

export type LocTemplate = 'obituary' | 'married-woman' | 'marriage' | 'mentions'

export type LocSubject = { given: string | null; surname: string; birthYear: number | null; deathYear: number | null; state?: string | null; husbandGiven?: string | null }

export type LocQuery = { q: string; dates: string; state: string | null; template: LocTemplate }

/**
 * The spec's four templates, one per surname variant, always with a date window (loc.gov rejects queries over 100,000
 * results). Returns null when the dates needed for the window are unknown.
 */
export function buildQuery(template: LocTemplate, subject: LocSubject): LocQuery | null {
  const name = [subject.given, subject.surname].filter(Boolean).join(' ')
  const state = subject.state?.toLowerCase() ?? null
  switch (template) {
    case 'obituary':
      return subject.deathYear && subject.given ? { q: `"${name}"`, dates: `${subject.deathYear}/${subject.deathYear + 1}`, state, template } : null
    case 'married-woman':
      return subject.deathYear && subject.husbandGiven ? { q: `"Mrs. ${subject.husbandGiven} ${subject.surname}"`, dates: `${subject.deathYear}/${subject.deathYear + 1}`, state, template } : null
    case 'marriage':
      return subject.birthYear ? { q: `"${subject.surname}" married`, dates: `${subject.birthYear + 18}/${subject.birthYear + 40}`, state, template } : null
    case 'mentions': {
      if (!subject.given || (!subject.birthYear && !subject.deathYear)) return null
      const from = subject.birthYear ?? subject.deathYear! - 80
      const to = subject.deathYear ?? subject.birthYear! + 90
      return { q: `"${name}"`, dates: `${from}/${Math.max(from, to)}`, state, template }
    }
  }
}

export function searchUrl(query: LocQuery) {
  const params = new URLSearchParams({ q: query.q, dates: query.dates, fo: 'json', c: '50' })
  if (query.state) params.set('fa', `location_state:${query.state}`)
  return `${LOC_SEARCH}?${params}`
}

type RawResult = { id?: string; title?: string; date?: string; url?: string; description?: string[] | string; location_state?: string[]; location_city?: string[]; partof_title?: string[] }

export type LocHit = { id: string; title: string; date: string | null; url: string; snippet: string; state: string | null; city: string | null; paper: string | null }

const first = (value: string[] | string | undefined) => (Array.isArray(value) ? value[0] : value) ?? null

export async function searchNewspapers(context: SourceContext, query: LocQuery) {
  const { data, rawKey } = await fetchJson<{ results?: RawResult[]; pagination?: { of?: number } }>(context, 'locgov', searchUrl(query))
  const hits: LocHit[] = (data.results ?? []).filter(result => result.id && PAGE_HOST.test(result.id.replace('http://', 'https://'))).map(result => ({
    id: result.id!.replace('http://', 'https://'), title: result.title ?? 'Newspaper page', date: result.date ?? null, url: (result.url ?? result.id!).replace('http://', 'https://'),
    snippet: (first(result.description) ?? '').slice(0, 600), state: first(result.location_state), city: first(result.location_city), paper: first(result.partof_title),
  }))
  return { hits, total: data.pagination?.of ?? hits.length, rawKey }
}

/** A window of OCR text around the first match of any of the names, so extraction sees the notice, not the whole page. */
export function textWindow(text: string, names: string[], radius = 1800) {
  const lower = text.toLowerCase()
  const at = names.map(name => lower.indexOf(name.toLowerCase())).filter(index => index >= 0).sort((a, b) => a - b)[0]
  if (at === undefined) return null
  const start = Math.max(0, at - radius / 3)
  return text.slice(start, Math.min(text.length, at + radius))
}

/** The page's OCR text through the text service (its own, higher limit). */
export async function pageText(context: SourceContext, pageId: string) {
  const resourceUrl = `${pageId}${pageId.includes('?') ? '&' : '?'}fo=json`
  const { data } = await fetchJson<{ fulltext_service?: string }>(context, 'locgov', resourceUrl)
  const service = data.fulltext_service
  if (!service || !service.startsWith(TEXT_HOST)) return null
  const { data: text, rawKey } = await fetchJson<Record<string, { full_text?: string }>>(context, 'loctext', service)
  const full = Object.values(text)[0]?.full_text ?? ''
  return full ? { text: full, rawKey } : null
}
