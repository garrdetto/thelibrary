import { useId, useMemo, useState, type FormEvent } from 'react'
import { ExternalLink, LoaderCircle, Search, TreePine, WifiOff, X } from 'lucide-react'
import { displayName, lifespan } from '../../lib/genealogy/types'
import { CANDIDATE_PATH_LABELS, candidateYears, type SearchCandidate } from '../../lib/genealogy/candidates'
import { looksLikeStreetAddress } from '../../lib/genealogy/living'
import { hasContact } from '../../lib/genealogy/redact'
import { postAction } from './api'
import { useBridgeSearch, type BridgePollState } from './useBridgeSearch'
import type { TreeApi } from './useTree'

type Relationship = 'parent' | 'child' | 'spouse' | 'sibling' | 'grandparent' | 'grandchild' | 'other'
export type StartForm = {
  lastName: string; firstName: string; middleName: string; otherSurnames: string; sex: 'U' | 'M' | 'F'
  birthYear: string; birthRange: string; deathYear: string; deathRange: string; status: 'unknown' | 'living' | 'deceased'
  city: string; county: string; state: string; country: string
  relatives: { name: string; relationship: Relationship }[]
}
type SearchResult = { matches: SearchCandidate[]; note: string | null; bridgeJobId: string | null; bridgeOnline: boolean }

export const EMPTY_START_FORM: StartForm = { lastName: '', firstName: '', middleName: '', otherSurnames: '', sex: 'U', birthYear: '', birthRange: '2', deathYear: '', deathRange: '2', status: 'unknown', city: '', county: '', state: '', country: '', relatives: [] }
const SOURCE_TYPE_LABELS: Record<string, string> = { obituary: 'obituary', 'funeral-home': 'funeral home', newspaper: 'newspaper', 'grave-memorial': 'grave memorial', 'vital-index': 'vital records', census: 'census', military: 'military', immigration: 'immigration', church: 'church', 'public-tree': 'public tree', encyclopedia: 'encyclopedia', archive: 'archive', other: 'other' }
const POLL_LABELS: Record<BridgePollState, string> = {
  idle: '', waiting: 'Waiting for your PC to pick up the search…', running: 'Your PC is searching the web (up to 15 minutes)…', done: 'Your PC finished searching.',
  failed: 'Your PC could not finish the search.', 'gave-up': 'Stopped checking after 16 minutes. The search still runs when your PC is back; search again later to see it.', 'paused-hidden': 'Paused while this page is hidden.',
}

const yearOf = (value: string) => /^\s*\d{3,4}\s*$/.test(value) ? Number.parseInt(value, 10) : null
const rangeOf = (value: string) => Math.min(20, Math.max(0, Number.parseInt(value, 10) || 0))
const nameProblem = (value: string) => value && (/\d/.test(value) || hasContact(value) || looksLikeStreetAddress(value)) ? 'Names only: no numbers or contact details.' : null
const placeProblem = (value: string) => value && (looksLikeStreetAddress(value) || hasContact(value)) ? 'City level only: no street address, PO box, postcode or unit.' : null

/** Checks the form the way the server does, so a mistake shows next to its field before anything is sent. */
export function formProblems(form: StartForm) {
  const problems: Partial<Record<string, string>> = {}
  for (const key of ['lastName', 'firstName', 'middleName', 'otherSurnames'] as const) { const problem = nameProblem(form[key].trim()); if (problem) problems[key] = problem }
  if (!form.lastName.trim()) problems.lastName = 'The last name is required.'
  for (const key of ['city', 'county', 'state', 'country'] as const) { const problem = placeProblem(form[key].trim()); if (problem) problems[key] = problem }
  for (const key of ['birthYear', 'deathYear'] as const) if (form[key].trim() && yearOf(form[key]) == null) problems[key] = 'A year, like 1921.'
  const born = yearOf(form.birthYear), died = yearOf(form.deathYear)
  if (born != null && died != null && died < born) problems.deathYear = 'The death year is before the birth year.'
  form.relatives.forEach((relative, index) => { if (relative.name.trim() && (hasContact(relative.name) || looksLikeStreetAddress(relative.name))) problems[`relative${index}`] = 'Names only: no contact details.' })
  return problems
}

/** The find-online request for a form. */
export function searchBody(form: StartForm) {
  const place = { city: form.city.trim() || null, county: form.county.trim() || null, state: form.state.trim() || null, country: form.country.trim() || null }
  return {
    action: 'find-online', lastName: form.lastName.trim(), firstName: form.firstName.trim() || null, middleName: form.middleName.trim() || null,
    otherSurnames: form.otherSurnames.split(',').map(value => value.trim()).filter(Boolean).slice(0, 6), sex: form.sex,
    birthYear: yearOf(form.birthYear), birthRange: rangeOf(form.birthRange), deathYear: form.status === 'living' ? null : yearOf(form.deathYear), deathRange: rangeOf(form.deathRange),
    status: form.status, birthPlace: place.city || place.county || place.state || place.country ? place : null,
    relatives: form.relatives.filter(relative => relative.name.trim()).slice(0, 10).map(relative => ({ name: relative.name.trim(), relationship: relative.relationship })),
  }
}

/** One search result: a possible minor shows only the name and "Living"; a living person only the birth year and city-level birthplace. */
export function CandidateCard({ candidate, busy, onBuild }: { candidate: SearchCandidate; busy: boolean; onBuild: (candidate: SearchCandidate) => void }) {
  const types = candidate.sourceTypes.map(type => SOURCE_TYPE_LABELS[type] ?? type).join(', ')
  return <li className="gn-candidate">
    <header>
      <strong>{candidate.name}</strong>
      <span className="gn-muted">{candidateYears(candidate)}</span>
      {candidate.possibleMinor && <span className="gn-badge private">Possible minor</span>}
    </header>
    {!candidate.possibleMinor && <>
      {candidate.birthPlace && <span className="gn-muted">Born in {candidate.birthPlace}{candidate.deathPlace && !candidate.living ? ` · died in ${candidate.deathPlace}` : ''}</span>}
      <span className="gn-muted small">Match {Math.round(candidate.confidence * 100)}% · {candidate.sourceCount} {candidate.sourceCount === 1 ? 'source' : 'sources'}{types ? ` (${types})` : ''}</span>
      <span className="gn-path">Found by {candidate.paths.map(path => CANDIDATE_PATH_LABELS[path]).join(', ')}</span>
      {candidate.links.length > 0 && <ul aria-label={`Sources for ${candidate.name}`}>{candidate.links.map(link => <li key={link.url}><a href={link.url} target="_blank" rel="noreferrer noopener">{link.title}<ExternalLink size={11} aria-label="(opens in a new tab)"/></a></li>)}</ul>}
    </>}
    <button type="button" className="gn-button" disabled={busy} onClick={() => onBuild(candidate)} aria-label={`Show the family tree of ${candidate.name}`}><TreePine size={14} aria-hidden/>Show family tree</button>
  </li>
}

function Results({ api, result, surname, onBuilt }: { api: TreeApi; result: SearchResult; surname: string; onBuilt: () => void }) {
  const poll = useBridgeSearch(result.bridgeJobId, result.matches, result.bridgeOnline)
  const build = async (candidate: SearchCandidate) => {
    const done = await api.act({ action: 'build-tree', key: candidate.key, name: `${candidate.name} – ${surname || candidate.surname || 'Family'} family`.slice(0, 80) })
    if (done) onBuilt()
  }
  const pending = poll.state === 'waiting' || poll.state === 'running'
  return <div className="gn-psearch-results" aria-live="polite" aria-busy={pending}>
    {result.note && <p className="gn-muted small">{result.note}</p>}
    {result.bridgeJobId && poll.state !== 'idle' && <p className="gn-poll" role="status">
      {pending ? <LoaderCircle size={13} className="spin" aria-hidden/> : !poll.online ? <WifiOff size={13} aria-hidden/> : null}
      {POLL_LABELS[poll.state]}
      {pending && !poll.online && ' Your PC is offline, so the search runs when it is back.'}
      {poll.pausedUntil && poll.pausedUntil > Date.now() ? ` ChatGPT is paused until ${new Date(poll.pausedUntil).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}.` : ''}
      {poll.state === 'failed' && poll.error ? ` ${poll.error}` : ''}
    </p>}
    {poll.candidates.length === 0 ? (!pending && <p className="gn-muted">No public record matches yet. Try just the first and last name, another spelling, or leave the place and year out.</p>) : <>
      <p className="gn-muted small">{poll.candidates.length} {poll.candidates.length === 1 ? 'person' : 'people'} found. Pick the right one to see their whole family tree.</p>
      <ul className="gn-candidates">{poll.candidates.map(candidate => <CandidateCard key={candidate.key} candidate={candidate} busy={api.busy} onBuild={candidate => void build(candidate)}/>)}</ul>
    </>}
  </div>
}

const US_STATES = new Set(['alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida', 'georgia', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri', 'montana', 'nebraska', 'nevada', 'new hampshire', 'new jersey', 'new mexico', 'new york', 'north carolina', 'north dakota', 'ohio', 'oklahoma', 'oregon', 'pennsylvania', 'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas', 'utah', 'vermont', 'virginia', 'washington', 'west virginia', 'wisconsin', 'wyoming', 'district of columbia',
  'al', 'ak', 'az', 'ar', 'ca', 'co', 'ct', 'de', 'fl', 'ga', 'hi', 'id', 'il', 'in', 'ia', 'ks', 'ky', 'la', 'me', 'md', 'ma', 'mi', 'mn', 'ms', 'mo', 'mt', 'ne', 'nv', 'nh', 'nj', 'nm', 'ny', 'nc', 'nd', 'oh', 'ok', 'or', 'pa', 'ri', 'sc', 'sd', 'tn', 'tx', 'ut', 'vt', 'va', 'wa', 'wv', 'wi', 'wy', 'dc'])
const SUFFIXES = new Set(['jr', 'sr', 'ii', 'iii', 'iv', 'v'])

/**
 * Turns one line like "Cora Mae Quillfeather, Marrowby Ohio 1921" into the search form: the words before the first comma
 * are the name (last word the last name, first word the first name, the rest the middle name), a year is the birth year
 * (a second one the death year), and the words after the comma are the birthplace (a US state is recognised on its own).
 */
export function parseQuery(text: string): StartForm {
  const years = [...text.matchAll(/\b(1[5-9]\d\d|20\d\d)\b/g)].map(match => match[1])
  const plain = text.replace(/\b(1[5-9]\d\d|20\d\d)\b/g, ' ').replace(/[()]/g, ' ')
  const [namePart, ...placeParts] = plain.split(',')
  const words = namePart.trim().split(/\s+/).filter(Boolean).filter((word, index, all) => !(index > 0 && index === all.length - 1 && SUFFIXES.has(word.toLowerCase().replace(/\./g, ''))))
  const form: StartForm = { ...EMPTY_START_FORM, relatives: [] }
  if (words.length === 1) form.lastName = words[0]
  else if (words.length > 1) { form.firstName = words[0]; form.lastName = words[words.length - 1]; form.middleName = words.slice(1, -1).join(' ') }
  if (years[0]) { form.birthYear = years[0]; form.birthRange = '3' }
  if (years[1]) { form.deathYear = years[1]; form.deathRange = '2' }
  const places = placeParts.map(part => part.trim()).filter(Boolean)
  if (places.length === 1) {
    const place = places[0]
    const tail = place.split(/\s+/)
    const last2 = tail.slice(-2).join(' ').toLowerCase()
    if (US_STATES.has(place.toLowerCase())) form.state = place
    else if (tail.length > 2 && US_STATES.has(last2)) { form.city = tail.slice(0, -2).join(' '); form.state = tail.slice(-2).join(' ') }
    else if (tail.length > 1 && US_STATES.has(tail[tail.length - 1].toLowerCase())) { form.city = tail.slice(0, -1).join(' '); form.state = tail[tail.length - 1] }
    else form.city = place
  } else if (places.length === 2) { form.city = places[0]; form.state = places[1] }
  else if (places.length > 2) { form.city = places[0]; form.state = places[1]; form.country = places.slice(2).join(', ') }
  return form
}

/** The tree's own people whose name holds every word typed, best first. */
function inTree(api: TreeApi, text: string) {
  const persons = api.snapshot?.persons ?? []
  const words = text.replace(/\b\d{4}\b/g, ' ').split(',')[0].toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return persons.filter(person => { const name = displayName(person).toLowerCase(); return words.every(word => name.includes(word)) }).slice(0, 8)
}

/**
 * The one search box. Type a name (optionally a year and, after a comma, a place); people already in the open tree show
 * at once, and public records are searched: WikiTree answers at once, the owner's PC (ChatGPT through Codex) searches the
 * web and its people appear when it finishes, and while the PC is offline the server searches the web instead. Picking a
 * person builds their whole family tree and shows it.
 */
export function StartSearch({ api, compact = false, onPick, onBuilt }: { api: TreeApi; compact?: boolean; onPick?: (personId: string) => void; onBuilt?: () => void }) {
  const inputId = useId()
  const [text, setText] = useState('')
  const [asked, setAsked] = useState<{ form: StartForm; text: string } | null>(null)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const local = useMemo(() => asked ? inTree(api, asked.text) : [], [api, asked])
  const clear = () => { setAsked(null); setResult(null); setError(null) }

  async function submit(event: FormEvent) {
    event.preventDefault()
    const form = parseQuery(text)
    const problems = formProblems(form)
    if (problems.lastName && !form.lastName) { setError('Type a name to search, like "Cora Quillfeather".'); return }
    const first = Object.values(problems)[0]
    if (first) { setError(first); return }
    setAsked({ form, text })
    setSearching(true)
    setError(null)
    setResult(null)
    try {
      setResult(await postAction<SearchResult>(searchBody(form)))
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The search failed. Try again.')
    } finally {
      setSearching(false)
    }
  }

  return <section className={compact ? 'gn-start compact' : 'gn-start gn-panel'} aria-label="Search for a person">
    {!compact && <>
      <h2><TreePine size={18} aria-hidden/> Find anyone's family tree</h2>
      <p className="gn-muted">Type a name and pick the right person. Their whole family tree, living or deceased, builds itself from public records. Click anyone in the tree to see their family next.</p>
    </>}
    <form className="gn-onebox" onSubmit={event => void submit(event)} role="search" aria-label="Search for a person">
      <label htmlFor={inputId} className="visually-hidden">Name</label>
      <Search size={16} aria-hidden/>
      <input id={inputId} type="search" value={text} onChange={event => setText(event.target.value)} maxLength={160} autoComplete="off" spellCheck={false}
        placeholder="Name, e.g. Cora Quillfeather, Marrowby Ohio 1921"/>
      <button type="submit" className="gn-button" disabled={searching || api.busy || !text.trim()}>{searching ? <LoaderCircle size={14} className="spin" aria-hidden/> : null}Search</button>
      {(asked || error) && <button type="button" className="gn-icon" aria-label="Clear the search" onClick={clear}><X size={15}/></button>}
    </form>
    {error && <p className="gn-error" role="alert">{error}</p>}
    {local.length > 0 && onPick && <div className="gn-psearch-results">
      <p className="gn-muted small">Already in this tree:</p>
      <ul>{local.map(person => <li key={person.id}><button type="button" className="gn-link" onClick={() => { clear(); setText(''); onPick(person.id) }}>{displayName(person)}</button> <span className="gn-muted">{lifespan(person)}</span></li>)}</ul>
    </div>}
    {searching && <p className="gn-muted small" role="status"><LoaderCircle size={12} className="spin" aria-hidden/> Searching public records…</p>}
    {result && asked && <Results key={result.bridgeJobId ?? 'none'} api={api} result={result} surname={asked.form.lastName.trim()} onBuilt={() => { clear(); setText(''); onBuilt?.() }}/>}
    {api.busy && <p className="gn-muted small" role="status"><LoaderCircle size={12} className="spin" aria-hidden/> Building the family tree…</p>}
  </section>
}
