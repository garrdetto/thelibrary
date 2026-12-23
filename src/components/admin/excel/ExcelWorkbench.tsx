import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { Activity, BookOpen, Braces, Code2, Download, FileDiff, FileSpreadsheet, FolderOpen, Highlighter, Search, LoaderCircle, Network, PanelRightClose, PanelRightOpen, Redo2, Replace, Save, ShieldCheck, Table2, Tags, Undo2, X } from 'lucide-react'
import { dependents, precedents, formulaPatterns } from '@/lib/excel/analyze'
import { patternKey } from '@/lib/excel/formula'
import { areaName, cellName } from '@/lib/excel/refs'
import { findSheet, getCell } from '@/lib/excel/workbook'
import type { ExcelFocus, ExcelTask } from '@/lib/excel/ai'
import { useWorkbench } from './useWorkbench'
import { SheetGrid, type GridCommand } from './SheetGrid'
import { FindBar, SelectionBar, copySelection, fillSelection } from './SelectionTools'
import { CellDetails, FormulaBar, selectionArea } from './CellPanel'
import { FormulaMapPanel, InsightsPanel, LinksPanel, goRef } from './OverviewPanels'
import { RulesPanel } from './RulesPanel'
import { NamesPanel, ReplacePanel } from './ToolsPanels'
import { MacrosPanel } from './MacrosPanel'
import { AiPanel, type AskRequest } from './AiPanel'
import { ImpactDialog, StructureBar, useImpact } from './StructureBar'
import { ComparePanel } from './ComparePanel'
import { downloadText } from './MacrosPanel'
import { workbookDocument } from '@/lib/excel/document'
import './excel.css'

const tabs = [
  { id: 'sheet', label: 'Sheet', icon: Table2 },
  { id: 'insights', label: 'Findings', icon: Activity },
  { id: 'formulas', label: 'Formula map', icon: Braces },
  { id: 'links', label: 'Sheet links', icon: Network },
  { id: 'rules', label: 'Conditional formats', icon: Highlighter },
  { id: 'names', label: 'Names', icon: Tags },
  { id: 'macros', label: 'Macros', icon: Code2 },
  { id: 'replace', label: 'Rename & replace', icon: Replace },
  { id: 'compare', label: 'Compare', icon: FileDiff },
] as const
type Tab = (typeof tabs)[number]['id']

type PickerWindow = Window & { showOpenFilePicker?: (options: unknown) => Promise<Array<{ name: string; getFile: () => Promise<File>; createWritable?: () => Promise<{ write: (data: Blob) => Promise<void>; close: () => Promise<void> }> }>> }

export default function ExcelWorkbench() {
  const bench = useWorkbench()
  const { workbook, selection } = bench
  const [tab, setTab] = useState<Tab>('sheet')
  const [showFormulas, setShowFormulas] = useState(false)
  const [showStyles, setShowStyles] = useState(true)
  const [showRules, setShowRules] = useState(true)
  const [showAi, setShowAi] = useState(true)
  const [over, setOver] = useState(false)
  const [editRequest, setEditRequest] = useState(0)
  const [ask, setAsk] = useState<AskRequest | null>(null)
  const [find, setFind] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const impact = useImpact(bench)

  const open = useCallback(async () => {
    const picker = (window as PickerWindow).showOpenFilePicker
    if (!picker) { fileInput.current?.click(); return }
    try {
      const [handle] = await picker({ types: [{ description: 'Excel workbooks', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx', '.xltx'], 'application/vnd.ms-excel.sheet.macroEnabled.12': ['.xlsm', '.xltm'] } }], multiple: false })
      if (handle) await bench.load(await handle.getFile(), handle)
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) fileInput.current?.click() }
  }, [bench])

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files[0]
    if (file) void bench.load(file)
  }

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null
      if (target && (target.tagName === 'TEXTAREA' || target.tagName === 'INPUT' || target.tagName === 'SELECT')) return
      if (!(event.ctrlKey || event.metaKey)) return
      const key = event.key.toLowerCase()
      if (key === 'z' && !event.shiftKey) { event.preventDefault(); bench.undo() }
      else if (key === 'y' || (key === 'z' && event.shiftKey)) { event.preventDefault(); bench.redo() }
      else if (key === 's' && bench.workbook) { event.preventDefault(); bench.download() }
      else if (key === 'f' && bench.workbook) { event.preventDefault(); setTab('sheet'); setFind(Date.now()) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [bench])

  const sheet = workbook && selection ? findSheet(workbook, selection.sheet) ?? workbook.sheets[0] ?? null : workbook?.sheets[0] ?? null
  const needsAnalysis = tab === 'insights' || tab === 'formulas' || tab === 'links'
  const analysis = useMemo(() => needsAnalysis ? bench.analysis() : null, [needsAnalysis, bench])

  const highlights = useMemo(() => {
    const empty = { prec: new Set<string>(), dep: new Set<string>(), odd: new Set<string>() }
    if (!workbook || !sheet || !selection) return empty
    const cell = getCell(sheet, selection.row, selection.col)
    const prec = new Set<string>(), dep = new Set<string>()
    if (cell) for (const ref of precedents(workbook, sheet, cell)) {
      if (ref.sheet !== sheet.name || (ref.area.r2 - ref.area.r1 + 1) * (ref.area.c2 - ref.area.c1 + 1) > 4000) continue
      for (let row = ref.area.r1; row <= ref.area.r2; row++) for (let col = ref.area.c1; col <= ref.area.c2; col++) prec.add(cellName(row, col))
    }
    for (const item of dependents(workbook, sheet, selection.row, selection.col)) if (item.sheet === sheet.name) dep.add(item.cell.ref)
    const odd = new Set<string>()
    const keys = new Map<string, string>()
    for (const formulaCell of sheet.formulaCells) if (formulaCell.formula) keys.set(`${formulaCell.row}:${formulaCell.col}`, patternKey(formulaCell.formula, formulaCell.row, formulaCell.col))
    if (keys.size < 60_000) for (const formulaCell of sheet.formulaCells) {
      const own = keys.get(`${formulaCell.row}:${formulaCell.col}`)
      const up = keys.get(`${formulaCell.row - 1}:${formulaCell.col}`), down = keys.get(`${formulaCell.row + 1}:${formulaCell.col}`)
      if (own && up && up === down && up !== own) odd.add(formulaCell.ref)
    }
    return { prec, dep, odd }
  }, [workbook, sheet, selection])

  const contextFocus = useMemo((): ExcelFocus => {
    if (!workbook || !sheet || !selection) return { kind: 'workbook' }
    if (tab === 'rules') return { kind: 'rules', sheet: sheet.name, rules: sheet.cf.slice(0, 80).map(rule => ({ sqref: rule.sqref.slice(0, 2_000), type: rule.type, operator: rule.operator, formulas: rule.formulas.slice(0, 3), stopIfTrue: rule.stopIfTrue, text: rule.text })) }
    if (tab !== 'sheet') return { kind: 'workbook' }
    const area = selectionArea(selection)
    if (area.r1 !== area.r2 || area.c1 !== area.c2) {
      const inside = { ...sheet, formulaCells: sheet.formulaCells.filter(cell => cell.row >= area.r1 && cell.row <= area.r2 && cell.col >= area.c1 && cell.col <= area.c2) }
      return { kind: 'range', sheet: sheet.name, range: areaName(area), patterns: formulaPatterns(inside).slice(0, 60).map(pattern => ({ range: pattern.range.slice(0, 400), formula: pattern.formula.slice(0, 8_192) })) }
    }
    return { kind: 'cell', sheet: sheet.name, cell: cellName(selection.row, selection.col), formula: getCell(sheet, selection.row, selection.col)?.formula ?? null }
  }, [workbook, sheet, selection, tab])

  const onAsk = useCallback((task: ExcelTask, focus: ExcelFocus, instruction?: string) => {
    setShowAi(true)
    setAsk({ task, focus, instruction, nonce: Date.now() })
  }, [])
  const onCommand = useCallback((command: GridCommand) => {
    if (command === 'copy') void copySelection(bench, 'values')
    else if (command === 'copy-formulas') void copySelection(bench, 'formulas')
    else if (command === 'fill-down') fillSelection(bench, 'down')
    else fillSelection(bench, 'right')
  }, [bench])
  const onGo = useCallback((sheetName: string, ref: string) => { if (goRef(bench, sheetName, ref)) setTab('sheet') }, [bench])
  const exportDocument = (format: 'html' | 'md') => {
    const current = bench.workbook
    const result = bench.analysis()
    if (!current || !result) return
    const base = current.fileName.replace(/\.[^.]+$/, '')
    const text = workbookDocument(current, result, format)
    if (format === 'md') { downloadText(`${base} documentation.md`, text); return }
    const url = URL.createObjectURL(new Blob([text], { type: 'text/html' }))
    const link = document.createElement('a')
    link.href = url
    link.download = `${base} documentation.html`
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 30_000)
  }

  if (!workbook) {
    return <div className="xw">
      <div className={`xw-drop${over ? ' is-over' : ''}`} onDragOver={event => { event.preventDefault(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
        <FileSpreadsheet size={44} aria-hidden/>
        <h2>Open an Excel workbook</h2>
        <p>Drop an .xlsx or .xlsm file here or choose one. It opens in this browser tab only and is never uploaded. Edit formulas, conditional formats, names and macros, see how sheets link together, find problems, and ask the AI for fixes and ideas.</p>
        <button type="button" className="adm-btn adm-btn-primary" onClick={() => void open()}><FolderOpen size={17}/> Choose a workbook</button>
        <input ref={fileInput} type="file" hidden accept=".xlsx,.xlsm,.xltx,.xltm" onChange={event => { const file = event.target.files?.[0]; if (file) void bench.load(file); event.target.value = '' }}/>
        {bench.busy && <span className="xw-busy"><LoaderCircle className="spin" size={16}/> {bench.busy}</span>}
        {bench.message?.tone === 'error' && <p className="xw-error" role="alert">{bench.message.text}</p>}
      </div>
      <div className="xw-private"><ShieldCheck size={18}/><span>Your data stays here. The workbook is read and saved in your browser. When you ask the AI, only the structure goes out: sheet names and sizes, formulas, conditional format and drop-down rules, named ranges and (for macro questions) macro code. Cell values never leave this page, and you can see exactly what is sent before you ask. Answers from your PC are deleted as soon as this page reads them.</span></div>
    </div>
  }

  const formulaCount = workbook.sheets.reduce((sum, item) => sum + item.formulaCells.length, 0)
  const ruleCount = workbook.sheets.reduce((sum, item) => sum + item.cf.length, 0)
  return <div className="xw" onDragOver={event => event.preventDefault()} onDrop={onDrop}>
    <div className="xw-bar">
      <div className="xw-file">
        <strong title={workbook.fileName}>{workbook.fileName} {bench.dirty && <span className="xw-dirty">· unsaved changes</span>}</strong>
        <small>{workbook.sheets.length} sheets · {formulaCount.toLocaleString()} formulas · {ruleCount.toLocaleString()} conditional formats · {workbook.names.length} names{workbook.vba ? ` · ${workbook.vba.modules.length} macro modules` : ''}</small>
      </div>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={bench.undo} disabled={!bench.canUndo} title={bench.undoLabel ? `Undo: ${bench.undoLabel} (Ctrl+Z)` : 'Undo (Ctrl+Z)'}><Undo2 size={16}/> Undo</button>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={bench.redo} disabled={!bench.canRedo} title="Redo (Ctrl+Y)"><Redo2 size={16}/> Redo</button>
      <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" onClick={bench.download} title="Download the edited workbook (Ctrl+S)"><Download size={16}/> Save a copy</button>
      {bench.canSaveOver && <button type="button" className="adm-btn xw-btn-sm" onClick={() => void bench.saveOver()} disabled={!bench.dirty}><Save size={16}/> Save over original</button>}
      <details className="xw-menu">
        <summary className="adm-btn adm-btn-ghost xw-btn-sm"><BookOpen size={16}/> Document</summary>
        <div className="xw-menu-list" role="menu">
          <button type="button" role="menuitem" onClick={event => { (event.currentTarget.closest('details') as HTMLDetailsElement).open = false; exportDocument('html') }}>Web page (.html, printable)</button>
          <button type="button" role="menuitem" onClick={event => { (event.currentTarget.closest('details') as HTMLDetailsElement).open = false; exportDocument('md') }}>Markdown (.md)</button>
          <p className="xw-muted">Sheets, links, formulas, rules, drop-downs, names and macros. No cell values.</p>
        </div>
      </details>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => setShowAi(value => !value)} aria-pressed={showAi}>{showAi ? <PanelRightClose size={16}/> : <PanelRightOpen size={16}/>} AI</button>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={bench.close} aria-label="Close the workbook"><X size={16}/></button>
    </div>
    {bench.message && <p className={bench.message.tone === 'error' ? 'xw-error' : 'xw-ok'} role={bench.message.tone === 'error' ? 'alert' : 'status'}>{bench.message.text}</p>}
    {bench.busy && <span className="xw-busy"><LoaderCircle className="spin" size={16}/> {bench.busy}</span>}
    <div className="xw-tabs" role="tablist" aria-label="Workbench views">
      {tabs.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}><item.icon size={15}/> {item.label}
        {item.id === 'rules' && ruleCount > 0 && <span className="xw-count">{ruleCount}</span>}
        {item.id === 'macros' && workbook.vba && <span className="xw-count">{workbook.vba.modules.length}</span>}
      </button>)}
    </div>
    <div className={`xw-layout${showAi ? '' : ' no-ai'}`}>
      <div className="xw-main">
        {tab === 'sheet' && sheet && <>
          <FormulaBar bench={bench} editRequest={editRequest} onAsk={onAsk}/>
          <div className="xw-row" style={{ justifyContent: 'space-between' }}>
            <div className="xw-sheets" role="group" aria-label="Sheets">
              {workbook.sheets.map(item => <button key={item.name} type="button" aria-pressed={item.name === sheet.name} className={item.state !== 'visible' ? 'is-hidden' : ''} title={item.state !== 'visible' ? 'Hidden sheet' : undefined}
                onClick={() => bench.setSelection({ sheet: item.name, row: 1, col: 1, endRow: 1, endCol: 1 })}>{item.name}</button>)}
            </div>
            <span className="xw-row">
              <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => setFind(Date.now())} title="Find in cells and formulas (Ctrl+F)"><Search size={15}/> Find</button>
              <label className="xw-check"><input type="checkbox" checked={showStyles} onChange={event => setShowStyles(event.target.checked)}/> Cell formatting</label>
              <label className="xw-check"><input type="checkbox" checked={showRules} onChange={event => setShowRules(event.target.checked)}/> Conditional formats</label>
              <label className="xw-check"><input type="checkbox" checked={showFormulas} onChange={event => setShowFormulas(event.target.checked)}/> Show formulas</label>
            </span>
          </div>
          {find > 0 && <FindBar bench={bench} open={find} onClose={() => setFind(0)}/>}
          <StructureBar bench={bench} confirm={impact.confirm}/>
          <SheetGrid workbook={workbook} sheet={sheet} selection={selection} onSelect={bench.setSelection} onEdit={() => setEditRequest(Date.now())} onCommand={onCommand} showFormulas={showFormulas} showStyles={showStyles} showRules={showRules} precedents={highlights.prec} dependents={highlights.dep} odd={highlights.odd}/>
          <SelectionBar bench={bench}/>
          <div className="xw-legend">
            <span><i style={{ background: showStyles ? 'linear-gradient(45deg,color-mix(in srgb,var(--lib-accent) 75%,transparent) 30%,transparent 30%)' : 'color-mix(in srgb,var(--lib-accent) 14%,transparent)' }}/> Formula</span>
            <span><i style={{ boxShadow: 'inset 0 0 0 2px #3c9cff' }}/> Used by the selected cell</span>
            <span><i style={{ boxShadow: 'inset 0 0 0 2px #3ccf7a' }}/> Uses the selected cell</span>
            <span><i style={{ boxShadow: 'inset 0 0 0 2px #f5b942' }}/> Breaks the pattern</span>
            <span><i style={{ background: 'linear-gradient(225deg,#b27cff 30%,transparent 30%)' }}/> {showRules ? 'Rule the browser can’t evaluate' : 'Has conditional formats'}</span>
            <span><i style={{ borderBottom: '2px dotted var(--lib-accent)' }}/> <em>Recalculated here</em> after your edits</span>
          </div>
          <details className="xw-keys">
            <summary>Selecting ranges and shortcuts</summary>
            <ul>
              <li>Drag across cells to select a range; Shift+click extends it. Click a column letter or row number to select it, drag along the headers for several, and click the top-left corner (or Ctrl+A) for the whole used area.</li>
              <li>Shift+arrows extend the selection; Ctrl+arrows jump to the edge of the data (add Shift to select up to it); Ctrl+Home and Ctrl+End go to the first and last used cell; Page Up/Down move a screen.</li>
              <li>Shift+Space selects the rows, Ctrl+Space the columns. Type a cell, range, Sheet!A1 or a name in the address box and press Enter to go there.</li>
              <li>Ctrl+C copies the shown values (Ctrl+Shift+C with formulas) so they paste straight into Excel; Ctrl+D fills down and Ctrl+R fills right; Ctrl+Enter fills the typed formula into the whole selection; Ctrl+F finds.</li>
            </ul>
          </details>
          <CellDetails bench={bench} onGo={onGo}/>
        </>}
        {tab === 'insights' && analysis && <InsightsPanel bench={bench} analysis={analysis} onGo={onGo} onAsk={onAsk}/>}
        {tab === 'formulas' && analysis && <FormulaMapPanel analysis={analysis} onGo={onGo} onAsk={onAsk}/>}
        {tab === 'links' && analysis && <LinksPanel bench={bench} analysis={analysis} onGo={onGo}/>}
        {tab === 'rules' && <RulesPanel bench={bench} onAsk={onAsk}/>}
        {tab === 'names' && <NamesPanel bench={bench} onAsk={onAsk} onDeleteName={impact.deleteName}/>}
        {tab === 'macros' && <MacrosPanel bench={bench} onAsk={onAsk}/>}
        {tab === 'replace' && <ReplacePanel bench={bench}/>}
        {tab === 'compare' && <ComparePanel bench={bench} onGo={onGo}/>}
      </div>
      {showAi && <AiPanel bench={bench} focus={contextFocus} request={ask}/>}
    </div>
    <ImpactDialog pending={impact.pending} onClose={impact.close} onGo={onGo}/>
  </div>
}
