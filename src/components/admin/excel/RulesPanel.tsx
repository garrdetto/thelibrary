import { useEffect, useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowDown, ArrowUp, Merge, Plus, Sparkles, Trash2 } from 'lucide-react'
import { addRule, deleteRules, applyMerges, moveRule, planMerges, updateRule, type RuleInput } from '@/lib/excel/edits'
import { areaName, parseSqref } from '@/lib/excel/refs'
import { findSheet, type CfRule } from '@/lib/excel/workbook'
import type { ExcelFocus, ExcelTask } from '@/lib/excel/ai'
import { RuleSwatch } from './RuleSwatch'
import { RuleTools, SaveRuleButton, useRuleLibrary } from './RuleLibrary'
import { selectionArea } from './CellPanel'
import type { Workbench } from './useWorkbench'

type Ask = (task: ExcelTask, focus: ExcelFocus, instruction?: string) => void

const operators = [
  ['greaterThan', 'greater than'], ['greaterThanOrEqual', 'greater than or equal to'], ['lessThan', 'less than'], ['lessThanOrEqual', 'less than or equal to'],
  ['equal', 'equal to'], ['notEqual', 'not equal to'], ['between', 'between'], ['notBetween', 'not between'],
] as const

const ruleKinds = [
  ['expression', 'Formula is true'], ['cellIs', 'Cell value is'], ['containsText', 'Text contains'], ['notContainsText', 'Text does not contain'], ['beginsWith', 'Text begins with'], ['endsWith', 'Text ends with'],
  ['containsBlanks', 'Cell is blank'], ['notContainsBlanks', 'Cell is not blank'], ['containsErrors', 'Cell shows an error'], ['duplicateValues', 'Duplicate values'], ['uniqueValues', 'Unique values'],
] as const

const typeLabel = (rule: CfRule) => {
  const kind = ruleKinds.find(([id]) => id === rule.type)?.[1] ?? rule.type
  const operator = operators.find(([id]) => id === rule.operator)?.[1]
  return rule.type === 'cellIs' && operator ? `${kind} ${operator}` : kind
}

function textRuleFormula(type: string, text: string, anchor: string) {
  const quoted = `"${text.replace(/"/g, '""')}"`
  if (type === 'containsText') return `NOT(ISERROR(SEARCH(${quoted},${anchor})))`
  if (type === 'notContainsText') return `ISERROR(SEARCH(${quoted},${anchor}))`
  if (type === 'beginsWith') return `LEFT(${anchor},LEN(${quoted}))=${quoted}`
  if (type === 'endsWith') return `RIGHT(${anchor},LEN(${quoted}))=${quoted}`
  if (type === 'containsBlanks') return `LEN(TRIM(${anchor}))=0`
  if (type === 'notContainsBlanks') return `LEN(TRIM(${anchor}))>0`
  if (type === 'containsErrors') return `ISERROR(${anchor})`
  return ''
}

function RuleRow({ bench, rule, index, total, checked, onCheck, library }: { bench: Workbench; rule: CfRule; index: number; total: number; checked: boolean; onCheck: (on: boolean) => void; library: ReturnType<typeof useRuleLibrary> }) {
  const [sqref, setSqref] = useState(rule.sqref)
  const [formulas, setFormulas] = useState(rule.formulas)
  useEffect(() => { setSqref(rule.sqref); setFormulas(rule.formulas) }, [rule])
  const editable = !['colorScale', 'dataBar', 'iconSet'].includes(rule.type)
  const dxf = rule.dxfId !== null ? bench.workbook?.dxfs[rule.dxfId] : undefined
  const save = (edit: Parameters<typeof updateRule>[2], label: string) => bench.apply(label, current => updateRule(current, rule.id, edit))
  return <div className={`xw-rule${checked ? ' is-selected' : ''}`}>
    <div className="xw-rule-head">
      <input type="checkbox" checked={checked} onChange={event => onCheck(event.target.checked)} aria-label={`Select rule ${index + 1}`}/>
      <span className="xw-count" title="Priority">{index + 1}</span>
      {bench.workbook && <RuleSwatch workbook={bench.workbook} rule={rule}/>}
      <strong>{typeLabel(rule)}</strong>
      {rule.hasExt && <span className="xw-muted">(has Excel 2010+ settings)</span>}
      <span style={{ marginLeft: 'auto' }} className="xw-row">
        <label className="xw-check"><input type="checkbox" checked={rule.stopIfTrue} onChange={event => save({ stopIfTrue: event.target.checked }, 'Changed Stop if true')}/> Stop if true</label>
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" disabled={index === 0} onClick={() => bench.apply('Raised a rule', current => moveRule(current, rule.id, -1))} aria-label="Higher priority"><ArrowUp size={15}/></button>
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" disabled={index === total - 1} onClick={() => bench.apply('Lowered a rule', current => moveRule(current, rule.id, 1))} aria-label="Lower priority"><ArrowDown size={15}/></button>
        <SaveRuleButton bench={bench} rule={rule} library={library}/>
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => bench.apply('Deleted a rule', current => deleteRules(current, [rule.id]))} aria-label="Delete rule"><Trash2 size={15}/></button>
      </span>
    </div>
    <div className="xw-rule-grid">
      <label className="xw-field">Applies to
        <input className="xw-input is-mono" value={sqref} onChange={event => setSqref(event.target.value.toUpperCase())}
          onBlur={() => { if (sqref !== rule.sqref && parseSqref(sqref).length) save({ sqref }, 'Changed where a rule applies') }}
          onKeyDown={event => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}/>
      </label>
      {editable && formulas.length > 0 && <div className="xw-field">{rule.type === 'cellIs' ? 'Value' : 'Formula'}{rule.formulas.length > 1 ? 's' : ''}
        {formulas.map((formula, position) => <input key={position} className="xw-input is-mono" value={`=${formula}`} spellCheck={false}
          onChange={event => setFormulas(list => list.map((item, at) => at === position ? event.target.value.replace(/^=/, '') : item))}
          onBlur={() => { if (JSON.stringify(formulas) !== JSON.stringify(rule.formulas)) save({ formulas }, 'Changed a rule formula') }}
          onKeyDown={event => { if (event.key === 'Enter') (event.target as HTMLInputElement).blur() }}/>)}
      </div>}
    </div>
    {editable && <div className="xw-row">
      <label className="xw-check">Fill <input type="color" value={dxf?.fill ?? '#ffffff'} onChange={event => save({ style: { fill: event.target.value, font: dxf?.font ?? null, bold: dxf?.bold, italic: dxf?.italic } }, 'Changed a rule’s fill')}/></label>
      <label className="xw-check">Text <input type="color" value={dxf?.font ?? '#000000'} onChange={event => save({ style: { fill: dxf?.fill ?? null, font: event.target.value, bold: dxf?.bold, italic: dxf?.italic } }, 'Changed a rule’s text colour')}/></label>
      <label className="xw-check"><input type="checkbox" checked={Boolean(dxf?.bold)} onChange={event => save({ style: { fill: dxf?.fill ?? null, font: dxf?.font ?? null, bold: event.target.checked, italic: dxf?.italic } }, 'Changed a rule’s bold')}/> Bold</label>
    </div>}
  </div>
}

export function RulesPanel({ bench, onAsk }: { bench: Workbench; onAsk: Ask }) {
  const workbook = bench.workbook!
  const [sheetName, setSheetName] = useState(bench.selection?.sheet ?? workbook.sheets[0]?.name ?? '')
  const sheet = findSheet(workbook, sheetName) ?? workbook.sheets[0]
  const [checked, setChecked] = useState<Set<string>>(new Set())
  const library = useRuleLibrary()
  const [query, setQuery] = useState('')
  const selected = bench.selection && bench.selection.sheet === sheet?.name ? areaName(selectionArea(bench.selection)) : 'A1'
  const [form, setForm] = useState({ sqref: selected, type: 'expression' as RuleInput['type'], operator: 'greaterThan', value: '', value2: '', fill: '#FFC7CE', font: '#9C0006', bold: false, italic: false, first: true })
  useEffect(() => { setForm(current => ({ ...current, sqref: selected })) }, [selected])
  const rules = useMemo(() => [...(sheet?.cf ?? [])].sort((a, b) => a.priority - b.priority), [sheet])
  const shown = rules.filter(rule => !query || rule.sqref.toLowerCase().includes(query.toLowerCase()) || rule.formulas.some(formula => formula.toLowerCase().includes(query.toLowerCase())))
  const plan = useMemo(() => sheet ? planMerges(workbook, sheet.name) : [], [workbook, sheet])
  if (!sheet) return <p className="xw-muted">This workbook has no worksheets.</p>
  const removable = plan.reduce((sum, group) => sum + group.before - 1, 0)

  const submit = (event: FormEvent) => {
    event.preventDefault()
    const areas = parseSqref(form.sqref)
    if (!areas.length) { bench.setMessage({ tone: 'error', text: 'Enter the cells the rule applies to, like A2:D50.' }); return }
    const anchor = areaName({ ...areas[0], r2: areas[0].r1, c2: areas[0].c1 })
    let input: RuleInput
    if (form.type === 'expression') {
      if (!form.value.trim()) { bench.setMessage({ tone: 'error', text: `Type a formula that is TRUE for the cells to format, written for ${anchor}, like =$B${areas[0].r1}>100.` }); return }
      input = { sqref: form.sqref, type: 'expression', formulas: [form.value], style: form }
    } else if (form.type === 'cellIs') {
      if (!form.value.trim()) { bench.setMessage({ tone: 'error', text: 'Type the value to compare with.' }); return }
      input = { sqref: form.sqref, type: 'cellIs', operator: form.operator, formulas: form.operator.includes('etween') ? [form.value, form.value2] : [form.value], style: form }
    } else if (form.type === 'duplicateValues' || form.type === 'uniqueValues') {
      input = { sqref: form.sqref, type: form.type, formulas: [], style: form }
    } else {
      input = { sqref: form.sqref, type: form.type, formulas: [textRuleFormula(form.type, form.value, anchor)], text: ['containsText', 'notContainsText', 'beginsWith', 'endsWith'].includes(form.type) ? form.value : null, style: form }
    }
    bench.apply(`Added a conditional format on ${sheet.name}!${form.sqref}`, current => addRule(current, sheet.name, input, form.first))
  }
  const needsValue = !['containsBlanks', 'notContainsBlanks', 'containsErrors', 'duplicateValues', 'uniqueValues'].includes(form.type)
  const focus: ExcelFocus = { kind: 'rules', sheet: sheet.name, rules: rules.slice(0, 80).map(rule => ({ sqref: rule.sqref.slice(0, 2_000), type: rule.type, operator: rule.operator, formulas: rule.formulas.slice(0, 3), stopIfTrue: rule.stopIfTrue, text: rule.text })) }

  return <div className="xw-main">
    <div className="xw-row">
      <select className="xw-select" value={sheet.name} onChange={event => { setSheetName(event.target.value); setChecked(new Set()) }} aria-label="Sheet">{workbook.sheets.map(item => <option key={item.name} value={item.name}>{item.name} ({item.cf.length})</option>)}</select>
      <input className="xw-input" value={query} onChange={event => setQuery(event.target.value)} placeholder="Filter by range or formula" aria-label="Filter rules" style={{ flex: 1 }}/>
      <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk('optimize', focus)} disabled={!rules.length}><Sparkles size={15}/> Optimize rules</button>
      <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk('ideas', focus)}><Sparkles size={15}/> Formatting ideas</button>
    </div>
    {plan.length > 0 && <div className="xw-card xw-row">
      <div style={{ flex: 1 }}><h3>{removable} fragmented rule{removable === 1 ? '' : 's'} can be merged</h3><p className="xw-muted">{plan.length} rule{plan.length === 1 ? ' is' : 's are'} split into {plan.reduce((sum, group) => sum + group.before, 0)} copies over separate ranges (usually from copying and pasting cells). Merging keeps exactly the same formatting.</p>
        <ul className="xw-list" style={{ marginTop: 6 }}>{plan.slice(0, 6).map(group => <li key={group.ids[0]} className="xw-mono">{group.before} × {group.type} → {group.sqref.length > 80 ? `${group.sqref.slice(0, 80)}…` : group.sqref}</li>)}</ul></div>
      <button type="button" className="adm-btn adm-btn-primary" onClick={() => bench.apply(`Merged ${removable} fragmented rules on ${sheet.name}`, current => applyMerges(current, plan))}><Merge size={16}/> Merge</button>
    </div>}
    <form className="xw-card" onSubmit={submit}>
      <h3>Add a rule</h3>
      <div className="xw-row">
        <label className="xw-field">Applies to<input className="xw-input is-mono" value={form.sqref} onChange={event => setForm({ ...form, sqref: event.target.value.toUpperCase() })} style={{ width: 160 }}/></label>
        <label className="xw-field">Format cells when<select className="xw-select" value={form.type} onChange={event => setForm({ ...form, type: event.target.value as RuleInput['type'] })}>{ruleKinds.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
        {form.type === 'cellIs' && <label className="xw-field">Comparison<select className="xw-select" value={form.operator} onChange={event => setForm({ ...form, operator: event.target.value })}>{operators.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>}
        {needsValue && <label className="xw-field" style={{ flex: 1, minWidth: 200 }}>{form.type === 'expression' ? `Formula (for the first cell, ${form.sqref.split(/[\s:]/)[0] || 'A1'})` : form.type === 'cellIs' ? 'Value or formula' : 'Text'}<input className={`xw-input${form.type === 'expression' || form.type === 'cellIs' ? ' is-mono' : ''}`} value={form.value} onChange={event => setForm({ ...form, value: event.target.value })} placeholder={form.type === 'expression' ? '=$C2>$D2' : form.type === 'cellIs' ? '100 or =$H$1' : 'overdue'}/></label>}
        {form.type === 'cellIs' && form.operator.includes('etween') && <label className="xw-field">and<input className="xw-input is-mono" value={form.value2} onChange={event => setForm({ ...form, value2: event.target.value })}/></label>}
      </div>
      <div className="xw-row" style={{ marginTop: 8 }}>
        <label className="xw-check">Fill <input type="color" value={form.fill} onChange={event => setForm({ ...form, fill: event.target.value })}/></label>
        <label className="xw-check">Text <input type="color" value={form.font} onChange={event => setForm({ ...form, font: event.target.value })}/></label>
        <label className="xw-check"><input type="checkbox" checked={form.bold} onChange={event => setForm({ ...form, bold: event.target.checked })}/> Bold</label>
        <label className="xw-check"><input type="checkbox" checked={form.italic} onChange={event => setForm({ ...form, italic: event.target.checked })}/> Italic</label>
        <label className="xw-check"><input type="checkbox" checked={form.first} onChange={event => setForm({ ...form, first: event.target.checked })}/> Top priority</label>
        <span className="xw-swatch" style={{ background: form.fill, color: form.font, fontWeight: form.bold ? 700 : 400, fontStyle: form.italic ? 'italic' : 'normal' }}>AaBb</span>
        <button type="submit" className="adm-btn adm-btn-primary xw-btn-sm" style={{ marginLeft: 'auto' }}><Plus size={15}/> Add rule</button>
      </div>
    </form>
    <RuleTools bench={bench} sheet={sheet.name} checked={[...checked].filter(id => sheet.cf.some(rule => rule.id === id))} library={library}/>
    <div className="xw-row">
      <strong>{rules.length} rule{rules.length === 1 ? '' : 's'} on {sheet.name}</strong>
      {sheet.x14Rules > 0 && <span className="xw-muted">plus {sheet.x14Rules} Excel 2010+ rule{sheet.x14Rules === 1 ? '' : 's'} (kept as they are)</span>}
      {checked.size > 0 && <button type="button" className="adm-btn adm-btn-danger xw-btn-sm" style={{ marginLeft: 'auto' }} onClick={() => { bench.apply(`Deleted ${checked.size} rules`, current => deleteRules(current, [...checked])); setChecked(new Set()) }}><Trash2 size={15}/> Delete {checked.size} selected</button>}
    </div>
    {!rules.length && <p className="xw-muted">No conditional formats on this sheet yet.</p>}
    {shown.slice(0, 300).map(rule => <RuleRow key={rule.id} bench={bench} rule={rule} index={rules.indexOf(rule)} total={rules.length} library={library} checked={checked.has(rule.id)} onCheck={on => setChecked(current => { const next = new Set(current); if (on) next.add(rule.id); else next.delete(rule.id); return next })}/>)}
    {shown.length > 300 && <p className="xw-muted">Showing the first 300 rules. Merge fragments or filter to see the rest.</p>}
  </div>
}
