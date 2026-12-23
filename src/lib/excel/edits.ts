import { zipSync, strToU8 } from 'fflate'
import { patternKey, renameSheetInFormula, shiftFormula } from './formula'
import { spills, toDisplay, toStored } from './functions'
import { anchorOf, cellName, compressAreas, parseCell, parseSqref, sqrefText, type Area } from './refs'
import { applySplices, child, childrenOf, documentElement, escapeText, escapeXml, localName, openTag, parseXml, setAttr, type Splice, type XmlNode } from './xml'
import { findSheet, partText, readRels, readWorkbook, relsPath, type CfRule, type Parts, type Sheet, type Workbook } from './workbook'
import { writeVbaProject, type VbaChange } from './vba'

export type FormulaChange = { row: number; col: number; formula: string | null }

export const worksheetTail = ['dataValidations', 'hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst']
const workbookAfterNames = ['calcPr', 'oleSize', 'customWorkbookViews', 'pivotCaches', 'smartTagPr', 'smartTagTypes', 'webPublishing', 'fileRecoveryPr', 'webPublishObjects', 'extLst']
const workbookAfterCalc = workbookAfterNames.slice(1)
const stylesAfterDxfs = ['tableStyles', 'colors', 'extLst']

export function insertBefore(xml: string, root: XmlNode, followers: string[], text: string) {
  const follower = root.children.find(node => followers.includes(localName(node.name)))
  const at = follower ? follower.start : root.innerEnd
  return xml.slice(0, at) + text + xml.slice(at)
}

function cloneParts(parts: Parts) {
  return new Map(parts)
}

export function stripFormulaPrefix(formula: string) {
  return toStored(formula.trim().replace(/^=/, ''))
}

export function markRecalc(parts: Parts, workbook: Workbook) {
  let xml = partText(parts, workbook.workbookPath) ?? ''
  const root = documentElement(xml)
  const calc = child(root, 'calcPr')
  if (calc) {
    const tag = openTag(xml, calc)
    xml = xml.slice(0, calc.start) + setAttr(tag, 'fullCalcOnLoad', '1') + xml.slice(calc.start + tag.length)
  } else {
    xml = insertBefore(xml, root, workbookAfterCalc, '<calcPr fullCalcOnLoad="1"/>')
  }
  parts.set(workbook.workbookPath, xml)
  const rels = readRels(parts, workbook.workbookPath)
  const chain = rels.find(rel => rel.type === 'calcChain')
  if (!chain) return
  parts.delete(chain.path)
  const relXml = partText(parts, relsPath(workbook.workbookPath)) ?? ''
  parts.set(relsPath(workbook.workbookPath), relXml.replace(new RegExp(`<Relationship\\b[^>]*\\bId="${chain.id}"[^>]*/>`), ''))
  const types = partText(parts, '[Content_Types].xml') ?? ''
  parts.set('[Content_Types].xml', types.replace(new RegExp(`<Override\\b[^>]*PartName="/${chain.path.replace(/[.]/g, '\\.')}"[^>]*/>`), ''))
}

export function cellXml(node: XmlNode | null, ref: string, formula: string, dynamic: number | null = null) {
  const style = node?.attrs.s
  if (dynamic !== null && spills(formula)) return `<c r="${ref}"${style ? ` s="${escapeXml(style)}"` : ''} cm="${dynamic}"><f t="array" ref="${ref}">${escapeText(formula)}</f></c>`
  return `<c r="${ref}"${style ? ` s="${escapeXml(style)}"` : ''}><f>${escapeText(formula)}</f></c>`
}

const dynamicMetadata = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n<metadata xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:xda="http://schemas.microsoft.com/office/spreadsheetml/2017/dynamicarray"><metadataTypes count="1"><metadataType name="XLDAPR" minSupportedVersion="120000" copy="1" pasteAll="1" pasteValues="1" merge="1" splitFirst="1" rowColShift="1" clearFormats="1" clearComments="1" assign="1" coerce="1" cellMeta="1"/></metadataTypes><futureMetadata name="XLDAPR" count="1"><bk><extLst><ext uri="{bdbb8cdc-fa1e-496e-a857-3c3f30c029c3}"><xda:dynamicArrayProperties fDynamic="1" fCollapsed="0"/></ext></extLst></bk></futureMetadata><cellMetadata count="1"><bk><rc t="1" v="0"/></bk></cellMetadata></metadata>'

/** The cell-metadata index Excel uses to mark a spilling (dynamic array) formula, adding xl/metadata.xml when the file has none. Null when the file's metadata can't take one. */
export function ensureDynamicMetadata(parts: Parts, workbook: Workbook): number | null {
  const rels = readRels(parts, workbook.workbookPath)
  const existing = rels.find(rel => rel.type === 'sheetMetadata')
  if (existing) {
    const xml = partText(parts, existing.path) ?? ''
    const root = documentElement(xml)
    const types = childrenOf(child(root, 'metadataTypes'), 'metadataType')
    const typeIndex = types.findIndex(node => node.attrs.name === 'XLDAPR') + 1
    if (!typeIndex) return null
    const cellBlocks = childrenOf(child(root, 'cellMetadata'), 'bk')
    const blockIndex = cellBlocks.findIndex(bk => childrenOf(bk, 'rc').some(rc => Number(rc.attrs.t) === typeIndex)) + 1
    return blockIndex || null
  }
  parts.set('xl/metadata.xml', dynamicMetadata)
  const relsFile = relsPath(workbook.workbookPath)
  const relXml = partText(parts, relsFile) ?? ''
  const used = new Set([...relXml.matchAll(/Id="([^"]+)"/g)].map(match => match[1]))
  let id = 1
  while (used.has(`rId${id}`)) id++
  const target = workbook.workbookPath.startsWith('xl/') ? 'metadata.xml' : '/xl/metadata.xml'
  parts.set(relsFile, relXml.replace('</Relationships>', `<Relationship Id="rId${id}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/sheetMetadata" Target="${target}"/></Relationships>`))
  const types = partText(parts, '[Content_Types].xml') ?? ''
  if (!types.includes('/xl/metadata.xml')) parts.set('[Content_Types].xml', types.replace('</Types>', '<Override PartName="/xl/metadata.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheetMetadata+xml"/></Types>'))
  return 1
}

function withoutFormula(source: string, node: XmlNode) {
  const f = child(node, 'f')
  if (!f) return source.slice(node.start, node.end)
  let text = source.slice(node.start, f.start) + source.slice(f.end, node.end)
  if (!child(node, 'v')) text = text.replace(/\s+t="[^"]*"/, '')
  return text.replace(/\s+cm="[^"]*"/, '')
}

function explicitShared(source: string, node: XmlNode, formula: string) {
  const f = child(node, 'f')!
  return source.slice(node.start, f.start) + `<f>${escapeText(toStored(formula))}</f>` + source.slice(f.end, node.end)
}

export function setFormulas(workbook: Workbook, sheetName: string, changes: FormulaChange[]): Parts {
  const sheet = findSheet(workbook, sheetName)
  if (!sheet) throw new Error(`There is no sheet named ${sheetName}.`)
  const parts = cloneParts(workbook.parts)
  const xml = partText(parts, sheet.path) ?? ''
  const root = documentElement(xml)
  const data = child(root, 'sheetData')
  if (!data) throw new Error(`${sheetName} has no cell data.`)
  const wanted = new Map(changes.map(change => [`${change.row}:${change.col}`, change]))
  const dynamic = changes.some(change => change.formula !== null && spills(stripFormulaPrefix(change.formula))) ? ensureDynamicMetadata(parts, workbook) : null
  for (const change of changes) {
    const existing = sheet.cells.get(`${change.row}:${change.col}`)
    const inArray = sheet.formulaCells.find(cell => cell.arrayRef && cell !== existing && parseSqref(cell.arrayRef).some(area => change.row >= area.r1 && change.row <= area.r2 && change.col >= area.c1 && change.col <= area.c2))
    if (inArray) throw new Error(`${cellName(change.row, change.col)} is inside the array formula at ${inArray.ref}; edit that cell instead.`)
  }
  const touchedGroups = new Set<number>()
  for (const change of changes) {
    const cell = sheet.cells.get(`${change.row}:${change.col}`)
    if (cell?.sharedSi !== null && cell?.sharedSi !== undefined) touchedGroups.add(cell.sharedSi)
  }
  const splices: Splice[] = []
  const rowsSeen = new Map<number, XmlNode>()
  const handled = new Set<string>()
  for (const row of childrenOf(data, 'row')) {
    const rowNumber = Number(row.attrs.r)
    rowsSeen.set(rowNumber, row)
    for (const node of row.children) {
      if (localName(node.name) !== 'c') continue
      const position = parseCell(node.attrs.r ?? '')
      if (!position) continue
      const key = `${position.row}:${position.col}`
      const change = wanted.get(key)
      const model = sheet.cells.get(key)
      if (change) {
        handled.add(key)
        const text = change.formula === null ? withoutFormula(xml, node) : cellXml(node, node.attrs.r ?? cellName(position.row, position.col), stripFormulaPrefix(change.formula), dynamic)
        splices.push({ start: node.start, end: node.end, text })
        continue
      }
      if (model?.sharedSi !== null && model?.sharedSi !== undefined && touchedGroups.has(model.sharedSi) && model.formula !== null && child(node, 'f')) {
        splices.push({ start: node.start, end: node.end, text: explicitShared(xml, node, model.formula) })
      }
    }
  }
  const pendingByRow = new Map<number, FormulaChange[]>()
  for (const change of changes) {
    if (handled.has(`${change.row}:${change.col}`) || change.formula === null) continue
    { const list = pendingByRow.get(change.row); if (list) list.push(change); else pendingByRow.set(change.row, [change]) }
  }
  const newRows: { row: number; text: string }[] = []
  for (const [rowNumber, items] of pendingByRow) {
    items.sort((a, b) => a.col - b.col)
    const row = rowsSeen.get(rowNumber)
    if (!row) {
      newRows.push({ row: rowNumber, text: `<row r="${rowNumber}">${items.map(item => cellXml(null, cellName(item.row, item.col), stripFormulaPrefix(item.formula!), dynamic)).join('')}</row>` })
      continue
    }
    const cellNodes = row.children.filter(node => localName(node.name) === 'c')
    for (const item of items) {
      const after = cellNodes.find(node => (parseCell(node.attrs.r ?? '')?.col ?? 0) > item.col)
      const at = after ? after.start : row.innerStart === row.end ? row.end : row.innerEnd
      const text = cellXml(null, cellName(item.row, item.col), stripFormulaPrefix(item.formula!), dynamic)
      if (row.innerStart === row.end) {
        const tag = xml.slice(row.start, row.end)
        splices.push({ start: row.start, end: row.end, text: `${setAttr(tag.replace(/\/>$/, '>'), 'spans', null)}${text}</row>` })
      } else {
        splices.push({ start: at, end: at, text })
      }
    }
    if (row.innerStart !== row.end) {
      const tag = openTag(xml, row)
      if (/\sspans=/.test(tag)) splices.push({ start: row.start, end: row.start + tag.length, text: setAttr(tag, 'spans', null) })
    }
  }
  if (newRows.length) {
    newRows.sort((a, b) => a.row - b.row)
    const rows = childrenOf(data, 'row')
    for (const item of newRows) {
      const after = rows.find(node => Number(node.attrs.r) > item.row)
      const at = after ? after.start : data.innerStart === data.end ? -1 : data.innerEnd
      if (at < 0) splices.push({ start: data.start, end: data.end, text: `<sheetData>${newRows.map(row => row.text).join('')}</sheetData>` })
      else splices.push({ start: at, end: at, text: item.text })
      if (at < 0) break
    }
  }
  let next = applySplices(xml, splices)
  const dimension = child(documentElement(next), 'dimension')
  if (dimension) {
    const areas = parseSqref(dimension.attrs.ref ?? 'A1')
    const area = areas[0] ?? { r1: 1, c1: 1, r2: 1, c2: 1 }
    for (const change of changes) { area.r2 = Math.max(area.r2, change.row); area.c2 = Math.max(area.c2, change.col); area.r1 = Math.min(area.r1, change.row); area.c1 = Math.min(area.c1, change.col) }
    const tag = openTag(next, dimension)
    next = next.slice(0, dimension.start) + setAttr(tag, 'ref', sqrefText([area])) + next.slice(dimension.start + tag.length)
  }
  parts.set(sheet.path, next)
  markRecalc(parts, workbook)
  return parts
}

export function fillFormula(formula: string, from: { row: number; col: number }, area: Area): FormulaChange[] {
  const changes: FormulaChange[] = []
  for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) changes.push({ row, col, formula: shiftFormula(stripFormulaPrefix(formula), row - from.row, col - from.col) })
  return changes
}

export function rewriteElements(xml: string, names: string[], transform: (text: string) => string) {
  let output = xml
  for (const name of names) {
    const escaped = name.replace(/[.:]/g, '\\$&')
    output = output.replace(new RegExp(`(<${escaped}(?:\\s[^>]*)?>)([\\s\\S]*?)(</${escaped}>)`, 'g'), (whole, open: string, inner: string, close: string) => {
      const text = parseXml(`<x>${inner}</x>`).children[0]?.text ?? inner
      const next = transform(text)
      return next === text ? whole : `${open}${escapeText(next)}${close}`
    })
  }
  return output
}

export const formulaElements = ['f', 'formula', 'formula1', 'formula2', 'xm:f', 'x14:formula1', 'x14:formula2']

export function validSheetName(name: string, workbook: Workbook, current?: string) {
  if (!name.trim()) return 'A sheet name can’t be blank.'
  if (name.length > 31) return 'A sheet name can be up to 31 characters.'
  if (/[[\]:*?/\\]/.test(name)) return 'A sheet name can’t contain [ ] : * ? / or \\.'
  if (/^'|'$/.test(name)) return 'A sheet name can’t start or end with an apostrophe.'
  if (name.toLowerCase() === 'history') return '“History” is reserved by Excel.'
  if (workbook.sheets.some(sheet => sheet.name.toLowerCase() === name.toLowerCase() && sheet.name !== current)) return 'Another sheet already has that name.'
  return null
}

export function renameSheet(workbook: Workbook, from: string, to: string): Parts {
  const problem = validSheetName(to, workbook, from)
  if (problem) throw new Error(problem)
  const sheet = findSheet(workbook, from)
  if (!sheet) throw new Error(`There is no sheet named ${from}.`)
  const parts = cloneParts(workbook.parts)
  const rename = (formula: string) => renameSheetInFormula(formula, sheet.name, to)
  for (const [path, value] of parts) {
    if (typeof value !== 'string') continue
    let next = value
    if (/^xl\/worksheets\/[^/]+\.xml$/.test(path)) {
      next = rewriteElements(next, formulaElements, rename)
      next = next.replace(/(<hyperlink\b[^>]*\blocation=")([^"]*)(")/g, (_, a: string, location: string, b: string) => `${a}${escapeXml(rename(location.replace(/&apos;/g, "'").replace(/&amp;/g, '&')))}${b}`)
    } else if (path === workbook.workbookPath) {
      next = rewriteElements(next, ['definedName'], rename)
      next = next.replace(/(<sheet\b[^>]*\bname=")([^"]*)(")/g, (whole, a: string, name: string, b: string) => name.replace(/&amp;/g, '&').replace(/&apos;/g, "'") === sheet.name ? `${a}${escapeXml(to)}${b}` : whole)
    } else if (/^xl\/charts\/[^/]+\.xml$/.test(path) || /^xl\/chartsheets\//.test(path)) {
      next = rewriteElements(next, ['c:f', 'cx:f'], rename)
    } else if (/^xl\/pivotCache\/pivotCacheDefinition\d*\.xml$/.test(path)) {
      next = next.replace(/(<worksheetSource\b[^>]*\bsheet=")([^"]*)(")/g, (whole, a: string, name: string, b: string) => name === sheet.name ? `${a}${escapeXml(to)}${b}` : whole)
    } else if (path === 'docProps/app.xml') {
      next = next.replace(/(<vt:lpstr>)([^<]*)(<\/vt:lpstr>)/g, (whole, a: string, name: string, b: string) => name === escapeText(sheet.name) ? `${a}${escapeText(to)}${b}` : whole)
    }
    if (next !== value) parts.set(path, next)
  }
  return parts
}

export type ReplaceOptions = { find: string; replace: string; regex: boolean; matchCase: boolean; sheets: string[] | null; cells: boolean; rules: boolean; validations: boolean; names: boolean }
export type ReplaceHit = { where: 'cell' | 'rule' | 'validation' | 'name'; sheet: string | null; at: string; before: string; after: string }

export function replacer(options: ReplaceOptions) {
  if (!options.find) return null
  const source = options.regex ? options.find : options.find.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  let pattern: RegExp
  try { pattern = new RegExp(source, options.matchCase ? 'g' : 'gi') } catch { return null }
  const replacement = options.regex ? options.replace : options.replace.replace(/\$/g, '$$$$')
  return (text: string) => text.replace(pattern, replacement)
}

function storedReplacer(options: ReplaceOptions) {
  const transform = replacer(options)
  if (!transform) return null
  return (stored: string) => {
    const shown = toDisplay(stored)
    const next = transform(shown)
    return next === shown ? stored : toStored(next)
  }
}

export function previewReplace(workbook: Workbook, options: ReplaceOptions, limit = 2_000): ReplaceHit[] {
  const transform = replacer(options)
  if (!transform) return []
  const hits: ReplaceHit[] = []
  const inScope = (sheet: Sheet) => !options.sheets || options.sheets.includes(sheet.name)
  for (const sheet of workbook.sheets.filter(inScope)) {
    if (options.cells) for (const cell of sheet.formulaCells) {
      if (cell.formula === null) continue
      const after = transform(cell.formula)
      if (after !== cell.formula) hits.push({ where: 'cell', sheet: sheet.name, at: cell.ref, before: cell.formula, after })
      if (hits.length >= limit) return hits
    }
    if (options.rules) for (const rule of sheet.cf) rule.formulas.forEach(formula => { const after = transform(formula); if (after !== formula) hits.push({ where: 'rule', sheet: sheet.name, at: rule.sqref, before: formula, after }) })
    if (options.validations) for (const validation of sheet.validations) validation.formulas.forEach(formula => { const after = transform(formula); if (after !== formula) hits.push({ where: 'validation', sheet: sheet.name, at: validation.sqref, before: formula, after }) })
  }
  if (options.names) for (const name of workbook.names) {
    if (name.scope && options.sheets && !options.sheets.includes(name.scope)) continue
    const after = transform(name.refersTo)
    if (after !== name.refersTo) hits.push({ where: 'name', sheet: name.scope, at: name.name, before: name.refersTo, after })
  }
  return hits
}

export function applyReplace(workbook: Workbook, options: ReplaceOptions): Parts {
  const transform = replacer(options)
  const rawTransform = storedReplacer(options)!
  if (!transform) throw new Error('That search pattern is not valid.')
  let current = workbook
  for (const sheet of workbook.sheets) {
    if (options.sheets && !options.sheets.includes(sheet.name)) continue
    const changes = options.cells ? sheet.formulaCells.filter(cell => cell.formula !== null && transform(cell.formula) !== cell.formula).map(cell => ({ row: cell.row, col: cell.col, formula: transform(cell.formula!) })) : []
    if (changes.length) current = readWorkbook(setFormulas(current, sheet.name, changes), current.fileName, current)
    const target = findSheet(current, sheet.name)!
    let xml = partText(current.parts, target.path) ?? ''
    const before = xml
    if (options.rules) xml = xml.replace(/<conditionalFormatting\b[\s\S]*?<\/conditionalFormatting>/g, block => rewriteElements(block, ['formula'], rawTransform))
    if (options.validations) xml = xml.replace(/<dataValidations\b[\s\S]*?<\/dataValidations>/g, block => rewriteElements(block, ['formula1', 'formula2'], rawTransform))
    if (xml !== before) { const parts = cloneParts(current.parts); parts.set(target.path, xml); current = readWorkbook(parts, current.fileName, current) }
  }
  if (options.names) {
    const parts = cloneParts(current.parts)
    const xml = partText(parts, current.workbookPath) ?? ''
    const next = xml.replace(/<definedName\b([^>]*)>([\s\S]*?)<\/definedName>/g, (whole, attrs: string) => {
      const scope = /localSheetId="(\d+)"/.exec(attrs)
      const scopeName = scope ? current.sheets[Number(scope[1])]?.name : null
      if (options.sheets && scopeName && !options.sheets.includes(scopeName)) return whole
      return rewriteElements(whole, ['definedName'], rawTransform)
    })
    if (next !== xml) { parts.set(current.workbookPath, next); current = readWorkbook(parts, current.fileName, current) }
  }
  return current.parts
}

export type RuleStyle = { fill?: string | null; font?: string | null; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean }
export type RuleInput = { sqref: string; type: 'expression' | 'cellIs' | 'containsText' | 'notContainsText' | 'beginsWith' | 'endsWith' | 'containsBlanks' | 'notContainsBlanks' | 'containsErrors' | 'notContainsErrors' | 'duplicateValues' | 'uniqueValues'; operator?: string | null; formulas: string[]; text?: string | null; stopIfTrue?: boolean; style: RuleStyle }

const hexArgb = (hex: string) => `FF${hex.replace('#', '').toUpperCase().padStart(6, '0').slice(-6)}`

function dxfXml(style: RuleStyle) {
  const font = [style.bold ? '<b/>' : '', style.italic ? '<i/>' : '', style.strike ? '<strike/>' : '', style.underline ? '<u/>' : '', style.font ? `<color rgb="${hexArgb(style.font)}"/>` : ''].join('')
  const fill = style.fill ? `<fill><patternFill patternType="solid"><fgColor rgb="${hexArgb(style.fill)}"/><bgColor rgb="${hexArgb(style.fill)}"/></patternFill></fill>` : ''
  return `<dxf>${font ? `<font>${font}</font>` : ''}${fill}</dxf>`
}

export function addDxf(parts: Parts, workbook: Workbook, style: RuleStyle) {
  const stylesPath = readRels(parts, workbook.workbookPath).find(rel => rel.type === 'styles')?.path
  if (!stylesPath) throw new Error('This workbook has no style sheet to hold a new format.')
  const xml = partText(parts, stylesPath) ?? ''
  const root = documentElement(xml)
  const dxfs = child(root, 'dxfs')
  const entry = dxfXml(style)
  if (dxfs) {
    const count = childrenOf(dxfs, 'dxf').length
    const tag = openTag(xml, dxfs)
    const body = dxfs.innerStart === dxfs.end ? '' : xml.slice(dxfs.innerStart, dxfs.innerEnd)
    const open = setAttr(tag.replace(/\/>$/, '>'), 'count', String(count + 1))
    parts.set(stylesPath, xml.slice(0, dxfs.start) + `${open}${body}${entry}</dxfs>` + xml.slice(dxfs.end))
    return count
  }
  parts.set(stylesPath, insertBefore(xml, root, stylesAfterDxfs, `<dxfs count="1">${entry}</dxfs>`))
  return 0
}

export type RuleEdit = { sqref?: string; formulas?: string[]; operator?: string | null; stopIfTrue?: boolean; style?: RuleStyle; text?: string | null; priority?: number }

function ruleXml(rule: CfRule & { attrs: Record<string, string> }) {
  const parsed = parseXml(rule.raw).children[0]
  const rest = parsed ? parsed.children.filter(node => localName(node.name) !== 'formula').map(node => rule.raw.slice(node.start, node.end)).join('') : ''
  const order = ['type', 'dxfId', 'priority', 'stopIfTrue', 'aboveAverage', 'percent', 'bottom', 'operator', 'text', 'timePeriod', 'rank', 'stdDev', 'equalAverage']
  const keys = [...order.filter(key => key in rule.attrs), ...Object.keys(rule.attrs).filter(key => !order.includes(key))]
  const attrs = keys.map(key => ` ${key}="${escapeXml(rule.attrs[key])}"`).join('')
  return `<cfRule${attrs}>${rule.formulas.map(formula => `<formula>${escapeText(stripFormulaPrefix(formula))}</formula>`).join('')}${rest}</cfRule>`
}

function writeRules(parts: Parts, sheet: Sheet, rules: CfRule[]) {
  const xml = partText(parts, sheet.path) ?? ''
  const root = documentElement(xml)
  const blocks = childrenOf(root, 'conditionalFormatting')
  const pivotSqrefs = new Set(blocks.filter(block => block.attrs.pivot === '1').map(block => block.attrs.sqref))
  const ordered = [...rules].sort((a, b) => a.priority - b.priority)
  const groups = new Map<string, CfRule[]>()
  for (const rule of ordered) { const list = groups.get(rule.sqref); if (list) list.push(rule); else groups.set(rule.sqref, [rule]) }
  const text = [...groups].map(([sqref, items]) => `<conditionalFormatting${pivotSqrefs.has(sqref) ? ' pivot="1"' : ''} sqref="${escapeXml(sqref)}">${items.map(ruleXml).join('')}</conditionalFormatting>`).join('')
  let next: string
  if (blocks.length) {
    const splices: Splice[] = blocks.map((block, index) => ({ start: block.start, end: block.end, text: index === 0 ? text : '' }))
    next = applySplices(xml, splices)
  } else {
    next = insertBefore(xml, root, worksheetTail, text)
  }
  parts.set(sheet.path, next)
}

export function writeRuleList(parts: Parts, sheet: Sheet, rules: CfRule[]) {
  writeRules(parts, sheet, renumber(rules))
}

export function readWorkbookFrom(parts: Parts, previous: Workbook) {
  return readWorkbook(parts, previous.fileName, previous)
}

function renumber(rules: CfRule[]) {
  const sorted = [...rules].sort((a, b) => a.priority - b.priority)
  sorted.forEach((rule, index) => { rule.priority = index + 1; rule.attrs = { ...rule.attrs, priority: String(index + 1) } })
  return sorted
}

function editableRules(sheet: Sheet) {
  return sheet.cf.map(rule => ({ ...rule, attrs: { ...rule.attrs }, formulas: [...rule.formulas] }))
}

export function updateRule(workbook: Workbook, id: string, edit: RuleEdit): Parts {
  const sheet = workbook.sheets.find(item => item.cf.some(rule => rule.id === id))
  if (!sheet) throw new Error('That rule no longer exists.')
  const parts = cloneParts(workbook.parts)
  const rules = editableRules(sheet)
  const rule = rules.find(item => item.id === id)!
  if (edit.sqref !== undefined) {
    const areas = parseSqref(edit.sqref)
    if (!areas.length) throw new Error('Enter the cells the rule applies to, like A2:D50.')
    const before = anchorOf(rule.areas), after = anchorOf(areas)
    rule.formulas = rule.formulas.map(formula => shiftFormula(formula, after.row - before.row, after.col - before.col))
    rule.sqref = sqrefText(areas)
  }
  if (edit.formulas) rule.formulas = edit.formulas.map(stripFormulaPrefix)
  if (edit.operator !== undefined) { if (edit.operator) rule.attrs.operator = edit.operator; else delete rule.attrs.operator }
  if (edit.text !== undefined) { if (edit.text) rule.attrs.text = edit.text; else delete rule.attrs.text }
  if (edit.stopIfTrue !== undefined) { if (edit.stopIfTrue) rule.attrs.stopIfTrue = '1'; else delete rule.attrs.stopIfTrue }
  if (edit.priority !== undefined) rule.priority = edit.priority
  if (edit.style) rule.attrs.dxfId = String(addDxf(parts, workbook, edit.style))
  writeRules(parts, sheet, renumber(rules))
  return parts
}

export function moveRule(workbook: Workbook, id: string, direction: -1 | 1): Parts {
  const sheet = workbook.sheets.find(item => item.cf.some(rule => rule.id === id))
  if (!sheet) throw new Error('That rule no longer exists.')
  const parts = cloneParts(workbook.parts)
  const rules = renumber(editableRules(sheet))
  const index = rules.findIndex(rule => rule.id === id)
  const other = rules[index + direction]
  if (!other) return workbook.parts
  const swap = rules[index].priority
  rules[index].priority = other.priority
  other.priority = swap
  writeRules(parts, sheet, renumber(rules))
  return parts
}

export function deleteRules(workbook: Workbook, ids: string[]): Parts {
  const parts = cloneParts(workbook.parts)
  for (const sheet of workbook.sheets) {
    if (!sheet.cf.some(rule => ids.includes(rule.id))) continue
    writeRules(parts, sheet, renumber(editableRules(sheet).filter(rule => !ids.includes(rule.id))))
  }
  return parts
}

export function addRule(workbook: Workbook, sheetName: string, input: RuleInput, first = true): Parts {
  const sheet = findSheet(workbook, sheetName)
  if (!sheet) throw new Error(`There is no sheet named ${sheetName}.`)
  const areas = parseSqref(input.sqref)
  if (!areas.length) throw new Error('Enter the cells the rule applies to, like A2:D50.')
  const parts = cloneParts(workbook.parts)
  const dxfId = addDxf(parts, workbook, input.style)
  const attrs: Record<string, string> = { type: input.type, dxfId: String(dxfId), priority: '0' }
  if (input.operator && input.type === 'cellIs') attrs.operator = input.operator
  if (input.text) attrs.text = input.text
  if (['containsText', 'notContainsText', 'beginsWith', 'endsWith'].includes(input.type)) attrs.operator = input.type === 'notContainsText' ? 'notContains' : input.type === 'containsText' ? 'containsText' : input.type
  if (input.stopIfTrue) attrs.stopIfTrue = '1'
  const rules = editableRules(sheet)
  const priority = first ? 0 : Math.max(0, ...rules.map(rule => rule.priority)) + 1
  rules.push({ id: 'new', sheet: sheet.name, block: -1, index: 0, sqref: sqrefText(areas), areas, type: input.type, operator: input.operator ?? null, priority, dxfId, stopIfTrue: Boolean(input.stopIfTrue), formulas: input.formulas.map(stripFormulaPrefix).filter(Boolean), text: input.text ?? null, attrs, hasExt: false, raw: '<cfRule/>' })
  writeRules(parts, sheet, renumber(rules))
  return parts
}

export const mergeableTypes = new Set(['cellIs', 'expression', 'containsText', 'notContainsText', 'beginsWith', 'endsWith', 'containsBlanks', 'notContainsBlanks', 'containsErrors', 'notContainsErrors', 'timePeriod'])

export type MergeGroup = { sheet: string; ids: string[]; sqref: string; formulas: string[]; type: string; priority: number; before: number }

function ruleShape(rule: CfRule) {
  const anchor = anchorOf(rule.areas)
  const { priority, ...attrs } = rule.attrs
  void priority
  const relative = rule.formulas.map(formula => patternKey(formula, anchor.row, anchor.col))
  const inner = parseXml(rule.raw).children[0]
  const rest = inner ? inner.children.filter(node => localName(node.name) !== 'formula').map(node => rule.raw.slice(node.start, node.end)).join('') : ''
  return JSON.stringify([attrs, relative, rest])
}

export function planMerges(workbook: Workbook, sheetName?: string): MergeGroup[] {
  const groups: MergeGroup[] = []
  for (const sheet of workbook.sheets) {
    if (sheetName && sheet.name !== sheetName) continue
    const buckets = new Map<string, CfRule[]>()
    for (const rule of sheet.cf) {
      if (!mergeableTypes.has(rule.type) || rule.hasExt || !rule.areas.length) continue
      const key = ruleShape(rule)
      { const list = buckets.get(key); if (list) list.push(rule); else buckets.set(key, [rule]) }
    }
    for (const rules of buckets.values()) {
      if (rules.length < 2) continue
      const areas = compressAreas(rules.flatMap(rule => rule.areas))
      const first = rules[0]
      const anchor = anchorOf(first.areas), target = anchorOf(areas)
      groups.push({
        sheet: sheet.name, ids: rules.map(rule => rule.id), sqref: sqrefText(areas), type: first.type,
        formulas: first.formulas.map(formula => shiftFormula(formula, target.row - anchor.row, target.col - anchor.col)),
        priority: Math.min(...rules.map(rule => rule.priority)), before: rules.length,
      })
    }
  }
  return groups
}

export function applyMerges(workbook: Workbook, groups: MergeGroup[]): Parts {
  const parts = cloneParts(workbook.parts)
  for (const sheet of workbook.sheets) {
    const mine = groups.filter(group => group.sheet === sheet.name)
    if (!mine.length) continue
    const drop = new Set(mine.flatMap(group => group.ids.slice(1)))
    const rules = editableRules(sheet).filter(rule => !drop.has(rule.id))
    for (const group of mine) {
      const keep = rules.find(rule => rule.id === group.ids[0])
      if (!keep) continue
      keep.sqref = group.sqref
      keep.areas = parseSqref(group.sqref)
      keep.formulas = group.formulas
      keep.priority = group.priority
    }
    writeRules(parts, sheet, renumber(rules))
  }
  return parts
}

export type NameInput = { name: string; scope: string | null; refersTo: string; hidden?: boolean }

export function validName(name: string) {
  if (!/^[A-Za-z_\\\u00C0-\uFFFF][A-Za-z0-9_.\\\u00C0-\uFFFF]{0,254}$/.test(name)) return 'A name starts with a letter, _ or \\ and uses letters, numbers, _ and . only.'
  if (/^[A-Za-z]{1,3}\d+$/.test(name) || /^R\d*C?\d*$/i.test(name) || /^C\d*$/i.test(name)) return 'A name can’t look like a cell reference.'
  return null
}

export function setNames(workbook: Workbook, edits: { remove?: { name: string; scope: string | null }[]; upsert?: NameInput[] }): Parts {
  for (const item of edits.upsert ?? []) {
    if (item.name.startsWith('_xlnm.')) continue
    const problem = validName(item.name)
    if (problem) throw new Error(problem)
  }
  const parts = cloneParts(workbook.parts)
  const xml = partText(parts, workbook.workbookPath) ?? ''
  const root = documentElement(xml)
  const block = child(root, 'definedNames')
  const existing = childrenOf(block, 'definedName').map(node => ({ node, raw: xml.slice(node.start, node.end), name: node.attrs.name ?? '', localSheetId: node.attrs.localSheetId !== undefined ? Number(node.attrs.localSheetId) : null }))
  const scopeId = (scope: string | null) => scope === null ? null : workbook.sheets.find(sheet => sheet.name === scope)?.index ?? null
  const same = (a: { name: string; localSheetId: number | null }, name: string, scope: string | null) => a.name.toLowerCase() === name.toLowerCase() && a.localSheetId === scopeId(scope)
  let entries = existing.filter(entry => !(edits.remove ?? []).some(item => same(entry, item.name, item.scope))).map(entry => ({ ...entry, text: entry.raw }))
  for (const item of edits.upsert ?? []) {
    const id = scopeId(item.scope)
    const text = `<definedName name="${escapeXml(item.name)}"${id !== null ? ` localSheetId="${id}"` : ''}${item.hidden ? ' hidden="1"' : ''}>${escapeText(stripFormulaPrefix(item.refersTo))}</definedName>`
    const index = entries.findIndex(entry => same(entry, item.name, item.scope))
    if (index >= 0) entries[index] = { ...entries[index], text }
    else entries = [...entries, { node: root, raw: '', name: item.name, localSheetId: id, text }]
  }
  entries.sort((a, b) => a.name.toLowerCase().localeCompare(b.name.toLowerCase()) || (a.localSheetId ?? -1) - (b.localSheetId ?? -1))
  const body = entries.length ? `<definedNames>${entries.map(entry => entry.text).join('')}</definedNames>` : ''
  const next = block ? xml.slice(0, block.start) + body + xml.slice(block.end) : insertBefore(xml, root, workbookAfterNames, body)
  parts.set(workbook.workbookPath, next)
  return parts
}

export function setVba(workbook: Workbook, changes: VbaChange[]): Parts {
  if (!workbook.vba) throw new Error('This workbook has no macros. Open an .xlsm file that already has a macro project.')
  const parts = cloneParts(workbook.parts)
  parts.set(workbook.vba.path, writeVbaProject(workbook.vba, changes))
  return parts
}

export function saveWorkbook(parts: Parts) {
  const files: Record<string, Uint8Array> = {}
  const ordered = [...parts.keys()].sort((a, b) => (a === '[Content_Types].xml' ? -1 : b === '[Content_Types].xml' ? 1 : 0))
  for (const name of ordered) {
    const value = parts.get(name)!
    files[name] = typeof value === 'string' ? strToU8(value) : value
  }
  return zipSync(files, { level: 6 })
}
