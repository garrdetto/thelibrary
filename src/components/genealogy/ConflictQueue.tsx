import { Check, X } from 'lucide-react'
import { displayName, lifespan } from '../../lib/genealogy/types'
import type { TreeApi } from './useTree'

/** Disagreements between sources (birth years, a third parent, a survivor listed after a death) waiting for the owner's decision. */
export function ConflictQueue({ api, onSelect }: { api: TreeApi; onSelect?: (id: string) => void }) {
  const snapshot = api.snapshot!
  const conflicts = snapshot.conflicts ?? []
  const sources = new Map(snapshot.sources.map(source => [source.id, source]))
  return <section className="gn-panel gn-review" aria-label="Conflicts to review">
    <div className="gn-review-head"><h3>Conflicts to review</h3><span className="gn-muted small">{conflicts.length ? `${conflicts.length} open` : ''}</span></div>
    {!conflicts.length && <p className="gn-muted">No conflicts. When sources disagree about someone, the disagreement waits here and their card shows a red mark.</p>}
    {conflicts.length > 0 && <ul className="gn-conflicts">{conflicts.map(conflict => {
      const person = api.personById.get(conflict.personId)
      const other = conflict.otherId ? api.personById.get(conflict.otherId) : undefined
      return <li key={conflict.id}>
        <div>
          <span className="gn-badge conflict">{conflict.field}</span>{' '}
          <button type="button" className="gn-link" onClick={() => person && onSelect?.(person.id)}>{person ? `${displayName(person)} (${lifespan(person)})` : 'Removed'}</button>
          {other && <> and <button type="button" className="gn-link" onClick={() => onSelect?.(other.id)}>{displayName(other)}</button></>}
        </div>
        <p className="small">Sources say: {conflict.values.join(' · ')}</p>
        {conflict.evidence.length > 0 && <ul className="gn-drawer-list small">{conflict.evidence.map(item => {
          const source = sources.get(item.sourceId)
          return <li key={`${item.sourceId}${item.value}`}>{source?.url ? <a href={source.url} target="_blank" rel="noopener noreferrer">{source.title ?? source.publisher ?? source.url}</a> : source?.title ?? 'Source'}: {item.value}</li>
        })}</ul>}
        <div className="gn-toolbar">
          <button type="button" className="gn-button ghost" disabled={api.busy} onClick={() => void api.act({ action: 'resolve-conflict', treeId: snapshot.tree.id, conflictId: conflict.id, status: 'resolved' })}><Check size={14} aria-hidden/>Resolved</button>
          <button type="button" className="gn-button ghost" disabled={api.busy} onClick={() => void api.act({ action: 'resolve-conflict', treeId: snapshot.tree.id, conflictId: conflict.id, status: 'dismissed' })}><X size={14} aria-hidden/>Not a real conflict</button>
        </div>
      </li>
    })}</ul>}
  </section>
}
