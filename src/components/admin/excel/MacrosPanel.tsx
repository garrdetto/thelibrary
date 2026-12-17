import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Download, FileCode2, Plus, Save, Sparkles, Trash2, Wand2 } from 'lucide-react'
import { setVba } from '@/lib/excel/edits'
import { exportModule, validModuleName } from '@/lib/excel/vba'
import { highlightLine, lintVba, outline } from '@/lib/excel/vba-tools'
import type { ExcelFocus, ExcelTask } from '@/lib/excel/ai'
import type { Workbench } from './useWorkbench'

type Ask = (task: ExcelTask, focus: ExcelFocus, instruction?: string) => void

export function downloadText(fileName: string, text: string) {
  const url = URL.createObjectURL(new Blob([text.replace(/\r?\n/g, '\r\n')], { type: 'text/plain' }))
  const link = document.createElement('a')
  link.href = url
  link.download = fileName
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30_000)
}

export function CodeEditor({ value, onChange, label, onSave, jumpTo }: { value: string; onChange: (value: string) => void; label: string; onSave?: () => void; jumpTo?: { line: number; nonce: number } | null }) {
  const area = useRef<HTMLTextAreaElement>(null)
  const lines = value.split('\n')
  useEffect(() => {
    const element = area.current
    if (!element || !jumpTo) return
    const offset = lines.slice(0, jumpTo.line - 1).reduce((sum, line) => sum + line.length + 1, 0)
    element.focus()
    element.setSelectionRange(offset, offset)
    element.closest('.xw-code-wrap')?.scrollTo({ top: Math.max(0, (jumpTo.line - 4) * 20.15) })
  }, [jumpTo])
  const onKey = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's') { event.preventDefault(); onSave?.(); return }
    if (event.key !== 'Tab') return
    event.preventDefault()
    const element = event.currentTarget
    const { selectionStart: start, selectionEnd: end } = element
    const next = `${value.slice(0, start)}    ${value.slice(end)}`
    onChange(next)
    requestAnimationFrame(() => { element.selectionStart = element.selectionEnd = start + 4 })
  }
  return <div className="xw-code-wrap">
    <div className="xw-gutter" aria-hidden>{lines.map((_, index) => index + 1).join('\n')}</div>
    <div className="xw-code-stack">
      <pre className="xw-code-paint" aria-hidden>{lines.map((line, index) => <span key={index}>{highlightLine(line).map((span, at) => span.kind === 'plain' ? span.text : <span key={at} className={`vb-${span.kind}`}>{span.text}</span>)}{'\n'}</span>)}</pre>
      <textarea ref={area} className="xw-code" value={value} spellCheck={false} aria-label={label} onChange={event => onChange(event.target.value)} onKeyDown={onKey}
        style={{ height: `${Math.max(420, lines.length * 20.15 + 24)}px` }}/>
    </div>
  </div>
}

export function MacrosPanel({ bench, onAsk }: { bench: Workbench; onAsk: Ask }) {
  const workbook = bench.workbook!
  const project = workbook.vba
  const [chosen, setChosen] = useState(project?.modules.find(module => module.kind === 'standard')?.name ?? project?.modules[0]?.name ?? '')
  const module = project?.modules.find(item => item.name === chosen) ?? null
  const [draft, setDraft] = useState(module?.code.replace(/\r\n/g, '\n') ?? '')
  const [newName, setNewName] = useState('')
  const [jump, setJump] = useState<{ line: number; nonce: number } | null>(null)
  const procedures = useMemo(() => outline(draft), [draft])
  const issues = useMemo(() => lintVba(draft), [draft])
  useEffect(() => { setDraft(module?.code.replace(/\r\n/g, '\n') ?? '') }, [module])
  if (!project) {
    return <div className="xw-main">
      <div className="xw-card">
        <h3>No macros in this workbook</h3>
        <p className="xw-muted">{workbook.vbaError ?? 'Macro editing works on .xlsm files that already have a macro project. To start one, open the file in Excel, press Alt+F11, insert a module, and save as .xlsm. You can still have the AI write a macro here and download it as a .bas file to import (File → Import File in the VBA editor).'}</p>
      </div>
      <button type="button" className="adm-btn" onClick={() => onAsk('write', { kind: 'module', module: 'NewMacros', moduleKind: 'new', code: '' })}><Wand2 size={16}/> Write a macro with AI</button>
    </div>
  }
  const changed = module ? draft !== module.code.replace(/\r\n/g, '\n') : false
  const save = () => { if (module && changed) bench.apply(`Saved macro module ${module.name}`, current => setVba(current, [{ kind: 'update', name: module.name, code: draft }])) }
  const add = () => {
    if (!validModuleName(newName)) { bench.setMessage({ tone: 'error', text: 'A module name starts with a letter and uses only letters, numbers and _ (up to 31).' }); return }
    if (bench.apply(`Added macro module ${newName}`, current => setVba(current, [{ kind: 'add', name: newName, code: 'Option Explicit\n' }]))) { setChosen(newName); setNewName('') }
  }
  const remove = () => {
    if (!module || !window.confirm(`Remove the module ${module.name} and all its code? You can undo this before saving.`)) return
    if (bench.apply(`Removed macro module ${module.name}`, current => setVba(current, [{ kind: 'remove', name: module.name }]))) setChosen(project.modules.find(item => item.name !== module.name)?.name ?? '')
  }
  const focus: ExcelFocus = { kind: 'module', module: module?.name ?? 'NewMacros', moduleKind: module?.kind ?? 'new', code: draft.slice(0, 120_000) }
  return <div className="xw-main">
    <div className="xw-modules" role="group" aria-label="Macro modules">
      {project.modules.map(item => <button key={item.name} type="button" aria-pressed={item.name === chosen} onClick={() => { if (changed && !window.confirm('Leave this module without saving your changes?')) return; setChosen(item.name) }}><FileCode2 size={15}/> {item.name}<span className="xw-muted">{item.kind === 'document' ? 'sheet' : item.kind === 'class' ? 'class' : ''}</span></button>)}
    </div>
    <div className="xw-row">
      <input className="xw-input is-mono" value={newName} onChange={event => setNewName(event.target.value)} placeholder="NewModule" aria-label="New module name" style={{ width: 180 }}/>
      <button type="button" className="adm-btn xw-btn-sm" onClick={add} disabled={!newName}><Plus size={15}/> Add module</button>
      {project.codePage !== 1252 && <span className="xw-muted">Code page {project.codePage}: only plain ASCII can be saved.</span>}
    </div>
    {module ? <>
      <div className="xw-row">
        <strong>{module.name}</strong><span className="xw-muted">{module.kind === 'document' ? 'Code behind a sheet or the workbook' : module.kind === 'class' ? 'Class module' : 'Standard module'}</span>
        <span style={{ marginLeft: 'auto' }} className="xw-row">
          <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk('explain', focus)}><Sparkles size={15}/> Explain</button>
          <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk('fix', focus)}><Sparkles size={15}/> Find bugs</button>
          <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk('optimize', focus)}><Wand2 size={15}/> Speed up</button>
          <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => { const file = exportModule({ ...module, code: draft }); downloadText(file.fileName, file.text) }}><Download size={15}/> Export</button>
          {module.kind !== 'document' && <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={remove}><Trash2 size={15}/> Remove</button>}
          <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" onClick={save} disabled={!changed}><Save size={15}/> Save module</button>
        </span>
      </div>
      <div className="xw-macro">
        <CodeEditor value={draft} onChange={setDraft} label={`Code of ${module.name}`} onSave={save} jumpTo={jump}/>
        <aside className="xw-macro-side">
          <h4>Procedures <span className="xw-count">{procedures.length}</span></h4>
          <ul className="xw-list">{procedures.map(proc => <li key={`${proc.name}${proc.line}`}><button type="button" className="xw-link xw-mono" onClick={() => setJump({ line: proc.line, nonce: Date.now() })}>{proc.name}</button> <span className="xw-muted">{proc.kind}{proc.scope === 'Private' ? ' · private' : ''}</span></li>)}{!procedures.length && <li className="xw-muted">None yet.</li>}</ul>
          <h4>Checks <span className="xw-count">{issues.length}</span></h4>
          <ul className="xw-list">{issues.slice(0, 60).map((issue, index) => <li key={index} className={`xw-issue${issue.level === 'error' ? ' is-error' : ''}`} style={issue.level === 'info' ? { color: 'var(--lib-muted)' } : undefined}><button type="button" className="xw-link" onClick={() => setJump({ line: issue.line, nonce: Date.now() })}>Line {issue.line}</button>: {issue.message}</li>)}{!issues.length && <li className="xw-muted">No problems found.</li>}</ul>
        </aside>
      </div>
      <p className="xw-muted">Saving rewrites this module in the file and clears Excel’s compiled cache, so Excel recompiles the macros from this code the next time the file opens. Ctrl+S saves the module; Tab indents.</p>
    </> : <p className="xw-muted">Pick a module.</p>}
  </div>
}
