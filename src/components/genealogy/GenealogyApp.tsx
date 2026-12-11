import { useEffect, useMemo, useState, type FormEvent } from 'react'
import { LoaderCircle, Plus, Search, Trash2, UserPlus } from 'lucide-react'
import { displayName, lifespan } from '../../lib/genealogy/types'
import { useTree, type TreeApi } from './useTree'
import { PersonEditor } from './PersonEditor'
import { PersonPanel } from './PersonPanel'
import { ReviewQueue } from './ReviewQueue'

function NewTree({ api }: { api: TreeApi }) {
  const [name, setName] = useState('')
  const submit = (event: FormEvent) => { event.preventDefault(); if (name.trim()) void api.act({ action: 'create-tree', name: name.trim() }) }
  return <form className="gn-inline" onSubmit={submit}>
    <label className="gn-field"><span>New tree</span><input value={name} onChange={event => setName(event.target.value)} maxLength={80} placeholder="Stoegbauer family"/></label>
    <button type="submit" className="gn-button" disabled={api.busy || !name.trim()}><Plus size={14}/>Create</button>
  </form>
}

function TreeBar({ api }: { api: TreeApi }) {
  if (api.status.state !== 'ready') return null
  const { trees, snapshot } = api.status
  return <div className="gn-treebar">
    {trees.length > 0 && <label className="gn-field"><span>Tree</span>
      <select value={snapshot?.tree.id ?? ''} onChange={event => api.selectTree(event.target.value)}>{trees.map(tree => <option key={tree.id} value={tree.id}>{tree.name}</option>)}</select>
    </label>}
    {snapshot && <span className="gn-muted gn-count">{snapshot.persons.length} people · {snapshot.jobs.queued + snapshot.jobs.running} research jobs waiting</span>}
    {snapshot && <button type="button" className="gn-icon" aria-label={`Delete the tree ${snapshot.tree.name}`} onClick={() => { if (window.confirm(`Delete the tree "${snapshot.tree.name}" and everyone in it? This cannot be undone.`)) void api.act({ action: 'delete-tree', treeId: snapshot.tree.id }) }}><Trash2 size={15}/></button>}
    <NewTree api={api}/>
  </div>
}

function People({ api }: { api: TreeApi }) {
  const snapshot = api.snapshot!
  const [query, setQuery] = useState('')
  const [selected, setSelected] = useState<string | null>(snapshot.tree.rootPersonId)
  const [adding, setAdding] = useState(false)
  useEffect(() => { if (selected && !api.personById.has(selected)) setSelected(snapshot.tree.rootPersonId) }, [api.personById, selected, snapshot.tree.rootPersonId])
  const list = useMemo(() => {
    const needle = query.trim().toLowerCase()
    return snapshot.persons.filter(person => !needle || displayName(person).toLowerCase().includes(needle)).sort((a, b) => displayName(a).localeCompare(displayName(b)))
  }, [snapshot.persons, query])
  const person = selected ? api.personById.get(selected) : null

  if (!snapshot.persons.length) return <div className="gn-empty">
    <h2>Start with someone you know</h2>
    <p>Add yourself or a relative as the home person, then add parents and grandparents. Research runs on deceased relatives only.</p>
    <button type="button" className="gn-button" onClick={() => setAdding(true)}><UserPlus size={14}/>Add the first person</button>
    {adding && <PersonEditor busy={api.busy} onClose={() => setAdding(false)} onSave={async payload => { const result = await api.act({ action: 'add-person', treeId: snapshot.tree.id, person: payload }); if (result) setAdding(false) }}/>}
  </div>

  return <div className="gn-people">
    <aside className="gn-panel gn-list" aria-label="People in this tree">
      <div className="gn-search"><Search size={14} aria-hidden/><input value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter by name" aria-label="Filter people by name"/></div>
      <ul>{list.map(item => <li key={item.id}><button type="button" className={item.id === selected ? 'is-active' : ''} aria-current={item.id === selected} onClick={() => setSelected(item.id)}>
        <span>{displayName(item)}</span><small>{lifespan(item)}</small>
      </button></li>)}</ul>
      {!list.length && <p className="gn-muted">Nobody matches that name.</p>}
      <button type="button" className="gn-button ghost" onClick={() => setAdding(true)}><UserPlus size={14}/>Add person</button>
    </aside>
    <div className="gn-stack">
      {person ? <PersonPanel api={api} person={person} onSelect={setSelected}/> : <div className="gn-empty"><p>Choose someone from the list.</p></div>}
      <ReviewQueue api={api} onSelect={setSelected}/>
    </div>
    {adding && <PersonEditor busy={api.busy} onClose={() => setAdding(false)} onSave={async payload => { const result = await api.act({ action: 'add-person', treeId: snapshot.tree.id, person: payload }); if (result) { setAdding(false); if (result.personId) setSelected(result.personId) } }}/>}
  </div>
}

export default function GenealogyApp() {
  const api = useTree()
  return <div className="gn-app">
    <TreeBar api={api}/>
    {api.notice && <p className="gn-error" role="alert">{api.notice} <button type="button" className="gn-link" onClick={() => api.setNotice(null)}>Dismiss</button></p>}
    {api.info && <p className="gn-info" role="status">{api.info} <button type="button" className="gn-link" onClick={() => api.setInfo(null)}>Dismiss</button></p>}
    {api.status.state === 'loading' && <div className="gn-gate" role="status"><LoaderCircle size={22} className="spin" aria-hidden/><p>Loading your trees…</p></div>}
    {api.status.state === 'error' && <div className="gn-gate" role="alert"><h2>Could not load your trees</h2><p>{api.status.message}</p><button type="button" className="gn-button" onClick={() => void api.reload()}>Try again</button></div>}
    {api.status.state === 'ready' && !api.snapshot && <div className="gn-empty"><h2>No trees yet</h2><p>Create a tree above to start your research.</p></div>}
    {api.status.state === 'ready' && api.snapshot && <People api={api}/>}
  </div>
}
