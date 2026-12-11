import { useMemo, useState } from 'react'
import { ExternalLink } from 'lucide-react'
import { timeline } from '../../../lib/genealogy/timeline'
import { eventLabel } from '../PersonEditor'
import { useGraph, useRelations } from '../TreeChart/model'
import type { TreeApi } from '../useTree'

/** Tab 5: the family by decade, one column per branch, with newspaper excerpts and what was happening around them. */
export function Timeline({ api, onOpen }: { api: TreeApi; onOpen: (personId: string) => void }) {
  const snapshot = api.snapshot!
  const graph = useGraph(snapshot)
  const relations = useRelations(graph, snapshot.tree.rootPersonId)
  const data = useMemo(() => timeline(snapshot, relations, graph), [snapshot, relations, graph])
  const [showBackground, setShowBackground] = useState(true)

  if (!data.bands.length) return <div className="gn-empty"><h2>Nothing dated yet</h2><p>Records with years for deceased relatives appear here by decade. Living people are not shown.</p></div>

  return <div className="gn-timeline">
    <label className="gn-check"><input type="checkbox" checked={showBackground} onChange={event => setShowBackground(event.target.checked)}/>Show what was happening at the time</label>
    <div className="gn-table-wrap">
      <table className="gn-table gn-timeline-table">
        <thead><tr><th scope="col">Decade</th>{data.lanes.map(lane => <th key={lane.id} scope="col">{lane.label}</th>)}<th scope="col">Newspapers</th>{showBackground && <th scope="col">Meanwhile</th>}</tr></thead>
        <tbody>
          {data.bands.map(band => <tr key={band.decade}>
            <th scope="row">{band.decade}s</th>
            {data.lanes.map(lane => <td key={lane.id}>
              <ul className="gn-chip-list">{(band.cells.get(lane.id) ?? []).map(chip => <li key={chip.id}>
                <button type="button" className="gn-event-chip" onClick={() => onOpen(chip.personId)} title={chip.source?.title ?? 'No source yet'}>
                  <span>{chip.year}</span> {eventLabel(chip.kind)} · {chip.name}{chip.source ? '' : ' (no source)'}
                </button>
                {chip.source?.url && <a href={chip.source.url} target="_blank" rel="noopener noreferrer" className="gn-chip-source" aria-label={`Source for ${chip.name}'s ${eventLabel(chip.kind).toLowerCase()} (opens in a new tab)`}><ExternalLink size={11}/></a>}
              </li>)}</ul>
            </td>)}
            <td>{band.excerpts.map(excerpt => <blockquote key={excerpt.id} className="gn-excerpt">
              <p>{excerpt.text}</p>
              <footer>{excerpt.name} · {excerpt.source.url ? <a href={excerpt.source.url} target="_blank" rel="noopener noreferrer">{excerpt.source.citation ?? excerpt.source.title}</a> : excerpt.source.citation ?? excerpt.source.title}</footer>
            </blockquote>)}</td>
            {showBackground && <td><ul className="gn-history">{band.background.map(item => <li key={item.title}><strong>{item.endYear ? `${item.year}–${item.endYear}` : item.year}</strong> {item.title}</li>)}</ul></td>}
          </tr>)}
        </tbody>
      </table>
    </div>
  </div>
}
