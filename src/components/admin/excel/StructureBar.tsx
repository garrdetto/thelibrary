import { useEffect, useRef, useState } from 'react'
import { Columns3, Rows3, ShieldAlert, Trash2, X } from 'lucide-react'
import { changeStructure, deleteSheet, impactOf, type ImpactItem, type ImpactTarget } from '@/lib/excel/structure'
import { setNames } from '@/lib/excel/edits'
import { indexToCol } from '@/lib/excel/refs'
import { selectionArea } from './CellPanel'
import type { Workbench } from './useWorkbench'

type Pending = { title: string; action: string; target: ImpactTarget; items: ImpactItem[]; run: () => void }

const severityText: Record<ImpactItem['severity'], string> = { breaks: 'Will break (#REF!)', removed: 'Will be removed', shrinks: 'Will shrink', moves: 'Will move', check: 'Check by hand' }
const order: ImpactItem['severity'][] = ['breaks', 'removed', 'shrinks', 'check', 'moves']

export function ImpactDialog({ pending, onClose, onGo }: { pending: Pending | null; onClose: () => void; onGo: (sheet: string, ref: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const element = dialog.current
    if (!element) return
    if (pending && !element.open) element.showModal()
    if (!pending && element.open) element.close()
  }, [pending])
  const grouped = order.map(severity => ({ severity, items: pending?.items.filter(item => item.severity === severity) ?? [] })).filter(group => group.items.length)
  return <dialog ref={dialog} className="xw-dialog" onClose={onClose} aria-labelledby="xw-impact-title">
    {pending && <>
      <header className="xw-row"><ShieldAlert size={20}/><h3 id="xw-impact-title" style={{ margin: 0 }}>{pending.title}</h3><button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Cancel"><X size={16}/></button></header>
      {!pending.items.length ? <p className="xw-ok">Nothing else in the workbook depends on this.</p> : <div className="xw-impact">
        {grouped.map(group => <section key={group.severity}>
          <h4>{severityText[group.severity]} <span className="xw-count">{group.items.length}</span></h4>
          <ul className="xw-list">{group.items.slice(0, 120).map((item, index) => <li key={index}>
            {item.sheet && item.where !== 'macro' && item.where !== 'chart' && item.where !== 'name' && item.where !== 'data' ? <button type="button" className="xw-link xw-mono" onClick={() => { onClose(); onGo(item.sheet!, item.at.split(' ')[0]) }}>{item.sheet}!{item.at}</button> : <strong className="xw-mono">{item.where === 'macro' ? `Macro ${item.at}` : item.where === 'chart' ? `Chart ${item.at}` : item.where === 'name' ? `Name ${item.at}` : `${item.sheet ? `${item.sheet} ` : ''}${item.at}`}</strong>}
            {' '}<span className="xw-muted xw-mono">{item.detail.length > 140 ? `${item.detail.slice(0, 140)}…` : item.detail}</span>
          </li>)}</ul>
        </section>)}
      </div>}
      <div className="xw-row" style={{ justifyContent: 'flex-end', marginTop: 12 }}>
        <button type="button" className="adm-btn adm-btn-ghost" onClick={onClose}>Cancel</button>
        <button type="button" className={`adm-btn ${pending.items.some(item => item.severity === 'breaks') ? 'adm-btn-danger' : 'adm-btn-primary'}`} onClick={() => { pending.run(); onClose() }}>{pending.action}</button>
      </div>
      <p className="xw-muted" style={{ marginTop: 8 }}>You can undo this before saving.</p>
    </>}
  </dialog>
}

export function useImpact(bench: Workbench) {
  const [pending, setPending] = useState<Pending | null>(null)
  const confirm = (title: string, action: string, target: ImpactTarget, run: () => void) => {
    if (!bench.workbook) return
    let items: ImpactItem[] = []
    try { items = impactOf(bench.workbook, target) } catch (error) { bench.setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'That can’t be checked.' }); return }
    setPending({ title, action, target, items, run })
  }
  const deleteName = (name: string, scope: string | null) => confirm(`Delete the name ${name}?`, 'Delete name', { kind: 'name', name, scope }, () => bench.apply(`Deleted the name ${name}`, current => setNames(current, { remove: [{ name, scope }] })))
  return { pending, close: () => setPending(null), confirm, deleteName }
}

export function StructureBar({ bench, confirm }: { bench: Workbench; confirm: ReturnType<typeof useImpact>['confirm'] }) {
  const { workbook, selection } = bench
  if (!workbook || !selection) return null
  const area = selectionArea(selection)
  const rows = area.r2 - area.r1 + 1, cols = area.c2 - area.c1 + 1
  const rowLabel = rows === 1 ? `row ${area.r1}` : `rows ${area.r1}–${area.r2}`
  const colLabel = cols === 1 ? `column ${indexToCol(area.c1)}` : `columns ${indexToCol(area.c1)}–${indexToCol(area.c2)}`
  const sheet = selection.sheet
  const run = (axis: 'rows' | 'cols', kind: 'insert' | 'delete') => {
    const op = { sheet, axis, kind, at: axis === 'rows' ? area.r1 : area.c1, count: axis === 'rows' ? rows : cols }
    const label = `${kind === 'insert' ? 'Inserted' : 'Deleted'} ${axis === 'rows' ? (kind === 'insert' ? `${rows} row${rows === 1 ? '' : 's'} above row ${area.r1}` : rowLabel) : (kind === 'insert' ? `${cols} column${cols === 1 ? '' : 's'} left of ${indexToCol(area.c1)}` : colLabel)} on ${sheet}`
    const apply = () => { if (bench.apply(label, current => changeStructure(current, op))) bench.setSelection({ ...selection, endRow: selection.row, endCol: selection.col }) }
    if (kind === 'insert') { apply(); return }
    confirm(`Delete ${axis === 'rows' ? rowLabel : colLabel} on ${sheet}?`, `Delete ${axis === 'rows' ? rowLabel : colLabel}`, { kind: 'structure', op }, apply)
  }
  return <div className="xw-row" role="toolbar" aria-label="Rows, columns and sheets">
    <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => run('rows', 'insert')} title={`Insert ${rows} row${rows === 1 ? '' : 's'} above row ${area.r1}`}><Rows3 size={15}/> Insert {rows > 1 ? `${rows} rows` : 'row'}</button>
    <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => run('rows', 'delete')} title={`Delete ${rowLabel}`}><Rows3 size={15}/> Delete {rows > 1 ? `${rows} rows` : 'row'}</button>
    <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => run('cols', 'insert')} title={`Insert ${cols} column${cols === 1 ? '' : 's'} left of ${indexToCol(area.c1)}`}><Columns3 size={15}/> Insert {cols > 1 ? `${cols} columns` : 'column'}</button>
    <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => run('cols', 'delete')} title={`Delete ${colLabel}`}><Columns3 size={15}/> Delete {cols > 1 ? `${cols} columns` : 'column'}</button>
    <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => confirm(`Delete the sheet ${sheet}?`, `Delete ${sheet}`, { kind: 'sheet', sheet }, () => {
      if (bench.apply(`Deleted the sheet ${sheet}`, current => deleteSheet(current, sheet))) {
        const next = workbook.sheets.find(item => item.name !== sheet && item.state === 'visible')
        if (next) bench.setSelection({ sheet: next.name, row: 1, col: 1, endRow: 1, endCol: 1 })
      }
    })}><Trash2 size={15}/> Delete sheet</button>
  </div>
}
