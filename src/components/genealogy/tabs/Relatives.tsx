import { useMemo, useState } from 'react'
import { Filter } from 'lucide-react'
import { lowestCommonAncestors } from '../../../lib/genealogy/kinship'
import { computeLayout } from '../../../lib/genealogy/layout'
import { filterRows, KIN_TYPES, relativeRows, type Confidence, type KinType, type RelativeFilter } from '../../../lib/genealogy/relatives'
import { lifespan } from '../../../lib/genealogy/types'
import { VERIFICATION_LABELS } from '../../../lib/genealogy/verify'
import { TreeChart } from '../TreeChart/TreeChart'
import { personNames, useCardData, useGraph, useRelations } from '../TreeChart/model'
import type { TreeApi } from '../useTree'

const PAGE = 150

const SIDE_LABEL = { paternal: 'Paternal', maternal: 'Maternal', both: 'Both', none: '—' } as const

/** Tab 3: everyone related to the home person, as a filterable table with the selected person's family below. */
export function Relatives({ api, onPivot }: { api: TreeApi; onPivot: (id: string) => void }) {
  const snapshot = api.snapshot!
  const rootId = snapshot.tree.rootPersonId
  const graph = useGraph(snapshot)
  const relations = useRelations(graph, rootId)
  const cards = useCardData(snapshot, relations)
  const rows = useMemo(() => rootId ? relativeRows(snapshot.persons, relations, graph, rootId) : [], [snapshot.persons, relations, graph, rootId])
  const [types, setTypes] = useState<Set<KinType>>(new Set())
  const [form, setForm] = useState({ surname: '', side: '', generation: '', bornFrom: '', bornTo: '', status: '', minConfidence: '' })
  const [limit, setLimit] = useState(PAGE)
  const [selected, setSelected] = useState<string | null>(null)
  const num = (value: string) => { const parsed = Number.parseInt(value, 10); return Number.isFinite(parsed) ? parsed : null }
  const filter: RelativeFilter = {
    types, surname: form.surname, side: (form.side || null) as RelativeFilter['side'], generation: num(form.generation), bornFrom: num(form.bornFrom), bornTo: num(form.bornTo),
    status: (form.status || null) as RelativeFilter['status'], minConfidence: (form.minConfidence || null) as Confidence | null,
  }
  const visible = useMemo(() => filterRows(rows, filter).sort((a, b) => a.relation.path.steps.length - b.relation.path.steps.length || (a.person.birthYear ?? 9999) - (b.person.birthYear ?? 9999)), [rows, JSON.stringify({ ...filter, types: [...types] })])
  const bridges = useMemo(() => {
    const map = new Map<string, string>()
    if (!rootId) return map
    for (const row of visible.slice(0, limit)) {
      if (row.type === 'ancestor' || row.type === 'descendant' || row.type === 'marriage') continue
      const common = lowestCommonAncestors(graph, rootId, row.person.id)
      const names = common.map(id => cards.get(id)?.name).filter(Boolean)
      if (names.length) map.set(row.person.id, names.join(' and '))
    }
    return map
  }, [visible, limit, graph, rootId, cards])
  const set = (key: keyof typeof form) => (event: { target: { value: string } }) => { setForm(current => ({ ...current, [key]: event.target.value })); setLimit(PAGE) }
  const toggle = (type: KinType) => setTypes(current => { const next = new Set(current); if (next.has(type)) next.delete(type); else next.add(type); return next })

  if (!rootId) return <div className="gn-empty"><h2>No home person yet</h2><p>Choose a home person in the Explorer to list their relatives.</p></div>

  return <div className="gn-relatives">
    <fieldset className="gn-filters">
      <legend><Filter size={14} aria-hidden/> Filters</legend>
      <div className="gn-chips" role="group" aria-label="Kinship type">
        {KIN_TYPES.map(type => <button key={type.id} type="button" className={`gn-chip${types.has(type.id) ? ' is-active' : ''}`} aria-pressed={types.has(type.id)} onClick={() => toggle(type.id)}>{type.label}</button>)}
      </div>
      <div className="gn-psearch-fields">
        <label className="gn-field"><span>Surname</span><input value={form.surname} onChange={set('surname')} maxLength={60}/></label>
        <label className="gn-field narrow"><span>Side</span><select value={form.side} onChange={set('side')}><option value="">Either</option><option value="paternal">Paternal</option><option value="maternal">Maternal</option></select></label>
        <label className="gn-field narrow"><span>Generation</span><input value={form.generation} onChange={set('generation')} inputMode="numeric" placeholder="-2"/></label>
        <label className="gn-field narrow"><span>Born from</span><input value={form.bornFrom} onChange={set('bornFrom')} inputMode="numeric" placeholder="1800"/></label>
        <label className="gn-field narrow"><span>Born to</span><input value={form.bornTo} onChange={set('bornTo')} inputMode="numeric" placeholder="1900"/></label>
        <label className="gn-field narrow"><span>Status</span><select value={form.status} onChange={set('status')}><option value="">Anyone</option><option value="deceased">Deceased</option><option value="living">Living</option></select></label>
        <label className="gn-field narrow"><span>Path confidence</span><select value={form.minConfidence} onChange={set('minConfidence')}><option value="">Any</option><option value="Medium">Medium or better</option><option value="High">High only</option></select></label>
      </div>
      <p className="gn-muted small">Generation counts down from the home person: parents are −1, children +1. There is no distance filter here.</p>
    </fieldset>
    <p className="gn-muted" aria-live="polite">{visible.length} of {rows.length} relatives</p>
    {visible.length === 0 ? <div className="gn-empty"><p>{rows.length ? 'Nobody matches these filters.' : 'No relatives are connected to the home person yet.'}</p></div>
      : <div className="gn-table-wrap">
        <table className="gn-table">
          <thead><tr><th scope="col">Name</th><th scope="col">Relationship</th><th scope="col">Life</th><th scope="col">Side</th><th scope="col">Gen.</th><th scope="col">Bridge ancestor</th><th scope="col">Verification</th><th scope="col">Path confidence</th></tr></thead>
          <tbody>
            {visible.slice(0, limit).map(row => <tr key={row.person.id} className={row.person.id === selected ? 'is-active' : ''}>
              <th scope="row"><button type="button" className="gn-link" onClick={() => setSelected(row.person.id)}>{personNames(row.person).name}</button></th>
              <td>{row.relation.label}</td>
              <td>{lifespan(row.person)}</td>
              <td>{SIDE_LABEL[row.side]}</td>
              <td>{-row.relation.generation > 0 ? `−${-row.relation.generation}` : row.relation.generation > 0 ? `+${row.relation.generation}` : '0'}</td>
              <td>{bridges.get(row.person.id) ?? '—'}</td>
              <td>{cards.get(row.person.id) && <span className={`gn-badge ${cards.get(row.person.id)!.verification}`}>{VERIFICATION_LABELS[cards.get(row.person.id)!.verification]}</span>}</td>
              <td><span className={`gn-badge ${row.confidence.toLowerCase()}`}>{row.confidence}</span></td>
            </tr>)}
          </tbody>
        </table>
        {visible.length > limit && <button type="button" className="gn-button ghost" onClick={() => setLimit(value => value + PAGE)}>Show {Math.min(PAGE, visible.length - limit)} more</button>}
      </div>}
    {selected && <Subtree api={api} personId={selected} onPivot={onPivot}/>}
  </div>
}

/** The selected relative's own family (their descendants and ancestors), labelled from them. */
function Subtree({ api, personId, onPivot }: { api: TreeApi; personId: string; onPivot: (id: string) => void }) {
  const snapshot = api.snapshot!
  const graph = useGraph(snapshot)
  const relations = useRelations(graph, personId)
  const cards = useCardData(snapshot, relations)
  const layout = useMemo(() => {
    const birth = new Map(snapshot.persons.map(person => [person.id, person.birthYear]))
    return computeLayout({ graph, rootId: personId, relations, birthYear: id => birth.get(id) ?? null, view: 'descendants', maxNodes: 120 })
  }, [snapshot, graph, relations, personId])
  const [focus, setFocus] = useState<string | null>(personId)
  return <section className="gn-subtree" aria-label="Family of the selected relative">
    <div className="gn-explorer-bar"><h3>{cards.get(personId)?.name}'s family</h3><button type="button" className="gn-button ghost" onClick={() => onPivot(personId)}>Open in Explorer</button></div>
    <TreeChart key={personId} layout={layout} graph={graph} relations={relations} cards={cards} rootId={personId} focusId={focus} onFocus={setFocus} onPivot={setFocus} onOpen={setFocus} compact label="Family of the selected relative"/>
  </section>
}
