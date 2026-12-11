import { useId, useState, type FormEvent, type ReactNode } from 'react'
import { ExternalLink, LoaderCircle, Plus, Search, TreePine, Trash2, WifiOff } from 'lucide-react'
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
const RELATIONSHIPS: Relationship[] = ['parent', 'child', 'spouse', 'sibling', 'grandparent', 'grandchild', 'other']
const SOURCE_TYPE_LABELS: Record<string, string> = { obituary: 'obituary', 'funeral-home': 'funeral home', newspaper: 'newspaper', 'grave-memorial': 'grave memorial', 'vital-index': 'vital records', census: 'census', military: 'military', immigration: 'immigration', church: 'church', 'public-tree': 'public tree', encyclopedia: 'encyclopedia', archive: 'archive', other: 'other' }
const POLL_LABELS: Record<BridgePollState, string> = {
  idle: '', waiting: 'Waiting for your PC to pick up the search…', running: 'Your PC is searching the web (up to 8 minutes)…', done: 'Your PC finished searching.',
  failed: 'Your PC could not finish the search.', 'gave-up': 'Stopped checking after 10 minutes. The search still runs when your PC is back; search again later to see it.', 'paused-hidden': 'Paused while this page is hidden.',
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
    <button type="button" className="gn-button ghost" disabled={busy} onClick={() => onBuild(candidate)} aria-label={`Build a tree from ${candidate.name}`}><TreePine size={14} aria-hidden/>Build tree</button>
  </li>
}

function Results({ api, result, surname }: { api: TreeApi; result: SearchResult; surname: string }) {
  const poll = useBridgeSearch(result.bridgeJobId, result.matches, result.bridgeOnline)
  const build = (candidate: SearchCandidate) => void api.act({ action: 'build-tree', key: candidate.key, name: `${candidate.name} – ${surname || candidate.surname || 'Family'} family`.slice(0, 80) })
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
    {poll.candidates.length === 0 ? (!pending && <p className="gn-muted">No public record matches yet. Try only the last name, a different spelling, a wider year range, or leave the place out.</p>) : <>
      <p className="gn-muted small">{poll.candidates.length} {poll.candidates.length === 1 ? 'person' : 'people'} found. Choose the right one to build the tree.</p>
      <ul className="gn-candidates">{poll.candidates.map(candidate => <CandidateCard key={candidate.key} candidate={candidate} busy={api.busy} onBuild={build}/>)}</ul>
    </>}
  </div>
}

type FieldProps = { id: string; 'aria-invalid': boolean; 'aria-describedby'?: string }

function Field({ id, label, error, children }: { id: string; label: string; error?: string; children: (props: FieldProps) => ReactNode }) {
  return <div className="gn-field"><label htmlFor={id}>{label}</label>
    {children({ id, 'aria-invalid': !!error, 'aria-describedby': error ? `${id}-error` : undefined })}
    {error && <p id={`${id}-error`} className="gn-field-error">{error}</p>}
  </div>
}

/**
 * The one search that builds a whole tree. WikiTree answers at once; the owner's PC (ChatGPT through Codex) searches the
 * web and its people appear when it finishes; while the PC is offline the server searches the web instead. Picking a
 * person creates a tree with them as the home person, and research reaches every relative from there.
 */
export function StartSearch({ api, compact = false }: { api: TreeApi; compact?: boolean }) {
  const prefix = useId()
  const [form, setForm] = useState<StartForm>(EMPTY_START_FORM)
  const [result, setResult] = useState<SearchResult | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [touched, setTouched] = useState(false)
  const problems = formProblems(form)
  const shown = touched ? problems : {}
  const set = (key: keyof Omit<StartForm, 'relatives'>) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [key]: event.target.value }))
  const setRelative = (index: number, patch: Partial<StartForm['relatives'][number]>) => setForm(current => ({ ...current, relatives: current.relatives.map((relative, at) => at === index ? { ...relative, ...patch } : relative) }))
  const id = (name: string) => `${prefix}-${name}`

  async function submit(event: FormEvent) {
    event.preventDefault()
    setTouched(true)
    if (Object.keys(problems).length) return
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

  return <section className={compact ? 'gn-start compact' : 'gn-start gn-panel'} aria-label="Build a family tree from one search">
    {!compact && <>
      <h2><TreePine size={18} aria-hidden/> Build a family tree from one search</h2>
      <p className="gn-muted">Search for anyone, living or deceased. WikiTree answers at once; your PC searches obituaries, grave memorials, newspapers and public records and adds who it finds. Pick the right person and the whole tree builds itself. Places stop at the city; addresses are never asked for, kept or shown.</p>
    </>}
    <form className="gn-start-form" onSubmit={event => void submit(event)} role="search" aria-label="Search public family records" noValidate>
      <fieldset>
        <legend>Name</legend>
        <Field id={id('last')} label="Last name *" error={shown.lastName}>{props => <input {...props} required value={form.lastName} onChange={set('lastName')} maxLength={60} autoComplete="off"/>}</Field>
        <Field id={id('first')} label="First name" error={shown.firstName}>{props => <input {...props} value={form.firstName} onChange={set('firstName')} maxLength={60} autoComplete="off"/>}</Field>
        <Field id={id('middle')} label="Middle name" error={shown.middleName}>{props => <input {...props} value={form.middleName} onChange={set('middleName')} maxLength={60} autoComplete="off"/>}</Field>
        <Field id={id('other')} label="Maiden or other surnames" error={shown.otherSurnames}>{props => <input {...props} value={form.otherSurnames} onChange={set('otherSurnames')} maxLength={200} placeholder="Comma separated" autoComplete="off"/>}</Field>
        <Field id={id('sex')} label="Sex">{props => <select {...props} value={form.sex} onChange={set('sex')}><option value="U">Unknown</option><option value="F">Female</option><option value="M">Male</option></select>}</Field>
      </fieldset>
      <fieldset>
        <legend>Life</legend>
        <Field id={id('status')} label="Living?">{props => <select {...props} value={form.status} onChange={set('status')}><option value="unknown">Not sure</option><option value="living">Living</option><option value="deceased">Deceased</option></select>}</Field>
        <div className="gn-range">
          <Field id={id('born')} label="Born about" error={shown.birthYear}>{props => <input {...props} value={form.birthYear} onChange={set('birthYear')} inputMode="numeric" maxLength={4} placeholder="1921"/>}</Field>
          <Field id={id('bornr')} label="± years">{props => <input {...props} type="number" min={0} max={20} value={form.birthRange} onChange={set('birthRange')}/>}</Field>
        </div>
        {form.status !== 'living' && <div className="gn-range">
          <Field id={id('died')} label="Died about" error={shown.deathYear}>{props => <input {...props} value={form.deathYear} onChange={set('deathYear')} inputMode="numeric" maxLength={4} placeholder="1990"/>}</Field>
          <Field id={id('diedr')} label="± years">{props => <input {...props} type="number" min={0} max={20} value={form.deathRange} onChange={set('deathRange')}/>}</Field>
        </div>}
      </fieldset>
      <fieldset>
        <legend>Birthplace (city level only)</legend>
        <Field id={id('city')} label="City or town" error={shown.city}>{props => <input {...props} value={form.city} onChange={set('city')} maxLength={80} autoComplete="off"/>}</Field>
        <Field id={id('county')} label="County" error={shown.county}>{props => <input {...props} value={form.county} onChange={set('county')} maxLength={80} autoComplete="off"/>}</Field>
        <Field id={id('state')} label="State or province" error={shown.state}>{props => <input {...props} value={form.state} onChange={set('state')} maxLength={80} autoComplete="off"/>}</Field>
        <Field id={id('country')} label="Country" error={shown.country}>{props => <input {...props} value={form.country} onChange={set('country')} maxLength={80} autoComplete="off"/>}</Field>
      </fieldset>
      <fieldset>
        <legend>Known relatives</legend>
        {form.relatives.map((relative, index) => <div className="gn-relative" key={index}>
          <Field id={id(`rel${index}`)} label="Name" error={shown[`relative${index}`]}>{props => <input {...props} value={relative.name} onChange={event => setRelative(index, { name: event.target.value })} maxLength={120} autoComplete="off"/>}</Field>
          <Field id={id(`relk${index}`)} label="Relationship">{props => <select {...props} value={relative.relationship} onChange={event => setRelative(index, { relationship: event.target.value as Relationship })}>{RELATIONSHIPS.map(kind => <option key={kind} value={kind}>{kind}</option>)}</select>}</Field>
          <button type="button" className="gn-icon" aria-label={`Remove relative ${index + 1}`} onClick={() => setForm(current => ({ ...current, relatives: current.relatives.filter((_, at) => at !== index) }))}><Trash2 size={14}/></button>
        </div>)}
        {form.relatives.length < 10 && <button type="button" className="gn-button ghost" onClick={() => setForm(current => ({ ...current, relatives: [...current.relatives, { name: '', relationship: 'parent' }] }))}><Plus size={14} aria-hidden/>Add a relative</button>}
      </fieldset>
      <div className="gn-start-actions">
        <button type="submit" className="gn-button" disabled={searching || api.busy}>{searching ? <LoaderCircle size={14} className="spin" aria-hidden/> : <Search size={14} aria-hidden/>}Search records</button>
        {touched && Object.keys(problems).length > 0 && <span className="gn-field-error" role="alert">Fix the marked fields to search.</span>}
      </div>
    </form>
    {searching && <p className="gn-muted small" role="status"><LoaderCircle size={12} className="spin" aria-hidden/> Searching WikiTree and starting the web search…</p>}
    {error && <p className="gn-error" role="alert">{error}</p>}
    {result && <Results key={result.bridgeJobId ?? 'none'} api={api} result={result} surname={form.lastName.trim()}/>}
    {api.busy && <p className="gn-muted small" role="status"><LoaderCircle size={12} className="spin" aria-hidden/> Starting the tree…</p>}
  </section>
}
