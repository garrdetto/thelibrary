import { cellScalar, isBlank, writeCells, type DateOrder } from './cells'
import { isError, type Scalar } from './calc'
import { shiftFormula } from './formula'
import { checkSize } from './format'
import { styleIndexAt } from './layout'
import { MAX_ROW, areaName, indexToCol, type Area } from './refs'
import { entryPatch, requireSheet, writePlanned, type PlannedCell } from './transform'
import { getCell, type CellValue, type Parts, type Sheet, type Workbook } from './workbook'

const lists = [
  ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'],
  ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'],
  ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'],
  ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'],
  ['Q1', 'Q2', 'Q3', 'Q4'],
]

const wrap = (index: number, size: number) => ((index % size) + size) % size

/** The value at a position before or after the seed cells (0 is the first seed), continuing numbers, dates, month and day names, "Item 1" and otherwise repeating. */
export function seriesValue(seed: Scalar[], isDate: boolean, at: number): CellValue {
  const plain = seed.map((value): CellValue => isError(value) ? null : value)
  const repeat = plain[wrap(at, plain.length)]
  if (plain.every((value): value is number => typeof value === 'number')) {
    if (plain.length === 1) return isDate ? plain[0] + at : plain[0]
    const mean = plain.reduce((sum, value) => sum + value, 0) / plain.length, middle = (plain.length - 1) / 2
    const slope = plain.reduce((sum, value, index) => sum + (index - middle) * (value - mean), 0) / plain.reduce((sum, _, index) => sum + (index - middle) ** 2, 0)
    const result = Number((mean + slope * (at - middle)).toPrecision(12))
    return isDate && plain.every(Number.isInteger) ? Math.round(result) : result
  }
  if (!plain.every((value): value is string => typeof value === 'string')) return repeat
  for (const list of lists) {
    const spots = plain.map(value => list.findIndex(item => item.toLowerCase() === value.trim().toLowerCase()))
    if (spots.includes(-1)) continue
    const step = spots.length > 1 ? wrap(spots[1] - spots[0], list.length) : 1
    const word = list[wrap(spots[0] + step * at, list.length)]
    return plain[0] === plain[0].toUpperCase() ? word.toUpperCase() : plain[0] === plain[0].toLowerCase() ? word.toLowerCase() : word
  }
  const parts = plain.map(value => /^(.*?)(\d{1,15})$/s.exec(value))
  if (parts.every(part => part && part[1] === parts[0]![1])) {
    const numbers = parts.map(part => Number(part![2]))
    const step = numbers.length > 1 ? numbers[1] - numbers[0] : 1
    if (numbers.every((number, index) => number === numbers[0] + step * index)) {
      const next = numbers[0] + step * at
      if (next >= 0) return `${parts[0]![1]}${String(next).padStart(parts[0]![2].startsWith('0') ? parts[0]![2].length : 0, '0')}`
    }
  }
  return repeat
}

/** Fills the rest of `target` from `source`, which it must contain. `series` continues patterns; otherwise the cells are copied. Formulas always move with their cell. */
export function fillArea(workbook: Workbook, sheetName: string, source: Area, target: Area, series: boolean): Parts {
  const sheet = requireSheet(workbook, sheetName)
  checkSize(target)
  const cells: PlannedCell[] = []
  const down = target.c1 === source.c1 && target.c2 === source.c2
  const line = (at: (index: number) => { row: number; col: number }, size: number, from: number, to: number) => {
    const spots = Array.from({ length: size }, (_, index) => at(index))
    const seed = spots.map(spot => cellScalar(workbook, sheet, spot.row, spot.col))
    const models = spots.map(spot => getCell(sheet, spot.row, spot.col))
    const isDate = seed.every((value, index) => typeof value === 'number' && workbook.dateStyles.has(styleIndexAt(sheet, spots[index].row, spots[index].col)))
    const constants = models.every(model => !model?.formula)
    for (let index = from; index <= to; index++) {
      if (index >= 0 && index < size) continue
      const origin = wrap(index, size), spot = at(index), base = spots[origin], model = models[origin]
      const style = styleIndexAt(sheet, base.row, base.col)
      if (model?.formula) cells.push({ ...spot, formula: `=${shiftFormula(model.formula, spot.row - base.row, spot.col - base.col)}`, style })
      else if (model?.error) cells.push({ ...spot, error: model.error, style })
      else cells.push({ ...spot, value: series && constants && seed.every(value => value !== null) ? seriesValue(seed, isDate, index) : model?.value ?? null, style })
    }
  }
  if (down) for (let col = source.c1; col <= source.c2; col++) line(index => ({ row: source.r1 + index, col }), source.r2 - source.r1 + 1, target.r1 - source.r1, target.r2 - source.r1)
  else for (let row = source.r1; row <= source.r2; row++) line(index => ({ row, col: source.c1 + index }), source.c2 - source.c1 + 1, target.c1 - source.c1, target.c2 - source.c1)
  if (!cells.length) return workbook.parts
  return writeCells(workbook, sheet.name, cells)
}

export type ClipCell = { row: number; col: number; value: CellValue; error: string | null; formula: string | null; style: number; look: string }
/** Cells copied inside the workbench: what they hold and how they look, so they can be pasted with formulas and formats. */
export type Clip = { sheet: string; area: Area; text: string; cells: ClipCell[][]; cut: boolean }

/** Rows of a range that take part in copying, clearing and pasting: while a filter is on, the rows it hides are left out. */
export function openRows(sheet: Sheet, r1: number, r2: number) {
  const rows: number[] = []
  for (let row = r1; row <= r2; row++) if (!sheet.filter || !sheet.layout.hiddenRows.has(row)) rows.push(row)
  return rows
}

function takeRows(sheet: Sheet, from: number, count: number) {
  const rows: number[] = []
  for (let row = from; rows.length < count && row <= MAX_ROW; row++) if (!sheet.filter || !sheet.layout.hiddenRows.has(row)) rows.push(row)
  if (rows.length < count) throw new Error('There isn’t enough room below for everything copied.')
  return rows
}

export function makeClip(workbook: Workbook, sheet: Sheet, area: Area, text: string, cut = false): Clip {
  checkSize(area)
  const rows = openRows(sheet, area.r1, area.r2)
  if (!rows.length) throw new Error('Every row of the selection is hidden by the filter.')
  if (cut && rows.length !== area.r2 - area.r1 + 1) throw new Error('Clear the filter before cutting; some rows of the selection are hidden.')
  const cells = rows.map(row => Array.from({ length: area.c2 - area.c1 + 1 }, (_, index): ClipCell => {
    const col = area.c1 + index
    const style = styleIndexAt(sheet, row, col)
    const value = cellScalar(workbook, sheet, row, col)
    return { row, col, value: isError(value) ? null : value, error: isError(value) ? value.error : null, formula: getCell(sheet, row, col)?.formula ?? null, style, look: JSON.stringify(workbook.xfs[style] ?? null) }
  }))
  return { sheet: sheet.name, area, text, cells, cut }
}

export type PasteOptions = { what: 'all' | 'values' | 'formulas' | 'formats'; transpose?: boolean; skipBlanks?: boolean; math?: '+' | '-' | '*' | '/' }

/** Where a paste lands: the copied size, repeated to cover a selection that is a whole multiple of it, and only on rows a filter shows. */
export function pasteSpots(sheet: Sheet, rows: number, cols: number, selection: Area) {
  const height = openRows(sheet, selection.r1, selection.r2).length, width = selection.c2 - selection.c1 + 1
  const across = width % cols === 0 ? width : cols
  const lines = takeRows(sheet, selection.r1, height && height % rows === 0 ? height : rows)
  checkSize({ r1: 1, r2: lines.length, c1: 1, c2: across })
  if (selection.c1 + across - 1 > 16_384) throw new Error('There isn’t enough room to the right for everything copied.')
  return { rows: lines, cols: Array.from({ length: across }, (_, index) => selection.c1 + index), area: { r1: lines[0], r2: lines[lines.length - 1], c1: selection.c1, c2: selection.c1 + across - 1 } }
}

export function pasteClip(workbook: Workbook, sheetName: string, selection: Area, clip: Clip, options: PasteOptions): Parts {
  const sheet = requireSheet(workbook, sheetName)
  const rows = options.transpose ? clip.cells[0].length : clip.cells.length, cols = options.transpose ? clip.cells.length : clip.cells[0].length
  const spots = pasteSpots(sheet, rows, cols, selection)
  const patches: PlannedCell[] = []
  spots.rows.forEach((row, rowIndex) => spots.cols.forEach((col, colIndex) => {
    const down = rowIndex % rows, across = colIndex % cols
    const source = options.transpose ? clip.cells[across][down] : clip.cells[down][across]
    const blank = source.value === null && !source.error && source.formula === null
    if (options.skipBlanks && blank) return
    const known = JSON.stringify(workbook.xfs[source.style] ?? null) === source.look
    const style = (options.what === 'all' || options.what === 'formats') && known ? source.style : undefined
    if (options.what === 'formats') { if (style !== undefined && style !== styleIndexAt(sheet, row, col)) patches.push({ row, col, style }); return }
    if (options.math) {
      const own = getCell(sheet, row, col), by = source.value
      if (typeof by !== 'number') return
      if (own?.formula) patches.push({ row, col, formula: `=(${own.formula})${options.math}${by < 0 ? `(${by})` : by}` })
      else if (own && typeof own.value === 'number') patches.push({ row, col, value: Number((options.math === '+' ? own.value + by : options.math === '-' ? own.value - by : options.math === '*' ? own.value * by : own.value / by).toPrecision(15)) })
      return
    }
    if (source.formula && options.what !== 'values') patches.push({ row, col, formula: `=${shiftFormula(source.formula, row - source.row, col - source.col)}`, style })
    else patches.push({ row, col, ...(source.error ? { error: source.error } : { value: source.value }), style })
  }))
  if (!patches.length) throw new Error(options.math ? 'There are no numbers to calculate with.' : 'There is nothing to paste there.')
  return writeCells(workbook, sheet.name, patches)
}

/** Writes pasted text into the sheet with the careful typing rules, so nothing turns into a date or loses its zeros. */
export function pasteGrid(workbook: Workbook, sheetName: string, selection: Area, grid: string[][], options: { order: DateOrder; asText: boolean }): Parts {
  const sheet = requireSheet(workbook, sheetName)
  const width = grid.reduce((most, row) => Math.max(most, row.length), 1)
  const spots = pasteSpots(sheet, grid.length, width, selection)
  return writePlanned(workbook, sheet.name, spots.rows.flatMap((row, rowIndex) => spots.cols.map((col, colIndex) => entryPatch(workbook, sheet, row, col, grid[rowIndex % grid.length][colIndex % width] ?? '', options))))
}

/** The cells and SUM formulas AutoSum writes: under each selected column, or for the numbers above or left of a single empty cell. */
export function autoSum(workbook: Workbook, sheetName: string, area: Area, fn = 'SUM'): PlannedCell[] {
  const sheet = requireSheet(workbook, sheetName)
  const numeric = (row: number, col: number) => { const value = row >= 1 && col >= 1 ? cellScalar(workbook, sheet, row, col) : null; return typeof value === 'number' }
  if (area.r1 === area.r2 && area.c1 === area.c2) {
    const { r1: row, c1: col } = area
    let from = row - 1
    while (numeric(from, col)) from--
    if (from < row - 1) return [{ row, col, formula: `=${fn}(${indexToCol(col)}${from + 1}:${indexToCol(col)}${row - 1})` }]
    from = col - 1
    while (numeric(row, from)) from--
    if (from < col - 1) return [{ row, col, formula: `=${fn}(${areaName({ r1: row, r2: row, c1: from + 1, c2: col - 1 })})` }]
    throw new Error('Put the cursor under or beside some numbers, or select the numbers first.')
  }
  if (area.r1 === area.r2) {
    const col = area.c2 + 1
    if (!isBlank(sheet, area.r1, col)) throw new Error(`${indexToCol(col)}${area.r1} isn’t empty, so there is nowhere to put the total.`)
    return [{ row: area.r1, col, formula: `=${fn}(${areaName(area)})` }]
  }
  let last = area.r2
  while (last > area.r1 && Array.from({ length: area.c2 - area.c1 + 1 }, (_, index) => area.c1 + index).every(col => isBlank(sheet, last, col))) last--
  const cells: PlannedCell[] = []
  for (let col = area.c1; col <= area.c2; col++) {
    let any = false
    for (let row = area.r1; row <= last && !any; row++) any = numeric(row, col)
    if (!any) continue
    if (!isBlank(sheet, last + 1, col)) throw new Error(`${indexToCol(col)}${last + 1} isn’t empty, so there is nowhere to put the total.`)
    cells.push({ row: last + 1, col, formula: `=${fn}(${indexToCol(col)}${area.r1}:${indexToCol(col)}${last})` })
  }
  if (!cells.length) throw new Error('There are no numbers in the selection.')
  return cells
}
