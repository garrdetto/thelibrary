import { useEffect, useMemo, useRef, useState, type ChangeEvent } from 'react'
import { ExternalLink, ImagePlus, Search, Trash2, X } from 'lucide-react'
import type { Person, Source } from '../../lib/genealogy/types'
import { lifespan } from '../../lib/genealogy/types'
import { RESEARCH_STATUS_LABELS, VERIFICATION_LABELS, personVerification } from '../../lib/genealogy/verify'
import { eventLabel } from './PersonEditor'
import { NO_PHOTO_URL } from './PersonCard'
import { personNames, photoUrl } from './TreeChart/model'
import { placeLabel } from './PersonPanel'
import { ResearchLog } from './ResearchLog'
import type { TreeApi } from './useTree'

const PROVIDERS: Record<Source['provider'], string> = { wikitree: 'WikiTree', locgov: 'Library of Congress', wikidata: 'Wikidata', user: 'Added by you', bridge: 'Found by PC research', openai: 'Found by ChatGPT web search', gemini: 'Found by Gemini web search', brave: 'Found by Brave web search' }
const FIELD_LABELS: Record<string, string> = { identity: 'Identifies this person', link: 'Supports a family link' }
const fieldLabel = (field: string) => FIELD_LABELS[field] ?? (field.startsWith('named-as-') ? `Names them as ${field.slice(9).replace('-', ' ')}` : field.startsWith('conflict-') ? `Disagrees about ${field.slice(9)}` : field)
const PHOTO_TYPES = ['image/jpeg', 'image/png', 'image/webp']

/** The side drawer for one person: every record and source behind their card, and their photo. */
export function SourceDrawer({ api, person, relation, onClose, onShowPeople }: { api: TreeApi; person: Person; relation: string; onClose: () => void; onShowPeople: (id: string) => void }) {
  const snapshot = api.snapshot!
  const closeRef = useRef<HTMLButtonElement>(null)
  const [uploading, setUploading] = useState(false)
  const [cacheBust, setCacheBust] = useState(0)
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null
    closeRef.current?.focus()
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => { window.removeEventListener('keydown', onKey); previous?.focus?.() }
  }, [onClose])

  const events = useMemo(() => snapshot.events.filter(event => event.personId === person.id).sort((a, b) => (a.year ?? 9999) - (b.year ?? 9999)), [snapshot, person.id])
  const sources = useMemo(() => {
    const ids = new Set([...events.map(event => event.sourceId), ...snapshot.evidence.filter(item => item.subjectId === person.id).map(item => item.sourceId)].filter((id): id is string => !!id))
    return snapshot.sources.filter(source => ids.has(source.id))
  }, [snapshot, events, person.id])
  const evidenceBySource = useMemo(() => {
    const map = new Map<string, string[]>()
    for (const item of snapshot.evidence) if (item.subjectId === person.id) map.set(item.sourceId, [...(map.get(item.sourceId) ?? []), `${fieldLabel(item.field)}: ${item.value}`])
    return map
  }, [snapshot, person.id])
  const { name, maiden } = personNames(person)
  const openConflicts = (snapshot.conflicts ?? []).filter(item => item.personId === person.id).length
  const verification = personVerification(person.status, openConflicts)
  const research = snapshot.research?.[person.id]
  const src = photoUrl(snapshot.tree.id, person)

  async function upload(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0]
    event.target.value = ''
    if (!file) return
    if (!PHOTO_TYPES.includes(file.type)) { api.setNotice('Choose a JPEG, PNG or WebP picture.'); return }
    if (file.size > 2_000_000) { api.setNotice('Pictures must be under 2 MB.'); return }
    setUploading(true)
    try {
      const response = await fetch(`/api/genealogy/photo?tree=${encodeURIComponent(snapshot.tree.id)}&person=${encodeURIComponent(person.id)}`, { method: 'POST', headers: { 'Content-Type': file.type }, body: file })
      if (!response.ok) throw new Error(((await response.json().catch(() => ({}))) as { error?: string }).error ?? 'The picture could not be saved.')
      await api.refresh()
      setCacheBust(Date.now())
    } catch (error) {
      api.setNotice(error instanceof Error ? error.message : 'The picture could not be saved.')
    } finally {
      setUploading(false)
    }
  }

  return <aside className="gn-drawer" role="dialog" aria-modal="false" aria-labelledby="gn-drawer-title">
    <header className="gn-drawer-head">
      <img src={src ? `${src}&v=${cacheBust}` : NO_PHOTO_URL} alt="" width={72} height={72}/>
      <div>
        <h2 id="gn-drawer-title">{name}</h2>
        {maiden && <p className="gn-muted">born {maiden}</p>}
        <p className="gn-muted">{lifespan(person)} · {relation}</p>
        <p className="gn-inline-badges"><span className={`gn-badge ${verification}`}>{VERIFICATION_LABELS[verification]}</span>{research && <span className="gn-badge">{RESEARCH_STATUS_LABELS[research]}</span>}{openConflicts > 0 && <span className="gn-muted small"> {openConflicts} {openConflicts === 1 ? 'conflict' : 'conflicts'} in review</span>}</p>
      </div>
      <button ref={closeRef} type="button" className="gn-icon" onClick={onClose} aria-label="Close sources"><X size={16}/></button>
    </header>
    <div className="gn-drawer-body">
      {person.living ? <section aria-labelledby="gn-drawer-photo">
        <h3 id="gn-drawer-photo">Photo</h3>
        <p className="gn-muted small">Pictures of living people are not kept.</p>
      </section> : <section aria-labelledby="gn-drawer-photo">
        <h3 id="gn-drawer-photo">Photo</h3>
        <div className="gn-inline">
          <label className={`gn-button ghost${uploading ? ' is-busy' : ''}`}>
            <ImagePlus size={14}/>{person.photoKey ? 'Replace photo' : 'Add photo'}
            <input type="file" accept={PHOTO_TYPES.join(',')} onChange={event => void upload(event)} disabled={uploading} className="visually-hidden"/>
          </label>
          {person.photoKey && <button type="button" className="gn-button ghost" disabled={api.busy} onClick={() => void api.act({ action: 'remove-photo', treeId: snapshot.tree.id, personId: person.id })}><Trash2 size={14}/>Remove photo</button>}
        </div>
        <p className="gn-muted small">JPEG, PNG or WebP under 2 MB. Photos are only ones you upload; research never downloads pictures.</p>
      </section>}
      <section aria-labelledby="gn-drawer-known">
        <h3 id="gn-drawer-known">Known for</h3>
        <p>{person.knownFor ?? <span className="gn-muted">Nothing yet. Research adds a short summary from sources.</span>}</p>
      </section>
      <section aria-labelledby="gn-drawer-events">
        <h3 id="gn-drawer-events">Records</h3>
        {events.length ? <ul className="gn-drawer-list">{events.map(event => <li key={event.id}>
          <strong>{eventLabel(event.kind)}</strong> {event.dateText ?? event.year ?? 'date unknown'}{placeLabel(snapshot, event.placeId) ? `, ${placeLabel(snapshot, event.placeId)}` : ''}
          {event.detail && <span className="gn-muted"> — {event.detail}</span>}
        </li>)}</ul> : <p className="gn-muted">No records yet.</p>}
      </section>
      <section aria-labelledby="gn-drawer-sources">
        <h3 id="gn-drawer-sources">Sources ({sources.length})</h3>
        {sources.length ? <ul className="gn-drawer-list">{sources.map(source => <li key={source.id}>
          <span className="gn-tag">{PROVIDERS[source.provider]}</span>{' '}
          {source.url ? <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title ?? source.url}<ExternalLink size={12} aria-label="(opens in a new tab)"/></a> : source.title ?? 'Untitled source'}
          {(source.publisher || source.sourceType || source.publishedYear) && <p className="gn-muted small">{[source.publisher, source.sourceType?.replace('-', ' '), source.publishedYear].filter(Boolean).join(' · ')}</p>}
          {source.excerpt && <blockquote className="small">{source.excerpt}</blockquote>}
          {source.citation && <p className="gn-muted small">{source.citation}</p>}
          {evidenceBySource.get(source.id)?.map(line => <p key={line} className="small">{line}</p>)}
        </li>)}</ul> : <p className="gn-muted">No sources yet.</p>}
      </section>
      <ResearchLog treeId={snapshot.tree.id} personId={person.id} version={`${snapshot.jobs.queued}-${snapshot.jobs.running}-${snapshot.jobs.waiting ?? 0}-${snapshot.jobs.done}-${snapshot.persons.length}`}/>
      <div className="gn-inline">
        <button type="button" className="gn-button" disabled={api.busy} onClick={() => void api.act({ action: 'research', treeId: snapshot.tree.id, personId: person.id })}><Search size={14}/>Research this person</button>
        <button type="button" className="gn-button ghost" onClick={() => onShowPeople(person.id)}>Edit in People</button>
      </div>
    </div>
  </aside>
}
