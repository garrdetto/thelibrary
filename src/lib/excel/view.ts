import { cellScalar, cellText, isBlank, writeCells, type CellPatch } from './cells'
import { isError } from './calc'
import { insertBefore, setNames, readWorkbookFrom, worksheetTail } from './edits'
import { needsQuotes } from './formula'
import { styleIndexAt } from './layout'
import { areaName, areaCells, cellName, indexToCol, overlaps, parseSqref, type Area } from './refs'
import { applySplices, child, childrenOf, documentElement, escapeXml, openTag, setAttr, type Splice, type XmlNode } from './xml'
import { findSheet, partText, type Parts, type Sheet, type Workbook } from './workbook'

const afterMerges = ['phoneticPr', 'conditionalFormatting', ...worksheetTail]
const afterFilter = ['sortState', 'dataConsolidate', 'customSheetViews', 'mergeCells', ...afterMerges]
const afterCols = ['sheetData']
const afterViews = ['sheetFormatPr', 'cols', ...afterCols]
const afterProps = ['dimension', 'sheetViews', ...afterViews]

function sheetOf(workbook: Workbook, name: string): Sheet {
  const sheet = findSheet(workbook, name)
  if (!sheet) throw new Error(`There is no sheet named ${name}.`)
  return sheet
}

function editSheet(workbook: Workbook, name: string, change: (xml: string, root: XmlNode) => string, base: Parts = workbook.parts): Parts {
  const sheet = sheetOf(workbook, name)
  const parts = new Map(base)
  const xml = partText(parts, sheet.path) ?? ''
  const next = change(xml, documentElement(xml))
  if (next === xml) return base
  parts.set(sheet.path, next)
  return parts
}

function replaceSection(xml: string, root: XmlNode, name: string, text: string, followers: string[]) {
  const node = child(root, name)
  return node ? xml.slice(0, node.start) + text + xml.slice(node.end) : text ? insertBefore(xml, root, followers, text) : xml
}

export type ColumnEdit = { width?: number | null; hidden?: boolean }

/** Sets widths (in Excel's character units) or hides and shows columns; other columns' settings are kept. */
export function setColumns(workbook: Workbook, sheetName: string, edits: Map<number, ColumnEdit>): Parts {
  return editSheet(workbook, sheetName, (xml, root) => {
    const spans: { min: number; max: number; attrs: Record<string, string> }[] = []
    const wanted = [...edits.keys()].sort((a, b) => a - b)
    for (const node of childrenOf(child(root, 'cols'), 'col')) {
      const { min, max, ...attrs } = node.attrs
      let from = Number(min)
      const last = Number(max)
      for (const col of wanted) {
        if (col < from || col > last) continue
        if (col > from) spans.push({ min: from, max: col - 1, attrs })
        spans.push({ min: col, max: col, attrs: { ...attrs } })
        from = col + 1
      }
      if (from <= last) spans.push({ min: from, max: last, attrs })
    }
    for (const col of wanted) if (!spans.some(span => span.min === col && span.max === col)) spans.push({ min: col, max: col, attrs: {} })
    const fallback = String(findSheet(workbook, sheetName)!.layout.defaultColWidth ?? 9.140625)
    for (const span of spans) {
      const edit = span.min === span.max ? edits.get(span.min) : undefined
      if (!edit) continue
      if (edit.width === null) { delete span.attrs.width; delete span.attrs.customWidth }
      else if (edit.width !== undefined) { span.attrs.width = String(Math.round(Math.min(255, Math.max(0, edit.width)) * 256) / 256); span.attrs.customWidth = '1' }
      if (edit.hidden === true) span.attrs.hidden = '1'
      else if (edit.hidden === false) { delete span.attrs.hidden; if (Number(span.attrs.width) === 0) delete span.attrs.width }
      span.attrs.width ??= fallback
    }
    const merged: typeof spans = []
    for (const span of spans.sort((a, b) => a.min - b.min)) {
      const last = merged[merged.length - 1]
      if (last && last.max + 1 === span.min && JSON.stringify(last.attrs) === JSON.stringify(span.attrs)) last.max = span.max
      else merged.push({ ...span })
    }
    const text = merged.length ? `<cols>${merged.map(span => `<col min="${span.min}" max="${span.max}"${Object.entries(span.attrs).map(([key, value]) => ` ${key}="${escapeXml(value)}"`).join('')}/>`).join('')}</cols>` : ''
    return replaceSection(xml, root, 'cols', text, afterCols)
  })
}

export type RowEdit = { height?: number | null; hidden?: boolean }

export function setRows(workbook: Workbook, sheetName: string, edits: Map<number, RowEdit>, base?: Parts): Parts {
  if (edits.size > 200_000) throw new Error('Select fewer rows.')
  return editSheet(workbook, sheetName, (xml, root) => {
    const data = child(root, 'sheetData')
    if (!data) return xml
    const change = (tag: string, edit: RowEdit) => {
      let next = tag
      if (edit.height === null) next = setAttr(setAttr(next, 'ht', null), 'customHeight', null)
      else if (edit.height !== undefined) next = setAttr(setAttr(next, 'ht', String(Math.round(Math.min(409, Math.max(0, edit.height)) * 4) / 4)), 'customHeight', '1')
      if (edit.hidden !== undefined) next = setAttr(next, 'hidden', edit.hidden ? '1' : null)
      return next
    }
    const splices: Splice[] = []
    const seen = new Set<number>()
    const rows = childrenOf(data, 'row')
    for (const row of rows) {
      const number = Number(row.attrs.r)
      const edit = edits.get(number)
      if (!edit) continue
      seen.add(number)
      const tag = openTag(xml, row)
      splices.push({ start: row.start, end: row.start + tag.length, text: change(tag, edit) })
    }
    const missing = [...edits].filter(([row, edit]) => !seen.has(row) && (edit.hidden || edit.height)).sort((a, b) => a[0] - b[0])
    const inserts = new Map<number, string>()
    let at = 0
    for (const [row, edit] of missing) {
      while (at < rows.length && Number(rows[at].attrs.r) < row) at++
      const position = at < rows.length ? rows[at].start : data.innerEnd
      inserts.set(position, (inserts.get(position) ?? '') + change(`<row r="${row}"/>`, edit))
    }
    if (data.innerStart === data.end) return inserts.size ? xml.slice(0, data.start) + `<sheetData>${[...inserts.values()].join('')}</sheetData>` + xml.slice(data.end) : xml
    for (const [position, text] of inserts) {
      const clash = splices.find(splice => splice.start === position)
      if (clash) clash.text = text + clash.text
      else splices.push({ start: position, end: position, text })
    }
    return applySplices(xml, splices)
  }, base)
}

/** Freezes the first rows and columns (0 and 0 unfreezes). */
export function setFreeze(workbook: Workbook, sheetName: string, rows: number, cols: number): Parts {
  return editSheet(workbook, sheetName, (xml, root) => {
    const views = child(root, 'sheetViews')
    const pane = rows && cols ? 'bottomRight' : rows ? 'bottomLeft' : 'topRight'
    const inner = rows || cols ? `<pane${cols ? ` xSplit="${cols}"` : ''}${rows ? ` ySplit="${rows}"` : ''} topLeftCell="${cellName(rows + 1, cols + 1)}" activePane="${pane}" state="frozen"/><selection pane="${pane}"/>` : ''
    const view = child(views, 'sheetView')
    if (!view) return replaceSection(xml, root, 'sheetViews', `<sheetViews><sheetView workbookViewId="0">${inner}</sheetView></sheetViews>`, afterViews)
    const kept = view.children.filter(node => !['pane', 'selection'].includes(node.name)).map(node => xml.slice(node.start, node.end)).join('')
    const tag = setAttr(openTag(xml, view), 'topLeftCell', null).replace(/\s*\/>$/, '>')
    return `${xml.slice(0, view.start)}${tag}${inner}${kept}</${view.name}>${xml.slice(view.end)}`
  })
}

export function setGridLines(workbook: Workbook, sheetName: string, shown: boolean): Parts {
  return editSheet(workbook, sheetName, (xml, root) => {
    const view = child(child(root, 'sheetViews'), 'sheetView')
    if (!view) return replaceSection(xml, root, 'sheetViews', `<sheetViews><sheetView${shown ? '' : ' showGridLines="0"'} workbookViewId="0"/></sheetViews>`, afterViews)
    const tag = openTag(xml, view)
    return xml.slice(0, view.start) + setAttr(tag, 'showGridLines', shown ? null : '0') + xml.slice(view.start + tag.length)
  })
}

export function setTabColor(workbook: Workbook, sheetName: string, color: string | null): Parts {
  return editSheet(workbook, sheetName, (xml, root) => {
    const props = child(root, 'sheetPr')
    const text = color ? `<tabColor rgb="FF${color.replace('#', '').toUpperCase()}"/>` : ''
    if (!props) return text ? insertBefore(xml, root, afterProps, `<sheetPr>${text}</sheetPr>`) : xml
    const kept = props.children.filter(node => node.name !== 'tabColor').map(node => xml.slice(node.start, node.end)).join('')
    return `${xml.slice(0, props.start)}${openTag(xml, props).replace(/\s*\/>$/, '>')}${text}${kept}</sheetPr>${xml.slice(props.end)}`
  })
}

function writeMerges(xml: string, areas: Area[]) {
  const root = documentElement(xml)
  return replaceSection(xml, root, 'mergeCells', areas.length ? `<mergeCells count="${areas.length}">${areas.map(area => `<mergeCell ref="${areaName(area)}"/>`).join('')}</mergeCells>` : '', afterMerges)
}

/** Merges each area. Text in the other cells is joined into the first one with `join`, or refused when null so nothing is lost silently. */
export function mergeAreas(workbook: Workbook, sheetName: string, areas: Area[], join: string | null): Parts {
  const sheet = sheetOf(workbook, sheetName)
  const patches: CellPatch[] = []
  for (const area of areas) {
    if (areaCells(area) < 2) throw new Error('Select two or more cells to merge.')
    if (sheet.tableInfo.some(table => overlaps(table.area, area))) throw new Error('Cells inside a table can’t be merged.')
    if (sheet.formulaCells.some(cell => cell.arrayRef && cell.arrayRef !== cell.ref && parseSqref(cell.arrayRef).some(ref => overlaps(ref, area)))) throw new Error('Cells of an array formula can’t be merged.')
    const filled: { row: number; col: number; text: string }[] = []
    for (let row = area.r1; row <= area.r2; row++) for (let col = area.c1; col <= area.c2; col++) if (!isBlank(sheet, row, col)) filled.push({ row, col, text: cellText(workbook, sheet, row, col) })
    const others = filled.filter(item => item.row !== area.r1 || item.col !== area.c1)
    if (others.length && join === null) throw new Error(`${others.length} other cell${others.length === 1 ? ' has' : 's have'} content that merging would delete. Use “Merge and keep all text” instead.`)
    if (others.length) patches.push({ row: area.r1, col: area.c1, value: filled.map(item => item.text).join(join!) })
    for (const item of others) patches.push({ row: item.row, col: item.col, value: null })
  }
  const parts = writeCells(workbook, sheet.name, patches)
  return editSheet(workbook, sheet.name, xml => writeMerges(xml, [...sheet.merged.filter(existing => !areas.some(area => overlaps(existing, area))), ...areas]), parts)
}

/** Unmerges everything touching the area, optionally repeating the merged value in every cell it covered. */
export function unmergeArea(workbook: Workbook, sheetName: string, area: Area, fill: boolean): Parts {
  const sheet = sheetOf(workbook, sheetName)
  const hit = sheet.merged.filter(existing => overlaps(existing, area))
  if (!hit.length) throw new Error('There are no merged cells in the selection.')
  const patches: CellPatch[] = []
  if (fill) for (const merge of hit) {
    const value = cellScalar(workbook, sheet, merge.r1, merge.c1)
    if (value === null || isError(value)) continue
    const style = styleIndexAt(sheet, merge.r1, merge.c1)
    for (let row = merge.r1; row <= merge.r2; row++) for (let col = merge.c1; col <= merge.c2; col++) if (row !== merge.r1 || col !== merge.c1) patches.push({ row, col, value, style })
  }
  const parts = writeCells(workbook, sheet.name, patches)
  return editSheet(workbook, sheet.name, xml => writeMerges(xml, sheet.merged.filter(existing => !hit.includes(existing))), parts)
}

/** Runs of equal neighbouring values down each column, for merging them. */
export function sameValueRuns(workbook: Workbook, sheet: Sheet, area: Area): Area[] {
  const runs: Area[] = []
  for (let col = area.c1; col <= area.c2; col++) {
    let start = area.r1
    for (let row = area.r1 + 1; row <= area.r2 + 1; row++) {
      const same = row <= area.r2 && !isBlank(sheet, start, col) && cellText(workbook, sheet, row, col) === cellText(workbook, sheet, start, col)
      if (same) continue
      if (row - 1 > start) runs.push({ r1: start, r2: row - 1, c1: col, c2: col })
      start = row
    }
  }
  return runs
}

export function mergeSameValues(workbook: Workbook, sheetName: string, area: Area): Parts {
  const sheet = sheetOf(workbook, sheetName)
  const runs = sameValueRuns(workbook, sheet, area)
  if (!runs.length) throw new Error('No neighbouring cells in a column have the same value.')
  const patches = runs.flatMap(run => { const list: CellPatch[] = []; for (let row = run.r1 + 1; row <= run.r2; row++) list.push({ row, col: run.c1, value: null }); return list })
  const cleared = readWorkbookFrom(writeCells(workbook, sheet.name, patches), workbook)
  return mergeAreas(cleared, sheet.name, runs, null)
}

export type FilterChoices = Map<number, Set<string>>

/** What the filter list of one column offers: each shown text in the rows under the header, with how often it occurs. */
export function filterValues(workbook: Workbook, sheet: Sheet, area: Area, col: number) {
  const counts = new Map<string, number>()
  for (let row = area.r1 + 1; row <= area.r2; row++) { const text = cellText(workbook, sheet, row, col); counts.set(text, (counts.get(text) ?? 0) + 1) }
  return [...counts].map(([text, count]) => ({ text, count })).sort((a, b) => a.text === '' ? 1 : b.text === '' ? -1 : a.text.localeCompare(b.text, undefined, { numeric: true }))
}

/** The values each filtered column currently lets through. */
export function currentChoices(sheet: Sheet): FilterChoices {
  const choices: FilterChoices = new Map()
  for (const column of sheet.filter?.columns ?? []) if (column.values) choices.set(column.col, new Set([...column.values, ...(column.blank ? [''] : [])]))
  return choices
}

/** Turns on the filter buttons over an area, or with choices hides the rows that don't match. Null removes the filter and shows its rows. */
export function setFilter(workbook: Workbook, sheetName: string, area: Area | null, choices: FilterChoices = new Map()): Parts {
  const sheet = sheetOf(workbook, sheetName)
  const previous = sheet.filter
  if (area && sheet.tableInfo.some(table => overlaps(table.area, area))) throw new Error('That range overlaps a table, which has its own filter in Excel.')
  if (area && previous && choices.size && previous.columns.some(column => !column.values)) throw new Error('This sheet has a filter made in Excel (dates, colours or conditions) that can’t be edited here. Clear the filter first.')
  const rows = new Map<number, { hidden: boolean }>()
  if (previous) for (let row = previous.area.r1 + 1; row <= Math.min(previous.area.r2, sheet.maxRow); row++) if (sheet.layout.hiddenRows.has(row)) rows.set(row, { hidden: false })
  if (area) for (let row = area.r1 + 1; row <= area.r2; row++) {
    const pass = [...choices].every(([col, keep]) => keep.has(cellText(workbook, sheet, row, col)))
    if (!pass) rows.set(row, { hidden: true })
  }
  let parts = setRows(workbook, sheet.name, rows)
  parts = editSheet(workbook, sheet.name, (xml, root) => {
    const columns = area ? [...choices].sort((a, b) => a[0] - b[0]).map(([col, keep]) => `<filterColumn colId="${col - area.c1}"><filters${keep.has('') ? ' blank="1"' : ''}>${[...keep].filter(Boolean).map(text => `<filter val="${escapeXml(text)}"/>`).join('')}</filters></filterColumn>`).join('') : ''
    let next = replaceSection(xml, root, 'autoFilter', area ? `<autoFilter ref="${areaName(area)}">${columns}</autoFilter>` : '', afterFilter)
    const props = child(documentElement(next), 'sheetPr')
    if (props) { const tag = openTag(next, props); next = next.slice(0, props.start) + setAttr(tag, 'filterMode', columns ? '1' : null) + next.slice(props.start + tag.length) }
    else if (columns) next = insertBefore(next, documentElement(next), afterProps, '<sheetPr filterMode="1"/>')
    return next
  }, parts)
  const quoted = needsQuotes(sheet.name) ? `'${sheet.name.replace(/'/g, "''")}'` : sheet.name
  const name = { name: '_xlnm._FilterDatabase', scope: sheet.name }
  return setNames({ ...workbook, parts }, area ? { upsert: [{ ...name, hidden: true, refersTo: `${quoted}!$${indexToCol(area.c1)}$${area.r1}:$${indexToCol(area.c2)}$${area.r2}` }] } : { remove: [name] })
}

/** The block of filled cells around a cell, as Excel finds it for sorting and filtering. */
export function dataRegion(sheet: Sheet, row: number, col: number): Area {
  const area = { r1: row, r2: row, c1: col, c2: col }
  const filled = (r1: number, r2: number, c1: number, c2: number) => { for (let r = Math.max(1, r1); r <= r2; r++) for (let c = Math.max(1, c1); c <= c2; c++) if (!isBlank(sheet, r, c)) return true; return false }
  for (let grown = true; grown;) {
    grown = false
    if (area.r1 > 1 && filled(area.r1 - 1, area.r1 - 1, area.c1 - 1, area.c2 + 1)) { area.r1--; grown = true }
    if (area.r2 < sheet.maxRow && filled(area.r2 + 1, area.r2 + 1, area.c1 - 1, area.c2 + 1)) { area.r2++; grown = true }
    if (area.c1 > 1 && filled(area.r1 - 1, area.r2 + 1, area.c1 - 1, area.c1 - 1)) { area.c1--; grown = true }
    if (area.c2 < sheet.maxCol && filled(area.r1 - 1, area.r2 + 1, area.c2 + 1, area.c2 + 1)) { area.c2++; grown = true }
  }
  return area
}
