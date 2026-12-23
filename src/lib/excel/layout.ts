import type { Area } from './refs'
import type { BaseFont, CellXf } from './styles'
import type { Sheet, Workbook } from './workbook'

/** Width in pixels of the widest digit in the workbook's Normal font, the unit Excel measures columns in. */
export function digitWidth(font: BaseFont) {
  return Math.max(5, Math.round(font.size * 7 / 11))
}

/** Converts a stored column width (characters, as in `<col width>`) to screen pixels the way Excel does. */
export function columnWidthPixels(width: number, font: BaseFont) {
  const digit = digitWidth(font)
  return Math.max(0, Math.trunc(((256 * width + Math.trunc(128 / digit)) / 256) * digit))
}

export function defaultColumnPixels(sheet: Sheet, font: BaseFont) {
  const layout = sheet.layout
  if (layout.defaultColWidth !== null) return columnWidthPixels(layout.defaultColWidth, font)
  return layout.baseColWidth * digitWidth(font) + 8
}

export function defaultRowPoints(sheet: Sheet, font: BaseFont) {
  return sheet.layout.defaultRowHeight ?? Math.round(font.size * 15 / 11 * 4) / 4
}

export const pointsToPixels = (points: number) => Math.round(points * 4 / 3)

function columnInfo(sheet: Sheet, col: number) {
  for (const info of sheet.layout.columns) if (col >= info.min && col <= info.max) return info
  return null
}

/** Column widths in pixels for columns 1..count (index 0 unused); hidden columns are 0. */
export function columnPixels(workbook: Workbook, sheet: Sheet, count: number) {
  const fallback = defaultColumnPixels(sheet, workbook.baseFont)
  const widths = new Array<number>(count + 1).fill(fallback)
  widths[0] = 0
  for (const info of sheet.layout.columns) {
    const pixels = info.hidden ? 0 : info.width !== null ? columnWidthPixels(info.width, workbook.baseFont) : fallback
    for (let col = Math.max(1, info.min); col <= Math.min(count, info.max); col++) widths[col] = pixels
  }
  return widths
}

/** Row tops in pixels: `tops[r - 1]` is the top of row r and `tops[r]` its bottom, starting at `start`. Hidden rows have no height. */
export function rowTops(workbook: Workbook, sheet: Sheet, count: number, start: number) {
  const tops = new Float64Array(count + 1)
  const fallback = pointsToPixels(defaultRowPoints(sheet, workbook.baseFont))
  const { rowHeights, hiddenRows } = sheet.layout
  tops[0] = start
  for (let row = 1; row <= count; row++) {
    const height = hiddenRows.has(row) ? 0 : rowHeights.has(row) ? pointsToPixels(rowHeights.get(row)!) : fallback
    tops[row] = tops[row - 1] + height
  }
  return tops
}

/** The style a cell shows: its own, else its row's, else its column's. */
export function styleIndexAt(sheet: Sheet, row: number, col: number): number {
  const cell = sheet.cells.get(`${row}:${col}`)
  if (cell) return cell.s
  const rowStyle = sheet.layout.rowStyles.get(row)
  if (rowStyle !== undefined) return rowStyle
  return columnInfo(sheet, col)?.style ?? 0
}

export function styleAt(workbook: Workbook, sheet: Sheet, row: number, col: number): CellXf | undefined {
  return workbook.xfs[styleIndexAt(sheet, row, col)]
}

/** The merged area a cell belongs to, if any. */
export function mergeAt(sheet: Sheet, row: number, col: number): Area | null {
  for (const area of sheet.merged) if (row >= area.r1 && row <= area.r2 && col >= area.c1 && col <= area.c2) return area
  return null
}

/** Merged areas that touch a window of the sheet. */
export function mergesIn(sheet: Sheet, window: Area) {
  return sheet.merged.filter(area => area.r2 >= window.r1 && area.r1 <= window.r2 && area.c2 >= window.c1 && area.c1 <= window.c2 && (area.r2 > area.r1 || area.c2 > area.c1))
}

/** A CSS font-family stack for an Excel font name, with metric-compatible fallbacks. */
export function fontStack(name: string | null) {
  const fallbacks = "Calibri, Carlito, 'Segoe UI', Arial, sans-serif"
  if (!name) return `'TL Fox Dollar', ${fallbacks}`
  return `'TL Fox Dollar', "${name.replace(/["\\]/g, '')}", ${fallbacks}`
}
