import { Flame, Plus, Sparkles, TrendingDown, TrendingUp } from 'lucide-react'
import type { ComboFilter, FairRow, SmartCombo, TrendingPick } from '@/lib/sports-desk/fair/board'
import { cents, count, fixed, pct, signedPct } from '../sports-desk/format'

export const kindLabel: Record<FairRow['kind'], string> = { winner: 'Winner', total: 'Total', spread: 'Spread', games: 'Games' }

export function startTime(at: number, state: FairRow['state']) {
  if (state === 'in') return 'Live'
  if (!Number.isFinite(at) || !at) return ''
  const date = new Date(at)
  const today = new Date()
  const sameDay = date.toDateString() === today.toDateString()
  return sameDay ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : date.toLocaleDateString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}

/** "Model Fair Price 64¢ vs Kalshi Ask 51¢", with the edge in points and the EV after the fee. */
export function PriceLine({ row }: { row: FairRow }) {
  return <span className="kpa-price">
    <span title="The analyzer's own probability, as a contract price">Fair <b>{row.fair}¢</b> <small>{pct(row.modelP, 0)}</small></span>
    <span title="Best ask on Kalshi for this side">Ask <b>{cents(row.ask)}</b></span>
    <span className={row.edge >= 0 ? 'kpa-up' : 'kpa-down'} title="Model probability minus the ask">{row.edge >= 0 ? '+' : ''}{(row.edge * 100).toFixed(1)} pts</span>
    <span className={row.ev >= 0 ? 'kpa-up' : 'kpa-down'} title="Expected return per dollar after Kalshi's fee">EV {signedPct(row.ev)}</span>
  </span>
}

export function TrendingPicks({ picks, onAdd, inSlip }: { picks: TrendingPick[]; onAdd: (row: FairRow) => void; inSlip: Set<string> }) {
  if (!picks.length) return <p className="kpa-note">No market is moving unusually right now. Trends need the 24-hour volume and price Kalshi reports; the one-hour move needs this page to have read the market about an hour ago.</p>
  return <div className="kpa-trending" role="list" aria-label="Trending picks">
    {picks.map(pick => {
      const up = (pick.move24h ?? pick.move1h ?? 0) >= 0
      return <article key={pick.ticker} className="kpa-trend" role="listitem">
        <header><span className="kpa-tag">{pick.league}</span><Flame size={12} aria-hidden className="kpa-amber"/><span className="kpa-dim">{count(pick.volume24h)} traded in 24h</span></header>
        <strong>{pick.event}</strong>
        <span className="kpa-dim">{pick.market} · last {pick.last !== null ? cents(pick.last) : '—'} {up ? <TrendingUp size={12} aria-hidden className="kpa-up"/> : <TrendingDown size={12} aria-hidden className="kpa-down"/>}</span>
        <ul>{pick.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        {pick.best ? <div className="kpa-trend-best">
          <span>{pick.best.market}</span>
          <PriceLine row={pick.best}/>
          <button type="button" className="kpa-btn kpa-mini" disabled={inSlip.has(pick.best.id)} onClick={() => onAdd(pick.best!)}><Plus size={11} aria-hidden/> Slip</button>
        </div> : null}
      </article>
    })}
  </div>
}

export function SinglePicks({ rows, onAdd, inSlip }: { rows: FairRow[]; onAdd: (row: FairRow) => void; inSlip: Set<string> }) {
  if (!rows.length) return <p className="kpa-note">Nothing clears the filters as a +EV single right now. Lower the minimum edge or add leagues.</p>
  return <ol className="kpa-singles">
    {rows.map(row => <li key={row.id} className={row.underdog ? 'is-dog' : undefined}>
      <div>
        <span className="kpa-tag">{row.leagueLabel}</span> <span className="kpa-tag is-soft">{kindLabel[row.kind]}</span> {row.underdog ? <span className="kpa-tag is-dog" title="The model gives this underdog at least 7 points more than its price">UNDERDOG VALUE</span> : null}
        <strong>{row.market}</strong>
        <span className="kpa-dim">{row.event} · {startTime(row.startsAt, row.state)} · {row.projection}</span>
      </div>
      <PriceLine row={row}/>
      <button type="button" className="kpa-btn kpa-mini" disabled={inSlip.has(row.id)} onClick={() => onAdd(row)} aria-label={`Add ${row.market} to the slip`}><Plus size={11} aria-hidden/></button>
    </li>)}
  </ol>
}

export function ComboControls({ filter, onChange }: { filter: ComboFilter; onChange: (next: Partial<ComboFilter>) => void }) {
  return <div className="kpa-combo-controls">
    <label>Combos <input type="number" min={1} max={20} value={filter.count} onChange={event => onChange({ count: Math.min(20, Math.max(1, Math.round(Number(event.target.value) || 1))) })}/></label>
    <label>Up to legs
      <select value={filter.maxLegs} onChange={event => onChange({ maxLegs: Number(event.target.value) })}>{[2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}</select>
    </label>
    <label>Payout <input type="number" min={1.01} max={50} step={0.05} value={filter.payoutMin} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) onChange({ payoutMin: Math.min(Math.max(value, 1.01), filter.payoutMax - 0.01) }) }}/>x to
      <input type="number" min={1.02} max={50} step={0.05} value={filter.payoutMax} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) onChange({ payoutMax: Math.max(Math.min(value, 50), filter.payoutMin + 0.01) }) }}/>x
    </label>
  </div>
}

export function SmartCombos({ combos, onAdd }: { combos: SmartCombo[]; onAdd: (combo: SmartCombo) => void }) {
  if (!combos.length) return <p className="kpa-note">No combo of +EV legs from different matchups pays inside that range. Widen the payout range or allow more legs.</p>
  return <div className="kpa-combos">
    {combos.map((combo, index) => <article key={combo.id} className="kpa-combo">
      <header>
        <Sparkles size={13} aria-hidden className="kpa-amber"/>
        <strong>Combo {index + 1}</strong>
        <span className="kpa-dim">{combo.legs.length} legs · pays {fixed(combo.payout, 2)}x</span>
        <span className={`kpa-ev ${combo.ev >= 0 ? 'kpa-up' : 'kpa-down'}`}>EV {signedPct(combo.ev)}</span>
      </header>
      <ul>
        {combo.legs.map(leg => <li key={leg.id}><span><span className="kpa-tag">{leg.leagueLabel}</span> {leg.market} <small className="kpa-dim">{leg.event}</small></span><PriceLine row={leg}/></li>)}
      </ul>
      <footer>
        <span>Model <b>{pct(combo.modelP)}</b> · fair <b>{combo.fair}¢</b></span>
        <span>Kalshi <b>{cents(combo.price)}</b> + fee = <b>{cents(combo.unit)}</b></span>
        <span className={combo.edge >= 0 ? 'kpa-up' : 'kpa-down'}>Edge {(combo.edge * 100).toFixed(1)} pts</span>
        <button type="button" className="kpa-btn kpa-mini" onClick={() => onAdd(combo)}><Plus size={11} aria-hidden/> Load into slip</button>
      </footer>
    </article>)}
  </div>
}
