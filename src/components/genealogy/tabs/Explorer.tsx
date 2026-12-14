import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Download, Home, LoaderCircle } from 'lucide-react'
import type { LayoutView } from '../../../lib/genealogy/layout'
import { TreeChart } from '../TreeChart/TreeChart'
import { useCardData, useGraph, useLayout, useRelations } from '../TreeChart/model'
import { exportGedcomFile, exportPng, exportSvg } from '../TreeChart/exporters'
import { SourceDrawer } from '../SourceDrawer'
import type { TreeApi } from '../useTree'

const VIEWS: { id: LayoutView; label: string }[] = [
  { id: 'swimlane', label: 'Everyone' },
  { id: 'ancestors', label: 'Ancestors' },
  { id: 'descendants', label: 'Descendants' },
]

type ExportKind = 'svg' | 'png2' | 'png4' | 'gedcom'

/** Tab 1: the swimlane chart centred on a home person, with search, view toggle, the source drawer and exports. */
export type ExplorerRequest = { id: string; open: boolean; n: number }

export function Explorer({ api, onShowPeople, request }: { api: TreeApi; onShowPeople: (id: string) => void; request?: ExplorerRequest | null }) {
  const snapshot = api.snapshot!
  const [rootId, setRootId] = useState<string | null>(snapshot.tree.rootPersonId ?? snapshot.persons[0]?.id ?? null)
  const [focusId, setFocusId] = useState<string | null>(rootId)
  const [openId, setOpenId] = useState<string | null>(null)
  const [view, setView] = useState<LayoutView>('swimlane')
  const [includeLiving, setIncludeLiving] = useState(false)
  const [exporting, setExporting] = useState<ExportKind | null>(null)
  const svgRef = useRef<SVGSVGElement | null>(null)
  const expanded = useRef(new Set<string>())
  const pivotStart = useRef<number | null>(null)

  useEffect(() => {
    if (rootId && api.personById.has(rootId)) return
    const next = snapshot.tree.rootPersonId ?? snapshot.persons[0]?.id ?? null
    setRootId(next)
    setFocusId(next)
  }, [api.personById, rootId, snapshot])

  const graph = useGraph(snapshot)
  const relations = useRelations(graph, rootId)
  const cards = useCardData(snapshot, relations)
  const layout = useLayout(snapshot, graph, relations, rootId, view)

  useLayoutEffect(() => {
    if (pivotStart.current == null) return
    const ms = performance.now() - pivotStart.current
    pivotStart.current = null
    document.documentElement.dataset.gnPivotMs = ms.toFixed(1)
  }, [layout])

  const pivot = useCallback((id: string) => {
    pivotStart.current = performance.now()
    setRootId(id)
    setFocusId(id)
    const person = api.personById.get(id)
    if (person && !expanded.current.has(id)) {
      expanded.current.add(id)
      void api.act({ action: 'expand', treeId: snapshot.tree.id, personId: id })
    }
  }, [api, snapshot.tree.id])

  useEffect(() => {
    if (!rootId || relations.size > 1 || expanded.current.has(rootId) || !api.personById.has(rootId)) return
    expanded.current.add(rootId)
    void api.act({ action: 'expand', treeId: snapshot.tree.id, personId: rootId })
  }, [api, relations.size, rootId, snapshot.tree.id])

  const handled = useRef(0)
  useEffect(() => {
    if (!request || request.n === handled.current || !api.personById.has(request.id)) return
    handled.current = request.n
    if (request.id !== rootId) pivot(request.id)
    if (request.open) setOpenId(request.id)
  }, [request, api.personById, rootId, pivot])

  async function runExport(kind: ExportKind) {
    if (!layout) return
    setExporting(kind)
    try {
      if (kind === 'gedcom') { exportGedcomFile(snapshot, includeLiving); return }
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      if (!svgRef.current) return
      if (kind === 'svg') await exportSvg(svgRef.current, layout, snapshot.tree.name)
      else await exportPng(svgRef.current, layout, snapshot.tree.name, kind === 'png2' ? 2 : 4)
    } catch (error) {
      api.setNotice(error instanceof Error ? error.message : 'The export failed.')
    } finally {
      setExporting(null)
    }
  }

  if (!rootId || !layout) return <div className="gn-empty"><h2>Nobody to show yet</h2><p>Search for a person above to build their family tree.</p></div>
  const open = openId ? api.personById.get(openId) : null
  const isHome = snapshot.tree.rootPersonId === rootId

  return <div className="gn-explorer">
    <p className="gn-muted small gn-explorer-hint">Showing the family of <strong>{cards.get(rootId)?.name ?? 'this person'}</strong>. Click anyone to see their family tree; double-click to read their records.</p>
    <div className="gn-explorer-bar">
      <div className="gn-segmented" role="radiogroup" aria-label="Which relatives to show">
        {VIEWS.map(item => <button key={item.id} type="button" role="radio" aria-checked={view === item.id} className={view === item.id ? 'is-active' : ''} onClick={() => setView(item.id)}>{item.label}</button>)}
      </div>
      {!isHome && <button type="button" className="gn-button ghost" disabled={api.busy} onClick={() => void api.act({ action: 'set-root', treeId: snapshot.tree.id, personId: rootId })}><Home size={14}/>Make this the home person</button>}
      {!isHome && snapshot.tree.rootPersonId && <button type="button" className="gn-link" onClick={() => pivot(snapshot.tree.rootPersonId!)}>Back to home person</button>}
      <details className="gn-menu">
        <summary className="gn-button ghost"><Download size={14}/>Export</summary>
        <div className="gn-menu-body">
          <button type="button" onClick={() => void runExport('svg')} disabled={!!exporting}>Picture (SVG)</button>
          <button type="button" onClick={() => void runExport('png2')} disabled={!!exporting}>Picture (PNG, 2x)</button>
          <button type="button" onClick={() => void runExport('png4')} disabled={!!exporting}>Picture (PNG, 4x)</button>
          <hr/>
          <label className="gn-check"><input type="checkbox" checked={includeLiving} onChange={event => setIncludeLiving(event.target.checked)}/>Include living people</label>
          <button type="button" onClick={() => void runExport('gedcom')} disabled={!!exporting}>Family file (GEDCOM)</button>
          {exporting && <p className="gn-muted small" role="status"><LoaderCircle size={12} className="spin" aria-hidden/> Preparing…</p>}
        </div>
      </details>
    </div>
    <div className="gn-explorer-stage">
      <TreeChart
        layout={layout} graph={graph} relations={relations} cards={cards} rootId={rootId} focusId={focusId}
        onFocus={setFocusId} onPivot={pivot} onOpen={setOpenId} svgRef={svgRef} renderAll={exporting === 'svg' || exporting === 'png2' || exporting === 'png4'}
        label={`Family tree centred on ${cards.get(rootId)?.name ?? 'the home person'}`}
      />
      {open && <SourceDrawer api={api} person={open} relation={relations.get(open.id)?.label ?? 'Not connected'} onClose={() => setOpenId(null)} onShowPeople={onShowPeople}/>}
    </div>
  </div>
}
