import { cellScalar, cellText, isBlank, parseDateText, parseEntry, usedArea, writeCells, type CellPatch, type DateOrder } from './cells'
import { isError } from './calc'
import { StyleWriter, checkSize, type FormatPatch } from './format'
import { styleIndexAt } from './layout'
import { cellName, type Area } from './refs'
import { findSheet, getCell, type CellValue, type Parts, type Sheet, type Workbook } from './workbook'

/** A cell to write, with an optional format laid over the one it has. */
export type PlannedCell = CellPatch & { format?: FormatPatch }

export function requireSheet(workbook: Workbook, name: string): Sheet {
  const sheet = findSheet(workbook, name)
  if (!sheet) throw new Error(`There is no sheet named ${name}.`)
  return sheet
}

export function writePlanned(workbook: Workbook, sheetName: string, cells: PlannedCell[], base: Parts = workbook.parts): Parts {
  const sheet = requireSheet(workbook, sheetName)
  if (!cells.some(cell => cell.format)) return writeCells(workbook, sheet.name, cells, base)
  const parts = new Map(base)
  const writer = new StyleWriter(parts, workbook)
  const patches = cells.map(({ format, ...cell }): CellPatch => format ? { ...cell, style: writer.style(cell.style ?? styleIndexAt(sheet, cell.row, cell.col), format) } : cell)
  writer.commit()
  return writeCells(workbook, sheet.name, patches, parts)
}

/** What typing `text` into a cell writes. A number format is only given to cells that still have the General format, and text cells keep everything as text. */
export function entryPatch(workbook: Workbook, sheet: Sheet, row: number, col: number, text: string, options: { order?: DateOrder; asText?: boolean } = {}): PlannedCell {
  const format = workbook.xfs[styleIndexAt(sheet, row, col)]?.numFmt ?? 'General'
  const entry = parseEntry(text, options.asText || (format === '@' && !text.startsWith('=')) ? 'text' : 'careful', options.order, workbook.date1904)
  if (entry.formula) return { row, col, formula: entry.formula }
  if (typeof entry.value === 'number' && !entry.numFmt && format.includes('%')) return { row, col, value: Number((entry.value / 100).toPrecision(15)) }
  return { row, col, value: entry.value ?? null, ...(entry.numFmt && format === 'General' ? { format: { numFmt: entry.numFmt } } : {}) }
}

export type Transform =
  | { kind: 'trim' | 'upper' | 'lower' | 'proper' | 'sentence' | 'to-number' | 'to-text' | 'digits' | 'letters' | 'fill-down' | 'negate' }
  | { kind: 'to-date'; order: DateOrder }
  | { kind: 'prefix' | 'suffix' | 'fill-with' | 'iferror'; text: string }
  | { kind: 'replace'; find: string; with: string; regex: boolean; matchCase: boolean }
  | { kind: 'extract'; pattern: string }
  | { kind: 'pad'; length: number }
  | { kind: 'round'; places: number }
  | { kind: 'math'; op: '+' | '-' | '*' | '/'; by: number }

export type TransformPlan = { cells: PlannedCell[]; preview: { at: string; before: string; after: string }[]; skippedFormulas: number; unread: number }

const invisible = /[\u00AD\u200B-\u200F\u2028\u2029\u2060\uFEFF\u0000-\u0008\u000B\u000C\u000E-\u001F]/g

export function cleanText(text: string) {
  return text.replace(invisible, '').replace(/[\u00A0\u2000-\u200A\u202F\u3000\t]/g, ' ').replace(/ +/g, ' ').replace(/ ?\n ?/g, '\n').trim()
}

/** Reads text that is meant as a number: "1,234.50", "$5", "(100)", "100-", "12%", with any stray spaces. */
export function readNumber(input: string): { value: number; numFmt?: string } | null {
  let text = cleanText(input).replace(/\s/g, '')
  let sign = 1
  if (/^\(.+\)$/.test(text)) { sign = -1; text = text.slice(1, -1) }
  if (/^[^-].*-$/.test(text)) { sign = -1; text = text.slice(0, -1) }
  if (/^[-+−]/.test(text)) { if (text[0] !== '+') sign = -sign; text = text.slice(1) }
  const money = /^[$€£¥]|[$€£¥]$/.exec(text)?.[0]
  text = text.replace(/[$€£¥]/, '')
  const percent = text.endsWith('%')
  if (percent) text = text.slice(0, -1)
  if (/^\d{1,3}(\.\d{3})+,\d+$/.test(text)) text = text.replace(/\./g, '').replace(',', '.')
  else if (/^\d{1,3}(,\d{3})+(\.\d*)?$/.test(text)) text = text.replace(/,/g, '')
  if (!/^(\d+\.?\d*|\.\d+)(e[-+]?\d+)?$/i.test(text)) return null
  if (text.replace(/\D/g, '').replace(/^0+/, '').length > 15) return null
  const value = Number(text) * sign
  if (!Number.isFinite(value)) return null
  if (percent) return { value: Number((value / 100).toPrecision(15)), numFmt: '0.##%' }
  return { value, ...(money ? { numFmt: money === '$' ? '$#,##0.00' : `"${money}"#,##0.00` } : {}) }
}

const monthNames = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']

/** Reads text meant as a date in the given day/month order, including "3 Feb 2024", "Feb 3, 24" and 20240203. */
export function readDate(input: string, order: DateOrder, date1904 = false) {
  const text = cleanText(input).replace(/\s+/g, ' ')
  const direct = parseDateText(text, order, date1904)
  if (direct) return direct
  const year = (value: string) => value.length === 4 ? value : String(+value + (+value < 50 ? 2000 : 1900))
  const short = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2})$/.exec(text)
  if (short) return parseDateText(`${short[1]}/${short[2]}/${year(short[3])}`, order, date1904)
  const packed = /^(\d{4})(\d{2})(\d{2})$/.exec(text)
  if (packed) return parseDateText(`${packed[1]}-${packed[2]}-${packed[3]}`, order, date1904)
  const dayFirst = /^(?:[a-z]{3,9},? )?(\d{1,2})(?:st|nd|rd|th)?[ -]([a-z]{3,9})\.?,?[ -](\d{4}|\d{2})$/i.exec(text)
  const monthFirst = /^(?:[a-z]{3,9},? )?([a-z]{3,9})\.? (\d{1,2})(?:st|nd|rd|th)?,? (\d{4}|\d{2})$/i.exec(text)
  const parts = dayFirst ? [dayFirst[1], dayFirst[2], dayFirst[3]] : monthFirst ? [monthFirst[2], monthFirst[1], monthFirst[3]] : null
  if (!parts) return null
  const month = monthNames.indexOf(parts[1].slice(0, 3).toLowerCase()) + 1
  return month ? parseDateText(`${year(parts[2])}-${month}-${parts[0]}`, order, date1904) : null
}

export function buildPattern(find: string, regex: boolean, matchCase: boolean) {
  try { return new RegExp(regex ? find : find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), matchCase ? 'gu' : 'giu') } catch { throw new Error('That pattern isn’t a valid regular expression.') }
}

const roundTo = (value: number, places: number) => { const scale = 10 ** places; return Number((Math.sign(value) * Math.round(Number((Math.abs(value) * scale).toPrecision(15))) / scale).toPrecision(15)) }
const proper = (text: string) => text.toLowerCase().replace(/(^|[^\p{L}\p{N}'’])(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())
const sentence = (text: string) => text.toLowerCase().replace(/(^\s*|[.!?]\s+)(\p{L})/gu, (_, before: string, letter: string) => before + letter.toUpperCase())

/** Works out a change to every cell of an area without making it, so it can be previewed first. Formulas are only touched by IFERROR, rounding and arithmetic, which wrap them. */
export function planTransform(workbook: Workbook, sheetName: string, selection: Area, change: Transform): TransformPlan {
  const sheet = requireSheet(workbook, sheetName)
  const area = usedArea(sheet, selection)
  checkSize(area)
  const plan: TransformPlan = { cells: [], preview: [], skippedFormulas: 0, unread: 0 }
  const pattern = change.kind === 'replace' ? buildPattern(change.find, change.regex, change.matchCase) : change.kind === 'extract' ? buildPattern(change.pattern, true, false) : null
  if (change.kind === 'replace' && !change.find) throw new Error('Enter the text to find.')
  if (change.kind === 'extract' && !change.pattern) throw new Error('Enter a pattern to pull out.')
  if (change.kind === 'math' && (!Number.isFinite(change.by) || (change.op === '/' && change.by === 0))) throw new Error('Enter a number to calculate with.')
  const add = (row: number, col: number, before: string, after: string, patch: Omit<PlannedCell, 'row' | 'col'>) => {
    plan.cells.push({ row, col, ...patch })
    if (plan.preview.length < 60) plan.preview.push({ at: cellName(row, col), before, after })
  }
  const above = new Map<number, { row: number; value: CellValue }>()
  if (change.kind === 'fill-down') for (let col = area.c1; col <= area.c2; col++) if (area.r1 > 1) {
    const value = cellScalar(workbook, sheet, area.r1 - 1, col)
    if (value !== null && !isError(value) && isBlank(sheet, area.r1, col)) above.set(col, { row: area.r1 - 1, value })
  }
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const cell = getCell(sheet, row, col)
    if (change.kind === 'fill-down' || change.kind === 'fill-with') {
      if (!isBlank(sheet, row, col)) { const value = cellScalar(workbook, sheet, row, col); if (isError(value)) above.delete(col); else above.set(col, { row, value }); continue }
      const source = change.kind === 'fill-with' ? null : above.get(col)
      if (change.kind === 'fill-with') { if (change.text === '') continue; const patch = entryPatch(workbook, sheet, row, col, change.text); add(row, col, '', change.text, { value: patch.value, formula: patch.formula, format: patch.format }) }
      else if (source) add(row, col, '', cellText(workbook, sheet, source.row, col), { value: source.value, style: styleIndexAt(sheet, source.row, col) })
      continue
    }
    if (!cell) continue
    if (cell.formula !== null) {
      const by = change.kind === 'math' ? change.by < 0 ? `(${change.by})` : String(change.by) : ''
      const wrapped = change.kind === 'iferror' ? (/^IFERROR\(/i.test(cell.formula) ? null : `IFERROR(${cell.formula},${iferrorValue(change.text)})`)
        : change.kind === 'round' ? `ROUND(${cell.formula},${change.places})`
          : change.kind === 'math' ? `(${cell.formula})${change.op}${by}`
            : change.kind === 'negate' ? `-(${cell.formula})` : null
      if (!wrapped || cell.arrayRef) { plan.skippedFormulas++; continue }
      add(row, col, `=${cell.formula}`, `=${wrapped}`, { formula: `=${wrapped}` })
      continue
    }
    if (cell.value === null || cell.error || typeof cell.value === 'boolean') continue
    const value = cell.value
    if (typeof value === 'number') {
      const before = cellText(workbook, sheet, row, col)
      const isDate = workbook.dateStyles.has(cell.s)
      const next = change.kind === 'round' && !isDate ? roundTo(value, change.places) : change.kind === 'negate' && !isDate ? -value : change.kind === 'math' ? calculate(value, change.op, change.by) : null
      if (next !== null) { if (next !== value) add(row, col, before, String(next), { value: next }); continue }
      if (change.kind === 'to-date' && !isDate && Number.isInteger(value) && value >= 19000101 && value <= 99991231) { const read = readDate(String(value), change.order, workbook.date1904); if (read) add(row, col, before, `${read.numFmt} date`, { value: read.serial, format: { numFmt: read.numFmt } }); continue }
      const text = change.kind === 'to-text' ? before
        : change.kind === 'prefix' ? change.text + before : change.kind === 'suffix' ? before + change.text
          : change.kind === 'pad' && Number.isInteger(value) && value >= 0 ? String(value).padStart(change.length, '0')
            : change.kind === 'replace' ? before.replace(pattern!, change.with) : null
      if (text !== null && (text !== before || change.kind === 'to-text')) add(row, col, before, text, change.kind === 'to-text' || change.kind === 'pad' ? { value: text, format: { numFmt: '@' } } : { value: text })
      continue
    }
    if (change.kind === 'to-number') {
      const read = readNumber(value)
      if (!read) { if (value.trim()) plan.unread++; continue }
      const format = workbook.xfs[cell.s]?.numFmt ?? 'General'
      add(row, col, value, String(read.value), { value: read.value, ...(format === '@' || (read.numFmt && format === 'General') ? { format: { numFmt: read.numFmt ?? 'General' } } : {}) })
      continue
    }
    if (change.kind === 'to-date') {
      const read = readDate(value, change.order, workbook.date1904)
      if (!read) { if (value.trim()) plan.unread++; continue }
      add(row, col, value, new Date(Date.UTC(1899, 11, 30) + (read.serial + (workbook.date1904 ? 1462 : read.serial < 60 ? 1 : 0)) * 86_400_000).toLocaleDateString('en-US', { timeZone: 'UTC', dateStyle: 'medium' }), { value: read.serial, format: { numFmt: read.numFmt } })
      continue
    }
    const text = change.kind === 'trim' ? cleanText(value) : change.kind === 'upper' ? value.toUpperCase() : change.kind === 'lower' ? value.toLowerCase() : change.kind === 'proper' ? proper(value) : change.kind === 'sentence' ? sentence(value)
      : change.kind === 'prefix' ? change.text + value : change.kind === 'suffix' ? value + change.text : change.kind === 'replace' ? value.replace(pattern!, change.with)
        : change.kind === 'extract' ? [...value.matchAll(pattern!)].map(match => match[1] ?? match[0]).join(' ') : change.kind === 'digits' ? value.replace(/\D/g, '') : change.kind === 'letters' ? value.replace(/[^\p{L} ]/gu, '').replace(/ +/g, ' ').trim()
          : change.kind === 'pad' && /^\d+$/.test(value) ? value.padStart(change.length, '0') : value
    if (text !== value) add(row, col, value, text, { value: text })
  }
  return plan
}

function calculate(value: number, op: '+' | '-' | '*' | '/', by: number) {
  return Number((op === '+' ? value + by : op === '-' ? value - by : op === '*' ? value * by : value / by).toPrecision(15))
}

function iferrorValue(text: string) {
  return text !== '' && Number.isFinite(Number(text)) ? String(Number(text)) : `"${text.replace(/"/g, '""')}"`
}

export function applyTransform(workbook: Workbook, sheetName: string, area: Area, change: Transform): Parts {
  const { cells } = planTransform(workbook, sheetName, area, change)
  if (!cells.length) throw new Error('Nothing in the selection needs this change.')
  return writePlanned(workbook, sheetName, cells)
}
