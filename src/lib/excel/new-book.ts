import { parseEntry, type DateOrder, type EntryMode } from './cells'
import { gridXml, type GridCell } from './sheets'
import { escapeXml } from './xml'
import type { Parts } from './workbook'

const head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n'
const main = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main'
const office = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const kinds = 'application/vnd.openxmlformats-officedocument.spreadsheetml'

/** A new workbook with one sheet, in Excel's default look. */
export function blankWorkbook(sheet = 'Sheet1', rows: (GridCell | null)[][] = [], options: Parameters<typeof gridXml>[1] = {}): Parts {
  return new Map<string, string | Uint8Array>([
    ['[Content_Types].xml', `${head}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="${kinds}.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="${kinds}.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="${kinds}.styles+xml"/></Types>`],
    ['_rels/.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${office}/officeDocument" Target="xl/workbook.xml"/></Relationships>`],
    ['xl/workbook.xml', `${head}<workbook xmlns="${main}" xmlns:r="${office}"><bookViews><workbookView activeTab="0"/></bookViews><sheets><sheet name="${escapeXml(sheet)}" sheetId="1" r:id="rId1"/></sheets></workbook>`],
    ['xl/_rels/workbook.xml.rels', `${head}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="${office}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="rId2" Type="${office}/styles" Target="styles.xml"/></Relationships>`],
    ['xl/styles.xml', `${head}<styleSheet xmlns="${main}"><fonts count="1"><font><sz val="11"/><color rgb="FF000000"/><name val="Calibri"/><family val="2"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/></cellXfs><cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles><dxfs count="0"/></styleSheet>`],
    ['xl/worksheets/sheet1.xml', gridXml(rows, options)],
  ])
}

/** Splits delimited text into rows, honouring quotes; the separator is found from the first lines when not given. */
export function parseDelimited(input: string, separator?: string): string[][] {
  const text = input.replace(/^\uFEFF/, '')
  const mark = separator ?? guessSeparator(text)
  const rows: string[][] = []
  let row: string[] = [], field = '', quoted = false
  for (let at = 0; at < text.length; at++) {
    const char = text[at]
    if (quoted) {
      if (char !== '"') { field += char; continue }
      if (text[at + 1] === '"') { field += '"'; at++ } else quoted = false
    } else if (char === '"' && field === '') quoted = true
    else if (char === mark) { row.push(field); field = '' }
    else if (char === '\n' || char === '\r') {
      if (char === '\r' && text[at + 1] === '\n') at++
      row.push(field); rows.push(row); row = []; field = ''
    } else field += char
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row) }
  return rows
}

function guessSeparator(text: string) {
  const sample = text.slice(0, 20_000).replace(/"(?:[^"]|"")*"/g, '').split(/\r?\n/).filter(Boolean).slice(0, 20)
  let best = ',', score = 0
  for (const mark of [',', ';', '\t', '|']) {
    const counts = sample.map(line => line.split(mark).length - 1)
    const least = Math.min(...counts)
    const value = least > 0 ? least * 10 + (counts.every(count => count === counts[0]) ? 5 : 0) : counts.reduce((sum, count) => sum + count, 0) / 100
    if (value > score) { score = value; best = mark }
  }
  return best
}

/** Opens a CSV without Excel's rewriting: IDs keep their zeros and digits, and nothing turns into a date. Only plain numbers become numbers. */
export function workbookFromDelimited(text: string, name: string, mode: EntryMode = 'careful', order: DateOrder = 'mdy'): Parts {
  const rows = parseDelimited(text)
  if (rows.length > 1_048_576) throw new Error('This file has more rows than an Excel sheet can hold (1,048,576).')
  const cells = rows.map(row => row.map((field): GridCell | null => {
    if (field === '') return null
    if (/^[=']/.test(field)) return { v: field }
    const entry = parseEntry(field, mode, order)
    return { v: entry.numFmt || entry.value === undefined ? field : entry.value }
  }))
  const widths = Array.from({ length: Math.min(200, Math.max(0, ...rows.slice(0, 200).map(row => row.length))) }, (_, col) => Math.min(50, Math.max(9, ...rows.slice(0, 200).map(row => (row[col] ?? '').length + 2))))
  return blankWorkbook(name.replace(/[[\]:*?/\\']/g, ' ').trim().slice(0, 31) || 'Sheet1', cells, { widths })
}
