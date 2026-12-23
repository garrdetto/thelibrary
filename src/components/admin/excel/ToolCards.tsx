import { useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowDown, ArrowUp, Plus, X } from 'lucide-react'
import { cellScalar, cellText, writeCells } from '@/lib/excel/cells'
import type { PasteOptions } from '@/lib/excel/fill'
import { applyFormat, bandedLook } from '@/lib/excel/format'
import { styleAt, styleIndexAt } from '@/lib/excel/layout'
import { blankRows, cellsOfKind, deleteSheetRows, findDuplicateRows, removeRowsInRange, sortRange, type PickKind, type SortKey } from '@/lib/excel/rearrange'
import { areaName, cellName, indexToCol, type Area } from '@/lib/excel/refs'
import { combineColumns, combineSheets, similarEntries, splitColumn, splitIntoSheets, splitText, summarize, totalsByColor, unifyEntries, unpivot, type Measure, type SplitRule } from '@/lib/excel/reshape'
import { applyTransform, planTransform, type Transform } from '@/lib/excel/transform'
import type { Parts, Sheet, Workbook } from '@/lib/excel/workbook'
import { dataArea, hasHeader, pasteClipboard, select, target, type Context, type ToolId } from './actions'

type CardProps = { ctx: Context; workbook: Workbook; sheet: Sheet; area: Area; col: number }

const titles: Record<ToolId, string> = { sort: 'Custom sort', duplicates: 'Duplicate rows', clean: 'Clean up', split: 'Split a column', combine: 'Combine columns', unpivot: 'Unpivot columns into rows', summary: 'Summarize', 'split-sheets': 'Split into a sheet per value', 'combine-sheets': 'Combine sheets', colors: 'Totals by colour', similar: 'Fix similar spellings', select: 'Find cells of a kind', 'paste-special': 'Paste special', history: 'History', 'table-look': 'Style as a table' }

const message = (error: unknown) => error instanceof Error ? error.message : 'That can’t be done here.'
function safely<T>(work: () => T): { value: T | null; problem: string | null } { try { return { value: work(), problem: null } } catch (error) { return { value: null, problem: message(error) } } }
const columnsOf = (area: Area) => Array.from({ length: area.c2 - area.c1 + 1 }, (_, index) => area.c1 + index)
const plural = (count: number, noun: string) => `${count.toLocaleString()} ${noun}${count === 1 ? '' : 's'}`

function useTitles({ workbook, sheet, area }: CardProps, header: boolean) {
  return useMemo(() => new Map(columnsOf(area).map(col => [col, header ? `${indexToCol(col)} · ${cellText(workbook, sheet, area.r1, col) || 'no title'}` : `Column ${indexToCol(col)}`])), [workbook, sheet, area.r1, area.c1, area.c2, header])
}

function ColumnSelect({ label, value, titles: names, onChange, none }: { label: string; value: number | null; titles: Map<number, string>; onChange: (col: number | null) => void; none?: string }) {
  return <label className="xw-field">{label}<select className="xw-select" value={value ?? ''} onChange={event => onChange(event.target.value ? Number(event.target.value) : null)}>{none && <option value="">{none}</option>}{[...names].map(([col, title]) => <option key={col} value={col}>{title}</option>)}</select></label>
}

function openResult({ ctx }: CardProps, label: string, make: (current: Workbook) => { parts: Parts; name: string }) {
  let name = ''
  if (ctx.bench.apply(label, current => { const made = make(current); name = made.name; return made.parts })) { ctx.openTool(null); ctx.bench.setSelection({ sheet: name, row: 1, col: 1, endRow: 1, endCol: 1 }) }
}

function SortCard(props: CardProps) {
  const { ctx, workbook, sheet, area, col } = props
  const [header, setHeader] = useState(() => hasHeader(workbook, sheet, area))
  const [keys, setKeys] = useState<SortKey[]>([{ col, by: 'value', descending: false }])
  const names = useTitles(props, header)
  const colors = (of: number) => { const found = new Set<string>(); for (let row = area.r1; row <= Math.min(area.r2, area.r1 + 5_000) && found.size < 30; row++) { const fill = styleAt(workbook, sheet, row, of)?.fill; if (fill) found.add(fill) } return [...found] }
  const change = (index: number, patch: Partial<SortKey>) => setKeys(current => current.map((key, at) => at === index ? { ...key, ...patch } : key))
  return <>
    <label className="xw-check"><input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)}/> The first row is a header</label>
    {keys.map((key, index) => <div key={index} className="xw-row">
      <ColumnSelect label={index ? 'Then by' : 'Sort by'} value={key.col} titles={names} onChange={value => value && change(index, { col: value, color: undefined })}/>
      <label className="xw-field">On<select className="xw-select" value={key.by} onChange={event => { const by = event.target.value as SortKey['by']; change(index, { by, color: by === 'fill' ? colors(key.col)[0] : undefined }) }}><option value="value">Value</option><option value="fill">Cell colour</option><option value="length">Text length</option></select></label>
      {key.by === 'fill' ? <label className="xw-field">Colour on top<span className="xw-colorgrid">{colors(key.col).map(color => <button key={color} type="button" style={{ background: color }} aria-label={color} aria-pressed={key.color === color} onClick={() => change(index, { color })}/>)}{!colors(key.col).length && <small className="xw-muted">No coloured cells</small>}</span></label>
        : <label className="xw-field">Order<select className="xw-select" value={key.descending ? 'down' : 'up'} onChange={event => change(index, { descending: event.target.value === 'down' })}><option value="up">{key.by === 'length' ? 'Shortest first' : 'A to Z, small to large'}</option><option value="down">{key.by === 'length' ? 'Longest first' : 'Z to A, large to small'}</option></select></label>}
      {keys.length > 1 && <button type="button" className="xw-rbtn" aria-label="Remove this level" onClick={() => setKeys(current => current.filter((_, at) => at !== index))}><X size={14}/></button>}
    </div>)}
    <div className="xw-row"><button type="button" className="adm-btn adm-btn-primary xw-btn-sm" onClick={() => { if (ctx.bench.apply(`Sorted ${sheet.name}!${areaName(area)}`, current => sortRange(current, sheet.name, area, keys, header))) ctx.openTool(null) }}>Sort</button>{keys.length < 6 && <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => setKeys(current => [...current, { col: columnsOf(area).find(item => !current.some(key => key.col === item)) ?? area.c1, by: 'value', descending: false }])}><Plus size={14}/> Add a level</button>}</div>
  </>
}

function DuplicatesCard(props: CardProps) {
  const { ctx, workbook, sheet, area } = props
  const [header, setHeader] = useState(() => hasHeader(workbook, sheet, area))
  const [columns, setColumns] = useState(() => new Set(columnsOf(area)))
  const [keep, setKeep] = useState<'first' | 'last'>('first')
  const names = useTitles(props, header)
  const chosen = columnsOf(area).filter(col => columns.has(col))
  const report = useMemo(() => chosen.length ? safely(() => findDuplicateRows(workbook, sheet.name, area, chosen, header, keep)) : { value: null, problem: 'Tick at least one column.' }, [workbook, sheet, area.r1, area.r2, area.c1, area.c2, header, keep, chosen.join()])
  const rows = report.value?.remove ?? []
  const done = (label: string, change: (current: Workbook) => Parts) => { if (ctx.bench.apply(label, change)) ctx.openTool(null) }
  return <>
    <div className="xw-row"><label className="xw-check"><input type="checkbox" checked={header} onChange={event => setHeader(event.target.checked)}/> The first row is a header</label><label className="xw-check">Keep the <select className="xw-select" value={keep} onChange={event => setKeep(event.target.value as 'first' | 'last')}><option value="first">first</option><option value="last">last</option></select> of each</label></div>
    <fieldset className="xw-ticks"><legend>Rows are the same when these match</legend>{[...names].map(([col, title]) => <label key={col} className="xw-check"><input type="checkbox" checked={columns.has(col)} onChange={() => setColumns(current => { const next = new Set(current); if (!next.delete(col)) next.add(col); return next })}/> {title}</label>)}</fieldset>
    <p className="xw-muted" aria-live="polite">{report.problem ?? (rows.length ? `${plural(rows.length, 'repeated row')} in ${plural(report.value!.groups, 'group')}; ${report.value!.kept.toLocaleString()} would stay. Rows ${rows.slice(0, 12).join(', ')}${rows.length > 12 ? '…' : ''}` : 'No repeated rows.')}</p>
    <div className="xw-row">
      <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={!rows.length} onClick={() => done(`Removed ${plural(rows.length, 'repeated row')}`, current => removeRowsInRange(current, sheet.name, area, rows))}>Remove them</button>
      <button type="button" className="adm-btn xw-btn-sm" disabled={!rows.length} onClick={() => { const repeated = new Set(rows); done(`Highlighted ${plural(rows.length, 'repeated row')}`, current => applyFormat(current, sheet.name, area, row => repeated.has(row) ? { fill: '#FFE699' } : null)) }}>Highlight instead</button>
    </div>
  </>
}

const cleanups: { id: Transform['kind']; label: string; group: string }[] = [
  { id: 'trim', label: 'Remove extra spaces and invisible characters', group: 'Text' }, { id: 'upper', label: 'UPPER CASE', group: 'Text' }, { id: 'lower', label: 'lower case', group: 'Text' }, { id: 'proper', label: 'Proper Case', group: 'Text' }, { id: 'sentence', label: 'Sentence case', group: 'Text' }, { id: 'replace', label: 'Find and replace', group: 'Text' }, { id: 'extract', label: 'Extract with a pattern', group: 'Text' }, { id: 'digits', label: 'Keep only the digits', group: 'Text' }, { id: 'letters', label: 'Keep only the letters', group: 'Text' }, { id: 'prefix', label: 'Add text in front', group: 'Text' }, { id: 'suffix', label: 'Add text at the end', group: 'Text' },
  { id: 'to-number', label: 'Text to real numbers', group: 'Numbers and dates' }, { id: 'to-text', label: 'Numbers to text', group: 'Numbers and dates' }, { id: 'to-date', label: 'Text to real dates', group: 'Numbers and dates' }, { id: 'pad', label: 'Bring back leading zeros', group: 'Numbers and dates' }, { id: 'round', label: 'Round the values', group: 'Numbers and dates' }, { id: 'math', label: 'Add, subtract, multiply or divide', group: 'Numbers and dates' }, { id: 'negate', label: 'Swap plus and minus', group: 'Numbers and dates' },
  { id: 'fill-down', label: 'Fill blanks from the cell above', group: 'Blanks and errors' }, { id: 'fill-with', label: 'Fill blanks with a value', group: 'Blanks and errors' }, { id: 'iferror', label: 'Show something else for formula errors', group: 'Blanks and errors' },
]
const patterns = [['', 'Common patterns…'], ['[\\w.+-]+@[\\w-]+\\.[\\w.]+', 'Email address'], ['https?://\\S+', 'Web address'], ['-?\\d[\\d,]*\\.?\\d*', 'First number'], ['\\d{5}(?:-\\d{4})?', 'US ZIP code'], ['\\(([^)]*)\\)', 'Text in brackets'], ['^\\S+', 'First word'], ['\\S+$', 'Last word']]

function CleanCard({ ctx, workbook, sheet }: CardProps) {
  const at = target(ctx.bench)!
  const [kind, setKind] = useState<Transform['kind']>('trim')
  const [text, setText] = useState('')
  const [find, setFind] = useState('')
  const [regex, setRegex] = useState(false)
  const [matchCase, setMatchCase] = useState(false)
  const [amount, setAmount] = useState(2)
  const [op, setOp] = useState<'+' | '-' | '*' | '/'>('*')
  const [order, setOrder] = useState(ctx.prefs.dates)
  const change = ((): Transform => {
    if (kind === 'prefix' || kind === 'suffix' || kind === 'fill-with' || kind === 'iferror') return { kind, text }
    if (kind === 'replace') return { kind, find, with: text, regex, matchCase }
    if (kind === 'extract') return { kind, pattern: find }
    if (kind === 'to-date') return { kind, order }
    if (kind === 'pad') return { kind, length: amount }
    if (kind === 'round') return { kind, places: amount }
    if (kind === 'math') return { kind, op, by: amount }
    return { kind }
  })()
  const waiting = (kind === 'replace' || kind === 'extract') && !find ? 'Type what to look for.' : (kind === 'prefix' || kind === 'suffix' || kind === 'fill-with') && !text ? 'Type the text to add.' : null
  const { r1, r2, c1, c2 } = at.area
  const plan = useMemo(() => waiting ? { value: null, problem: waiting } : safely(() => planTransform(workbook, sheet.name, at.area, change)), [workbook, sheet, r1, r2, c1, c2, JSON.stringify(change), waiting])
  const label = cleanups.find(item => item.id === kind)!.label
  const count = plan.value?.cells.length ?? 0
  return <>
    <div className="xw-row">
      <label className="xw-field">What to do<select className="xw-select" value={kind} onChange={event => { setKind(event.target.value as Transform['kind']); setAmount(event.target.value === 'pad' ? 5 : event.target.value === 'math' ? 1.1 : 2) }}>{['Text', 'Numbers and dates', 'Blanks and errors'].map(group => <optgroup key={group} label={group}>{cleanups.filter(item => item.group === group).map(item => <option key={item.id} value={item.id}>{item.label}</option>)}</optgroup>)}</select></label>
      {(kind === 'replace' || kind === 'extract') && <label className="xw-field">{kind === 'extract' ? 'Pattern (regular expression)' : 'Find'}<input className="xw-input" value={find} onChange={event => setFind(event.target.value)}/></label>}
      {kind === 'extract' && <label className="xw-field">Or pick one<select className="xw-select" value="" onChange={event => setFind(event.target.value)}>{patterns.map(([value, name]) => <option key={name} value={value}>{name}</option>)}</select></label>}
      {['replace', 'prefix', 'suffix', 'fill-with', 'iferror'].includes(kind) && <label className="xw-field">{kind === 'replace' ? 'Replace with' : kind === 'iferror' ? 'Show instead (blank for nothing)' : 'Text'}<input className="xw-input" value={text} onChange={event => setText(event.target.value)}/></label>}
      {kind === 'to-date' && <label className="xw-field">The text is<select className="xw-select" value={order} onChange={event => setOrder(event.target.value as 'mdy' | 'dmy')}><option value="mdy">month first</option><option value="dmy">day first</option></select></label>}
      {kind === 'math' && <label className="xw-field">Sum<select className="xw-select" value={op} onChange={event => setOp(event.target.value as typeof op)}><option value="+">Add</option><option value="-">Subtract</option><option value="*">Multiply by</option><option value="/">Divide by</option></select></label>}
      {['pad', 'round', 'math'].includes(kind) && <label className="xw-field">{kind === 'pad' ? 'Total digits' : kind === 'round' ? 'Decimal places' : 'Number'}<input className="xw-input" type="number" step={kind === 'math' ? 'any' : 1} style={{ width: 110 }} value={amount} onChange={event => setAmount(Number(event.target.value))}/></label>}
    </div>
    {kind === 'replace' && <div className="xw-row"><label className="xw-check"><input type="checkbox" checked={matchCase} onChange={event => setMatchCase(event.target.checked)}/> Match case</label><label className="xw-check"><input type="checkbox" checked={regex} onChange={event => setRegex(event.target.checked)}/> Regular expression ($1 inserts a group)</label></div>}
    <Preview problem={plan.problem} items={plan.value?.preview ?? []} empty="Nothing in the selection needs this."/>
    {plan.value && (plan.value.skippedFormulas > 0 || plan.value.unread > 0) && <p className="xw-muted">{[plan.value.skippedFormulas ? `${plural(plan.value.skippedFormulas, 'formula')} left alone` : '', plan.value.unread ? `${plural(plan.value.unread, 'cell')} couldn’t be read and stay as they are` : ''].filter(Boolean).join('; ')}.</p>}
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={!count} onClick={() => ctx.bench.apply(`${label} in ${sheet.name}!${areaName(at.area)}`, current => applyTransform(current, sheet.name, at.area, change))}>Change {plural(count, 'cell')}</button>
  </>
}

function Preview({ problem, items, empty }: { problem: string | null; items: { at: string; before: string; after: string }[]; empty: string }) {
  if (problem || !items.length) return <p className="xw-muted" aria-live="polite">{problem ?? empty}</p>
  return <ul className="xw-preview" aria-label="Preview">{items.slice(0, 6).map(item => <li key={item.at}><b>{item.at}</b><del>{item.before || '(blank)'}</del><span aria-hidden>→</span><ins>{item.after || '(blank)'}</ins></li>)}</ul>
}

function SplitCard({ ctx, workbook, sheet, area: data }: CardProps) {
  const at = target(ctx.bench)!
  const lone = at.area.r1 === at.area.r2 && data.r2 > data.r1
  const area = lone ? { r1: hasHeader(workbook, sheet, data) ? data.r1 + 1 : data.r1, r2: data.r2, c1: at.area.c1, c2: at.area.c1 } : { ...at.area, c2: at.area.c1 }
  const [by, setBy] = useState<'comma' | 'space' | 'line' | 'other' | 'pattern' | 'width'>('comma')
  const [other, setOther] = useState('-')
  const [width, setWidth] = useState(3)
  const [keep, setKeep] = useState(true)
  const rule: SplitRule = by === 'pattern' ? { by: 'pattern', pattern: other } : by === 'width' ? { by: 'width', width: Math.max(1, width) } : { by: 'text', separator: by === 'comma' ? ',' : by === 'space' ? ' ' : by === 'line' ? '\n' : other }
  const preview = safely(() => { const items = []; for (let row = area.r1; row <= Math.min(area.r2, sheet.maxRow) && items.length < 5; row++) { const text = cellText(workbook, sheet, row, area.c1); if (text) items.push({ at: cellName(row, area.c1), before: text, after: splitText(text, rule).join('  |  ') }) } return items })
  return <>
    <div className="xw-row">
      <label className="xw-field">Split {areaName(area)} at<select className="xw-select" value={by} onChange={event => setBy(event.target.value as typeof by)}><option value="comma">Commas</option><option value="space">Spaces</option><option value="line">Line breaks</option><option value="other">Other text</option><option value="pattern">A pattern (regular expression)</option><option value="width">Every so many characters</option></select></label>
      {(by === 'other' || by === 'pattern') && <label className="xw-field">{by === 'other' ? 'Text' : 'Pattern'}<input className="xw-input" value={other} onChange={event => setOther(event.target.value)}/></label>}
      {by === 'width' && <label className="xw-field">Characters<input className="xw-input" type="number" min={1} value={width} onChange={event => setWidth(Number(event.target.value))}/></label>}
      <label className="xw-check"><input type="checkbox" checked={keep} onChange={event => setKeep(event.target.checked)}/> Keep the original column</label>
    </div>
    <Preview problem={preview.problem} items={preview.value ?? []} empty="The selection is empty."/>
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={!preview.value?.length} onClick={() => { if (ctx.bench.apply(`Split column ${indexToCol(area.c1)}`, current => splitColumn(current, sheet.name, area, rule, keep))) ctx.openTool(null) }}>Split into new columns</button>
    <p className="xw-muted">New columns are inserted, so nothing beside it is overwritten.</p>
  </>
}

function CombineCard({ ctx, sheet }: CardProps) {
  const at = target(ctx.bench)!
  const [separator, setSeparator] = useState(' ')
  const [live, setLive] = useState(false)
  const width = at.area.c2 - at.area.c1 + 1
  return <>
    <div className="xw-row"><label className="xw-field">Put between them<input className="xw-input" value={separator} onChange={event => setSeparator(event.target.value)} placeholder="nothing"/></label><label className="xw-check"><input type="checkbox" checked={live} onChange={event => setLive(event.target.checked)}/> Use a formula that stays up to date</label></div>
    <p className="xw-muted">{width < 2 ? 'Select two or more columns side by side.' : `Joins ${indexToCol(at.area.c1)} to ${indexToCol(at.area.c2)} into a new column to the right. The originals stay.`}</p>
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={width < 2} onClick={() => { if (ctx.bench.apply('Combined columns', current => combineColumns(current, sheet.name, at.area, separator, live))) ctx.openTool(null) }}>Combine</button>
  </>
}

function UnpivotCard(props: CardProps) {
  const { workbook, sheet, area } = props
  const width = area.c2 - area.c1 + 1
  const [keep, setKeep] = useState(1)
  const [name, setName] = useState('Attribute')
  const [value, setValue] = useState('Value')
  const kept = Math.min(keep, width - 1)
  return <>
    <p className="xw-muted">Turns a wide table, like one column per month, into a long list on a new sheet, ready for filters and summaries.</p>
    <div className="xw-row"><label className="xw-field">Columns that stay<input className="xw-input" type="number" min={0} max={Math.max(0, width - 1)} value={kept} onChange={event => setKeep(Number(event.target.value))}/></label><label className="xw-field">Title for the old headings<input className="xw-input" value={name} onChange={event => setName(event.target.value)}/></label><label className="xw-field">Title for the values<input className="xw-input" value={value} onChange={event => setValue(event.target.value)}/></label></div>
    {width > 1 && <p className="xw-muted">Turned into rows: {columnsOf(area).slice(kept, kept + 6).map(col => cellText(workbook, sheet, area.r1, col) || indexToCol(col)).join(', ')}{width - kept > 6 ? '…' : ''}</p>}
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={width < 2} onClick={() => openResult(props, `Unpivoted ${sheet.name}!${areaName(area)}`, current => unpivot(current, sheet.name, area, kept, name || 'Attribute', value || 'Value'))}>Make the list</button>
  </>
}

function SummaryCard(props: CardProps) {
  const { workbook, sheet, area, col } = props
  const names = useTitles(props, true)
  const numeric = useMemo(() => columnsOf(area).filter(item => typeof cellScalar(workbook, sheet, area.r1 + 1, item) === 'number' && !workbook.dateStyles.has(styleIndexAt(sheet, area.r1 + 1, item))), [workbook, sheet, area.r1, area.c1, area.c2])
  const [value, setValue] = useState(() => numeric.includes(col) ? col : numeric[numeric.length - 1] ?? area.c2)
  const [rows, setRows] = useState<number[]>(() => {
    const spread = columnsOf(area).filter(item => !numeric.includes(item)).map(item => { const seen = new Set<string>(); const last = Math.min(area.r2, area.r1 + 2_000); for (let row = area.r1 + 1; row <= last; row++) seen.add(cellText(workbook, sheet, row, item).toLowerCase()); return { item, share: (seen.size < 2 ? 1 : seen.size / Math.max(1, last - area.r1)) + (typeof cellScalar(workbook, sheet, area.r1 + 1, item) === 'string' ? 0 : 1) } })
    return [spread.sort((a, b) => a.share - b.share)[0]?.item ?? area.c1]
  })
  const [across, setAcross] = useState<number | null>(null)
  const [measure, setMeasure] = useState<Measure>(numeric.length ? 'sum' : 'count')
  return <>
    <div className="xw-row">
      <label className="xw-field">Show the<select className="xw-select" value={measure} onChange={event => setMeasure(event.target.value as Measure)}><option value="sum">Sum</option><option value="count">Count</option><option value="average">Average</option><option value="min">Smallest</option><option value="max">Largest</option></select></label>
      <ColumnSelect label="of" value={value} titles={names} onChange={next => next && setValue(next)}/>
      <ColumnSelect label="for each" value={rows[0]} titles={names} onChange={next => next && setRows(current => [next, ...current.slice(1).filter(item => item !== next)])}/>
      <ColumnSelect label="and each" value={rows[1] ?? null} titles={names} none="(nothing)" onChange={next => setRows(current => next && next !== current[0] ? [current[0], next] : [current[0]])}/>
      <ColumnSelect label="with columns for" value={across} titles={names} none="(nothing)" onChange={setAcross}/>
    </div>
    <p className="xw-muted">Written to a new sheet as formulas, so it updates by itself when your data changes. No refreshing. A new group in the data needs a new summary.</p>
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={area.r2 <= area.r1} onClick={() => openResult(props, `Summarized ${sheet.name}!${areaName(area)}`, current => summarize(current, sheet.name, area, { rows, across, value, measure }))}>Make the summary</button>
  </>
}

function SplitSheetsCard(props: CardProps) {
  const { ctx, workbook, sheet, area } = props
  const [by, setBy] = useState(props.col)
  const names = useTitles(props, true)
  const values = useMemo(() => { const found = new Set<string>(); for (let row = area.r1 + 1; row <= area.r2; row++) found.add(cellText(workbook, sheet, row, by).toLowerCase()); return found.size }, [workbook, sheet, area.r1, area.r2, by])
  return <>
    <ColumnSelect label="One sheet for each value of" value={by} titles={names} onChange={next => next && setBy(next)}/>
    <p className="xw-muted">{plural(values, 'sheet')} would be added. {sheet.name} stays as it is.</p>
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={!values} onClick={() => { if (ctx.bench.apply(`Split ${sheet.name} by ${names.get(by)}`, current => splitIntoSheets(current, sheet.name, area, by).parts)) ctx.openTool(null) }}>Add the sheets</button>
  </>
}

function CombineSheetsCard(props: CardProps) {
  const { workbook } = props
  const [chosen, setChosen] = useState(() => new Set(workbook.sheets.filter(sheet => sheet.state === 'visible' && sheet.cells.size).map(sheet => sheet.name)))
  const [headerRow, setHeaderRow] = useState(1)
  const names = workbook.sheets.filter(sheet => chosen.has(sheet.name)).map(sheet => sheet.name)
  return <>
    <fieldset className="xw-ticks"><legend>Sheets to stack</legend>{workbook.sheets.map(sheet => <label key={sheet.name} className="xw-check"><input type="checkbox" checked={chosen.has(sheet.name)} onChange={() => setChosen(current => { const next = new Set(current); if (!next.delete(sheet.name)) next.add(sheet.name); return next })}/> {sheet.name}</label>)}</fieldset>
    <label className="xw-field">Row with the column titles<input className="xw-input" type="number" min={1} style={{ width: 110 }} value={headerRow} onChange={event => setHeaderRow(Math.max(1, Number(event.target.value)))}/></label>
    <p className="xw-muted">Columns are matched by title, in any order, with a column saying which sheet each row came from.</p>
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={names.length < 2} onClick={() => openResult(props, `Combined ${plural(names.length, 'sheet')}`, current => combineSheets(current, names, headerRow))}>Combine {plural(names.length, 'sheet')}</button>
  </>
}

function ColorsCard({ ctx, workbook, sheet, area }: CardProps) {
  const [at] = useState(() => { const chosen = target(ctx.bench)!; return chosen.area.r1 === chosen.area.r2 && chosen.area.c1 === chosen.area.c2 ? { area } : chosen })
  const [of, setOf] = useState<'fill' | 'font'>('fill')
  const { r1, r2, c1, c2 } = at.area
  const found = useMemo(() => safely(() => totalsByColor(workbook, sheet, at.area, of)), [workbook, sheet, r1, r2, c1, c2, of])
  return <>
    <label className="xw-check">Group by <select className="xw-select" value={of} onChange={event => setOf(event.target.value as 'fill' | 'font')}><option value="fill">cell colour</option><option value="font">text colour</option></select></label>
    {found.problem ? <p className="xw-muted">{found.problem}</p> : <table className="xw-table"><thead><tr><th>Colour</th><th>Cells</th><th>Numbers</th><th>Sum</th><th>Average</th></tr></thead><tbody>{found.value!.map(group => <tr key={`${group.color}`}><td><button type="button" className="xw-link" onClick={() => select(ctx.bench, sheet.name, { r1: group.first.row, r2: group.first.row, c1: group.first.col, c2: group.first.col })}><i className="xw-dotcolor" style={{ background: group.color ?? 'transparent' }}/> {group.color ?? 'None'}{group.conditional ? ' (some by a rule)' : ''}</button></td><td>{group.count.toLocaleString()}</td><td>{group.numbers.toLocaleString()}</td><td>{group.sum.toLocaleString(undefined, { maximumFractionDigits: 6 })}</td><td>{group.numbers ? (group.sum / group.numbers).toLocaleString(undefined, { maximumFractionDigits: 6 }) : '—'}</td></tr>)}</tbody></table>}
    <p className="xw-muted">For {areaName(at.area)}. Counts colours set by hand and by conditional formats; select a range before opening this to total only that.</p>
  </>
}

function SimilarCard({ ctx, workbook, sheet, area, col }: CardProps) {
  const at = target(ctx.bench)!
  const range = at.area.r1 === at.area.r2 ? { ...area, r1: hasHeader(workbook, sheet, area) ? area.r1 + 1 : area.r1, c1: col, c2: col } : at.area
  const found = useMemo(() => safely(() => similarEntries(sheet, range)), [sheet, range.r1, range.r2, range.c1, range.c2])
  const [skipped, setSkipped] = useState(new Set<string>())
  const [spelling, setSpelling] = useState(new Map<string, string>())
  const groups = found.value ?? []
  const replacements = () => new Map(groups.filter(group => !skipped.has(group.keep)).flatMap(group => { const keep = spelling.get(group.keep) ?? group.keep; return [{ text: group.keep, count: 0 }, ...group.others].filter(item => item.text !== keep).map((item): [string, string] => [item.text, keep]) }))
  return <>
    <p className="xw-muted">Looks through {areaName(range)} for entries that are probably the same thing typed differently.</p>
    {found.problem && <p className="xw-muted">{found.problem}</p>}
    {!found.problem && !groups.length && <p className="xw-muted">No similar spellings found.</p>}
    {groups.length > 0 && <ul className="xw-similar">{groups.slice(0, 60).map(group => <li key={group.keep}><label className="xw-check"><input type="checkbox" checked={!skipped.has(group.keep)} onChange={() => setSkipped(current => { const next = new Set(current); if (!next.delete(group.keep)) next.add(group.keep); return next })}/> Use</label><select className="xw-select" aria-label="Spelling to keep" value={spelling.get(group.keep) ?? group.keep} onChange={event => setSpelling(current => new Map(current).set(group.keep, event.target.value))}>{[{ text: group.keep, count: group.count }, ...group.others].map(item => <option key={item.text} value={item.text}>{item.text} ({item.count})</option>)}</select><small>for {[group.keep, ...group.others.map(item => item.text)].filter(text => text !== (spelling.get(group.keep) ?? group.keep)).join(', ')}</small></li>)}</ul>}
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" disabled={!replacements().size} onClick={() => ctx.bench.apply('Fixed similar spellings', current => unifyEntries(current, sheet.name, range, replacements()))}>Fix {plural(replacements().size, 'spelling')}</button>
  </>
}

const kinds: [PickKind, string][] = [['blanks', 'Blank cells'], ['errors', 'Errors'], ['text-numbers', 'Numbers stored as text'], ['spaces', 'Text with extra spaces'], ['duplicates', 'Repeated values'], ['formulas', 'Formulas'], ['constants', 'Typed values'], ['visible', 'Cells not hidden']]

function SelectCard({ ctx, workbook, sheet, area }: CardProps) {
  const at = target(ctx.bench)!
  const [range] = useState(() => at.area.r1 === at.area.r2 && at.area.c1 === at.area.c2 ? area : at.area)
  const [kind, setKind] = useState<PickKind>('blanks')
  const [text, setText] = useState('')
  const [index, setIndex] = useState(-1)
  const found = useMemo(() => safely(() => cellsOfKind(workbook, sheet, range, kind)), [workbook, sheet, range, kind])
  const cells = found.value ?? []
  const empty = useMemo(() => kind === 'blanks' ? blankRows(sheet, range) : [], [kind, sheet, range])
  const go = (by: number) => { if (!cells.length) return; const next = (index + by + cells.length) % cells.length; setIndex(next); select(ctx.bench, sheet.name, { r1: cells[next].row, r2: cells[next].row, c1: cells[next].col, c2: cells[next].col }) }
  const keys = () => new Set(cells.map(cell => `${cell.row}:${cell.col}`))
  return <>
    <div className="xw-row"><label className="xw-field">In {areaName(range)}, find<select className="xw-select" value={kind} onChange={event => { setKind(event.target.value as PickKind); setIndex(-1) }}>{kinds.map(([id, label]) => <option key={id} value={id}>{label}</option>)}</select></label>
      <span className="xw-muted" aria-live="polite">{found.problem ?? `${cells.length === 5_000 ? 'The first 5,000' : cells.length.toLocaleString()} found${index >= 0 ? `, at ${index + 1}` : ''}`}</span>
      <button type="button" className="xw-rbtn" aria-label="Previous" disabled={!cells.length} onClick={() => go(index < 0 ? 0 : -1)}><ArrowUp size={15}/></button><button type="button" className="xw-rbtn" aria-label="Next" disabled={!cells.length} onClick={() => go(1)}><ArrowDown size={15}/></button></div>
    <div className="xw-row">
      <button type="button" className="adm-btn xw-btn-sm" disabled={!cells.length} onClick={() => { const chosen = keys(); ctx.bench.apply(`Highlighted ${plural(cells.length, 'cell')}`, current => applyFormat(current, sheet.name, range, (row, col) => chosen.has(`${row}:${col}`) ? { fill: '#FFE699' } : null)) }}>Highlight them</button>
      {kind !== 'blanks' && <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" disabled={!cells.length} onClick={() => ctx.bench.apply(`Cleared ${plural(cells.length, 'cell')}`, current => writeCells(current, sheet.name, cells.map(cell => ({ ...cell, value: null }))))}>Clear them</button>}
      {kind === 'blanks' && <><input className="xw-input" aria-label="Fill the blanks with" placeholder="Fill blanks with…" value={text} onChange={event => setText(event.target.value)}/><button type="button" className="adm-btn xw-btn-sm" disabled={!text || !cells.length} onClick={() => ctx.bench.apply(`Filled ${plural(cells.length, 'blank')}`, current => applyTransform(current, sheet.name, range, { kind: 'fill-with', text }))}>Fill</button><button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" disabled={!empty.length} title="Only rows with nothing in them anywhere on the sheet" onClick={() => ctx.bench.apply(`Deleted ${plural(empty.length, 'empty row')}`, current => deleteSheetRows(current, sheet.name, empty))}>Delete {plural(empty.length, 'empty row')}</button></>}
    </div>
  </>
}

function PasteCard({ ctx }: CardProps) {
  const [what, setWhat] = useState<PasteOptions['what']>('all')
  const [transpose, setTranspose] = useState(false)
  const [skipBlanks, setSkipBlanks] = useState(false)
  const [math, setMath] = useState<'' | '+' | '-' | '*' | '/'>('')
  const clip = ctx.clip
  if (!clip) return <p className="xw-muted">Copy some cells here first (Ctrl+C), then choose how to paste them.</p>
  return <>
    <p className="xw-muted">Copied from {clip.sheet}!{areaName(clip.area)}.</p>
    <div className="xw-row">
      <label className="xw-field">Paste<select className="xw-select" value={what} disabled={Boolean(math)} onChange={event => setWhat(event.target.value as PasteOptions['what'])}><option value="all">Everything</option><option value="values">Values only</option><option value="formulas">Formulas, keeping the look here</option><option value="formats">Formats only</option></select></label>
      <label className="xw-field">With what’s there<select className="xw-select" value={math} onChange={event => setMath(event.target.value as typeof math)}><option value="">Replace it</option><option value="+">Add</option><option value="-">Subtract</option><option value="*">Multiply</option><option value="/">Divide</option></select></label>
      <label className="xw-check"><input type="checkbox" checked={transpose} onChange={event => setTranspose(event.target.checked)}/> Swap rows and columns</label>
      <label className="xw-check"><input type="checkbox" checked={skipBlanks} onChange={event => setSkipBlanks(event.target.checked)}/> Skip blanks</label>
    </div>
    <button type="button" className="adm-btn adm-btn-primary xw-btn-sm" onClick={() => pasteClipboard(ctx, clip, { what, transpose, skipBlanks, math: math || undefined })}>Paste</button>
  </>
}

function HistoryCard({ ctx }: CardProps) {
  const { done, undone } = ctx.bench.steps
  const all = ['As opened', ...done, ...undone]
  return <ol className="xw-history">{all.map((label, step) => ({ label, step })).reverse().slice(0, 200).map(({ label, step }) => <li key={step}><button type="button" className={step > done.length ? 'is-undone' : ''} aria-current={step === done.length ? 'step' : undefined} onClick={() => ctx.bench.jump(step)}>{label}{step === done.length && <small>now</small>}</button></li>)}</ol>
}

const looks = ['#4472C4', '#2F5597', '#548235', '#C55A11', '#7F6000', '#7030A0', '#C00000', '#404040']

function TableCard({ ctx, sheet, area }: CardProps) {
  return <>
    <p className="xw-muted">Gives {areaName(area)} a coloured header row, light banding and lines. These are ordinary cell formats, so nothing is locked into a table.</p>
    <div className="xw-colorgrid is-large">{looks.map(color => <button key={color} type="button" style={{ background: color }} aria-label={`Table style ${color}`} onClick={() => ctx.bench.apply(`Styled ${sheet.name}!${areaName(area)}`, current => applyFormat(current, sheet.name, area, bandedLook(area, color)))}/>)}</div>
  </>
}

const cards: Record<ToolId, (props: CardProps) => ReactNode> = { sort: SortCard, duplicates: DuplicatesCard, clean: CleanCard, split: SplitCard, combine: CombineCard, unpivot: UnpivotCard, summary: SummaryCard, 'split-sheets': SplitSheetsCard, 'combine-sheets': CombineSheetsCard, colors: ColorsCard, similar: SimilarCard, select: SelectCard, 'paste-special': PasteCard, history: HistoryCard, 'table-look': TableCard }
const followsSelection: ToolId[] = ['clean', 'split', 'combine', 'colors', 'paste-special', 'history', 'select', 'combine-sheets']

export function ToolCard({ ctx, tool }: { ctx: Context; tool: ToolId }) {
  const found = safely(() => dataArea(ctx.bench))
  const at = found.value
  if (!at) return null
  const Card = cards[tool]
  const range = followsSelection.includes(tool) ? target(ctx.bench)!.area : at.area
  const key = followsSelection.includes(tool) ? `${tool}:${at.sheet.name}` : `${tool}:${at.sheet.name}:${areaName(at.area)}`
  const plain = tool === 'history' || tool === 'colors' || tool === 'similar' || tool === 'split' || tool === 'combine-sheets' || tool === 'select'
  return <section className="xw-tool" aria-label={titles[tool]}>
    <header><h3>{titles[tool]}</h3>{!plain && <span className="xw-mono">{at.sheet.name}!{areaName(range)}</span>}<button type="button" className="xw-rbtn" onClick={() => ctx.openTool(null)} aria-label={`Close ${titles[tool]}`}><X size={16}/></button></header>
    <div className="xw-toolbody"><Card key={key} ctx={ctx} {...at}/></div>
  </section>
}
