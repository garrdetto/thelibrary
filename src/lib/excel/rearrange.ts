import { cellScalar, isBlank, writeCells, type CellPatch } from './cells'
import { areaDependents } from './analyze'
import { isError, type Scalar } from './calc'
import { conditionalLooks } from './cf-render'
import { readWorkbookFrom } from './edits'
import { isBrokenRef, isNameRef, joinTokens, refText, sheetPrefix, tokenize, type RefToken } from './formula'
import { checkSize } from './format'
import { styleAt } from './layout'
import { areaCells, areaName, contains, overlaps, parseArea, parseSqref, type Area } from './refs'
import { changeStructure } from './structure'
import { requireSheet } from './transform'
import { partText, readRels, type Parts, type Sheet, type Workbook } from './workbook'

/** Cells with a note or threaded comment; these can't follow their cell when rows are rearranged. */
export function notedCells(workbook: Workbook, sheet: Sheet) {
  const refs = readRels(workbook.parts, sheet.path).filter(rel => rel.type === 'comments' || rel.type === 'threadedComment').flatMap(rel => [...(partText(workbook.parts, rel.path) ?? '').matchAll(/<(?:\w+:)?(?:comment|threadedComment)\b[^>]*\bref="([A-Z]+\d+)"/g)].map(match => match[1]))
  return [...new Set(refs)].map(ref => parseArea(ref)).filter((area): area is Area => Boolean(area))
}

function checkMovable(workbook: Workbook, sheet: Sheet, area: Area, action: string) {
  if (area.r2 <= area.r1) throw new Error('Select two or more rows of data.')
  checkSize(area)
  if (sheet.merged.some(merge => overlaps(merge, area))) throw new Error(`Unmerge the merged cells in ${areaName(area)} first; Excel can’t ${action} them either. “Unmerge and fill” keeps their values.`)
  const array = sheet.formulaCells.find(cell => cell.arrayRef && parseSqref(cell.arrayRef).some(ref => overlaps(ref, area)))
  if (array) throw new Error(`The array formula at ${array.ref} can’t be moved. Turn it into values first.`)
  const note = notedCells(workbook, sheet).find(spot => overlaps(spot, area))
  if (note) throw new Error(`${areaName(note)} has a note or comment that wouldn’t move with its row. ${action === 'sort' ? 'Sort' : 'Do'} this range in Excel, or pick a range without notes.`)
  if (/<hyperlink\b/.test(partText(workbook.parts, sheet.path) ?? '')) {
    const link = [...(partText(workbook.parts, sheet.path) ?? '').matchAll(/<hyperlink\b[^>]*\bref="([^"]+)"/g)].map(match => parseArea(match[1])).find(spot => spot && overlaps(spot, area))
    if (link) throw new Error(`${areaName(link)} has a hyperlink that wouldn’t move with its row. Pick a range without links, or do this one in Excel.`)
  }
  for (let row = area.r1; row <= area.r2; row++) if (sheet.layout.hiddenRows.has(row)) throw new Error(`Row ${row} is hidden, so this would mix hidden and shown rows. Show all rows (or clear the filter) first.`)
}

export type SortKey = { col: number; by: 'value' | 'fill' | 'length'; descending: boolean; color?: string }

const rank = (value: Scalar) => typeof value === 'number' ? 0 : typeof value === 'string' ? 1 : typeof value === 'boolean' ? 2 : 3

/** Data rows of a range: without the header row and any table totals row. */
function bodyOf(sheet: Sheet, area: Area, header: boolean): Area {
  const table = sheet.tableInfo.find(item => overlaps(item.area, area))
  const body = { ...area, r1: area.r1 + (header ? 1 : 0) }
  if (!table) return body
  if (table.headerRows && body.r1 <= table.area.r1) body.r1 = table.area.r1 + 1
  if (table.totalsRows && body.r2 >= table.area.r2) body.r2 = table.area.r2 - 1
  return body
}

export function sortRange(workbook: Workbook, sheetName: string, area: Area, keys: SortKey[], header: boolean): Parts {
  const sheet = requireSheet(workbook, sheetName)
  if (!keys.length) throw new Error('Choose a column to sort by.')
  const body = bodyOf(sheet, area, header)
  checkMovable(workbook, sheet, body, 'sort')
  const looks = keys.some(key => key.by === 'fill') ? conditionalLooks(workbook, sheet, body) : null
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' })
  const rows = Array.from({ length: body.r2 - body.r1 + 1 }, (_, index) => body.r1 + index).map(row => ({
    row,
    keys: keys.map((key): Scalar => {
      if (key.by === 'fill') return looks?.get(`${row}:${key.col}`)?.fill ?? styleAt(workbook, sheet, row, key.col)?.fill ?? null
      const value = cellScalar(workbook, sheet, row, key.col)
      return key.by === 'length' && value !== null && !isError(value) ? String(value).length : value
    }),
  }))
  rows.sort((a, b) => {
    for (const [index, key] of keys.entries()) {
      const x = a.keys[index], y = b.keys[index]
      if (key.by === 'fill') {
        const wanted = key.color?.toUpperCase()
        const score = (value: Scalar) => wanted ? (String(value ?? '').toUpperCase() === wanted ? 0 : 1) : value === null ? 1 : 0
        const difference = score(x) - score(y) || (wanted ? 0 : String(x ?? '').localeCompare(String(y ?? '')))
        if (difference) return key.descending ? -difference : difference
        continue
      }
      const blankX = x === null || x === '', blankY = y === null || y === ''
      if (blankX || blankY) { if (blankX !== blankY) return blankX ? 1 : -1; continue }
      const difference = rank(x) - rank(y) || (typeof x === 'number' && typeof y === 'number' ? x - y : isError(x) || isError(y) ? 0 : collator.compare(String(x), String(y)))
      if (difference) return key.descending ? -difference : difference
    }
    return a.row - b.row
  })
  const patches: CellPatch[] = []
  rows.forEach((item, index) => {
    const row = body.r1 + index
    if (item.row !== row) for (let col = body.c1; col <= body.c2; col++) if (sheet.cells.has(`${row}:${col}`) || sheet.cells.has(`${item.row}:${col}`)) patches.push({ row, col, from: { row: item.row, col } })
  })
  if (!patches.length) return workbook.parts
  return writeCells(workbook, sheet.name, patches)
}

const comparable = (value: Scalar) => value === null || value === '' ? '' : isError(value) ? `e${value.error}` : typeof value === 'string' ? `s${value.trim().toLowerCase()}` : `${typeof value}${value}`

export type DuplicateReport = { remove: number[]; kept: number; groups: number }

export function findDuplicateRows(workbook: Workbook, sheetName: string, area: Area, columns: number[], header: boolean, keep: 'first' | 'last'): DuplicateReport {
  const sheet = requireSheet(workbook, sheetName)
  const body = bodyOf(sheet, area, header)
  const seen = new Map<string, number[]>()
  for (let row = body.r1; row <= body.r2; row++) {
    const parts = columns.map(col => comparable(cellScalar(workbook, sheet, row, col)))
    if (parts.every(part => !part)) continue
    const key = parts.join('\u0001')
    const rows = seen.get(key)
    if (rows) rows.push(row); else seen.set(key, [row])
  }
  const repeated = [...seen.values()].filter(rows => rows.length > 1)
  const remove = repeated.flatMap(rows => keep === 'first' ? rows.slice(1) : rows.slice(0, -1)).sort((a, b) => a - b)
  return { remove, kept: body.r2 - body.r1 + 1 - remove.length, groups: repeated.length }
}

function remap(formula: string, host: string, sheet: string, change: (token: RefToken) => RefToken | null | undefined) {
  const tokens = tokenize(formula)
  let changed = false
  for (const token of tokens) {
    if (token.type !== 'ref' || isNameRef(token) || isBrokenRef(token) || token.book || token.sheets.length > 1) continue
    if ((token.sheets[0] ?? host).toLowerCase() !== sheet.toLowerCase()) continue
    const next = change(token)
    if (next === undefined) continue
    if (next === null) token.text = `${sheetPrefix(token)}#REF!`
    else { token.a = next.a; token.b = next.b; token.sheets = next.sheets; token.quoted = next.quoted; token.text = refText(token) }
    changed = true
  }
  return changed ? joinTokens(tokens) : formula
}

/** Takes rows out of a range and moves the rest up, leaving cells beside the range alone. Formulas inside the range keep pointing at the same data. */
export function removeRowsInRange(workbook: Workbook, sheetName: string, area: Area, rows: number[]): Parts {
  const sheet = requireSheet(workbook, sheetName)
  if (!rows.length) throw new Error('There are no rows to remove.')
  if (sheet.tableInfo.some(table => overlaps(table.area, area))) throw new Error('This range is an Excel table. Delete the whole rows instead, so the table shrinks with them.')
  checkMovable(workbook, sheet, area, 'move')
  const gone = new Set(rows)
  const kept: number[] = []
  for (let row = area.r1; row <= area.r2; row++) if (!gone.has(row)) kept.push(row)
  const target = new Map(kept.map((row, index) => [row, area.r1 + index]))
  const nextKept = (row: number, step: number) => { for (let at = row; at >= area.r1 && at <= area.r2; at += step) if (target.has(at)) return target.get(at)!; return null }
  const follow = (token: RefToken) => {
    if (token.kind === 'cols' || token.a.col < area.c1 || token.b.col > area.c2) return undefined
    const [low, high] = token.a.row <= token.b.row ? [token.a, token.b] : [token.b, token.a]
    if (token.kind === 'cell') { if (!contains(area, token.a.row, token.a.col)) return undefined; const row = target.get(token.a.row); return row === undefined ? null : { ...token, a: { ...token.a, row }, b: { ...token.b, row } } }
    if (low.row < area.r1 && high.row > area.r2) return undefined
    const top = low.row >= area.r1 && low.row <= area.r2 ? nextKept(low.row, 1) : low.row, bottom = high.row <= area.r2 && high.row >= area.r1 ? nextKept(high.row, -1) : high.row
    if (top === null || bottom === null || top > bottom) return high.row < area.r1 || low.row > area.r2 ? undefined : null
    return { ...token, a: { ...low, row: top }, b: { ...high, row: bottom } }
  }
  const patches: CellPatch[] = []
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const from = kept[row - area.r1]
    if (from === undefined) { if (sheet.cells.has(`${row}:${col}`)) patches.push({ row, col, value: null, style: 0 }); continue }
    const source = sheet.cells.get(`${from}:${col}`)
    if (source?.formula) {
      const formula = remap(source.formula, sheet.name, sheet.name, follow)
      if (from !== row || formula !== source.formula) patches.push({ row, col, formula: `=${formula}`, style: source.s })
    } else if (from !== row && (source || sheet.cells.has(`${row}:${col}`))) patches.push({ row, col, from: { row: from, col } })
  }
  return writeCells(workbook, sheet.name, patches)
}

export function blankRows(sheet: Sheet, area: Area) {
  const filled = new Set<number>()
  for (const cell of sheet.cells.values()) if (cell.formula !== null || (cell.value !== null && cell.value !== '') || cell.error) filled.add(cell.row)
  const rows: number[] = []
  for (let row = area.r1; row <= Math.min(area.r2, sheet.maxRow); row++) if (!filled.has(row)) rows.push(row)
  return rows
}

/** Deletes whole sheet rows, bottom up in runs, so every formula, rule and name in the workbook follows. */
export function deleteSheetRows(workbook: Workbook, sheetName: string, rows: number[]): Parts {
  if (!rows.length) throw new Error('There are no rows to delete.')
  const runs: { at: number; count: number }[] = []
  for (const row of [...new Set(rows)].sort((a, b) => a - b)) { const last = runs[runs.length - 1]; if (last && last.at + last.count === row) last.count++; else runs.push({ at: row, count: 1 }) }
  if (runs.length > 300 || runs.length * workbook.sheets.reduce((sum, sheet) => sum + sheet.cells.size, 0) > 20_000_000) throw new Error(`Those rows are in ${runs.length} separate places, too many to delete one by one in a workbook this size. Sort the data first so they sit together, or delete a part at a time.`)
  let current = workbook
  let parts = workbook.parts
  for (const run of runs.reverse()) {
    parts = changeStructure(current, { sheet: sheetName, axis: 'rows', kind: 'delete', at: run.at, count: run.count })
    current = readWorkbookFrom(parts, current)
  }
  return parts
}

/** Moves cells to another place (cut and paste): formulas everywhere that read them follow, as in Excel. */
export function moveCells(workbook: Workbook, sheetName: string, area: Area, targetSheet: string, at: { row: number; col: number }): Parts {
  const sheet = requireSheet(workbook, sheetName), destination = requireSheet(workbook, targetSheet)
  checkSize(area)
  const dRow = at.row - area.r1, dCol = at.col - area.c1
  const target = { r1: at.row, c1: at.col, r2: area.r2 + dRow, c2: area.c2 + dCol }
  const same = sheet === destination
  if (same && !dRow && !dCol) return workbook.parts
  if (sheet.tableInfo.some(table => overlaps(table.area, area) && !(contains(table.area, area.r1, area.c1) && contains(table.area, area.r2, area.c2) && area.r1 > table.area.r1))) throw new Error('Move a whole table in Excel; here only cells inside it can be moved.')
  if (sheet.merged.some(merge => overlaps(merge, area)) || destination.merged.some(merge => overlaps(merge, target))) throw new Error('Unmerge the merged cells first, then move them.')
  const follow = (token: RefToken) => {
    if (token.kind === 'cols' || token.kind === 'rows' || !contains(area, token.a.row, token.a.col) || !contains(area, token.b.row, token.b.col)) return undefined
    const shift = (part: RefToken['a']) => ({ ...part, row: part.row + dRow, col: part.col + dCol })
    return { ...token, sheets: same ? token.sheets : [destination.name], a: shift(token.a), b: shift(token.b) }
  }
  const pin = (formula: string) => same ? formula : joinTokens(tokenize(formula).map(token => token.type === 'ref' && !isNameRef(token) && !isBrokenRef(token) && !token.sheets.length && !token.book ? { ...token, text: refText({ ...token, sheets: [sheet.name] }) } : token))
  const changes = new Map<string, Map<string, CellPatch>>()
  const put = (name: string, patch: CellPatch) => { const set = changes.get(name) ?? new Map<string, CellPatch>(); set.set(`${patch.row}:${patch.col}`, patch); changes.set(name, set) }
  for (const item of areaDependents(workbook, sheet, [area])) {
    const next = remap(item.cell.formula ?? '', item.sheet, sheet.name, follow)
    if (next !== item.cell.formula && !item.cell.arrayRef) put(item.sheet, { row: item.cell.row, col: item.cell.col, formula: `=${next}` })
  }
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) if (sheet.cells.has(`${row}:${col}`)) put(sheet.name, { row, col, value: null, style: 0 })
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) {
    const cell = sheet.cells.get(`${row}:${col}`)
    if (cell?.arrayRef) throw new Error(`The array formula at ${cell.ref} can’t be moved here.`)
    const spot = { row: row + dRow, col: col + dCol }
    if (!cell) { if (destination.cells.has(`${spot.row}:${spot.col}`)) put(destination.name, { ...spot, value: null, style: 0 }) }
    else if (cell.formula !== null) put(destination.name, { ...spot, formula: `=${pin(remap(cell.formula, sheet.name, sheet.name, follow))}`, style: cell.s })
    else put(destination.name, { ...spot, ...(cell.error ? { error: cell.error } : { value: cell.value }), style: cell.s })
  }
  let parts = workbook.parts
  for (const [name, patches] of changes) parts = writeCells(workbook, name, [...patches.values()], parts)
  return parts
}

/** Names and rules that keep pointing at the old place after a move, for telling the person. */
export function leftBehind(workbook: Workbook, sheetName: string, area: Area) {
  const sheet = requireSheet(workbook, sheetName)
  const names = workbook.names.filter(name => !name.hidden && tokenize(name.refersTo).some(token => token.type === 'ref' && token.sheets[0]?.toLowerCase() === sheet.name.toLowerCase() && !isNameRef(token) && overlaps({ r1: token.a.row, c1: token.a.col, r2: token.b.row, c2: token.b.col }, area))).map(name => name.name)
  const rules = sheet.cf.filter(rule => rule.areas.some(item => overlaps(item, area))).length + sheet.validations.filter(rule => rule.areas.some(item => overlaps(item, area))).length
  return { names, rules }
}

export type PickKind = 'blanks' | 'constants' | 'formulas' | 'errors' | 'text-numbers' | 'duplicates' | 'spaces' | 'visible'

/** Cells of a kind inside an area, for Go To Special. */
export function cellsOfKind(workbook: Workbook, sheet: Sheet, area: Area, kind: PickKind, limit = 5_000) {
  const found: { row: number; col: number }[] = []
  const counts = new Map<string, number>()
  if (areaCells(area) > 2_000_000) throw new Error('Select a smaller range.')
  if (kind === 'duplicates') for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) { const key = comparable(cellScalar(workbook, sheet, row, col)); if (key) counts.set(key, (counts.get(key) ?? 0) + 1) }
  for (let row = area.r1; row <= area.r2 && found.length < limit; row++) for (let col = area.c1; col <= area.c2; col++) {
    const cell = sheet.cells.get(`${row}:${col}`)
    const blank = isBlank(sheet, row, col)
    const value = blank ? null : cellScalar(workbook, sheet, row, col)
    const hit = kind === 'blanks' ? blank : kind === 'visible' ? !sheet.layout.hiddenRows.has(row) : blank ? false
      : kind === 'constants' ? cell?.formula === null : kind === 'formulas' ? cell?.formula !== null : kind === 'errors' ? isError(value)
        : kind === 'text-numbers' ? cell?.formula === null && typeof value === 'string' && /^\s*[-+]?[\d,]*\.?\d+\s*$/.test(value) && /\d/.test(value)
          : kind === 'spaces' ? typeof value === 'string' && (value !== value.trim() || /[\u00A0\u200B]| {2}/.test(value)) : (counts.get(comparable(value)) ?? 0) > 1
    if (hit) found.push({ row, col })
  }
  return found
}
