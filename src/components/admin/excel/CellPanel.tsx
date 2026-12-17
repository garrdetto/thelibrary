import { useEffect, useMemo, useRef, useState } from 'react'
import { AlignLeft, Eraser, Minimize2, PaintBucket, Sparkles, Wand2 } from 'lucide-react'
import { dependents, precedents, rulesAt } from '@/lib/excel/analyze'
import { minifyFormula, patternKey, prettyFormula } from '@/lib/excel/formula'
import { fillFormula, setFormulas } from '@/lib/excel/edits'
import { areaName, cellName, compressAreas } from '@/lib/excel/refs'
import { findSheet, getCell } from '@/lib/excel/workbook'
import type { ExcelFocus, ExcelTask } from '@/lib/excel/ai'
import type { Selection, Workbench } from './useWorkbench'
import { RuleSwatch } from './RuleSwatch'

type Props = { bench: Workbench; editRequest: number; onAsk: (task: ExcelTask, focus: ExcelFocus) => void; onGo: (sheet: string, ref: string) => void }

export function selectionArea(selection: Selection) {
  return { r1: Math.min(selection.row, selection.endRow), c1: Math.min(selection.col, selection.endCol), r2: Math.max(selection.row, selection.endRow), c2: Math.max(selection.col, selection.endCol) }
}

export function FormulaBar({ bench, editRequest, onAsk }: Omit<Props, 'onGo'>) {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  const cell = sheet && selection ? getCell(sheet, selection.row, selection.col) : null
  const original = cell?.formula !== null && cell?.formula !== undefined ? `=${cell.formula}` : ''
  const [draft, setDraft] = useState(original)
  const input = useRef<HTMLTextAreaElement>(null)
  useEffect(() => { setDraft(original) }, [original, selection?.sheet, selection?.row, selection?.col])
  useEffect(() => { if (editRequest) input.current?.focus() }, [editRequest])
  if (!workbook || !selection || !sheet) return null
  const area = selectionArea(selection)
  const multi = area.r1 !== area.r2 || area.c1 !== area.c2
  const address = multi ? areaName(area) : cellName(selection.row, selection.col)
  const inArray = cell?.arrayRef && cell.arrayRef !== cell.ref
  const changed = draft.trim() !== original.trim()
  const valueOnly = cell && cell.formula === null && cell.value !== null

  const apply = () => {
    const text = draft.trim()
    if (!text) return
    if (!text.startsWith('=')) { bench.setMessage({ tone: 'error', text: 'Start a formula with =. Typed values are not changed here; only formulas are.' }); return }
    bench.apply(`Set ${sheet.name}!${cellName(selection.row, selection.col)}`, current => setFormulas(current, sheet.name, [{ row: selection.row, col: selection.col, formula: text }]))
  }
  const fill = () => {
    const text = draft.trim()
    if (!text.startsWith('=')) return
    const cells = (area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1)
    if (cells > 100_000) { bench.setMessage({ tone: 'error', text: 'Select up to 100,000 cells to fill at once.' }); return }
    bench.apply(`Filled ${sheet.name}!${areaName(area)}`, current => setFormulas(current, sheet.name, fillFormula(text, { row: selection.row, col: selection.col }, area)))
  }
  const clear = () => {
    if (!cell?.formula) return
    bench.apply(`Turned ${sheet.name}!${cell.ref} into its value`, current => setFormulas(current, sheet.name, [{ row: selection.row, col: selection.col, formula: null }]))
  }
  const focus: ExcelFocus = multi
    ? { kind: 'range', sheet: sheet.name, range: areaName(area), patterns: rangePatterns(bench, area) }
    : { kind: 'cell', sheet: sheet.name, cell: cellName(selection.row, selection.col), formula: changed && draft.trim().startsWith('=') ? draft.trim().slice(1) : cell?.formula ?? null }

  return <div className="xw-fbar">
    <div className="xw-addr" aria-label="Selected cell">{address}</div>
    <textarea ref={input} className="xw-ftext" value={draft} rows={Math.min(10, Math.max(1, draft.split('\n').length))} spellCheck={false} aria-label={`Formula in ${address}`}
      placeholder={valueOnly ? 'This cell holds a typed value. Type a formula starting with = to replace it.' : 'Type a formula starting with =, or ask the AI to write one'} disabled={Boolean(inArray)}
      onChange={event => setDraft(event.target.value)}
      onKeyDown={event => {
        if (event.key === 'Enter' && !event.shiftKey && !event.altKey) { event.preventDefault(); if (event.ctrlKey && multi) fill(); else apply() }
        if (event.key === 'Escape') { event.preventDefault(); setDraft(original) }
      }}/>
    <div className="xw-factions">
      {inArray && <span className="xw-muted">Part of the array formula in {cell?.arrayRef}; edit its first cell.</span>}
      <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" onClick={apply} disabled={!changed || !draft.trim()}>Apply <kbd>Enter</kbd></button>
      {multi && <button type="button" className="adm-btn xw-btn-sm" onClick={fill} disabled={!draft.trim().startsWith('=')} title="Fill this formula into every selected cell, adjusting relative references (Ctrl+Enter)"><PaintBucket size={15}/> Fill {areaName(area)}</button>}
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => setDraft(`=${prettyFormula(draft.replace(/^=/, ''))}`)} disabled={!draft.startsWith('=')} title="Spread the formula over lines by its brackets"><AlignLeft size={15}/> Format</button>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => setDraft(`=${minifyFormula(draft.replace(/^=/, ''))}`)} disabled={!draft.startsWith('=')}><Minimize2 size={15}/> One line</button>
      {cell?.formula && <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={clear} title="Replace the formula with its last calculated value"><Eraser size={15}/> Keep value only</button>}
      <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk('explain', focus)}><Sparkles size={15}/> Explain</button>
      <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk(cell?.formula || multi ? 'optimize' : 'write', focus)}><Wand2 size={15}/> {cell?.formula || multi ? 'Improve' : 'Write one'}</button>
    </div>
  </div>
}

function rangePatterns(bench: Workbench, area: { r1: number; c1: number; r2: number; c2: number }) {
  const sheet = bench.workbook && bench.selection ? findSheet(bench.workbook, bench.selection.sheet) : null
  if (!sheet) return []
  const groups = new Map<string, { formula: string; areas: { r1: number; c1: number; r2: number; c2: number }[] }>()
  for (const cell of sheet.formulaCells) {
    if (cell.formula === null || cell.row < area.r1 || cell.row > area.r2 || cell.col < area.c1 || cell.col > area.c2) continue
    const key = patternKey(cell.formula, cell.row, cell.col)
    const group = groups.get(key)
    if (group) group.areas.push({ r1: cell.row, c1: cell.col, r2: cell.row, c2: cell.col })
    else groups.set(key, { formula: cell.formula, areas: [{ r1: cell.row, c1: cell.col, r2: cell.row, c2: cell.col }] })
  }
  return [...groups.values()].slice(0, 60).map(group => ({ range: compressAreas(group.areas).map(areaName).join(', ').slice(0, 400), formula: group.formula.slice(0, 8_192) }))
}

export function CellDetails({ bench, onGo }: Pick<Props, 'bench' | 'onGo'>) {
  const { workbook, selection } = bench
  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) : null
  const cell = sheet && selection ? getCell(sheet, selection.row, selection.col) : null
  const trace = useMemo(() => {
    if (!workbook || !sheet || !selection) return null
    return {
      up: cell ? precedents(workbook, sheet, cell) : [],
      down: dependents(workbook, sheet, selection.row, selection.col),
      rules: rulesAt(sheet, selection.row, selection.col),
      validation: sheet.validations.find(item => item.areas.some(area => selection.row >= area.r1 && selection.row <= area.r2 && selection.col >= area.c1 && selection.col <= area.c2)) ?? null,
    }
  }, [workbook, sheet, selection, cell])
  if (!workbook || !sheet || !selection || !trace) return null
  return <div className="xw-card">
    <h3>{sheet.name}!{cellName(selection.row, selection.col)}</h3>
    <h4>Uses <span className="xw-count">{trace.up.length}</span></h4>
    {trace.up.length ? <ul className="xw-list">{trace.up.slice(0, 40).map((ref, index) => <li key={index}><button type="button" className="xw-link xw-mono" onClick={() => onGo(ref.sheet, areaName(ref.area))}>{ref.sheet === sheet.name ? '' : `${ref.sheet}!`}{areaName(ref.area)}</button>{ref.external && <span className="xw-muted"> (other workbook)</span>}</li>)}</ul> : <p className="xw-muted">{cell?.formula ? 'No cell references.' : 'Not a formula.'}</p>}
    <h4>Used by <span className="xw-count">{trace.down.length}</span></h4>
    {trace.down.length ? <ul className="xw-list">{trace.down.slice(0, 60).map(item => <li key={`${item.sheet}!${item.cell.ref}`}><button type="button" className="xw-link xw-mono" onClick={() => onGo(item.sheet, item.cell.ref)}>{item.sheet === sheet.name ? '' : `${item.sheet}!`}{item.cell.ref}</button> <span className="xw-muted xw-mono">={item.cell.formula?.slice(0, 60)}</span></li>)}</ul> : <p className="xw-muted">No formula refers to this cell.</p>}
    <h4>Conditional formats here <span className="xw-count">{trace.rules.length}</span></h4>
    {trace.rules.length ? <ul className="xw-list">{trace.rules.map(rule => <li key={rule.id} className="xw-row"><RuleSwatch workbook={workbook} rule={rule}/><span className="xw-mono">{rule.type}{rule.operator ? ` ${rule.operator}` : ''} {rule.formulas.map(formula => `=${formula}`).join(' , ')}</span></li>)}</ul> : <p className="xw-muted">None.</p>}
    {trace.validation && <><h4>Drop-down / validation</h4><p className="xw-muted xw-mono">{trace.validation.type}{trace.validation.operator ? ` ${trace.validation.operator}` : ''} {trace.validation.formulas.map(formula => `=${formula}`).join(' , ')}</p></>}
  </div>
}
