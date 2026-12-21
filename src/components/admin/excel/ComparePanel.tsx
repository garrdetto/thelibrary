import { useMemo, useRef, useState } from 'react'
import { FileDiff, FolderOpen, LoaderCircle } from 'lucide-react'
import { compareWorkbooks, type DiffItem } from '@/lib/excel/compare'
import type { Workbook } from '@/lib/excel/workbook'
import { openInWorker } from './openInWorker'
import type { Workbench } from './useWorkbench'

const kindLabels: Record<DiffItem['kind'], string> = { sheet: 'Sheets', row: 'Rows', formula: 'Formulas', value: 'Values', rule: 'Conditional formats', validation: 'Drop-downs', name: 'Names', macro: 'Macros' }

export function ComparePanel({ bench, onGo }: { bench: Workbench; onGo: (sheet: string, ref: string) => void }) {
  const workbook = bench.workbook!
  const [other, setOther] = useState<Workbook | null>(null)
  const [direction, setDirection] = useState<'other-to-this' | 'this-to-other'>('other-to-this')
  const [values, setValues] = useState(true)
  const [kind, setKind] = useState<DiffItem['kind'] | 'all'>('all')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)
  const result = useMemo(() => {
    if (!other) return null
    return direction === 'other-to-this' ? compareWorkbooks(other, workbook, { values }) : compareWorkbooks(workbook, other, { values })
  }, [other, workbook, direction, values])
  const load = async (file: File) => {
    setBusy(true); setError('')
    try { setOther(await openInWorker(await file.arrayBuffer(), file.name)) } catch (failure) { setError(failure instanceof Error ? failure.message : 'That file could not be opened.') } finally { setBusy(false) }
  }
  const [older, newer] = direction === 'other-to-this' ? [other?.fileName ?? 'the other file', `${workbook.fileName} (open now)`] : [`${workbook.fileName} (open now)`, other?.fileName ?? 'the other file']
  const shown = result?.items.filter(item => kind === 'all' || item.kind === kind) ?? []
  return <div className="xw-main">
    <div className="xw-card">
      <h3 className="xw-row"><FileDiff size={16}/> Compare with another version</h3>
      <p className="xw-muted">Open an older or newer copy of this workbook to see every changed formula, value, conditional format, drop-down, name and macro line. The other file is read here in the browser too.</p>
      <div className="xw-row" style={{ marginTop: 8 }}>
        <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" onClick={() => input.current?.click()}><FolderOpen size={15}/> {other ? 'Pick a different file' : 'Pick the other file'}</button>
        <input ref={input} type="file" hidden accept=".xlsx,.xlsm,.xltx,.xltm" onChange={event => { const file = event.target.files?.[0]; if (file) void load(file); event.target.value = '' }}/>
        {busy && <span className="xw-busy"><LoaderCircle className="spin" size={16}/> Reading…</span>}
        {other && <>
          <label className="xw-field">Show changes<select className="xw-select" value={direction} onChange={event => setDirection(event.target.value as typeof direction)}><option value="other-to-this">from {other.fileName} to the open file</option><option value="this-to-other">from the open file to {other.fileName}</option></select></label>
          <label className="xw-check"><input type="checkbox" checked={values} onChange={event => setValues(event.target.checked)}/> Include typed values</label>
        </>}
      </div>
      {error && <p className="xw-error">{error}</p>}
    </div>
    {result && <>
      <div className="xw-row" role="group" aria-label="Filter changes">
        <button type="button" className={`adm-btn xw-btn-sm ${kind === 'all' ? 'adm-btn-primary' : 'adm-btn-ghost'}`} onClick={() => setKind('all')}>All {result.items.length}</button>
        {(Object.keys(kindLabels) as DiffItem['kind'][]).filter(item => result.counts[item]).map(item => <button key={item} type="button" className={`adm-btn xw-btn-sm ${kind === item ? 'adm-btn-primary' : 'adm-btn-ghost'}`} onClick={() => setKind(item)}>{kindLabels[item]} {result.counts[item]}</button>)}
      </div>
      {!result.items.length && <p className="xw-ok">No differences: formulas, {values ? 'values, ' : ''}rules, drop-downs, names and macros all match.</p>}
      {result.truncated && <p className="xw-muted">Showing the first 5,000 differences.</p>}
      {shown.length > 0 && kind !== 'macro' && <div className="xw-table-wrap"><table className="xw-table xw-diff">
        <thead><tr><th>Change</th><th>Where</th><th>In {older}</th><th>In {newer}</th></tr></thead>
        <tbody>{shown.filter(item => item.kind !== 'macro').slice(0, 2000).map((item, index) => <tr key={index}>
          <td>{item.change} {kindLabels[item.kind].toLowerCase().replace(/s$/, '')}</td>
          <td>{item.sheet && (item.kind === 'row' || item.kind === 'formula' || item.kind === 'value' || item.kind === 'rule' || item.kind === 'validation') && workbook.sheets.some(sheet => sheet.name === item.sheet) ? <button type="button" className="xw-link xw-mono" onClick={() => onGo(item.sheet!, item.kind === 'row' ? `A${item.at.replace(/\D/g, '')}` : item.at.split(' ')[0])}>{item.sheet}!{item.at}</button> : <span className="xw-mono">{item.sheet ? `${item.sheet}!` : ''}{item.at}</span>}</td>
          <td className="xw-mono">{item.before !== null && <del>{item.before}</del>}</td>
          <td className="xw-mono">{item.after !== null && <ins>{item.after}</ins>}</td>
        </tr>)}</tbody>
      </table></div>}
      {(kind === 'all' || kind === 'macro') && result.modules.map(module => <div key={module.name} className="xw-card">
        <h3>Macro {module.name} <span className="xw-muted">({module.change})</span></h3>
        <pre className="xw-codediff">{module.lines.map((line, index) => <span key={index} className={line.op === '+' ? 'is-add' : line.op === '-' ? 'is-del' : ''}>{line.op} {line.text}{'\n'}</span>)}</pre>
      </div>)}
    </>}
  </div>
}
