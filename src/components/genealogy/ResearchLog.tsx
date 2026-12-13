import { useEffect, useState } from 'react'
import { getFrom } from './api'

type Entry = { kind: string; status: string; attempts: number; note: string | null }
type LogState = { state: 'loading' } | { state: 'error' } | { state: 'ready'; entries: Entry[] }

const KIND_LABELS: Record<string, string> = {
  'wikitree-person': 'WikiTree profile',
  'wikitree-relatives': 'WikiTree family',
  'bridge-person': 'PC research',
  'web-person': 'Web search',
  'locgov-obituary': 'Library of Congress obituaries',
  'locgov-marriage': 'Library of Congress marriages',
  'locgov-mentions': 'Library of Congress mentions',
  extract: 'Reading a notice',
  summarize: 'Known-for summary',
  geocode: 'Map place',
}
const STATUS_LABELS: Record<string, string> = { done: 'Done', running: 'Running', waiting: 'Waiting', queued: 'Queued', failed: 'Failed' }

/** What each research job for one person did and found, refreshed whenever the tree's job counts change. */
export function ResearchLog({ treeId, personId, version }: { treeId: string; personId: string; version: string }) {
  const [log, setLog] = useState<LogState>({ state: 'loading' })
  useEffect(() => {
    let stopped = false
    getFrom<{ entries: Entry[] }>(`/api/genealogy/research-log?tree=${encodeURIComponent(treeId)}&person=${encodeURIComponent(personId)}`)
      .then(result => { if (!stopped) setLog({ state: 'ready', entries: result.entries }) })
      .catch(() => { if (!stopped) setLog(current => current.state === 'ready' ? current : { state: 'error' }) })
    return () => { stopped = true }
  }, [treeId, personId, version])

  return <section aria-labelledby="gn-drawer-research">
    <h3 id="gn-drawer-research">Research</h3>
    {log.state === 'loading' && <p className="gn-muted small" role="status">Loading what research did…</p>}
    {log.state === 'error' && <p className="gn-muted small">The research log could not be loaded.</p>}
    {log.state === 'ready' && (log.entries.length ? <ul className="gn-drawer-list">{log.entries.map((entry, index) => <li key={`${entry.kind}-${index}`}>
      <strong>{KIND_LABELS[entry.kind] ?? entry.kind}</strong> <span className="gn-tag">{STATUS_LABELS[entry.status] ?? entry.status}</span>
      {entry.note && <p className="gn-muted small">{entry.note}</p>}
    </li>)}</ul> : <p className="gn-muted small">No research has run for this person yet.</p>)}
  </section>
}
