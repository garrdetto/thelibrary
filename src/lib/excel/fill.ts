import { cellScalar } from './cells'
import { isError, type Scalar } from './calc'
import { shiftFormula } from './formula'
import { checkSize } from './format'
import { styleIndexAt } from './layout'
import { type Area } from './refs'
import { requireSheet, type PlannedCell } from './transform'
import { writeCells } from './cells'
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

export type ClipCell = { value: CellValue; error: string | null; formula: string | null; style: number; look: string } | null
/** Cells copied inside the workbench: what they hold and how they look, so they can be pasted with formulas and formats. */
export type Clip = { sheet: string; area: Area; text: string; cells: ClipCell[][]; cut: boolean }

export function makeClip(workbook: Workbook, sheet: Sheet, area: Area, text: string, cut = false): Clip {
  checkSize(area)
  const cells: ClipCell[][] = []
  for (let row = area.r1; row <= area.r2; row++) {
    const line: ClipCell[] = []
    for (let col = area.c1; col <= area.c2; col++) {
      const cell = getCell(sheet, row, col), style = styleIndexAt(sheet, row, col)
      const value = cellScalar(workbook, sheet, row, col)
      line.push({ value: isError(value) ? null : value, error: isError(value) ? value.error : null, formula: cell?.formula ?? null, style, look: JSON.stringify(workbook.xfs[style] ?? null) })
    }
    cells.push(line)
  }
  return { sheet: sheet.name, area, text, cells, cut }
}

export type PasteOptions = { what: 'all' | 'values' | 'formulas' | 'formats'; transpose?: boolean; skipBlanks?: boolean; math?: '+' | '-' | '*' | '/' }

/** Where a paste lands: the copied size, repeated to cover a selection that is a whole multiple of it. */
export function pasteArea(rows: number, cols: number, selection: Area): Area {
  const height = selection.r2 - selection.r1 + 1, width = selection.c2 - selection.c1 + 1
  return { r1: selection.r1, c1: selection.c1, r2: selection.r1 + (height % rows === 0 ? height : rows) - 1, c2: selection.c1 + (width % cols === 0 ? width : cols) - 1 }
}

export function pasteClip(workbook: Workbook, sheetName: string, selection: Area, clip: Clip, options: PasteOptions): Parts {
  const sheet = requireSheet(workbook, sheetName)
  const rows = options.transpose ? clip.cells[0].length : clip.cells.length, cols = options.transpose ? clip.cells.length : clip.cells[0].length
  const area = pasteArea(rows, cols, selection)
  checkSize(area)
  const patches: PlannedCell[] = []
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const down = (row - area.r1) % rows, across = (col - area.c1) % cols
    const from = options.transpose ? { r: across, c: down } : { r: down, c: across }
    const source = clip.cells[from.r][from.c]
    const blank = !source || (source.value === null && !source.error && source.formula === null)
    if (options.skipBlanks && blank) continue
    const known = source && JSON.stringify(workbook.xfs[source.style] ?? null) === source.look
    const style = (options.what === 'all' || options.what === 'formats') && known ? source.style : undefined
    if (options.what === 'formats') { if (style !== undefined && style !== styleIndexAt(sheet, row, col)) patches.push({ row, col, style }); continue }
    if (options.math) {
      const own = getCell(sheet, row, col)
      const by = source?.value
      if (typeof by !== 'number') continue
      if (own?.formula) patches.push({ row, col, formula: `=(${own.formula})${options.math}${by < 0 ? `(${by})` : by}` })
      else if (own && typeof own.value === 'number') patches.push({ row, col, value: Number((options.math === '+' ? own.value + by : options.math === '-' ? own.value - by : options.math === '*' ? own.value * by : own.value / by).toPrecision(15)) })
      continue
    }
    if (source?.formula && options.what !== 'values') {
      const dRow = row - (clip.area.r1 + from.r), dCol = col - (clip.area.c1 + from.c)
      patches.push({ row, col, formula: `=${shiftFormula(source.formula, dRow, dCol)}`, style })
    } else patches.push({ row, col, ...(source?.error ? { error: source.error } : { value: source?.value ?? null }), style })
  }
  if (!patches.length) throw new Error('There is nothing to paste there.')
  return writeCells(workbook, sheet.name, patches)
}
