import { useEffect, useRef, useState } from 'react'
import { ArrowDownAZ, MoreHorizontal, Plus } from 'lucide-react'
import { renameSheet, validSheetName } from '@/lib/excel/edits'
import { moveSheet, setSheetState, sortSheets } from '@/lib/excel/sheets'
import { setTabColor } from '@/lib/excel/view'
import { removeSheet, type Context } from './actions'
import { copySheet, newSheet } from './commands'
import { Popover } from './Menus'

const colors = ['#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0']

export function SheetTabs({ ctx, side }: { ctx: Context; side: boolean }) {
  const { bench } = ctx
  const { workbook, selection } = bench
  const [menu, setMenu] = useState<{ name: string; x: number; y: number } | null>(null)
  const [renaming, setRenaming] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [dragged, setDragged] = useState<string | null>(null)
  const current = useRef<HTMLButtonElement>(null)
  useEffect(() => { current.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' }) }, [selection?.sheet])
  if (!workbook || !selection) return null
  const sheets = workbook.sheets
  const open = (name: string) => bench.setSelection({ sheet: name, row: 1, col: 1, endRow: 1, endCol: 1 })
  const rename = (from: string, to: string) => {
    setRenaming(null)
    const name = to.trim()
    if (!name || name === from) return
    const problem = validSheetName(name, workbook, from)
    if (problem) { bench.setMessage({ tone: 'error', text: problem }); return }
    if (bench.apply(`Renamed ${from} to ${name}`, book => renameSheet(book, from, name)) && selection.sheet === from) bench.setSelection({ ...selection, sheet: name })
  }
  const move = (name: string, to: number) => bench.apply(`Moved the sheet ${name}`, book => moveSheet(book, name, to))
  const shown = side && query.trim() ? sheets.filter(sheet => sheet.name.toLowerCase().includes(query.trim().toLowerCase())) : sheets
  const chosen = menu ? sheets.find(sheet => sheet.name === menu.name) : null
  const at = chosen ? sheets.indexOf(chosen) : -1
  const act = (run: () => void) => { setMenu(null); run() }
  return <div className={side ? 'xw-sheetside' : 'xw-sheetbar'}>
    {side && <input className="xw-input" type="search" placeholder={`Search ${sheets.length} sheets`} aria-label="Search sheets" value={query} onChange={event => setQuery(event.target.value)}/>}
    <div className="xw-sheets" role="group" aria-label="Sheets">
      {shown.map(sheet => renaming === sheet.name
        ? <input key={sheet.name} className="xw-input xw-sheetname" autoFocus defaultValue={sheet.name} maxLength={31} aria-label={`New name for ${sheet.name}`} onFocus={event => event.target.select()} onBlur={event => rename(sheet.name, event.target.value)} onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); if (event.key === 'Escape') { event.currentTarget.value = sheet.name; setRenaming(null) } }}/>
        : <button key={sheet.name} ref={sheet.name === selection.sheet ? current : undefined} type="button" aria-pressed={sheet.name === selection.sheet} className={sheet.state !== 'visible' ? 'is-hidden' : ''} style={sheet.tabColor ? { boxShadow: `inset ${side ? '4px 0' : '0 -4px'} 0 ${sheet.tabColor}` } : undefined} title={`${sheet.state !== 'visible' ? 'Hidden sheet. ' : ''}Double-click to rename, drag to move, right-click for more`} draggable={!query}
          onClick={() => open(sheet.name)} onDoubleClick={() => setRenaming(sheet.name)} onContextMenu={event => { event.preventDefault(); setMenu({ name: sheet.name, x: event.clientX, y: event.clientY }) }}
          onDragStart={event => { setDragged(sheet.name); event.dataTransfer.effectAllowed = 'move'; event.dataTransfer.setData('text/plain', sheet.name) }} onDragOver={event => { if (dragged) event.preventDefault() }} onDragEnd={() => setDragged(null)}
          onDrop={event => { if (!dragged) return; event.preventDefault(); event.stopPropagation(); if (dragged !== sheet.name) move(dragged, sheets.indexOf(sheet)); setDragged(null) }}>{sheet.name}</button>)}
      {side && !shown.length && <p className="xw-muted">No sheet matches.</p>}
    </div>
    <span className="xw-row xw-sheettools">
      <button type="button" className="xw-rbtn" onClick={() => newSheet(ctx)} aria-label="New sheet" title="New sheet (Shift+F11)"><Plus size={16}/></button>
      <button type="button" className="xw-rbtn" aria-label={`Actions for the sheet ${selection.sheet}`} title="Sheet actions" onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); setMenu({ name: selection.sheet, x: rect.left, y: rect.bottom + 4 }) }}><MoreHorizontal size={16}/></button>
    </span>
    {menu && chosen && <Popover x={menu.x} y={menu.y} label={`Actions for ${chosen.name}`} onClose={() => setMenu(null)} menu>
      <button type="button" role="menuitem" onClick={() => act(() => setRenaming(chosen.name))}><i/><span>Rename</span></button>
      <button type="button" role="menuitem" onClick={() => act(() => copySheet(ctx, chosen.name))}><i/><span>Duplicate</span></button>
      <button type="button" role="menuitem" disabled={at < 1} onClick={() => act(() => void move(chosen.name, at - 1))}><i/><span>Move left</span></button>
      <button type="button" role="menuitem" disabled={at === sheets.length - 1} onClick={() => act(() => void move(chosen.name, at + 1))}><i/><span>Move right</span></button>
      <button type="button" role="menuitem" onClick={() => act(() => void bench.apply(chosen.state === 'visible' ? `Hid the sheet ${chosen.name}` : `Showed the sheet ${chosen.name}`, book => setSheetState(book, chosen.name, chosen.state === 'visible' ? 'hidden' : 'visible')))}><i/><span>{chosen.state === 'visible' ? 'Hide' : 'Show'}</span></button>
      <button type="button" role="menuitem" onClick={() => act(() => removeSheet(ctx, chosen.name))}><i/><span>Delete…</span></button>
      <hr/>
      <div className="xw-colorgrid" role="group" aria-label="Tab colour">{colors.map(color => <button key={color} type="button" style={{ background: color }} aria-label={`Tab colour ${color}`} onClick={() => act(() => void bench.apply(`Coloured the tab ${chosen.name}`, book => setTabColor(book, chosen.name, color)))}/>)}</div>
      <button type="button" role="menuitem" disabled={!chosen.tabColor} onClick={() => act(() => void bench.apply(`Removed the tab colour of ${chosen.name}`, book => setTabColor(book, chosen.name, null)))}><i/><span>No tab colour</span></button>
      <hr/>
      <button type="button" role="menuitem" onClick={() => act(() => void bench.apply('Sorted the sheets by name', book => sortSheets(book)))}><ArrowDownAZ size={15}/><span>Sort all sheets A to Z</span></button>
    </Popover>}
  </div>
}
