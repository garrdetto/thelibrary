import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Download, LoaderCircle, MapPin, Send, ShieldCheck, Sparkles, X } from 'lucide-react'
import { excelEngineLabels, excelEngines, excelTaskLabels, excelTasks, type ExcelAnswer, type ExcelEngine, type ExcelFocus, type ExcelSuggestion, type ExcelTask } from '@/lib/excel/ai'
import { buildOutline } from '@/lib/excel/outline'
import { DEFAULT_OLLAMA, askLocal, listLocalModels } from '@/lib/excel/ollama'
import { addRule, fillFormula, setFormulas, setNames, setVba } from '@/lib/excel/edits'
import { areaName, parseArea, parseCell } from '@/lib/excel/refs'
import { findSheet, getCell } from '@/lib/excel/workbook'
import { exportModule, validModuleName } from '@/lib/excel/vba'
import { downloadText } from './MacrosPanel'
import type { Workbench } from './useWorkbench'

export type AskRequest = { task: ExcelTask; focus: ExcelFocus; instruction?: string; nonce: number }
type PcStatus = { owner: boolean; online: boolean; ready: string[]; needsUpdate?: boolean; version?: string | null }

const POLL_MS = 3000
const WAIT_LIMIT_MS = 12 * 60_000
const ENGINE_KEY = 'tl-excel-engine'
const LOCAL_KEY = 'tl-excel-local'
type Engine = ExcelEngine | 'local'
const LOCAL_LABEL = { label: 'Offline: local AI on this computer', hint: 'Ollama running on this computer. The request goes straight from this page to it, so nothing at all leaves your machine.', pc: false }
const label = (engine: Engine) => engine === 'local' ? LOCAL_LABEL : excelEngineLabels[engine]

function describe(focus: ExcelFocus) {
  if (focus.kind === 'cell') return `Cell ${focus.sheet}!${focus.cell}${focus.formula ? ` (=${focus.formula.slice(0, 80)}${focus.formula.length > 80 ? '…' : ''})` : ' (no formula yet)'}`
  if (focus.kind === 'range') return `Range ${focus.sheet}!${focus.range} · ${focus.patterns.length} distinct formula${focus.patterns.length === 1 ? '' : 's'}`
  if (focus.kind === 'rules') return `Conditional formats on ${focus.sheet} · ${focus.rules.length} rule${focus.rules.length === 1 ? '' : 's'}`
  if (focus.kind === 'module') return focus.moduleKind === 'new' ? 'A new macro module' : `Macro module ${focus.module}`
  return 'The whole workbook'
}

function readStored(): Engine | null {
  try { const value = localStorage.getItem(ENGINE_KEY); return value === 'local' || (excelEngines as readonly string[]).includes(value ?? '') ? value as Engine : null } catch { return null }
}

function readLocal(): { endpoint: string; model: string } {
  try { const parsed = JSON.parse(localStorage.getItem(LOCAL_KEY) ?? '{}') as { endpoint?: string; model?: string }; return { endpoint: parsed.endpoint || DEFAULT_OLLAMA, model: parsed.model || '' } } catch { return { endpoint: DEFAULT_OLLAMA, model: '' } }
}

export function AiPanel({ bench, focus: contextFocus, request }: { bench: Workbench; focus: ExcelFocus; request: AskRequest | null }) {
  const workbook = bench.workbook!
  const [status, setStatus] = useState<PcStatus | null>(null)
  const [engine, setEngine] = useState<Engine>(() => readStored() ?? 'gemini')
  const [local, setLocal] = useState(readLocal)
  const [models, setModels] = useState<string[]>([])
  const [localError, setLocalError] = useState('')
  const abort = useRef<AbortController | null>(null)
  const findModels = useCallback(async (endpoint: string) => {
    setLocalError('')
    try {
      const found = await listLocalModels(endpoint, window.location.origin)
      setModels(found)
      if (!found.length) setLocalError('Ollama is running but has no models. Install one, for example: ollama pull qwen2.5-coder:14b')
      setLocal(current => current.model && found.includes(current.model) ? current : { ...current, model: found.find(name => /coder|qwen|llama|mistral|gemma/i.test(name)) ?? found[0] ?? '' })
    } catch (failure) { setModels([]); setLocalError(failure instanceof Error ? failure.message : 'Ollama could not be reached.') }
  }, [])
  useEffect(() => { if (engine === 'local') void findModels(local.endpoint) }, [engine])
  useEffect(() => { try { localStorage.setItem(LOCAL_KEY, JSON.stringify(local)) } catch {} }, [local])
  const [task, setTask] = useState<ExcelTask>('explain')
  const [instruction, setInstruction] = useState('')
  const [focus, setFocus] = useState<ExcelFocus>(contextFocus)
  const [pinned, setPinned] = useState(false)
  const [includeCode, setIncludeCode] = useState(false)
  const [phase, setPhase] = useState<{ state: 'idle' | 'asking' | 'waiting'; job?: string; note?: string }>({ state: 'idle' })
  const [answer, setAnswer] = useState<ExcelAnswer | null>(null)
  const [applied, setApplied] = useState<Set<number>>(new Set())
  const [error, setError] = useState('')
  const stopped = useRef(false)
  const lastNonce = useRef(0)

  useEffect(() => { if (!pinned) setFocus(contextFocus) }, [contextFocus, pinned])

  const loadStatus = useCallback(async () => {
    try {
      const response = await fetch('/api/excel-assist?status=1')
      if (response.ok) setStatus(await response.json() as PcStatus)
    } catch {}
  }, [])
  useEffect(() => {
    void loadStatus()
    const timer = window.setInterval(() => { if (!document.hidden) void loadStatus() }, 20_000)
    return () => window.clearInterval(timer)
  }, [loadStatus])
  useEffect(() => { if (status?.owner && status.ready.includes('claude') && !readStored()) setEngine('claude') }, [status])

  const payload = useMemo(() => {
    const macroFocus = focus.kind === 'module'
    const outline = buildOutline(workbook, { includeCode: !macroFocus && includeCode })
    return { action: 'ask' as const, engine, task, instruction: instruction.trim(), focus, outline }
  }, [workbook, focus, engine, task, instruction, includeCode])
  const sent = useMemo(() => JSON.stringify(payload), [payload])

  const run = useCallback(async (body: Omit<typeof payload, 'engine'> & { engine: Engine }) => {
    stopped.current = false
    setError('')
    setAnswer(null)
    setApplied(new Set())
    setPhase({ state: 'asking' })
    if (body.engine === 'local') {
      if (!local.model) { setError('Pick a local model first.'); setPhase({ state: 'idle' }); return }
      abort.current = new AbortController()
      try { setAnswer(await askLocal(local.endpoint, local.model, body, window.location.origin, abort.current.signal)) }
      catch (failure) { if (!(failure instanceof DOMException && failure.name === 'AbortError')) setError(failure instanceof Error ? failure.message : 'The local AI could not answer.') }
      finally { setPhase({ state: 'idle' }); abort.current = null }
      return
    }
    try {
      const response = await fetch('/api/excel-assist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => ({ error: 'The assistant could not be reached.' })) as { error?: string; answer?: ExcelAnswer; job?: string; online?: boolean }
      if (!response.ok) throw new Error(result.error ?? 'The assistant could not be reached.')
      if (result.answer) { setAnswer(result.answer); setPhase({ state: 'idle' }); return }
      if (!result.job) throw new Error('No answer came back.')
      setPhase({ state: 'waiting', job: result.job, note: result.online ? 'Sent to your PC…' : 'Your PC looks offline. It will answer when it checks in.' })
      const started = Date.now()
      while (!stopped.current && Date.now() - started < WAIT_LIMIT_MS) {
        await new Promise(resolve => setTimeout(resolve, POLL_MS))
        if (stopped.current) return
        const poll = await fetch(`/api/excel-assist?job=${result.job}`)
        const state = await poll.json().catch(() => ({})) as { status?: string; answer?: ExcelAnswer; error?: string; online?: boolean; busy?: boolean }
        if (state.status === 'done' && state.answer) { setAnswer(state.answer); setPhase({ state: 'idle' }); return }
        if (state.status === 'failed' || state.status === 'gone') throw new Error(state.error ?? 'Your PC could not answer.')
        setPhase({ state: 'waiting', job: result.job, note: state.status === 'running' ? `${label(body.engine).label.replace(' on my PC', '')} is thinking on your PC…` : state.online === false ? 'Waiting for your PC to come online…' : state.busy ? 'Your PC is finishing another job first…' : 'Waiting for your PC to pick it up…' })
      }
      if (!stopped.current) throw new Error('Your PC did not answer within 12 minutes.')
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'The assistant could not answer.')
      setPhase({ state: 'idle' })
    }
  }, [local])

  useEffect(() => {
    if (!request || request.nonce === lastNonce.current) return
    lastNonce.current = request.nonce
    setTask(request.task)
    setFocus(request.focus)
    setPinned(true)
    setInstruction(request.instruction ?? '')
    if (request.task === 'rewrite' || request.task === 'write') return
    void run({ action: 'ask', engine, task: request.task, instruction: request.instruction ?? '', focus: request.focus, outline: buildOutline(workbook, { includeCode: false }) })
  }, [request, run, engine, workbook])

  const cancel = async () => {
    stopped.current = true
    abort.current?.abort()
    const job = phase.job
    setPhase({ state: 'idle' })
    if (job) await fetch('/api/excel-assist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'cancel', id: job }) }).catch(() => {})
  }

  const sheetFor = (suggestion: ExcelSuggestion) => {
    const name = suggestion.sheet ?? (focus.kind !== 'workbook' && focus.kind !== 'module' ? focus.sheet : bench.selection?.sheet)
    return name ? findSheet(workbook, name) : null
  }

  const apply = (suggestion: ExcelSuggestion, index: number) => {
    const sheet = sheetFor(suggestion)
    let done = false
    if ((suggestion.kind === 'formula' || suggestion.kind === 'fill') && suggestion.formula) {
      if (!sheet || !suggestion.target) { bench.setMessage({ tone: 'error', text: 'This suggestion doesn’t say which cell to change.' }); return }
      const cell = parseCell(suggestion.target)
      const area = parseArea(suggestion.target)
      if (cell && suggestion.kind === 'formula') done = bench.apply(`AI: set ${sheet.name}!${suggestion.target}`, current => setFormulas(current, sheet.name, [{ row: cell.row, col: cell.col, formula: suggestion.formula! }]))
      else if (area) {
        if ((area.r2 - area.r1 + 1) * (area.c2 - area.c1 + 1) > 100_000) { bench.setMessage({ tone: 'error', text: 'That range is too large to fill in one step.' }); return }
        done = bench.apply(`AI: filled ${sheet.name}!${areaName(area)}`, current => setFormulas(current, sheet.name, fillFormula(suggestion.formula!, { row: area.r1, col: area.c1 }, area)))
      }
    } else if (suggestion.kind === 'rule' && suggestion.rule) {
      if (!sheet) { bench.setMessage({ tone: 'error', text: 'This suggestion doesn’t say which sheet to format.' }); return }
      const rule = suggestion.rule
      const between = rule.operator?.toLowerCase().includes('between')
      const formulas = between ? rule.formula.split(/,(?![^(]*\))/).slice(0, 2) : [rule.formula]
      done = bench.apply(`AI: added a conditional format on ${sheet.name}!${rule.sqref}`, current => addRule(current, sheet.name, { sqref: rule.sqref, type: rule.type, operator: rule.operator, formulas, style: { fill: rule.fill, font: rule.font, bold: rule.bold } }))
    } else if (suggestion.kind === 'vba' && suggestion.code) {
      const name = suggestion.module ?? (focus.kind === 'module' && focus.moduleKind !== 'new' ? focus.module : 'AIMacros')
      const code = suggestion.code.replace(/^Attribute VB_.*\r?\n/gm, '')
      if (!workbook.vba) { const file = exportModule({ name, stream: name, kind: 'standard', header: '', code, offset: 0 }); downloadText(file.fileName, file.text); bench.setMessage({ tone: 'ok', text: `Downloaded ${file.fileName}. Import it in Excel’s VBA editor (File → Import File).` }); done = true }
      else if (workbook.vba.modules.some(module => module.name.toLowerCase() === name.toLowerCase())) done = bench.apply(`AI: rewrote macro module ${name}`, current => setVba(current, [{ kind: 'update', name, code }]))
      else if (validModuleName(name)) done = bench.apply(`AI: added macro module ${name}`, current => setVba(current, [{ kind: 'add', name, code }]))
      else bench.setMessage({ tone: 'error', text: `“${name}” isn’t a valid module name.` })
    } else if (suggestion.kind === 'name' && suggestion.target && suggestion.formula) {
      done = bench.apply(`AI: defined ${suggestion.target}`, current => setNames(current, { upsert: [{ name: suggestion.target!, scope: null, refersTo: suggestion.formula! }] }))
    }
    if (done) setApplied(current => new Set(current).add(index))
  }

  const go = (suggestion: ExcelSuggestion) => {
    const sheet = sheetFor(suggestion)
    const area = parseArea(suggestion.target ?? suggestion.rule?.sqref.split(' ')[0] ?? '')
    if (sheet && area) bench.setSelection({ sheet: sheet.name, row: area.r1, col: area.c1, endRow: area.r2, endCol: area.c2 })
  }

  const ready = (choice: Engine) => choice === 'local' ? Boolean(local.model) : !excelEngineLabels[choice].pc || Boolean(status?.owner && status.ready.includes(choice))
  const busy = phase.state !== 'idle'

  return <aside className="xw-card xw-ai" aria-label="AI assistant">
    <h3 className="xw-row"><Sparkles size={17}/> AI assistant</h3>
    <p className="xw-note"><ShieldCheck size={15}/> Sends formulas, rules, names and macro code only. Cell values never leave this page.</p>
    <label className="xw-field">Engine
      <select className="xw-select" value={engine} onChange={event => { const value = event.target.value as Engine; setEngine(value); try { localStorage.setItem(ENGINE_KEY, value) } catch {} }}>
        {excelEngines.filter(choice => !excelEngineLabels[choice].pc || status?.owner).map(choice => <option key={choice} value={choice}>{excelEngineLabels[choice].label}{ready(choice) ? '' : ' (not ready)'}</option>)}
        <option value="local">{LOCAL_LABEL.label}</option>
      </select>
    </label>
    <p className="xw-muted">{label(engine).hint}</p>
    {engine === 'local' && <div className="xw-field">
      <div className="xw-row">
        <input className="xw-input is-mono" value={local.endpoint} onChange={event => setLocal({ ...local, endpoint: event.target.value })} aria-label="Ollama address" style={{ flex: 1 }}/>
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => void findModels(local.endpoint)}>Connect</button>
      </div>
      {models.length > 0 && <select className="xw-select" value={local.model} onChange={event => setLocal({ ...local, model: event.target.value })} aria-label="Local model">{models.map(name => <option key={name}>{name}</option>)}</select>}
      {localError && <p className="xw-error" style={{ fontSize: 13.5 }}>{localError}</p>}
      <details className="xw-sent"><summary>Set up offline AI</summary><p className="xw-muted">1. Install Ollama from ollama.com. 2. Pull a model, for example <code>ollama pull qwen2.5-coder:14b</code> (or a smaller one such as <code>qwen2.5-coder:7b</code>). 3. Let this site talk to it: set the environment variable <code>OLLAMA_ORIGINS={typeof window === 'undefined' ? '' : window.location.origin}</code> and restart Ollama. 4. Click Connect. If the browser asks to let this site reach apps on your device, allow it.</p></details>
    </div>}
    {engine !== 'local' && excelEngineLabels[engine].pc && status && <p className="xw-status"><span className={`xw-dot ${status.online && ready(engine) ? 'is-good' : 'is-bad'}`}/>{!status.online ? 'Your PC is offline; questions wait until it checks in.' : status.needsUpdate ? `Your PC bridge (${status.version ?? 'old'}) needs updating to 1.4.0 to answer Excel questions.` : ready(engine) ? 'Your PC is ready.' : engine === 'claude' ? 'Claude Code was not found on your PC.' : 'Codex is not signed in on your PC.'}</p>}
    <label className="xw-field">What to do
      <select className="xw-select" value={task} onChange={event => setTask(event.target.value as ExcelTask)}>{excelTasks.map(choice => <option key={choice} value={choice}>{excelTaskLabels[choice]}</option>)}</select>
    </label>
    <div className="xw-field">About
      <div className="xw-ai-focus">{describe(focus)}</div>
      <div className="xw-row">
        <label className="xw-check"><input type="checkbox" checked={pinned} onChange={event => setPinned(event.target.checked)}/> <MapPin size={14}/> Keep this focus</label>
        <button type="button" className="xw-link" onClick={() => { setFocus({ kind: 'workbook' }); setPinned(true) }}>Whole workbook</button>
      </div>
    </div>
    <label className="xw-field">Instructions {task === 'rewrite' || task === 'write' ? '' : '(optional)'}
      <textarea value={instruction} onChange={event => setInstruction(event.target.value)} maxLength={2000} placeholder={task === 'write' ? 'e.g. a formula in Summary!B2 that totals Data column D where column B is over 20' : task === 'rewrite' ? 'e.g. switch to XLOOKUP and return 0 when not found' : 'Anything the AI should know or focus on'}
        onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey) && !busy) void run(payload) }}/>
    </label>
    {focus.kind !== 'module' && workbook.vba && <label className="xw-check"><input type="checkbox" checked={includeCode} onChange={event => setIncludeCode(event.target.checked)}/> Include macro code</label>}
    <details className="xw-sent">
      <summary>Exactly what will be sent ({(sent.length / 1024).toFixed(1)} KB)</summary>
      <pre>{sent.length > 40_000 ? `${sent.slice(0, 40_000)}\n… (${(sent.length - 40_000).toLocaleString()} more characters)` : sent}</pre>
    </details>
    <div className="xw-row">
      {busy ? <>
        <span className="xw-busy"><LoaderCircle className="spin" size={16}/> {phase.state === 'asking' ? 'Asking…' : phase.note}</span>
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => void cancel()}><X size={15}/> Cancel</button>
      </> : <button type="button" className="adm-btn adm-btn-primary" onClick={() => void run(payload)} disabled={((task === 'write' || task === 'rewrite') && !instruction.trim()) || sent.length > 1_400_000}><Send size={16}/> Ask</button>}
    </div>
    {sent.length > 1_400_000 && <p className="xw-error">This workbook’s outline is too large to send at once. Pick a cell, range or sheet’s rules instead of the whole workbook.</p>}
    {error && <p className="xw-error" role="alert">{error}</p>}
    {answer && <div className="xw-answer" aria-live="polite">
      {answer.summary && <p>{answer.summary}</p>}
      {answer.suggestions.map((suggestion, index) => {
        const sheet = sheetFor(suggestion)
        const cell = sheet && suggestion.target ? parseCell(suggestion.target) : null
        const before = sheet && cell ? getCell(sheet, cell.row, cell.col)?.formula : null
        const appliable = suggestion.kind !== 'note' && (suggestion.formula || suggestion.code || suggestion.rule)
        return <div key={index} className={`xw-sugg${applied.has(index) ? ' is-applied' : ''}`}>
          <strong>{suggestion.title}</strong>
          {suggestion.target && <span className="xw-muted xw-mono">{suggestion.sheet ?? sheet?.name ?? ''}{suggestion.sheet || sheet ? '!' : ''}{suggestion.target}</span>}
          {suggestion.detail && <p>{suggestion.detail}</p>}
          {suggestion.formula && <pre className="xw-diff">{before ? <><del>={before}</del>{'\n'}</> : null}<ins>={suggestion.formula}</ins></pre>}
          {suggestion.rule && <pre>{suggestion.rule.sqref}: {suggestion.rule.type}{suggestion.rule.operator ? ` ${suggestion.rule.operator}` : ''} ={suggestion.rule.formula}{suggestion.rule.fill ? ` · fill ${suggestion.rule.fill}` : ''}</pre>}
          {suggestion.code && <pre>{suggestion.code}</pre>}
          <div className="xw-row">
            {appliable && <button type="button" className="adm-btn xw-btn-sm" disabled={applied.has(index)} onClick={() => apply(suggestion, index)}>{applied.has(index) ? <><Check size={15}/> Applied</> : suggestion.kind === 'vba' && !workbook.vba ? <><Download size={15}/> Download .bas</> : 'Apply'}</button>}
            {(suggestion.target || suggestion.rule) && <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => go(suggestion)}>Show</button>}
          </div>
        </div>
      })}
      {!answer.suggestions.length && !answer.summary && <p className="xw-muted">The AI had nothing to add.</p>}
    </div>}
  </aside>
}
