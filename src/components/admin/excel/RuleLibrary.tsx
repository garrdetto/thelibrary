import { useCallback, useEffect, useState } from 'react'
import { BookmarkPlus, Copy, Library, Trash2 } from 'lucide-react'
import { applyTemplate, copyRules, templateFromRule, type RuleTemplate } from '@/lib/excel/refactor'
import { areaName, parseCell } from '@/lib/excel/refs'
import type { CfRule } from '@/lib/excel/workbook'
import { selectionArea } from './CellPanel'
import type { Workbench } from './useWorkbench'

export function useRuleLibrary() {
  const [templates, setTemplates] = useState<RuleTemplate[]>([])
  const [error, setError] = useState('')
  useEffect(() => {
    fetch('/api/excel-assist?library=1').then(response => response.ok ? response.json() : { templates: [] }).then((data: { templates?: RuleTemplate[] }) => setTemplates(data.templates ?? [])).catch(() => {})
  }, [])
  const save = useCallback(async (next: RuleTemplate[]) => {
    setError('')
    const response = await fetch('/api/excel-assist', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'library', templates: next }) }).catch(() => null)
    if (!response?.ok) { setError('Your rule styles could not be saved. Try again.'); return false }
    setTemplates(next)
    return true
  }, [])
  return { templates, save, error }
}

export function SaveRuleButton({ bench, rule, library }: { bench: Workbench; rule: CfRule; library: ReturnType<typeof useRuleLibrary> }) {
  return <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" title="Save this rule’s logic and format to reuse in any workbook" aria-label="Save rule style" onClick={async () => {
    if (!bench.workbook) return
    const name = window.prompt('Name this rule style (for example “Overdue red”):', `${rule.type} ${rule.sqref}`.slice(0, 80))
    if (!name?.trim()) return
    if (await library.save([...library.templates, templateFromRule(bench.workbook, rule, name.trim())].slice(-200))) bench.setMessage({ tone: 'ok', text: `Saved the rule style “${name.trim()}”.` })
  }}><BookmarkPlus size={15}/></button>
}

export function RuleTools({ bench, sheet, checked, library }: { bench: Workbench; sheet: string; checked: string[]; library: ReturnType<typeof useRuleLibrary> }) {
  const workbook = bench.workbook!
  const selected = bench.selection && bench.selection.sheet === sheet ? areaName(selectionArea(bench.selection)) : 'A1'
  const [target, setTarget] = useState({ sheet, cell: selected.split(':')[0] })
  const [applyTo, setApplyTo] = useState(selected)
  useEffect(() => { setTarget(current => ({ ...current, cell: selected.split(':')[0] })); setApplyTo(selected) }, [selected])
  useEffect(() => { setTarget(current => ({ ...current, sheet })) }, [sheet])
  const copy = () => {
    const at = parseCell(target.cell)
    if (!at) { bench.setMessage({ tone: 'error', text: 'Enter the cell where the copied rules should start, like F2.' }); return }
    bench.apply(`Copied ${checked.length} rule${checked.length === 1 ? '' : 's'} to ${target.sheet}!${target.cell.toUpperCase()}`, current => copyRules(current, checked, target.sheet, at))
  }
  return <div className="xw-card">
    <h3 className="xw-row"><Copy size={16}/> Copy selected rules</h3>
    <p className="xw-muted">Tick rules below, then copy them so they start at another cell, on this sheet or another one. Their formulas shift the same way, like pasting formats in Excel.</p>
    <div className="xw-row" style={{ marginTop: 8 }}>
      <select className="xw-select" value={target.sheet} onChange={event => setTarget({ ...target, sheet: event.target.value })} aria-label="Copy to sheet">{workbook.sheets.map(item => <option key={item.name}>{item.name}</option>)}</select>
      <input className="xw-input is-mono" value={target.cell} onChange={event => setTarget({ ...target, cell: event.target.value.toUpperCase() })} aria-label="Starting cell" style={{ width: 100 }}/>
      <button type="button" className="adm-btn xw-btn-sm" disabled={!checked.length} onClick={copy}><Copy size={15}/> Copy {checked.length || ''} rule{checked.length === 1 ? '' : 's'}</button>
    </div>
    <h3 className="xw-row" style={{ marginTop: 14 }}><Library size={16}/> Saved rule styles <span className="xw-count">{library.templates.length}</span></h3>
    {library.error && <p className="xw-error">{library.error}</p>}
    {!library.templates.length ? <p className="xw-muted">Save any rule with its bookmark button to reuse it here, in this or any other workbook.</p> : <>
      <label className="xw-field" style={{ maxWidth: 260 }}>Apply to cells on {sheet}<input className="xw-input is-mono" value={applyTo} onChange={event => setApplyTo(event.target.value.toUpperCase())}/></label>
      <ul className="xw-list" style={{ marginTop: 8 }}>{library.templates.map(template => <li key={template.id} className="xw-row">
        <span className="xw-swatch" style={{ background: template.style.fill ?? (template.type === 'colorScale' ? 'linear-gradient(90deg,#f8696b,#ffeb84,#63be7b)' : undefined), color: template.style.font ?? undefined, fontWeight: template.style.bold ? 700 : undefined }}>{template.type === 'dataBar' ? 'Bar' : template.type === 'iconSet' ? 'Icons' : 'AaBb'}</span>
        <strong>{template.name}</strong><span className="xw-muted xw-mono">{template.type}{template.formulas[0] ? ` =${template.formulas[0].slice(0, 50)}` : ''}</span>
        <span style={{ marginLeft: 'auto' }} className="xw-row">
          <button type="button" className="adm-btn xw-btn-sm" onClick={() => bench.apply(`Applied “${template.name}” to ${sheet}!${applyTo}`, current => applyTemplate(current, sheet, applyTo, template))}>Apply</button>
          <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" aria-label={`Delete ${template.name}`} onClick={() => void library.save(library.templates.filter(item => item.id !== template.id))}><Trash2 size={15}/></button>
        </span>
      </li>)}</ul>
    </>}
  </div>
}
