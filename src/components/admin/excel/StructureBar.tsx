import { useEffect, useRef, useState } from 'react'
import { ShieldAlert, X } from 'lucide-react'
import { impactOf, type ImpactItem, type ImpactTarget } from '@/lib/excel/structure'
import { setNames } from '@/lib/excel/edits'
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
