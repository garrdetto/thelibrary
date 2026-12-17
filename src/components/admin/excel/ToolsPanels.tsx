import { useMemo, useState } from 'react'
import type { FormEvent } from 'react'
import { ArrowRightLeft, Pencil, Plus, Replace, Search, Sparkles, Trash2 } from 'lucide-react'
import { applyLookupConversion, previewLookupConversion, type LookupStyle } from '@/lib/excel/refactor'
import { applyReplace, previewReplace, renameSheet, setNames, validName, validSheetName, type ReplaceOptions } from '@/lib/excel/edits'
import type { ExcelFocus, ExcelTask } from '@/lib/excel/ai'
import type { Workbench } from './useWorkbench'
import { NameSuggestions, ValidationsEditor } from './ValidationsEditor'

type Ask = (task: ExcelTask, focus: ExcelFocus, instruction?: string) => void

export function NamesPanel({ bench, onAsk, onDeleteName }: { bench: Workbench; onAsk: Ask; onDeleteName: (name: string, scope: string | null) => void }) {
  const workbook = bench.workbook!
  const [query, setQuery] = useState('')
  const [editing, setEditing] = useState<string | null>(null)
  const [draft, setDraft] = useState('')
  const [form, setForm] = useState({ name: '', scope: '', refersTo: '' })
  const names = workbook.names.filter(name => !query || name.name.toLowerCase().includes(query.toLowerCase()) || name.refersTo.toLowerCase().includes(query.toLowerCase()))
  const key = (name: { name: string; scope: string | null }) => `${name.scope ?? ''}|${name.name}`
  const add = (event: FormEvent) => {
    event.preventDefault()
    const problem = validName(form.name)
    if (problem) { bench.setMessage({ tone: 'error', text: problem }); return }
    if (!form.refersTo.trim()) { bench.setMessage({ tone: 'error', text: 'Type what the name refers to, like =Data!$A$2:$A$500.' }); return }
    if (bench.apply(`Defined ${form.name}`, current => setNames(current, { upsert: [{ name: form.name, scope: form.scope || null, refersTo: form.refersTo }] }))) setForm({ name: '', scope: '', refersTo: '' })
  }
  return <div className="xw-main">
    <div className="xw-row">
      <input className="xw-input" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search names" aria-label="Search names" style={{ flex: 1 }}/>
      <button type="button" className="adm-btn xw-btn-sm" onClick={() => onAsk('ideas', { kind: 'workbook' }, 'Suggest named ranges (and LAMBDA names where useful) that would make the formulas in this workbook clearer, and show which formulas would use them.')}><Sparkles size={15}/> Suggest names</button>
    </div>
    <form className="xw-card xw-row" onSubmit={add}>
      <label className="xw-field">Name<input className="xw-input is-mono" value={form.name} onChange={event => setForm({ ...form, name: event.target.value })} placeholder="SalesRange"/></label>
      <label className="xw-field">Scope<select className="xw-select" value={form.scope} onChange={event => setForm({ ...form, scope: event.target.value })}><option value="">Workbook</option>{workbook.sheets.map(sheet => <option key={sheet.name}>{sheet.name}</option>)}</select></label>
      <label className="xw-field" style={{ flex: 1, minWidth: 220 }}>Refers to<input className="xw-input is-mono" value={form.refersTo} onChange={event => setForm({ ...form, refersTo: event.target.value })} placeholder="=Data!$A$2:$A$500"/></label>
      <button type="submit" className="adm-btn adm-btn-primary xw-btn-sm" style={{ alignSelf: 'end' }}><Plus size={15}/> Add name</button>
    </form>
    <div className="xw-table-wrap">
      <table className="xw-table">
        <thead><tr><th>Name</th><th>Scope</th><th>Refers to</th><th/></tr></thead>
        <tbody>{names.map(name => <tr key={key(name)}>
          <td className="xw-mono">{name.name}{name.hidden && <span className="xw-muted"> (hidden)</span>}</td>
          <td>{name.scope ?? 'Workbook'}</td>
          <td>{editing === key(name)
            ? <input className="xw-input is-mono" autoFocus value={draft} onChange={event => setDraft(event.target.value)} style={{ width: '100%' }}
              onKeyDown={event => { if (event.key === 'Escape') setEditing(null); if (event.key === 'Enter') { bench.apply(`Changed ${name.name}`, current => setNames(current, { upsert: [{ name: name.name, scope: name.scope, refersTo: draft, hidden: name.hidden }] })); setEditing(null) } }}
              onBlur={() => setEditing(null)}/>
            : <span className="xw-mono">={name.refersTo}</span>}</td>
          <td style={{ whiteSpace: 'nowrap' }}>
            <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" aria-label={`Edit ${name.name}`} onClick={() => { setEditing(key(name)); setDraft(`=${name.refersTo}`) }}><Pencil size={15}/></button>
            <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" aria-label={`Delete ${name.name}`} onClick={() => onDeleteName(name.name, name.scope)}><Trash2 size={15}/></button>
          </td>
        </tr>)}</tbody>
      </table>
      {!names.length && <p className="xw-muted" style={{ padding: 12 }}>No names{query ? ' match' : ' yet'}.</p>}
    </div>
    <NameSuggestions bench={bench}/>
    <ValidationsEditor bench={bench}/>
  </div>
}

export function ReplacePanel({ bench }: { bench: Workbench }) {
  const workbook = bench.workbook!
  const [options, setOptions] = useState<ReplaceOptions>({ find: '', replace: '', regex: false, matchCase: false, sheets: null, cells: true, rules: true, validations: true, names: true })
  const [from, setFrom] = useState(workbook.sheets[0]?.name ?? '')
  const [to, setTo] = useState('')
  const hits = useMemo(() => options.find ? previewReplace(workbook, options, 500) : [], [workbook, options])
  const [lookupStyle, setLookupStyle] = useState<LookupStyle>('xlookup')
  const lookups = useMemo(() => previewLookupConversion(workbook, lookupStyle), [workbook, lookupStyle])
  const total = useMemo(() => options.find ? previewReplace(workbook, options, 100_000).length : 0, [workbook, options])
  const toggleSheet = (name: string) => setOptions(current => {
    const all = workbook.sheets.map(sheet => sheet.name)
    const set = new Set(current.sheets ?? all)
    if (set.has(name)) set.delete(name); else set.add(name)
    return { ...current, sheets: set.size === all.length ? null : [...set] }
  })
  const rename = (event: FormEvent) => {
    event.preventDefault()
    const problem = validSheetName(to, workbook, from)
    if (problem) { bench.setMessage({ tone: 'error', text: problem }); return }
    if (bench.apply(`Renamed ${from} to ${to}`, current => renameSheet(current, from, to))) {
      if (bench.selection?.sheet === from) bench.setSelection({ ...bench.selection, sheet: to })
      setFrom(to); setTo('')
    }
  }
  return <div className="xw-main">
    <form className="xw-card" onSubmit={rename}>
      <h3>Rename a sheet everywhere</h3>
      <p className="xw-muted">Renames the tab and updates every formula, conditional format, drop-down, name, chart series and hyperlink that refers to it, adding or removing quotes as needed.</p>
      <div className="xw-row" style={{ marginTop: 8 }}>
        <select className="xw-select" value={from} onChange={event => setFrom(event.target.value)} aria-label="Sheet to rename">{workbook.sheets.map(sheet => <option key={sheet.name}>{sheet.name}</option>)}</select>
        <span aria-hidden>→</span>
        <input className="xw-input" value={to} onChange={event => setTo(event.target.value)} placeholder="New name" aria-label="New sheet name" maxLength={31}/>
        <button type="submit" className="adm-btn adm-btn-primary xw-btn-sm" disabled={!to.trim()}><Pencil size={15}/> Rename</button>
      </div>
    </form>
    <div className="xw-card">
      <h3>Find and replace in formulas</h3>
      <p className="xw-muted">Searches formula text only (never cell values): cells, conditional formats, drop-downs and names.</p>
      <div className="xw-row" style={{ marginTop: 8 }}>
        <label className="xw-field" style={{ flex: 1, minWidth: 200 }}>Find<input className="xw-input is-mono" value={options.find} onChange={event => setOptions({ ...options, find: event.target.value })} placeholder="VLOOKUP( or Sheet1!"/></label>
        <label className="xw-field" style={{ flex: 1, minWidth: 200 }}>Replace with<input className="xw-input is-mono" value={options.replace} onChange={event => setOptions({ ...options, replace: event.target.value })}/></label>
      </div>
      <div className="xw-row" style={{ marginTop: 8 }}>
        <label className="xw-check"><input type="checkbox" checked={options.matchCase} onChange={event => setOptions({ ...options, matchCase: event.target.checked })}/> Match case</label>
        <label className="xw-check"><input type="checkbox" checked={options.regex} onChange={event => setOptions({ ...options, regex: event.target.checked })}/> Regular expression ($1 for groups)</label>
        {(['cells', 'rules', 'validations', 'names'] as const).map(part => <label key={part} className="xw-check"><input type="checkbox" checked={options[part]} onChange={event => setOptions({ ...options, [part]: event.target.checked })}/> {({ cells: 'Cell formulas', rules: 'Conditional formats', validations: 'Drop-downs', names: 'Names' })[part]}</label>)}
      </div>
      <div className="xw-row" style={{ marginTop: 8 }}>{workbook.sheets.map(sheet => <label key={sheet.name} className="xw-check"><input type="checkbox" checked={!options.sheets || options.sheets.includes(sheet.name)} onChange={() => toggleSheet(sheet.name)}/> {sheet.name}</label>)}</div>
      <div className="xw-row" style={{ marginTop: 10 }}>
        <span className="xw-status"><Search size={15}/> {options.find ? `${total.toLocaleString()} change${total === 1 ? '' : 's'}` : 'Type something to find'}</span>
        <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" style={{ marginLeft: 'auto' }} disabled={!total} onClick={() => bench.apply(`Replaced ${total} formula${total === 1 ? '' : 's'}`, current => applyReplace(current, options))}><Replace size={15}/> Replace all</button>
      </div>
    </div>
    <div className="xw-card">
      <h3 className="xw-row"><ArrowRightLeft size={16}/> Convert VLOOKUP and HLOOKUP</h3>
      <p className="xw-muted">Rewrites lookups whose table is a plain range and whose column number is fixed, keeping exact and approximate matching the same. XLOOKUP needs Excel 2021 or Microsoft 365; INDEX with MATCH works in every version.</p>
      <div className="xw-row" style={{ marginTop: 8 }}>
        <label className="xw-check"><input type="radio" name="lookup-style" checked={lookupStyle === 'xlookup'} onChange={() => setLookupStyle('xlookup')}/> XLOOKUP</label>
        <label className="xw-check"><input type="radio" name="lookup-style" checked={lookupStyle === 'index-match'} onChange={() => setLookupStyle('index-match')}/> INDEX + MATCH</label>
        <span className="xw-muted">{lookups.length} formula{lookups.length === 1 ? '' : 's'} can be converted</span>
        <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" style={{ marginLeft: 'auto' }} disabled={!lookups.length} onClick={() => bench.apply(`Converted ${lookups.length} lookup${lookups.length === 1 ? '' : 's'}`, current => applyLookupConversion(current, lookups))}>Convert all</button>
      </div>
      {lookups.length > 0 && <div className="xw-table-wrap" style={{ marginTop: 8, maxHeight: 260 }}><table className="xw-table xw-diff"><tbody>{lookups.slice(0, 200).map(item => <tr key={`${item.sheet}!${item.at}`}><td>{item.sheet}!{item.at}</td><td className="xw-mono"><del>={item.before}</del><br/><ins>={item.after}</ins></td></tr>)}</tbody></table></div>}
    </div>
    {hits.length > 0 && <div className="xw-table-wrap">
      <table className="xw-table xw-diff">
        <thead><tr><th>Where</th><th>Before</th><th>After</th></tr></thead>
        <tbody>{hits.map((hit, index) => <tr key={index}><td>{hit.sheet ? `${hit.sheet}!` : ''}{hit.at}<br/><span className="xw-muted">{({ cell: 'cell', rule: 'conditional format', validation: 'drop-down', name: 'name' })[hit.where]}</span></td><td className="xw-mono"><del>={hit.before}</del></td><td className="xw-mono"><ins>={hit.after}</ins></td></tr>)}</tbody>
      </table>
    </div>}
  </div>
}
