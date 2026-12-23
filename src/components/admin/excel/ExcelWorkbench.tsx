import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { DragEvent } from 'react'
import { Activity, BookOpen, Braces, Code2, Download, FileDiff, FileSpreadsheet, FolderOpen, Highlighter, LoaderCircle, Search, Settings2, Network, PanelRightClose, PanelRightOpen, Plus, Redo2, Replace, Save, ShieldCheck, Table2, Tags, Undo2, X } from 'lucide-react'
import { dependents, precedents, formulaPatterns } from '@/lib/excel/analyze'
import { patternKey } from '@/lib/excel/formula'
import { areaName, cellName } from '@/lib/excel/refs'
import { findSheet, getCell } from '@/lib/excel/workbook'
import { cellScalar, writeCells } from '@/lib/excel/cells'
import type { Clip } from '@/lib/excel/fill'
import type { ExcelFocus, ExcelTask } from '@/lib/excel/ai'
import { useWorkbench } from './useWorkbench'
import { SheetGrid, type EditRequest } from './SheetGrid'
import { FindBar, SelectionBar } from './SelectionTools'
import { usePreferences } from './preferences'
import { commitEntry, copyCells, dragFill, fillWithin, focusGrid, pasteText, resize, type Context, type ToolId } from './actions'
import { commandById, commandFor, keyText } from './commands'
import { CommandButton, Ribbon } from './Ribbon'
import { CommandPalette, CustomizePanel } from './Palette'
import { ContextMenu, FilterMenu } from './Menus'
import { SheetTabs } from './SheetTabs'
import { ToolCard } from './ToolCards'
import { CellDetails, FormulaBar, selectionArea } from './CellPanel'
import { FormulaMapPanel, InsightsPanel, LinksPanel, goRef } from './OverviewPanels'
import { RulesPanel } from './RulesPanel'
import { NamesPanel, ReplacePanel } from './ToolsPanels'
import { MacrosPanel } from './MacrosPanel'
import { AiPanel, type AskRequest } from './AiPanel'
import { ImpactDialog, useImpact } from './StructureBar'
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
  const [editRequest, setEditRequest] = useState<EditRequest | null>(null)
  const { prefs, setPrefs } = usePreferences()
  const [clip, setClip] = useState<Clip | null>(null)
  const [painter, setPainter] = useState<Clip | null>(null)
  const [tool, setTool] = useState<ToolId | null>(null)
  const [dialog, setDialog] = useState<'palette' | 'customize' | null>(null)
  const [cellMenu, setCellMenu] = useState<{ x: number; y: number } | null>(null)
  const [filterMenu, setFilterMenu] = useState<{ col: number; x: number; y: number } | null>(null)
  const plainPaste = useRef(false)
  const [ask, setAsk] = useState<AskRequest | null>(null)
  const [find, setFind] = useState(0)
  const fileInput = useRef<HTMLInputElement>(null)
  const impact = useImpact(bench)
  const mayReplace = () => !bench.dirty || window.confirm('Open another file without saving your changes?')

  const open = useCallback(async () => {
    const picker = (window as PickerWindow).showOpenFilePicker
    if (!picker) { fileInput.current?.click(); return }
    try {
      const [handle] = await picker({ types: [{ description: 'Workbooks and data files', accept: { 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': ['.xlsx', '.xltx'], 'application/vnd.ms-excel.sheet.macroEnabled.12': ['.xlsm', '.xltm'], 'text/csv': ['.csv'], 'text/tab-separated-values': ['.tsv', '.tab'], 'text/plain': ['.txt'] } }], multiple: false })
      if (handle) await bench.load(await handle.getFile(), handle)
    } catch (error) { if (!(error instanceof DOMException && error.name === 'AbortError')) fileInput.current?.click() }
  }, [bench])

  const onDrop = (event: DragEvent) => {
    event.preventDefault()
    setOver(false)
    const file = event.dataTransfer.files[0]
    if (file && mayReplace()) void bench.load(file)
  }

  const ctx: Context = {
    bench, prefs, setPrefs, clip, setClip, painter, setPainter, tool, confirm: impact.confirm,
    openTool: next => { setTab('sheet'); setTool(next) },
    openPalette: () => setDialog('palette'),
    openCustomize: () => setDialog('customize'),
    openFind: () => { setTab('sheet'); setFind(Date.now()) },
    edit: request => setEditRequest({ nonce: Date.now(), ...request }),
    view: { formulas: showFormulas, styles: showStyles, rules: showRules },
    setView: patch => { if (patch.formulas !== undefined) setShowFormulas(patch.formulas); if (patch.styles !== undefined) setShowStyles(patch.styles); if (patch.rules !== undefined) setShowRules(patch.rules) },
    zoomGrid: step => setPrefs({ zoom: step === null ? 100 : Math.max(40, Math.min(250, prefs.zoom + step)) }),
  }
  const latest = useRef({ ctx, tab })
  latest.current = { ctx, tab }

  const onShortcut = useCallback((event: KeyboardEvent) => {
    const keys = keyText(event)
    plainPaste.current = keys === 'Ctrl+Shift+V'
    if (keys === 'Ctrl+Shift+Z') { latest.current.ctx.bench.redo(); return true }
    if (keys === 'Esc' && (latest.current.ctx.clip || latest.current.ctx.painter)) { latest.current.ctx.setClip(null); latest.current.ctx.setPainter(null); return false }
    const command = commandFor(keys, latest.current.ctx.prefs.keys)
    command?.run(latest.current.ctx)
    return Boolean(command)
  }, [])

  useEffect(() => {
    const typing = (event: Event) => { const element = event.target as HTMLElement | null; return Boolean(element?.closest?.('textarea,input,select,dialog[open],[contenteditable="true"]')) }
    const onKey = (event: KeyboardEvent) => {
      if (event.defaultPrevented || typing(event) || !latest.current.ctx.bench.workbook || document.querySelector('dialog[open]')) return
      const command = commandFor(keyText(event), latest.current.ctx.prefs.keys)
      if (!command || command.id === 'clear') return
      if (latest.current.tab !== 'sheet' && !['undo', 'redo', 'save', 'find', 'palette'].includes(command.id)) return
      if (command.id === 'copy' && window.getSelection()?.toString()) return
      event.preventDefault()
      command.run(latest.current.ctx)
    }
    const onPaste = (event: ClipboardEvent) => {
      if (event.defaultPrevented || typing(event) || latest.current.tab !== 'sheet' || !latest.current.ctx.bench.workbook || document.querySelector('dialog[open]')) return
      event.preventDefault()
      pasteText(latest.current.ctx, event.clipboardData?.getData('text/plain') ?? '', plainPaste.current)
      plainPaste.current = false
    }
    window.addEventListener('keydown', onKey)
    window.addEventListener('paste', onPaste)
    return () => { window.removeEventListener('keydown', onKey); window.removeEventListener('paste', onPaste) }
  }, [])
  useEffect(() => { setClip(current => current?.cut ? null : current); setFilterMenu(null) }, [workbook])
  const opened = workbook?.fileName
  useEffect(() => { setClip(null); setPainter(null); setTool(null) }, [opened])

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
  const onCommit = (row: number, col: number, text: string, fill: boolean) => commitEntry(bench, prefs, row, col, text, fill)
  const onToggle = (row: number, col: number) => {
    if (!workbook || !sheet) return
    if (getCell(sheet, row, col)?.formula) { bench.setMessage({ tone: 'error', text: 'A formula decides this checkbox. Change the formula instead.' }); return }
    const next = cellScalar(workbook, sheet, row, col) !== true
    bench.apply(`${next ? 'Ticked' : 'Unticked'} ${sheet.name}!${cellName(row, col)}`, current => writeCells(current, sheet.name, [{ row, col, value: next }]))
  }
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
        <h2>Open or start a workbook</h2>
        <p>Drop an .xlsx, .xlsm or .csv file here, choose one, or start empty. It opens in this browser tab only and is never uploaded. Type, format, sort, filter and clean up your data, edit formulas, rules and macros, find problems, and ask the AI for fixes and ideas.</p>
        <div className="xw-row" style={{ justifyContent: 'center' }}><button type="button" className="adm-btn adm-btn-primary" onClick={() => void open()}><FolderOpen size={17}/> Choose a file</button><button type="button" className="adm-btn" onClick={bench.create}><Plus size={17}/> New workbook</button></div>
        <input ref={fileInput} type="file" hidden accept=".xlsx,.xlsm,.xltx,.xltm,.csv,.tsv,.tab,.txt" onChange={event => { const file = event.target.files?.[0]; if (file) void bench.load(file); event.target.value = '' }}/>
        {bench.busy && <span className="xw-busy"><LoaderCircle className="spin" size={16}/> {bench.busy}</span>}
        {bench.message?.tone === 'error' && <p className="xw-error" role="alert">{bench.message.text}</p>}
      </div>
      <div className="xw-private"><ShieldCheck size={18}/><span>Your data stays here. The workbook is read and saved in your browser. When you ask the AI, only the structure goes out: sheet names and sizes, formulas, conditional format and drop-down rules, named ranges and (for macro questions) macro code. Cell values never leave this page, and you can see exactly what is sent before you ask. Answers from your PC are deleted as soon as this page reads them.</span></div>
    </div>
  }

  const formulaCount = workbook.sheets.reduce((sum, item) => sum + item.formulaCells.length, 0)
  const nameCount = workbook.names.filter(name => !name.hidden).length
  const ruleCount = workbook.sheets.reduce((sum, item) => sum + item.cf.length, 0)
  return <div className="xw" onDragOver={event => event.preventDefault()} onDrop={onDrop}>
    <div className="xw-bar">
      <div className="xw-file">
        <strong title={workbook.fileName}>{workbook.fileName} {bench.dirty && <span className="xw-dirty">· unsaved changes</span>}</strong>
        <small>{workbook.sheets.length} sheet{workbook.sheets.length === 1 ? '' : 's'} · {formulaCount.toLocaleString()} formulas · {ruleCount.toLocaleString()} conditional formats · {nameCount} name{nameCount === 1 ? '' : 's'}{workbook.vba ? ` · ${workbook.vba.modules.length} macro modules` : ''}</small>
      </div>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => setDialog('palette')} title={`Search every command (${prefs.keys.palette ?? commandById.get('palette')!.keys})`}><Search size={16}/> Search commands</button>
      <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => setDialog('customize')} title="Choose the toolbar buttons, shortcuts and typing rules"><Settings2 size={16}/> Customize</button>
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
          <Ribbon ctx={ctx}/>
          <FormulaBar bench={bench} prefs={prefs} onAsk={onAsk}/>
          {find > 0 && <FindBar bench={bench} open={find} onClose={() => setFind(0)}/>}
          {tool && <ToolCard ctx={ctx} tool={tool}/>}
          <div className={`xw-sheetarea${prefs.sheetList === 'side' ? ' has-side' : ''}`}>
            {prefs.sheetList === 'side' && <SheetTabs ctx={ctx} side/>}
            <SheetGrid workbook={workbook} sheet={sheet} selection={selection} onSelect={bench.setSelection} onShortcut={onShortcut} onCommit={onCommit} onToggle={onToggle} onFill={(source, into, copy) => dragFill(bench, source, into, copy)} onResize={(axis, indexes, pixels) => resize(bench, axis, indexes, pixels)}
              onMenu={(x, y) => setCellMenu({ x, y })} onFilterMenu={(col, x, y) => setFilterMenu({ col, x, y })} editRequest={editRequest} marked={clip?.sheet === sheet.name ? clip.area : null} zoom={prefs.zoom} dark={prefs.dark} focusCell={prefs.focus} dateOrder={prefs.dates} enterMove={prefs.enter}
              showFormulas={showFormulas} showStyles={showStyles} showRules={showRules} precedents={highlights.prec} dependents={highlights.dep} odd={highlights.odd}/>
          </div>
          <div className="xw-under">
            {prefs.sheetList === 'tabs' && <SheetTabs ctx={ctx} side={false}/>}
            <span className="xw-row xw-zoom" role="group" aria-label="Zoom"><CommandButton ctx={ctx} id="zoom-out"/><button type="button" className="xw-rbtn" onClick={() => ctx.zoomGrid(null)} title="Back to 100%">{prefs.zoom}%</button><CommandButton ctx={ctx} id="zoom-in"/></span>
          </div>
          <SelectionBar bench={bench} onFill={direction => fillWithin(bench, direction)} onCopy={mode => void copyCells(ctx, false, mode)}/>
          <div className="xw-legend">
            <span><i style={{ background: showStyles ? 'linear-gradient(45deg,color-mix(in srgb,var(--lib-accent) 75%,transparent) 30%,transparent 30%)' : 'color-mix(in srgb,var(--lib-accent) 14%,transparent)' }}/> Formula</span>
            <span><i style={{ boxShadow: 'inset 0 0 0 2px #3c9cff' }}/> Used by the selected cell</span>
            <span><i style={{ boxShadow: 'inset 0 0 0 2px #3ccf7a' }}/> Uses the selected cell</span>
            <span><i style={{ boxShadow: 'inset 0 0 0 2px #f5b942' }}/> Breaks the pattern</span>
            <span><i style={{ background: 'linear-gradient(225deg,#b27cff 30%,transparent 30%)' }}/> {showRules ? 'Rule the browser can’t evaluate' : 'Has conditional formats'}</span>
            {!showStyles && <span><i style={{ borderBottom: '2px dotted var(--lib-accent)' }}/> <em>Recalculated here</em> after your edits</span>}
          </div>
          <details className="xw-keys">
            <summary>How to edit, select and use shortcuts</summary>
            <ul>
              <li>Type to replace a cell, F2 or double-click to edit it (tap twice on a phone). Enter moves on, Alt+Enter adds a line, Esc cancels, Ctrl+Enter fills every selected cell. While typing a formula, click or drag cells to put them in it.</li>
              <li>Drag the small square at the corner of the selection to continue a series; hold Ctrl to copy instead. Drag the edge of a column letter or row number to resize, double-click it to fit.</li>
              <li>Drag across cells to select; Shift+click or Shift+arrows extend; Ctrl+arrows jump to the edge of the data; Ctrl+A selects everything used; Shift+Space takes the rows, Ctrl+Space the columns. Type a cell, range or name in the address box to go there.</li>
              <li>Paste keeps leading zeros and long numbers and never turns codes into dates. While a filter is on, copying, clearing and pasting skip the hidden rows.</li>
              <li>{commandById.get('palette')!.label}: {prefs.keys.palette ?? commandById.get('palette')!.keys}. Every shortcut and toolbar button can be changed under Customize.</li>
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
    {cellMenu && <ContextMenu ctx={ctx} x={cellMenu.x} y={cellMenu.y} onClose={() => { setCellMenu(null); focusGrid() }}/>}
    {filterMenu && <FilterMenu key={filterMenu.col} ctx={ctx} col={filterMenu.col} x={filterMenu.x} y={filterMenu.y} onClose={() => { setFilterMenu(null); focusGrid() }}/>}
    {dialog === 'palette' && <CommandPalette ctx={ctx} onClose={() => { setDialog(null); focusGrid() }}/>}
    {dialog === 'customize' && <CustomizePanel prefs={prefs} setPrefs={setPrefs} onClose={() => { setDialog(null); focusGrid() }}/>}
    <ImpactDialog pending={impact.pending} onClose={impact.close} onGo={onGo}/>
  </div>
}
