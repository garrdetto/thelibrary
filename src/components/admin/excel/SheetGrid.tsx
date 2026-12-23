import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent, PointerEvent, ReactNode } from 'react'
import { ChevronDown, Filter } from 'lucide-react'
import { ruleCoverage } from '@/lib/excel/analyze'
import { engineFor, isError, showScalar } from '@/lib/excel/calc'
import { conditionalLooks, type Look } from '@/lib/excel/cf-render'
import { editText, type DateOrder } from '@/lib/excel/cells'
import { listOptions, validationAt } from '@/lib/excel/choices'
import { columnPixels, defaultRowPoints, fontStack, mergeAt, mergesIn, pointsToPixels, rowTops, styleAt, styleIndexAt } from '@/lib/excel/layout'
import { MAX_COL, MAX_ROW, areaName, cellName, indexToCol, type Area } from '@/lib/excel/refs'
import { numberColor, type BorderSide, type CellXf } from '@/lib/excel/styles'
import { displayValue, formatValue, type Sheet, type Workbook } from '@/lib/excel/workbook'
import type { Selection } from './useWorkbench'
import { assistContext } from './CellPanel'
import { CellEditor, type EditorHandle, type EditorMove } from './CellEditor'

const HEAD_H = 22
const HEAD_W = 52
const GRIDLINE = '1px solid #dadcdf'

export type EditRequest = { nonce: number; text?: string; list?: boolean }

type Props = {
  workbook: Workbook
  sheet: Sheet
  selection: Selection | null
  onSelect: (selection: Selection) => void
  onShortcut: (event: globalThis.KeyboardEvent) => boolean
  onCommit: (row: number, col: number, text: string, fill: boolean) => string | null
  onToggle: (row: number, col: number) => void
  onFill: (source: Area, target: Area, copy: boolean) => void
  onResize: (axis: 'rows' | 'cols', indexes: number[], pixels: number | null) => void
  onMenu: (x: number, y: number) => void
  onFilterMenu: (col: number, x: number, y: number) => void
  editRequest: EditRequest | null
  marked: Area | null
  zoom: number
  dark: boolean
  focusCell: boolean
  dateOrder: DateOrder
  enterMove: 'down' | 'right' | 'stay'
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

export function SheetGrid({ workbook, sheet, selection, onSelect, onShortcut, onCommit, onToggle, onFill, onResize, onMenu, onFilterMenu, editRequest, marked, zoom, dark, focusCell, dateOrder, enterMove, showFormulas, showStyles, showRules, precedents, dependents, odd }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, left: 0, width: 800, height: 600 })
  const paper = showStyles
  const scale = zoom / 100
  const [edit, setEdit] = useState<{ row: number; col: number; text: string; typed: boolean; list: boolean } | null>(null)
  const editor = useRef<EditorHandle>(null)
  const [sizing, setSizing] = useState<{ axis: 'rows' | 'cols'; index: number; pixels: number } | null>(null)
  const [filling, setFilling] = useState<Area | null>(null)
  const pointer = useRef('mouse')
  const tabStart = useRef<number | null>(null)
  const context = useMemo(() => assistContext(workbook), [workbook])
  const rows = Math.min(MAX_ROW, Math.max(sheet.maxRow + 30, 60))
  const cols = Math.min(MAX_COL, Math.max(sheet.maxCol + 6, 16))
  const offsets = useMemo(() => {
    const widths = columnPixels(workbook, sheet, cols)
    const list = [HEAD_W]
    for (let col = 1; col <= cols; col++) list.push(list[col - 1] + Math.round(widths[col] * scale))
    return list
  }, [workbook, sheet, cols, scale])
  const tops = useMemo(() => {
    const edges = rowTops(workbook, sheet, rows, HEAD_H)
    if (scale !== 1) for (let row = 1, plain = edges[0]; row <= rows; row++) { const bottom = edges[row]; edges[row] = edges[row - 1] + Math.round((bottom - plain) * scale); plain = bottom }
    return edges
  }, [workbook, sheet, rows, scale])
  const rowHeight = (row: number) => tops[row] - tops[row - 1]
  const colWidth = (col: number) => offsets[col] - offsets[col - 1]
  const typicalRow = Math.max(16, pointsToPixels(defaultRowPoints(sheet, workbook.baseFont)) * scale)

  useEffect(() => {
    const element = box.current
    if (!element) return
    const measure = () => setView(current => ({ ...current, width: element.clientWidth, height: element.clientHeight }))
    measure()
    const observer = new ResizeObserver(measure)
    observer.observe(element)
    return () => observer.disconnect()
  }, [])

  const wantRows = Math.min(sheet.layout.frozenRows, rows - 1), wantCols = Math.min(sheet.layout.frozenCols, cols - 1)
  const fr = tops[wantRows] - HEAD_H < (view.height - HEAD_H) * 0.7 ? wantRows : 0, fc = offsets[wantCols] - HEAD_W < (view.width - HEAD_W) * 0.7 ? wantCols : 0
  const edgeTop = tops[fr], edgeLeft = offsets[fc]

  const follow = useRef<{ row: number; col: number } | 'none' | null>(null)
  useEffect(() => {
    const element = box.current
    const target = follow.current
    follow.current = null
    if (!element || !selection || selection.sheet !== sheet.name || target === 'none') return
    const spot = target ?? { row: selection.row, col: selection.col }
    const row = Math.max(1, Math.min(spot.row, rows)), col = Math.max(1, Math.min(spot.col, cols))
    const top = tops[row - 1], bottom = tops[row], left = offsets[col - 1], right = offsets[col]
    if (row > fr) {
      if (top < element.scrollTop + edgeTop) element.scrollTop = Math.max(0, top - edgeTop)
      else if (bottom > element.scrollTop + element.clientHeight) element.scrollTop = bottom - element.clientHeight + 40
    }
    if (col > fc) {
      if (left < element.scrollLeft + edgeLeft) element.scrollLeft = Math.max(0, left - edgeLeft)
      else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth + 40
    }
  }, [selection, sheet.name, offsets, tops, rows, cols, fr, fc, edgeTop, edgeLeft])

  const firstRow = Math.max(fr + 1, locate(tops, rows, view.top + edgeTop))
  const lastRow = Math.min(rows, locate(tops, rows, view.top + view.height) + 1)
  const firstCol = Math.max(fc + 1, locate(offsets, cols, view.left + edgeLeft))
  const lastCol = Math.min(cols, locate(offsets, cols, view.left + view.width) + 1)
  const regions = useMemo((): Area[] => [
    { r1: firstRow, r2: lastRow, c1: firstCol, c2: lastCol },
    ...(fr ? [{ r1: 1, r2: fr, c1: firstCol, c2: lastCol }] : []), ...(fc ? [{ r1: firstRow, r2: lastRow, c1: 1, c2: fc }] : []), ...(fr && fc ? [{ r1: 1, r2: fr, c1: 1, c2: fc }] : []),
  ], [firstRow, lastRow, firstCol, lastCol, fr, fc])
  const coverage = useMemo(() => new Set(showRules ? [] : regions.flatMap(region => [...ruleCoverage(sheet, region).keys()])), [sheet, regions, showRules])
  const looks = useMemo(() => {
    if (!showRules) return null
    const all = new Map<string, Look>()
    try { for (const region of regions) for (const [key, look] of conditionalLooks(workbook, sheet, region)) all.set(key, look) } catch { return all }
    return all
  }, [workbook, sheet, regions, showRules])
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

  const openEditor = (row: number, col: number, options: { text?: string; list?: boolean } = {}) => {
    const merge = mergeAt(sheet, row, col)
    const spot = merge ? { row: merge.r1, col: merge.c1 } : { row, col }
    setEdit({ ...spot, text: options.text ?? editText(workbook, sheet, spot.row, spot.col, dateOrder), typed: options.text !== undefined, list: Boolean(options.list) })
  }
  const handled = useRef(editRequest?.nonce ?? 0)
  useEffect(() => {
    if (!editRequest || handled.current === editRequest.nonce || !active) return
    handled.current = editRequest.nonce
    openEditor(active.row, active.col, editRequest)
  })
  useEffect(() => { setEdit(null) }, [sheet.name])

  const stepFrom = (base: { row: number; col: number }, dRow: number, dCol: number) => {
    let row = Math.max(1, Math.min(rows, base.row + dRow)), col = Math.max(1, Math.min(cols, base.col + dCol))
    while (dRow && rowHeight(row) === 0 && row + Math.sign(dRow) >= 1 && row + Math.sign(dRow) <= rows) row += Math.sign(dRow)
    while (dCol && colWidth(col) === 0 && col + Math.sign(dCol) >= 1 && col + Math.sign(dCol) <= cols) col += Math.sign(dCol)
    return { row, col }
  }
  const afterEnter = (from: { row: number; col: number }, back = false) => {
    const start = tabStart.current
    tabStart.current = null
    const base = start !== null && enterMove === 'down' ? { ...from, col: start } : from
    const way = back ? -1 : 1
    const next = enterMove === 'stay' ? from : enterMove === 'right' ? stepFrom(base, 0, way) : stepFrom(base, way, 0)
    pick(next.row, next.col, false)
  }
  const commitEdit = (text: string, move: EditorMove, fill: boolean) => {
    if (!edit) return null
    const failure = onCommit(edit.row, edit.col, text, fill)
    if (failure) return failure
    setEdit(null)
    if (move === 'leave') return null
    box.current?.focus({ preventScroll: true })
    if (move === 'enter') afterEnter(edit)
    else if (move !== 'stay') {
      if ((move === 'right' || move === 'left') && tabStart.current === null) tabStart.current = edit.col
      const next = stepFrom(edit, move === 'down' ? 1 : move === 'up' ? -1 : 0, move === 'right' ? 1 : move === 'left' ? -1 : 0)
      pick(next.row, next.col, false)
    }
    return null
  }

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active || event.target !== box.current) return
    if (onShortcut(event.nativeEvent)) { event.preventDefault(); return }
    const ctrl = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (ctrl && !event.altKey) {
      if (key === 'a') { event.preventDefault(); selectAll(); return }
      if (event.key === ' ') { event.preventDefault(); selectColumns(Math.min(active.col, active.endCol), Math.max(active.col, active.endCol)); return }
      if (event.key === 'Home') { event.preventDefault(); pick(1, 1, event.shiftKey); return }
      if (event.key === 'End') { event.preventDefault(); pick(lastDataRow, lastDataCol, event.shiftKey); return }
    }
    if (event.shiftKey && event.key === ' ') { event.preventDefault(); selectRows(Math.min(active.row, active.endRow), Math.max(active.row, active.endRow)); return }
    if (event.key === 'Escape') { event.preventDefault(); pick(active.row, active.col, false); return }
    if (event.key === 'F2') { event.preventDefault(); openEditor(active.row, active.col); return }
    if (event.key === 'Enter') { event.preventDefault(); afterEnter(active, event.shiftKey); return }
    if (event.key === 'Backspace') { event.preventDefault(); openEditor(active.row, active.col, { text: '' }); return }
    if (event.altKey && event.key === 'ArrowDown') { event.preventDefault(); openEditor(active.row, active.col, { list: true }); return }
    if (event.key === ' ' && !ctrl && styleAt(workbook, sheet, active.row, active.col)?.checkbox) { event.preventDefault(); onToggle(active.row, active.col); return }
    if (event.key.length === 1 && !ctrl && !event.altKey) { event.preventDefault(); openEditor(active.row, active.col, { text: event.key }); return }
    const page = Math.max(1, Math.floor(view.height / typicalRow) - 2)
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, event.shiftKey ? -1 : 1], PageUp: [-page, 0], PageDown: [page, 0] }
    const extend = event.shiftKey && event.key !== 'Tab'
    const base = extend ? { row: active.endRow, col: active.endCol } : { row: active.row, col: active.col }
    if (event.key === 'Home') { event.preventDefault(); pick(base.row, 1, extend); return }
    const move = moves[event.key]
    if (!move || event.altKey) return
    event.preventDefault()
    if (event.key === 'Tab') tabStart.current ??= active.col
    else tabStart.current = null
    if (ctrl && event.key.startsWith('Arrow')) {
      const target = edge(base.row, base.col, Math.sign(move[0]), Math.sign(move[1]))
      pick(target.row, target.col, extend)
      return
    }
    const merge = !extend && mergeAt(sheet, base.row, base.col)
    const from = { row: merge && move[0] > 0 ? merge.r2 : base.row, col: merge && move[1] > 0 ? merge.c2 : base.col }
    const next = stepFrom(from, move[0], move[1])
    pick(next.row, next.col, extend)
  }

  type Drag = { kind: 'cell' | 'row' | 'col' | 'fill' | 'extend' | 'point' | 'size'; anchorRow: number; anchorCol: number; x: number; y: number; last?: string; axis?: 'rows' | 'cols' }
  const drag = useRef<Drag | null>(null)
  const hit = (clientX: number, clientY: number) => {
    const element = box.current!
    const rect = element.getBoundingClientRect()
    const localX = clientX - rect.left - element.clientLeft, localY = clientY - rect.top - element.clientTop
    const x = localX < edgeLeft ? localX : localX + element.scrollLeft, y = localY < edgeTop ? localY : localY + element.scrollTop
    return { row: locate(tops, rows, y), col: locate(offsets, cols, x), rowHead: localX < HEAD_W, colHead: localY < HEAD_H, x, y }
  }
  const fillTarget = (spot: { row: number; col: number }): Area | null => {
    if (!range) return null
    const down = spot.row > range.r2 ? spot.row - range.r2 : spot.row < range.r1 ? range.r1 - spot.row : 0
    const across = spot.col > range.c2 ? spot.col - range.c2 : spot.col < range.c1 ? range.c1 - spot.col : 0
    if (!down && !across) return null
    return down >= across ? { ...range, r1: Math.min(range.r1, spot.row), r2: Math.max(range.r2, spot.row) } : { ...range, c1: Math.min(range.c1, spot.col), c2: Math.max(range.c2, spot.col) }
  }
  const onDrag = (state: Drag, clientX: number, clientY: number) => {
    const spot = hit(clientX, clientY)
    if (state.kind === 'size') {
      const start = state.axis === 'cols' ? offsets[state.anchorCol - 1] : tops[state.anchorRow - 1]
      setSizing({ axis: state.axis!, index: state.axis === 'cols' ? state.anchorCol : state.anchorRow, pixels: Math.max(0, Math.round((state.axis === 'cols' ? spot.x : spot.y) - start)) })
      return
    }
    const mark = `${spot.row}:${spot.col}`
    if (state.last === mark) return
    state.last = mark
    follow.current = 'none'
    if (state.kind === 'fill') setFilling(fillTarget(spot))
    else if (state.kind === 'point') editor.current?.point(areaName({ r1: Math.min(state.anchorRow, spot.row), r2: Math.max(state.anchorRow, spot.row), c1: Math.min(state.anchorCol, spot.col), c2: Math.max(state.anchorCol, spot.col) }), true)
    else if (state.kind === 'col') onSelect({ sheet: sheet.name, row: 1, col: state.anchorCol, endRow: lastDataRow, endCol: spot.col })
    else if (state.kind === 'row') onSelect({ sheet: sheet.name, row: state.anchorRow, col: 1, endRow: spot.row, endCol: lastDataCol })
    else onSelect({ sheet: sheet.name, row: state.anchorRow, col: state.anchorCol, endRow: spot.row, endCol: spot.col })
  }
  const onDrop = (state: Drag, copy: boolean) => {
    if (state.kind === 'fill' && filling && range) {
      onFill(range, filling, copy)
      follow.current = 'none'
      onSelect({ sheet: sheet.name, row: filling.r1, col: filling.c1, endRow: filling.r2, endCol: filling.c2 })
    }
    if (state.kind === 'size' && sizing) {
      const whole = range && (sizing.axis === 'cols' ? range.r1 === 1 && range.r2 >= lastDataRow && sizing.index >= range.c1 && sizing.index <= range.c2 : range.c1 === 1 && range.c2 >= lastDataCol && sizing.index >= range.r1 && sizing.index <= range.r2)
      const [from, to] = whole ? sizing.axis === 'cols' ? [range.c1, range.c2] : [range.r1, range.r2] : [sizing.index, sizing.index]
      onResize(sizing.axis, Array.from({ length: to - from + 1 }, (_, index) => from + index), sizing.pixels / scale)
    }
    setFilling(null)
    setSizing(null)
  }
  const latest = useRef({ onDrag, onDrop })
  latest.current = { onDrag, onDrop }

  useEffect(() => {
    let frame = 0
    const scrollTick = () => {
      frame = 0
      const state = drag.current, element = box.current
      if (!state || !element || state.kind === 'size') return
      const rect = element.getBoundingClientRect()
      const dx = state.x < rect.left + HEAD_W ? -1 : state.x > rect.right - 12 ? 1 : 0
      const dy = state.y < rect.top + HEAD_H ? -1 : state.y > rect.bottom - 12 ? 1 : 0
      if (!dx && !dy) return
      element.scrollLeft += dx * 24
      element.scrollTop += dy * 20
      latest.current.onDrag(state, state.x, state.y)
      frame = requestAnimationFrame(scrollTick)
    }
    const onMove = (event: globalThis.PointerEvent) => {
      const state = drag.current
      if (!state) return
      state.x = event.clientX
      state.y = event.clientY
      latest.current.onDrag(state, event.clientX, event.clientY)
      if (!frame) frame = requestAnimationFrame(scrollTick)
    }
    const onUp = (event: globalThis.MouseEvent) => {
      const state = drag.current
      drag.current = null
      if (frame) cancelAnimationFrame(frame)
      frame = 0
      if (state) latest.current.onDrop(state, event.ctrlKey || event.metaKey)
    }
    const onCancel = () => { drag.current = null; setFilling(null); setSizing(null) }
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('mouseup', onUp)
    window.addEventListener('pointercancel', onCancel)
    return () => { window.removeEventListener('pointermove', onMove); window.removeEventListener('pointerup', onUp); window.removeEventListener('mouseup', onUp); window.removeEventListener('pointercancel', onCancel); if (frame) cancelAnimationFrame(frame) }
  }, [])

  const onMouseDown = (event: MouseEvent<HTMLDivElement>) => {
    if (event.button !== 0 || !box.current) return
    const element = box.current
    if (event.clientX - element.getBoundingClientRect().left > element.clientLeft + element.clientWidth || event.clientY - element.getBoundingClientRect().top > element.clientTop + element.clientHeight) return
    event.preventDefault()
    const spot = hit(event.clientX, event.clientY)
    const inCells = !spot.rowHead && !spot.colHead
    if (edit && inCells && editor.current?.canPoint()) {
      editor.current.point(cellName(spot.row, spot.col), true)
      drag.current = { kind: 'point', anchorRow: spot.row, anchorCol: spot.col, x: event.clientX, y: event.clientY }
      return
    }
    if (edit && editor.current && !editor.current.commit()) return
    element.focus({ preventScroll: true })
    tabStart.current = null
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
    const again = pointer.current === 'touch' && active && range && range.r1 === range.r2 && range.c1 === range.c2 && active.row === spot.row && active.col === spot.col
    if (again) { openEditor(spot.row, spot.col); return }
    pick(spot.row, spot.col, event.shiftKey)
    follow.current = 'none'
    if (pointer.current === 'touch') return
    drag.current = { kind: 'cell', anchorRow: event.shiftKey && active ? active.row : spot.row, anchorCol: event.shiftKey && active ? active.col : spot.col, x: event.clientX, y: event.clientY }
  }
  const onContextMenu = (event: MouseEvent<HTMLDivElement>) => {
    event.preventDefault()
    const spot = hit(event.clientX, event.clientY)
    const inside = range && (spot.colHead || (spot.row >= range.r1 && spot.row <= range.r2)) && (spot.rowHead || (spot.col >= range.c1 && spot.col <= range.c2))
    if (!inside) { if (spot.colHead) selectColumns(spot.col, spot.col); else if (spot.rowHead) selectRows(spot.row, spot.row); else pick(spot.row, spot.col, false) }
    onMenu(event.clientX, event.clientY)
  }
  const startSize = (event: PointerEvent, axis: 'rows' | 'cols', index: number) => {
    event.preventDefault()
    event.stopPropagation()
    drag.current = { kind: 'size', axis, anchorRow: index, anchorCol: index, x: event.clientX, y: event.clientY }
  }
  const startHandle = (event: PointerEvent) => {
    if (!range || !active) return
    event.preventDefault()
    event.stopPropagation()
    drag.current = event.pointerType === 'touch' ? { kind: 'extend', anchorRow: active.row, anchorCol: active.col, x: event.clientX, y: event.clientY } : { kind: 'fill', anchorRow: range.r1, anchorCol: range.c1, x: event.clientX, y: event.clientY }
  }

  const covered = new Set<string>()
  for (const region of regions) for (const area of mergesIn(sheet, region)) {
    for (let row = Math.max(area.r1, region.r1); row <= Math.min(area.r2, region.r2); row++) {
      for (let col = Math.max(area.c1, region.c1); col <= Math.min(area.c2, region.c2); col++) covered.add(`${row}:${col}`)
    }
  }
  const baseSize = Math.round(workbook.baseFont.size * 4 / 3 * 10 * scale) / 10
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
    const size = xf?.fontSize ? Math.round(xf.fontSize * 4 / 3 * 10 * scale) / 10 : baseSize
    return { size, family: xf?.fontName ? fontStack(xf.fontName) : baseFamily, css: `${italic ? 'italic ' : ''}${bold ? '700 ' : ''}${size}px ${xf?.fontName ? fontStack(xf.fontName) : baseFamily}` }
  }

  const filter = sheet.filter
  type Origin = { x: number; y: number }
  const renderCell = (row: number, col: number, area: Area | null, origin: Origin): { node: ReactNode; spillTo: number } => {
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
    const own = styleAt(workbook, sheet, row, col)
    const xf = paper ? own : undefined
    const checkbox = own?.checkbox && !showFormulas && (typeof shown.value === 'boolean' || shown.value === null)
    const filtered = filter && row === filter.area.r1 && col >= filter.area.c1 && col <= filter.area.c2
    const style: CSSProperties = { top: tops[row - 1] - origin.y, left: offsets[col - 1] - origin.x, width, height }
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
      node: <div key={key} className={classes.join(' ')} style={style} title={title} data-cell={name} onDoubleClick={() => { if (!checkbox) openEditor(row, col) }}>
        {checkbox ? <span className="xw-v xw-checkcell" style={textStyle}><span role="checkbox" aria-checked={shown.value === true} aria-label={name} className={shown.value === true ? 'is-on' : ''} onClick={() => onToggle(row, col)}>{shown.value === true ? '✓' : ''}</span></span>
          : <span className="xw-v" style={textStyle}>{icon && <span className="xw-icon" style={{ color: iconColor ?? undefined }}>{icon}</span>}{text}</span>}
        {filtered && <button type="button" tabIndex={-1} className={`xw-filter${filter.columns.some(item => item.col === col) ? ' is-on' : ''}`} aria-label={`Filter ${text || indexToCol(col)}`} onMouseDown={event => event.stopPropagation()} onClick={event => { const rect = event.currentTarget.getBoundingClientRect(); onFilterMenu(col, rect.left, rect.bottom) }}>{filter.columns.some(item => item.col === col) ? <Filter size={11}/> : <ChevronDown size={12}/>}</button>}
      </div>,
    }
  }

  const renderRegion = (region: Area, origin: Origin) => {
    const cells: ReactNode[] = []
    for (let row = region.r1; row <= region.r2; row++) {
      if (rowHeight(row) === 0) continue
      if (paper) {
        const floor = region.c1 > fc + 1 ? fc + 1 : region.c1
        for (let col = region.c1 - 1; col >= Math.max(floor, region.c1 - 12); col--) {
          if (!filled(row, col)) continue
          if (colWidth(col) > 0 && !covered.has(`${row}:${col}`)) {
            const source = renderCell(row, col, null, origin)
            if (source.spillTo >= region.c1) cells.push(source.node)
          }
          break
        }
      }
      for (let col = region.c1; col <= region.c2; col++) {
        if (colWidth(col) === 0 || covered.has(`${row}:${col}`)) continue
        cells.push(renderCell(row, col, null, origin).node)
      }
    }
    for (const area of mergesIn(sheet, region)) cells.push(renderCell(area.r1, area.c1, area, origin).node)
    const boxStyle = (area: Area): CSSProperties => ({ top: tops[Math.min(area.r1, rows) - 1] - origin.y, left: offsets[Math.min(area.c1, cols) - 1] - origin.x, width: offsets[Math.min(area.c2, cols)] - offsets[Math.min(area.c1, cols) - 1], height: tops[Math.min(area.r2, rows)] - tops[Math.min(area.r1, rows) - 1] })
    if (range && active) {
      const merge = mergeAt(sheet, range.r1, range.c1)
      const isMerge = merge && merge.r1 === range.r1 && merge.c1 === range.c1 && merge.r2 === range.r2 && merge.c2 === range.c2
      const single = (range.r1 === range.r2 && range.c1 === range.c2) || isMerge
      if (focusCell) cells.push(<div key="focus-row" className="xw-cross" style={boxStyle({ r1: active.row, r2: active.row, c1: 1, c2: cols })} aria-hidden/>, <div key="focus-col" className="xw-cross" style={boxStyle({ r1: 1, r2: rows, c1: active.col, c2: active.col })} aria-hidden/>)
      if (!single && range.r1 <= rows && range.c1 <= cols) cells.push(<div key="sel" className="xw-sel" style={boxStyle(range)} aria-hidden/>)
      if (!edit && !filling && range.r2 <= rows && range.c2 <= cols) cells.push(<div key="handle" className="xw-handle" title="Drag to fill (Ctrl copies instead of continuing the series)" style={{ top: tops[range.r2] - origin.y, left: offsets[range.c2] - origin.x }} onPointerDown={startHandle} onMouseDown={event => { event.stopPropagation(); event.preventDefault() }} onDoubleClick={event => { event.stopPropagation(); fillToNeighbour() }} aria-hidden/>)
      if (!edit && single && validationAt(sheet, active.row, active.col)?.type === 'list') { const at = boxStyle(merge ?? range); cells.push(<button key="list" type="button" tabIndex={-1} className="xw-listbtn" style={{ top: Number(at.top) + Number(at.height) - 20, left: Number(at.left) + Number(at.width) }} aria-label="Show the choices" onMouseDown={event => { event.stopPropagation(); event.preventDefault() }} onClick={() => openEditor(active.row, active.col, { list: true })}><ChevronDown size={13}/></button>) }
    }
    if (filling) cells.push(<div key="fill" className="xw-filling" style={boxStyle(filling)} aria-hidden/>)
    if (marked) cells.push(<div key="marked" className="xw-marked" style={boxStyle(marked)} aria-hidden/>)
    return cells
  }
  const fillToNeighbour = () => {
    if (!range) return
    const beside = [range.c1 - 1, range.c2 + 1].find(col => col >= 1 && filled(range.r2, col) && filled(range.r2 + 1, col))
    if (beside === undefined) return
    let last = range.r2
    while (last < lastDataRow && filled(last + 1, beside)) last++
    onFill(range, { ...range, r2: last }, false)
    follow.current = 'none'
    onSelect({ sheet: sheet.name, row: range.r1, col: range.c1, endRow: last, endCol: range.c2 })
  }

  const main = renderRegion(regions[0], { x: 0, y: 0 })
  const top = fr ? renderRegion({ r1: 1, r2: fr, c1: firstCol, c2: lastCol }, { x: view.left + edgeLeft, y: HEAD_H }) : null
  const left = fc ? renderRegion({ r1: firstRow, r2: lastRow, c1: 1, c2: fc }, { x: HEAD_W, y: view.top + edgeTop }) : null
  const corner = fr && fc ? renderRegion({ r1: 1, r2: fr, c1: 1, c2: fc }, { x: HEAD_W, y: HEAD_H }) : null

  const colHead = (col: number, frozen: boolean) => <div key={`c${col}`} className={`xw-head is-col${frozen ? ' is-frozen' : ''}${range && col >= range.c1 && col <= range.c2 ? ' is-sel' : ''}`} style={{ top: view.top, left: offsets[col - 1] + (frozen ? view.left : 0), width: colWidth(col), height: HEAD_H }}>{indexToCol(col)}<span className="xw-grip" title="Drag to resize, double-click to fit" onPointerDown={event => startSize(event, 'cols', col)} onMouseDown={event => { event.stopPropagation(); event.preventDefault() }} onDoubleClick={event => { event.stopPropagation(); onResize('cols', range && range.r1 === 1 && range.r2 >= lastDataRow && col >= range.c1 && col <= range.c2 ? Array.from({ length: range.c2 - range.c1 + 1 }, (_, index) => range.c1 + index) : [col], null) }}/></div>
  const rowHead = (row: number, frozen: boolean) => <div key={`r${row}`} className={`xw-head is-row${frozen ? ' is-frozen' : ''}${range && row >= range.r1 && row <= range.r2 ? ' is-sel' : ''}`} style={{ top: tops[row - 1] + (frozen ? view.top : 0), left: view.left, width: HEAD_W, height: rowHeight(row) }}>{row}<span className="xw-grip" title="Drag to resize, double-click to reset" onPointerDown={event => startSize(event, 'rows', row)} onMouseDown={event => { event.stopPropagation(); event.preventDefault() }} onDoubleClick={event => { event.stopPropagation(); onResize('rows', [row], null) }}/></div>
  const heads: ReactNode[] = []
  for (let col = firstCol; col <= lastCol; col++) if (colWidth(col) > 0) heads.push(colHead(col, false))
  for (let row = firstRow; row <= lastRow; row++) if (rowHeight(row) > 0) heads.push(rowHead(row, false))
  for (let col = 1; col <= fc; col++) if (colWidth(col) > 0) heads.push(colHead(col, true))
  for (let row = 1; row <= fr; row++) if (rowHeight(row) > 0) heads.push(rowHead(row, true))

  const editArea = edit ? mergeAt(sheet, edit.row, edit.col) ?? { r1: edit.row, r2: edit.row, c1: edit.col, c2: edit.col } : null
  const editTop = edit ? tops[Math.min(edit.row, rows) - 1] + (edit.row <= fr ? view.top : 0) : 0
  const editLeft = edit ? offsets[Math.min(edit.col, cols) - 1] + (edit.col <= fc ? view.left : 0) : 0
  const layer = (style: CSSProperties, name: string, children: ReactNode) => <div className={`xw-frozen ${name}`} style={style}>{children}</div>

  return <div ref={box} className={`xw-grid${paper ? ' is-paper' : ''}${dark && paper ? ' is-dark' : ''}`} style={paper ? undefined : { fontSize: 13 * scale }} tabIndex={0} role="grid" aria-label={`${sheet.name} cells`} aria-rowcount={rows} aria-colcount={cols} aria-multiselectable="true"
    onPointerDown={event => { pointer.current = event.pointerType }} onMouseDown={onMouseDown} onContextMenu={onContextMenu}
    onScroll={event => { const element = event.currentTarget; setView(current => ({ ...current, top: element.scrollTop, left: element.scrollLeft })) }} onKeyDown={onKey}>
    <div className="xw-grid-inner" style={{ width: offsets[cols], height: tops[rows] }}>
      {main}
      {top && layer({ top: view.top + HEAD_H, left: view.left + edgeLeft, width: Math.max(0, view.width - edgeLeft), height: edgeTop - HEAD_H }, 'is-top', top)}
      {left && layer({ top: view.top + edgeTop, left: view.left + HEAD_W, width: edgeLeft - HEAD_W, height: Math.max(0, view.height - edgeTop) }, 'is-left', left)}
      {corner && layer({ top: view.top + HEAD_H, left: view.left + HEAD_W, width: edgeLeft - HEAD_W, height: edgeTop - HEAD_H }, 'is-top is-left is-corner', corner)}
      {heads}
      <div className="xw-head xw-corner" style={{ top: view.top, left: view.left, width: HEAD_W, height: HEAD_H, position: 'absolute' }} title="Select all" aria-hidden/>
      {sizing && <div className="xw-sizing" style={sizing.axis === 'cols' ? { top: view.top, left: offsets[sizing.index - 1] + (sizing.index <= fc ? view.left : 0) + sizing.pixels, width: 2, height: view.height } : { left: view.left, top: tops[sizing.index - 1] + (sizing.index <= fr ? view.top : 0) + sizing.pixels, height: 2, width: view.width }} aria-hidden/>}
      {edit && editArea && <CellEditor key={`${edit.row}:${edit.col}`} handle={editor} label={`Edit ${cellName(edit.row, edit.col)}`} initial={edit.text} typed={edit.typed} openList={edit.list} context={context} dateOrder={dateOrder}
        options={listOptions(workbook, sheet, edit.row, edit.col)} date={validationAt(sheet, edit.row, edit.col)?.type === 'date' || workbook.dateStyles.has(styleIndexAt(sheet, edit.row, edit.col))}
        toLeft={editLeft - view.left > view.width - 240 && editLeft - view.left > 200} below={editTop - view.top < view.height * 0.6} style={{ top: editTop, left: editLeft, minWidth: Math.max(60, offsets[Math.min(editArea.c2, cols)] - offsets[Math.min(editArea.c1, cols) - 1]), minHeight: Math.max(20, tops[Math.min(editArea.r2, rows)] - tops[Math.min(editArea.r1, rows) - 1]) }}
        onCommit={commitEdit} onCancel={() => { setEdit(null); box.current?.focus({ preventScroll: true }) }}/>}
    </div>
  </div>
}
