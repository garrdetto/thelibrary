import { useMemo, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, Plus, TriangleAlert } from 'lucide-react'
import { SPORT_IDS } from '@/lib/sports-desk/sports'
import type { Leg, Matchup, SportId } from '@/lib/sports-desk/types'
import type { KalshiMarketRow } from '@/lib/sports-desk/client'
import { cents, count, money, pct, signed, signedPct } from './format'
import { legClock, StateTag } from './LegStatus'
import type { DeskScanView } from './views'

type Column = 'sport' | 'label' | 'state' | 'prob' | 'bid' | 'ask' | 'odds' | 'vwap' | 'edge' | 'kelly' | 'eff' | 'volume'

interface Props {
  legs: Leg[]
  matchups: Map<string, Matchup>
  now: number
  tick: number
  selected: string | null
  draft: Set<string>
  onSelect: (matchupId: string) => void
  onAdd: (leg: Leg) => void
  source: 'board' | 'kalshi'
  onSource: (source: 'board' | 'kalshi') => void
  kalshi: { sport: SportId; markets: KalshiMarketRow[]; loading: boolean; error: string | null; fetchedAt: string | null }
  onKalshiSport: (sport: SportId) => void
  onKalshiBook: (market: KalshiMarketRow) => void
  kalshiSelected: string | null
  show: Record<DeskScanView, boolean>
}

const columns: { id: Column; label: string; left?: boolean; title?: string }[] = [
  { id: 'sport', label: 'SPORT', left: true },
  { id: 'label', label: 'MARKET', left: true },
  { id: 'state', label: 'STATE', left: true },
  { id: 'prob', label: 'MODEL P', title: 'Posterior win probability with its 90% credible interval' },
  { id: 'bid', label: 'BID' },
  { id: 'ask', label: 'ASK' },
  { id: 'odds', label: 'ODDS', title: "Kalshi's payout per dollar at the ask (1 ÷ ask), with the ask read as a chance" },
  { id: 'vwap', label: 'VWAP', title: 'Average price for the Kelly stake after walking the book' },
  { id: 'edge', label: 'NET EV', title: 'Expected value per dollar after the fee and slippage' },
  { id: 'kelly', label: 'KELLY $' },
  { id: 'eff', label: 'L5 ΔEFF', title: 'Opponent-adjusted L5 net efficiency, this side minus the other, in standard deviations' },
  { id: 'volume', label: 'VOLUME' },
]

const value = (leg: Leg, column: Column, matchup?: Matchup): number | string => {
  switch (column) {
    case 'sport': return leg.sport
    case 'label': return leg.label
    case 'state': return matchup?.state === 'LIVE' ? 0 : matchup?.state === 'PRE' ? 1 : 2
    case 'prob': return leg.prob.p
    case 'bid': return leg.bestBid
    case 'ask': return leg.bestAsk
    case 'odds': return leg.bestAsk > 0 ? 1 / leg.bestAsk : 0
    case 'vwap': return leg.vwap
    case 'edge': return leg.edge
    case 'kelly': return leg.kelly
    case 'eff': return leg.netEfficiency
    case 'volume': return matchup?.volume ?? 0
  }
}

export function MarketScannerTable(props: Props) {
  const { legs, matchups, now, tick, selected, draft, onSelect, onAdd, source, onSource, kalshi, show } = props
  const visible = columns.filter(column => (column.id !== 'odds' || show.odds) && (column.id !== 'vwap' || show.vwap) && (column.id !== 'kelly' || show.kelly) && (column.id !== 'eff' || show.eff) && (column.id !== 'volume' || show.volume))
  const [sort, setSort] = useState<{ column: Column; descending: boolean }>({ column: 'edge', descending: true })
  const [query, setQuery] = useState('')
  const [positiveOnly, setPositiveOnly] = useState(false)
  const previous = useRef(new Map<string, { ask: number; tick: number; direction: 'up' | 'down' }>())
  const flashes = useMemo(() => {
    const out = new Map<string, { direction: 'up' | 'down'; tick: number }>()
    for (const leg of legs) {
      const last = previous.current.get(leg.id)
      if (last && Math.abs(last.ask - leg.bestAsk) > 1e-9) {
        const direction = leg.bestAsk > last.ask ? 'up' : 'down'
        previous.current.set(leg.id, { ask: leg.bestAsk, tick, direction })
        out.set(leg.id, { direction, tick })
      } else if (!last) previous.current.set(leg.id, { ask: leg.bestAsk, tick: -1, direction: 'up' })
      else if (last.tick === tick) out.set(leg.id, { direction: last.direction, tick })
    }
    return out
  }, [legs, tick])
  const rows = useMemo(() => {
    const needle = query.trim().toLowerCase()
    const filtered = legs.filter(leg => (!positiveOnly || leg.edge > 0) && (!needle || `${leg.label} ${leg.sport} ${leg.ticker}`.toLowerCase().includes(needle)))
    return filtered.sort((a, b) => {
      const left = value(a, sort.column, matchups.get(a.matchupId))
      const right = value(b, sort.column, matchups.get(b.matchupId))
      const order = typeof left === 'string' ? left.localeCompare(String(right)) : (left as number) - (right as number)
      return sort.descending ? -order : order
    })
  }, [legs, sort, query, positiveOnly, matchups])

  const header = <div className="sdk-toolbar">
    <div className="sdk-seg" role="group" aria-label="Market source">
      <button type="button" aria-pressed={source === 'board'} onClick={() => onSource('board')} title="Today's ESPN matchups with the model's probability, priced on their Kalshi books">PRICED BOARD</button>
      <button type="button" aria-pressed={source === 'kalshi'} onClick={() => onSource('kalshi')} title="Every open Kalshi winner market in a series, with no model probability">ALL KALSHI MARKETS</button>
    </div>
    {source === 'board' ? <>
      <input type="search" placeholder="Filter markets" value={query} onChange={event => setQuery(event.target.value)} aria-label="Filter markets"/>
      <label className="sdk-field"><input type="checkbox" style={{ width: 'auto' }} checked={positiveOnly} onChange={event => setPositiveOnly(event.target.checked)}/> Positive EV only</label>
      <span className="sdk-dim">{rows.length} of {legs.length} sides</span>
    </> : <>
      <div className="sdk-seg" role="group" aria-label="Kalshi sport">
        {SPORT_IDS.map(sport => <button key={sport} type="button" aria-pressed={kalshi.sport === sport} onClick={() => props.onKalshiSport(sport)}>{sport}</button>)}
      </div>
      <span className="sdk-dim">{kalshi.loading ? 'Reading Kalshi…' : kalshi.fetchedAt ? `${kalshi.markets.length} open markets · read ${new Date(kalshi.fetchedAt).toLocaleTimeString()}` : ''}</span>
    </>}
  </div>

  if (source === 'kalshi') {
    return <div>
      {header}
      <p className="sdk-note" style={{ marginBottom: 8 }}>Real Kalshi winner markets, read-only from Kalshi&apos;s public market data. The model needs box scores Kalshi doesn&apos;t publish, so these rows show prices, depth and fees without a model probability. Click a row for its order book and the VWAP for your stake.</p>
      {kalshi.error ? <div className="sdk-warn" role="alert"><TriangleAlert size={13} aria-hidden/> {kalshi.error}</div> : null}
      <div className="sdk-table-wrap">
        <table className="sdk-table">
          <thead><tr>
            <th className="is-left"><button type="button">MARKET</button></th>
            <th className="is-left"><button type="button">TICKER</button></th>
            <th><button type="button">YES BID</button></th>
            <th><button type="button">YES ASK</button></th>
            <th><button type="button">LAST</button></th>
            <th><button type="button">VOLUME</button></th>
            <th><button type="button">OPEN INT.</button></th>
            <th><button type="button">CLOSES</button></th>
          </tr></thead>
          <tbody>
            {kalshi.markets.map(market => <tr key={market.ticker} className={props.kalshiSelected === market.ticker ? 'is-selected' : undefined} onClick={() => props.onKalshiBook(market)} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') props.onKalshiBook(market) }}>
              <td className="is-left">{market.title}{market.side ? <><br/><small className="sdk-dim">YES = {market.side}</small></> : null}</td>
              <td className="is-left sdk-dim">{market.ticker}</td>
              <td>{market.yesBid === null ? '—' : cents(market.yesBid)}</td>
              <td>{market.yesAsk === null ? '—' : cents(market.yesAsk)}</td>
              <td>{market.last === null ? '—' : cents(market.last)}</td>
              <td>{count(market.volume)}</td>
              <td>{count(market.openInterest)}</td>
              <td className="sdk-dim">{market.closes ? new Date(market.closes).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—'}</td>
            </tr>)}
            {!kalshi.markets.length && !kalshi.loading ? <tr><td colSpan={8} className="is-left sdk-dim">{kalshi.error ? 'Nothing to show.' : 'No open markets in this series right now.'}</td></tr> : null}
          </tbody>
        </table>
      </div>
    </div>
  }

  return <div>
    {header}
    <div className="sdk-table-wrap">
      <table className="sdk-table">
        <thead><tr>
          {visible.map(column => <th key={column.id} className={column.left ? 'is-left' : undefined} title={column.title} aria-sort={sort.column === column.id ? (sort.descending ? 'descending' : 'ascending') : 'none'}>
            <button type="button" onClick={() => setSort(current => ({ column: column.id, descending: current.column === column.id ? !current.descending : !column.left }))}>
              {column.label}{sort.column === column.id ? (sort.descending ? <ArrowDown size={10} aria-hidden/> : <ArrowUp size={10} aria-hidden/>) : null}
            </button>
          </th>)}
          <th><span className="sdk-sr">Add leg</span></th>
        </tr></thead>
        <tbody>
          {rows.map(leg => {
            const matchup = matchups.get(leg.matchupId)
            const flash = flashes.get(leg.id)
            const flashClass = flash ? (flash.direction === 'up' ? 'sdk-flash-up' : 'sdk-flash-down') : undefined
            return <tr key={leg.id} className={selected === leg.matchupId ? 'is-selected' : undefined} onClick={() => onSelect(leg.matchupId)} tabIndex={0} onKeyDown={event => { if (event.key === 'Enter') onSelect(leg.matchupId) }}>
              <td><span className="sdk-sport-tag">{leg.sport}</span></td>
              <td className="is-left sdk-cell-clip" title={leg.label}>{leg.label}{leg.injuryFlag ? <span className="sdk-inj" title="Key player out or questionable"> <TriangleAlert size={11} aria-label="Injury alert"/></span> : null}</td>
              <td className="is-left"><StateTag matchup={matchup}/> <small className="sdk-dim">{legClock(matchup, now)}</small></td>
              <td>{pct(leg.prob.p)}{show.interval ? <small className="sdk-dim"> [{pct(leg.prob.low, 0)}–{pct(leg.prob.high, 0)}]</small> : null}</td>
              <td>{cents(leg.bestBid)}</td>
              <td><span key={flash?.tick ?? 'still'} className={flashClass}>{cents(leg.bestAsk)}</span></td>
              {show.odds ? <td>{leg.bestAsk > 0 ? `${(1 / leg.bestAsk).toFixed(2)}x` : '—'} <small className="sdk-dim">{pct(leg.bestAsk, 0)}</small></td> : null}
              {show.vwap ? <td>{cents(leg.vwap)}</td> : null}
              <td className={leg.edge >= 0 ? 'sdk-up' : 'sdk-down'}>{signedPct(leg.edge)}</td>
              {show.kelly ? <td>{leg.kelly > 0 ? money(leg.kelly) : '—'}</td> : null}
              {show.eff ? <td className={leg.netEfficiency >= 0 ? 'sdk-up' : 'sdk-down'}>{signed(leg.netEfficiency)}</td> : null}
              {show.volume ? <td className="sdk-dim">{count(matchup?.volume ?? 0)}</td> : null}
              <td><button type="button" className="sdk-btn sdk-mini" disabled={draft.has(leg.id) || [...draft].some(id => id.split(':')[0] === leg.matchupId)} onClick={event => { event.stopPropagation(); onAdd(leg) }} title="Add this leg to the custom slip in the staging tray"><Plus size={10} aria-hidden/> Add leg</button></td>
            </tr>
          })}
          {!rows.length ? <tr><td colSpan={visible.length + 1} className="is-left sdk-dim">No markets match.</td></tr> : null}
        </tbody>
      </table>
    </div>
  </div>
}
