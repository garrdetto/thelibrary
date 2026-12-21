import { Microscope, RefreshCcw, Send, TriangleAlert } from 'lucide-react'
import type { Combo, Matchup } from '@/lib/sports-desk/types'
import { cents, fixed, money, pct, signedPct } from './format'
import { legClock, StateTag } from './LegStatus'
import type { DeskCombosView } from './views'

interface Props {
  combo: Combo
  matchups: Map<string, Matchup>
  now: number
  staged: boolean
  swapping: boolean
  onStage: () => void
  onSwap: () => void
  onAudit: (matchupId?: string) => void
  show: Record<DeskCombosView, boolean>
}

export function ComboCard({ combo, matchups, now, staged, swapping, onStage, onSwap, onAudit, show }: Props) {
  const { stats } = combo
  const position = (value: number) => `${Math.min(100, Math.max(0, value * 100 / Math.max(stats.bandHigh * 1.25, stats.marketProb * 1.25, 0.05)))}%`
  return <article className={`sdk-card${staged ? ' is-staged' : ''}`} aria-label={`Combo ${combo.rank}`}>
    <div className="sdk-card-top">
      <span className="sdk-rank">#{combo.rank}</span>
      <span className="sdk-score" title="Objective score used to rank this slip">SCORE {fixed(combo.score, 3)}</span>
      <span className={`sdk-edge ${stats.edge >= 0 ? 'is-up' : 'is-down'}`} title="Net expected value per dollar after the fee">{signedPct(stats.edge)} EV</span>
    </div>
    {show.stats ? <div className="sdk-stats">
      <div className="sdk-stat"><small>Model prob</small><strong>{pct(stats.modelProb)}</strong></div>
      <div className="sdk-stat"><small>Kalshi VWAP</small><strong>{pct(stats.marketProb)}</strong></div>
      <div className="sdk-stat"><small>Payout</small><strong>{fixed(stats.payout, 2)}x</strong></div>
      <div className="sdk-stat"><small>Kelly stake</small><strong>{money(stats.stake)}</strong></div>
      <div className="sdk-stat" title="Mean return divided by its variance across the trials"><small>Edge/var</small><strong>{fixed(stats.edgeToVariance, 3)}</strong></div>
      <div className="sdk-stat"><small>Cost / ct</small><strong>{cents(stats.costPerContract)}</strong></div>
    </div> : null}
    {show.band ? <div title={`90% band of the combined model probability over ${stats.trials.toLocaleString('en-US')} trials: ${pct(stats.bandLow)} to ${pct(stats.bandHigh)}. Amber is the market price.`}>
      <div className="sdk-bar">
        <i style={{ left: position(stats.bandLow), width: `calc(${position(stats.bandHigh)} - ${position(stats.bandLow)})` }}/>
        <b style={{ left: position(stats.modelProb) }}/>
        <em style={{ left: position(stats.marketProb) }}/>
      </div>
      <p className="sdk-note" style={{ marginTop: 4 }}>90% band {pct(stats.bandLow)} – {pct(stats.bandHigh)} · {(stats.winShare * 100).toFixed(1)}% of {stats.trials.toLocaleString('en-US')} trials won</p>
    </div> : null}
    <div className="sdk-legs">
      {combo.legs.map(leg => {
        const matchup = matchups.get(leg.matchupId)
        return <button type="button" key={leg.id} className="sdk-leg" onClick={() => onAudit(leg.matchupId)} title="Open the L5 forensic audit for this matchup">
          <span className="sdk-leg-tags"><span className="sdk-sport-tag">{leg.sport}</span><StateTag matchup={matchup}/></span>
          <span className="sdk-leg-label" title={leg.label}>{leg.label}{leg.injuryFlag ? <span className="sdk-inj" title="A key player is out or questionable"> <TriangleAlert size={11} aria-label="Injury alert"/></span> : null}{show.clock ? <><br/><small>{legClock(matchup, now)}</small></> : null}</span>
          <span className="sdk-leg-num"><small>P</small> {pct(leg.prob.p)}<br/><small>{signedPct(leg.edge)}</small></span>
          <span className="sdk-leg-num"><small>B/A</small> {cents(leg.bestBid)}/{cents(leg.bestAsk)}{show.legOdds ? <><br/><small title="Kalshi's ask read as a chance, and its payout per dollar">{pct(leg.bestAsk, 0)} · {leg.bestAsk > 0 ? `${fixed(1 / leg.bestAsk, 2)}x` : '—'}</small></> : null}</span>
        </button>
      })}
    </div>
    <div className="sdk-actions">
      <button type="button" className="sdk-btn is-primary sdk-mini sdk-stage-btn" onClick={onStage} disabled={staged}><Send size={11} aria-hidden/> {staged ? 'Staged' : 'Stage to execution tray'}</button>
      <button type="button" className="sdk-btn sdk-mini" onClick={onSwap} disabled={swapping}><RefreshCcw size={11} className={swapping ? 'spin' : undefined} aria-hidden/> Swap weakest leg</button>
      <button type="button" className="sdk-btn sdk-mini" onClick={() => onAudit()}><Microscope size={11} aria-hidden/> Open L5 forensic audit</button>
    </div>
  </article>
}
