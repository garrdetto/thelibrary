import { useState, type FormEvent } from 'react'
import { Globe, Search } from 'lucide-react'
import { searchPersons, type PersonHit, type PersonQuery } from '../../lib/genealogy/search'
import { lifespan, type TreeSnapshot } from '../../lib/genealogy/types'
import { personNames } from './TreeChart/model'

const empty = { lastName: '', firstName: '', middleInitial: '', birthYear: '', yearRange: '2', city: '', state: '', radiusMiles: '' }

/** Finds someone in the tree to pivot to. Last name is required; the rest narrows the list. */
export function PersonSearch({ snapshot, onPick, onSeed, busy = false, title = 'Find a person in this tree' }: { snapshot: TreeSnapshot; onPick: (id: string) => void; title?: string; onSeed?: (query: { lastName: string; firstName: string | null; birthYear: number | null; yearRange: number }) => void; busy?: boolean }) {
  const [form, setForm] = useState(empty)
  const [hits, setHits] = useState<PersonHit[] | null>(null)
  const set = (key: keyof typeof empty) => (event: { target: { value: string } }) => setForm(current => ({ ...current, [key]: event.target.value }))

  function submit(event: FormEvent) {
    event.preventDefault()
    const year = Number.parseInt(form.birthYear, 10)
    const radius = Number.parseFloat(form.radiusMiles)
    const query: PersonQuery = {
      lastName: form.lastName, firstName: form.firstName || undefined, middleInitial: form.middleInitial || undefined,
      birthYear: Number.isFinite(year) ? year : null, yearRange: Number.parseInt(form.yearRange, 10) || 0,
      city: form.city || undefined, state: form.state || undefined, radiusMiles: Number.isFinite(radius) && radius > 0 ? radius : undefined,
    }
    const found = searchPersons(snapshot, query)
    setHits(found)
    if (found.length === 1) { setHits(null); onPick(found[0].person.id) }
  }

  return <form className="gn-psearch" onSubmit={submit} role="search" aria-label={title}>
    <div className="gn-psearch-fields">
      <label className="gn-field"><span>Last name *</span><input required value={form.lastName} onChange={set('lastName')} maxLength={60} autoComplete="off"/></label>
      <label className="gn-field"><span>First name</span><input value={form.firstName} onChange={set('firstName')} maxLength={60} autoComplete="off"/></label>
      <label className="gn-field narrow"><span>Middle initial</span><input value={form.middleInitial} onChange={set('middleInitial')} maxLength={1} autoComplete="off"/></label>
      <label className="gn-field narrow"><span>Born</span><input value={form.birthYear} onChange={set('birthYear')} inputMode="numeric" pattern="\d{3,4}" placeholder="1880"/></label>
      <label className="gn-field narrow"><span>± years</span><select value={form.yearRange} onChange={set('yearRange')}>{['0', '1', '2', '5', '10'].map(value => <option key={value} value={value}>{value}</option>)}</select></label>
      <label className="gn-field"><span>City</span><input value={form.city} onChange={set('city')} maxLength={60} autoComplete="off"/></label>
      <label className="gn-field narrow"><span>State</span><input value={form.state} onChange={set('state')} maxLength={40} autoComplete="off"/></label>
      <label className="gn-field narrow"><span>Within miles</span><input value={form.radiusMiles} onChange={set('radiusMiles')} inputMode="numeric" placeholder="25" disabled={!form.city}/></label>
      <button type="submit" className="gn-button" disabled={!form.lastName.trim()}><Search size={14}/>Find</button>
      {onSeed && <button type="button" className="gn-button ghost" disabled={busy || !form.lastName.trim()} title="Adds public WikiTree matches as candidates and queues research" onClick={() => { const year = Number.parseInt(form.birthYear, 10); onSeed({ lastName: form.lastName.trim(), firstName: form.firstName.trim() || null, birthYear: Number.isFinite(year) ? year : null, yearRange: Number.parseInt(form.yearRange, 10) || 0 }) }}><Globe size={14}/>Search WikiTree</button>}
    </div>
    {hits && <div className="gn-psearch-results" aria-live="polite">
      <p className="gn-muted small">{hits.length === 50 ? 'Showing the best 50 matches.' : `${hits.length} ${hits.length === 1 ? 'match' : 'matches'}.`} <button type="button" className="gn-link" onClick={() => setHits(null)}>Clear</button></p>
      {hits.length === 0 ? <p className="gn-muted">Nobody in this tree matches yet. Try fewer details or a wider year range{onSeed ? ', or use Search WikiTree to add matching people from the public records' : ''}.</p>
        : <ul>{hits.map(hit => <li key={hit.person.id}><button type="button" className="gn-link" onClick={() => { setHits(null); onPick(hit.person.id) }}>
          {personNames(hit.person).name}</button> <span className="gn-muted">{lifespan(hit.person)} · {hit.reasons.join(', ')}</span></li>)}</ul>}
    </div>}
  </form>
}
