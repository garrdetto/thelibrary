import type { Area } from './refs'
import type { Workbook } from './workbook'

export type TableInfo = { name: string; path: string; area: Area; headerRows: number; totalsRows: number; columns: string[] }

export function findTable(workbook: Workbook, name: string) {
  const lower = name.toLowerCase()
  for (const sheet of workbook.sheets) for (const table of sheet.tableInfo) if (table.name.toLowerCase() === lower) return { sheet: sheet.name, table }
  return null
}

export function tableAt(workbook: Workbook, sheetName: string, row: number, col: number) {
  const sheet = workbook.sheets.find(item => item.name === sheetName)
  return sheet?.tableInfo.find(table => row >= table.area.r1 && row <= table.area.r2 && col >= table.area.c1 && col <= table.area.c2) ?? null
}

const unescapeColumn = (text: string) => text.replace(/'(.)/g, '$1')

/** Splits `[[#This Row],[Qty]:[Total]]`, `[@Qty]`, `[Qty]` and `[#All]` into the rows they ask for and the columns they span. */
export function parseTableSpec(spec: string): { items: string[]; from: string | null; to: string | null } | null {
  const inner = spec.trim().replace(/^\[/, '').replace(/\]$/, '').trim()
  if (!inner) return { items: [], from: null, to: null }
  let body = inner
  const items: string[] = []
  if (body.startsWith('@')) { items.push('#this row'); body = body.slice(1).trim(); if (!body) return { items, from: null, to: null } }
  if (!body.startsWith('[')) {
    if (body.startsWith('#')) return { items: [...items, body.toLowerCase()], from: null, to: null }
    return { items, from: unescapeColumn(body), to: null }
  }
  const columns: string[] = []
  const pattern = /\[((?:'.|[^\]'])*)\]/g
  for (let match = pattern.exec(body); match; match = pattern.exec(body)) {
    const text = match[1].trim()
    if (text.startsWith('#')) items.push(text.toLowerCase())
    else columns.push(unescapeColumn(text))
  }
  return columns.length > 2 ? null : { items, from: columns[0] ?? null, to: columns[1] ?? null }
}

/** The cells a structured reference such as Sales[Qty] points at; `row` is the host cell's row, for This Row. */
export function resolveTableRef(workbook: Workbook, name: string, spec: string | null, row: number): { sheet: string; area: Area } | null {
  const found = findTable(workbook, name)
  if (!found) return null
  const { table, sheet } = found
  const parsed = parseTableSpec(spec ?? '')
  if (!parsed) return null
  let { r1, r2, c1, c2 } = table.area
  const bodyTop = r1 + table.headerRows, bodyBottom = r2 - table.totalsRows
  if (parsed.from !== null) {
    const position = (label: string) => table.columns.findIndex(column => column.toLowerCase() === label.toLowerCase())
    const a = position(parsed.from), b = parsed.to === null ? a : position(parsed.to)
    if (a < 0 || b < 0) return null
    c2 = c1 + Math.max(a, b)
    c1 = c1 + Math.min(a, b)
  }
  const has = (item: string) => parsed.items.includes(item)
  if (has('#this row')) { if (row < bodyTop || row > bodyBottom) return null; r1 = row; r2 = row }
  else if (has('#all')) { /* the whole table */ }
  else {
    const spans: [number, number][] = []
    if (has('#headers')) spans.push([r1, bodyTop - 1])
    if (has('#data') || !parsed.items.length) spans.push([bodyTop, bodyBottom])
    if (has('#totals')) spans.push([bodyBottom + 1, r2])
    r1 = Math.min(...spans.map(span => span[0]))
    r2 = Math.max(...spans.map(span => span[1]))
  }
  return r2 < r1 ? null : { sheet, area: { r1, r2, c1, c2 } }
}
