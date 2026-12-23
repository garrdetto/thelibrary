import { checkFormula } from '@/lib/excel/assist'
import { cellScalar, cellText, editText, usedArea, writeCells } from '@/lib/excel/cells'
import { entryProblem } from '@/lib/excel/choices'
import { fillFormula, stripFormulaPrefix } from '@/lib/excel/edits'
import { fillArea, makeClip, openRows, pasteClip, pasteGrid, type Clip, type PasteOptions } from '@/lib/excel/fill'
import { applyFormat, type FormatPatch } from '@/lib/excel/format'
import { columnPixels, digitWidth, fontStack, styleAt } from '@/lib/excel/layout'
import { parseDelimited } from '@/lib/excel/new-book'
import { leftBehind, moveCells } from '@/lib/excel/rearrange'
import { areaName, cellName, type Area } from '@/lib/excel/refs'
import { changeStructure, deleteSheet } from '@/lib/excel/structure'
import { entryPatch, writePlanned } from '@/lib/excel/transform'
import { currentChoices, dataRegion, setColumns, setFilter, setRows, type ColumnEdit, type RowEdit } from '@/lib/excel/view'
import { findSheet, type Sheet, type Workbook } from '@/lib/excel/workbook'
import { assistContext, selectionArea } from './CellPanel'
import { selectionText } from './SelectionTools'
import type { Preferences } from './preferences'
import type { useImpact } from './StructureBar'
import type { Workbench } from './useWorkbench'

export type ToolId = 'sort' | 'duplicates' | 'clean' | 'split' | 'combine' | 'unpivot' | 'summary' | 'split-sheets' | 'combine-sheets' | 'colors' | 'similar' | 'select' | 'paste-special' | 'history' | 'table-look'
export type Context = {
  bench: Workbench
  prefs: Preferences
  setPrefs: (patch: Partial<Preferences>) => void
  clip: Clip | null
  setClip: (clip: Clip | null) => void
  painter: Clip | null
  setPainter: (clip: Clip | null) => void
  tool: ToolId | null
  openTool: (tool: ToolId | null) => void
  openPalette: () => void
  openCustomize: () => void
  openFind: () => void
  edit: (request?: { text?: string; list?: boolean }) => void
  confirm: ReturnType<typeof useImpact>['confirm']
  view: { formulas: boolean; styles: boolean; rules: boolean }
  setView: (patch: Partial<Context['view']>) => void
  zoomGrid: (step: number | null) => void
}

export function target(bench: Workbench): { workbook: Workbook; sheet: Sheet; area: Area } | null {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  return workbook && sheet && selection ? { workbook, sheet, area: selectionArea(selection) } : null
}

export const select = (bench: Workbench, sheet: string, area: Area) => bench.setSelection({ sheet, row: area.r1, col: area.c1, endRow: area.r2, endCol: area.c2 })
/** Hands the keyboard back to the cells after a button or menu, unless that opened a dialog or something to type in. */
export function focusGrid() {
  requestAnimationFrame(() => {
    if (document.querySelector('dialog[open]') || document.activeElement?.matches('textarea,input,select')) return
    document.querySelector<HTMLElement>('.xw-grid')?.focus({ preventScroll: true })
  })
}
const fail = (bench: Workbench, text: string) => bench.setMessage({ tone: 'error', text })
const single = (area: Area) => area.r1 === area.r2 && area.c1 === area.c2

/** Writes typed text into a cell, or into every selected cell with `fill`. Returns why it wasn't accepted, or null. */
export function commitEntry(bench: Workbench, prefs: Preferences, row: number, col: number, text: string, fill: boolean): string | null {
  const at = target(bench)
  if (!at) return null
  const { workbook, sheet, area } = at
  const many = fill && !single(area)
  if (!many && text === editText(workbook, sheet, row, col, prefs.dates)) return null
  const entered = text.startsWith('=') && text.trim().length > 1 ? text.trim() : text
  if (entered.startsWith('=') && entered.length > 1) {
    const blocking = checkFormula(entered, assistContext(workbook)).find(issue => issue.level === 'error')
    if (blocking) return blocking.message
  }
  const patch = entryPatch(workbook, sheet, row, col, entered, { order: prefs.dates, asText: prefs.entry === 'text' })
  const problem = entryProblem(workbook, sheet, row, col, entered, patch.value ?? null)
  if (problem) return problem
  if (many) {
    const spots = area
    if (patch.formula) return bench.attempt(`Filled ${sheet.name}!${areaName(area)}`, current => writeCells(current, sheet.name, fillFormula(patch.formula!, { row, col }, spots).filter(change => !hiddenByFilter(sheet, change.row)).map(change => ({ row: change.row, col: change.col, formula: `=${stripFormulaPrefix(change.formula!)}` }))))
    const cells = openRows(sheet, spots.r1, spots.r2).flatMap(line => Array.from({ length: spots.c2 - spots.c1 + 1 }, (_, index) => entryPatch(workbook, sheet, line, spots.c1 + index, entered, { order: prefs.dates, asText: prefs.entry === 'text' })))
    return bench.attempt(`Filled ${sheet.name}!${areaName(area)}`, current => writePlanned(current, sheet.name, cells))
  }
  return bench.attempt(entered === '' ? `Cleared ${sheet.name}!${cellName(row, col)}` : `Set ${sheet.name}!${cellName(row, col)}`, current => {
    const parts = writePlanned(current, sheet.name, [patch])
    const width = typeof patch.value === 'number' ? widthFor(workbook, sheet, col, entered.trim()) : null
    return width ? setColumns({ ...current, parts }, sheet.name, new Map([[col, { width }]])) : parts
  })
}

/** Like Excel, a column nobody has resized widens for a number or date typed into it that would otherwise show as ####. */
function widthFor(workbook: Workbook, sheet: Sheet, col: number, text: string) {
  if (sheet.layout.columns.some(info => info.width !== null && col >= info.min && col <= info.max)) return null
  const base = workbook.baseFont
  const pixels = measure(text, `${base.size * 4 / 3}px ${fontStack(base.name)}`) + 12
  return pixels > columnPixels(workbook, sheet, col)[col] ? pixels / digitWidth(base) : null
}

const hiddenByFilter = (sheet: Sheet, row: number) => Boolean(sheet.filter && sheet.layout.hiddenRows.has(row))

export function formatSelection(bench: Workbench, label: string, format: FormatPatch | ((area: Area) => (row: number, col: number) => FormatPatch | null)) {
  const at = target(bench)
  if (!at) return
  const make = typeof format === 'function' ? format(at.area) : () => format
  bench.apply(`${label} on ${at.sheet.name}!${areaName(at.area)}`, current => applyFormat(current, at.sheet.name, at.area, (row, col) => hiddenByFilter(at.sheet, row) ? null : make(row, col)))
}

export function clearContents(bench: Workbench) {
  const at = target(bench)
  if (!at) return
  const area = usedArea(at.sheet, at.area)
  const cells = openRows(at.sheet, area.r1, area.r2).flatMap(row => Array.from({ length: area.c2 - area.c1 + 1 }, (_, index) => ({ row, col: area.c1 + index }))).filter(spot => { const cell = at.sheet.cells.get(`${spot.row}:${spot.col}`); return cell && (cell.formula !== null || cell.value !== null || cell.error) })
  if (!cells.length) return
  bench.apply(`Cleared ${at.sheet.name}!${areaName(at.area)}`, current => writeCells(current, at.sheet.name, cells.map(spot => ({ ...spot, value: null }))))
}

export async function copyCells(ctx: Context, cut: boolean, mode: 'values' | 'formulas' = 'values') {
  const { bench } = ctx
  const at = target(bench)
  if (!at) return
  const area = usedArea(at.sheet, at.area)
  const text = selectionText(at.workbook, at.sheet, area, mode)
  if (text === null) { fail(bench, 'That selection is too large to copy. Select a smaller range.'); return }
  try { ctx.setClip(makeClip(at.workbook, at.sheet, area, text, cut)) } catch (error) {
    ctx.setClip(null)
    if (cut) { fail(bench, error instanceof Error ? error.message : 'That can’t be cut.'); return }
  }
  const done = cut ? `Cut ${areaName(area)}. Paste it where it should go; formulas that use it will follow.` : `Copied ${areaName(area)}${mode === 'formulas' ? ' with formulas' : ''}. Paste it here, in Excel or anywhere else.`
  try {
    await navigator.clipboard.writeText(text)
    bench.setMessage({ tone: 'ok', text: done })
  } catch { bench.setMessage({ tone: 'ok', text: `${done.split('.')[0]} for pasting on this page. The browser did not allow copying to other programs.` }) }
}

const sameText = (a: string, b: string) => a.replace(/\r\n?/g, '\n').replace(/\n+$/, '') === b.replace(/\r\n?/g, '\n').replace(/\n+$/, '')

export function pasteClipboard(ctx: Context, clip: Clip, options: PasteOptions) {
  const at = target(ctx.bench)
  if (!at) return
  const { bench } = ctx
  if (clip.cut && options.what === 'all' && !options.transpose) {
    const moved = { r1: at.area.r1, c1: at.area.c1, r2: at.area.r1 + clip.area.r2 - clip.area.r1, c2: at.area.c1 + clip.area.c2 - clip.area.c1 }
    const behind = leftBehind(at.workbook, clip.sheet, clip.area)
    if (!bench.apply(`Moved ${clip.sheet}!${areaName(clip.area)} to ${at.sheet.name}!${areaName(moved)}`, current => moveCells(current, clip.sheet, clip.area, at.sheet.name, { row: moved.r1, col: moved.c1 }))) return
    ctx.setClip(null)
    select(bench, at.sheet.name, moved)
    if (behind.names.length || behind.rules) bench.setMessage({ tone: 'ok', text: `Moved, and formulas that use those cells follow. Still pointing at the old place: ${[behind.names.length ? `the name${behind.names.length === 1 ? '' : 's'} ${behind.names.slice(0, 5).join(', ')}` : '', behind.rules ? `${behind.rules} conditional format or drop-down rule${behind.rules === 1 ? '' : 's'}` : ''].filter(Boolean).join(' and ')}.` })
    return
  }
  const what = options.math ? 'and calculated' : options.what === 'all' ? '' : `${options.what} `
  bench.apply(`Pasted ${what}${options.transpose ? 'transposed ' : ''}into ${at.sheet.name}!${cellName(at.area.r1, at.area.c1)}`.replace('  ', ' '), current => pasteClip(current, at.sheet.name, at.area, clip, options))
}

export function pasteText(ctx: Context, text: string, plain = false) {
  const { bench, clip, prefs } = ctx
  if (!text && !clip) return
  if (clip && (!text || sameText(text, clip.text))) { pasteClipboard(ctx, clip, { what: plain ? 'values' : 'all' }); return }
  const at = target(bench)
  if (!at) return
  const grid = text.includes('\t') || /\r?\n./.test(text) || /^".*"\r?\n?$/s.test(text) ? parseDelimited(text, '\t') : [[text.replace(/\r?\n$/, '')]]
  if (!grid.length) return
  ctx.setClip(null)
  bench.apply(`Pasted ${grid.length.toLocaleString()} row${grid.length === 1 ? '' : 's'} into ${at.sheet.name}!${cellName(at.area.r1, at.area.c1)}`, current => pasteGrid(current, at.sheet.name, at.area, grid, { order: prefs.dates, asText: prefs.entry === 'text' }))
}

export async function pasteFromButton(ctx: Context, plain = false) {
  let text = ''
  try { text = await navigator.clipboard.readText() } catch {
    if (!ctx.clip) { fail(ctx.bench, 'The browser did not allow reading the clipboard. Press Ctrl+V instead.'); return }
  }
  pasteText(ctx, text, plain)
}

export function fillWithin(bench: Workbench, direction: 'down' | 'right') {
  const at = target(bench)
  if (!at) return
  const area = { ...at.area }
  if (direction === 'down' && area.r1 === area.r2 && area.r1 > 1) area.r1--
  if (direction === 'right' && area.c1 === area.c2 && area.c1 > 1) area.c1--
  const source = direction === 'down' ? { ...area, r2: area.r1 } : { ...area, c2: area.c1 }
  bench.apply(`Filled ${direction} ${at.sheet.name}!${areaName(at.area)}`, current => fillArea(current, at.sheet.name, source, area, false))
}

export function dragFill(bench: Workbench, source: Area, into: Area, copy: boolean) {
  const at = target(bench)
  if (at) bench.apply(`Filled ${at.sheet.name}!${areaName(into)}`, current => fillArea(current, at.sheet.name, source, into, !copy))
}

let canvas: CanvasRenderingContext2D | null | undefined
function measure(text: string, font: string) {
  canvas ??= document.createElement('canvas').getContext('2d')
  if (!canvas) return text.length * 7
  canvas.font = font
  return Math.max(...text.split('\n').map(line => canvas!.measureText(line).width))
}

/** Column widths that show everything in them, measured in each cell's own font. */
export function fitColumns(bench: Workbench, columns: number[]) {
  const at = target(bench)
  if (!at) return
  const { workbook, sheet } = at
  const wanted = new Set(columns)
  const widest = new Map<number, number>()
  for (const cell of sheet.cells.values()) {
    if (!wanted.has(cell.col) || sheet.merged.some(area => area.c2 > area.c1 && cell.row >= area.r1 && cell.row <= area.r2 && cell.col >= area.c1 && cell.col <= area.c2)) continue
    const text = cellText(workbook, sheet, cell.row, cell.col)
    if (!text) continue
    const look = styleAt(workbook, sheet, cell.row, cell.col)
    const size = (look?.fontSize ?? workbook.baseFont.size) * 4 / 3
    const width = measure(text.slice(0, 400), `${look?.italic ? 'italic ' : ''}${look?.bold ? '700 ' : ''}${size}px ${fontStack(look?.fontName ?? workbook.baseFont.name)}`) + 10 + (look?.indent ?? 0) * 9 + (sheet.filter && cell.row === sheet.filter.area.r1 ? 18 : 0)
    if (width > (widest.get(cell.col) ?? 0)) widest.set(cell.col, width)
  }
  const digit = digitWidth(workbook.baseFont)
  const edits = new Map(columns.filter(col => widest.has(col)).map((col): [number, ColumnEdit] => [col, { width: Math.min(120, Math.max(3, widest.get(col)! / digit)) }]))
  if (edits.size) bench.apply(`Fitted ${edits.size === 1 ? 'a column' : `${edits.size} columns`}`, current => setColumns(current, sheet.name, edits))
}

export function resize(bench: Workbench, axis: 'rows' | 'cols', indexes: number[], pixels: number | null) {
  const at = target(bench)
  if (!at) return
  if (axis === 'cols') {
    if (pixels === null) { fitColumns(bench, indexes); return }
    const width = pixels / digitWidth(at.workbook.baseFont)
    bench.apply(pixels < 2 ? 'Hid the column' : `Set the width of ${indexes.length === 1 ? 'a column' : `${indexes.length} columns`}`, current => setColumns(current, at.sheet.name, new Map(indexes.map((col): [number, ColumnEdit] => [col, pixels < 2 ? { hidden: true } : { width, hidden: false }]))))
    return
  }
  bench.apply(pixels === null ? 'Reset the row height' : pixels < 2 ? 'Hid the row' : `Set the height of ${indexes.length === 1 ? 'a row' : `${indexes.length} rows`}`, current => setRows(current, at.sheet.name, new Map(indexes.map((row): [number, RowEdit] => [row, pixels === null ? { height: null } : pixels < 2 ? { hidden: true } : { height: pixels * 3 / 4, hidden: false }]))))
}

export function setHidden(bench: Workbench, axis: 'rows' | 'cols', hidden: boolean) {
  const at = target(bench)
  if (!at) return
  const [from, to] = axis === 'rows' ? [at.area.r1, at.area.r2] : [at.area.c1, at.area.c2]
  const low = hidden ? from : Math.max(1, from - 1), high = hidden ? to : to + 1
  const list = Array.from({ length: high - low + 1 }, (_, index) => low + index)
  const noun = axis === 'rows' ? 'rows' : 'columns'
  if (axis === 'cols' && hidden && columnPixels(at.workbook, at.sheet, Math.max(at.sheet.maxCol, high)).slice(1).every((width, index) => !width || list.includes(index + 1))) { fail(bench, 'That would hide every column with data.'); return }
  bench.apply(`${hidden ? 'Hid' : 'Showed'} ${noun}`, current => axis === 'rows' ? setRows(current, at.sheet.name, new Map(list.map(row => [row, { hidden }]))) : setColumns(current, at.sheet.name, new Map(list.map(col => [col, { hidden }]))))
}

export function changeRowsOrColumns(ctx: Pick<Context, 'bench' | 'confirm'>, axis: 'rows' | 'cols', kind: 'insert' | 'delete') {
  const { bench } = ctx
  const at = target(bench)
  if (!at || !bench.selection) return
  const { area, sheet } = at
  const count = axis === 'rows' ? area.r2 - area.r1 + 1 : area.c2 - area.c1 + 1
  const whole = areaName(axis === 'rows' ? { r1: area.r1, r2: area.r2, c1: 1, c2: 16_384 } : { r1: 1, r2: 1_048_576, c1: area.c1, c2: area.c2 })
  const noun = `${count === 1 ? '' : `${count} `}${axis === 'rows' ? 'row' : 'column'}${count === 1 ? '' : 's'}`
  const op = { sheet: sheet.name, axis, kind, at: axis === 'rows' ? area.r1 : area.c1, count }
  const selection = bench.selection
  const run = () => { if (bench.apply(`${kind === 'insert' ? 'Inserted' : 'Deleted'} ${noun} at ${sheet.name}!${whole}`, current => changeStructure(current, op))) bench.setSelection(kind === 'insert' ? selection : { ...selection, endRow: selection.row, endCol: selection.col }) }
  if (kind === 'insert') run()
  else ctx.confirm(`Delete ${noun} (${whole}) on ${sheet.name}?`, `Delete ${noun}`, { kind: 'structure', op }, run)
}

export function removeSheet(ctx: Pick<Context, 'bench' | 'confirm'>, name: string) {
  const { bench } = ctx
  ctx.confirm(`Delete the sheet ${name}?`, `Delete ${name}`, { kind: 'sheet', sheet: name }, () => {
    if (!bench.apply(`Deleted the sheet ${name}`, current => deleteSheet(current, name)) || bench.selection?.sheet !== name) return
    const next = bench.workbook?.sheets.find(item => item.name !== name && item.state === 'visible')
    if (next) bench.setSelection({ sheet: next.name, row: 1, col: 1, endRow: 1, endCol: 1 })
  })
}

/** The selection, or the block of data around it when a single cell is selected. */
export function dataArea(bench: Workbench): { workbook: Workbook; sheet: Sheet; area: Area; col: number } | null {
  const at = target(bench)
  if (!at || !bench.selection) return null
  const area = single(at.area) ? dataRegion(at.sheet, at.area.r1, at.area.c1) : usedArea(at.sheet, at.area)
  return { workbook: at.workbook, sheet: at.sheet, area, col: Math.min(area.c2, Math.max(area.c1, bench.selection.col)) }
}

/** Whether a range starts with a header row: text on top of columns that hold something other than text, or bold on top of plain. */
export function hasHeader(workbook: Workbook, sheet: Sheet, area: Area) {
  if (area.r2 <= area.r1) return false
  const columns = Array.from({ length: area.c2 - area.c1 + 1 }, (_, index) => area.c1 + index)
  const tops = columns.map(col => cellScalar(workbook, sheet, area.r1, col))
  if (!tops.some(value => typeof value === 'string') || tops.some(value => typeof value === 'number')) return false
  if (sheet.filter?.area.r1 === area.r1 || sheet.tableInfo.some(table => table.area.r1 === area.r1 && table.headerRows)) return true
  if (columns.some((col, index) => typeof tops[index] === 'string' && typeof cellScalar(workbook, sheet, area.r1 + 1, col) === 'number')) return true
  if (columns.some(col => styleAt(workbook, sheet, area.r1, col)?.bold && !styleAt(workbook, sheet, area.r1 + 1, col)?.bold)) return true
  return new Set(tops.map(value => String(value ?? '').toLowerCase())).size === tops.length && columns.every(col => { const seen = new Set<string>(); for (let row = area.r1 + 1; row <= Math.min(area.r2, area.r1 + 50); row++) seen.add(cellText(workbook, sheet, row, col).toLowerCase()); return !seen.has(cellText(workbook, sheet, area.r1, col).toLowerCase()) })
}

export function toggleFilter(bench: Workbench) {
  const at = dataArea(bench)
  if (!at) return
  if (at.sheet.filter) { bench.apply(`Removed the filter on ${at.sheet.name}`, current => setFilter(current, at.sheet.name, null)); return }
  if (at.area.r2 <= at.area.r1) { fail(bench, 'Click a cell inside your data first, or select the range with its header row.'); return }
  bench.apply(`Added a filter to ${at.sheet.name}!${areaName(at.area)}`, current => setFilter(current, at.sheet.name, at.area))
}

export function filterToSelected(bench: Workbench) {
  const at = target(bench)
  if (!at || !bench.selection) return
  const { row, col } = bench.selection
  const region = at.sheet.filter?.area ?? dataRegion(at.sheet, row, col)
  if (row <= region.r1 || row > region.r2 || col < region.c1 || col > region.c2) { fail(bench, 'Click a cell in the data, under its header row.'); return }
  const text = cellText(at.workbook, at.sheet, row, col)
  const choices = currentChoices(at.sheet)
  choices.set(col, new Set([text]))
  bench.apply(`Filtered ${at.sheet.name} to “${text || 'blank'}”`, current => setFilter(current, at.sheet.name, region, choices))
}
