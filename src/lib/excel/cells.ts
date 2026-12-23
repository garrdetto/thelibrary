import { areaDependents } from './analyze'
import { engineFor, isError, type Scalar } from './calc'
import { cellXml, ensureDynamicMetadata, markRecalc, stripFormulaPrefix } from './edits'
import { refsOf, shiftFormula } from './formula'
import { spills, toStored } from './functions'
import { styleIndexAt } from './layout'
import { areaCells, cellName, compressAreas, contains, parseCell, parseSqref, sqrefText, type Area } from './refs'
import { applySplices, child, childrenOf, documentElement, escapeText, localName, openTag, setAttr, type Splice, type XmlNode } from './xml'
import { displayValue, findSheet, formatValue, getCell, partText, type Cell, type CellValue, type Parts, type Sheet, type Workbook } from './workbook'

export const MAX_EDIT_CELLS = 500_000

/** One cell to write. `value`, `formula` and `from` (another cell of the same sheet, moved with its formula adjusted) set the content; `style` alone changes only the format; `remove` drops the cell. */
export type CellPatch = { row: number; col: number; value?: CellValue; error?: string; formula?: string; from?: { row: number; col: number }; style?: number; remove?: boolean }

const changesContent = (patch: CellPatch) => patch.value !== undefined || patch.error !== undefined || patch.formula !== undefined || patch.from !== undefined || Boolean(patch.remove)

export function cellScalar(workbook: Workbook, sheet: Sheet, row: number, col: number): Scalar {
  const engine = engineFor(workbook)
  if (engine.recalculated(sheet.name, row, col)) return engine.cell(sheet.name, row, col)
  const cell = getCell(sheet, row, col)
  if (!cell) return null
  if (cell.error) return { error: cell.error }
  return cell.value
}

/** The text a cell shows, using the browser's recalculated result where there is one. */
export function cellText(workbook: Workbook, sheet: Sheet, row: number, col: number): string {
  const cell = getCell(sheet, row, col)
  if (!cell) return ''
  if (cell.formula === null || !engineFor(workbook).recalculated(sheet.name, row, col)) return displayValue(workbook, cell)
  const value = cellScalar(workbook, sheet, row, col)
  if (value === null) return ''
  if (isError(value)) return value.error
  if (typeof value === 'number') return formatValue(workbook, value, cell.s)
  return typeof value === 'boolean' ? (value ? 'TRUE' : 'FALSE') : value
}

export const isBlank = (sheet: Sheet, row: number, col: number) => {
  const cell = getCell(sheet, row, col)
  return !cell || (cell.formula === null && (cell.value === null || cell.value === ''))
}

/** A selection cut down to the part of the sheet that holds anything. */
export function usedArea(sheet: Sheet, area: Area): Area {
  return { r1: area.r1, c1: area.c1, r2: Math.min(area.r2, Math.max(area.r1, sheet.maxRow)), c2: Math.min(area.c2, Math.max(area.c1, sheet.maxCol)) }
}

export function valueXml(ref: string, style: number, value: CellValue, error?: string) {
  const open = `<c r="${ref}"${style ? ` s="${style}"` : ''}`
  if (error) return `${open} t="e"><v>${escapeText(error)}</v></c>`
  if (value === null || value === '') return `${open}/>`
  if (typeof value === 'number') return Number.isFinite(value) ? `${open}><v>${value}</v></c>` : `${open} t="e"><v>#NUM!</v></c>`
  if (typeof value === 'boolean') return `${open} t="b"><v>${value ? 1 : 0}</v></c>`
  const clean = value.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, '').slice(0, 32_767)
  return `${open} t="inlineStr"><is><t xml:space="preserve">${escapeText(clean)}</t></is></c>`
}

function movesWithRow(cell: Cell, area: Area | null) {
  if (!area || !cell.formula) return false
  return refsOf(cell.formula).every(ref => ref.area && !ref.sheets.length && !ref.book && ref.area.r1 === cell.row && ref.area.r2 === cell.row && ref.area.c1 >= area.c1 && ref.area.c2 <= area.c2) && !/\$\d/.test(cell.formula)
}

export function boundingArea(cells: { row: number; col: number }[]): Area {
  const area = { r1: Infinity, c1: Infinity, r2: 0, c2: 0 }
  for (const { row, col } of cells) { if (row < area.r1) area.r1 = row; if (row > area.r2) area.r2 = row; if (col < area.c1) area.c1 = col; if (col > area.c2) area.c2 = col }
  return area
}

const spanOf = (areas: Area[]) => boundingArea(areas.flatMap(area => [{ row: area.r1, col: area.c1 }, { row: area.r2, col: area.c2 }]))

function compactAreas(areas: Area[]) {
  const compact = compressAreas(areas)
  return compact.length > 300 ? [spanOf(compact)] : compact
}

/** Drops the saved results of formulas that read changed cells, so they are recalculated here and by Excel instead of showing old numbers. */
export function dropStaleResults(parts: Parts, workbook: Workbook, sheet: Sheet, areas: Area[], keep: (sheet: string, row: number, col: number) => boolean) {
  const checked = areas.length > 20_000 ? [spanOf(areas)] : compactAreas(areas)
  const bySheet = new Map<string, Set<string>>()
  for (const item of areaDependents(workbook, sheet, checked)) {
    if (keep(item.sheet, item.cell.row, item.cell.col)) continue
    const set = bySheet.get(item.sheet) ?? new Set<string>()
    set.add(item.cell.ref)
    bySheet.set(item.sheet, set)
  }
  for (const [name, refs] of bySheet) {
    const path = findSheet(workbook, name)?.path
    const xml = path ? partText(parts, path) : null
    if (!path || !xml) continue
    parts.set(path, xml.replace(/<c\b[^>]*[^/]>[\s\S]*?<\/c>/g, whole => {
      const ref = /\sr="([^"]+)"/.exec(whole)?.[1]
      if (!ref || !refs.has(ref) || !whole.includes('<f')) return whole
      const end = whole.indexOf('>') + 1
      return setAttr(whole.slice(0, end), 't', null) + whole.slice(end).replace(/<v>[\s\S]*?<\/v>|<v\/>/, '')
    }))
  }
}

function guard(sheet: Sheet, patches: Map<string, CellPatch>) {
  for (const cell of sheet.formulaCells) {
    if (!cell.arrayRef || cell.arrayRef === cell.ref) continue
    for (const area of parseSqref(cell.arrayRef)) {
      let hit = 0
      if (areaCells(area) <= patches.size * 4) { for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) { const patch = patches.get(`${row}:${col}`); if (patch && changesContent(patch)) hit++ } }
      else for (const patch of patches.values()) if (changesContent(patch) && contains(area, patch.row, patch.col)) hit++
      const owner = patches.get(`${cell.row}:${cell.col}`)
      if (hit && hit < areaCells(area) && !(cell.dynamic && owner && changesContent(owner))) throw new Error(`Those cells overlap the array formula at ${cell.ref} (${cell.arrayRef}). Change that cell, or the whole array at once.`)
    }
  }
  for (const table of sheet.tableInfo) {
    if (!table.headerRows) continue
    for (let col = table.area.c1; col <= table.area.c2; col++) {
      const patch = patches.get(`${table.area.r1}:${col}`)
      if (!patch || !changesContent(patch)) continue
      throw new Error(`${cellName(table.area.r1, col)} is a column header of the table ${table.name}. Rename table headers in Excel, which updates the formulas that use them.`)
    }
  }
}

/** Writes values, formulas, moved cells and formats into one sheet, touching only the rows involved. */
export function writeCells(workbook: Workbook, sheetName: string, list: CellPatch[], base: Parts = workbook.parts): Parts {
  const sheet = findSheet(workbook, sheetName)
  if (!sheet) throw new Error(`There is no sheet named ${sheetName}.`)
  if (!list.length) return base
  const patches = new Map(list.map(patch => [`${patch.row}:${patch.col}`, patch]))
  const content = [...patches.values()].filter(changesContent)
  if (content.length) guard(sheet, patches)
  const parts = new Map(base)
  const xml = partText(parts, sheet.path) ?? ''
  const root = documentElement(xml)
  const data = child(root, 'sheetData')
  if (!data) throw new Error(`${sheetName} has no cell data.`)
  const formulas = content.filter(patch => patch.formula !== undefined || (patch.from && sheet.cells.get(`${patch.from.row}:${patch.from.col}`)?.formula))
  const dynamic = formulas.some(patch => spills(stripFormulaPrefix(patch.formula ?? sheet.cells.get(`${patch.from!.row}:${patch.from!.col}`)!.formula!))) ? ensureDynamicMetadata(parts, workbook) : null
  const groups = new Set<number>()
  for (const patch of content) { const si = sheet.cells.get(`${patch.row}:${patch.col}`)?.sharedSi; if (si !== null && si !== undefined) groups.add(si) }

  const rowNodes = new Map<number, XmlNode>()
  const cellNodes = new Map<string, XmlNode>()
  let lastRow = 0
  for (const row of childrenOf(data, 'row')) {
    const rowNumber = Number(row.attrs.r ?? lastRow + 1)
    lastRow = rowNumber
    rowNodes.set(rowNumber, row)
    let lastCol = 0
    for (const node of row.children) {
      if (localName(node.name) !== 'c') continue
      lastCol = node.attrs.r ? parseCell(node.attrs.r)?.col ?? lastCol + 1 : lastCol + 1
      cellNodes.set(`${rowNumber}:${lastCol}`, node)
    }
  }
  const byRow = new Map<number, CellPatch[]>()
  for (const patch of patches.values()) { const items = byRow.get(patch.row); if (items) items.push(patch); else byRow.set(patch.row, [patch]) }

  const moved = content.filter(patch => patch.from)
  const movedArea = moved.length ? boundingArea([...moved, ...moved.map(patch => patch.from!)]) : null
  const unchanged = (key: string, node: XmlNode) => {
    const model = sheet.cells.get(key)
    const f = child(node, 'f')
    if (f && model?.formula && model.sharedSi !== null && groups.has(model.sharedSi)) return `${xml.slice(node.start, f.start)}<f>${escapeText(toStored(model.formula))}</f>${xml.slice(f.end, node.end)}`
    return xml.slice(node.start, node.end)
  }
  const written = (patch: CellPatch) => {
    if (patch.remove) return ''
    const key = `${patch.row}:${patch.col}`, ref = cellName(patch.row, patch.col)
    const node = cellNodes.get(key)
    const style = patch.style ?? styleIndexAt(sheet, patch.row, patch.col)
    if (!changesContent(patch)) {
      if (!node) return `<c r="${ref}" s="${style}"/>`
      const text = unchanged(key, node)
      const end = text.indexOf('>') + 1
      return setAttr(text.slice(0, end), 's', String(style)) + text.slice(end)
    }
    if (patch.formula !== undefined) return cellXml(styled(style), ref, stripFormulaPrefix(patch.formula), dynamic)
    if (!patch.from) return valueXml(ref, style, patch.value ?? null, patch.error)
    const sourceKey = `${patch.from.row}:${patch.from.col}`
    const source = cellNodes.get(sourceKey), model = sheet.cells.get(sourceKey)
    const sourceStyle = patch.style ?? styleIndexAt(sheet, patch.from.row, patch.from.col)
    if (!source || !model) return sourceStyle ? `<c r="${ref}" s="${sourceStyle}"/>` : ''
    if (model.formula !== null) {
      const text = cellXml(styled(sourceStyle), ref, stripFormulaPrefix(shiftFormula(model.formula, patch.row - patch.from.row, patch.col - patch.from.col)), dynamic)
      const saved = child(source, 'v')
      if (!saved || !movesWithRow(model, movedArea) || patch.col !== patch.from.col || text.includes(' cm=')) return text
      return text.replace('</c>', `${xml.slice(saved.start, saved.end)}</c>`).replace(/^<c /, source.attrs.t ? `<c t="${source.attrs.t}" ` : '<c ')
    }
    const text = xml.slice(source.start, source.end)
    const end = text.indexOf('>') + 1
    return setAttr(setAttr(text.slice(0, end), 'r', ref), 's', sourceStyle ? String(sourceStyle) : null) + text.slice(end)
  }

  const splices: Splice[] = []
  for (const [rowNumber, row] of rowNodes) {
    const items = byRow.get(rowNumber)
    if (!items) {
      if (groups.size) for (const node of row.children) {
        const position = parseCell(node.attrs.r ?? '')
        const si = position ? sheet.cells.get(`${rowNumber}:${position.col}`)?.sharedSi : null
        if (position && si !== null && si !== undefined && groups.has(si)) splices.push({ start: node.start, end: node.end, text: unchanged(`${rowNumber}:${position.col}`, node) })
      }
      continue
    }
    const pending = new Map(items.map(item => [item.col, item]))
    const cells: { col: number; text: string }[] = []
    let lastCol = 0
    const extra: string[] = []
    for (const node of row.children) {
      if (localName(node.name) !== 'c') { extra.push(xml.slice(node.start, node.end)); continue }
      lastCol = node.attrs.r ? parseCell(node.attrs.r)?.col ?? lastCol + 1 : lastCol + 1
      if (!pending.has(lastCol)) cells.push({ col: lastCol, text: unchanged(`${rowNumber}:${lastCol}`, node) })
    }
    for (const item of items) cells.push({ col: item.col, text: written(item) })
    cells.sort((a, b) => a.col - b.col)
    const tag = setAttr(openTag(xml, row), 'spans', null).replace(/\s*\/>$/, '>')
    splices.push({ start: row.start, end: row.end, text: `${tag}${cells.map(cell => cell.text).join('')}${extra.join('')}</row>` })
  }
  const added = [...byRow].filter(([row]) => !rowNodes.has(row)).sort((a, b) => a[0] - b[0]).map(([row, items]) => ({ row, text: items.sort((a, b) => a.col - b.col).map(written).join('') })).filter(item => item.text).map(item => ({ row: item.row, text: `<row r="${item.row}">${item.text}</row>` }))
  if (data.innerStart === data.end) splices.push({ start: data.start, end: data.end, text: `<sheetData>${added.map(item => item.text).join('')}</sheetData>` })
  else {
    const existing = [...rowNodes].sort((a, b) => a[0] - b[0])
    let at = 0
    const inserts = new Map<number, string[]>()
    for (const item of added) {
      while (at < existing.length && existing[at][0] < item.row) at++
      const position = at < existing.length ? existing[at][1].start : data.innerEnd
      const texts = inserts.get(position)
      if (texts) texts.push(item.text); else inserts.set(position, [item.text])
    }
    for (const [position, texts] of inserts) splices.push({ start: position, end: position, text: texts.join('') })
  }
  parts.set(sheet.path, growDimension(applySplices(xml, splices), [...patches.values()].filter(patch => !patch.remove)))
  if (content.length) {
    dropStaleResults(parts, workbook, sheet, content.map(patch => ({ r1: patch.row, c1: patch.col, r2: patch.row, c2: patch.col })), (name, row, col) => name === sheet.name && Boolean(patches.get(`${row}:${col}`) && changesContent(patches.get(`${row}:${col}`)!)))
    markRecalc(parts, workbook)
  }
  return parts
}

const styled = (style: number) => style ? { attrs: { s: String(style) } } as unknown as XmlNode : null


export function growDimension(xml: string, cells: { row: number; col: number }[]) {
  const match = /<dimension\b[^>]*>/.exec(xml.slice(0, 20_000))
  if (!match || !cells.length) return xml
  const area = { ...(parseSqref(/ref="([^"]*)"/.exec(match[0])?.[1] ?? 'A1')[0] ?? { r1: 1, c1: 1, r2: 1, c2: 1 }) }
  for (const cell of cells) { area.r1 = Math.min(area.r1, cell.row); area.r2 = Math.max(area.r2, cell.row); area.c1 = Math.min(area.c1, cell.col); area.c2 = Math.max(area.c2, cell.col) }
  return xml.slice(0, match.index) + setAttr(match[0], 'ref', sqrefText([area])) + xml.slice(match.index + match[0].length)
}

export type EntryMode = 'careful' | 'text'
export type DateOrder = 'mdy' | 'dmy'
export type Entry = { value?: CellValue; formula?: string; numFmt?: string }

export function dateSerial(year: number, month: number, day: number, date1904 = false): number | null {
  const time = Date.UTC(year, month - 1, day)
  const check = new Date(time)
  if (year < 1900 || year > 9999 || check.getUTCMonth() !== month - 1 || check.getUTCDate() !== day) return null
  const serial = (time - Date.UTC(1899, 11, 30)) / 86_400_000
  if (date1904) return serial - 1462
  return serial <= 60 ? serial - 1 : serial
}

export function parseDateText(text: string, order: DateOrder, date1904 = false): { serial: number; numFmt: string } | null {
  const iso = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(text)
  if (iso) { const serial = dateSerial(+iso[1], +iso[2], +iso[3], date1904); return serial === null ? null : { serial, numFmt: 'yyyy-mm-dd' } }
  const slashed = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(text)
  if (slashed) {
    const [month, day] = order === 'mdy' ? [+slashed[1], +slashed[2]] : [+slashed[2], +slashed[1]]
    const serial = dateSerial(+slashed[3], month, day, date1904)
    return serial === null ? null : { serial, numFmt: order === 'mdy' ? 'm/d/yyyy' : 'dd/mm/yyyy' }
  }
  return null
}

/** What typed or pasted text becomes. Only plain numbers, percentages, money, full dates and TRUE/FALSE convert; part numbers, leading zeros, long IDs, 1E5 and 3-4 stay exactly as typed. */
export function parseEntry(text: string, mode: EntryMode = 'careful', order: DateOrder = 'mdy', date1904 = false): Entry {
  if (text === '') return { value: null }
  if (text.startsWith("'")) return { value: text.slice(1) }
  if (text.startsWith('=') && text.length > 1) return { formula: text }
  if (mode === 'text') return { value: text }
  const trimmed = text.trim()
  if (/^(true|false)$/i.test(trimmed)) return { value: /^true$/i.test(trimmed) }
  const match = /^([-+]?)([$€£]?)(\d{1,3}(?:,\d{3})+|\d+)?(\.\d+)?(%?)$/.exec(trimmed)
  if (match && (match[3] || match[4]) && !(match[2] && match[5])) {
    const whole = (match[3] ?? '0').replace(/,/g, ''), decimals = match[4] ?? ''
    if (whole.length > 1 && whole.startsWith('0')) return { value: text }
    if ((whole + decimals.slice(1)).replace(/^0+/, '').length > 15) return { value: text }
    const number = Number(`${match[1]}${whole}${decimals}`)
    const places = decimals.length > 1 ? '0.00' : '0'
    if (match[5]) return { value: Number((number / 100).toPrecision(15)), numFmt: decimals.length > 1 ? '0.00%' : '0%' }
    if (match[2]) return { value: number, numFmt: match[2] === '$' ? `$#,##${places}` : `"${match[2]}"#,##${places}` }
    return { value: number, ...(match[3]?.includes(',') ? { numFmt: `#,##${places}` } : {}) }
  }
  const date = parseDateText(trimmed, order, date1904)
  if (date) return { value: date.serial, numFmt: date.numFmt }
  const time = /^(\d{1,2}):(\d{2})(?::(\d{2}))?\s*(am|pm)?$/i.exec(trimmed)
  if (time && +time[1] < (time[4] ? 13 : 24) && +time[2] < 60 && +(time[3] ?? 0) < 60) {
    const hours = time[4] ? (+time[1] % 12) + (/pm/i.test(time[4]) ? 12 : 0) : +time[1]
    return { value: (hours * 3600 + +time[2] * 60 + +(time[3] ?? 0)) / 86_400, numFmt: `h:mm${time[3] ? ':ss' : ''}${time[4] ? ' AM/PM' : ''}` }
  }
  return { value: text }
}

/** The text to edit a cell with: its formula, or its value in a form that reads back as the same value. */
export function editText(workbook: Workbook, sheet: Sheet, row: number, col: number, order: DateOrder = 'mdy'): string {
  const cell = getCell(sheet, row, col)
  if (!cell) return ''
  if (cell.formula !== null) return `=${cell.formula}`
  if (cell.error) return cell.error
  if (cell.value === null) return ''
  if (typeof cell.value === 'boolean') return cell.value ? 'TRUE' : 'FALSE'
  if (typeof cell.value === 'number') {
    if (workbook.dateStyles.has(cell.s) && Number.isInteger(cell.value) && cell.value > 60) return formatDateText(cell.value, order, workbook.date1904)
    if (workbook.percentStyles.has(cell.s)) return `${Number((cell.value * 100).toPrecision(15))}%`
    return String(cell.value)
  }
  const kept = parseEntry(cell.value, 'careful', order, workbook.date1904)
  return kept.formula !== undefined || typeof kept.value !== 'string' || cell.value.startsWith("'") ? `'${cell.value}` : cell.value
}

export function formatDateText(serial: number, order: DateOrder, date1904 = false) {
  const date = new Date(Date.UTC(1899, 11, 30) + (serial + (date1904 ? 1462 : 0)) * 86_400_000)
  const y = date.getUTCFullYear(), m = date.getUTCMonth() + 1, d = date.getUTCDate()
  return order === 'mdy' ? `${m}/${d}/${y}` : `${String(d).padStart(2, '0')}/${String(m).padStart(2, '0')}/${y}`
}

