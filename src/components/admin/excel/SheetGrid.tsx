import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, ReactNode } from 'react'
import { ruleCoverage } from '@/lib/excel/analyze'
import { engineFor, isError, showScalar } from '@/lib/excel/calc'
import { conditionalLooks } from '@/lib/excel/cf-render'
import { columnPixels, defaultRowPoints, fontStack, mergeAt, mergesIn, pointsToPixels, rowTops, styleAt } from '@/lib/excel/layout'
import { MAX_COL, MAX_ROW, cellName, indexToCol, type Area } from '@/lib/excel/refs'
import { numberColor, type BorderSide, type CellXf } from '@/lib/excel/styles'
import { displayValue, formatValue, type Sheet, type Workbook } from '@/lib/excel/workbook'
import type { Selection } from './useWorkbench'

const HEAD_H = 22
const HEAD_W = 52
const GRIDLINE = '1px solid #dadcdf'

export type GridCommand = 'copy' | 'copy-formulas' | 'fill-down' | 'fill-right'

type Props = {
  workbook: Workbook
  sheet: Sheet
  selection: Selection | null
  onSelect: (selection: Selection) => void
  onEdit: () => void
  onCommand: (command: GridCommand) => void
  showFormulas: boolean
  showStyles: boolean
  showRules: boolean
  precedents: Set<string>
  dependents: Set<string>
  odd: Set<string>
}

let measurer: CanvasRenderingContext2D | null | undefined
const measured = new Map<string, number>()
function textWidth(text: string, font: string) {
  const key = `${font}|${text}`
  const known = measured.get(key)
  if (known !== undefined) return known
  if (measurer === undefined) measurer = typeof document === 'undefined' ? null : document.createElement('canvas').getContext('2d')
  let width = text.length * 7
  if (measurer) { measurer.font = font; width = measurer.measureText(text).width }
  if (measured.size > 20_000) measured.clear()
  measured.set(key, width)
  return width
}

/** The last index i in 1..count whose start edge `edges[i - 1]` is at or before `value`. */
function locate(edges: ArrayLike<number>, count: number, value: number) {
  let low = 1, high = count
  while (low < high) { const mid = (low + high + 1) >> 1; if (edges[mid - 1] <= value) low = mid; else high = mid - 1 }
  return low
}

const borderCss = (side: BorderSide) => `${side.width}px ${side.style} ${side.color}`
const verticalFlex: Record<string, CSSProperties['alignItems']> = { top: 'flex-start', center: 'center', bottom: 'flex-end', justify: 'center', distributed: 'center' }

function horizontal(xf: CellXf | undefined, kind: 'number' | 'text' | 'center'): CSSProperties['textAlign'] {
  const align = xf?.align
  if (align === 'center' || align === 'centerContinuous' || align === 'distributed') return 'center'
  if (align === 'right') return 'right'
  if (align === 'left' || align === 'fill') return 'left'
  if (align === 'justify') return 'justify'
  return kind === 'number' ? 'right' : kind === 'center' ? 'center' : 'left'
}

export function SheetGrid({ workbook, sheet, selection, onSelect, onEdit, onCommand, showFormulas, showStyles, showRules, precedents, dependents, odd }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, left: 0, width: 800, height: 600 })
  const paper = showStyles
  const rows = Math.min(MAX_ROW, Math.max(sheet.maxRow + 30, 60))
  const cols = Math.min(MAX_COL, Math.max(sheet.maxCol + 6, 16))
  const offsets = useMemo(() => {
    const widths = columnPixels(workbook, sheet, cols)
    const list = [HEAD_W]
    for (let col = 1; col <= cols; col++) list.push(list[col - 1] + widths[col])
    return list
  }, [workbook, sheet, cols])
  const tops = useMemo(() => rowTops(workbook, sheet, rows, HEAD_H), [workbook, sheet, rows])
  const rowHeight = (row: number) => tops[row] - tops[row - 1]
  const colWidth = (col: number) => offsets[col] - offsets[col - 1]
  const typicalRow = Math.max(16, pointsToPixels(defaultRowPoints(sheet, workbook.baseFont)))

  useEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setView(current => ({ ...current, width: element.clientWidth, height: element.clientHeight }))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const follow = useRef<{ row: number; col: number } | 'none' | null>(null)
  useEffect(() => {
    const element = box.current
    const target = follow.current
    follow.current = null
    if (!element || !selection || selection.sheet !== sheet.name || target === 'none') return
    const spot = target ?? { row: selection.row, col: selection.col }
    const row = Math.max(1, Math.min(spot.row, rows)), col = Math.max(1, Math.min(spot.col, cols))
    const top = tops[row - 1], bottom = tops[row], left = offsets[col - 1], right = offsets[col]
    if (top < element.scrollTop + HEAD_H) element.scrollTop = Math.max(0, top - HEAD_H - 20)
    else if (bottom > element.scrollTop + element.clientHeight) element.scrollTop = bottom - element.clientHeight + 40
    if (left < element.scrollLeft + HEAD_W) element.scrollLeft = Math.max(0, left - HEAD_W - 20)
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth + 40
  }, [selection, sheet.name, offsets, tops, rows, cols])

  const firstRow = locate(tops, rows, view.top + HEAD_H)
  const lastRow = Math.min(rows, locate(tops, rows, view.top + view.height) + 1)
  const firstCol = locate(offsets, cols, view.left + HEAD_W)
  const lastCol = Math.min(cols, locate(offsets, cols, view.left + view.width) + 1)
  const coverage = useMemo(() => showRules ? new Map<string, number>() : ruleCoverage(sheet, { r1: firstRow, c1: firstCol, r2: lastRow, c2: lastCol }), [sheet, firstRow, firstCol, lastRow, lastCol, showRules])
  const looks = useMemo(() => {
    if (!showRules) return null
    try { return conditionalLooks(workbook, sheet, { r1: firstRow, c1: firstCol, r2: lastRow, c2: lastCol }) } catch { return null }
  }, [workbook, sheet, firstRow, firstCol, lastRow, lastCol, showRules])
  const engine = engineFor(workbook)

  const active = selection && selection.sheet === sheet.name ? selection : null
  const range = active ? { r1: Math.min(active.row, active.endRow), r2: Math.max(active.row, active.endRow), c1: Math.min(active.col, active.endCol), c2: Math.max(active.col, active.endCol) } : null

  const lastDataRow = Math.max(1, sheet.maxRow), lastDataCol = Math.max(1, sheet.maxCol)
  const pick = (row: number, col: number, extend: boolean) => {
    follow.current = { row, col }
    if (extend && active) { onSelect({ ...active, endRow: row, endCol: col }); return }
    const merge = mergeAt(sheet, row, col)
    if (merge) { row = merge.r1; col = merge.c1 }
    onSelect({ sheet: sheet.name, row, col, endRow: row, endCol: col })
  }
  const selectColumns = (from: number, to: number) => { follow.current = 'none'; onSelect({ sheet: sheet.name, row: 1, col: from, endRow: lastDataRow, endCol: to }) }
  const selectRows = (from: number, to: number) => { follow.current = 'none'; onSelect({ sheet: sheet.name, row: from, col: 1, endRow: to, endCol: lastDataCol }) }
  const selectAll = () => { follow.current = 'none'; onSelect({ sheet: sheet.name, row: 1, col: 1, endRow: lastDataRow, endCol: lastDataCol }) }

  const filled = (row: number, col: number) => {
    const cell = sheet.cells.get(`${row}:${col}`)
    return Boolean(cell && (cell.formula !== null || (cell.value !== null && cell.value !== '')))
  }
  const edge = (row: number, col: number, dRow: number, dCol: number) => {
    const maxR = Math.max(rows, lastDataRow), maxC = Math.max(cols, lastDataCol)
    const inside = (r: number, c: number) => r >= 1 && c >= 1 && r <= maxR && c <= maxC
    let r = row, c = col
    if (!inside(r + dRow, c + dCol)) return { row: r, col: c }
    if (filled(r, c) && filled(r + dRow, c + dCol)) {
      while (inside(r + dRow, c + dCol) && filled(r + dRow, c + dCol)) { r += dRow; c += dCol }
      return { row: r, col: c }
    }
    r += dRow; c += dCol
    const limitR = dRow > 0 ? lastDataRow : 1, limitC = dCol > 0 ? lastDataCol : 1
    while (!filled(r, c) && inside(r + dRow, c + dCol) && (dRow === 0 || (dRow > 0 ? r < limitR : r > limitR)) && (dCol === 0 || (dCol > 0 ? c < limitC : c > limitC))) { r += dRow; c += dCol }
    return { row: r, col: c }
  }

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active) return
    const ctrl = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (ctrl && !event.altKey) {
      if (key === 'a') { event.preventDefault(); selectAll(); return }
      if (key === 'c') { event.preventDefault(); onCommand(event.shiftKey ? 'copy-formulas' : 'copy'); return }
      if (key === 'd') { event.preventDefault(); onCommand('fill-down'); return }
      if (key === 'r') { event.preventDefault(); onCommand('fill-right'); return }
      if (event.key === ' ') { event.preventDefault(); selectColumns(Math.min(active.col, active.endCol), Math.max(active.col, active.endCol)); return }
      if (event.key === 'Home') { event.preventDefault(); pick(1, 1, event.shiftKey); return }
      if (event.key === 'End') { event.preventDefault(); pick(lastDataRow, lastDataCol, event.shiftKey); return }
    }
    if (event.shiftKey && event.key === ' ') { event.preventDefault(); selectRows(Math.min(active.row, active.endRow), Math.max(active.row, active.endRow)); return }
    if (event.key === 'Escape') { event.preventDefault(); pick(active.row, active.col, false); return }
    if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); onEdit(); return }
    const page = Math.max(1, Math.floor(view.height / typicalRow) - 2)
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, event.shiftKey ? -1 : 1], PageUp: [-page, 0], PageDown: [page, 0] }
    const extend = event.shiftKey && event.key !== 'Tab'
    const base = extend ? { row: active.endRow, col: active.endCol } : { row: active.row, col: active.col }
    if (event.key === 'Home') { event.preventDefault(); pick(base.row, 1, extend); return }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    if (ctrl && event.key.startsWith('Arrow')) {
      const target = edge(base.row, base.col, Math.sign(move[0]), Math.sign(move[1]))
      pick(target.row, target.col, extend)
      return
    }
    let row = Math.max(1, Math.min(rows, base.row + move[0])), col = Math.max(1, Math.min(cols, base.col + move[1]))
    const merge = !extend && mergeAt(sheet, base.row, base.col)
    if (merge && move[0] > 0) row = Math.min(rows, merge.r2 + move[0])
    if (merge && move[1] > 0) col = Math.min(cols, merge.c2 + move[1])
    const dRow = Math.sign(move[0]), dCol = Math.sign(move[1])
    while (dRow && rowHeight(row) === 0 && row + dRow >= 1 && row + dRow <= rows) row += dRow
    while (dCol && colWidth(col) === 0 && col + dCol >= 1 && col + dCol <= cols) col += dCol
    pick(row, col, extend)
  }

  const drag = useRef<{ kind: 'cell' | 'row' | 'col'; anchorRow: number; anchorCol: number; x: number; y: number; last?: string } | null>(null)
  const hit = (clientX: number, clientY: number) => {
    const element = box.current!
    const rect = element.getBoundingClientRect()
    const localX = clientX - rect.left - element.clientLeft, localY = clientY - rect.top - element.clientTop
    const x = localX + element.scrollLeft, y = localY + element.scrollTop
    return { row: locate(tops, rows, y), col: locate(offsets, cols, x), rowHead: localX < HEAD_W, colHead: localY < HEAD_H, localX, localY }
  }
  const followNone = () => { follow.current = 'none' }
  const latest = useRef({ onSelect, followNone, sheetName: sheet.name, lastDataRow, lastDataCol, hit })
  latest.current = { onSelect, followNone, sheetName: sheet.name, lastDataRow, lastDataCol, hit }

  useEffect(() => {
    let frame = 0
    const extendTo = (clientX: number, clientY: number) => {
      const state = drag.current
      if (!state || !box.current) return
      latest.current.followNone()
      const { onSelect: select, sheetName, lastDataRow: lastRow, lastDataCol: lastCol, hit: spotAt } = latest.current
      const spot = spotAt(clientX, clientY)
      const mark = `${spot.row}:${spot.col}`
      if (state.last === mark) return
      state.last = mark
      if (state.kind === 'col') select({ sheet: sheetName, row: 1, col: state.anchorCol, endRow: lastRow, endCol: spot.col })
      else if (state.kind === 'row') select({ sheet: sheetName, row: state.anchorRow, col: 1, endRow: spot.row, endCol: lastCol })
      else select({ sheet: sheetName, row: state.anchorRow, col: state.anchorCol, endRow: spot.row, endCol: spot.col })
    }
    const scrollTick = () => {
      frame = 0
      const state = drag.current, element = box.current
      if (!state || !element) return
      const rect = element.getBoundingClientRect()
      const dx = state.x < rect.left + HEAD_W ? -1 : state.x > rect.right - 12 ? 1 : 0
      const dy = state.y < rect.top + HEAD_H ? -1 : state.y > rect.bottom - 12 ? 1 : 0
      if (!dx && !dy) return
      element.scrollLeft += dx * 24
      element.scrollTop += dy * 20
      extendTo(state.x, state.y)
      frame = requestAnimationFrame(scrollTick)
    }
    const onMove = (event: globalThis.MouseEvent) => {
      if (!drag.current) return
      drag.current.x = event.clientX
      drag.current.y = event.clientY
      extendTo(event.clientX, event.clientY)
      if (!frame) frame = requestAnimationFrame(scrollTick)
    }
    const onUp = () => { drag.current = null; if (frame) cancelAnimationFrame(frame); frame = 0 }
    window.addEventListener('mousemove', onMove)
    window.addEventListener('mouseup', onUp)
    return () => { window.removeEventListener('mousemove', onMove); window.removeEventListener('mouseup', onUp); if (frame) cancelAnimationFrame(frame) }
  }, [])

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !box.current) return
    const element = box.current
    if (event.clientX - element.getBoundingClientRect().left > element.clientLeft + element.clientWidth || event.clientY - element.getBoundingClientRect().top > element.clientTop + element.clientHeight) return
    event.preventDefault()
    element.focus({ preventScroll: true })
    const spot = hit(event.clientX, event.clientY)
    if (spot.rowHead && spot.colHead) { selectAll(); return }
    if (spot.colHead) {
      const anchor = event.shiftKey && active ? active.col : spot.col
      selectColumns(anchor, spot.col)
      drag.current = { kind: 'col', anchorRow: 1, anchorCol: anchor, x: event.clientX, y: event.clientY }
      return
    }
    if (spot.rowHead) {
      const anchor = event.shiftKey && active ? active.row : spot.row
      selectRows(anchor, spot.row)
      drag.current = { kind: 'row', anchorRow: anchor, anchorCol: 1, x: event.clientX, y: event.clientY }
      return
    }
    pick(spot.row, spot.col, event.shiftKey)
    follow.current = 'none'
    drag.current = { kind: 'cell', anchorRow: event.shiftKey && active ? active.row : spot.row, anchorCol: event.shiftKey && active ? active.col : spot.col, x: event.clientX, y: event.clientY }
  }

  const merges = mergesIn(sheet, { r1: firstRow, c1: firstCol, r2: lastRow, c2: lastCol })
  const covered = new Set<string>()
  for (const area of merges) {
    for (let row = Math.max(area.r1, firstRow); row <= Math.min(area.r2, lastRow); row++) {
      for (let col = Math.max(area.c1, firstCol); col <= Math.min(area.c2, lastCol); col++) covered.add(`${row}:${col}`)
    }
  }
  const baseSize = Math.round(workbook.baseFont.size * 4 / 3 * 10) / 10
  const baseFamily = fontStack(workbook.baseFont.name)
  const noGrid = new Set<string>()

  type Shown = { text: string; value: unknown; numeric: boolean; recalc: boolean }
  const shownAt = (row: number, col: number): Shown => {
    const cell = sheet.cells.get(`${row}:${col}`)
    const recalc = cell?.formula !== null && cell?.formula !== undefined && engine.recalculated(sheet.name, row, col)
    const value = recalc ? engine.cell(sheet.name, row, col) : cell?.value ?? null
    let text: string
    if (showFormulas && cell?.formula !== null && cell?.formula !== undefined) text = `=${cell.formula}`
    else if (recalc) text = typeof value === 'number' ? formatValue(workbook, value, cell!.s) : String(showScalar(value as Parameters<typeof showScalar>[0]))
    else text = displayValue(workbook, cell ?? null)
    return { text, value, recalc, numeric: typeof value === 'number' && !(showFormulas && cell?.formula) }
  }
  const fontOf = (xf: CellXf | undefined, bold: boolean, italic: boolean) => {
    const size = xf?.fontSize ? Math.round(xf.fontSize * 4 / 3 * 10) / 10 : baseSize
    return { size, family: xf?.fontName ? fontStack(xf.fontName) : baseFamily, css: `${italic ? 'italic ' : ''}${bold ? '700 ' : ''}${size}px ${xf?.fontName ? fontStack(xf.fontName) : baseFamily}` }
  }

  const renderCell = (row: number, col: number, area: Area | null): { node: ReactNode; spillTo: number } => {
    const key = `${row}:${col}`
    const cell = sheet.cells.get(key)
    const name = cellName(row, col)
    const shown = shownAt(row, col)
    const { recalc, numeric } = shown
    let text = shown.text
    const r2 = area?.r2 ?? row, c2 = area?.c2 ?? col
    const width = offsets[Math.min(c2, cols)] - offsets[col - 1], height = tops[Math.min(r2, rows)] - tops[row - 1]
    const classes = ['xw-cell']
    if (area) classes.push('is-merged')
    if (numeric) classes.push('is-num')
    if (cell?.formula !== null && cell?.formula !== undefined) classes.push('is-formula')
    if (showFormulas && cell?.formula) classes.push('is-formula-text')
    if (cell?.error || (recalc && isError(shown.value as Parameters<typeof isError>[0]))) classes.push('is-error')
    if (recalc) classes.push('is-recalc')
    const look = looks?.get(key)
    if (coverage.has(key) || look?.unknown) classes.push('has-cf')
    if (odd.has(name)) classes.push('is-odd')
    if (precedents.has(name)) classes.push('is-prec')
    if (dependents.has(name)) classes.push('is-dep')
    if (active && active.row >= row && active.row <= r2 && active.col >= col && active.col <= c2) classes.push('is-active')
    const xf = paper ? styleAt(workbook, sheet, row, col) : undefined
    const style: CSSProperties = { top: tops[row - 1], left: offsets[col - 1], width, height }
    const textStyle: CSSProperties = {}
    const fill = look?.fill ?? xf?.fill ?? null
    if (fill) style.background = fill
    const bold = Boolean(look?.bold ?? xf?.bold), italic = Boolean(look?.italic ?? xf?.italic)
    const font = paper ? fontOf(xf, bold, italic) : null
    const color = look?.font ?? (typeof shown.value === 'number' && xf ? numberColor(shown.value, xf.numFmt) : null) ?? xf?.font ?? null
    if (color) style.color = color
    else if (!paper && fill) style.color = '#111'
    if (bold) style.fontWeight = 700
    if (italic) style.fontStyle = 'italic'
    if (font) { style.fontSize = font.size; style.fontFamily = font.family }
    const underline = look?.underline ?? xf?.underline, strike = look?.strike ?? xf?.strike
    const decorations = [underline && 'underline', strike && 'line-through'].filter(Boolean)
    if (decorations.length) { textStyle.textDecorationLine = decorations.join(' '); if (xf?.doubleUnderline && underline) textStyle.textDecorationStyle = 'double' }
    const kind = numeric ? 'number' : typeof shown.value === 'boolean' || cell?.error ? 'center' : 'text'
    const align = paper ? horizontal(xf, kind) : numeric ? 'right' : 'left'
    textStyle.textAlign = align
    if (xf?.vertical && verticalFlex[xf.vertical]) style.alignItems = verticalFlex[xf.vertical]
    if (xf?.wrap || xf?.align === 'justify' || xf?.vertical === 'justify') classes.push('is-wrap')
    if (xf?.indent) { if (align === 'right') textStyle.paddingRight = xf.indent * 9; else textStyle.paddingLeft = xf.indent * 9 }
    if (look?.bar) style.backgroundImage = `linear-gradient(90deg, ${look.bar.color}cc ${look.bar.pct}%, transparent ${look.bar.pct}%)`
    let spillTo = c2
    if (paper && font && text) {
      const room = width - 6 - (xf?.indent ?? 0) * 9
      const needed = textWidth(text, font.css)
      if (numeric && needed > room && xf?.numFmt && xf.numFmt !== 'General') text = '#'.repeat(Math.max(1, Math.floor(room / Math.max(1, textWidth('#', font.css)))))
      else if (!numeric && !area && align === 'left' && !classes.includes('is-wrap') && needed > room) {
        let reach = width
        while (reach - 6 < needed && spillTo < cols && !filled(row, spillTo + 1) && !(looks?.get(`${row}:${spillTo + 1}`)?.fill) && !styleAt(workbook, sheet, row, spillTo + 1)?.fill && !mergeAt(sheet, row, spillTo + 1)) {
          spillTo++
          reach += colWidth(spillTo)
        }
        if (spillTo > col) { classes.push('is-spill'); textStyle.width = reach - 6; textStyle.flex = 'none'; for (let at = col; at < spillTo; at++) noGrid.add(`${row}:${at}`) }
      }
    }
    if (paper) {
      const gridline = sheet.layout.showGridLines ? GRIDLINE : 'none'
      const right = xf?.border.right ?? styleAt(workbook, sheet, row, c2 + 1)?.border.left ?? null
      const bottom = styleAt(workbook, sheet, r2, col)?.border.bottom ?? styleAt(workbook, sheet, r2 + 1, col)?.border.top ?? null
      const rightSide = area ? styleAt(workbook, sheet, row, c2)?.border.right ?? styleAt(workbook, sheet, row, c2 + 1)?.border.left ?? null : right
      style.borderRight = rightSide ? borderCss(rightSide) : noGrid.has(key) ? 'none' : gridline
      style.borderBottom = bottom ? borderCss(bottom) : gridline
      if (col === 1 && xf?.border.left) style.borderLeft = borderCss(xf.border.left)
      if (row === 1 && xf?.border.top) style.borderTop = borderCss(xf.border.top)
    }
    const [icon, iconColor] = look?.icon ? look.icon.split('|') : [null, null]
    const title = cell?.formula ? `${name}: =${cell.formula}${recalc ? '\nCalculated here after your edits; Excel recalculates when it opens the file.' : ''}` : undefined
    return {
      spillTo,
      node: <div key={key} className={classes.join(' ')} style={style} title={title} onDoubleClick={() => onEdit()}>
        <span className="xw-v" style={textStyle}>{icon && <span className="xw-icon" style={{ color: iconColor ?? undefined }}>{icon}</span>}{text}</span>
      </div>,
    }
  }

  const cells: ReactNode[] = []
  for (let row = firstRow; row <= lastRow; row++) {
    if (rowHeight(row) === 0) continue
    if (paper) {
      for (let col = firstCol - 1; col >= Math.max(1, firstCol - 12); col--) {
        if (!filled(row, col)) continue
        if (colWidth(col) > 0 && !covered.has(`${row}:${col}`)) {
          const source = renderCell(row, col, null)
          if (source.spillTo >= firstCol) cells.push(source.node)
        }
        break
      }
    }
    for (let col = firstCol; col <= lastCol; col++) {
      if (colWidth(col) === 0 || covered.has(`${row}:${col}`)) continue
      cells.push(renderCell(row, col, null).node)
    }
  }
  for (const area of merges) cells.push(renderCell(area.r1, area.c1, area).node)

  let overlay: ReactNode = null
  if (range && (range.r1 !== range.r2 || range.c1 !== range.c2)) {
    const merge = mergeAt(sheet, range.r1, range.c1)
    const isMerge = merge && merge.r1 === range.r1 && merge.c1 === range.c1 && merge.r2 === range.r2 && merge.c2 === range.c2
    const r2 = Math.min(range.r2, rows), c2 = Math.min(range.c2, cols)
    if (!isMerge && range.r1 <= rows && range.c1 <= cols) overlay = <div className="xw-sel" style={{ top: tops[range.r1 - 1], left: offsets[range.c1 - 1], width: offsets[c2] - offsets[range.c1 - 1], height: tops[r2] - tops[range.r1 - 1] }} aria-hidden/>
  }

  const heads = []
  for (let col = firstCol; col <= lastCol; col++) if (colWidth(col) > 0) heads.push(<div key={`c${col}`} className={`xw-head is-col${range && col >= range.c1 && col <= range.c2 ? ' is-sel' : ''}`} style={{ top: view.top, left: offsets[col - 1], width: colWidth(col), height: HEAD_H }}>{indexToCol(col)}</div>)
  for (let row = firstRow; row <= lastRow; row++) if (rowHeight(row) > 0) heads.push(<div key={`r${row}`} className={`xw-head is-row${range && row >= range.r1 && row <= range.r2 ? ' is-sel' : ''}`} style={{ top: tops[row - 1], left: view.left, width: HEAD_W, height: rowHeight(row) }}>{row}</div>)

  return <div ref={box} className={`xw-grid${paper ? ' is-paper' : ''}`} tabIndex={0} role="grid" aria-label={`${sheet.name} cells`} aria-rowcount={rows} aria-colcount={cols} aria-multiselectable="true"
    onMouseDown={onMouseDown}
    onScroll={event => { const element = event.currentTarget; setView(current => ({ ...current, top: element.scrollTop, left: element.scrollLeft })) }} onKeyDown={onKey}>
    <div className="xw-grid-inner" style={{ width: offsets[cols], height: tops[rows] }}>
      {cells}
      {overlay}
      {heads}
      <div className="xw-head xw-corner" style={{ top: view.top, left: view.left, width: HEAD_W, height: HEAD_H, position: 'absolute' }} title="Select all" aria-hidden/>
    </div>
  </div>
}
