import { lazy, Suspense, useEffect, useMemo, useState, type KeyboardEvent, type ReactNode } from 'react'
import { LoaderCircle, Search, Trash2 } from 'lucide-react'
import { displayName, lifespan } from '../../lib/genealogy/types'
import { useTree, type TreeApi } from './useTree'
import { PersonPanel } from './PersonPanel'
import { ReviewQueue } from './ReviewQueue'
import { ConflictQueue } from './ConflictQueue'
import { BridgeBadge } from './BridgeBadge'
import { StartSearch } from './StartSearch'
import { Explorer, type ExplorerRequest } from './tabs/Explorer'
import { Related } from './tabs/Related'
import { Relatives } from './tabs/Relatives'
import { Timeline } from './tabs/Timeline'

const MigrationMap = lazy(() => import('./tabs/MigrationMap').then(module => ({ default: module.MigrationMap })))

const TABS = [
  { id: 'explorer', label: 'Explorer' },
  { id: 'related', label: 'How related' },
  { id: 'relatives', label: 'Relatives' },
  { id: 'map', label: 'Map' },
  { id: 'timeline', label: 'Timeline' },
  { id: 'people', label: 'People' },
] as const

type TabId = typeof TABS[number]['id']

function tabFromHash(): TabId {
  if (typeof window === 'undefined') return 'explorer'
  const id = window.location.hash.slice(1)
  return TABS.find(tab => tab.id === id)?.id ?? 'explorer'
}

function useHashTab() {
  const [tab, setTab] = useState<TabId>('explorer')
  useEffect(() => {
    const sync = () => setTab(tabFromHash())
    sync()
    window.addEventListener('hashchange', sync)
    return () => window.removeEventListener('hashchange', sync)
  }, [])
  const go = (id: TabId) => { if (window.location.hash !== `#${id}`) window.history.pushState(null, '', `#${id}`); setTab(id) }
  return [tab, go] as const
}

function Tabs({ tab, go }: { tab: TabId; go: (id: TabId) => void }) {
  const move = (event: KeyboardEvent, index: number) => {
    const step = event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0
    if (!step) return
    event.preventDefault()
    const next = TABS[(index + step + TABS.length) % TABS.length]
    go(next.id)
    document.getElementById(`gn-tab-${next.id}`)?.focus()
  }
  return <div className="gn-tabs" role="tablist" aria-label="Genealogy views">
    {TABS.map((item, index) => <button key={item.id} id={`gn-tab-${item.id}`} type="button" role="tab" aria-selected={tab === item.id} aria-controls={`gn-panel-${item.id}`} tabIndex={tab === item.id ? 0 : -1} className={tab === item.id ? 'is-active' : ''} onClick={() => go(item.id)} onKeyDown={event => move(event, index)}>{item.label}</button>)}
  </div>
}

function TreeBar({ api }: { api: TreeApi }) {
  if (api.status.state !== 'ready') return null
  const { trees, snapshot } = api.status
  return <div className="gn-treebar">
    {trees.length > 0 && <label className="gn-field"><span>Tree</span>
      <select value={snapshot?.tree.id ?? ''} onChange={event => api.selectTree(event.target.value)}>{trees.map(tree => <option key={tree.id} value={tree.id}>{tree.name}</option>)}</select>
    </label>}
    {snapshot && <span className="gn-muted gn-count" aria-live="polite">{snapshot.persons.length} people · {snapshot.jobs.queued + snapshot.jobs.running ? `researching: ${snapshot.jobs.queued + snapshot.jobs.running} steps left (keep this page open)` : snapshot.jobs.waiting ? 'waiting for your PC' : 'research idle'}{snapshot.jobs.failed ? ` · ${snapshot.jobs.failed} failed` : ''}</span>}
    {snapshot && <BridgeBadge bridge={snapshot.bridge} jobs={snapshot.jobs}/>}
    {snapshot && snapshot.jobs.failed > 0 && <button type="button" className="gn-link" disabled={api.busy} onClick={() => void api.act({ action: 'retry-research', treeId: snapshot.tree.id })}>Retry failed research</button>}
    {snapshot && <button type="button" className="gn-icon" aria-label={`Delete the tree ${snapshot.tree.name}`} onClick={() => { if (window.confirm(`Delete the tree "${snapshot.tree.name}" and everyone in it? This cannot be undone.`)) void api.act({ action: 'delete-tree', treeId: snapshot.tree.id }) }}><Trash2 size={15}/></button>}
  </div>
}

function People({ api, initial }: { api: TreeApi; initial: string | null }) {
  const snapshot = api.snapshot!
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(initial ?? snapshot.tree.rootPersonId)
  useEffect(() => { if (selected && !api.personById.has(selected)) setSelected(snapshot.tree.rootPersonId) }, [api.personById, selected, snapshot.tree.rootPersonId])
  const list = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return snapshot.persons.filter(person => !needle || displayName(person).toLowerCase().includes(needle)).sort((a, b) => displayName(a).localeCompare(displayName(b)))
  }, [snapshot.persons, query])
  const person = selected ? api.personById.get(selected) : null

  if (!snapshot.persons.length) return <div className="gn-empty"><p>This tree is empty. Search for a person above to build their family tree.</p></div>

  return <div className="gn-people">
    <aside className="gn-panel gn-list" aria-label="People in this tree">
      <div className="gn-search"><Search size={14} aria-hidden/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter by name" aria-label="Filter people by name"/></div>
      <ul>{list.map(item => <li key={item.id}><button type="button" className={item.id === selected ? 'is-active' : ''} aria-current={item.id === selected} onClick={() => setSelected(item.id)}>
        <span>{displayName(item)}</span><small>{lifespan(item)}</small>
      </button></li>)}</ul>
      {!list.length && <p className="gn-muted">Nobody matches that name.</p>}
    </aside>
    <div className="gn-stack">
      {person ? <PersonPanel api={api} person={person} onSelect={setSelected}/> : <div className="gn-empty"><p>Choose someone from the list.</p></div>}
      <ConflictQueue api={api} onSelect={setSelected}/>
      <ReviewQueue api={api} onSelect={setSelected}/>
    </div>
  </div>
}

export default function GenealogyApp() {
  const api = useTree()
  const [tab, go] = useHashTab()
  const [peopleFocus, setPeopleFocus] = useState<string | null>(null)
  const showPeople = (id: string) => { setPeopleFocus(id); go('people') }
  const [request, setRequest] = useState<ExplorerRequest | null>(null)
  const explore = (id: string, open: boolean) => { setRequest(current => ({ id, open, n: (current?.n ?? 0) + 1 })); go('explorer') }
  const ready = api.status.state === 'ready' && !!api.snapshot && api.snapshot.persons.length > 0
  const panel = (id: string, child: ReactNode) => <div id={`gn-panel-${id}`} role="tabpanel" aria-labelledby={`gn-tab-${id}`}>{child}</div>
  const searchBox = api.status.state === 'ready' && <StartSearch api={api} compact={!!api.snapshot} onPick={id => explore(id, false)} onBuilt={() => go('explorer')}/>
  return <div className="gn-app">
    {api.snapshot && searchBox}
    <TreeBar api={api}/>
    {api.notice && <p className="gn-error" role="alert">{api.notice} <button type="button" className="gn-link" onClick={() => api.setNotice(null)}>Dismiss</button></p>}
    {api.info && <p className="gn-info" role="status">{api.info} <button type="button" className="gn-link" onClick={() => api.setInfo(null)}>Dismiss</button></p>}
    {api.status.state === 'loading' && <div className="gn-gate" role="status"><LoaderCircle size={22} className="spin" aria-hidden/><p>Loading your trees…</p></div>}
    {api.status.state === 'error' && <div className="gn-gate" role="alert"><h2>Could not load your trees</h2><p>{api.status.message}</p><button type="button" className="gn-button" onClick={() => void api.reload()}>Try again</button></div>}
    {api.status.state === 'ready' && !api.snapshot && searchBox}
    {api.status.state === 'ready' && api.snapshot && api.snapshot.persons.length > 0 && <Tabs tab={tab} go={go}/>}
    {api.status.state === 'ready' && api.snapshot && (api.snapshot.persons.length === 0 || tab === 'people') && <div id="gn-panel-people" role="tabpanel" aria-labelledby="gn-tab-people"><People key={peopleFocus ?? 'list'} api={api} initial={peopleFocus}/></div>}
    {ready && tab === 'explorer' && panel('explorer', <Explorer key={api.snapshot!.tree.id} api={api} onShowPeople={showPeople} request={request}/>)}
    {ready && tab === 'related' && panel('related', <Related key={api.snapshot!.tree.id} api={api}/>)}
    {ready && tab === 'relatives' && panel('relatives', <Relatives key={api.snapshot!.tree.id} api={api} onPivot={id => explore(id, false)}/>)}
    {ready && tab === 'map' && panel('map', <Suspense fallback={<div className="gn-gate" role="status"><LoaderCircle size={20} className="spin" aria-hidden/><p>Loading the map…</p></div>}><MigrationMap key={api.snapshot!.tree.id} api={api}/></Suspense>)}
    {ready && tab === 'timeline' && panel('timeline', <Timeline key={api.snapshot!.tree.id} api={api} onOpen={id => explore(id, true)}/>)}
  </div>
}
