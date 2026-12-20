import { useMemo } from 'react'
import { Trash2, TriangleAlert, X } from 'lucide-react'
import { priceCombo, type FairRow } from '@/lib/sports-desk/fair/board'
import { cents, fixed, money, pct, signedPct } from '../sports-desk/format'
import { PriceLine } from './Picks'

/** The right-hand slip: legs picked from anywhere on the page, priced together. Paper only; nothing here reaches Kalshi. */
export function ComboSlip({ legs, stake, onStake, onRemove, onClear }: { legs: FairRow[]; stake: number; onStake: (stake: number) => void; onRemove: (id: string) => void; onClear: () => void }) {
  const combo = useMemo(() => legs.length ? priceCombo(legs) : null, [legs])
  const duplicate = useMemo(() => {
    const seen = new Set<string>()
    return legs.some(leg => { const key = `${leg.league}:${leg.eventId}`; if (seen.has(key)) return true; seen.add(key); return false })
  }, [legs])
  const contracts = combo && combo.unit > 0 ? Math.floor(stake / combo.unit) : 0
  return <aside className="kpa-slip" aria-label="Combo builder and slip">
    <header>
      <strong>COMBO BUILDER &amp; SLIP</strong>
      {legs.length ? <button type="button" className="kpa-btn kpa-mini is-ghost" onClick={onClear}><Trash2 size={11} aria-hidden/> Clear</button> : null}
    </header>
    {!legs.length ? <p className="kpa-note">Add a single, a trending pick or a whole combo with the + buttons. Legs from different matchups are priced as independent.</p> : <>
      <ul className="kpa-slip-legs">
        {legs.map(leg => <li key={leg.id}>
          <div><span className="kpa-tag">{leg.leagueLabel}</span> <b>{leg.market}</b><br/><small className="kpa-dim">{leg.event}</small></div>
          <PriceLine row={leg}/>
          <button type="button" className="kpa-btn kpa-mini is-ghost" onClick={() => onRemove(leg.id)} aria-label={`Remove ${leg.market}`}><X size={11} aria-hidden/></button>
        </li>)}
      </ul>
      {duplicate ? <div className="kpa-warn"><TriangleAlert size={13} aria-hidden/> Two legs are on the same matchup. They are not independent, so the combined probability below is off.</div> : null}
      {combo ? <div className="kpa-slip-sum">
        <span>Model probability <b>{pct(combo.modelP)}</b></span>
        <span>Model fair price <b>{combo.fair}¢</b></span>
        <span>Kalshi price <b>{cents(combo.price)}</b></span>
        <span>With fee <b>{cents(combo.unit)}</b></span>
        <span>Edge <b className={combo.edge >= 0 ? 'kpa-up' : 'kpa-down'}>{combo.edge >= 0 ? '+' : ''}{(combo.edge * 100).toFixed(1)} pts</b></span>
        <span>+EV <b className={combo.ev >= 0 ? 'kpa-up' : 'kpa-down'}>{signedPct(combo.ev)}</b></span>
        <span>Payout <b>{fixed(combo.payout, 2)}x</b></span>
        <label>Stake <input type="number" min={0} step={5} value={stake} onChange={event => onStake(Math.max(0, Number(event.target.value) || 0))}/></label>
        <span>Contracts <b>{contracts}</b></span>
        <span>Returns if all win <b>{money(contracts)}</b></span>
        <span>Expected profit <b className={combo.ev >= 0 ? 'kpa-up' : 'kpa-down'}>{money(contracts * combo.modelP - contracts * combo.unit)}</b></span>
      </div> : null}
      <p className="kpa-note">Paper only: this page reads Kalshi and never places, changes or cancels an order.</p>
    </>}
  </aside>
}
