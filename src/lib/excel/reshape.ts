import { cellScalar, cellText, isBlank, usedArea, writeCells } from './cells'
import { isError, type Scalar } from './calc'
import { conditionalLooks } from './cf-render'
import { readWorkbookFrom } from './edits'
import { needsQuotes } from './formula'
import { StyleWriter, checkSize } from './format'
import { styleAt, styleIndexAt } from './layout'
import { areaCells, areaName, indexToCol, type Area } from './refs'
import { addSheets, freeSheetName, gridXml, type GridCell } from './sheets'
import { changeStructure } from './structure'
import { buildPattern, entryPatch, requireSheet, writePlanned, type PlannedCell } from './transform'
import { type Parts, type Sheet, type Workbook } from './workbook'

const scalarCell = (value: Scalar, style = 0): GridCell | null => value === null && !style ? null : isError(value) ? { e: value.error, v: null, s: style } : { v: value, s: style }

function columnsAreFree(sheet: Sheet, area: Area) {
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) if (!isBlank(sheet, row, col)) return false
  return true
}

/** Makes room for new columns at `col`: uses the empty cells there, or inserts whole columns so nothing is overwritten. */
function makeRoom(workbook: Workbook, sheet: Sheet, rows: { r1: number; r2: number }, col: number, count: number): Workbook {
  if (count < 1 || columnsAreFree(sheet, { r1: rows.r1, r2: rows.r2, c1: col, c2: col + count - 1 })) return workbook
  return readWorkbookFrom(changeStructure(workbook, { sheet: sheet.name, axis: 'cols', kind: 'insert', at: col, count }), workbook)
}

export type SplitRule = { by: 'text'; separator: string; limit?: number } | { by: 'pattern'; pattern: string } | { by: 'width'; width: number }

export function splitText(text: string, rule: SplitRule): string[] {
  if (rule.by === 'width') { const size = Math.max(1, Math.floor(rule.width)); return text.match(new RegExp(`[\\s\\S]{1,${size}}`, 'g')) ?? [''] }
  if (rule.by === 'pattern') return text.split(new RegExp(buildPattern(rule.pattern, true, false).source, 'iu')).filter(piece => piece !== undefined).map(piece => piece.trim())
  if (!rule.separator) return [text]
  const pieces = text.split(rule.separator)
  return (rule.limit && pieces.length > rule.limit ? [...pieces.slice(0, rule.limit - 1), pieces.slice(rule.limit - 1).join(rule.separator)] : pieces).map(piece => piece.trim())
}

/** Splits one column into several beside it. Pieces follow the careful typing rules, so codes keep their zeros. */
export function splitColumn(workbook: Workbook, sheetName: string, selection: Area, rule: SplitRule, keepOriginal: boolean): Parts {
  const sheet = requireSheet(workbook, sheetName)
  const area = usedArea(sheet, { ...selection, c2: selection.c1 })
  checkSize(area)
  const rows: string[][] = []
  for (let row = area.r1; row <= area.r2; row++) rows.push(isBlank(sheet, row, area.c1) ? [] : splitText(cellText(workbook, sheet, row, area.c1), rule))
  const most = rows.reduce((max, pieces) => Math.max(max, pieces.length), 0)
  if (most < 2) throw new Error('Nothing in this column can be split that way.')
  if (most > 100) throw new Error('That would make more than 100 columns. Limit the number of pieces.')
  const start = keepOriginal ? area.c1 + 1 : area.c1
  const roomy = makeRoom(workbook, sheet, area, area.c1 + 1, keepOriginal ? most : most - 1)
  const target = requireSheet(roomy, sheet.name)
  const cells: PlannedCell[] = []
  rows.forEach((pieces, index) => {
    const row = area.r1 + index
    if (pieces.length) for (let at = 0; at < (keepOriginal ? pieces.length : most); at++) cells.push(entryPatch(roomy, target, row, start + at, (pieces[at] ?? '').replace(/^=/, "'=")))
  })
  return writePlanned(roomy, sheet.name, cells)
}

/** Joins the columns of an area into one new column to its right, as text or as a formula that stays up to date. */
export function combineColumns(workbook: Workbook, sheetName: string, selection: Area, separator: string, live: boolean): Parts {
  const sheet = requireSheet(workbook, sheetName)
  const area = usedArea(sheet, selection)
  checkSize(area)
  if (area.c1 === area.c2) throw new Error('Select two or more columns to combine.')
  const col = area.c2 + 1
  const roomy = makeRoom(workbook, sheet, area, col, 1)
  const cells: PlannedCell[] = []
  for (let row = area.r1; row <= area.r2; row++) {
    const pieces: string[] = []
    for (let at = area.c1; at <= area.c2; at++) if (!isBlank(sheet, row, at)) pieces.push(cellText(workbook, sheet, row, at))
    if (!pieces.length) continue
    cells.push(live ? { row, col, formula: `=TEXTJOIN("${separator.replace(/"/g, '""')}",TRUE,${areaName({ r1: row, r2: row, c1: area.c1, c2: area.c2 })})` } : { row, col, value: pieces.join(separator) })
  }
  if (!cells.length) throw new Error('The selection is empty.')
  return writeCells(roomy, sheet.name, cells)
}

function headers(workbook: Workbook, sheet: Sheet, area: Area) {
  return Array.from({ length: area.c2 - area.c1 + 1 }, (_, index) => cellText(workbook, sheet, area.r1, area.c1 + index).trim() || `Column ${indexToCol(area.c1 + index)}`)
}

/** The number of characters a column needs, for a readable first width. */
function widthsFor(rows: (GridCell | null)[][]) {
  const widths: number[] = []
  for (const row of rows.slice(0, 400)) row.forEach((cell, col) => { widths[col] = Math.max(widths[col] ?? 9, Math.min(48, String(cell?.v ?? '').length + 3)) })
  return widths
}

export type NewSheetResult = { parts: Parts; name: string; rows: number }

function resultSheet(workbook: Workbook, wanted: string, rows: (GridCell | null)[][], after: string, base?: Parts): NewSheetResult {
  if (rows.length > 1_048_576) throw new Error('The result has more rows than a sheet can hold.')
  const name = freeSheetName(workbook, wanted)
  return { parts: addSheets(workbook, [{ name, xml: gridXml(rows, { widths: widthsFor(rows), freezeHeader: true }) }], after, base), name, rows: rows.length - 1 }
}

function headerStyle(workbook: Workbook) {
  const parts = new Map(workbook.parts)
  const writer = new StyleWriter(parts, workbook)
  const style = writer.style(0, { bold: true, border: { bottom: { style: 'thin', color: '#808080' } } })
  return { parts, writer, style }
}

/** Turns a wide table (months across the top) into a long one: the first `keep` columns repeat, and every other column becomes a row. */
export function unpivot(workbook: Workbook, sheetName: string, selection: Area, keep: number, nameHeader = 'Attribute', valueHeader = 'Value'): NewSheetResult {
  const sheet = requireSheet(workbook, sheetName)
  const area = usedArea(sheet, selection)
  const width = area.c2 - area.c1 + 1
  if (area.r2 <= area.r1 || keep < 0 || keep >= width) throw new Error('Select the table with its header row, and keep fewer columns than it has.')
  if ((area.r2 - area.r1) * (width - keep) > 400_000) throw new Error('That would make more than 400,000 rows.')
  const titles = headers(workbook, sheet, area)
  const { parts, writer, style } = headerStyle(workbook)
  const rows: (GridCell | null)[][] = [[...titles.slice(0, keep), nameHeader || 'Attribute', valueHeader || 'Value'].map(v => ({ v, s: style }))]
  for (let row = area.r1 + 1; row <= area.r2; row++) for (let at = keep; at < width; at++) {
    const col = area.c1 + at
    if (isBlank(sheet, row, col)) continue
    const line: (GridCell | null)[] = []
    for (let id = 0; id < keep; id++) line.push(scalarCell(cellScalar(workbook, sheet, row, area.c1 + id), styleIndexAt(sheet, row, area.c1 + id)))
    line.push(scalarCell(cellScalar(workbook, sheet, area.r1, col), styleIndexAt(sheet, area.r1, col) && workbook.dateStyles.has(styleIndexAt(sheet, area.r1, col)) ? styleIndexAt(sheet, area.r1, col) : 0), scalarCell(cellScalar(workbook, sheet, row, col), styleIndexAt(sheet, row, col)))
    rows.push(line)
  }
  writer.commit()
  return resultSheet(workbook, `${sheet.name} list`, rows, sheet.name, parts)
}

/** One new sheet per distinct value of a column, each with the header row. Formulas are written as their values. */
export function splitIntoSheets(workbook: Workbook, sheetName: string, selection: Area, col: number): { parts: Parts; names: string[] } {
  const sheet = requireSheet(workbook, sheetName)
  const area = usedArea(sheet, selection)
  if (area.r2 <= area.r1) throw new Error('Select the table with its header row.')
  const groups = new Map<string, { label: string; rows: number[] }>()
  for (let row = area.r1 + 1; row <= area.r2; row++) {
    const label = cellText(workbook, sheet, row, col).trim() || 'Blank'
    const group = groups.get(label.toLowerCase())
    if (group) group.rows.push(row); else groups.set(label.toLowerCase(), { label, rows: [row] })
  }
  if (groups.size > 100) throw new Error(`Column ${indexToCol(col)} has ${groups.size} different values. Splitting makes at most 100 sheets.`)
  const line = (row: number) => Array.from({ length: area.c2 - area.c1 + 1 }, (_, at) => scalarCell(cellScalar(workbook, sheet, row, area.c1 + at), styleIndexAt(sheet, row, area.c1 + at)))
  const taken = new Set<string>()
  const widths = Array.from({ length: area.c2 - area.c1 + 1 }, (_, at) => sheet.layout.columns.find(info => area.c1 + at >= info.min && area.c1 + at <= info.max)?.width ?? null)
  const sheets = [...groups.values()].map(group => {
    const name = freeSheetName(workbook, group.label, taken)
    taken.add(name.toLowerCase())
    const rows = [line(area.r1), ...group.rows.map(line)]
    return { name, xml: gridXml(rows, { widths, freezeHeader: true }) }
  })
  return { parts: addSheets(workbook, sheets), names: sheets.map(item => item.name) }
}

/** Stacks sheets under one header, matching columns by name, with a first column saying where each row came from. */
export function combineSheets(workbook: Workbook, names: string[], headerRow = 1): NewSheetResult {
  if (names.length < 2) throw new Error('Pick two or more sheets to combine.')
  const titles: string[] = []
  const place = new Map<string, number>()
  const body: (GridCell | null)[][] = []
  for (const name of names) {
    const sheet = requireSheet(workbook, name)
    const area = { r1: headerRow, r2: sheet.maxRow, c1: 1, c2: Math.max(1, sheet.maxCol) }
    const used = new Map<string, number>()
    const columns: { col: number; at: number }[] = []
    for (let col = area.c1; col <= area.c2; col++) {
      const title = cellText(workbook, sheet, headerRow, col).trim()
      if (!title && columnsAreFree(sheet, { r1: headerRow, r2: area.r2, c1: col, c2: col })) continue
      const base = title || `Column ${indexToCol(col)}`
      const count = (used.get(base.toLowerCase()) ?? 0) + 1
      used.set(base.toLowerCase(), count)
      const key = count > 1 ? `${base} (${count})` : base
      if (!place.has(key.toLowerCase())) { place.set(key.toLowerCase(), titles.length); titles.push(key) }
      columns.push({ col, at: place.get(key.toLowerCase())! })
    }
    for (let row = headerRow + 1; row <= area.r2; row++) {
      if (!columns.some(item => !isBlank(sheet, row, item.col))) continue
      const line: (GridCell | null)[] = [{ v: sheet.name }]
      for (const item of columns) line[item.at + 1] = scalarCell(cellScalar(workbook, sheet, row, item.col), styleIndexAt(sheet, row, item.col))
      body.push(Array.from(line, cell => cell ?? null))
    }
  }
  if (!body.length) throw new Error('Those sheets have no rows under their headers.')
  const { parts, writer, style } = headerStyle(workbook)
  writer.commit()
  return resultSheet(workbook, 'Combined', [['Source', ...titles].map(v => ({ v, s: style })), ...body], names[names.length - 1], parts)
}

export type Measure = 'sum' | 'count' | 'average' | 'min' | 'max'
const measureNames: Record<Measure, string> = { sum: 'Sum', count: 'Count', average: 'Average', min: 'Min', max: 'Max' }
const measureFunctions: Record<Measure, string> = { sum: 'SUMIFS', count: 'COUNTIFS', average: 'AVERAGEIFS', min: 'MINIFS', max: 'MAXIFS' }

function reduce(values: Scalar[], measure: Measure): number | null | undefined {
  if (measure === 'count') return values.length
  if (values.some(isError)) return undefined
  const numbers = values.filter((value): value is number => typeof value === 'number')
  if (measure === 'sum') return numbers.reduce((sum, value) => sum + value, 0)
  if (!numbers.length) return measure === 'average' ? null : 0
  return measure === 'average' ? numbers.reduce((sum, value) => sum + value, 0) / numbers.length : numbers.reduce((best, value) => measure === 'min' ? Math.min(best, value) : Math.max(best, value))
}

/** A plain-table summary on a new sheet. The numbers are SUMIFS-style formulas over the source, so they stay up to date without refreshing. */
export function summarize(workbook: Workbook, sheetName: string, selection: Area, options: { rows: number[]; across: number | null; value: number; measure: Measure }): NewSheetResult {
  const sheet = requireSheet(workbook, sheetName)
  const area = usedArea(sheet, selection)
  if (area.r2 <= area.r1 || !options.rows.length) throw new Error('Select the data with its header row, and choose a column to group by.')
  const title = (col: number) => headers(workbook, sheet, area)[col - area.c1]
  const keyOf = (value: Scalar) => value === null || value === '' ? '' : isError(value) ? `e${value.error}` : typeof value === 'string' ? `s${value.toLowerCase()}` : `${typeof value}${value}`
  type Group = { labels: Scalar[]; styles: number[]; rows: number[] }
  const groups = new Map<string, Group>()
  const across = new Map<string, { label: Scalar; style: number }>()
  for (let row = area.r1 + 1; row <= area.r2; row++) {
    const labels = options.rows.map(col => cellScalar(workbook, sheet, row, col))
    if (labels.every(value => value === null || value === '') && isBlank(sheet, row, options.value)) continue
    const key = labels.map(keyOf).join('\u0001')
    const group = groups.get(key)
    if (group) group.rows.push(row); else groups.set(key, { labels, styles: options.rows.map(col => styleIndexAt(sheet, row, col)), rows: [row] })
    if (options.across !== null) { const label = cellScalar(workbook, sheet, row, options.across); if (!across.has(keyOf(label))) across.set(keyOf(label), { label, style: styleIndexAt(sheet, row, options.across) }) }
  }
  if (groups.size > 20_000 || across.size > 200) throw new Error(`That makes ${groups.size.toLocaleString('en-US')} rows by ${across.size} columns, too many for a summary. Group by a column with fewer different values.`)
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const compare = (x: Scalar, y: Scalar) => (x === null || x === '' ? 1 : 0) - (y === null || y === '' ? 1 : 0) || (typeof x === 'number' && typeof y === 'number' ? x - y : collator.compare(String(isError(x) ? x.error : x ?? ''), String(isError(y) ? y.error : y ?? '')))
  const ordered = [...groups.values()].sort((a, b) => { for (let at = 0; at < a.labels.length; at++) { const difference = compare(a.labels[at], b.labels[at]); if (difference) return difference } return 0 })
  const columns = [...across].sort((a, b) => compare(a[1].label, b[1].label))
  const prefix = needsQuotes(sheet.name) ? `'${sheet.name.replace(/'/g, "''")}'!` : `${sheet.name}!`
  const range = (col: number) => `${prefix}$${indexToCol(col)}$${area.r1 + 1}:$${indexToCol(col)}$${area.r2}`
  const { parts, writer, style } = headerStyle(workbook)
  const valueStyle = options.measure === 'count' ? writer.style(0, { numFmt: '#,##0' }) : styleIndexAt(sheet, area.r1 + 1, options.value)
  const numberStyle = options.measure === 'count' ? valueStyle : writer.style(0, { numFmt: workbook.xfs[valueStyle]?.numFmt === 'General' || !workbook.xfs[valueStyle] ? '#,##0.##' : workbook.xfs[valueStyle].numFmt })
  const boldNumber = writer.style(numberStyle, { bold: true, border: { top: { style: 'thin', color: '#808080' } } })
  const total = writer.style(0, { bold: true, border: { top: { style: 'thin', color: '#808080' } } })
  const labelStyle = (index: number) => { const xf = workbook.xfs[index]; return xf && xf.numFmt !== 'General' ? writer.style(0, { numFmt: xf.numFmt }) : 0 }
  const tricky = (value: Scalar) => typeof value === 'string' && (/[*?~]|^[<>=]/.test(value) || (value.trim() !== '' && Number.isFinite(Number(value))))
  const criterion = (value: Scalar, ref: string): string | null => value === null || value === '' ? '""' : isError(value) || (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) ? null : tricky(value) ? `"=${String(value).replace(/[*?~]/g, '~$&').replace(/"/g, '""')}"` : ref
  const measured = (rows: number[]) => reduce(rows.map(row => cellScalar(workbook, sheet, row, options.value)).filter(value => value !== null && value !== ''), options.measure)
  const wide = options.rows.length
  const formula = (criteria: (string | null)[]) => {
    if (criteria.includes(null)) return undefined
    const fn = measureFunctions[options.measure]
    const tests = criteria.join(',')
    const core = options.measure === 'count' ? `COUNTIFS(${tests},${range(options.value)},"<>")` : `${fn}(${range(options.value)},${tests})`
    return options.measure === 'average' ? `IFERROR(${core},"")` : core
  }
  const cell = (rows: number[], criteria: (string | null)[], s: number): GridCell => {
    const value = measured(rows)
    const f = formula(criteria)
    return f ? { f, ...(value === undefined ? {} : { v: value === null ? '' : value }), s } : value === undefined ? { e: '#VALUE!', v: null, s } : { v: value, s }
  }
  const heading = `${measureNames[options.measure]} of ${title(options.value)}`
  const rows: (GridCell | null)[][] = [[...options.rows.map(col => ({ v: title(col), s: style })), ...(options.across === null ? [{ v: heading, s: style }] : [...columns.map(([, item]) => ({ v: item.label === null || item.label === '' ? '(blank)' : isError(item.label) ? item.label.error : item.label, s: labelStyle(item.style) ? writer.style(labelStyle(item.style), { bold: true, border: { bottom: { style: 'thin', color: '#808080' } } }) : style })), { v: `${measureNames[options.measure]} overall`, s: style }])]]
  for (const group of ordered) {
    const row = rows.length + 1
    const tests = options.rows.flatMap((col, at) => { const test = criterion(group.labels[at], `$${indexToCol(at + 1)}${row}`); return test === null ? [null] : [`${range(col)},${test}`] })
    const line: (GridCell | null)[] = group.labels.map((label, at) => label === null || label === '' ? { v: '(blank)' } : scalarCell(label, labelStyle(group.styles[at])))
    if (options.across !== null) columns.forEach(([key, item], at) => {
      const inside = group.rows.filter(source => keyOf(cellScalar(workbook, sheet, source, options.across!)) === key)
      const test = criterion(item.label, `${indexToCol(wide + at + 1)}$1`)
      line.push(inside.length || options.measure === 'sum' || options.measure === 'count' ? cell(inside, [...tests, test === null ? null : `${range(options.across!)},${test}`], numberStyle) : null)
    })
    line.push(cell(group.rows, tests, numberStyle))
    rows.push(line)
  }
  if (options.measure === 'sum' || options.measure === 'count') {
    const last = rows.length
    const line: (GridCell | null)[] = [{ v: 'Total', s: total }, ...options.rows.slice(1).map(() => ({ s: total, v: null }))]
    for (let at = wide; at < rows[0].length; at++) {
      const known = rows.slice(1).map(item => item[at]?.v ?? null)
      line.push({ f: `SUM(${indexToCol(at + 1)}2:${indexToCol(at + 1)}${last})`, ...(known.every(value => typeof value === 'number' || value === null) ? { v: known.reduce<number>((sum, value) => sum + (typeof value === 'number' ? value : 0), 0) } : {}), s: boldNumber })
    }
    rows.push(line)
  }
  writer.commit()
  const result = resultSheet(workbook, `${title(options.rows[0])} summary`, rows, sheet.name, parts)
  return { ...result, rows: ordered.length }
}

export type ColorGroup = { color: string | null; count: number; numbers: number; sum: number; first: { row: number; col: number }; conditional: boolean }

/** Counts and totals cells by the colour they show, including colours from conditional formats. */
export function totalsByColor(workbook: Workbook, sheet: Sheet, selection: Area, of: 'fill' | 'font'): ColorGroup[] {
  const area = usedArea(sheet, selection)
  if (areaCells(area) > 500_000) throw new Error('Select a smaller range to total by colour.')
  const looks = conditionalLooks(workbook, sheet, area)
  const groups = new Map<string, ColorGroup>()
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const look = looks.get(`${row}:${col}`), own = styleAt(workbook, sheet, row, col)
    const rule = of === 'fill' ? look?.fill : look?.font
    const color = rule ?? (of === 'fill' ? own?.fill : own?.font) ?? null
    const blank = isBlank(sheet, row, col)
    if (blank && !color) continue
    const key = color?.toUpperCase() ?? ''
    const group = groups.get(key) ?? { color, count: 0, numbers: 0, sum: 0, first: { row, col }, conditional: false }
    group.count++
    if (rule) group.conditional = true
    const value = blank ? null : cellScalar(workbook, sheet, row, col)
    if (typeof value === 'number') { group.numbers++; group.sum += value }
    groups.set(key, group)
  }
  return [...groups.values()].sort((a, b) => b.count - a.count)
}

function distance(a: string, b: string, limit: number) {
  if (Math.abs(a.length - b.length) > limit) return limit + 1
  let previous = Array.from({ length: b.length + 1 }, (_, index) => index)
  for (let i = 1; i <= a.length; i++) {
    const current = [i]
    let best = i
    for (let j = 1; j <= b.length; j++) { current[j] = Math.min(previous[j] + 1, current[j - 1] + 1, previous[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); best = Math.min(best, current[j]) }
    if (best > limit) return limit + 1
    previous = current
  }
  return previous[b.length]
}

export type SimilarGroup = { keep: string; count: number; others: { text: string; count: number }[] }

/** Groups of entries that look like spellings of one another, most common spelling first. Entries that differ in their digits are never grouped. */
export function similarEntries(sheet: Sheet, selection: Area): SimilarGroup[] {
  const area = usedArea(sheet, selection)
  checkSize(area)
  const counts = new Map<string, number>()
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const cell = sheet.cells.get(`${row}:${col}`)
    if (cell && cell.formula === null && typeof cell.value === 'string' && cell.value.trim()) counts.set(cell.value, (counts.get(cell.value) ?? 0) + 1)
  }
  if (counts.size > 3_000) throw new Error(`The selection has ${counts.size.toLocaleString('en-US')} different entries. Select one column with up to 3,000 to compare spellings.`)
  const plain = (text: string) => text.normalize('NFKD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()
  const items = [...counts].map(([text, count]) => ({ text, count, key: plain(text), digits: text.replace(/\D/g, '') })).sort((a, b) => b.count - a.count || a.text.localeCompare(b.text))
  const used = new Set<string>()
  const groups: SimilarGroup[] = []
  for (const item of items) {
    if (used.has(item.text) || !item.key) continue
    used.add(item.text)
    const others = items.filter(other => {
      if (used.has(other.text) || !other.key || other.digits !== item.digits) return false
      if (other.key === item.key) return true
      const longest = Math.max(item.key.length, other.key.length)
      const limit = longest < 5 ? 0 : longest < 9 ? 1 : 2
      return limit > 0 && distance(item.key, other.key, limit) <= limit
    })
    for (const other of others) used.add(other.text)
    if (others.length) groups.push({ keep: item.text, count: item.count, others: others.map(({ text, count }) => ({ text, count })) })
  }
  return groups
}

export function unifyEntries(workbook: Workbook, sheetName: string, selection: Area, replacements: Map<string, string>): Parts {
  const sheet = requireSheet(workbook, sheetName)
  const area = usedArea(sheet, selection)
  const cells: PlannedCell[] = []
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const cell = sheet.cells.get(`${row}:${col}`)
    const next = cell && cell.formula === null && typeof cell.value === 'string' ? replacements.get(cell.value) : undefined
    if (next !== undefined && next !== cell!.value) cells.push({ row, col, value: next })
  }
  if (!cells.length) throw new Error('There is nothing to change.')
  return writeCells(workbook, sheet.name, cells)
}

/** Rows as JSON objects keyed by the header row, for exporting. */
export function areaJson(workbook: Workbook, sheet: Sheet, selection: Area) {
  const area = usedArea(sheet, selection)
  const titles = headers(workbook, sheet, area)
  const rows: Record<string, unknown>[] = []
  for (let row = area.r1 + 1; row <= area.r2; row++) rows.push(Object.fromEntries(titles.map((title, at) => {
    const value = cellScalar(workbook, sheet, row, area.c1 + at)
    return [title, isError(value) ? null : typeof value === 'number' && workbook.dateStyles.has(styleIndexAt(sheet, row, area.c1 + at)) ? cellText(workbook, sheet, row, area.c1 + at) : value]
  })))
  return JSON.stringify(rows, null, 2)
}
