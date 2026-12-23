import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, ReactNode } from 'react'
import { ArrowDownAZ, ArrowUpAZ } from 'lucide-react'
import { indexToCol } from '@/lib/excel/refs'
import { sortRange } from '@/lib/excel/rearrange'
import { cellText } from '@/lib/excel/cells'
import { currentChoices, filterValues, setFilter } from '@/lib/excel/view'
import { findSheet } from '@/lib/excel/workbook'
import type { Context } from './actions'
import { commandById, keysOf } from './commands'

/** A small panel at a point on the screen, kept inside the window; closes on Escape, a click elsewhere or scrolling the page. */
export function Popover({ x, y, label, onClose, children, menu = false }: { x: number; y: number; label: string; onClose: () => void; children: ReactNode; menu?: boolean }) {
  const box = useRef<HTMLDivElement>(null)
  const [at, setAt] = useState({ left: x, top: y })
  useLayoutEffect(() => {
    const element = box.current
    if (!element) return
    const { width, height } = element.getBoundingClientRect()
    setAt({ left: Math.max(8, Math.min(x, window.innerWidth - width - 8)), top: Math.max(8, Math.min(y, window.innerHeight - height - 8)) })
    element.querySelector<HTMLElement>('input,button')?.focus({ preventScroll: true })
  }, [x, y])
  useEffect(() => {
    const away = (event: Event) => { if (!box.current?.contains(event.target as globalThis.Node)) onClose() }
    window.addEventListener('pointerdown', away, true)
    window.addEventListener('resize', onClose)
    return () => { window.removeEventListener('pointerdown', away, true); window.removeEventListener('resize', onClose) }
  }, [onClose])
  const onKeyDown = (event: KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); onClose(); return }
    if (!menu || (event.key !== 'ArrowDown' && event.key !== 'ArrowUp')) return
    event.preventDefault()
    const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)')]
    const index = items.indexOf(document.activeElement as HTMLButtonElement)
    items[(index + (event.key === 'ArrowDown' ? 1 : -1) + items.length) % items.length]?.focus()
  }
  return <div ref={box} className={`xw-pop${menu ? ' is-menu' : ''}`} style={at} role={menu ? 'menu' : 'dialog'} aria-label={label} onKeyDown={onKeyDown}>{children}</div>
}

const menuItems = ['cut', 'copy', 'paste', 'paste-values', 'paste-special', '-', 'insert-rows', 'insert-columns', 'delete-rows', 'delete-columns', 'clear', '-', 'sort-asc', 'sort-desc', 'filter-value', 'clean', '-', 'format-painter', 'clear-format', 'center-across', 'merge', 'unmerge', 'checkbox', '-', 'hide-rows', 'hide-columns', 'show-rows', 'show-columns', 'fit-columns', 'freeze']

export function ContextMenu({ ctx, x, y, onClose }: { ctx: Context; x: number; y: number; onClose: () => void }) {
  return <Popover x={x} y={y} label="Cell actions" onClose={onClose} menu>
    {menuItems.map((id, index) => {
      if (id === '-') return <hr key={index}/>
      const command = commandById.get(id)
      if (!command) return null
      const keys = keysOf(command, ctx.prefs.keys)
      return <button key={id} type="button" role="menuitem" onClick={() => { onClose(); command.run(ctx) }}>{command.icon ? <command.icon size={15} aria-hidden/> : <i aria-hidden/>}<span>{command.label}</span>{keys && <kbd>{keys}</kbd>}</button>
    })}
  </Popover>
}

const SHOWN = 400

export function FilterMenu({ ctx, col, x, y, onClose }: { ctx: Context; col: number; x: number; y: number; onClose: () => void }) {
  const { bench } = ctx
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  const area = sheet?.filter?.area ?? null
  const values = useMemo(() => {
    if (!workbook || !sheet || !area) return []
    const others = [...currentChoices(sheet)].filter(([other]) => other !== col)
    if (!others.length) return filterValues(workbook, sheet, area, col)
    const counts = new Map<string, number>()
    for (let row = area.r1 + 1; row <= area.r2; row++) if (others.every(([other, keep]) => keep.has(cellText(workbook, sheet, row, other)))) { const text = cellText(workbook, sheet, row, col); counts.set(text, (counts.get(text) ?? 0) + 1) }
    return filterValues(workbook, sheet, area, col).filter(item => counts.has(item.text)).map(item => ({ text: item.text, count: counts.get(item.text)! }))
  }, [workbook, sheet, area, col])
  const [kept, setKept] = useState(() => (sheet && currentChoices(sheet).get(col)) ?? new Set(values.map(item => item.text)))
  const [query, setQuery] = useState('')
  if (!sheet || !area) return null
  const matching = query.trim() ? values.filter(item => item.text.toLowerCase().includes(query.trim().toLowerCase())) : values
  const all = matching.length > 0 && matching.every(item => kept.has(item.text))
  const filtered = sheet.filter!.columns.some(item => item.col === col)
  const save = (keep: Set<string> | null) => {
    const choices = currentChoices(sheet)
    if (keep) choices.set(col, keep)
    else choices.delete(col)
    if (bench.apply(keep ? `Filtered ${sheet.name} by column ${indexToCol(col)}` : `Showed every value of column ${indexToCol(col)}`, current => setFilter(current, sheet.name, area, choices))) onClose()
  }
  const apply = () => {
    const chosen = new Set(matching.filter(item => kept.has(item.text)).map(item => item.text))
    save(!query.trim() && chosen.size === values.length ? null : chosen)
  }
  const order = (descending: boolean) => { if (bench.apply(`Sorted by column ${indexToCol(col)}`, current => sortRange(current, sheet.name, area, [{ col, by: 'value', descending }], true))) onClose() }
  return <Popover x={x} y={y} label={`Filter column ${indexToCol(col)}`} onClose={onClose}>
    <form className="xw-filterbox" onSubmit={event => { event.preventDefault(); apply() }}>
      <div className="xw-row"><button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => order(false)}><ArrowDownAZ size={15}/> A to Z</button><button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => order(true)}><ArrowUpAZ size={15}/> Z to A</button></div>
      <input className="xw-input" type="search" placeholder="Search values" aria-label="Search values" value={query} onChange={event => setQuery(event.target.value)}/>
      <label className="xw-check"><input type="checkbox" checked={all} onChange={() => setKept(current => { const next = new Set(current); for (const item of matching) if (all) next.delete(item.text); else next.add(item.text); return next })}/> <b>{query.trim() ? 'All matches' : 'Select all'}</b></label>
      <ul className="xw-filterlist">{matching.slice(0, SHOWN).map(item => <li key={item.text}><label className="xw-check"><input type="checkbox" checked={kept.has(item.text)} onChange={() => setKept(current => { const next = new Set(current); if (!next.delete(item.text)) next.add(item.text); return next })}/> <span>{item.text || '(blank)'}</span><small>{item.count.toLocaleString()}</small></label></li>)}</ul>
      {matching.length > SHOWN && <p className="xw-muted">Showing {SHOWN} of {matching.length.toLocaleString()}. Search to narrow it.</p>}
      {!matching.length && <p className="xw-muted">No value matches.</p>}
      <div className="xw-row"><button type="submit" className="adm-btn adm-btn-primary xw-btn-sm" disabled={!matching.some(item => kept.has(item.text))}>Apply</button>{filtered && <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => save(null)}>Clear</button>}</div>
    </form>
  </Popover>
}
