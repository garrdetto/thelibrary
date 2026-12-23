import { unzipSync } from 'fflate'
import { shiftFormula } from './formula'
import { toDisplay } from './functions'
import { cellName, parseArea, parseCell, parseSqref, type Area } from './refs'
import { child, childrenOf, deepText, documentElement, localName, type XmlNode } from './xml'
import { readVbaProject, type VbaProject } from './vba'
import type { TableInfo } from './tables'
import { colorOf, fillColor, formatNumber, readBaseFont, readCellXfs, readTheme, type BaseFont, type CellXf } from './styles'

export type Parts = Map<string, string | Uint8Array>
export type CellValue = string | number | boolean | null

export type Cell = {
  ref: string
  row: number
  col: number
  t: string | null
  s: number
  value: CellValue
  error: string | null
  formula: string | null
  sharedSi: number | null
  sharedMaster: boolean
  arrayRef: string | null
  dynamic: boolean
}

export type CfRule = {
  id: string
  sheet: string
  block: number
  index: number
  sqref: string
  areas: Area[]
  type: string
  operator: string | null
  priority: number
  dxfId: number | null
  stopIfTrue: boolean
  formulas: string[]
  text: string | null
  attrs: Record<string, string>
  hasExt: boolean
  raw: string
}

export type Validation = { sqref: string; areas: Area[]; type: string; operator: string | null; formulas: string[]; prompt: string | null; attrs: Record<string, string> }

export type Sheet = {
  name: string
  sheetId: string
  rId: string
  path: string
  state: 'visible' | 'hidden' | 'veryHidden'
  index: number
  codeName: string | null
  cells: Map<string, Cell>
  formulaCells: Cell[]
  maxRow: number
  maxCol: number
  cf: CfRule[]
  validations: Validation[]
  x14Rules: number
  tables: string[]
  tableInfo: TableInfo[]
  tabColor: string | null
  filter: SheetFilter | null
  merged: Area[]
  colWidths: Map<number, number>
  layout: SheetLayout
}

export type ColumnInfo = { min: number; max: number; width: number | null; hidden: boolean; style: number | null }
export type SheetLayout = {
  rowHeights: Map<number, number>
  hiddenRows: Set<number>
  rowStyles: Map<number, number>
  columns: ColumnInfo[]
  defaultRowHeight: number | null
  defaultColWidth: number | null
  baseColWidth: number
  showGridLines: boolean
  frozenRows: number
  frozenCols: number
}

export type SheetFilter = { area: Area; columns: { col: number; values: string[] | null; blank: boolean; raw: string }[] }

export type DefinedName = { name: string; scope: string | null; localSheetId: number | null; refersTo: string; hidden: boolean }
export type Dxf = { fill: string | null; font: string | null; bold: boolean; italic: boolean; underline: boolean; strike: boolean; border: boolean }

export type Workbook = {
  fileName: string
  parts: Parts
  workbookPath: string
  sheets: Sheet[]
  names: DefinedName[]
  dxfs: Dxf[]
  sharedStrings: string[]
  dateStyles: Set<number>
  percentStyles: Set<number>
  theme: string[]
  xfs: CellXf[]
  baseFont: BaseFont
  date1904: boolean
  externalBooks: Map<string, string>
  vba: VbaProject | null
  vbaError: string | null
  macroEnabled: boolean
  hasCalcChain: boolean
  warnings: string[]
}

const textParts = /\.(xml|rels|vml)$/i
const decoder = new TextDecoder('utf-8')

export function readParts(bytes: Uint8Array): Parts {
  const files = unzipSync(bytes)
  const parts: Parts = new Map()
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith('/')) continue
    parts.set(name, textParts.test(name) ? decoder.decode(data).replace(/^\uFEFF/, '') : data)
  }
  return parts
}

export function partText(parts: Parts, path: string) {
  const value = parts.get(path)
  return typeof value === 'string' ? value : null
}

export function resolveTarget(base: string, target: string) {
  if (target.startsWith('/')) return target.slice(1)
  const folder = base.slice(0, base.lastIndexOf('/') + 1)
  const segments = (folder + target).split('/')
  const output: string[] = []
  for (const segment of segments) {
    if (segment === '..') output.pop()
    else if (segment !== '.') output.push(segment)
  }
  return output.join('/')
}

export function relsPath(part: string) {
  const slash = part.lastIndexOf('/')
  return `${part.slice(0, slash + 1)}_rels/${part.slice(slash + 1)}.rels`
}

export type Relationship = { id: string; type: string; target: string; external: boolean; path: string }

export function readRels(parts: Parts, part: string): Relationship[] {
  const xml = partText(parts, relsPath(part))
  if (!xml) return []
  return childrenOf(documentElement(xml), 'Relationship').map(node => ({
    id: node.attrs.Id ?? '',
    type: (node.attrs.Type ?? '').split('/').pop() ?? '',
    target: node.attrs.Target ?? '',
    external: node.attrs.TargetMode === 'External',
    path: node.attrs.TargetMode === 'External' ? node.attrs.Target ?? '' : resolveTarget(part, node.attrs.Target ?? ''),
  }))
}

function readStyles(xml: string | null, theme: string[] = []) {
  const dxfs: Dxf[] = []
  const dateStyles = new Set<number>()
  const percentStyles = new Set<number>()
  if (!xml) return { dxfs, dateStyles, percentStyles }
  const root = documentElement(xml)
  const formats = new Map<number, string>()
  for (const node of childrenOf(child(root, 'numFmts'), 'numFmt')) formats.set(Number(node.attrs.numFmtId), node.attrs.formatCode ?? '')
  const builtinDates = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 27, 30, 36, 45, 46, 47, 50, 57])
  childrenOf(child(root, 'cellXfs'), 'xf').forEach((xf, index) => {
    const id = Number(xf.attrs.numFmtId ?? 0)
    const code = (formats.get(id) ?? '').replace(/"[^"]*"|\[[^\]]*\]|\\./g, '')
    if (builtinDates.has(id) || /[dmyhs]/i.test(code) && !/^[#0.,%E+-]*$/.test(code)) dateStyles.add(index)
    if (id === 9 || id === 10 || code.includes('%')) percentStyles.add(index)
  })
  for (const dxf of childrenOf(child(root, 'dxfs'), 'dxf')) {
    const font = child(dxf, 'font')
    const fill = fillColor(child(dxf, 'fill'), theme, true)
    dxfs.push({
      fill, font: colorOf(child(font, 'color'), theme),
      bold: Boolean(child(font, 'b')) && child(font, 'b')?.attrs.val !== '0',
      italic: Boolean(child(font, 'i')) && child(font, 'i')?.attrs.val !== '0',
      underline: Boolean(child(font, 'u')),
      strike: Boolean(child(font, 'strike')),
      border: Boolean(child(dxf, 'border')?.children.length),
    })
  }
  return { dxfs, dateStyles, percentStyles }
}

function readSharedStrings(xml: string | null) {
  if (!xml) return []
  return childrenOf(documentElement(xml), 'si').map(si => {
    const direct = child(si, 't')
    if (direct) return direct.text
    return childrenOf(si, 'r').map(run => deepText(child(run, 't'))).join('')
  })
}

function cellValue(node: XmlNode, t: string | null, strings: string[]): { value: CellValue; error: string | null } {
  if (t === 'inlineStr') return { value: deepText(child(node, 'is')), error: null }
  const raw = child(node, 'v')?.text
  if (raw === undefined) return { value: null, error: null }
  if (t === 's') return { value: strings[Number(raw)] ?? '', error: null }
  if (t === 'b') return { value: raw === '1', error: null }
  if (t === 'e') return { value: raw, error: raw }
  if (t === 'str' || t === 'd') return { value: raw, error: null }
  const number = Number(raw)
  return { value: Number.isFinite(number) ? number : raw, error: null }
}

export function readSheet(xml: string, meta: { name: string; sheetId: string; rId: string; path: string; state: Sheet['state']; index: number }, strings: string[]): Sheet {
  const root = documentElement(xml)
  const cells = new Map<string, Cell>()
  const formulaCells: Cell[] = []
  const masters = new Map<number, { formula: string; row: number; col: number }>()
  const pendingShared: Cell[] = []
  let maxRow = 0, maxCol = 0
  let nextRow = 0
  const rowHeights = new Map<number, number>()
  const hiddenRows = new Set<number>()
  const rowStyles = new Map<number, number>()
  const isOn = (value: string | undefined) => value === '1' || value === 'true'
  for (const rowNode of childrenOf(child(root, 'sheetData'), 'row')) {
    const rowNumber = Number(rowNode.attrs.r ?? nextRow + 1)
    nextRow = rowNumber
    const height = Number(rowNode.attrs.ht)
    if (rowNode.attrs.ht !== undefined && Number.isFinite(height)) rowHeights.set(rowNumber, height)
    if (isOn(rowNode.attrs.hidden)) hiddenRows.add(rowNumber)
    if (isOn(rowNode.attrs.customFormat) && rowNode.attrs.s !== undefined) rowStyles.set(rowNumber, Number(rowNode.attrs.s))
    let nextCol = 0
    for (const node of rowNode.children) {
      if (localName(node.name) !== 'c') continue
      const position = node.attrs.r ? parseCell(node.attrs.r) : { row: rowNumber, col: nextCol + 1 }
      if (!position) continue
      nextCol = position.col
      const t = node.attrs.t ?? null
      const { value, error } = cellValue(node, t, strings)
      const f = child(node, 'f')
      const cell: Cell = {
        ref: node.attrs.r ?? cellName(position.row, position.col), row: position.row, col: position.col, t, s: Number(node.attrs.s ?? 0), value, error,
        formula: null, sharedSi: null, sharedMaster: false, arrayRef: null, dynamic: Boolean(node.attrs.cm),
      }
      if (f) {
        const kind = f.attrs.t
        if (kind === 'shared' && f.attrs.si !== undefined) {
          cell.sharedSi = Number(f.attrs.si)
          if (f.text) { cell.formula = toDisplay(f.text); cell.sharedMaster = true; masters.set(cell.sharedSi, { formula: f.text, row: cell.row, col: cell.col }) }
          else pendingShared.push(cell)
        } else {
          cell.formula = toDisplay(f.text)
          if (kind === 'array') cell.arrayRef = f.attrs.ref ?? cell.ref
        }
        formulaCells.push(cell)
      }
      if (value !== null || f) { if (position.row > maxRow) maxRow = position.row; if (position.col > maxCol) maxCol = position.col }
      cells.set(`${position.row}:${position.col}`, cell)
    }
  }
  for (const cell of pendingShared) {
    const master = masters.get(cell.sharedSi ?? -1)
    cell.formula = master ? toDisplay(shiftFormula(master.formula, cell.row - master.row, cell.col - master.col)) : ''
  }
  const cf: CfRule[] = []
  childrenOf(root, 'conditionalFormatting').forEach((block, blockIndex) => {
    const sqref = block.attrs.sqref ?? childrenOf(block, 'sqref')[0]?.text ?? ''
    childrenOf(block, 'cfRule').forEach((rule, index) => {
      cf.push({
        id: `${meta.name}#${blockIndex}.${index}`,
        sheet: meta.name, block: blockIndex, index, sqref, areas: parseSqref(sqref),
        type: rule.attrs.type ?? '', operator: rule.attrs.operator ?? null, priority: Number(rule.attrs.priority ?? 0),
        dxfId: rule.attrs.dxfId !== undefined ? Number(rule.attrs.dxfId) : null, stopIfTrue: rule.attrs.stopIfTrue === '1' || rule.attrs.stopIfTrue === 'true',
        formulas: childrenOf(rule, 'formula').map(node => toDisplay(node.text)), text: rule.attrs.text ?? null, attrs: rule.attrs,
        hasExt: Boolean(child(rule, 'extLst')), raw: xml.slice(rule.start, rule.end),
      })
    })
  })
  const validations = childrenOf(child(root, 'dataValidations'), 'dataValidation').map(node => ({
    sqref: node.attrs.sqref ?? '', areas: parseSqref(node.attrs.sqref ?? ''), type: node.attrs.type ?? 'any', operator: node.attrs.operator ?? null,
    formulas: [child(node, 'formula1')?.text, child(node, 'formula2')?.text].filter((value): value is string => value !== undefined).map(toDisplay),
    prompt: node.attrs.prompt ?? null, attrs: node.attrs,
  }))
  const ext = child(root, 'extLst')
  const x14Rules = ext ? (xml.slice(ext.start, ext.end).match(/<x14:cfRule\b/g) ?? []).length : 0
  const merged = childrenOf(child(root, 'mergeCells'), 'mergeCell').flatMap(node => parseSqref(node.attrs.ref ?? ''))
  const colWidths = new Map<number, number>()
  for (const col of childrenOf(child(root, 'cols'), 'col')) {
    const width = Number(col.attrs.width)
    if (!Number.isFinite(width)) continue
    for (let index = Number(col.attrs.min); index <= Math.min(Number(col.attrs.max), Number(col.attrs.min) + 200); index++) colWidths.set(index, width)
  }
  const columns: ColumnInfo[] = childrenOf(child(root, 'cols'), 'col').map(col => {
    const width = Number(col.attrs.width)
    return { min: Number(col.attrs.min) || 1, max: Number(col.attrs.max) || Number(col.attrs.min) || 1, width: col.attrs.width !== undefined && Number.isFinite(width) ? width : null, hidden: isOn(col.attrs.hidden), style: col.attrs.style !== undefined ? Number(col.attrs.style) : null }
  })
  const format = child(root, 'sheetFormatPr')?.attrs ?? {}
  const defaultRowHeight = Number(format.defaultRowHeight), defaultColWidth = Number(format.defaultColWidth), baseColWidth = Number(format.baseColWidth)
  const view = child(child(root, 'sheetViews'), 'sheetView')
  const pane = child(view, 'pane')
  const frozen = pane?.attrs.state === 'frozen' || pane?.attrs.state === 'frozenSplit'
  const layout: SheetLayout = {
    frozenRows: frozen ? Math.trunc(Number(pane?.attrs.ySplit ?? 0)) || 0 : 0, frozenCols: frozen ? Math.trunc(Number(pane?.attrs.xSplit ?? 0)) || 0 : 0,
    rowHeights, hiddenRows, rowStyles, columns,
    defaultRowHeight: format.defaultRowHeight !== undefined && defaultRowHeight > 0 ? defaultRowHeight : null,
    defaultColWidth: format.defaultColWidth !== undefined && defaultColWidth > 0 ? defaultColWidth : null,
    baseColWidth: format.baseColWidth !== undefined && baseColWidth > 0 ? baseColWidth : 8,
    showGridLines: !(view?.attrs.showGridLines === '0' || view?.attrs.showGridLines === 'false'),
  }
  return {
    ...meta, codeName: child(root, 'sheetPr')?.attrs.codeName ?? null, cells, formulaCells, maxRow, maxCol, cf, validations, x14Rules,
    tables: [], tableInfo: [], tabColor: null, filter: readFilter(child(root, 'autoFilter'), xml), merged, colWidths, layout,
  }
}

function readFilter(node: XmlNode | undefined, xml: string): SheetFilter | null {
  const area = node ? parseArea(node.attrs.ref ?? '') : null
  if (!node || !area) return null
  return {
    area,
    columns: childrenOf(node, 'filterColumn').filter(column => column.children.length).map(column => {
      const filters = child(column, 'filters')
      const simple = filters && column.children.length === 1 && !child(filters, 'dateGroupItem')
      return { col: area.c1 + Number(column.attrs.colId ?? 0), values: simple ? childrenOf(filters, 'filter').map(item => item.attrs.val ?? '') : null, blank: filters?.attrs.blank === '1', raw: xml.slice(column.start, column.end) }
    }),
  }
}

export function sheetName(workbook: Workbook, index: number | null) {
  return index === null ? null : workbook.sheets[index]?.name ?? null
}

export function readWorkbook(parts: Parts, fileName: string, previous?: Workbook): Workbook {
  const warnings: string[] = []
  const rootRels = readRels(parts, '')
  const workbookPath = rootRels.find(rel => rel.type === 'officeDocument')?.path ?? 'xl/workbook.xml'
  const workbookXml = partText(parts, workbookPath)
  if (!workbookXml) throw new Error('This file is not an Excel workbook (.xlsx, .xlsm, .xltx or .xltm).')
  const root = documentElement(workbookXml)
  const rels = readRels(parts, workbookPath)
  const relById = new Map(rels.map(rel => [rel.id, rel]))
  const stringsPath = rels.find(rel => rel.type === 'sharedStrings')?.path ?? ''
  const stylesPath = rels.find(rel => rel.type === 'styles')?.path ?? ''
  const stringsSame = Boolean(previous && previous.parts.get(stringsPath) === parts.get(stringsPath))
  const sharedStrings = previous && stringsSame ? previous.sharedStrings : readSharedStrings(partText(parts, stringsPath))
  const themePath = rels.find(rel => rel.type === 'theme')?.path ?? ''
  const sameStyles = Boolean(previous && previous.parts.get(stylesPath) === parts.get(stylesPath) && previous.parts.get(themePath) === parts.get(themePath))
  const theme = sameStyles && previous ? previous.theme : readTheme(partText(parts, themePath))
  const styles = sameStyles && previous ? { dxfs: previous.dxfs, dateStyles: previous.dateStyles, percentStyles: previous.percentStyles } : readStyles(partText(parts, stylesPath), theme)
  const xfs = sameStyles && previous ? previous.xfs : readCellXfs(partText(parts, stylesPath), theme)
  const baseFont = sameStyles && previous ? previous.baseFont : readBaseFont(partText(parts, stylesPath))
  const sheets: Sheet[] = []
  childrenOf(child(root, 'sheets'), 'sheet').forEach((node, index) => {
    const rId = node.attrs['r:id'] ?? Object.entries(node.attrs).find(([key]) => key.endsWith(':id'))?.[1] ?? ''
    const rel = relById.get(rId)
    const name = node.attrs.name ?? `Sheet${index + 1}`
    if (!rel || rel.type !== 'worksheet') { warnings.push(`${name} is a ${rel?.type ?? 'missing'} sheet and is left as it is.`); return }
    const xml = partText(parts, rel.path)
    if (!xml) { warnings.push(`${name} could not be read.`); return }
    const meta = { name, sheetId: node.attrs.sheetId ?? '', rId, path: rel.path, state: (node.attrs.state as Sheet['state']) ?? 'visible', index }
    const before = stringsSame ? previous?.sheets.find(item => item.path === rel.path) : undefined
    const reuse = before && previous?.parts.get(rel.path) === xml
    const sheet = reuse ? { ...before, ...meta, cf: before.name === name ? before.cf : before.cf.map(rule => ({ ...rule, sheet: name, id: `${name}#${rule.block}.${rule.index}` })) } : readSheet(xml, meta, sharedStrings)
    sheet.tableInfo = readRels(parts, rel.path).filter(item => item.type === 'table').flatMap((item): TableInfo[] => {
      const text = partText(parts, item.path)
      const table = text ? documentElement(text) : undefined
      const area = table ? parseArea(table.attrs.ref ?? '') : null
      if (!table || !area) return []
      return [{ name: table.attrs.displayName ?? table.attrs.name ?? '', path: item.path, area, headerRows: Number(table.attrs.headerRowCount ?? 1), totalsRows: Number(table.attrs.totalsRowCount ?? 0), columns: childrenOf(child(table, 'tableColumns'), 'tableColumn').map(column => (column.attrs.name ?? '').replace(/_x000a_/gi, '\n')) }]
    })
    sheet.tables = sheet.tableInfo.map(table => table.name).filter(Boolean)
    if (!reuse || !sameStyles) sheet.tabColor = colorOf(child(child(documentElement(xml.slice(0, 4_000).replace(/<sheetData[\s\S]*$/, '')), 'sheetPr'), 'tabColor'), theme)
    sheets.push(sheet)
  })
  const names: DefinedName[] = childrenOf(child(root, 'definedNames'), 'definedName').map(node => {
    const localSheetId = node.attrs.localSheetId !== undefined ? Number(node.attrs.localSheetId) : null
    return { name: node.attrs.name ?? '', localSheetId, scope: null, refersTo: toDisplay(node.text), hidden: node.attrs.hidden === '1' }
  })
  const externalBooks = new Map<string, string>()
  rels.filter(rel => rel.type === 'externalLink').forEach((rel, index) => {
    const target = readRels(parts, rel.path).find(item => item.type === 'externalLinkPath' || item.external)
    externalBooks.set(String(index + 1), target?.target ?? rel.path)
  })
  const vbaPath = rels.find(rel => rel.type === 'vbaProject')?.path ?? (parts.has('xl/vbaProject.bin') ? 'xl/vbaProject.bin' : null)
  let vba: VbaProject | null = null
  let vbaError: string | null = null
  if (vbaPath) {
    const bytes = parts.get(vbaPath)
    try { if (bytes instanceof Uint8Array) vba = previous?.vba && previous.parts.get(vbaPath) === bytes ? previous.vba : readVbaProject(bytes, vbaPath) }
    catch (error) { vbaError = error instanceof Error ? error.message : 'The macros could not be read.' }
  }
  const contentTypes = partText(parts, '[Content_Types].xml') ?? ''
  const workbook: Workbook = {
    fileName, parts, workbookPath, sheets, names, dxfs: styles.dxfs, sharedStrings, dateStyles: styles.dateStyles, percentStyles: styles.percentStyles, theme, xfs, baseFont,
    date1904: ['1', 'true'].includes(child(root, 'workbookPr')?.attrs.date1904 ?? ''), externalBooks, vba, vbaError,
    macroEnabled: /macroEnabled/i.test(contentTypes), hasCalcChain: rels.some(rel => rel.type === 'calcChain'), warnings,
  }
  for (const item of names) item.scope = sheetName(workbook, item.localSheetId)
  return workbook
}

export function openWorkbook(bytes: Uint8Array, fileName: string) {
  return readWorkbook(readParts(bytes), fileName)
}

export function getCell(sheet: Sheet, row: number, col: number) {
  return sheet.cells.get(`${row}:${col}`) ?? null
}

export function displayValue(workbook: Workbook, cell: Cell | null) {
  if (!cell || cell.value === null) return ''
  if (typeof cell.value === 'boolean') return cell.value ? 'TRUE' : 'FALSE'
  if (typeof cell.value === 'number') return formatValue(workbook, cell.value, cell.s)
  return cell.value
}

export function formatValue(workbook: Workbook, value: number, style: number) {
  const code = workbook.xfs[style]?.numFmt
  if (code) return formatNumber(value, code, workbook.date1904)
  if (workbook.dateStyles.has(style)) return formatNumber(value, 'yyyy-mm-dd', workbook.date1904)
  if (workbook.percentStyles.has(style)) return formatNumber(value, '0.00%', workbook.date1904)
  return formatNumber(value, 'General', workbook.date1904)
}

export function findSheet(workbook: Workbook, name: string) {
  const lower = name.toLowerCase()
  return workbook.sheets.find(sheet => sheet.name.toLowerCase() === lower) ?? null
}
