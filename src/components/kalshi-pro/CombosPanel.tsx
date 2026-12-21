import { Plus, Sparkles, Star, Zap } from 'lucide-react'
import type { ComboFilter, FairRow, SmartCombo } from '@/lib/sports-desk/fair/board'
import { chance, implied, payout, points, price } from './ui'
import type { CombosView } from './views'

const PRESETS: { label: string; min: number; max: number }[] = [{ label: 'Safer 1.2–2x', min: 1.2, max: 2 }, { label: 'Balanced 1.5–4x', min: 1.5, max: 4 }, { label: 'Long 3–10x', min: 3, max: 10 }]

/**
 * The Combos tab: build a combo from the suggested picks or the scan's +EV contracts in one tap, or take one of the analyzer's smart combos
 * (legs from different matchups, each +EV, inside a payout range).
 */
export function CombosPanel({ combos, filter, onFilter, onLoad, suggested, flagged, show }: { combos: SmartCombo[]; filter: ComboFilter; onFilter: (next: Partial<ComboFilter>) => void; onLoad: (legs: FairRow[]) => void; suggested: FairRow[]; flagged: FairRow[]; show: Record<CombosView, boolean> }) {
  return <div className="kpa-combos-tab">
    {show.quick ? <section className="kpa-combo-quick">
      <button type="button" className="kpa-quick" disabled={suggested.length < 2} onClick={() => onLoad(suggested.slice(0, filter.maxLegs))}>
        <Star size={16} aria-hidden/><span><b>Combo from Suggested</b><small>{suggested.length >= 2 ? `Top ${Math.min(suggested.length, filter.maxLegs)} suggested picks, one per matchup` : 'Needs two suggested picks'}</small></span>
      </button>
      <button type="button" className="kpa-quick" disabled={flagged.length < 2} onClick={() => onLoad(flagged.slice(0, filter.maxLegs))}>
        <Zap size={16} aria-hidden/><span><b>Combo from +EV odds</b><small>{flagged.length >= 2 ? `Best ${Math.min(flagged.length, filter.maxLegs)} underestimated contracts by EV` : 'Needs two flagged contracts'}</small></span>
      </button>
    </section> : null}
    <section className="kpa-combo-controls">
      <div className="kpa-seg" role="group" aria-label="Payout range">
        {PRESETS.map(preset => <button key={preset.label} type="button" aria-pressed={filter.payoutMin === preset.min && filter.payoutMax === preset.max} onClick={() => onFilter({ payoutMin: preset.min, payoutMax: preset.max })}>{preset.label}</button>)}
      </div>
      <label>Legs up to
        <select value={filter.maxLegs} onChange={event => onFilter({ maxLegs: Number(event.target.value) })}>{[2, 3, 4, 5].map(value => <option key={value} value={value}>{value}</option>)}</select>
      </label>
      <label>Payout <input type="number" min={1.01} max={50} step={0.05} value={filter.payoutMin} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) onFilter({ payoutMin: Math.min(Math.max(value, 1.01), filter.payoutMax - 0.01) }) }} aria-label="Lowest payout"/>x to <input type="number" min={1.02} max={50} step={0.05} value={filter.payoutMax} onChange={event => { const value = Number(event.target.value); if (Number.isFinite(value)) onFilter({ payoutMax: Math.max(Math.min(value, 50), filter.payoutMin + 0.01) }) }} aria-label="Highest payout"/>x</label>
      <label>Show <input type="number" min={1} max={20} value={filter.count} onChange={event => onFilter({ count: Math.min(20, Math.max(1, Math.round(Number(event.target.value) || 1))) })} aria-label="Number of combos"/></label>
    </section>
    {!combos.length ? <p className="kpa-empty">No combo of +EV legs from different matchups pays inside that range right now. Widen the payout range, allow more legs or lower the minimum edge.</p> : <div className="kpa-combo-grid">
      {combos.map((combo, index) => <article key={combo.id} className="kpa-combo-card">
        <header>
          <Sparkles size={14} aria-hidden/>
          <strong>Combo {index + 1}</strong>
          <span className="kpa-faint">{combo.legs.length} legs</span>
          <span className="kpa-spacer"/>
          <b className="kpa-payout">{combo.payout.toFixed(2)}x</b>
        </header>
        <ul>
          {combo.legs.map(leg => <li key={leg.id}>
            <span><span className="kpa-combo-leg-name"><span className="kpa-league">{leg.leagueLabel}</span> <b title={leg.market}>{leg.market}</b></span><small title={leg.event}>{leg.event}</small>{show.legOdds ? <small className="kpa-combo-leg-odds">Kalshi {implied(leg.ask)} · model {chance(leg.modelP)}</small> : null}</span>
            <span className="kpa-combo-leg-price">{price(leg.ask)}{show.legOdds ? <small className="kpa-faint">{payout(leg.ask)}</small> : null}<small className={leg.edge >= 0 ? 'kpa-up' : 'kpa-down'}>{points(leg.edge)}</small></span>
          </li>)}
        </ul>
        <footer>
          <span>Kalshi {price(combo.price)} ({implied(combo.price)}) · model {chance(combo.modelP)}</span>
          <span className={combo.ev >= 0 ? 'kpa-up' : 'kpa-down'}>EV {(combo.ev * 100).toFixed(1)}%</span>
          <button type="button" className="kpa-btn is-accent" onClick={() => onLoad(combo.legs)}><Plus size={13} aria-hidden/> Load</button>
        </footer>
      </article>)}
    </div>}
    {show.note ? <p className="kpa-note">A combo here is a set of separate Kalshi contracts priced together: its price is the product of the legs’ asks, and the model treats legs from different matchups as independent. Odds are Kalshi’s payout per dollar (1 ÷ price).</p> : null}
  </div>
}
