import { useMemo, useState } from 'react'
import { Plus } from 'lucide-react'
import type { FairRow } from '@/lib/sports-desk/fair/board'
import { cents, count, pct, signedPct } from '../sports-desk/format'
import type { Shown } from './display'
import { kindLabel, startTime } from './Picks'
import { payout } from './ui'

type SortKey = 'league' | 'event' | 'market' | 'ask' | 'chance' | 'payout' | 'fair' | 'edge' | 'ev' | 'volume' | 'starts'
const COLUMNS: { key: SortKey; label: string; title?: string; left?: boolean }[] = [
  { key: 'league', label: 'LEAGUE', left: true },
  { key: 'event', label: 'EVENT', left: true },
  { key: 'market', label: 'MARKET', left: true },
  { key: 'ask', label: 'KALSHI', title: 'Best ask for this side' },
  { key: 'chance', label: 'KALSHI %', title: 'The chance the Kalshi price implies' },
  { key: 'payout', label: 'PAYOUT', title: 'What each $1 returns if it wins, after the fee' },
  { key: 'fair', label: 'MODEL FAIR', title: "The analyzer's own price: 100 × its probability" },
  { key: 'edge', label: 'EDGE', title: 'Model probability minus the Kalshi ask, in points' },
  { key: 'ev', label: '+EV', title: 'Expected return per dollar after the Kalshi fee' },
  { key: 'volume', label: 'VOL 24H' },
  { key: 'starts', label: 'STARTS' },
]

const value = (row: FairRow, key: SortKey): number | string => {
  switch (key) {
    case 'league': return row.leagueLabel
    case 'event': return row.event
    case 'market': return row.market
    case 'ask': return row.ask
    case 'chance': return row.ask
    case 'payout': return -row.ask
    case 'fair': return row.modelP
    case 'edge': return row.edge
    case 'ev': return row.ev
    case 'volume': return row.volume24h
    case 'starts': return row.startsAt
  }
}

/** Every priced side, sortable, with the projection the price came from. "Underestimated only" keeps the sides Kalshi prices below the model. */
const OPTIONAL: Partial<Record<SortKey, string>> = { chance: 'chance', payout: 'payout', fair: 'fair', edge: 'edge', ev: 'ev', volume: 'volume', starts: 'starts' }

export function OddsTable({ rows, onAdd, inSlip, shown }: { rows: FairRow[]; onAdd: (row: FairRow) => void; inSlip: Set<string>; shown: Shown }) {
  const columns = COLUMNS.filter(column => !OPTIONAL[column.key] || shown(OPTIONAL[column.key]!))
  const on = (key: SortKey) => !OPTIONAL[key] || shown(OPTIONAL[key]!)
  const [sort, setSort] = useState<{ key: SortKey; descending: boolean }>({ key: 'ev', descending: true })
  const [underOnly, setUnderOnly] = useState(true)
  const [limit, setLimit] = useState(150)
  const sorted = useMemo(() => {
    const kept = underOnly ? rows.filter(row => row.edge > 0) : rows
    return [...kept].sort((a, b) => {
      const x = value(a, sort.key)
      const y = value(b, sort.key)
      const order = typeof x === 'string' && typeof y === 'string' ? x.localeCompare(y) : Number(x) - Number(y)
      return sort.descending ? -order : order
    })
  }, [rows, sort, underOnly])
  return <div className="kpa-table-panel">
    <div className="kpa-toolbar">
      <label className="kpa-check"><input type="checkbox" checked={underOnly} onChange={event => setUnderOnly(event.target.checked)}/> Underestimated only (model above Kalshi)</label>
      <span className="kpa-dim">{sorted.length} of {rows.length} sides</span>
    </div>
    <div className="kpa-table-wrap">
      <table className="kpa-table">
        <thead><tr>
          {columns.map(column => <th key={column.key} className={column.left ? 'is-left' : undefined} aria-sort={sort.key === column.key ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
            <button type="button" title={column.title} onClick={() => setSort(current => ({ key: column.key, descending: current.key === column.key ? !current.descending : column.key !== 'league' && column.key !== 'event' && column.key !== 'market' && column.key !== 'starts' }))}>{column.label}</button>
          </th>)}
          {shown('projection') ? <th className="is-left"><button type="button" tabIndex={-1}>PROJECTION</button></th> : null}
          <th><span className="kpa-sr">Add</span></th>
        </tr></thead>
        <tbody>
          {sorted.slice(0, limit).map(row => <tr key={row.id} className={row.underdog ? 'is-dog' : undefined}>
            <td className="is-left"><span className="kpa-tag">{row.leagueLabel}</span></td>
            <td className="is-left kpa-cell-clip" title={row.event}>{row.event}{row.state === 'in' ? <span className="kpa-live"> LIVE</span> : null}</td>
            <td className="is-left">{row.market} <small className="kpa-dim">{kindLabel[row.kind]}</small>{row.underdog ? <span className="kpa-tag is-dog">DOG</span> : null}</td>
            <td>{cents(row.ask)}</td>
            {on('chance') ? <td>{pct(row.ask, 0)}</td> : null}
            {on('payout') ? <td>{payout(row.ask)}</td> : null}
            {on('fair') ? <td><b>{row.fair}¢</b> <small className="kpa-dim">{pct(row.modelP, 0)}</small></td> : null}
            {on('edge') ? <td className={row.edge >= 0 ? 'kpa-up' : 'kpa-down'}>{row.edge >= 0 ? '+' : ''}{(row.edge * 100).toFixed(1)}</td> : null}
            {on('ev') ? <td className={row.ev >= 0 ? 'kpa-up' : 'kpa-down'}>{signedPct(row.ev)}</td> : null}
            {on('volume') ? <td>{count(row.volume24h)}</td> : null}
            {on('starts') ? <td>{startTime(row.startsAt, row.state)}</td> : null}
            {shown('projection') ? <td className="is-left kpa-dim kpa-cell-clip" title={row.projection}>{row.projection}</td> : null}
            <td><button type="button" className="kpa-btn kpa-mini" disabled={inSlip.has(row.id)} onClick={() => onAdd(row)} aria-label={`Add ${row.market} to the slip`}><Plus size={11} aria-hidden/></button></td>
          </tr>)}
        </tbody>
      </table>
    </div>
    {sorted.length > limit ? <button type="button" className="kpa-btn" onClick={() => setLimit(current => current + 150)}>Show {Math.min(150, sorted.length - limit)} more</button> : null}
  </div>
}
