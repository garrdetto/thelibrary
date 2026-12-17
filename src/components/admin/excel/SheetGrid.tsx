import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, MouseEvent } from 'react'
import { ruleCoverage } from '@/lib/excel/analyze'
import { MAX_COL, MAX_ROW, cellName, indexToCol } from '@/lib/excel/refs'
import { displayValue, type Sheet, type Workbook } from '@/lib/excel/workbook'
import type { Selection } from './useWorkbench'

const ROW_H = 24
const HEAD_W = 52
const DEFAULT_W = 76

type Props = {
  workbook: Workbook
  sheet: Sheet
  selection: Selection | null
  onSelect: (selection: Selection) => void
  onEdit: () => void
  showFormulas: boolean
  precedents: Set<string>
  dependents: Set<string>
  odd: Set<string>
}

function widthOf(sheet: Sheet, col: number) {
  const chars = sheet.colWidths.get(col)
  return chars === undefined ? DEFAULT_W : Math.max(36, Math.min(340, Math.round(chars * 7 + 5)))
}

export function SheetGrid({ workbook, sheet, selection, onSelect, onEdit, showFormulas, precedents, dependents, odd }: Props) {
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

  useEffect(() => {
    const element = box.current
    if (!element || !selection || selection.sheet !== sheet.name) return
    const top = selection.row * ROW_H, left = offsets[selection.col - 1]
    const right = offsets[Math.min(selection.col, cols)] ?? left + DEFAULT_W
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
  const coverage = useMemo(() => ruleCoverage(sheet, { r1: firstRow, c1: firstCol, r2: lastRow, c2: lastCol }), [sheet, firstRow, firstCol, lastRow, lastCol])

  const active = selection && selection.sheet === sheet.name ? selection : null
  const range = active ? { r1: Math.min(active.row, active.endRow), r2: Math.max(active.row, active.endRow), c1: Math.min(active.col, active.endCol), c2: Math.max(active.col, active.endCol) } : null

  const pick = (row: number, col: number, extend: boolean) => {
    if (extend && active) onSelect({ ...active, endRow: row, endCol: col })
    else onSelect({ sheet: sheet.name, row, col, endRow: row, endCol: col })
  }

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (!active) return
    const moves: Record<string, [number, number]> = { ArrowUp: [-1, 0], ArrowDown: [1, 0], ArrowLeft: [0, -1], ArrowRight: [0, 1], Tab: [0, event.shiftKey ? -1 : 1] }
    if (event.key === 'Enter' || event.key === 'F2') { event.preventDefault(); onEdit(); return }
    const move = moves[event.key]
    if (!move) return
    event.preventDefault()
    const base = event.shiftKey && event.key !== 'Tab' ? { row: active.endRow, col: active.endCol } : { row: active.row, col: active.col }
    const row = Math.max(1, Math.min(rows, base.row + move[0])), col = Math.max(1, Math.min(cols, base.col + move[1]))
    pick(row, col, event.shiftKey && event.key !== 'Tab')
  }

  const cells = []
  for (let row = firstRow; row <= lastRow; row++) {
    for (let col = firstCol; col <= lastCol; col++) {
      const key = `${row}:${col}`
      const cell = sheet.cells.get(key)
      const name = cellName(row, col)
      const text = showFormulas && cell?.formula !== null && cell?.formula !== undefined ? `=${cell.formula}` : displayValue(workbook, cell ?? null)
      const classes = ['xw-cell']
      if (typeof cell?.value === 'number' && !(showFormulas && cell.formula)) classes.push('is-num')
      if (cell?.formula !== null && cell?.formula !== undefined) classes.push('is-formula')
      if (showFormulas && cell?.formula) classes.push('is-formula-text')
      if (cell?.error) classes.push('is-error')
      if (coverage.has(key)) classes.push('has-cf')
      if (odd.has(name)) classes.push('is-odd')
      if (precedents.has(name)) classes.push('is-prec')
      if (dependents.has(name)) classes.push('is-dep')
      if (range && row >= range.r1 && row <= range.r2 && col >= range.c1 && col <= range.c2 && !(row === active?.row && col === active?.col)) classes.push('is-in-range')
      if (active && row === active.row && col === active.col) classes.push('is-active')
      cells.push(<div key={key} className={classes.join(' ')} style={{ top: row * ROW_H, left: offsets[col - 1], width: offsets[col] - offsets[col - 1] }} title={cell?.formula ? `${name}: =${cell.formula}` : undefined}
        onMouseDown={(event: MouseEvent) => { event.preventDefault(); box.current?.focus(); pick(row, col, event.shiftKey) }}
        onDoubleClick={() => onEdit()}>{text}</div>)
    }
  }
  const heads = []
  for (let col = firstCol; col <= lastCol; col++) heads.push(<div key={`c${col}`} className="xw-head" style={{ top: view.top, left: offsets[col - 1], width: offsets[col] - offsets[col - 1] }}>{indexToCol(col)}</div>)
  for (let row = firstRow; row <= lastRow; row++) heads.push(<div key={`r${row}`} className="xw-head" style={{ top: row * ROW_H, left: view.left, width: HEAD_W }}>{row}</div>)

  return <div ref={box} className="xw-grid" tabIndex={0} role="grid" aria-label={`${sheet.name} cells`} aria-rowcount={rows} aria-colcount={cols}
    onScroll={event => { const element = event.currentTarget; setView(current => ({ ...current, top: element.scrollTop, left: element.scrollLeft })) }} onKeyDown={onKey}>
    <div className="xw-grid-inner" style={{ width: offsets[cols], height: (rows + 1) * ROW_H }}>
      {cells}
      {heads}
      <div className="xw-head xw-corner" style={{ top: view.top, left: view.left, width: HEAD_W, position: 'absolute' }} aria-hidden/>
    </div>
  </div>
}
