import { GitMerge, ScanSearch, X } from 'lucide-react'
import { displayName, lifespan, type Person } from '../../lib/genealogy/types'
import type { TreeApi } from './useTree'

function Side({ person }: { person: Person | undefined }) {
  if (!person) return <div className="gn-review-side gn-muted">Removed</div>
  return <div className="gn-review-side"><strong>{displayName(person)}</strong><span className="gn-muted">{lifespan(person)}</span></div>
}

/** Possible duplicates waiting for a decision: merge into the left person, or mark as different people. */
export function ReviewQueue({ api, onSelect }: { api: TreeApi; onSelect?: (id: string) => void }) {
  const snapshot = api.snapshot!
  const treeId = snapshot.tree.id
  const open = snapshot.matches.filter(match => match.status === 'open')
  return <section className="gn-panel gn-review" aria-label="Possible duplicates">
    <div className="gn-review-head">
      <h3>Possible duplicates</h3>
      <button type="button" className="gn-button ghost" disabled={api.busy} onClick={() => void api.act({ action: 'scan-duplicates', treeId })}><ScanSearch size={14}/>Scan the tree</button>
    </div>
    {!open.length && <p className="gn-muted">Nothing waiting. Scanning merges clear duplicates (8 points or more with two independent sources) and lists the rest here.</p>}
    {open.length > 0 && <ul className="gn-review-list">{open.map(match => {
      const a = api.personById.get(match.personA)
      const b = api.personById.get(match.personB)
      return <li key={match.id}>
        <div className="gn-review-pair">
          <button type="button" className="gn-link" onClick={() => a && onSelect?.(a.id)}><Side person={a}/></button>
          <span className="gn-badge medium">{match.score.toFixed(1)} pts</span>
          <button type="button" className="gn-link" onClick={() => b && onSelect?.(b.id)}><Side person={b}/></button>
        </div>
        <p className="gn-muted">{match.reasons.join(' · ')}</p>
        <div className="gn-toolbar">
          <button type="button" className="gn-button ghost" disabled={api.busy || !a || !b} onClick={() => void api.act({ action: 'merge-persons', treeId, keepId: match.personA, dropId: match.personB })}><GitMerge size={14}/>Same person, merge</button>
          <button type="button" className="gn-button ghost" disabled={api.busy} onClick={() => void api.act({ action: 'resolve-match', treeId, matchId: match.id, status: 'rejected' })}><X size={14}/>Different people</button>
        </div>
      </li>
    })}</ul>}
  </section>
}
