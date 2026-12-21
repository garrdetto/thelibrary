import { useMemo, useState } from 'react'
import { ChevronUp, Layers, Trash2, TriangleAlert, X } from 'lucide-react'
import { priceCombo, type FairRow } from '@/lib/sports-desk/fair/board'
import { money } from '../sports-desk/format'
import { chance, implied, payout, points, price } from './ui'

/**
 * The trade slip, docked on the right like Kalshi's order panel (a bottom sheet on phones): one leg is a single, two or more a combo of
 * independent legs priced together. Paper only; nothing here reaches Kalshi.
 */
export function BetSlip({ legs, stake, onStake, onRemove, onClear }: { legs: FairRow[]; stake: number; onStake: (stake: number) => void; onRemove: (id: string) => void; onClear: () => void }) {
  const [open, setOpen] = useState(false)
  const combo = useMemo(() => legs.length ? priceCombo(legs) : null, [legs])
  const duplicate = useMemo(() => {
    const seen = new Set<string>()
    return legs.some(leg => { const key = `${leg.league}:${leg.eventId}`; if (seen.has(key)) return true; seen.add(key); return false })
  }, [legs])
  const contracts = combo && combo.unit > 0 ? Math.floor(stake / combo.unit) : 0
  const cost = combo ? contracts * combo.unit : 0
  return <aside className={`kpa-slip${open ? ' is-open' : ''}`} aria-label="Slip">
    <button type="button" className="kpa-slip-bar" onClick={() => setOpen(value => !value)} aria-expanded={open}>
      <Layers size={15} aria-hidden/>
      <strong>{legs.length > 1 ? `Combo · ${legs.length} legs` : legs.length ? 'Single' : 'Slip'}</strong>
      {combo ? <span>{combo.payout.toFixed(2)}x · EV <b className={combo.ev >= 0 ? 'kpa-up' : 'kpa-down'}>{(combo.ev * 100).toFixed(1)}%</b></span> : <span className="kpa-faint">Tap a price to add it</span>}
      <ChevronUp size={15} aria-hidden className="kpa-slip-caret"/>
    </button>
    <div className="kpa-slip-body">
      <header>
        <strong>{legs.length > 1 ? 'Combo' : 'Slip'}</strong>
        {legs.length ? <button type="button" className="kpa-btn kpa-mini is-ghost" onClick={onClear}><Trash2 size={12} aria-hidden/> Clear</button> : null}
      </header>
      {!legs.length ? <p className="kpa-note">Tap any Yes or No price to add it. Add legs from different matchups to build a combo: the analyzer prices them as independent and shows what Kalshi charges for the same legs.</p> : <>
        <ul className="kpa-slip-legs">
          {legs.map(leg => <li key={leg.id}>
            <div>
              <span className="kpa-league">{leg.leagueLabel}</span>
              <b title={leg.market}>{leg.market}</b>
              <small title={leg.event}>{leg.event}</small>
              <span className="kpa-slip-leg-prices">Kalshi <b>{price(leg.ask)}</b> ({implied(leg.ask)}, {payout(leg.ask)}) · model {chance(leg.modelP)} · <em className={leg.edge >= 0 ? 'kpa-up' : 'kpa-down'}>{points(leg.edge)} pts</em></span>
            </div>
            <button type="button" className="kpa-icon-btn" onClick={() => onRemove(leg.id)} aria-label={`Remove ${leg.market}`}><X size={14} aria-hidden/></button>
          </li>)}
        </ul>
        {duplicate ? <div className="kpa-warn"><TriangleAlert size={14} aria-hidden/> Two legs are on the same matchup, so they are not independent and the combined chance below is off.</div> : null}
        {combo ? <>
          <label className="kpa-stake">Amount <span><b>$</b><input type="number" inputMode="decimal" min={0} step={5} value={stake} onChange={event => onStake(Math.max(0, Number(event.target.value) || 0))}/></span></label>
          <dl className="kpa-slip-sum">
            <div><dt>Kalshi price{legs.length > 1 ? ' (all legs)' : ''}</dt><dd>{price(combo.price)}</dd></div>
            <div><dt>With fee</dt><dd>{(combo.unit * 100).toFixed(1)}¢</dd></div>
            <div><dt>Model chance</dt><dd>{chance(combo.modelP)} <small>fair {combo.fair}¢</small></dd></div>
            <div><dt>Edge</dt><dd className={combo.edge >= 0 ? 'kpa-up' : 'kpa-down'}>{points(combo.edge)} pts</dd></div>
            <div><dt>Contracts</dt><dd>{contracts.toLocaleString()}</dd></div>
            <div><dt>Cost</dt><dd>{money(cost)}</dd></div>
            <div className="is-big"><dt>Payout if {legs.length > 1 ? 'all win' : 'it wins'}</dt><dd>{money(contracts)} <small>{combo.payout.toFixed(2)}x</small></dd></div>
            <div><dt>Expected profit</dt><dd className={combo.ev >= 0 ? 'kpa-up' : 'kpa-down'}>{money(contracts * combo.modelP - cost)}</dd></div>
          </dl>
        </> : null}
        <p className="kpa-note">Paper only: this page reads Kalshi and never places an order.</p>
      </>}
    </div>
  </aside>
}
