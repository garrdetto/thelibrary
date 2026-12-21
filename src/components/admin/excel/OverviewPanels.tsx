import { useMemo, useState } from 'react'
import { Merge, Sparkles, Trash2 } from 'lucide-react'
import type { Analysis, Insight } from '@/lib/excel/analyze'
import { applyMerges, planMerges, setNames } from '@/lib/excel/edits'
import { parseArea } from '@/lib/excel/refs'
import type { ExcelFocus, ExcelTask } from '@/lib/excel/ai'
import type { Workbench } from './useWorkbench'

type Go = (sheet: string, ref: string) => void
type Ask = (task: ExcelTask, focus: ExcelFocus, instruction?: string) => void

const severityLabel = { high: 'Fix this', medium: 'Worth fixing', low: 'Minor', info: 'Idea' } as const

export function InsightsPanel({ bench, analysis, onGo, onAsk }: { bench: Workbench; analysis: Analysis; onGo: Go; onAsk: Ask }) {
  const [filter, setFilter] = useState<'all' | Insight['category']>('all')
  const categories = [...new Set(analysis.insights.map(insight => insight.category))]
  const shown = analysis.insights.filter(insight => filter === 'all' || insight.category === filter)
  const ring = analysis.score >= 85 ? '#3ccf7a' : analysis.score >= 60 ? '#f5b942' : '#ff5a5a'
  const fix = (insight: Insight) => {
    if (!bench.workbook) return
    if (insight.fix === 'merge-rules' && insight.sheet) {
      const sheet = insight.sheet
      bench.apply(`Merged fragmented rules on ${sheet}`, current => applyMerges(current, planMerges(current, sheet)))
    }
    if (insight.fix === 'remove-names') {
      const unused = analysis.insights.find(item => item.id === 'names:unused')
      const names = bench.workbook.names.filter(name => unused?.refs.includes(name.name))
      if (!names.length || !window.confirm(`Remove ${names.length} unused name${names.length === 1 ? '' : 's'} (${names.map(name => name.name).join(', ')})? Macros that use them by name would break. You can undo this before saving.`)) return
      bench.apply(`Removed ${names.length} unused names`, current => setNames(current, { remove: names.map(name => ({ name: name.name, scope: name.scope })) }))
    }
  }
  const stats = analysis.stats
  return <div className="xw-main">
    <div className="xw-card xw-score">
      <div className="xw-score-ring" style={{ background: `conic-gradient(${ring} ${analysis.score * 3.6}deg, var(--lib-line) 0)` }}><span style={{ display: 'grid', placeItems: 'center', width: 66, height: 66, borderRadius: '50%', background: 'var(--lib-panel)' }}>{analysis.score}</span></div>
      <dl className="xw-stats">
        {([['Sheets', stats.sheets], ['Formulas', stats.formulas], ['Distinct formulas', stats.patterns], ['Cond. formats', stats.rules], ['Drop-downs', stats.validations], ['Names', stats.names], ['Macro modules', stats.modules], ['Cross-sheet links', stats.crossSheet], ['External links', stats.external], ['Showing errors', stats.errors], ['Volatile', stats.volatile]] as const).map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value.toLocaleString()}</dd></div>)}
      </dl>
      <button type="button" className="adm-btn" onClick={() => onAsk('ideas', { kind: 'workbook' })}><Sparkles size={16}/> Ideas for this workbook</button>
    </div>
    <div className="xw-row" role="group" aria-label="Filter findings">
      <button type="button" className={`adm-btn xw-btn-sm ${filter === 'all' ? 'adm-btn-primary' : 'adm-btn-ghost'}`} onClick={() => setFilter('all')}>All {analysis.insights.length}</button>
      {categories.map(category => <button key={category} type="button" className={`adm-btn xw-btn-sm ${filter === category ? 'adm-btn-primary' : 'adm-btn-ghost'}`} onClick={() => setFilter(category)}>{category[0].toUpperCase() + category.slice(1)}</button>)}
    </div>
    {!shown.length && <p className="xw-ok">Nothing to flag here. This workbook looks clean.</p>}
    {shown.map(insight => <article key={insight.id} className={`xw-insight is-${insight.severity}`}>
      <header><small>{severityLabel[insight.severity]}</small><strong>{insight.title}</strong>{insight.sheet && <span className="xw-muted">{insight.sheet}</span>}</header>
      <p>{insight.detail}</p>
      {insight.refs.length > 0 && <div className="xw-refs">{insight.refs.map(ref => <button key={ref} type="button" className="xw-chip" disabled={!insight.sheet || ref.startsWith('+')} onClick={() => insight.sheet && onGo(insight.sheet, ref.split(' ')[0])}>{ref}</button>)}</div>}
      <div className="xw-row">
        {insight.fix === 'merge-rules' && <button type="button" className="adm-btn xw-btn-sm" onClick={() => fix(insight)}><Merge size={15}/> Merge them</button>}
        {insight.fix === 'remove-names' && <button type="button" className="adm-btn xw-btn-sm" onClick={() => fix(insight)}><Trash2 size={15}/> Remove unused names</button>}
        <button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => onAsk('fix', { kind: 'workbook' }, `${insight.title}${insight.sheet ? ` on sheet ${insight.sheet}` : ''}: ${insight.refs.join(', ')}. Fix these.`)}><Sparkles size={15}/> Ask AI to fix</button>
      </div>
    </article>)}
  </div>
}

export function FormulaMapPanel({ analysis, onGo, onAsk }: { analysis: Analysis; onGo: Go; onAsk: Ask }) {
  const [sheet, setSheet] = useState('')
  const [query, setQuery] = useState('')
  const sheets = [...new Set(analysis.patterns.map(pattern => pattern.sheet))]
  const shown = analysis.patterns.filter(pattern => (!sheet || pattern.sheet === sheet) && (!query || pattern.formula.toLowerCase().includes(query.toLowerCase()) || pattern.range.toLowerCase().includes(query.toLowerCase())))
  return <div className="xw-main">
    <p className="xw-muted">Every distinct formula and the cells that share it. A region filled with one formula shows once; a lone formula that differs from its neighbours stands out.</p>
    <div className="xw-row">
      <select className="xw-select" value={sheet} onChange={event => setSheet(event.target.value)} aria-label="Sheet"><option value="">All sheets</option>{sheets.map(name => <option key={name}>{name}</option>)}</select>
      <input className="xw-input" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search formulas, e.g. VLOOKUP or Data!" aria-label="Search formulas" style={{ flex: 1 }}/>
      <span className="xw-muted">{shown.length.toLocaleString()} formulas</span>
    </div>
    <div className="xw-table-wrap">
      <table className="xw-table">
        <thead><tr><th>Sheet</th><th>Cells</th><th>Formula (as in the first cell)</th><th/></tr></thead>
        <tbody>{shown.slice(0, 1500).map(pattern => <tr key={`${pattern.sheet}|${pattern.key}`}>
          <td>{pattern.sheet}</td>
          <td><button type="button" className="xw-link xw-mono" onClick={() => onGo(pattern.sheet, pattern.first)}>{pattern.range.length > 60 ? `${pattern.range.slice(0, 60)}…` : pattern.range}</button><br/><span className="xw-muted">{pattern.count.toLocaleString()} cell{pattern.count === 1 ? '' : 's'}</span></td>
          <td className="xw-mono">={pattern.formula}</td>
          <td><button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" title="Ask the AI to improve this formula" onClick={() => onAsk('optimize', { kind: 'range', sheet: pattern.sheet, range: pattern.areas.length === 1 ? pattern.range : pattern.first, patterns: [{ range: pattern.range.slice(0, 400), formula: pattern.formula }] })}><Sparkles size={15}/></button></td>
        </tr>)}</tbody>
      </table>
    </div>
    {shown.length > 1500 && <p className="xw-muted">Showing the first 1,500. Search or pick a sheet to narrow it down.</p>}
  </div>
}

export function LinksPanel({ bench, analysis, onGo }: { bench: Workbench; analysis: Analysis; onGo: Go }) {
  const workbook = bench.workbook!
  const layout = useMemo(() => {
    const names = workbook.sheets.map(sheet => sheet.name)
    for (const link of analysis.links) for (const name of [link.from, link.to]) if (!names.includes(name)) names.push(name)
    const size = Math.max(420, Math.min(900, 140 + names.length * 40))
    const radius = size / 2 - 90
    const points = new Map(names.map((name, index) => {
      const angle = (index / Math.max(1, names.length)) * Math.PI * 2 - Math.PI / 2
      return [name, { x: size / 2 + Math.cos(angle) * radius, y: size / 2 + Math.sin(angle) * radius }]
    }))
    return { size, points, names }
  }, [workbook, analysis])
  const max = Math.max(1, ...analysis.links.map(link => link.count))
  const ids = new Map(layout.names.map((name, index) => [name, index]))
  return <div className="xw-main">
    <p className="xw-muted">Which sheets read from which. Arrows point from the sheet with the formula to the sheet it reads; thicker means more references. Formulas, conditional formats, drop-downs and names all count.</p>
    {analysis.links.length === 0 ? <p className="xw-ok">No sheet reads from another sheet.</p> : <svg className="xw-graph" viewBox={`0 0 ${layout.size} ${layout.size}`} role="img" aria-label="Sheet link map">
      <defs><marker id="xw-arrow" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="12" markerHeight="12" markerUnits="userSpaceOnUse" orient="auto-start-reverse"><path d="M0 0L10 5L0 10z" fill="var(--lib-accent)"/></marker></defs>
      {analysis.links.map(link => {
        const from = layout.points.get(link.from)!, to = layout.points.get(link.to)!
        const dx = to.x - from.x, dy = to.y - from.y, length = Math.hypot(dx, dy) || 1
        const pad = 34
        const bend = (ids.get(link.from)! < ids.get(link.to)! ? 1 : -1) * 18
        const mx = (from.x + to.x) / 2 - (dy / length) * bend, my = (from.y + to.y) / 2 + (dx / length) * bend
        return <path key={`${link.from}>${link.to}`} d={`M${from.x + (dx / length) * pad} ${from.y + (dy / length) * pad} Q${mx} ${my} ${to.x - (dx / length) * pad} ${to.y - (dy / length) * pad}`} fill="none" stroke="var(--lib-accent)" strokeOpacity={0.75} strokeWidth={1 + 5 * Math.log1p(link.count) / Math.log1p(max)} markerEnd="url(#xw-arrow)"><title>{`${link.from} → ${link.to}: ${link.count} (${link.kinds.join(', ')})`}</title></path>
      })}
      {layout.names.map(name => {
        const point = layout.points.get(name)!
        const external = name.startsWith('[')
        return <g key={name}><circle cx={point.x} cy={point.y} r={30} fill={external ? 'color-mix(in srgb,#f5b942 25%,var(--lib-panel))' : 'var(--lib-chip)'} stroke="var(--lib-line)"/><text x={point.x} y={point.y + 46} textAnchor="middle">{name.length > 22 ? `${name.slice(0, 21)}…` : name}</text></g>
      })}
    </svg>}
    <div className="xw-table-wrap">
      <table className="xw-table">
        <thead><tr><th>Sheet</th><th>reads from</th><th>References</th><th>Through</th></tr></thead>
        <tbody>{analysis.links.map(link => <tr key={`${link.from}>${link.to}`}><td><button type="button" className="xw-link" onClick={() => onGo(link.from, 'A1')}>{link.from}</button></td><td>{link.to}</td><td>{link.count.toLocaleString()}</td><td>{link.kinds.join(', ')}</td></tr>)}</tbody>
      </table>
    </div>
    {workbook.externalBooks.size > 0 && <div className="xw-card"><h3>Other workbooks this file links to</h3><ul className="xw-list">{[...workbook.externalBooks].map(([index, target]) => <li key={index} className="xw-mono">[{index}] {target}</li>)}</ul></div>}
  </div>
}

export function goRef(bench: Workbench, sheet: string, ref: string) {
  const area = parseArea(ref)
  if (!area || !bench.workbook?.sheets.some(item => item.name === sheet)) return false
  bench.setSelection({ sheet, row: area.r1, col: area.c1, endRow: Math.min(area.r2, area.r1 + 5000), endCol: Math.min(area.c2, area.c1 + 200) })
  return true
}
