import { useEffect, useMemo, useRef, useState } from 'react'
import { ArrowDownToLine, ArrowRightToLine, ClipboardCopy, Eraser, FileDown, Search, Sigma, X } from 'lucide-react'
import { engineFor, isError, type Scalar } from '@/lib/excel/calc'
import { fillFormula, setFormulas, type FormulaChange } from '@/lib/excel/edits'
import { MAX_COL, MAX_ROW, areaName, cellName, parseArea, type Area } from '@/lib/excel/refs'
import { displayValue, findSheet, formatValue, getCell, type Sheet, type Workbook } from '@/lib/excel/workbook'
import { selectionArea } from './CellPanel'
import type { Workbench } from './useWorkbench'

const MAX_COPY_CELLS = 2_000_000

function cellsIn(sheet: Sheet, area: Area, visit: (row: number, col: number, key: string) => void) {
  const size = (area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1)
  if (size <= sheet.cells.size) {
    for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
      const key = `${row}:${col}`
      if (sheet.cells.has(key)) visit(row, col, key)
    }
    return
  }
  for (const [key, cell] of sheet.cells) if (cell.row >= area.r1 && cell.row <= area.r2 && cell.col >= area.c1 && cell.col <= area.c2) visit(cell.row, cell.col, key)
}

function valueAt(workbook: Workbook, sheet: Sheet, row: number, col: number): Scalar {
  const engine = engineFor(workbook)
  if (engine.recalculated(sheet.name, row, col)) return engine.cell(sheet.name, row, col)
  const cell = getCell(sheet, row, col)
  if (!cell) return null
  if (cell.error) return { error: cell.error } as Scalar
  return cell.value
}

export type SelectionStats = { cells: number; filled: number; numbers: number; sum: number; average: number | null; min: number | null; max: number | null; median: number | null; stdev: number | null; distinct: number; formulas: number; errors: number; blanks: number; text: number }

export function selectionStats(workbook: Workbook, sheet: Sheet, area: Area): SelectionStats {
  const numbers: number[] = []
  const distinct = new Set<string>()
  let filled = 0, formulas = 0, errors = 0, text = 0
  cellsIn(sheet, area, (row, col, key) => {
    const cell = sheet.cells.get(key)!
    const value = valueAt(workbook, sheet, row, col)
    if (cell.formula !== null) formulas++
    if (value === null || value === '') return
    filled++
    if (isError(value)) { errors++; return }
    if (typeof value === 'number') numbers.push(value)
    else if (typeof value === 'string') text++
    if (distinct.size < 200_000) distinct.add(typeof value === 'number' ? `n${value}` : `s${String(value).toLowerCase()}`)
  })
  const cells = (area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1)
  const sum = numbers.reduce((total, value) => total + value, 0)
  const average = numbers.length ? sum / numbers.length : null
  let median: number | null = null, stdev: number | null = null, min: number | null = null, max: number | null = null
  if (numbers.length) {
    const sorted = [...numbers].sort((a, b) => a - b)
    min = sorted[0]
    max = sorted[sorted.length - 1]
    const middle = Math.floor(sorted.length / 2)
    median = sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2
    if (numbers.length > 1) stdev = Math.sqrt(numbers.reduce((total, value) => total + (value - average!) ** 2, 0) / (numbers.length - 1))
  }
  return { cells, filled, numbers: numbers.length, sum, average, min, max, median, stdev, distinct: distinct.size, formulas, errors, blanks: cells - filled, text }
}

function shownText(workbook: Workbook, sheet: Sheet, row: number, col: number, mode: 'values' | 'formulas') {
  const cell = getCell(sheet, row, col)
  if (!cell) return ''
  if (mode === 'formulas' && cell.formula !== null) return `=${cell.formula}`
  const engine = engineFor(workbook)
  if (cell.formula !== null && engine.recalculated(sheet.name, row, col)) {
    const value = engine.cell(sheet.name, row, col)
    if (value === null) return ''
    if (isError(value)) return value.error
    if (typeof value === 'number') return formatValue(workbook, value, cell.s)
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
    return String(value)
  }
  return displayValue(workbook, cell)
}

function usedPart(sheet: Sheet, area: Area): Area {
  return { r1: area.r1, c1: area.c1, r2: Math.min(area.r2, Math.max(area.r1, sheet.maxRow)), c2: Math.min(area.c2, Math.max(area.c1, sheet.maxCol)) }
}

export function selectionText(workbook: Workbook, sheet: Sheet, area: Area, mode: 'values' | 'formulas' | 'csv' | 'markdown') {
  const used = usedPart(sheet, area)
  if ((used.r2 - used.r1 + 1) * (used.c2 - used.c1 + 1) > MAX_COPY_CELLS) return null
  const rows: string[][] = []
  for (let row = used.r1; row <= used.r2; row++) {
    const line: string[] = []
    for (let col = used.c1; col <= used.c2; col++) line.push(shownText(workbook, sheet, row, col, mode === 'formulas' ? 'formulas' : 'values'))
    rows.push(line)
  }
  if (mode === 'csv') return rows.map(line => line.map(value => /[",\n\r]/.test(value) ? `"${value.replace(/"/g, '""')}"` : value).join(',')).join('\r\n')
  if (mode === 'markdown') {
    const escape = (value: string) => value.replace(/\|/g, '\\|').replace(/\n/g, ' ')
    const [head = [], ...body] = rows
    return [`| ${head.map(escape).join(' | ')} |`, `| ${head.map(() => '---').join(' | ')} |`, ...body.map(line => `| ${line.map(escape).join(' | ')} |`)].join('\n')
  }
  return rows.map(line => line.map(value => value.replace(/[\t\n\r]+/g, ' ')).join('\t')).join('\n')
}

export async function copySelection(bench: Workbench, mode: 'values' | 'formulas' | 'markdown') {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  if (!workbook || !sheet || !selection) return
  const area = selectionArea(selection)
  const text = selectionText(workbook, sheet, area, mode)
  if (text === null) { bench.setMessage({ tone: 'error', text: 'That selection is too large to copy. Select a smaller range.' }); return }
  try {
    await navigator.clipboard.writeText(text)
    bench.setMessage({ tone: 'ok', text: `Copied ${areaName(area)} ${mode === 'formulas' ? 'with formulas' : mode === 'markdown' ? 'as a Markdown table' : ''}. Paste it into Excel or anywhere else.`.replace(' .', '.') })
  } catch {
    bench.setMessage({ tone: 'error', text: 'The browser did not allow copying. Click the page and try again.' })
  }
}

function fillChanges(sheet: Sheet, area: Area, direction: 'down' | 'right'): FormulaChange[] {
  const changes: FormulaChange[] = []
  if (direction === 'down') {
    for (let col = area.c1; col <= area.c2; col++) {
      const top = getCell(sheet, area.r1, col)
      if (top?.formula && area.r2 > area.r1) changes.push(...fillFormula(`=${top.formula}`, { row: area.r1, col }, { r1: area.r1 + 1, c1: col, r2: area.r2, c2: col }))
    }
  } else {
    for (let row = area.r1; row <= area.r2; row++) {
      const left = getCell(sheet, row, area.c1)
      if (left?.formula && area.c2 > area.c1) changes.push(...fillFormula(`=${left.formula}`, { row, col: area.c1 }, { r1: row, c1: area.c1 + 1, r2: row, c2: area.c2 }))
    }
  }
  return changes
}

export function fillSelection(bench: Workbench, direction: 'down' | 'right') {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  if (!workbook || !sheet || !selection) return
  const area = usedPart(sheet, selectionArea(selection))
  if ((area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1) > 100_000) { bench.setMessage({ tone: 'error', text: 'Select up to 100,000 cells to fill at once.' }); return }
  const changes = fillChanges(sheet, area, direction)
  if (!changes.length) { bench.setMessage({ tone: 'error', text: direction === 'down' ? 'Fill down copies the formulas in the selection’s top row. Select a range whose top row has formulas.' : 'Fill right copies the formulas in the selection’s left column. Select a range whose left column has formulas.' }); return }
  bench.apply(`Filled ${direction} ${sheet.name}!${areaName(area)}`, current => setFormulas(current, sheet.name, changes))
}

export function valuesOnly(bench: Workbench) {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  if (!workbook || !sheet || !selection) return
  const area = selectionArea(selection)
  const changes = sheet.formulaCells.filter(cell => cell.row >= area.r1 && cell.row <= area.r2 && cell.col >= area.c1 && cell.col <= area.c2 && !(cell.arrayRef && cell.arrayRef !== cell.ref)).map(cell => ({ row: cell.row, col: cell.col, formula: null }))
  if (!changes.length) { bench.setMessage({ tone: 'error', text: 'There are no formulas in the selection.' }); return }
  if (!window.confirm(`Replace ${changes.length.toLocaleString()} formula${changes.length === 1 ? '' : 's'} in ${areaName(area)} with their last calculated values? You can undo this before saving.`)) return
  bench.apply(`Turned ${changes.length.toLocaleString()} formulas in ${sheet.name}!${areaName(area)} into values`, current => setFormulas(current, sheet.name, changes))
}

function downloadCsv(bench: Workbench) {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  if (!workbook || !sheet || !selection) return
  const area = selectionArea(selection)
  const text = selectionText(workbook, sheet, area, 'csv')
  if (text === null) { bench.setMessage({ tone: 'error', text: 'That selection is too large to export. Select a smaller range.' }); return }
  const url = URL.createObjectURL(new Blob(['\ufeff', text], { type: 'text/csv' }))
  const link = document.createElement('a')
  link.href = url
  link.download = `${workbook.fileName.replace(/\.[^.]+$/, '')} ${sheet.name} ${areaName(area).replace(':', '-')}.csv`
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

const number = (value: number | null) => value === null ? '—' : Math.abs(value) >= 1e15 || (value !== 0 && Math.abs(value) < 1e-6) ? value.toExponential(4) : value.toLocaleString(undefined, { maximumFractionDigits: 6 })

export function SelectionBar({ bench }: { bench: Workbench }) {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  const [more, setMore] = useState(false)
  const area = selection ? selectionArea(selection) : null
  const stats = useMemo(() => workbook && sheet && area ? selectionStats(workbook, sheet, area) : null, [workbook, sheet, area?.r1, area?.c1, area?.r2, area?.c2])
  if (!workbook || !sheet || !area || !stats) return null
  const multi = stats.cells > 1
  const close = (event: { currentTarget: HTMLElement }) => { const details = event.currentTarget.closest('details'); if (details) details.open = false }
  return <div className="xw-selbar" aria-live="polite">
    <span className="xw-selbar-stats">
      <span><b>{areaName(area)}</b></span>
      {multi && <span>{(area.r2 - area.r1 + 1).toLocaleString()} × {(area.c2 - area.c1 + 1).toLocaleString()}</span>}
      {stats.numbers > 0 && <span>Sum <b>{number(stats.sum)}</b></span>}
      {stats.numbers > 0 && multi && <span>Average <b>{number(stats.average)}</b></span>}
      {multi && <span>Count <b>{stats.filled.toLocaleString()}</b></span>}
      {multi && stats.numbers > 0 && <span>Numbers <b>{stats.numbers.toLocaleString()}</b></span>}
      {multi && <button type="button" className="xw-link" onClick={() => setMore(value => !value)} aria-expanded={more}><Sigma size={13}/> {more ? 'Fewer' : 'More'} stats</button>}
    </span>
    <span className="xw-row">
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => fillSelection(bench, 'down')} disabled={area.r1 === area.r2} title="Copy the top row's formulas down the selection, adjusting relative references (Ctrl+D)"><ArrowDownToLine size={15}/> Fill down</button>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => fillSelection(bench, 'right')} disabled={area.c1 === area.c2} title="Copy the left column's formulas across the selection (Ctrl+R)"><ArrowRightToLine size={15}/> Fill right</button>
      <details className="xw-menu">
        <summary className="adm-btn adm-btn-ghost xw-btn-sm"><ClipboardCopy size={15}/> Copy / export</summary>
        <div className="xw-menu-list" role="menu">
          <button type="button" role="menuitem" onClick={event => { close(event); void copySelection(bench, 'values') }}>Copy values (Ctrl+C)</button>
          <button type="button" role="menuitem" onClick={event => { close(event); void copySelection(bench, 'formulas') }}>Copy with formulas</button>
          <button type="button" role="menuitem" onClick={event => { close(event); void copySelection(bench, 'markdown') }}>Copy as a Markdown table</button>
          <button type="button" role="menuitem" onClick={event => { close(event); downloadCsv(bench) }}><FileDown size={14}/> Download as .csv</button>
          <button type="button" role="menuitem" onClick={event => { close(event); valuesOnly(bench) }}><Eraser size={14}/> Turn formulas into values</button>
          <p className="xw-muted">Shown values, as formatted in the grid.</p>
        </div>
      </details>
    </span>
    {more && multi && <dl className="xw-stats xw-selstats">
      {([['Cells', stats.cells.toLocaleString()], ['Filled', stats.filled.toLocaleString()], ['Blank', stats.blanks.toLocaleString()], ['Numbers', stats.numbers.toLocaleString()], ['Text', stats.text.toLocaleString()], ['Formulas', stats.formulas.toLocaleString()], ['Errors', stats.errors.toLocaleString()], ['Distinct', stats.distinct.toLocaleString()], ['Sum', number(stats.sum)], ['Average', number(stats.average)], ['Median', number(stats.median)], ['Min', number(stats.min)], ['Max', number(stats.max)], ['Std dev', number(stats.stdev)]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
    </dl>}
  </div>
}

function resolveTarget(workbook: Workbook, currentSheet: string, text: string): { sheet: string; area: Area } | null {
  const input = text.trim()
  if (!input) return null
  const named = workbook.names.find(name => name.name.toLowerCase() === input.toLowerCase() && (!name.scope || name.scope.toLowerCase() === currentSheet.toLowerCase()))
    ?? workbook.names.find(name => name.name.toLowerCase() === input.toLowerCase())
  const target = named ? named.refersTo.replace(/^=/, '').split(',')[0] : input
  const bang = target.lastIndexOf('!')
  const sheetName = bang >= 0 ? target.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'") : currentSheet
  const sheet = findSheet(workbook, sheetName)
  const area = parseArea(bang >= 0 ? target.slice(bang + 1) : target) ?? (/^\$?\d+(:\$?\d+)?$/.test(bang >= 0 ? target.slice(bang + 1) : target) ? rowsArea(bang >= 0 ? target.slice(bang + 1) : target) : null)
  if (!sheet || !area) return null
  return { sheet: sheet.name, area }
}

function rowsArea(text: string): Area | null {
  const [a, b = a] = text.replace(/\$/g, '').split(':').map(Number)
  if (!a || !b) return null
  return { r1: Math.min(a, b), r2: Math.max(a, b), c1: 1, c2: MAX_COL }
}

export function GoToBox({ bench }: { bench: Workbench }) {
  const { workbook, selection } = bench
  const area = selection ? selectionArea(selection) : null
  const shown = area ? (area.r1 === area.r2 && area.c1 === area.c2 ? cellName(area.r1, area.c1) : areaName(area)) : ''
  const [draft, setDraft] = useState(shown)
  useEffect(() => { setDraft(shown) }, [shown])
  if (!workbook || !selection) return null
  const go = () => {
    const target = resolveTarget(workbook, selection.sheet, draft)
    if (!target) { bench.setMessage({ tone: 'error', text: `“${draft}” isn’t a cell, range or name in this workbook. Try B2, A1:D20, Sheet2!C5 or a defined name.` }); setDraft(shown); return }
    const sheet = findSheet(workbook, target.sheet)!
    const r2 = target.area.r2 >= MAX_ROW ? Math.max(target.area.r1, sheet.maxRow) : target.area.r2
    const c2 = target.area.c2 >= MAX_COL ? Math.max(target.area.c1, sheet.maxCol) : target.area.c2
    bench.setSelection({ sheet: target.sheet, row: target.area.r1, col: target.area.c1, endRow: r2, endCol: c2 })
  }
  return <input className="xw-addr" value={draft} spellCheck={false} aria-label="Selected cell or range. Type a cell, range or name and press Enter to go there." title="Type a cell (B2), range (A1:D20), Sheet2!C5 or a defined name, then press Enter"
    onChange={event => setDraft(event.target.value)} onFocus={event => event.currentTarget.select()}
    onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); go() } else if (event.key === 'Escape') { setDraft(shown); event.currentTarget.blur() } }}
    onBlur={() => setDraft(shown)}/>
}

type Match = { sheet: string; row: number; col: number; text: string; inFormula: boolean }

export function FindBar({ bench, open, onClose }: { bench: Workbench; open: number; onClose: () => void }) {
  const { workbook } = bench
  const [query, setQuery] = useState('')
  const [scope, setScope] = useState<'all' | 'sheet'>('all')
  const [lookIn, setLookIn] = useState<'both' | 'values' | 'formulas'>('both')
  const [matchCase, setMatchCase] = useState(false)
  const [whole, setWhole] = useState(false)
  const [index, setIndex] = useState(0)
  const input = useRef<HTMLInputElement>(null)
  useEffect(() => { if (open) { input.current?.focus(); input.current?.select() } }, [open])
  const matches = useMemo((): Match[] => {
    if (!workbook || !query) return []
    const needle = matchCase ? query : query.toLowerCase()
    const test = (text: string) => { const hay = matchCase ? text : text.toLowerCase(); return whole ? hay === needle : hay.includes(needle) }
    const found: Match[] = []
    const sheets = scope === 'sheet' && bench.selection ? workbook.sheets.filter(sheet => sheet.name === bench.selection!.sheet) : workbook.sheets
    for (const sheet of sheets) {
      const sorted = [...sheet.cells.values()].sort((a, b) => a.row - b.row || a.col - b.col)
      for (const cell of sorted) {
        if (found.length >= 2_000) return found
        const formula = cell.formula !== null ? `=${cell.formula}` : null
        if (lookIn !== 'values' && formula && test(formula)) { found.push({ sheet: sheet.name, row: cell.row, col: cell.col, text: formula, inFormula: true }); continue }
        if (lookIn !== 'formulas') {
          const shown = shownText(workbook, sheet, cell.row, cell.col, 'values')
          if (shown && test(shown)) found.push({ sheet: sheet.name, row: cell.row, col: cell.col, text: shown, inFormula: false })
        }
      }
    }
    return found
  }, [workbook, query, scope, lookIn, matchCase, whole, bench.selection?.sheet])
  useEffect(() => { setIndex(0) }, [matches])
  if (!workbook) return null
  const goTo = (next: number) => {
    if (!matches.length) return
    const wrapped = (next + matches.length) % matches.length
    setIndex(wrapped)
    const match = matches[wrapped]
    bench.setSelection({ sheet: match.sheet, row: match.row, col: match.col, endRow: match.row, endCol: match.col })
  }
  return <div className="xw-find" role="search">
    <div className="xw-row">
      <Search size={16} aria-hidden/>
      <input ref={input} className="xw-input" value={query} placeholder="Find in cells and formulas" aria-label="Find" onChange={event => setQuery(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); goTo(event.shiftKey ? index - 1 : (matches[index] && bench.selection?.row === matches[index].row && bench.selection?.col === matches[index].col ? index + 1 : index)) } else if (event.key === 'Escape') onClose() }}/>
      <select className="xw-select" value={scope} onChange={event => setScope(event.target.value as 'all' | 'sheet')} aria-label="Where to look"><option value="all">All sheets</option><option value="sheet">This sheet</option></select>
      <select className="xw-select" value={lookIn} onChange={event => setLookIn(event.target.value as 'both' | 'values' | 'formulas')} aria-label="Look in"><option value="both">Values and formulas</option><option value="values">Values only</option><option value="formulas">Formulas only</option></select>
      <label className="xw-check"><input type="checkbox" checked={matchCase} onChange={event => setMatchCase(event.target.checked)}/> Match case</label>
      <label className="xw-check"><input type="checkbox" checked={whole} onChange={event => setWhole(event.target.checked)}/> Whole cell</label>
      <span className="xw-muted">{query ? matches.length ? `${index + 1} of ${matches.length >= 2_000 ? '2,000+' : matches.length.toLocaleString()}` : 'No matches' : ''}</span>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => goTo(index - 1)} disabled={!matches.length}>Previous</button>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => goTo(index + 1)} disabled={!matches.length}>Next</button>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={onClose} aria-label="Close find"><X size={15}/></button>
    </div>
    {matches.length > 0 && <ul className="xw-find-list">{matches.slice(0, 200).map((match, position) => <li key={`${match.sheet}!${match.row}:${match.col}`}>
      <button type="button" className={position === index ? 'is-picked' : ''} onClick={() => goTo(position)}>
        <span className="xw-mono">{match.sheet}!{cellName(match.row, match.col)}</span>
        <span className={`xw-mono xw-muted${match.inFormula ? ' is-formula' : ''}`}>{match.text.length > 90 ? `${match.text.slice(0, 90)}…` : match.text}</span>
      </button>
    </li>)}</ul>}
  </div>
}
