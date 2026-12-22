import { useEffect, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, MouseEvent } from 'react'
import { ruleCoverage } from '@/lib/excel/analyze'
import { engineFor, isError, showScalar } from '@/lib/excel/calc'
import { conditionalLooks } from '@/lib/excel/cf-render'
import { MAX_COL, MAX_ROW, cellName, indexToCol } from '@/lib/excel/refs'
import { displayValue, formatValue, type Sheet, type Workbook } from '@/lib/excel/workbook'
import type { Selection } from './useWorkbench'

const ROW_H = 24
const HEAD_W = 52
const DEFAULT_W = 76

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

function widthOf(sheet: Sheet, col: number) {
  const chars = sheet.colWidths.get(col)
  return chars === undefined ? DEFAULT_W : Math.max(36, Math.min(340, Math.round(chars * 7 + 5)))
}

export function SheetGrid({ workbook, sheet, selection, onSelect, onEdit, onCommand, showFormulas, showStyles, showRules, precedents, dependents, odd }: Props) {
  const box = useRef<HTMLDivElement>(null)
  const [view, setView] = useState({ top: 0, left: 0, width: 800, height: 600 })
  const rows = Math.min(MAX_ROW, Math.max(sheet.maxRow + 30, 60))
  const cols = Math.min(MAX_COL, Math.max(sheet.maxCol + 6, 16))
  const offsets = useMemo(() => {
    const list = [HEAD_W]
    for (let col = 1; col <= cols; col++) list.push(list[col - 1] + widthOf(sheet, col))
    return list
  }, [sheet, cols])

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
    const top = spot.row * ROW_H, left = offsets[Math.min(spot.col, cols) - 1]
    const right = offsets[Math.min(spot.col, cols)] ?? left + DEFAULT_W
    if (top < element.scrollTop + ROW_H) element.scrollTop = Math.max(0, top - ROW_H * 2)
    else if (top + ROW_H > element.scrollTop + element.clientHeight) element.scrollTop = top - element.clientHeight + ROW_H * 3
    if (left < element.scrollLeft + HEAD_W) element.scrollLeft = Math.max(0, left - HEAD_W - 20)
    else if (right > element.scrollLeft + element.clientWidth) element.scrollLeft = right - element.clientWidth + 40
  }, [selection, sheet.name, offsets, cols])

  const firstRow = Math.max(1, Math.floor(view.top / ROW_H))
  const lastRow = Math.min(rows, firstRow + Math.ceil(view.height / ROW_H) + 2)
  let firstCol = 1
  while (firstCol < cols && offsets[firstCol] < view.left + HEAD_W) firstCol++
  let lastCol = firstCol
  while (lastCol < cols && offsets[lastCol - 1] < view.left + view.width) lastCol++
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
    if (extend && active) onSelect({ ...active, endRow: row, endCol: col })
    else onSelect({ sheet: sheet.name, row, col, endRow: row, endCol: col })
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
    const page = Math.max(1, Math.floor(view.height / ROW_H) - 2)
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
    const row = Math.max(1, Math.min(rows, base.row + move[0])), col = Math.max(1, Math.min(cols, base.col + move[1]))
    pick(row, col, extend)
  }

  const drag = useRef<{ kind: 'cell' | 'row' | 'col'; anchorRow: number; anchorCol: number; x: number; y: number; last?: string } | null>(null)
  const hit = (clientX: number, clientY: number) => {
    const element = box.current!
    const rect = element.getBoundingClientRect()
    const localX = clientX - rect.left - element.clientLeft, localY = clientY - rect.top - element.clientTop
    const x = localX + element.scrollLeft, y = localY + element.scrollTop
    let low = 1, high = cols
    while (low < high) { const mid = (low + high + 1) >> 1; if (offsets[mid - 1] <= x) low = mid; else high = mid - 1 }
    return { row: Math.max(1, Math.min(rows, Math.floor(y / ROW_H))), col: low, rowHead: localX < HEAD_W, colHead: localY < ROW_H, localX, localY }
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
      const { onSelect: select, sheetName, lastDataRow: lastRow, lastDataCol: lastCol, hit: locate } = latest.current
      const spot = locate(clientX, clientY)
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
      const dy = state.y < rect.top + ROW_H ? -1 : state.y > rect.bottom - 12 ? 1 : 0
      if (!dx && !dy) return
      element.scrollLeft += dx * 24
      element.scrollTop += dy * ROW_H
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

  const cells = []
  for (let row = firstRow; row <= lastRow; row++) {
    for (let col = firstCol; col <= lastCol; col++) {
      const key = `${row}:${col}`
      const cell = sheet.cells.get(key)
      const name = cellName(row, col)
      const recalc = cell?.formula !== null && cell?.formula !== undefined && engine.recalculated(sheet.name, row, col)
      let text: string
      if (showFormulas && cell?.formula !== null && cell?.formula !== undefined) text = `=${cell.formula}`
      else if (recalc) {
        const value = engine.cell(sheet.name, row, col)
        text = typeof value === 'number' ? formatValue(workbook, value, cell!.s) : String(showScalar(value))
      } else text = displayValue(workbook, cell ?? null)
      const recalcValue = recalc ? engine.cell(sheet.name, row, col) : null
      const classes = ['xw-cell']
      const numeric = typeof (recalc ? recalcValue : cell?.value) === 'number'
      if (numeric && !(showFormulas && cell?.formula)) classes.push('is-num')
      if (cell?.formula !== null && cell?.formula !== undefined) classes.push('is-formula')
      if (showFormulas && cell?.formula) classes.push('is-formula-text')
      if (cell?.error || (recalc && isError(recalcValue))) classes.push('is-error')
      if (recalc) classes.push('is-recalc')
      const look = looks?.get(key)
      if (coverage.has(key) || look?.unknown) classes.push('has-cf')
      if (odd.has(name)) classes.push('is-odd')
      if (precedents.has(name)) classes.push('is-prec')
      if (dependents.has(name)) classes.push('is-dep')
      if (range && row >= range.r1 && row <= range.r2 && col >= range.c1 && col <= range.c2 && !(row === active?.row && col === active?.col)) classes.push('is-in-range')
      if (active && row === active.row && col === active.col) classes.push('is-active')
      const xf = showStyles && cell ? workbook.xfs[cell.s] : undefined
      const fill = look?.fill ?? xf?.fill ?? null
      const style: CSSProperties = { top: row * ROW_H, left: offsets[col - 1], width: offsets[col] - offsets[col - 1] }
      if (fill) { style.background = fill; style.color = '#111' }
      const font = look?.font ?? xf?.font
      if (font) style.color = font
      if (look?.bold ?? xf?.bold) style.fontWeight = 700
      if (look?.italic ?? xf?.italic) style.fontStyle = 'italic'
      const decorations = [(look?.underline ?? xf?.underline) && 'underline', (look?.strike ?? xf?.strike) && 'line-through'].filter(Boolean)
      if (decorations.length) style.textDecoration = decorations.join(' ')
      if (xf?.align && ['left', 'center', 'right'].includes(xf.align)) style.textAlign = xf.align as CSSProperties['textAlign']
      if (look?.bar) style.backgroundImage = `linear-gradient(90deg, ${look.bar.color}cc ${look.bar.pct}%, transparent ${look.bar.pct}%)`
      const [icon, iconColor] = look?.icon ? look.icon.split('|') : [null, null]
      const title = cell?.formula ? `${name}: =${cell.formula}${recalc ? '\nCalculated here after your edits; Excel recalculates when it opens the file.' : ''}` : undefined
      cells.push(<div key={key} className={classes.join(' ')} style={style} title={title}
        onDoubleClick={() => onEdit()}>{icon && <span className="xw-icon" style={{ color: iconColor ?? undefined }}>{icon}</span>}{text}</div>)
    }
  }
  const heads = []
  for (let col = firstCol; col <= lastCol; col++) heads.push(<div key={`c${col}`} className={`xw-head is-col${range && col >= range.c1 && col <= range.c2 ? ' is-sel' : ''}`} style={{ top: view.top, left: offsets[col - 1], width: offsets[col] - offsets[col - 1] }}>{indexToCol(col)}</div>)
  for (let row = firstRow; row <= lastRow; row++) heads.push(<div key={`r${row}`} className={`xw-head is-row${range && row >= range.r1 && row <= range.r2 ? ' is-sel' : ''}`} style={{ top: row * ROW_H, left: view.left, width: HEAD_W }}>{row}</div>)

  return <div ref={box} className="xw-grid" tabIndex={0} role="grid" aria-label={`${sheet.name} cells`} aria-rowcount={rows} aria-colcount={cols} aria-multiselectable="true"
    onMouseDown={onMouseDown}
    onScroll={event => { const element = event.currentTarget; setView(current => ({ ...current, top: element.scrollTop, left: element.scrollLeft })) }} onKeyDown={onKey}>
    <div className="xw-grid-inner" style={{ width: offsets[cols], height: (rows + 1) * ROW_H }}>
      {cells}
      {heads}
      <div className="xw-head xw-corner" style={{ top: view.top, left: view.left, width: HEAD_W, position: 'absolute' }} title="Select all" aria-hidden/>
    </div>
  </div>
}
