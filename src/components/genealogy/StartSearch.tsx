import { useState, type FormEvent } from 'react'
import { ExternalLink, LoaderCircle, Search, TreePine } from 'lucide-react'
import { postAction } from './api'
import type { TreeApi } from './useTree'

type OnlineMatch = { key: string; name: string; birthYear: number | null; deathYear: number | null; birthPlace: string | null; deathPlace: string | null; url: string | null; living?: boolean; hidden?: boolean }

const empty = { lastName: '', firstName: '', birthYear: '', deathYear: '' }
const yearOf = (value: string) => { const year = Number.parseInt(value, 10); return Number.isFinite(year) ? year : null }

/**
 * The one search that builds a whole tree: finds a living or deceased person in the public records, and picking them creates a
 * tree with them as the home person. Research then reaches every parent, spouse and child by itself.
 */
export function StartSearch({ api, compact = false }: { api: TreeApi; compact?: boolean }) {
  const [form, setForm] = useState(empty)
  const [matches, setMatches] = useState<OnlineMatch[] | null>(null)
  const [searching, setSearching] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const set = (key: keyof typeof empty) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [key]: event.target.value }))

  async function submit(event: FormEvent) {
    event.preventDefault()
    if (!form.lastName.trim()) return
    setSearching(true)
    setError(null)
    setMatches(null)
    try {
      const result = await postAction<{ matches: OnlineMatch[] }>({ action: 'find-online', lastName: form.lastName.trim(), firstName: form.firstName.trim() || null, birthYear: yearOf(form.birthYear), deathYear: yearOf(form.deathYear), yearRange: 5 })
      setMatches(result.matches)
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : 'The search failed. Try again.')
    } finally {
      setSearching(false)
    }
  }

  function build(match: OnlineMatch) {
    const surname = form.lastName.trim() || match.name.split(' ').pop() || 'Family'
    void api.act({ action: 'build-tree', key: match.key, name: `${match.name} – ${surname} family`.slice(0, 80) })
  }

  return <section className={compact ? 'gn-start compact' : 'gn-start gn-panel'} aria-label="Build a family tree from one search">
    {!compact && <>
      <h2><TreePine size={18} aria-hidden/> Build a family tree from one search</h2>
      <p className="gn-muted">Search for anyone, living or deceased. Pick the right person and the whole tree builds itself: every parent, grandparent, spouse, child and grandchild the public records reach, each one researched on their own (WikiTree profiles, Library of Congress newspapers and Wikidata). Places stop at the city; addresses and pictures are never kept.</p>
    </>}
    <form className="gn-psearch" onSubmit={event => void submit(event)} role="search" aria-label="Search public family records">
      <div className="gn-psearch-fields">
        <label className="gn-field"><span>Last name *</span><input required value={form.lastName} onChange={set('lastName')} maxLength={60} autoComplete="off"/></label>
        <label className="gn-field"><span>First name</span><input value={form.firstName} onChange={set('firstName')} maxLength={60} autoComplete="off"/></label>
        <label className="gn-field narrow"><span>Born about</span><input value={form.birthYear} onChange={set('birthYear')} inputMode="numeric" pattern="\d{3,4}" placeholder="1880"/></label>
        <label className="gn-field narrow"><span>Died about</span><input value={form.deathYear} onChange={set('deathYear')} inputMode="numeric" pattern="\d{3,4}" placeholder="1950"/></label>
        <button type="submit" className="gn-button" disabled={searching || api.busy || !form.lastName.trim()}>{searching ? <LoaderCircle size={14} className="spin" aria-hidden/> : <Search size={14} aria-hidden/>}Search records</button>
      </div>
    </form>
    {error && <p className="gn-error" role="alert">{error}</p>}
    {matches && <div className="gn-psearch-results" aria-live="polite">
      {matches.length === 0 ? <p className="gn-muted">No record matches. Try only the last name, a different spelling, or leave the years out. Many living people have no public profile; if you are not found, search for a parent or grandparent instead and the tree will build down to you.</p> : <>
        <p className="gn-muted small">{matches.length} {matches.length === 1 ? 'person' : 'people'} found{matches.length >= 500 ? ' (the closest 500; add a first name or year to narrow it)' : ''}. Choose the right one to build the tree. Living people whose details are private are listed after everyone with known years.</p>
        <ul>{matches.map(match => <li key={match.key}>
          <button type="button" className="gn-button ghost" disabled={api.busy} onClick={() => build(match)}><TreePine size={14} aria-hidden/>Build tree</button>{' '}
          <strong>{match.name}</strong> <span className="gn-muted">{match.birthYear == null && match.deathYear == null && match.hidden ? `${match.living ? 'living · ' : ''}details private on WikiTree` : <>{match.birthYear ?? '?'}–{match.deathYear ?? (match.living || (match.birthYear != null && new Date().getFullYear() - match.birthYear < 100) ? 'living' : '?')}</>}{match.birthPlace ? ` · born ${match.birthPlace}` : ''}{match.deathPlace ? ` · died ${match.deathPlace}` : ''}</span>
          {match.url && <> <a href={match.url} target="_blank" rel="noreferrer noopener" aria-label={`Open the WikiTree profile of ${match.name}`}><ExternalLink size={12} aria-hidden/></a></>}
        </li>)}</ul>
      </>}
    </div>}
    {api.busy && <p className="gn-muted small" role="status"><LoaderCircle size={12} className="spin" aria-hidden/> Starting the tree…</p>}
  </section>
}
