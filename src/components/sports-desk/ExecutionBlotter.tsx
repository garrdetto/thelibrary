import { useMemo, useState } from 'react'
import { CartesianGrid, ComposedChart, Legend, Line, ResponsiveContainer, Scatter, Tooltip, XAxis, YAxis } from 'recharts'
import { CircleCheck, CircleX, Trash2 } from 'lucide-react'
import type { SportBook } from '@/lib/sports-desk/engine'
import { calibrationBins } from '@/lib/sports-desk/engine'
import type { Ticket } from '@/lib/sports-desk/client'
import { SPORT_IDS } from '@/lib/sports-desk/sports'
import type { SportId } from '@/lib/sports-desk/types'
import { cents, count, money, pct, signedMoney } from './format'
import type { DeskBlotterView } from './views'

export interface Mark { value: number; pnl: number; live: boolean }

interface Props {
  tickets: Ticket[]
  marks: Map<string, Mark>
  books: Record<SportId, SportBook>
  error: string | null
  onRemove: (id: string) => void
  onClear: () => void
  show: Record<DeskBlotterView, boolean>
}

const tooltipStyle = { background: 'var(--sdk-panel)', border: '1px solid var(--sdk-line-2)', borderRadius: 10, fontSize: 12, color: 'var(--sdk-text)', boxShadow: '0 6px 20px rgba(16,24,40,.14)' }

export function ExecutionBlotter({ tickets, marks, books, error, onRemove, onClear, show }: Props) {
  const [sport, setSport] = useState<SportId>('NBA')
  const open = tickets.filter(ticket => ticket.status === 'open')
  const settled = tickets.filter(ticket => ticket.status === 'won' || ticket.status === 'lost')
  const exposure = open.reduce((sum, ticket) => sum + ticket.stake, 0)
  const unrealized = open.reduce((sum, ticket) => sum + (marks.get(ticket.id)?.pnl ?? 0), 0)
  const realized = settled.reduce((sum, ticket) => sum + (ticket.pnl ?? 0), 0)
  const staked = settled.reduce((sum, ticket) => sum + ticket.stake, 0)
  const wins = settled.filter(ticket => ticket.status === 'won').length
  const legPairs = useMemo(() => tickets.flatMap(ticket => ticket.legs.filter(leg => leg.result).map(leg => ({ p: leg.prob, y: leg.result === 'won' ? 1 : 0 }))), [tickets])
  const calibration = useMemo(() => {
    const model = books[sport]?.model.calibration ?? []
    const paper = calibrationBins(legPairs, 5)
    const diagonal = [{ x: 0, diagonal: 0 }, { x: 1, diagonal: 1 }]
    return { model: model.map(bin => ({ x: bin.predicted, model: bin.observed, n: bin.count })), paper: paper.map(bin => ({ x: bin.predicted, paper: bin.observed, n: bin.count })), diagonal }
  }, [books, sport, legPairs])

  return <div>
    {show.kpis ? <div className="sdk-kpis">
      <div className="sdk-stat"><small>Open exposure</small><strong>{money(exposure)}</strong></div>
      <div className="sdk-stat"><small>Unrealized P&amp;L</small><strong className={unrealized >= 0 ? 'sdk-up' : 'sdk-down'}>{signedMoney(unrealized)}</strong></div>
      <div className="sdk-stat"><small>Realized P&amp;L</small><strong className={realized >= 0 ? 'sdk-up' : 'sdk-down'}>{signedMoney(realized)}</strong></div>
      <div className="sdk-stat"><small>Hit rate · ROI</small><strong>{settled.length ? `${pct(wins / settled.length, 0)} · ${pct(staked ? realized / staked : 0, 1)}` : '—'}</strong></div>
    </div> : null}
    <p className="sdk-note" style={{ marginBottom: 8 }}>Paper tickets only. Nothing here reaches Kalshi; marks use the best bid on each open leg, and a slip settles when ESPN shows its matchups final.</p>
    {error ? <div className="sdk-warn" role="alert">{error}</div> : null}
    <div className="sdk-table-wrap" style={{ marginBottom: 12 }}>
      <table className="sdk-table">
        <thead><tr>
          <th className="is-left"><button type="button" tabIndex={-1}>TIME</button></th>
          <th className="is-left"><button type="button" tabIndex={-1}>LEGS</button></th>
          <th><button type="button" tabIndex={-1}>STAKE</button></th>
          <th><button type="button" tabIndex={-1}>CTS</button></th>
          <th><button type="button" tabIndex={-1}>ENTRY</button></th>
          <th><button type="button" tabIndex={-1}>MODEL/MKT</button></th>
          <th><button type="button" tabIndex={-1}>MARK</button></th>
          <th><button type="button" tabIndex={-1}>P&amp;L</button></th>
          <th><button type="button" tabIndex={-1}>STATUS</button></th>
          <th><span className="sdk-sr">Remove</span></th>
        </tr></thead>
        <tbody>
          {tickets.map(ticket => {
            const mark = marks.get(ticket.id)
            const pnl = ticket.status === 'open' ? mark?.pnl ?? 0 : ticket.pnl ?? 0
            return <tr key={ticket.id} style={{ cursor: 'default' }}>
              <td className="is-left sdk-dim">{new Date(ticket.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}</td>
              <td className="is-left">{ticket.legs.map(leg => <span key={`${leg.matchupId}${leg.side}`} className="sdk-pill" style={{ marginRight: 3 }}>
                {leg.result === 'won' ? <CircleCheck size={10} className="sdk-up" aria-label="won"/> : leg.result === 'lost' ? <CircleX size={10} className="sdk-down" aria-label="lost"/> : null}{leg.label}
              </span>)}</td>
              <td>{money(ticket.stake)}</td>
              <td>{count(ticket.contracts)}</td>
              <td>{cents(ticket.costPerContract)}</td>
              <td>{pct(ticket.modelProb, 0)}/{pct(ticket.marketProb, 0)}</td>
              <td>{ticket.status === 'open' && mark ? cents(mark.value) : '—'}</td>
              <td className={pnl >= 0 ? 'sdk-up' : 'sdk-down'}>{signedMoney(pnl)}</td>
              <td className={ticket.status === 'won' ? 'sdk-up' : ticket.status === 'lost' ? 'sdk-down' : 'sdk-dim'}>{ticket.status === 'void' ? 'VOID' : ticket.status.toUpperCase()}</td>
              <td><button type="button" className="sdk-btn is-ghost sdk-mini" onClick={() => onRemove(ticket.id)} aria-label="Remove this ticket"><Trash2 size={11} aria-hidden/></button></td>
            </tr>
          })}
          {!tickets.length ? <tr><td colSpan={10} className="is-left sdk-dim">No tickets yet. Stage slips in the tray and paper-execute them.</td></tr> : null}
        </tbody>
      </table>
    </div>
    <div className="sdk-toolbar">
      {show.calibration ? <>
      <p className="sdk-label" style={{ margin: 0 }}>Calibration · predicted vs observed</p>
      <div className="sdk-seg" role="group" aria-label="Calibration sport">
        {SPORT_IDS.map(item => <button key={item} type="button" aria-pressed={sport === item} onClick={() => setSport(item)}>{item}</button>)}
      </div>
      </> : null}
      <span className="sdk-spacer"/>
      <button type="button" className="sdk-btn is-danger sdk-mini" onClick={onClear} disabled={!tickets.some(ticket => ticket.status !== 'open')}>Clear settled</button>
    </div>
    {show.calibration ? <>
    <div className="sdk-chart">
      <ResponsiveContainer width="100%" height="100%">
        <ComposedChart margin={{ top: 8, right: 12, bottom: 0, left: -10 }}>
          <CartesianGrid stroke="rgba(128,140,160,.28)" strokeDasharray="2 3"/>
          <XAxis type="number" dataKey="x" domain={[0, 1]} tick={{ fill: '#7d8796', fontSize: 10 }} tickFormatter={value => pct(value, 0)}/>
          <YAxis type="number" domain={[0, 1]} tick={{ fill: '#7d8796', fontSize: 10 }} tickFormatter={value => pct(value, 0)}/>
          <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown) => pct(Number(value))} labelFormatter={label => `Predicted ${pct(Number(label))}`}/>
          <Line data={calibration.diagonal} dataKey="diagonal" name="Perfect" stroke="#55637a" strokeDasharray="4 4" dot={false} isAnimationActive={false}/>
          <Line data={calibration.model} dataKey="model" name={`${sport} model, out of sample`} stroke="#257de0" dot={{ r: 3 }} isAnimationActive={false}/>
          <Scatter data={calibration.paper} dataKey="paper" name="Settled paper legs" fill="#0a9d6c" isAnimationActive={false}/>
          <Legend wrapperStyle={{ fontSize: 10 }}/>
        </ComposedChart>
      </ResponsiveContainer>
    </div>
    <p className="sdk-note">{legPairs.length ? `${legPairs.length} settled paper legs across every sport.` : 'Green points appear as paper legs settle.'}</p>
    </> : null}
  </div>
}

