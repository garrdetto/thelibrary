import type { LucideIcon } from 'lucide-react'
import { AlignCenter, AlignLeft, AlignRight, ArrowDownAZ, ArrowDownToLine, ArrowRightToLine, ArrowUpAZ, Baseline, Bold, CalendarDays, CheckSquare, Clock, ClipboardPaste, Columns3, Combine, Copy, Crosshair, DecimalsArrowLeft, DecimalsArrowRight, Eraser, EyeOff, Eye, FilterIcon, Grid2x2, Grid3x3, History, Italic, Layers, ListFilter, Maximize2, MoveHorizontal, Moon, Paintbrush, PaintBucket, Percent, Pin, Plus, Redo2, Replace, Rows3, Save, Scissors, Search, Settings2, Sigma, Snowflake, Sparkles, SplitSquareHorizontal, Strikethrough, Table2, TableProperties, Trash2, Type, Underline, Undo2, WrapText, ZoomIn, ZoomOut } from 'lucide-react'
import { cellScalar, formatDateText } from '@/lib/excel/cells'
import { autoSum } from '@/lib/excel/fill'
import { applyFormat, borderPreset, shiftDecimals, type BorderPreset } from '@/lib/excel/format'
import { styleAt } from '@/lib/excel/layout'
import { sortRange } from '@/lib/excel/rearrange'
import { areaName, indexToCol } from '@/lib/excel/refs'
import { addSheets, duplicateSheet, freeSheetName, gridXml, copyLeavesOut } from '@/lib/excel/sheets'
import { entryPatch, writePlanned, type PlannedCell } from '@/lib/excel/transform'
import { mergeAreas, mergeSameValues, setFreeze, setGridLines, setRows, setFilter, unmergeArea } from '@/lib/excel/view'
import { changeRowsOrColumns, clearContents, copyCells, dataArea, fillWithin, filterToSelected, fitColumns, formatSelection, hasHeader, pasteClipboard, pasteFromButton, removeSheet, select, setHidden, target, toggleFilter, type Context, type ToolId } from './actions'
import { valuesOnly } from './SelectionTools'
import { selectionArea } from './CellPanel'
import type { CellXf } from '@/lib/excel/styles'

export type Command = { id: string; label: string; group: string; keys?: string; icon?: LucideIcon; about?: string; active?: (ctx: Context) => boolean; run: (ctx: Context) => void }

export function activeLook(ctx: Context): CellXf | undefined {
  const { workbook, selection } = ctx.bench
  const at = target(ctx.bench)
  return workbook && selection && at ? styleAt(workbook, at.sheet, selection.row, selection.col) : undefined
}

const toggle = (key: 'bold' | 'italic' | 'underline' | 'strike' | 'wrap', on: string, off: string) => ({ active: (ctx: Context) => Boolean(activeLook(ctx)?.[key]), run: (ctx: Context) => { const next = !activeLook(ctx)?.[key]; formatSelection(ctx.bench, next ? on : off, { [key]: next }) } })
const align = (value: string, label: string) => ({ active: (ctx: Context) => activeLook(ctx)?.align === value, run: (ctx: Context) => formatSelection(ctx.bench, label, { align: activeLook(ctx)?.align === value ? null : value }) })
const number = (code: string | ((ctx: Context) => string), label: string) => (ctx: Context) => formatSelection(ctx.bench, label, { numFmt: typeof code === 'string' ? code : code(ctx) })
const tool = (id: ToolId) => ({ active: (ctx: Context) => ctx.tool === id, run: (ctx: Context) => ctx.openTool(ctx.tool === id ? null : id) })
const border = (preset: BorderPreset, label: string) => (ctx: Context) => formatSelection(ctx.bench, label, area => borderPreset(area, preset, { style: 'thin', color: '#000000' }))

function decimals(ctx: Context, step: 1 | -1) {
  const at = target(ctx.bench)
  if (!at) return
  ctx.bench.apply(step > 0 ? 'More decimals' : 'Fewer decimals', current => applyFormat(current, at.sheet.name, at.area, (row, col) => { const code = styleAt(at.workbook, at.sheet, row, col)?.numFmt ?? 'General'; return at.workbook.dateStyles.has(at.sheet.cells.get(`${row}:${col}`)?.s ?? 0) ? null : { numFmt: shiftDecimals(code, step) } }))
}

function sort(ctx: Context, descending: boolean) {
  const at = dataArea(ctx.bench)
  if (!at) return
  const header = hasHeader(at.workbook, at.sheet, at.area)
  if (ctx.bench.apply(`Sorted ${at.sheet.name}!${areaName(at.area)} by column ${indexToCol(at.col)}`, current => sortRange(current, at.sheet.name, at.area, [{ col: at.col, by: 'value', descending }], header))) ctx.bench.setMessage({ tone: 'ok', text: `Sorted ${areaName(at.area)} by column ${indexToCol(at.col)}, ${header ? 'keeping the header row on top' : 'with no header row'}. Undo with Ctrl+Z, or use Custom sort to choose.` })
}

function stamp(ctx: Context, kind: 'date' | 'time') {
  const at = target(ctx.bench)
  if (!at || !ctx.bench.selection) return
  const now = new Date()
  const serial = Math.round((Date.UTC(now.getFullYear(), now.getMonth(), now.getDate()) - Date.UTC(1899, 11, 30)) / 86_400_000)
  const text = kind === 'date' ? formatDateText(serial, ctx.prefs.dates) : `${now.getHours() % 12 || 12}:${String(now.getMinutes()).padStart(2, '0')} ${now.getHours() < 12 ? 'AM' : 'PM'}`
  const { row, col } = ctx.bench.selection
  ctx.bench.apply(`Inserted ${kind === 'date' ? 'today’s date' : 'the time'}`, current => writePlanned(current, at.sheet.name, [entryPatch(at.workbook, at.sheet, row, col, text, { order: ctx.prefs.dates })]))
}

function total(ctx: Context, fn: string) {
  const at = target(ctx.bench)
  if (!at) return
  let first: { row: number; col: number } | undefined, last: typeof first
  if (ctx.bench.apply(fn === 'SUM' ? 'AutoSum' : `Added ${fn}`, current => { const cells = autoSum(current, at.sheet.name, at.area, fn); first = cells[0]; last = cells[cells.length - 1]; return writePlanned(current, at.sheet.name, cells) }) && first && last) select(ctx.bench, at.sheet.name, { r1: first.row, c1: first.col, r2: last.row, c2: last.col })
}

function merge(ctx: Context, join: string | null) {
  const at = target(ctx.bench)
  if (at && ctx.bench.apply(`Merged ${areaName(at.area)}`, current => mergeAreas(current, at.sheet.name, [at.area], join))) select(ctx.bench, at.sheet.name, at.area)
}

function painter(ctx: Context) {
  const at = target(ctx.bench)
  if (!at) return
  if (!ctx.painter) { void copyLook(ctx); return }
  pasteClipboard(ctx, ctx.painter, { what: 'formats' })
  ctx.setPainter(null)
}

async function copyLook(ctx: Context) {
  const at = target(ctx.bench)
  if (!at) return
  const { makeClip } = await import('@/lib/excel/fill')
  try { ctx.setPainter(makeClip(at.workbook, at.sheet, at.area, '')); ctx.bench.setMessage({ tone: 'ok', text: `Picked up the format of ${areaName(at.area)}. Select where it should go, then use Format painter again.` }) } catch (error) { ctx.bench.setMessage({ tone: 'error', text: error instanceof Error ? error.message : 'That format can’t be copied.' }) }
}

function step(ctx: Context, by: number) {
  const shown = ctx.bench.workbook?.sheets.filter(sheet => sheet.state === 'visible') ?? []
  const at = shown.findIndex(sheet => sheet.name === ctx.bench.selection?.sheet)
  const next = shown[(at + by + shown.length) % shown.length]
  if (next) ctx.bench.setSelection({ sheet: next.name, row: 1, col: 1, endRow: 1, endCol: 1 })
}

export function newSheet(ctx: Pick<Context, 'bench'>) {
  const { workbook, selection } = ctx.bench
  if (!workbook) return
  let number = workbook.sheets.length + 1
  while (workbook.sheets.some(sheet => sheet.name.toLowerCase() === `sheet${number}`)) number++
  const name = freeSheetName(workbook, `Sheet${number}`)
  if (ctx.bench.apply(`Added ${name}`, current => addSheets(current, [{ name, xml: gridXml([]) }], selection?.sheet ?? null))) ctx.bench.setSelection({ sheet: name, row: 1, col: 1, endRow: 1, endCol: 1 })
}

export function copySheet(ctx: Pick<Context, 'bench'>, source: string) {
  const { workbook } = ctx.bench
  if (!workbook) return
  const name = freeSheetName(workbook, source)
  const missing = copyLeavesOut(workbook, source)
  if (!ctx.bench.apply(`Copied ${source} to ${name}`, current => duplicateSheet(current, source, name))) return
  ctx.bench.setSelection({ sheet: name, row: 1, col: 1, endRow: 1, endCol: 1 })
  if (missing.length) ctx.bench.setMessage({ tone: 'ok', text: `Copied ${source} to ${name}. Left out of the copy: ${missing.join(', ')}.` })
}

export const commands: Command[] = [
  { id: 'undo', label: 'Undo', group: 'Edit', keys: 'Ctrl+Z', icon: Undo2, run: ctx => ctx.bench.undo() },
  { id: 'redo', label: 'Redo', group: 'Edit', keys: 'Ctrl+Y', icon: Redo2, run: ctx => ctx.bench.redo() },
  { id: 'history', label: 'History of changes', group: 'Edit', icon: History, about: 'Every step, with a jump to any of them', ...tool('history') },
  { id: 'cut', label: 'Cut (formulas follow)', group: 'Edit', keys: 'Ctrl+X', icon: Scissors, run: ctx => void copyCells(ctx, true) },
  { id: 'copy', label: 'Copy', group: 'Edit', keys: 'Ctrl+C', icon: Copy, run: ctx => void copyCells(ctx, false) },
  { id: 'copy-formulas', label: 'Copy with formulas', group: 'Edit', keys: 'Ctrl+Shift+C', run: ctx => void copyCells(ctx, false, 'formulas') },
  { id: 'paste', label: 'Paste', group: 'Edit', icon: ClipboardPaste, about: 'Ctrl+V. Codes keep their zeros and nothing turns into a date', run: ctx => void pasteFromButton(ctx) },
  { id: 'paste-values', label: 'Paste values only', group: 'Edit', icon: Type, about: 'Ctrl+Shift+V', run: ctx => void pasteFromButton(ctx, true) },
  { id: 'paste-special', label: 'Paste special: transpose, formats, add, multiply…', group: 'Edit', keys: 'Ctrl+Alt+V', icon: ClipboardPaste, ...tool('paste-special') },
  { id: 'format-painter', label: 'Format painter', group: 'Edit', keys: 'Ctrl+Alt+C', icon: Paintbrush, active: ctx => Boolean(ctx.painter), run: painter },
  { id: 'clear', label: 'Clear contents', group: 'Edit', keys: 'Delete', icon: Eraser, run: ctx => clearContents(ctx.bench) },
  { id: 'fill-down', label: 'Fill down', group: 'Edit', keys: 'Ctrl+D', icon: ArrowDownToLine, run: ctx => fillWithin(ctx.bench, 'down') },
  { id: 'fill-right', label: 'Fill right', group: 'Edit', keys: 'Ctrl+R', icon: ArrowRightToLine, run: ctx => fillWithin(ctx.bench, 'right') },
  { id: 'find', label: 'Find', group: 'Edit', keys: 'Ctrl+F', icon: Search, run: ctx => ctx.openFind() },
  { id: 'select-special', label: 'Select blanks, errors, duplicates…', group: 'Edit', icon: Crosshair, ...tool('select') },

  { id: 'bold', label: 'Bold', group: 'Format', keys: 'Ctrl+B', icon: Bold, ...toggle('bold', 'Made bold', 'Removed bold') },
  { id: 'italic', label: 'Italic', group: 'Format', keys: 'Ctrl+I', icon: Italic, ...toggle('italic', 'Made italic', 'Removed italic') },
  { id: 'underline', label: 'Underline', group: 'Format', keys: 'Ctrl+U', icon: Underline, ...toggle('underline', 'Underlined', 'Removed the underline') },
  { id: 'strike', label: 'Strikethrough', group: 'Format', keys: 'Ctrl+5', icon: Strikethrough, ...toggle('strike', 'Struck through', 'Removed the strikethrough') },
  { id: 'align-left', label: 'Align left', group: 'Format', icon: AlignLeft, ...align('left', 'Aligned left') },
  { id: 'align-center', label: 'Align centre', group: 'Format', icon: AlignCenter, ...align('center', 'Centred') },
  { id: 'align-right', label: 'Align right', group: 'Format', icon: AlignRight, ...align('right', 'Aligned right') },
  { id: 'wrap', label: 'Wrap text', group: 'Format', icon: WrapText, ...toggle('wrap', 'Wrapped text', 'Stopped wrapping') },
  { id: 'center-across', label: 'Centre across selection (no merging)', group: 'Format', icon: MoveHorizontal, about: 'Looks merged, but sorting and selecting still work', ...align('centerContinuous', 'Centred across') },
  { id: 'merge', label: 'Merge cells', group: 'Format', icon: Combine, run: ctx => merge(ctx, null) },
  { id: 'merge-keep', label: 'Merge and keep all text', group: 'Format', icon: Combine, run: ctx => merge(ctx, ' ') },
  { id: 'merge-same', label: 'Merge equal cells down', group: 'Format', icon: Combine, run: ctx => { const at = target(ctx.bench); if (at) ctx.bench.apply('Merged equal cells', current => mergeSameValues(current, at.sheet.name, at.area)) } },
  { id: 'unmerge', label: 'Unmerge', group: 'Format', icon: SplitSquareHorizontal, run: ctx => { const at = target(ctx.bench); if (at) ctx.bench.apply('Unmerged cells', current => unmergeArea(current, at.sheet.name, at.area, false)) } },
  { id: 'unmerge-fill', label: 'Unmerge and fill every cell', group: 'Format', icon: SplitSquareHorizontal, run: ctx => { const at = target(ctx.bench); if (at) ctx.bench.apply('Unmerged and filled cells', current => unmergeArea(current, at.sheet.name, at.area, true)) } },
  { id: 'format-general', label: 'Format as General', group: 'Format', keys: 'Ctrl+Shift+~', run: number('General', 'Set the General format') },
  { id: 'format-number', label: 'Format as number (1,234.50)', group: 'Format', keys: 'Ctrl+Shift+1', run: number('#,##0.00', 'Formatted as numbers') },
  { id: 'format-currency', label: 'Format as currency', group: 'Format', keys: 'Ctrl+Shift+4', run: number('$#,##0.00', 'Formatted as currency') },
  { id: 'format-percent', label: 'Format as percent', group: 'Format', keys: 'Ctrl+Shift+5', icon: Percent, run: number('0%', 'Formatted as percent') },
  { id: 'format-date', label: 'Format as date', group: 'Format', keys: 'Ctrl+Shift+3', icon: CalendarDays, run: number(ctx => ctx.prefs.dates === 'mdy' ? 'm/d/yyyy' : 'dd/mm/yyyy', 'Formatted as dates') },
  { id: 'format-text', label: 'Format as text', group: 'Format', icon: Type, run: number('@', 'Formatted as text') },
  { id: 'more-decimals', label: 'More decimals', group: 'Format', icon: DecimalsArrowRight, run: ctx => decimals(ctx, 1) },
  { id: 'fewer-decimals', label: 'Fewer decimals', group: 'Format', icon: DecimalsArrowLeft, run: ctx => decimals(ctx, -1) },
  { id: 'border-all', label: 'All borders', group: 'Format', icon: Grid3x3, run: border('all', 'Added borders') },
  { id: 'border-outside', label: 'Outside border', group: 'Format', keys: 'Ctrl+Shift+7', icon: Grid2x2, run: border('outside', 'Added an outside border') },
  { id: 'border-bottom', label: 'Bottom border', group: 'Format', run: border('bottom', 'Added a bottom border') },
  { id: 'border-top', label: 'Top border', group: 'Format', run: border('top', 'Added a top border') },
  { id: 'border-none', label: 'No borders', group: 'Format', run: border('none', 'Removed borders') },
  { id: 'table-look', label: 'Style as a table', group: 'Format', icon: TableProperties, ...tool('table-look') },
  { id: 'clear-format', label: 'Clear formatting', group: 'Format', keys: 'Ctrl+\\', icon: Baseline, run: ctx => formatSelection(ctx.bench, 'Cleared the formatting', { clear: true }) },

  { id: 'autosum', label: 'AutoSum', group: 'Insert', keys: 'Alt+=', icon: Sigma, run: ctx => total(ctx, 'SUM') },
  { id: 'auto-average', label: 'Add averages', group: 'Insert', run: ctx => total(ctx, 'AVERAGE') },
  { id: 'auto-count', label: 'Add counts', group: 'Insert', run: ctx => total(ctx, 'COUNT') },
  { id: 'today', label: 'Insert today’s date', group: 'Insert', keys: 'Ctrl+;', icon: CalendarDays, run: ctx => stamp(ctx, 'date') },
  { id: 'now', label: 'Insert the time', group: 'Insert', keys: 'Ctrl+Shift+;', icon: Clock, run: ctx => stamp(ctx, 'time') },
  { id: 'checkbox', label: 'Checkboxes', group: 'Insert', icon: CheckSquare, about: 'Excel’s own cell checkboxes, TRUE or FALSE underneath', active: ctx => Boolean(activeLook(ctx)?.checkbox), run: ctx => {
    const at = target(ctx.bench)
    if (!at) return
    const on = !activeLook(ctx)?.checkbox
    const cells: PlannedCell[] = []
    for (let row = at.area.r1; row <= at.area.r2; row++) for (let col = at.area.c1; col <= at.area.c2; col++) cells.push({ row, col, ...(on && cellScalar(at.workbook, at.sheet, row, col) === null ? { value: false } : {}), format: { checkbox: on } })
    ctx.bench.apply(on ? 'Added checkboxes' : 'Removed checkboxes', current => writePlanned(current, at.sheet.name, cells))
  } },
  { id: 'insert-rows', label: 'Insert rows above', group: 'Insert', keys: 'Ctrl+Alt+=', icon: Rows3, run: ctx => changeRowsOrColumns(ctx, 'rows', 'insert') },
  { id: 'insert-columns', label: 'Insert columns left', group: 'Insert', icon: Columns3, run: ctx => changeRowsOrColumns(ctx, 'cols', 'insert') },
  { id: 'delete-rows', label: 'Delete rows', group: 'Insert', keys: 'Ctrl+Alt+-', icon: Trash2, run: ctx => changeRowsOrColumns(ctx, 'rows', 'delete') },
  { id: 'delete-columns', label: 'Delete columns', group: 'Insert', icon: Trash2, run: ctx => changeRowsOrColumns(ctx, 'cols', 'delete') },
  { id: 'new-sheet', label: 'New sheet', group: 'Insert', keys: 'Shift+F11', icon: Plus, run: newSheet },
  { id: 'copy-sheet', label: 'Duplicate this sheet', group: 'Insert', icon: Layers, run: ctx => { const name = ctx.bench.selection?.sheet; if (name) copySheet(ctx, name) } },
  { id: 'delete-sheet', label: 'Delete this sheet', group: 'Insert', icon: Trash2, run: ctx => { const name = ctx.bench.selection?.sheet; if (name) removeSheet(ctx, name) } },

  { id: 'sort-asc', label: 'Sort A to Z', group: 'Data', icon: ArrowDownAZ, run: ctx => sort(ctx, false) },
  { id: 'sort-desc', label: 'Sort Z to A', group: 'Data', icon: ArrowUpAZ, run: ctx => sort(ctx, true) },
  { id: 'sort-custom', label: 'Custom sort: several columns, colour, length', group: 'Data', icon: ListFilter, ...tool('sort') },
  { id: 'filter', label: 'Filter', group: 'Data', keys: 'Ctrl+Shift+L', icon: FilterIcon, active: ctx => Boolean(target(ctx.bench)?.sheet.filter), run: ctx => toggleFilter(ctx.bench) },
  { id: 'filter-value', label: 'Filter to this value', group: 'Data', icon: FilterIcon, run: ctx => filterToSelected(ctx.bench) },
  { id: 'filter-clear', label: 'Show all filtered rows', group: 'Data', icon: FilterIcon, run: ctx => { const at = target(ctx.bench); if (at?.sheet.filter) ctx.bench.apply('Cleared the filter', current => setFilter(current, at.sheet.name, at.sheet.filter!.area)) } },
  { id: 'clean', label: 'Clean up text, numbers and dates', group: 'Data', icon: Sparkles, about: 'Trim, change case, text to numbers or dates, find and extract, round, fill blanks, hide errors', ...tool('clean') },
  { id: 'duplicates', label: 'Remove or highlight duplicates', group: 'Data', icon: Copy, ...tool('duplicates') },
  { id: 'similar', label: 'Fix similar spellings', group: 'Data', icon: Replace, ...tool('similar') },
  { id: 'split', label: 'Split a column', group: 'Data', icon: SplitSquareHorizontal, ...tool('split') },
  { id: 'combine', label: 'Combine columns', group: 'Data', icon: Combine, ...tool('combine') },
  { id: 'summary', label: 'Summarize (like a PivotTable, always up to date)', group: 'Data', icon: Table2, ...tool('summary') },
  { id: 'unpivot', label: 'Unpivot columns into rows', group: 'Data', icon: Table2, ...tool('unpivot') },
  { id: 'split-sheets', label: 'Split into a sheet per value', group: 'Data', icon: Layers, ...tool('split-sheets') },
  { id: 'combine-sheets', label: 'Combine sheets into one', group: 'Data', icon: Layers, ...tool('combine-sheets') },
  { id: 'colors', label: 'Sum and count by colour', group: 'Data', icon: PaintBucket, ...tool('colors') },
  { id: 'values-only', label: 'Turn formulas into values', group: 'Data', icon: Eraser, run: ctx => valuesOnly(ctx.bench) },

  { id: 'freeze', label: 'Freeze panes here', group: 'View', icon: Snowflake, active: ctx => { const layout = target(ctx.bench)?.sheet.layout; return Boolean(layout && (layout.frozenRows || layout.frozenCols)) }, run: ctx => {
    const at = target(ctx.bench)
    if (!at) return
    const { frozenRows, frozenCols } = at.sheet.layout
    if (frozenRows || frozenCols) { ctx.bench.apply('Unfroze the panes', current => setFreeze(current, at.sheet.name, 0, 0)); return }
    if (at.area.r1 === 1 && at.area.c1 === 1) { ctx.bench.setMessage({ tone: 'error', text: 'Click the first cell that should scroll: everything above and left of it stays in place. For just the top row, click A2.' }); return }
    ctx.bench.apply('Froze the panes', current => setFreeze(current, at.sheet.name, at.area.r1 - 1, at.area.c1 - 1))
  } },
  { id: 'freeze-row', label: 'Freeze the top row', group: 'View', icon: Snowflake, run: ctx => { const at = target(ctx.bench); if (at) ctx.bench.apply('Froze the top row', current => setFreeze(current, at.sheet.name, 1, 0)) } },
  { id: 'freeze-column', label: 'Freeze the first column', group: 'View', icon: Snowflake, run: ctx => { const at = target(ctx.bench); if (at) ctx.bench.apply('Froze the first column', current => setFreeze(current, at.sheet.name, 0, 1)) } },
  { id: 'hide-rows', label: 'Hide rows', group: 'View', keys: 'Ctrl+Alt+9', icon: EyeOff, run: ctx => setHidden(ctx.bench, 'rows', true) },
  { id: 'hide-columns', label: 'Hide columns', group: 'View', keys: 'Ctrl+Alt+0', icon: EyeOff, run: ctx => setHidden(ctx.bench, 'cols', true) },
  { id: 'show-rows', label: 'Show hidden rows here', group: 'View', icon: Eye, run: ctx => setHidden(ctx.bench, 'rows', false) },
  { id: 'show-columns', label: 'Show hidden columns here', group: 'View', icon: Eye, run: ctx => setHidden(ctx.bench, 'cols', false) },
  { id: 'show-all', label: 'Show every hidden row and column', group: 'View', icon: Eye, run: ctx => {
    const at = target(ctx.bench)
    if (!at) return
    if (at.sheet.filter?.columns.length) { ctx.bench.setMessage({ tone: 'error', text: 'Some rows are hidden by the filter. Clear the filter first.' }); return }
    ctx.bench.apply('Showed every row and column', current => setColumnsShown(setRows(current, at.sheet.name, new Map([...at.sheet.layout.hiddenRows].map(row => [row, { hidden: false }]))), current, at.sheet.name))
  } },
  { id: 'fit-columns', label: 'Fit column widths', group: 'View', icon: Maximize2, run: ctx => { const at = target(ctx.bench); if (!at) return; const whole = at.area.c1 === at.area.c2 && at.area.r1 === at.area.r2; fitColumns(ctx.bench, Array.from({ length: whole ? at.sheet.maxCol : at.area.c2 - at.area.c1 + 1 }, (_, index) => (whole ? 1 : at.area.c1) + index)) } },
  { id: 'gridlines', label: 'Gridlines', group: 'View', icon: Grid3x3, active: ctx => Boolean(target(ctx.bench)?.sheet.layout.showGridLines), run: ctx => { const at = target(ctx.bench); if (at) ctx.bench.apply(at.sheet.layout.showGridLines ? 'Hid the gridlines' : 'Showed the gridlines', current => setGridLines(current, at.sheet.name, !at.sheet.layout.showGridLines)) } },
  { id: 'dark', label: 'Dark sheet', group: 'View', icon: Moon, active: ctx => ctx.prefs.dark, about: 'Darkens the cells themselves, on screen only', run: ctx => ctx.setPrefs({ dark: !ctx.prefs.dark }) },
  { id: 'focus-cell', label: 'Highlight the current row and column', group: 'View', icon: Crosshair, active: ctx => ctx.prefs.focus, run: ctx => ctx.setPrefs({ focus: !ctx.prefs.focus }) },
  { id: 'show-formulas', label: 'Show formulas', group: 'View', keys: 'Ctrl+`', active: ctx => ctx.view.formulas, run: ctx => ctx.setView({ formulas: !ctx.view.formulas }) },
  { id: 'show-styles', label: 'Show cell formatting', group: 'View', active: ctx => ctx.view.styles, run: ctx => ctx.setView({ styles: !ctx.view.styles }) },
  { id: 'show-rules', label: 'Show conditional formats', group: 'View', active: ctx => ctx.view.rules, run: ctx => ctx.setView({ rules: !ctx.view.rules }) },
  { id: 'zoom-in', label: 'Zoom in', group: 'View', keys: 'Ctrl+Alt+ArrowUp', icon: ZoomIn, run: ctx => ctx.zoomGrid(10) },
  { id: 'zoom-out', label: 'Zoom out', group: 'View', keys: 'Ctrl+Alt+ArrowDown', icon: ZoomOut, run: ctx => ctx.zoomGrid(-10) },
  { id: 'zoom-reset', label: 'Zoom to 100%', group: 'View', run: ctx => ctx.zoomGrid(null) },
  { id: 'sheet-side', label: 'Sheets as a searchable list', group: 'View', icon: Layers, active: ctx => ctx.prefs.sheetList === 'side', run: ctx => ctx.setPrefs({ sheetList: ctx.prefs.sheetList === 'side' ? 'tabs' : 'side' }) },
  { id: 'next-sheet', label: 'Next sheet', group: 'View', keys: 'Alt+PageDown', run: ctx => step(ctx, 1) },
  { id: 'previous-sheet', label: 'Previous sheet', group: 'View', keys: 'Alt+PageUp', run: ctx => step(ctx, -1) },

  { id: 'save', label: 'Save a copy', group: 'Workbook', keys: 'Ctrl+S', icon: Save, run: ctx => ctx.bench.download() },
  { id: 'palette', label: 'Search every command', group: 'Workbook', keys: 'Ctrl+K', icon: Search, run: ctx => ctx.openPalette() },
  { id: 'customize', label: 'Customize toolbar and shortcuts', group: 'Workbook', icon: Settings2, run: ctx => ctx.openCustomize() },
]

function setColumnsShown(parts: ReturnType<typeof setRows>, workbook: Parameters<typeof setRows>[0], sheet: string) {
  const path = workbook.sheets.find(item => item.name === sheet)!.path
  const xml = parts.get(path)
  return typeof xml === 'string' ? new Map(parts).set(path, xml.replace(/<col\b[^>]*>/g, tag => tag.replace(/\shidden="(?:1|true)"/, ''))) : parts
}

export const commandById = new Map(commands.map(command => [command.id, command]))
export const pinIcon = Pin

const names: Record<string, string> = { ' ': 'Space', Escape: 'Esc' }

/** A key press as text, like "Ctrl+Shift+L". Letters and digits go by the key itself, so Shift+1 reads as 1. */
export function keyText(event: Pick<KeyboardEvent, 'key' | 'code' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey'>) {
  if (['Control', 'Shift', 'Alt', 'Meta', 'AltGraph', 'Dead', 'Process', 'Unidentified'].includes(event.key) && !/^(Digit|Key|Equal|Minus|Semicolon|Backquote|Backslash)/.test(event.code)) return ''
  const digit = /^Digit(\d)$/.exec(event.code)?.[1]
  const symbol = ({ Equal: '=', Minus: '-', Semicolon: ';', Backslash: '\\' } as Record<string, string>)[event.code]
  const letter = /^[a-z]$/i.test(event.key) ? event.key.toUpperCase() : /^Key([A-Z])$/.exec(event.code)?.[1]
  const key = event.code === 'Backquote' ? (event.shiftKey ? '~' : '`') : digit ?? symbol ?? letter ?? names[event.key] ?? (event.key.length === 1 ? event.key.toUpperCase() : event.key)
  return [(event.ctrlKey || event.metaKey) && 'Ctrl', event.altKey && 'Alt', event.shiftKey && 'Shift', key].filter(Boolean).join('+')
}

export const keysOf = (command: Command, custom: Record<string, string>) => custom[command.id] ?? command.keys ?? ''

export function commandFor(text: string, custom: Record<string, string>) {
  return text ? commands.find(command => keysOf(command, custom) === text) ?? null : null
}

export const areaOf = (ctx: Context) => ctx.bench.selection ? selectionArea(ctx.bench.selection) : null
