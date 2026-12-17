import { isBrokenRef, isNameRef, joinTokens, refText, sheetPrefix, shiftFormula, tokenize, type RefPart, type RefToken } from './formula'
import { toDisplay, toStored } from './functions'
import { MAX_COL, MAX_ROW, areaName, cellName, overlaps, parseArea, parseCell, parseSqref, sqrefText, type Area } from './refs'
import { applySplices, child, childrenOf, documentElement, escapeText, escapeXml, localName, openTag, parseXml, setAttr, type Splice, type XmlNode } from './xml'
import { findSheet, partText, readRels, relsPath, type Parts, type Sheet, type Workbook } from './workbook'
import { formulaElements, markRecalc, rewriteElements } from './edits'
import { writeVbaProject } from './vba'

export type Axis = 'rows' | 'cols'
export type StructureOp = { sheet: string; axis: Axis; kind: 'insert' | 'delete'; at: number; count: number }

const limit = (axis: Axis) => axis === 'rows' ? MAX_ROW : MAX_COL

export function mapPosition(position: number, op: StructureOp): number | null {
  if (op.kind === 'insert') return position >= op.at ? Math.min(limit(op.axis), position + op.count) : position
  const end = op.at + op.count - 1
  if (position < op.at) return position
  if (position > end) return position - op.count
  return null
}

function mapSpan(start: number, end: number, op: StructureOp): [number, number] | null {
  if (op.kind === 'insert') return [start >= op.at ? start + op.count : start, end >= op.at ? Math.min(limit(op.axis), end + op.count) : end]
  const last = op.at + op.count - 1
  if (start >= op.at && end <= last) return null
  const newStart = start < op.at ? start : start > last ? start - op.count : op.at
  const newEnd = end < op.at ? end : end > last ? end - op.count : op.at - 1
  return newEnd < newStart ? null : [newStart, newEnd]
}

export function mapArea(area: Area, op: StructureOp): Area | null {
  if (op.axis === 'rows') {
    if (area.r1 === 1 && area.r2 === MAX_ROW) return area
    const span = mapSpan(area.r1, area.r2, op)
    return span ? { ...area, r1: span[0], r2: span[1] } : null
  }
  if (area.c1 === 1 && area.c2 === MAX_COL) return area
  const span = mapSpan(area.c1, area.c2, op)
  return span ? { ...area, c1: span[0], c2: span[1] } : null
}

export function mapSqref(sqref: string, op: StructureOp) {
  return sqrefText(parseSqref(sqref).map(area => mapArea(area, op)).filter((area): area is Area => Boolean(area)))
}

const sameSheet = (a: string, b: string) => a.toLowerCase() === b.toLowerCase()

function refTargets(token: RefToken, host: string, target: string, order: string[]) {
  if (token.book) return false
  if (!token.sheets.length) return sameSheet(host, target)
  if (token.sheets.length === 1) return sameSheet(token.sheets[0], target)
  const a = order.findIndex(name => sameSheet(name, token.sheets[0])), b = order.findIndex(name => sameSheet(name, token.sheets[1])), t = order.findIndex(name => sameSheet(name, target))
  return t >= Math.min(a, b) && t <= Math.max(a, b)
}

/** Moves every reference to the op's sheet the way Excel does when rows or columns are inserted or deleted; references to deleted cells become #REF!. */
export function shiftStructure(formula: string, host: string, op: StructureOp, order: string[]) {
  const tokens = tokenize(formula)
  let changed = false
  for (const token of tokens) {
    if (token.type !== 'ref' || isNameRef(token) || isBrokenRef(token) || !refTargets(token, host, op.sheet, order)) continue
    if ((op.axis === 'rows' && token.kind === 'cols') || (op.axis === 'cols' && token.kind === 'rows')) continue
    const key = op.axis === 'rows' ? 'row' : 'col'
    const span = mapSpan(Math.min(token.a[key], token.b[key]), Math.max(token.a[key], token.b[key]), op)
    if (!span) { token.text = `${sheetPrefix(token)}#REF!`; changed = true; continue }
    const before = [token.a[key], token.b[key]]
    const forward = token.a[key] <= token.b[key]
    const a: RefPart = { ...token.a, [key]: forward ? span[0] : span[1] }
    const b: RefPart = { ...token.b, [key]: forward ? span[1] : span[0] }
    if (token.kind === 'cell' && span[0] !== span[1]) continue
    if (a[key] === before[0] && b[key] === before[1]) continue
    token.a = a
    token.b = token.kind === 'cell' ? a : b
    token.text = refText(token)
    changed = true
  }
  return changed ? joinTokens(tokens) : formula
}

export function breakSheetRefs(formula: string, deleted: string) {
  const tokens = tokenize(formula)
  let changed = false
  for (const token of tokens) {
    if (token.type !== 'ref' || token.book || !token.sheets.some(sheet => sameSheet(sheet, deleted))) continue
    token.text = '#REF!'
    changed = true
  }
  return changed ? joinTokens(tokens) : formula
}

const storedShift = (host: string, op: StructureOp, order: string[]) => (stored: string) => {
  const next = shiftStructure(toDisplay(stored), host, op, order)
  return next === toDisplay(stored) ? stored : toStored(next)
}

function setTagAttr(xml: string, node: XmlNode, name: string, value: string | null): Splice {
  const tag = openTag(xml, node)
  return { start: node.start, end: node.start + tag.length, text: setAttr(tag, name, value) }
}

function unshare(xml: string, sheet: Sheet) {
  if (!/t="shared"/.test(xml)) return xml
  const root = documentElement(xml)
  const splices: Splice[] = []
  for (const row of childrenOf(child(root, 'sheetData'), 'row')) for (const node of row.children) {
    if (localName(node.name) !== 'c') continue
    const f = child(node, 'f')
    if (!f || f.attrs.t !== 'shared') continue
    const position = parseCell(node.attrs.r ?? '')
    const formula = position ? sheet.cells.get(`${position.row}:${position.col}`)?.formula : null
    if (formula === null || formula === undefined) continue
    splices.push({ start: f.start, end: f.end, text: `<f>${escapeText(toStored(formula))}</f>` })
  }
  return applySplices(xml, splices)
}

function preimage(position: number, op: StructureOp) {
  if (op.kind === 'insert') return position >= op.at + op.count ? position - op.count : position
  return position >= op.at ? position + op.count : position
}

/** When a delete removes a rule's or drop-down's top-left cell, its relative references are first re-expressed from the cell that becomes the new top-left, so the structural shift keeps them pointing at the same cells. */
function rebaseAnchored(xml: string, op: StructureOp) {
  const rebase = (block: string, sqref: string, tags: string[]) => {
    const areas = parseSqref(sqref)
    if (!areas.length) return block
    const mapped = areas.map(area => mapArea(area, op)).filter((area): area is Area => Boolean(area))
    if (!mapped.length) return block
    const old = { row: areas[0].r1, col: areas[0].c1 }
    const next = { row: op.axis === 'rows' ? preimage(mapped[0].r1, op) : mapped[0].r1, col: op.axis === 'cols' ? preimage(mapped[0].c1, op) : mapped[0].c1 }
    if (op.axis === 'rows') next.col = old.col
    else next.row = old.row
    if (next.row === old.row && next.col === old.col) return block
    return rewriteElements(block, tags, stored => toStored(shiftFormula(toDisplay(stored), next.row - old.row, next.col - old.col)))
  }
  return xml
    .replace(/<conditionalFormatting\b[^>]*\bsqref="([^"]*)"[^>]*>[\s\S]*?<\/conditionalFormatting>/g, (block, sqref: string) => rebase(block, sqref, ['formula']))
    .replace(/<dataValidation\b[^>]*\bsqref="([^"]*)"[^>]*>[\s\S]*?<\/dataValidation>/g, (block, sqref: string) => rebase(block, sqref, ['formula1', 'formula2']))
}

function shiftZeroBased(value: string, op: StructureOp) {
  const position = Number(value) + 1
  const mapped = mapPosition(position, op)
  return String((mapped ?? op.at) - 1)
}

function shiftSheetBody(xml: string, op: StructureOp) {
  const root = documentElement(xml)
  const splices: Splice[] = []
  const data = child(root, 'sheetData')
  for (const row of childrenOf(data, 'row')) {
    const rowNumber = Number(row.attrs.r)
    if (op.axis === 'rows') {
      const mapped = mapPosition(rowNumber, op)
      if (mapped === null) { splices.push({ start: row.start, end: row.end, text: '' }); continue }
      if (mapped !== rowNumber) splices.push(setTagAttr(xml, row, 'r', String(mapped)))
    } else if (row.attrs.spans) splices.push(setTagAttr(xml, row, 'spans', null))
    for (const node of row.children) {
      if (localName(node.name) !== 'c') continue
      const position = parseCell(node.attrs.r ?? '')
      if (!position) continue
      const mappedRow = op.axis === 'rows' ? mapPosition(position.row, op) : position.row
      const mappedCol = op.axis === 'cols' ? mapPosition(position.col, op) : position.col
      if (mappedRow === null || mappedCol === null) { splices.push({ start: node.start, end: node.end, text: '' }); continue }
      const f = child(node, 'f')
      if (f?.attrs.ref) {
        const area = mapArea(parseArea(f.attrs.ref) ?? { r1: position.row, c1: position.col, r2: position.row, c2: position.col }, op)
        const fTag = openTag(xml, f)
        splices.push({ start: f.start, end: f.start + fTag.length, text: setAttr(fTag, 'ref', area ? areaName(area) : cellName(mappedRow, mappedCol)) })
      }
      if (mappedRow !== position.row || mappedCol !== position.col) splices.push(setTagAttr(xml, node, 'r', cellName(mappedRow, mappedCol)))
    }
  }
  const sqrefAttr = (node: XmlNode, attr: string, removeWhenEmpty: boolean) => {
    const value = node.attrs[attr]
    if (value === undefined) return
    const next = mapSqref(value, op)
    if (!next && removeWhenEmpty) splices.push({ start: node.start, end: node.end, text: '' })
    else if (next !== value) splices.push(setTagAttr(xml, node, attr, next || 'A1'))
  }
  const dimension = child(root, 'dimension')
  if (dimension) sqrefAttr(dimension, 'ref', false)
  for (const view of childrenOf(child(root, 'sheetViews'), 'sheetView')) {
    for (const selection of childrenOf(view, 'selection')) {
      const active = selection.attrs.activeCell ? mapArea(parseArea(selection.attrs.activeCell) ?? { r1: 1, c1: 1, r2: 1, c2: 1 }, op) : null
      const tag = openTag(xml, selection)
      let next = tag
      if (selection.attrs.activeCell) next = setAttr(next, 'activeCell', active ? cellName(active.r1, active.c1) : 'A1')
      if (selection.attrs.sqref) next = setAttr(next, 'sqref', mapSqref(selection.attrs.sqref, op) || 'A1')
      if (next !== tag) splices.push({ start: selection.start, end: selection.start + tag.length, text: next })
    }
    const pane = child(view, 'pane')
    if (pane?.attrs.topLeftCell) sqrefAttr(pane, 'topLeftCell', false)
  }
  if (op.axis === 'cols') {
    const cols = child(root, 'cols')
    for (const col of childrenOf(cols, 'col')) {
      const span = mapSpan(Number(col.attrs.min), Number(col.attrs.max), op)
      if (!span) { splices.push({ start: col.start, end: col.end, text: '' }); continue }
      let tag = openTag(xml, col)
      tag = setAttr(setAttr(tag, 'min', String(span[0])), 'max', String(span[1]))
      splices.push({ start: col.start, end: col.start + openTag(xml, col).length, text: tag })
    }
  }
  const merges = child(root, 'mergeCells')
  if (merges) {
    let kept = 0
    for (const merge of childrenOf(merges, 'mergeCell')) {
      const area = parseArea(merge.attrs.ref ?? '')
      const mapped = area ? mapArea(area, op) : null
      if (!mapped || (mapped.r1 === mapped.r2 && mapped.c1 === mapped.c2)) { splices.push({ start: merge.start, end: merge.end, text: '' }); continue }
      kept++
      splices.push(setTagAttr(xml, merge, 'ref', areaName(mapped)))
    }
    if (!kept) splices.push({ start: merges.start, end: merges.end, text: '' })
    else splices.push(setTagAttr(xml, merges, 'count', String(kept)))
  }
  const filter = child(root, 'autoFilter')
  if (filter) sqrefAttr(filter, 'ref', true)
  for (const block of childrenOf(root, 'conditionalFormatting')) sqrefAttr(block, 'sqref', true)
  const validations = child(root, 'dataValidations')
  if (validations) {
    const items = childrenOf(validations, 'dataValidation')
    const kept = items.filter(item => mapSqref(item.attrs.sqref ?? '', op))
    for (const item of items) sqrefAttr(item, 'sqref', true)
    if (!kept.length) splices.push({ start: validations.start, end: validations.end, text: '' })
    else splices.push(setTagAttr(xml, validations, 'count', String(kept.length)))
  }
  for (const link of childrenOf(child(root, 'hyperlinks'), 'hyperlink')) sqrefAttr(link, 'ref', true)
  for (const ignored of childrenOf(child(root, 'ignoredErrors'), 'ignoredError')) sqrefAttr(ignored, 'sqref', true)
  for (const range of childrenOf(child(root, 'protectedRanges'), 'protectedRange')) sqrefAttr(range, 'sqref', true)
  for (const breaks of [child(root, op.axis === 'rows' ? 'rowBreaks' : 'colBreaks')]) for (const brk of childrenOf(breaks, 'brk')) {
    const mapped = mapPosition(Number(brk.attrs.id), op)
    if (mapped === null) splices.push({ start: brk.start, end: brk.end, text: '' })
    else splices.push(setTagAttr(xml, brk, 'id', String(mapped)))
  }
  let next = applySplices(xml, splices)
  next = next.replace(/(<xm:sqref>)([^<]*)(<\/xm:sqref>)/g, (_, a: string, value: string, b: string) => `${a}${mapSqref(value, op) || 'A1'}${b}`)
  return next
}

function tablesOn(parts: Parts, sheet: Sheet) {
  return readRels(parts, sheet.path).filter(rel => rel.type === 'table').map(rel => ({ path: rel.path, xml: partText(parts, rel.path) ?? '' })).filter(item => item.xml)
}

function checkTables(parts: Parts, sheet: Sheet, op: StructureOp) {
  for (const table of tablesOn(parts, sheet)) {
    const root = documentElement(table.xml)
    const area = parseArea(root.attrs.ref ?? '')
    if (!area) continue
    const name = root.attrs.displayName ?? root.attrs.name ?? 'a table'
    if (op.axis === 'cols' && op.kind === 'insert' && op.at > area.c1 && op.at <= area.c2) throw new Error(`Column ${op.at} is inside table ${name}. Add table columns in Excel.`)
    if (op.axis === 'cols' && op.kind === 'delete' && overlaps(area, { r1: 1, r2: MAX_ROW, c1: op.at, c2: op.at + op.count - 1 })) throw new Error(`Those columns are part of table ${name}. Remove table columns in Excel.`)
    if (op.axis === 'rows' && op.kind === 'delete' && op.at <= area.r1 && op.at + op.count - 1 >= area.r1 && !(op.at <= area.r1 && op.at + op.count - 1 >= area.r2)) throw new Error(`Row ${area.r1} is the header of table ${name}. Delete the whole table or keep that row.`)
  }
}

function shiftTables(parts: Parts, sheet: Sheet, op: StructureOp) {
  for (const table of tablesOn(parts, sheet)) {
    const next = table.xml.replace(/(<(?:table|autoFilter|sortState|sortCondition)\b[^>]*\bref=")([^"]+)(")/g, (whole, a: string, ref: string, b: string) => {
      const area = parseArea(ref)
      const mapped = area ? mapArea(area, op) : null
      return mapped ? `${a}${areaName(mapped)}${b}` : whole
    })
    if (next !== table.xml) parts.set(table.path, next)
  }
}

function shiftDrawings(parts: Parts, sheet: Sheet, op: StructureOp) {
  const tag = op.axis === 'rows' ? 'row' : 'col'
  for (const rel of readRels(parts, sheet.path)) {
    const xml = partText(parts, rel.path)
    if (!xml) continue
    if (rel.type === 'drawing') {
      const next = xml.replace(new RegExp(`(<xdr:${tag}>)(\\d+)(</xdr:${tag}>)`, 'g'), (_, a: string, value: string, b: string) => `${a}${shiftZeroBased(value, op)}${b}`)
      if (next !== xml) parts.set(rel.path, next)
    }
    if (rel.type === 'comments') {
      const root = documentElement(xml)
      const splices: Splice[] = []
      for (const comment of childrenOf(child(root, 'commentList'), 'comment')) {
        const area = parseArea(comment.attrs.ref ?? '')
        const mapped = area ? mapArea(area, op) : null
        if (!mapped) splices.push({ start: comment.start, end: comment.end, text: '' })
        else splices.push(setTagAttr(xml, comment, 'ref', areaName(mapped)))
      }
      parts.set(rel.path, applySplices(xml, splices))
    }
    if (rel.type === 'threadedComment') {
      const next = xml.replace(/(<threadedComment\b[^>]*\bref=")([^"]+)(")/g, (_, a: string, ref: string, b: string) => {
        const area = parseArea(ref)
        const mapped = area ? mapArea(area, op) : null
        return mapped ? `${a}${areaName(mapped)}${b}` : `${a}${ref}${b}`
      })
      if (next !== xml) parts.set(rel.path, next)
    }
    if (rel.type === 'vmlDrawing') {
      const name = op.axis === 'rows' ? 'Row' : 'Column'
      const next = xml.replace(/<v:shape\b[\s\S]*?<\/v:shape>/g, shape => {
        const at = new RegExp(`<x:${name}>(\\d+)</x:${name}>`).exec(shape)
        if (at && mapPosition(Number(at[1]) + 1, op) === null) return ''
        return shape.replace(new RegExp(`(<x:${name}>)(\\d+)(</x:${name}>)`), (_, a: string, value: string, b: string) => `${a}${shiftZeroBased(value, op)}${b}`)
          .replace(/(<x:Anchor>)([^<]*)(<\/x:Anchor>)/, (_, a: string, value: string, b: string) => {
            const parts = value.split(',').map(item => item.trim())
            const indexes = op.axis === 'rows' ? [2, 6] : [0, 4]
            for (const index of indexes) if (parts[index] !== undefined) parts[index] = shiftZeroBased(parts[index], op)
            return `${a}${parts.join(', ')}${b}`
          })
      })
      if (next !== xml) parts.set(rel.path, next)
    }
  }
}

function rewriteNames(xml: string, workbook: Workbook, transform: (stored: string, host: string) => string) {
  return xml.replace(/(<definedName\b([^>]*)>)([\s\S]*?)(<\/definedName>)/g, (whole, open: string, attrs: string, inner: string, close: string) => {
    const scope = /localSheetId="(\d+)"/.exec(attrs)
    const host = scope ? workbook.sheets[Number(scope[1])]?.name ?? '' : ''
    const text = parseXml(`<x>${inner}</x>`).children[0]?.text ?? inner
    const next = transform(text, host)
    return next === text ? whole : `${open}${escapeText(next)}${close}`
  })
}

/** Inserts or deletes rows or columns on one sheet and moves every reference to them across the workbook, as Excel does. */
export function changeStructure(workbook: Workbook, op: StructureOp): Parts {
  const sheet = findSheet(workbook, op.sheet)
  if (!sheet) throw new Error(`There is no sheet named ${op.sheet}.`)
  if (op.count < 1 || op.at < 1 || op.at > limit(op.axis)) throw new Error('Pick where to insert or delete.')
  if (op.count > 100_000) throw new Error('Insert or delete up to 100,000 at a time.')
  const order = workbook.sheets.map(item => item.name)
  const normalized = { ...op, sheet: sheet.name }
  const parts = new Map(workbook.parts)
  checkTables(parts, sheet, normalized)
  for (const item of workbook.sheets) {
    let xml = partText(parts, item.path) ?? ''
    const transform = storedShift(item.name, normalized, order)
    const isTarget = item === sheet
    if (isTarget || item.formulaCells.some(cell => cell.sharedSi !== null && shiftStructure(cell.formula ?? '', item.name, normalized, order) !== cell.formula)) xml = unshare(xml, item)
    if (isTarget && normalized.kind === 'delete') xml = rebaseAnchored(xml, normalized)
    if (isTarget) xml = shiftSheetBody(xml, normalized)
    xml = rewriteElements(xml, formulaElements, transform)
    xml = xml.replace(/(<hyperlink\b[^>]*\blocation=")([^"]*)(")/g, (_, a: string, location: string, b: string) => {
      const next = shiftStructure(location.replace(/&apos;/g, "'").replace(/&amp;/g, '&'), item.name, normalized, order)
      return `${a}${escapeXml(next)}${b}`
    })
    if (xml !== partText(parts, item.path)) parts.set(item.path, xml)
  }
  shiftTables(parts, sheet, normalized)
  shiftDrawings(parts, sheet, normalized)
  const workbookXml = partText(parts, workbook.workbookPath) ?? ''
  parts.set(workbook.workbookPath, rewriteNames(workbookXml, workbook, (stored, host) => storedShift(host, normalized, order)(stored)))
  for (const [path, value] of parts) {
    if (typeof value !== 'string') continue
    if (/^xl\/charts\/[^/]+\.xml$/.test(path)) {
      const next = rewriteElements(value, ['c:f', 'cx:f'], storedShift('', normalized, order))
      if (next !== value) parts.set(path, next)
    }
    if (/^xl\/pivotCache\/pivotCacheDefinition\d*\.xml$/.test(path)) {
      const next = value.replace(/<worksheetSource\b[^>]*>/g, tag => {
        const sheetAttr = /\bsheet="([^"]*)"/.exec(tag)?.[1]
        const ref = /\bref="([^"]*)"/.exec(tag)?.[1]
        if (!sheetAttr || !ref || !sameSheet(sheetAttr, sheet.name)) return tag
        const area = parseArea(ref)
        const mapped = area ? mapArea(area, normalized) : null
        return mapped ? tag.replace(/\bref="[^"]*"/, `ref="${areaName(mapped)}"`) : tag
      })
      if (next !== value) parts.set(path, next)
    }
  }
  markRecalc(parts, workbook)
  return parts
}

/** Deletes a worksheet and everything only it uses; references to it become #REF!. */
export function deleteSheet(workbook: Workbook, name: string): Parts {
  const sheet = findSheet(workbook, name)
  if (!sheet) throw new Error(`There is no sheet named ${name}.`)
  if (workbook.sheets.filter(item => item.state === 'visible' && item !== sheet).length === 0) throw new Error('A workbook needs at least one visible sheet.')
  const parts = new Map(workbook.parts)
  const index = sheet.index
  const breakRefs = (stored: string) => {
    const shown = toDisplay(stored)
    const next = breakSheetRefs(shown, sheet.name)
    return next === shown ? stored : toStored(next)
  }
  const removed = new Set<string>([sheet.path])
  const queue = [sheet.path]
  while (queue.length) {
    const current = queue.pop()!
    for (const rel of readRels(parts, current)) {
      if (rel.external || removed.has(rel.path)) continue
      if (['pivotCacheDefinition', 'sheetMetadata', 'styles', 'theme'].includes(rel.type)) continue
      removed.add(rel.path)
      queue.push(rel.path)
    }
  }
  const stillUsed = new Set<string>()
  for (const [path] of parts) {
    if (!path.endsWith('.rels')) continue
    const owner = path.replace(/_rels\/([^/]+)\.rels$/, '$1')
    if (removed.has(owner)) continue
    const source = owner === path ? '' : owner
    for (const rel of readRels(parts, source)) if (!rel.external && rel.path !== sheet.path) stillUsed.add(rel.path)
  }
  const drop = [...removed].filter(path => path === sheet.path || !stillUsed.has(path))
  let types = partText(parts, '[Content_Types].xml') ?? ''
  for (const path of drop) {
    parts.delete(path)
    parts.delete(relsPath(path))
    types = types.replace(new RegExp(`<Override\\b[^>]*PartName="/${path.replace(/[.[\]]/g, '\\$&')}"[^>]*/>`), '')
  }
  parts.set('[Content_Types].xml', types)
  const relsFile = relsPath(workbook.workbookPath)
  parts.set(relsFile, (partText(parts, relsFile) ?? '').replace(new RegExp(`<Relationship\\b[^>]*\\bId="${sheet.rId}"[^>]*/>`), ''))
  let xml = partText(parts, workbook.workbookPath) ?? ''
  const root = documentElement(xml)
  const splices: Splice[] = []
  const sheetNode = childrenOf(child(root, 'sheets'), 'sheet')[index]
  if (sheetNode) splices.push({ start: sheetNode.start, end: sheetNode.end, text: '' })
  for (const view of childrenOf(child(root, 'bookViews'), 'workbookView')) {
    let tag = openTag(xml, view)
    for (const attr of ['activeTab', 'firstSheet']) {
      const value = Number(view.attrs[attr] ?? -1)
      if (value >= index && value > 0) tag = setAttr(tag, attr, String(value - 1))
    }
    splices.push({ start: view.start, end: view.start + openTag(xml, view).length, text: tag })
  }
  for (const node of childrenOf(child(root, 'definedNames'), 'definedName')) {
    if (node.attrs.localSheetId === undefined) continue
    const local = Number(node.attrs.localSheetId)
    if (local === index) splices.push({ start: node.start, end: node.end, text: '' })
    else if (local > index) splices.push(setTagAttr(xml, node, 'localSheetId', String(local - 1)))
  }
  xml = applySplices(xml, splices)
  xml = rewriteElements(xml, ['definedName'], breakRefs).replace(/<definedNames><\/definedNames>/, '')
  parts.set(workbook.workbookPath, xml)
  for (const item of workbook.sheets) {
    if (item === sheet) continue
    const before = partText(parts, item.path) ?? ''
    let next = /t="shared"/.test(before) && item.formulaCells.some(cell => cell.sharedSi !== null && breakSheetRefs(cell.formula ?? '', sheet.name) !== cell.formula) ? unshare(before, item) : before
    next = rewriteElements(next, formulaElements, breakRefs)
    if (next !== before) parts.set(item.path, next)
  }
  for (const [path, value] of parts) {
    if (typeof value !== 'string' || !/^xl\/charts\/[^/]+\.xml$/.test(path)) continue
    const next = rewriteElements(value, ['c:f', 'cx:f'], breakRefs)
    if (next !== value) parts.set(path, next)
  }
  if (workbook.vba && sheet.codeName && workbook.vba.modules.some(module => module.kind === 'document' && module.name.toLowerCase() === sheet.codeName!.toLowerCase())) {
    parts.set(workbook.vba.path, writeVbaProject(workbook.vba, [{ kind: 'remove', name: sheet.codeName, force: true }]))
  }
  markRecalc(parts, workbook)
  return parts
}

export type ImpactItem = { severity: 'breaks' | 'shrinks' | 'removed' | 'moves' | 'check'; where: 'cell' | 'rule' | 'validation' | 'name' | 'chart' | 'macro' | 'data' | 'table'; sheet: string | null; at: string; detail: string }
export type ImpactTarget = { kind: 'structure'; op: StructureOp } | { kind: 'sheet'; sheet: string } | { kind: 'name'; name: string; scope: string | null }

function hitArea(op: StructureOp): Area {
  const end = op.at + op.count - 1
  return op.axis === 'rows' ? { r1: op.at, r2: end, c1: 1, c2: MAX_COL } : { r1: 1, r2: MAX_ROW, c1: op.at, c2: end }
}

/** Everything that would break, shrink or vanish if the target were deleted (or, for inserts, what to double-check). */
export function impactOf(workbook: Workbook, target: ImpactTarget, limitItems = 400): ImpactItem[] {
  const items: ImpactItem[] = []
  const push = (item: ImpactItem) => { if (items.length < limitItems) items.push(item) }
  const order = workbook.sheets.map(sheet => sheet.name)
  const spans = (formula: string) => tokenize(formula).filter((token): token is RefToken => token.type === 'ref').map(token => token.kind === 'cell' ? 1 : (Math.abs(token.b.row - token.a.row) + 1) * (Math.abs(token.b.col - token.a.col) + 1))
  const formulaEffect = (formula: string, host: string): ImpactItem['severity'] | null => {
    if (target.kind === 'name') return tokenize(formula).some(token => token.type === 'name' && token.text.toLowerCase() === target.name.toLowerCase()) ? 'breaks' : null
    if (target.kind === 'sheet') return breakSheetRefs(formula, target.sheet) !== formula ? 'breaks' : null
    const next = shiftStructure(formula, host, target.op, order)
    if (next === formula) return null
    if ((next.match(/#REF!/g) ?? []).length > (formula.match(/#REF!/g) ?? []).length) return 'breaks'
    const before = spans(formula), after = spans(next)
    return before.some((size, index) => after[index] !== undefined && after[index] !== size) ? (target.op.kind === 'delete' ? 'shrinks' : 'check') : null
  }
  if (target.kind === 'structure' && target.op.kind === 'delete') {
    const sheet = findSheet(workbook, target.op.sheet)
    if (sheet) {
      const area = hitArea(target.op)
      let values = 0, formulas = 0
      for (const cell of sheet.cells.values()) {
        if (cell.row < area.r1 || cell.row > area.r2 || cell.col < area.c1 || cell.col > area.c2) continue
        if (cell.formula !== null) formulas++
        else if (cell.value !== null) values++
      }
      if (values || formulas) push({ severity: 'removed', where: 'data', sheet: sheet.name, at: target.op.axis === 'rows' ? (area.r1 === area.r2 ? `row ${area.r1}` : `rows ${area.r1}–${area.r2}`) : (area.c1 === area.c2 ? `column ${areaName({ r1: 1, r2: MAX_ROW, c1: area.c1, c2: area.c1 }).split(':')[0]}` : `columns ${areaName({ r1: 1, r2: MAX_ROW, c1: area.c1, c2: area.c2 })}`), detail: `${values.toLocaleString()} value${values === 1 ? '' : 's'} and ${formulas.toLocaleString()} formula${formulas === 1 ? '' : 's'} will be deleted.` })
      for (const rule of sheet.cf) {
        const left = mapSqref(rule.sqref, target.op)
        if (!left) push({ severity: 'removed', where: 'rule', sheet: sheet.name, at: rule.sqref, detail: 'This conditional format covers only deleted cells and will be removed.' })
        else if (rule.areas.some(item => overlaps(item, area))) push({ severity: 'shrinks', where: 'rule', sheet: sheet.name, at: rule.sqref, detail: `Will cover ${left}.` })
      }
      for (const validation of sheet.validations) {
        const left = mapSqref(validation.sqref, target.op)
        if (!left) push({ severity: 'removed', where: 'validation', sheet: sheet.name, at: validation.sqref, detail: 'This drop-down covers only deleted cells and will be removed.' })
      }
    }
  }
  if (target.kind === 'sheet') {
    const sheet = findSheet(workbook, target.sheet)
    if (sheet) {
      push({ severity: 'removed', where: 'data', sheet: sheet.name, at: 'whole sheet', detail: `${sheet.cells.size.toLocaleString()} cells, ${sheet.cf.length} conditional formats and ${sheet.validations.length} drop-downs on this sheet will be deleted.` })
      if (sheet.tables.length) push({ severity: 'removed', where: 'table', sheet: sheet.name, at: sheet.tables.join(', '), detail: 'Formulas that use these tables by name will show #REF!.' })
      for (const name of workbook.names) if (name.scope === sheet.name) push({ severity: 'removed', where: 'name', sheet: sheet.name, at: name.name, detail: 'This name belongs to the sheet and will be removed.' })
    }
  }
  for (const sheet of workbook.sheets) {
    if (target.kind === 'sheet' && sameSheet(sheet.name, target.sheet)) continue
    for (const cell of sheet.formulaCells) {
      if (!cell.formula) continue
      if (target.kind === 'structure' && target.op.kind === 'delete' && sameSheet(sheet.name, target.op.sheet)) {
        const area = hitArea(target.op)
        if (cell.row >= area.r1 && cell.row <= area.r2 && cell.col >= area.c1 && cell.col <= area.c2) continue
      }
      const effect = formulaEffect(cell.formula, sheet.name)
      if (effect) push({ severity: effect, where: 'cell', sheet: sheet.name, at: cell.ref, detail: `=${cell.formula}` })
    }
    const anchored = (formula: string, sqref: string) => {
      if (target.kind !== 'structure' || target.op.kind !== 'delete' || !sameSheet(sheet.name, target.op.sheet)) return formula
      const shifted = rebaseAnchored(`<dataValidation sqref="${sqref}"><formula1>${escapeText(formula)}</formula1></dataValidation>`, target.op)
      return parseXml(shifted).children[0]?.children[0]?.text ?? formula
    }
    for (const rule of sheet.cf) for (const formula of rule.formulas) {
      const effect = formulaEffect(anchored(formula, rule.sqref), sheet.name)
      if (effect) push({ severity: effect, where: 'rule', sheet: sheet.name, at: rule.sqref, detail: `=${formula}` })
    }
    for (const validation of sheet.validations) for (const formula of validation.formulas) {
      const effect = formulaEffect(anchored(formula, validation.sqref), sheet.name)
      if (effect) push({ severity: effect, where: 'validation', sheet: sheet.name, at: validation.sqref, detail: `=${formula}` })
    }
  }
  for (const name of workbook.names) {
    if (target.kind === 'name' && name.name.toLowerCase() === target.name.toLowerCase()) continue
    const effect = formulaEffect(name.refersTo, name.scope ?? '')
    if (effect) push({ severity: effect, where: 'name', sheet: name.scope, at: name.name, detail: `=${name.refersTo}` })
  }
  for (const [path, value] of workbook.parts) {
    if (typeof value !== 'string' || !/^xl\/charts\/[^/]+\.xml$/.test(path)) continue
    for (const match of value.matchAll(/<c:f>([^<]*)<\/c:f>/g)) {
      const effect = formulaEffect(toDisplay(match[1].replace(/&apos;/g, "'").replace(/&amp;/g, '&')), '')
      if (effect) push({ severity: effect, where: 'chart', sheet: null, at: path.split('/').pop() ?? path, detail: `Series =${match[1]}` })
    }
  }
  for (const module of workbook.vba?.modules ?? []) {
    const code = module.code
    let reason: string | null = null
    if (target.kind === 'sheet' && new RegExp(`["']${target.sheet.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']|\\b${(findSheet(workbook, target.sheet)?.codeName ?? '\u0000').replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\.`, 'i').test(code)) reason = 'Mentions this sheet by name or code name.'
    if (target.kind === 'name' && new RegExp(`["']${target.name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}["']`, 'i').test(code)) reason = 'Uses this name in a Range("…").'
    if (target.kind === 'structure' && /Range\("\$?[A-Z]{1,3}\$?\d|Cells\(\s*\d|Rows\(\s*"?\d|Columns\(\s*"?[A-Z\d]/i.test(code)) reason = 'Uses fixed addresses (Range("B7"), Cells(5, 2) and so on) that will not move with the cells.'
    if (reason) push({ severity: 'check', where: 'macro', sheet: null, at: module.name, detail: reason })
  }
  return items
}
