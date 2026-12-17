import { useEffect, useMemo, useState } from 'react'
import { ListChecks, Pencil, Plus, Tag, Trash2 } from 'lucide-react'
import { nameCandidates, nameRange, setValidations, validationInput, validationProblem, type ValidationInput } from '@/lib/excel/refactor'
import { areaName } from '@/lib/excel/refs'
import { findSheet } from '@/lib/excel/workbook'
import { selectionArea } from './CellPanel'
import type { Workbench } from './useWorkbench'

const types: [ValidationInput['type'], string][] = [['list', 'List (drop-down)'], ['whole', 'Whole number'], ['decimal', 'Decimal'], ['date', 'Date'], ['time', 'Time'], ['textLength', 'Text length'], ['custom', 'Custom formula'], ['none', 'Any value (message only)']]
const operators: [string, string][] = [['between', 'between'], ['notBetween', 'not between'], ['equal', 'equal to'], ['notEqual', 'not equal to'], ['greaterThan', 'greater than'], ['lessThan', 'less than'], ['greaterThanOrEqual', 'at least'], ['lessThanOrEqual', 'at most']]

const blank = (sqref: string): ValidationInput => ({ sqref, type: 'list', operator: 'between', formula1: '', formula2: '', allowBlank: true, inCellDropdown: true, promptTitle: '', prompt: '', errorStyle: 'stop', errorTitle: '', error: '' })

function Form({ value, onChange }: { value: ValidationInput; onChange: (value: ValidationInput) => void }) {
  const set = (patch: Partial<ValidationInput>) => onChange({ ...value, ...patch })
  const needsOperator = !['list', 'custom', 'none'].includes(value.type)
  const two = needsOperator && ['between', 'notBetween'].includes(value.operator ?? 'between')
  return <div className="xw-row" style={{ alignItems: 'end' }}>
    <label className="xw-field">Cells<input className="xw-input is-mono" value={value.sqref} onChange={event => set({ sqref: event.target.value.toUpperCase() })} style={{ width: 140 }}/></label>
    <label className="xw-field">Allow<select className="xw-select" value={value.type} onChange={event => set({ type: event.target.value as ValidationInput['type'] })}>{types.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
    {needsOperator && <label className="xw-field">Data<select className="xw-select" value={value.operator ?? 'between'} onChange={event => set({ operator: event.target.value })}>{operators.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
    {value.type !== 'none' && <label className="xw-field" style={{ flex: 1, minWidth: 180 }}>{value.type === 'list' ? 'Items (Yes,No) or a range (=$H$2:$H$20)' : value.type === 'custom' ? 'Formula that must be TRUE' : two ? 'Minimum' : 'Value'}<input className="xw-input is-mono" value={value.type === 'list' ? value.formula1.replace(/^"|"$/g, '') : value.formula1} onChange={event => set({ formula1: event.target.value })}/></label>}
    {two && <label className="xw-field">Maximum<input className="xw-input is-mono" value={value.formula2} onChange={event => set({ formula2: event.target.value })} style={{ width: 120 }}/></label>}
    <label className="xw-check"><input type="checkbox" checked={value.allowBlank} onChange={event => set({ allowBlank: event.target.checked })}/> Ignore blank</label>
    {value.type === 'list' && <label className="xw-check"><input type="checkbox" checked={value.inCellDropdown} onChange={event => set({ inCellDropdown: event.target.checked })}/> Show arrow</label>}
    <label className="xw-field">Hint title<input className="xw-input" value={value.promptTitle} maxLength={32} onChange={event => set({ promptTitle: event.target.value })} style={{ width: 120 }}/></label>
    <label className="xw-field" style={{ flex: 1, minWidth: 160 }}>Hint shown when selected<input className="xw-input" value={value.prompt} maxLength={255} onChange={event => set({ prompt: event.target.value })}/></label>
    <label className="xw-field">On a bad entry<select className="xw-select" value={value.errorStyle} onChange={event => set({ errorStyle: event.target.value as ValidationInput['errorStyle'] })}><option value="stop">Stop</option><option value="warning">Warn</option><option value="information">Inform</option></select></label>
    <label className="xw-field" style={{ flex: 1, minWidth: 160 }}>Error message<input className="xw-input" value={value.error} maxLength={225} onChange={event => set({ error: event.target.value })}/></label>
  </div>
}

export function ValidationsEditor({ bench }: { bench: Workbench }) {
  const workbook = bench.workbook!
  const [sheetName, setSheetName] = useState(bench.selection?.sheet ?? workbook.sheets[0]?.name ?? '')
  const sheet = findSheet(workbook, sheetName) ?? workbook.sheets[0]
  const selected = bench.selection && sheet && bench.selection.sheet === sheet.name ? areaName(selectionArea(bench.selection)) : 'A1'
  const [draft, setDraft] = useState<ValidationInput>(blank(selected))
  const [editing, setEditing] = useState<number | null>(null)
  useEffect(() => { if (editing === null) setDraft(current => ({ ...current, sqref: selected })) }, [selected, editing])
  if (!sheet) return null
  const list = sheet.validations.map(validationInput)
  const save = (next: ValidationInput[], label: string) => bench.apply(label, current => setValidations(current, sheet.name, next))
  const submit = () => {
    const problem = validationProblem(draft)
    if (problem) { bench.setMessage({ tone: 'error', text: problem }); return }
    const next = editing === null ? [...list, draft] : list.map((item, index) => index === editing ? draft : item)
    if (save(next, editing === null ? `Added a drop-down on ${sheet.name}!${draft.sqref}` : `Changed the drop-down on ${sheet.name}!${draft.sqref}`)) { setEditing(null); setDraft(blank(selected)) }
  }
  return <div className="xw-card">
    <h3 className="xw-row"><ListChecks size={16}/> Drop-downs and data validation</h3>
    <div className="xw-row"><select className="xw-select" value={sheet.name} onChange={event => { setSheetName(event.target.value); setEditing(null) }} aria-label="Sheet">{workbook.sheets.map(item => <option key={item.name} value={item.name}>{item.name} ({item.validations.length})</option>)}</select></div>
    <ul className="xw-list" style={{ margin: '10px 0' }}>{list.map((item, index) => <li key={index} className="xw-row">
      <span className="xw-mono">{item.sqref}</span><span>{types.find(([id]) => id === item.type)?.[1] ?? item.type}</span><span className="xw-muted xw-mono">{item.formula1}{item.formula2 ? ` – ${item.formula2}` : ''}</span>
      <span style={{ marginLeft: 'auto' }} className="xw-row">
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" aria-label="Edit" onClick={() => { setEditing(index); setDraft(item) }}><Pencil size={15}/></button>
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" aria-label="Delete" onClick={() => save(list.filter((_, at) => at !== index), `Removed the drop-down on ${sheet.name}!${item.sqref}`)}><Trash2 size={15}/></button>
      </span>
    </li>)}{!list.length && <li className="xw-muted">None on this sheet.</li>}</ul>
    {sheet.x14Rules > 0 && <p className="xw-muted">Drop-downs stored in Excel’s 2010 extension format are kept as they are.</p>}
    <h4>{editing === null ? 'Add one' : `Edit ${list[editing]?.sqref}`}</h4>
    <Form value={draft} onChange={setDraft}/>
    <div className="xw-row" style={{ marginTop: 8 }}>
      <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" onClick={submit}><Plus size={15}/> {editing === null ? 'Add drop-down' : 'Save changes'}</button>
      {editing !== null && <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => { setEditing(null); setDraft(blank(selected)) }}>Cancel</button>}
    </div>
  </div>
}

export function NameSuggestions({ bench }: { bench: Workbench }) {
  const workbook = bench.workbook!
  const candidates = useMemo(() => nameCandidates(workbook), [workbook])
  const [labels, setLabels] = useState<Record<string, string>>({})
  if (!candidates.length) return null
  return <div className="xw-card">
    <h3 className="xw-row"><Tag size={16}/> Ranges worth naming</h3>
    <p className="xw-muted">These fixed ranges are typed out again and again. Give one a name and every formula, rule and drop-down that uses it switches to the name, so it reads clearly and changes in one place.</p>
    <ul className="xw-list" style={{ marginTop: 8 }}>{candidates.slice(0, 20).map(item => {
      const key = item.text
      return <li key={key} className="xw-row">
        <span className="xw-mono">{item.text}</span><span className="xw-count" title="Times used">{item.count}×</span><span className="xw-muted" style={{ fontSize: 13 }}>{item.where.slice(0, 3).join(', ')}</span>
        <span style={{ marginLeft: 'auto' }} className="xw-row">
          <input className="xw-input is-mono" placeholder="NameIt" value={labels[key] ?? ''} onChange={event => setLabels({ ...labels, [key]: event.target.value })} aria-label={`Name for ${item.text}`} style={{ width: 150 }}/>
          <button type="button" className="adm-btn xw-btn-sm" disabled={!labels[key]} onClick={() => bench.apply(`Named ${item.text} as ${labels[key]}`, current => nameRange(current, item, labels[key]))}>Name it</button>
        </span>
      </li>
    })}</ul>
  </div>
}
