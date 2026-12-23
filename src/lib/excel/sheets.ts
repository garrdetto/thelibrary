import { valueXml } from './cells'
import { markRecalc, stripFormulaPrefix, validSheetName } from './edits'
import { addContentType, addRelationship } from './format'
import { areaName, cellName } from './refs'
import { applySplices, child, childrenOf, documentElement, escapeText, escapeXml, openTag, setAttr, type Splice } from './xml'
import { findSheet, partText, readRels, relsPath, resolveTarget, type CellValue, type Parts, type Workbook } from './workbook'

export type GridCell = { v?: CellValue; f?: string; s?: number; e?: string }

const sheetHead = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
const margins = '<pageMargins left="0.7" right="0.7" top="0.75" bottom="0.75" header="0.3" footer="0.3"/>'

/** A worksheet's XML from rows of cells; a formula cell may carry its already known result in `v`. */
export function gridXml(rows: (GridCell | null)[][], options: { widths?: (number | null)[]; freezeHeader?: boolean } = {}) {
  const width = Math.max(1, ...rows.map(row => row.length))
  const cell = (item: GridCell | null, row: number, col: number) => {
    if (!item || (item.v === undefined && item.f === undefined && !item.s && !item.e)) return ''
    const ref = cellName(row, col)
    if (item.f === undefined) return valueXml(ref, item.s ?? 0, item.v ?? null, item.e)
    const type = typeof item.v === 'string' ? ' t="str"' : typeof item.v === 'boolean' ? ' t="b"' : ''
    const saved = item.v === undefined || item.v === null ? '' : `<v>${escapeText(typeof item.v === 'boolean' ? (item.v ? '1' : '0') : String(item.v))}</v>`
    return `<c r="${ref}"${item.s ? ` s="${item.s}"` : ''}${saved ? type : ''}><f>${escapeText(stripFormulaPrefix(item.f))}</f>${saved}</c>`
  }
  const cols = (options.widths ?? []).map((size, index) => size ? `<col min="${index + 1}" max="${index + 1}" width="${Math.min(80, Math.max(4, size))}" customWidth="1"/>` : '').join('')
  const view = options.freezeHeader ? '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/><selection pane="bottomLeft"/></sheetView></sheetViews>' : '<sheetViews><sheetView workbookViewId="0"/></sheetViews>'
  const body = rows.map((row, index) => { const text = row.map((item, col) => cell(item, index + 1, col + 1)).join(''); return text ? `<row r="${index + 1}">${text}</row>` : '' }).join('')
  return `${sheetHead}<dimension ref="${areaName({ r1: 1, c1: 1, r2: Math.max(1, rows.length), c2: width })}"/>${view}<sheetFormatPr defaultRowHeight="15"/>${cols ? `<cols>${cols}</cols>` : ''}<sheetData>${body}</sheetData>${margins}</worksheet>`
}

/** A free sheet name close to the wanted one: illegal characters dropped, 31 characters at most, numbered when taken. */
export function freeSheetName(workbook: Workbook, wanted: string, taken: Set<string> = new Set()) {
  const base = wanted.replace(/[[\]:*?/\\]/g, ' ').replace(/^'+|'+$/g, '').replace(/\s+/g, ' ').trim().slice(0, 31) || 'Sheet'
  const used = (name: string) => taken.has(name.toLowerCase()) || Boolean(validSheetName(name, workbook))
  if (!used(base)) return base
  for (let number = 2; ; number++) { const name = `${base.slice(0, 31 - ` (${number})`.length).trimEnd()} (${number})`; if (!used(name)) return name }
}

export type NewSheet = { name: string; xml: string; from?: string }

/** Adds worksheets, by default at the end; scoped names and the open tab keep pointing at the same sheets. */
export function addSheets(workbook: Workbook, sheets: NewSheet[], after: string | null = null, base: Parts = workbook.parts): Parts {
  const parts = new Map(base)
  const taken = new Set<string>()
  const nodes: string[] = []
  const ids = childrenOf(child(documentElement(partText(parts, workbook.workbookPath) ?? ''), 'sheets'), 'sheet').map(node => Number(node.attrs.sheetId) || 0)
  let sheetId = Math.max(0, ...ids)
  let number = 0
  for (const sheet of sheets) {
    const problem = validSheetName(sheet.name, workbook)
    if (problem || taken.has(sheet.name.toLowerCase())) throw new Error(problem ?? 'Two new sheets have the same name.')
    taken.add(sheet.name.toLowerCase())
    do number++; while (parts.has(`xl/worksheets/sheet${number}.xml`))
    const path = `xl/worksheets/sheet${number}.xml`
    parts.set(path, sheet.xml)
    if (sheet.from) { const links = partText(parts, relsPath(sheet.from)); if (links && /<Relationship\b/.test(links)) parts.set(relsPath(path), links) }
    addContentType(parts, `/${path}`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml')
    const id = addRelationship(parts, workbook.workbookPath, 'http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet', `/${path}`)
    nodes.push(`<sheet xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" name="${escapeXml(sheet.name)}" sheetId="${++sheetId}" r:id="${id}"/>`)
  }
  const xml = partText(parts, workbook.workbookPath) ?? ''
  const list = childrenOf(child(documentElement(xml), 'sheets'), 'sheet').map(node => xml.slice(node.start, node.end))
  const source = after === null ? null : findSheet(workbook, after)
  const at = source ? source.index + 1 : list.length
  const order = [...list.keys()]
  order.splice(at, 0, ...nodes.map((_, index) => list.length + index))
  parts.set(workbook.workbookPath, reorder(xml, [...list, ...nodes], order))
  markRecalc(parts, workbook)
  return parts
}

function reorder(xml: string, nodes: string[], order: number[]) {
  const root = documentElement(xml)
  const sheets = child(root, 'sheets')!
  const position = new Map(order.map((old, index) => [old, index]))
  const splices: Splice[] = [{ start: sheets.innerStart, end: sheets.innerEnd, text: order.map(index => nodes[index]).join('') }]
  const retag = (node: { start: number }, tag: string, names: string[]) => {
    let next = tag
    for (const name of names) { const value = new RegExp(`\\s${name}="(\\d+)"`).exec(tag)?.[1]; if (value !== undefined && position.has(Number(value))) next = setAttr(next, name, String(position.get(Number(value)))) }
    if (next !== tag) splices.push({ start: node.start, end: node.start + tag.length, text: next })
  }
  for (const view of childrenOf(child(root, 'bookViews'), 'workbookView')) retag(view, openTag(xml, view), ['activeTab', 'firstSheet'])
  for (const name of childrenOf(child(root, 'definedNames'), 'definedName')) retag(name, openTag(xml, name), ['localSheetId'])
  return applySplices(xml, splices)
}

function sheetNodes(workbook: Workbook) {
  const xml = partText(workbook.parts, workbook.workbookPath) ?? ''
  return { xml, nodes: childrenOf(child(documentElement(xml), 'sheets'), 'sheet').map(node => xml.slice(node.start, node.end)) }
}

export function moveSheet(workbook: Workbook, name: string, to: number): Parts {
  const sheet = findSheet(workbook, name)
  if (!sheet) throw new Error(`There is no sheet named ${name}.`)
  const { xml, nodes } = sheetNodes(workbook)
  const order = [...nodes.keys()].filter(index => index !== sheet.index)
  order.splice(Math.max(0, Math.min(order.length, to)), 0, sheet.index)
  if (order.every((value, index) => value === index)) return workbook.parts
  return new Map(workbook.parts).set(workbook.workbookPath, reorder(xml, nodes, order))
}

export function sortSheets(workbook: Workbook, descending = false): Parts {
  const { xml, nodes } = sheetNodes(workbook)
  const label = nodes.map(node => documentElement(node).attrs.name ?? '')
  const order = [...nodes.keys()].sort((a, b) => label[a].localeCompare(label[b], undefined, { numeric: true }) * (descending ? -1 : 1))
  if (order.every((value, index) => value === index)) return workbook.parts
  return new Map(workbook.parts).set(workbook.workbookPath, reorder(xml, nodes, order))
}

export function setSheetState(workbook: Workbook, name: string, state: 'visible' | 'hidden'): Parts {
  const sheet = findSheet(workbook, name)
  if (!sheet) throw new Error(`There is no sheet named ${name}.`)
  if (state !== 'visible' && !workbook.sheets.some(item => item !== sheet && item.state === 'visible')) throw new Error('A workbook needs at least one visible sheet.')
  const { xml } = sheetNodes(workbook)
  const root = documentElement(xml)
  const node = childrenOf(child(root, 'sheets'), 'sheet')[sheet.index]
  const tag = openTag(xml, node)
  const splices: Splice[] = [{ start: node.start, end: node.start + tag.length, text: setAttr(tag, 'state', state === 'visible' ? null : state) }]
  const next = workbook.sheets.find(item => item !== sheet && item.state === 'visible')
  if (state !== 'visible' && next) for (const view of childrenOf(child(root, 'bookViews'), 'workbookView')) if (Number(view.attrs.activeTab ?? 0) === sheet.index) { const open = openTag(xml, view); splices.push({ start: view.start, end: view.start + open.length, text: setAttr(open, 'activeTab', String(next.index)) }) }
  return new Map(workbook.parts).set(workbook.workbookPath, applySplices(xml, splices))
}

const linkedParts = ['drawing', 'legacyDrawing', 'legacyDrawingHF', 'picture', 'oleObjects', 'controls', 'tableParts', 'customProperties', 'webPublishItems']

/** What a copy of a sheet leaves out, for telling the person before they rely on it. */
export function copyLeavesOut(workbook: Workbook, name: string) {
  const sheet = findSheet(workbook, name)
  if (!sheet) return []
  const kinds = new Set(readRels(workbook.parts, sheet.path).map(rel => rel.type))
  return [kinds.has('drawing') && 'charts and pictures', (kinds.has('comments') || kinds.has('threadedComment')) && 'notes and comments', kinds.has('table') && 'table objects (their cells are copied)', kinds.has('pivotTable') && 'PivotTables', kinds.has('ctrlProp') && 'form controls'].filter((item): item is string => Boolean(item))
}

/** Copies a sheet's cells, formulas, formats, rules and drop-downs into a new sheet right after it. */
export function duplicateSheet(workbook: Workbook, name: string, copy: string): Parts {
  const sheet = findSheet(workbook, name)
  if (!sheet) throw new Error(`There is no sheet named ${name}.`)
  let xml = partText(workbook.parts, sheet.path) ?? ''
  const root = documentElement(xml)
  const splices: Splice[] = root.children.filter(node => linkedParts.includes(node.name)).map(node => ({ start: node.start, end: node.end, text: '' }))
  const setup = child(root, 'pageSetup')
  if (setup) { const tag = openTag(xml, setup); splices.push({ start: setup.start, end: setup.start + tag.length, text: setAttr(tag, 'r:id', null) }) }
  const props = child(root, 'sheetPr')
  if (props?.attrs.codeName) { const tag = openTag(xml, props); splices.push({ start: props.start, end: props.start + tag.length, text: setAttr(tag, 'codeName', null) }) }
  xml = applySplices(xml, splices).replace(/(<sheetView\b[^>]*?)\stabSelected="[^"]*"/g, '$1').replace(/\sxr:uid="[^"]*"/g, '')
  const parts = new Map(workbook.parts)
  const links = readRels(parts, sheet.path).filter(rel => rel.type === 'hyperlink')
  const holder = `${sheet.path}#copy`
  if (links.length) parts.set(relsPath(holder), `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">${links.map(rel => `<Relationship Id="${rel.id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="${escapeXml(rel.external ? rel.target : `/${resolveTarget(sheet.path, rel.target)}`)}"${rel.external ? ' TargetMode="External"' : ''}/>`).join('')}</Relationships>`)
  const result = addSheets(workbook, [{ name: copy, xml, from: links.length ? holder : undefined }], sheet.name, parts)
  result.delete(relsPath(holder))
  return result
}
