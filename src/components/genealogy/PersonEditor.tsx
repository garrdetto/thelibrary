import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import { X } from 'lucide-react'
import type { EventKind, Person, Sex } from '../../lib/genealogy/types'
import { EVENT_KINDS, displayName } from '../../lib/genealogy/types'

export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    ref.current?.querySelector<HTMLElement>('input, select, textarea, button')?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); previous?.focus() }
  }, [onClose])
  return <div className="gn-overlay" role="presentation" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <div className="gn-dialog" role="dialog" aria-modal="true" aria-label={title} ref={ref}>
      <header className="gn-dialog-head"><h2>{title}</h2><button type="button" className="gn-icon" onClick={onClose} aria-label="Close"><X size={16}/></button></header>
      {children}
    </div>
  </div>
}

const yearOf = (value: string) => {
  const trimmed = value.trim()
  if (!trimmed) return null
  const number = Number(trimmed)
  return Number.isInteger(number) ? number : NaN
}

export type PersonDraft = { sex: Sex; given: string; middle: string; surname: string; married: string; birthYear: string; birthYearEst: boolean; deathYear: string }

export function draftFrom(person?: Person | null): PersonDraft {
  const birth = person?.names.find(name => name.kind === 'birth') ?? person?.names[0]
  const married = person?.names.find(name => name.kind === 'married')
  return {
    sex: person?.sex ?? 'U', given: birth?.given ?? '', middle: birth?.middle ?? '', surname: birth?.surname ?? '', married: married?.surname ?? '',
    birthYear: person?.birthYear != null ? String(person.birthYear) : '', birthYearEst: person?.birthYearEst ?? false, deathYear: person?.deathYear != null ? String(person.deathYear) : '',
  }
}

export function personPayload(draft: PersonDraft) {
  const names: Record<string, unknown>[] = [{ kind: 'birth', given: draft.given || null, middle: draft.middle || null, surname: draft.surname || null }]
  if (draft.married.trim()) names.push({ kind: 'married', given: draft.given || null, middle: draft.middle || null, surname: draft.married })
  return { sex: draft.sex, birthYear: yearOf(draft.birthYear), birthYearEst: draft.birthYearEst, deathYear: yearOf(draft.deathYear), names }
}

export function PersonEditor({ person, relativeTo, onSave, onClose, busy }: {
  person?: Person | null
  relativeTo?: Person | null
  busy: boolean
  onSave: (payload: ReturnType<typeof personPayload>, relation: 'parent' | 'child' | 'spouse' | null) => void
  onClose: () => void
}) {
  const [draft, setDraft] = useState<PersonDraft>(() => draftFrom(person))
  const [relation, setRelation] = useState<'parent' | 'child' | 'spouse' | ''>(relativeTo ? 'child' : '')
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof PersonDraft>(key: K, value: PersonDraft[K]) => setDraft(current => ({ ...current, [key]: value }))

  function submit(event: FormEvent) {
    event.preventDefault()
    const payload = personPayload(draft)
    if (!draft.surname.trim() && !draft.given.trim()) { setError('Give the person a name.'); return }
    if (Number.isNaN(payload.birthYear) || Number.isNaN(payload.deathYear)) { setError('Years must be whole numbers, like 1898.'); return }
    if (payload.birthYear != null && payload.deathYear != null && payload.deathYear < payload.birthYear) { setError('The death year is before the birth year.'); return }
    setError(null)
    onSave(payload, relation || null)
  }

  return <Dialog title={person ? `Edit ${displayName(person)}` : 'Add a person'} onClose={onClose}>
    <form className="gn-form" onSubmit={submit}>
      {relativeTo && !person && <label className="gn-field gn-wide"><span>Relationship to {displayName(relativeTo)}</span>
        <select value={relation} onChange={event => setRelation(event.target.value as typeof relation)}>
          <option value="">Not related yet</option>
          <option value="parent">Parent of {displayName(relativeTo)}</option>
          <option value="child">Child of {displayName(relativeTo)}</option>
          <option value="spouse">Spouse of {displayName(relativeTo)}</option>
        </select>
      </label>}
      <label className="gn-field"><span>First name</span><input value={draft.given} onChange={event => set('given', event.target.value)} maxLength={60} autoComplete="off"/></label>
      <label className="gn-field"><span>Middle name</span><input value={draft.middle} onChange={event => set('middle', event.target.value)} maxLength={60} autoComplete="off"/></label>
      <label className="gn-field"><span>Last name at birth</span><input value={draft.surname} onChange={event => set('surname', event.target.value)} maxLength={60} autoComplete="off"/></label>
      <label className="gn-field"><span>Married last name</span><input value={draft.married} onChange={event => set('married', event.target.value)} maxLength={60} autoComplete="off"/></label>
      <label className="gn-field"><span>Sex</span>
        <select value={draft.sex} onChange={event => set('sex', event.target.value as Sex)}><option value="U">Unknown</option><option value="F">Female</option><option value="M">Male</option></select>
      </label>
      <label className="gn-field"><span>Birth year</span><input inputMode="numeric" value={draft.birthYear} onChange={event => set('birthYear', event.target.value)} maxLength={4} placeholder="1898"/></label>
      <label className="gn-check"><input type="checkbox" checked={draft.birthYearEst} onChange={event => set('birthYearEst', event.target.checked)}/> Birth year is an estimate</label>
      <label className="gn-field"><span>Death year</span><input inputMode="numeric" value={draft.deathYear} onChange={event => set('deathYear', event.target.value)} maxLength={4} placeholder="Leave empty if living"/></label>
      <p className="gn-hint gn-wide">People with no death record who were born in the last 100 years (or whose birth year is unknown) are treated as living. Living people are researched like everyone else, but addresses and pictures are never kept.</p>
      {error && <p className="gn-error gn-wide" role="alert">{error}</p>}
      <div className="gn-actions gn-wide"><button type="button" className="gn-button ghost" onClick={onClose}>Cancel</button><button type="submit" className="gn-button" disabled={busy}>{person ? 'Save' : 'Add person'}</button></div>
    </form>
  </Dialog>
}

const eventLabels: Record<EventKind, string> = { birth: 'Birth', death: 'Death', marriage: 'Marriage', residence: 'Residence', census: 'Census', military: 'Military service', immigration: 'Immigration', burial: 'Burial', occupation: 'Occupation' }
export const eventLabel = (kind: EventKind) => eventLabels[kind]

export type EventDraft = { kind: EventKind; year: string; dateText: string; city: string; county: string; state: string; country: string; detail: string; sourceTitle: string; sourceUrl: string; citation: string }

export function EventEditor({ person, busy, onSave, onClose }: { person: Person; busy: boolean; onSave: (payload: Record<string, unknown>) => void; onClose: () => void }) {
  const [draft, setDraft] = useState<EventDraft>({ kind: 'birth', year: '', dateText: '', city: '', county: '', state: '', country: '', detail: '', sourceTitle: '', sourceUrl: '', citation: '' })
  const [error, setError] = useState<string | null>(null)
  const set = <K extends keyof EventDraft>(key: K, value: EventDraft[K]) => setDraft(current => ({ ...current, [key]: value }))

  function submit(event: FormEvent) {
    event.preventDefault()
    const year = yearOf(draft.year)
    if (Number.isNaN(year)) { setError('The year must be a whole number.'); return }
    if (draft.sourceUrl && !/^https:\/\//.test(draft.sourceUrl.trim())) { setError('Source links must start with https://.'); return }
    const place = draft.city || draft.county || draft.state || draft.country ? { city: draft.city || null, county: draft.county || null, state: draft.state || null, country: draft.country || null } : null
    const source = draft.sourceTitle.trim() ? { title: draft.sourceTitle.trim(), url: draft.sourceUrl.trim() || null, citation: draft.citation.trim() || null } : null
    setError(null)
    onSave({ kind: draft.kind, year, dateText: draft.dateText || null, place, detail: draft.detail || null, source })
  }

  return <Dialog title={`Add a record for ${displayName(person)}`} onClose={onClose}>
    <form className="gn-form" onSubmit={submit}>
      <label className="gn-field"><span>Kind</span><select value={draft.kind} onChange={event => set('kind', event.target.value as EventKind)}>{EVENT_KINDS.map(kind => <option key={kind} value={kind}>{eventLabels[kind]}</option>)}</select></label>
      <label className="gn-field"><span>Year</span><input inputMode="numeric" value={draft.year} onChange={event => set('year', event.target.value)} maxLength={4}/></label>
      <label className="gn-field gn-wide"><span>Date as written</span><input value={draft.dateText} onChange={event => set('dateText', event.target.value)} maxLength={40} placeholder="12 Mar 1898"/></label>
      <label className="gn-field"><span>City</span><input value={draft.city} onChange={event => set('city', event.target.value)} maxLength={80}/></label>
      <label className="gn-field"><span>County</span><input value={draft.county} onChange={event => set('county', event.target.value)} maxLength={80}/></label>
      <label className="gn-field"><span>State</span><input value={draft.state} onChange={event => set('state', event.target.value)} maxLength={80}/></label>
      <label className="gn-field"><span>Country</span><input value={draft.country} onChange={event => set('country', event.target.value)} maxLength={80}/></label>
      <label className="gn-field gn-wide"><span>Details</span><input value={draft.detail} onChange={event => set('detail', event.target.value)} maxLength={400} placeholder="Farmer, Company B 26th Wisconsin Infantry…"/></label>
      <label className="gn-field gn-wide"><span>Source title</span><input value={draft.sourceTitle} onChange={event => set('sourceTitle', event.target.value)} maxLength={300} placeholder="Find a Grave memorial 12345, FamilySearch record, family bible…"/></label>
      <label className="gn-field gn-wide"><span>Source link</span><input value={draft.sourceUrl} onChange={event => set('sourceUrl', event.target.value)} maxLength={600} placeholder="https://"/></label>
      <label className="gn-field gn-wide"><span>Citation or notes</span><textarea value={draft.citation} onChange={event => set('citation', event.target.value)} maxLength={1000} rows={2}/></label>
      <p className="gn-hint gn-wide">Places are kept at city, county, state and country level. Street addresses are not stored.</p>
      {error && <p className="gn-error gn-wide" role="alert">{error}</p>}
      <div className="gn-actions gn-wide"><button type="button" className="gn-button ghost" onClick={onClose}>Cancel</button><button type="submit" className="gn-button" disabled={busy}>Add record</button></div>
    </form>
  </Dialog>
}

export function RelationEditor({ person, people, busy, onSave, onClose }: { person: Person; people: Person[]; busy: boolean; onSave: (kind: 'parent' | 'child' | 'spouse', otherId: string) => void; onClose: () => void }) {
  const [kind, setKind] = useState<'parent' | 'child' | 'spouse'>('parent')
  const others = people.filter(other => other.id !== person.id).sort((a, b) => displayName(a).localeCompare(displayName(b)))
  const [other, setOther] = useState(others[0]?.id ?? '')
  return <Dialog title={`Link ${displayName(person)} to someone`} onClose={onClose}>
    <form className="gn-form" onSubmit={event => { event.preventDefault(); if (other) onSave(kind, other) }}>
      <label className="gn-field"><span>{displayName(person)} is the…</span><select value={kind} onChange={event => setKind(event.target.value as typeof kind)}><option value="child">child of</option><option value="parent">parent of</option><option value="spouse">spouse of</option></select></label>
      <label className="gn-field"><span>Person</span><select value={other} onChange={event => setOther(event.target.value)}>{others.map(item => <option key={item.id} value={item.id}>{displayName(item)}</option>)}</select></label>
      {!others.length && <p className="gn-hint gn-wide">Add another person first.</p>}
      <div className="gn-actions gn-wide"><button type="button" className="gn-button ghost" onClick={onClose}>Cancel</button><button type="submit" className="gn-button" disabled={busy || !other}>Link</button></div>
    </form>
  </Dialog>
}
