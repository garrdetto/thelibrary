import { useMemo, useState } from 'react'
import { CalendarPlus, Link2, Pencil, Star, Trash2, UserPlus } from 'lucide-react'
import type { Person, TreeSnapshot } from '../../lib/genealogy/types'
import { displayName, lifespan } from '../../lib/genealogy/types'
import { EventEditor, PersonEditor, RelationEditor, eventLabel } from './PersonEditor'
import type { TreeApi } from './useTree'

export const NO_PHOTO = '/images/genealogy/no-photo.svg'

export function placeLabel(snapshot: TreeSnapshot, placeId: string | null) {
  const place = placeId ? snapshot.places.find(item => item.id === placeId) : null
  if (!place) return null
  return [place.city, place.county && !place.city ? `${place.county} County` : null, place.state, place.country].filter(Boolean).join(', ')
}

export function relativesOf(snapshot: TreeSnapshot, personId: string) {
  const parents: string[] = []
  const children: string[] = []
  const spouses: string[] = []
  for (const edge of snapshot.edges) {
    if (edge.kind === 'parent_of' && edge.toId === personId) parents.push(edge.fromId)
    if (edge.kind === 'parent_of' && edge.fromId === personId) children.push(edge.toId)
    if (edge.kind === 'spouse_of' && (edge.fromId === personId || edge.toId === personId)) spouses.push(edge.fromId === personId ? edge.toId : edge.fromId)
  }
  return { parents, children, spouses }
}

type Editing = null | { kind: 'edit' } | { kind: 'add' } | { kind: 'event' } | { kind: 'link' }

export function PersonPanel({ api, person, onSelect }: { api: TreeApi; person: Person; onSelect: (id: string) => void }) {
  const snapshot = api.snapshot!
  const [editing, setEditing] = useState<Editing>(null)
  const events = useMemo(() => snapshot.events.filter(event => event.personId === person.id), [snapshot, person.id])
  const relatives = useMemo(() => relativesOf(snapshot, person.id), [snapshot, person.id])
  const sourceCount = new Set([...events.map(event => event.sourceId), ...snapshot.evidence.filter(item => item.subjectId === person.id).map(item => item.sourceId)].filter(Boolean)).size
  const birth = events.find(event => event.kind === 'birth')
  const death = events.find(event => event.kind === 'death')
  const isRoot = snapshot.tree.rootPersonId === person.id
  const treeId = snapshot.tree.id
  const edgeFor = (otherId: string) => snapshot.edges.find(edge => (edge.fromId === person.id && edge.toId === otherId) || (edge.toId === person.id && edge.fromId === otherId))

  const group = (label: string, ids: string[]) => <div className="gn-rel-group">
    <h4>{label}</h4>
    {ids.length ? <ul>{ids.map(id => {
      const other = api.personById.get(id)
      const edge = edgeFor(id)
      return <li key={id}>
        <button type="button" className="gn-link" onClick={() => onSelect(id)}>{other ? displayName(other) : 'Unknown'}</button>
        <span className="gn-muted">{other ? lifespan(other) : ''}</span>
        {edge?.status === 'candidate' && <span className="gn-badge medium">Candidate</span>}
        {edge && <button type="button" className="gn-icon" aria-label={`Remove the link to ${other ? displayName(other) : 'this person'}`} onClick={() => void api.act({ action: 'delete-edge', treeId, edgeId: edge.id })}><Trash2 size={13}/></button>}
      </li>
    })}</ul> : <p className="gn-muted">None recorded</p>}
  </div>

  return <section className="gn-panel gn-person" aria-label={displayName(person)}>
    <div className="gn-person-head">
      <img src={NO_PHOTO} width={96} height={96} alt="" className="gn-photo"/>
      <div>
        <h3>{displayName(person)}</h3>
        <p className="gn-muted">{lifespan(person)}{birth?.placeId ? ` · born ${placeLabel(snapshot, birth.placeId)}` : ''}{death?.placeId ? ` · died ${placeLabel(snapshot, death.placeId)}` : ''}</p>
        <p className="gn-tags">
          {person.living ? <span className="gn-badge private">Living · private</span> : <span className="gn-badge">Deceased</span>}
          <span className={`gn-badge ${person.status === 'confirmed' ? 'high' : 'medium'}`}>{person.status === 'confirmed' ? 'Confirmed' : 'Candidate'}</span>
          <span className="gn-badge">{sourceCount} {sourceCount === 1 ? 'source' : 'sources'}</span>
          {isRoot && <span className="gn-badge high">Home person</span>}
        </p>
      </div>
    </div>
    <p className="gn-known">{person.living ? 'Private' : person.knownFor ?? 'No summary yet.'}</p>
    <div className="gn-toolbar">
      <button type="button" className="gn-button ghost" onClick={() => setEditing({ kind: 'edit' })}><Pencil size={14}/>Edit</button>
      <button type="button" className="gn-button ghost" onClick={() => setEditing({ kind: 'add' })}><UserPlus size={14}/>Add relative</button>
      <button type="button" className="gn-button ghost" onClick={() => setEditing({ kind: 'link' })}><Link2 size={14}/>Link existing</button>
      <button type="button" className="gn-button ghost" onClick={() => setEditing({ kind: 'event' })}><CalendarPlus size={14}/>Add record</button>
      {!isRoot && <button type="button" className="gn-button ghost" onClick={() => void api.act({ action: 'set-root', treeId, personId: person.id })}><Star size={14}/>Make home person</button>}
      <button type="button" className="gn-button ghost danger" onClick={() => { if (window.confirm(`Delete ${displayName(person)} and their records? This cannot be undone.`)) void api.act({ action: 'delete-person', treeId, personId: person.id }) }}><Trash2 size={14}/>Delete</button>
    </div>
    <div className="gn-rels">{group('Parents', relatives.parents)}{group('Spouses', relatives.spouses)}{group('Children', relatives.children)}</div>
    <h4>Records</h4>
    {events.length ? <ul className="gn-events">{events.map(event => {
      const source = event.sourceId ? snapshot.sources.find(item => item.id === event.sourceId) : null
      return <li key={event.id}>
        <strong>{eventLabel(event.kind)}</strong>
        <span>{event.dateText ?? event.year ?? ''}</span>
        <span className="gn-muted">{placeLabel(snapshot, event.placeId) ?? ''}{event.detail ? ` · ${event.detail}` : ''}</span>
        {source && (source.url ? <a href={source.url} target="_blank" rel="noreferrer noopener">{source.title ?? 'Source'}</a> : <span className="gn-muted">{source.title}</span>)}
        <button type="button" className="gn-icon" aria-label="Delete this record" onClick={() => void api.act({ action: 'delete-event', treeId, eventId: event.id })}><Trash2 size={13}/></button>
      </li>
    })}</ul> : <p className="gn-muted">No records yet. Add a birth, death, census or other record with its source.</p>}

    {editing?.kind === 'edit' && <PersonEditor person={person} busy={api.busy} onClose={() => setEditing(null)} onSave={async payload => { if (await api.act({ action: 'update-person', treeId, personId: person.id, person: payload })) setEditing(null) }}/>}
    {editing?.kind === 'add' && <PersonEditor relativeTo={person} busy={api.busy} onClose={() => setEditing(null)} onSave={async (payload, relation) => {
      const result = await api.act({ action: 'add-person', treeId, person: payload, relation: relation ? { kind: relation, personId: person.id } : undefined })
      if (result) setEditing(null)
    }}/>}
    {editing?.kind === 'event' && <EventEditor person={person} busy={api.busy} onClose={() => setEditing(null)} onSave={async payload => { if (await api.act({ action: 'add-event', treeId, personId: person.id, ...payload })) setEditing(null) }}/>}
    {editing?.kind === 'link' && <RelationEditor person={person} people={snapshot.persons} busy={api.busy} onClose={() => setEditing(null)} onSave={async (kind, otherId) => { if (await api.act({ action: 'add-relationship', treeId, kind, personId: person.id, otherId })) setEditing(null) }}/>}
  </section>
}
