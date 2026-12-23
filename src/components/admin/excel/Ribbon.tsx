import { useEffect, useRef, useState } from 'react'
import type { ReactNode } from 'react'
import { Baseline, ChevronDown, Columns3, Grid3x3, Hash, ListFilter, PaintBucket, Search, Settings2, Sparkles, Table2, Eye, Combine } from 'lucide-react'
import type { FormatPatch } from '@/lib/excel/format'
import { focusGrid, formatSelection, target, type Context } from './actions'
import { activeLook, commandById, keysOf } from './commands'

const fonts = ['Aptos', 'Aptos Narrow', 'Arial', 'Calibri', 'Cambria', 'Consolas', 'Courier New', 'Georgia', 'Segoe UI', 'Tahoma', 'Times New Roman', 'Trebuchet MS', 'Verdana']
const sizes = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48, 72]
const palette = ['#000000', '#404040', '#7F7F7F', '#BFBFBF', '#FFFFFF', '#C00000', '#FF0000', '#FFC000', '#FFFF00', '#92D050', '#00B050', '#00B0F0', '#0070C0', '#002060', '#7030A0', '#F8CBAD', '#FFE699', '#C6E0B4', '#BDD7EE', '#D9D2E9']
export const numberFormats: [string, string][] = [['General', 'General'], ['#,##0', '1,235'], ['#,##0.00', '1,234.50'], ['$#,##0.00', '$1,234.50'], ['_($* #,##0.00_);_($* (#,##0.00);_($* "-"??_);_(@_)', 'Accounting'], ['0%', '12%'], ['0.0%', '12.3%'], ['#,##0_);[Red](#,##0)', '(Red negatives)'], ['0.00E+00', '1.23E+03'], ['#,##0,"K"', '1,235K'], ['0.0,,"M"', '1.2M'], ['m/d/yyyy', '3/14/2026'], ['dd/mm/yyyy', '14/03/2026'], ['yyyy-mm-dd', '2026-03-14'], ['d mmm yyyy', '14 Mar 2026'], ['dddd, mmmm d', 'Saturday, March 14'], ['h:mm AM/PM', '1:30 PM'], ['[h]:mm', 'Hours over 24'], ['00000', 'Leading zeros (00042)'], ['(000) 000-0000', 'Phone'], ['@', 'Text']]

/** A button that opens a menu below it, closed by a click elsewhere, Escape or picking something. */
export function DropMenu({ label, icon, children, wide = false }: { label: string; icon: ReactNode; children: ReactNode; wide?: boolean }) {
  const details = useRef<HTMLDetailsElement>(null)
  const [open, setOpen] = useState(false)
  useEffect(() => {
    if (!open) return
    const away = (event: Event) => { if (details.current && !details.current.contains(event.target as globalThis.Node)) details.current.open = false }
    window.addEventListener('pointerdown', away, true)
    return () => window.removeEventListener('pointerdown', away, true)
  }, [open])
  return <details ref={details} className={`xw-menu xw-rmenu${wide ? ' is-wide' : ''}`} onToggle={event => {
    const element = event.currentTarget
    setOpen(element.open)
    const list = element.querySelector<HTMLElement>('.xw-menu-list')
    if (!element.open || !list) return
    list.style.marginLeft = '0'
    const rect = list.getBoundingClientRect()
    list.style.marginLeft = `${Math.min(0, window.innerWidth - 12 - rect.right)}px`
  }} onKeyDown={event => { if (event.key === 'Escape' && details.current?.open) { event.stopPropagation(); details.current.open = false; details.current.querySelector('summary')?.focus() } }}
    onClick={event => { if ((event.target as HTMLElement).closest('.xw-menu-list button') && details.current) details.current.open = false }}>
    <summary className="xw-rbtn" title={label}>{icon}<span>{label}</span><ChevronDown size={12} aria-hidden/></summary>
    <div className="xw-menu-list">{open && children}</div>
  </details>
}

export function CommandButton({ ctx, id, text = false }: { ctx: Context; id: string; text?: boolean }) {
  const command = commandById.get(id)
  if (!command) return null
  const keys = keysOf(command, ctx.prefs.keys)
  const active = command.active?.(ctx)
  const off = (id === 'undo' && !ctx.bench.canUndo) || (id === 'redo' && !ctx.bench.canRedo)
  return <button type="button" className="xw-rbtn" disabled={off} aria-pressed={command.active ? Boolean(active) : undefined} aria-label={command.label} title={`${command.label}${keys ? ` (${keys})` : ''}${command.about ? `. ${command.about}` : ''}`} onClick={() => command.run(ctx)}>
    {command.icon && <command.icon size={16} aria-hidden/>}{(text || !command.icon) && <span>{command.label}</span>}
  </button>
}

export function CommandItem({ ctx, id }: { ctx: Context; id: string }) {
  const command = commandById.get(id)
  if (!command) return null
  const keys = keysOf(command, ctx.prefs.keys)
  return <button type="button" className="xw-item" aria-pressed={command.active ? Boolean(command.active(ctx)) : undefined} title={command.about} onClick={() => command.run(ctx)}>{command.icon ? <command.icon size={15} aria-hidden/> : <i aria-hidden/>}<span>{command.label}</span>{keys && <kbd>{keys}</kbd>}</button>
}

function Colors({ ctx, of }: { ctx: Context; of: 'fill' | 'color' }) {
  const current = activeLook(ctx)?.[of === 'fill' ? 'fill' : 'font'] ?? null
  const set = (color: string | null) => formatSelection(ctx.bench, of === 'fill' ? color ? 'Coloured the cells' : 'Removed the fill' : 'Coloured the text', { [of]: color } as FormatPatch)
  return <div className="xw-colors">
    <div className="xw-colorgrid">{palette.map(color => <button key={color} type="button" style={{ background: color }} aria-label={color} title={color} aria-pressed={current?.toUpperCase() === color} onClick={() => set(color)}/>)}</div>
    <button type="button" className="xw-item" onClick={() => set(null)}><i aria-hidden/><span>{of === 'fill' ? 'No fill' : 'Automatic'}</span></button>
    <label className="xw-check xw-custom">Any colour <input type="color" defaultValue={current && /^#[0-9a-f]{6}$/i.test(current) ? current : '#4472c4'} onBlur={event => { if (event.target.dataset.touched) { set(event.target.value.toUpperCase()); delete event.target.dataset.touched } }} onChange={event => { event.target.dataset.touched = '1' }}/></label>
  </div>
}

function CustomNumber({ ctx }: { ctx: Context }) {
  const [code, setCode] = useState(activeLook(ctx)?.numFmt ?? 'General')
  return <form className="xw-row xw-numform" onSubmit={event => { event.preventDefault(); if (code.trim()) formatSelection(ctx.bench, 'Set the number format', { numFmt: code.trim() }); (event.currentTarget.closest('details') as HTMLDetailsElement).open = false }}><input className="xw-input is-mono" aria-label="Custom number format" value={code} maxLength={255} onChange={event => setCode(event.target.value)}/><button type="submit" className="adm-btn xw-btn-sm">Use</button></form>
}

const groups: { label: string; icon: ReactNode; items: string[] }[] = [
  { label: 'Borders', icon: <Grid3x3 size={16}/>, items: ['border-all', 'border-outside', 'border-bottom', 'border-top', 'border-none'] },
  { label: 'Merge', icon: <Combine size={16}/>, items: ['center-across', '-', 'merge', 'merge-keep', 'merge-same', 'unmerge', 'unmerge-fill'] },
  { label: 'Rows & columns', icon: <Columns3 size={16}/>, items: ['insert-rows', 'insert-columns', 'delete-rows', 'delete-columns', '-', 'hide-rows', 'hide-columns', 'show-rows', 'show-columns', 'show-all', '-', 'fit-columns'] },
  { label: 'Sort & filter', icon: <ListFilter size={16}/>, items: ['sort-asc', 'sort-desc', 'sort-custom', '-', 'filter', 'filter-value', 'filter-clear'] },
  { label: 'Data tools', icon: <Sparkles size={16}/>, items: ['clean', 'duplicates', 'similar', 'split', 'combine', '-', 'summary', 'unpivot', 'split-sheets', 'combine-sheets', 'colors', '-', 'select-special', 'values-only'] },
  { label: 'Insert', icon: <Table2 size={16}/>, items: ['autosum', 'auto-average', 'auto-count', '-', 'checkbox', 'today', 'now', '-', 'table-look', 'new-sheet', 'copy-sheet'] },
  { label: 'View', icon: <Eye size={16}/>, items: ['freeze', 'freeze-row', 'freeze-column', '-', 'dark', 'focus-cell', 'gridlines', 'show-formulas', 'show-styles', 'show-rules', '-', 'sheet-side', 'zoom-in', 'zoom-out', 'zoom-reset'] },
]

export function Ribbon({ ctx }: { ctx: Context }) {
  const at = target(ctx.bench)
  if (!at) return null
  const look = activeLook(ctx)
  const font = look?.fontName ?? at.workbook.baseFont.name, size = look?.fontSize ?? at.workbook.baseFont.size
  return <div className="xw-ribbon" role="toolbar" aria-label="Editing tools" onClick={event => { const button = (event.target as HTMLElement).closest('button'); if (button && button.type === 'button') focusGrid() }}>
    <div className="xw-rgroup is-pins" aria-label="Pinned">{ctx.prefs.pins.map(id => <CommandButton key={id} ctx={ctx} id={id}/>)}</div>
    <div className="xw-rgroup">
      <CommandButton ctx={ctx} id="cut"/><CommandButton ctx={ctx} id="copy"/><CommandButton ctx={ctx} id="paste"/>
    </div>
    <div className="xw-rgroup">
      <select className="xw-select xw-font" aria-label="Font" value={font} onChange={event => { formatSelection(ctx.bench, 'Changed the font', { fontName: event.target.value }); focusGrid() }}>{(fonts.includes(font) ? fonts : [font, ...fonts]).map(name => <option key={name}>{name}</option>)}</select>
      <select className="xw-select xw-size" aria-label="Font size" value={size} onChange={event => { formatSelection(ctx.bench, 'Changed the font size', { fontSize: Number(event.target.value) }); focusGrid() }}>{(sizes.includes(size) ? sizes : [...sizes, size].sort((a, b) => a - b)).map(value => <option key={value}>{value}</option>)}</select>
      {['bold', 'italic', 'underline', 'strike'].map(id => <CommandButton key={id} ctx={ctx} id={id}/>)}
      <DropMenu label="Fill" icon={<PaintBucket size={16} style={{ borderBottom: `3px solid ${look?.fill ?? 'transparent'}` }}/>}><Colors ctx={ctx} of="fill"/></DropMenu>
      <DropMenu label="Text colour" icon={<Baseline size={16} style={{ borderBottom: `3px solid ${look?.font ?? 'currentColor'}` }}/>}><Colors ctx={ctx} of="color"/></DropMenu>
    </div>
    <div className="xw-rgroup">{['align-left', 'align-center', 'align-right', 'wrap'].map(id => <CommandButton key={id} ctx={ctx} id={id}/>)}</div>
    <div className="xw-rgroup">
      <DropMenu label="Number" icon={<Hash size={16}/>} wide>
        {numberFormats.map(([code, example]) => <button key={code} type="button" className="xw-item" aria-pressed={(look?.numFmt ?? 'General') === code} onClick={() => formatSelection(ctx.bench, 'Set the number format', { numFmt: code })}><i aria-hidden/><span>{example}</span></button>)}
        <CustomNumber ctx={ctx}/>
      </DropMenu>
      <CommandButton ctx={ctx} id="fewer-decimals"/><CommandButton ctx={ctx} id="more-decimals"/>
    </div>
    <div className="xw-rgroup">{groups.map(group => <DropMenu key={group.label} label={group.label} icon={group.icon}>{group.items.map((id, index) => id === '-' ? <hr key={index}/> : <CommandItem key={id} ctx={ctx} id={id}/>)}</DropMenu>)}</div>
    <div className="xw-rgroup is-end">
      <button type="button" className="xw-rbtn" onClick={ctx.openPalette} title={`Search every command (${keysOf(commandById.get('palette')!, ctx.prefs.keys)})`}><Search size={16}/><span>Commands</span></button>
      <button type="button" className="xw-rbtn" onClick={ctx.openCustomize} title="Choose the pinned buttons and shortcuts"><Settings2 size={16}/><span>Customize</span></button>
    </div>
  </div>
}
