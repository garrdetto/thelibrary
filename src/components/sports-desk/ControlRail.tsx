import { LoaderCircle, Zap } from 'lucide-react'
import { SPORT_GROUPS } from '@/lib/sports-desk/fair/leagues'
import { SPORTS, SPORT_IDS } from '@/lib/sports-desk/sports'
import type { ComboRequest, Objective, SportId, StateMode } from '@/lib/sports-desk/types'
import { count, money, pct } from './format'
import { MORE_LEAGUES } from './MoreBoards'

export interface SportCounts { open: number; live: number; volume: number }

interface Props {
  request: ComboRequest
  counts: Record<SportId, SportCounts>
  eligible: number
  running: boolean
  progress: number
  note: string | null
  onChange: (next: Partial<ComboRequest>) => void
  onGenerate: () => void
  more: string | null
  onMore: (league: string) => void
}

const MODES: { id: StateMode; label: string }[] = [
  { id: 'live', label: 'LIVE IN-PLAY' },
  { id: 'pre', label: 'PRE-MATCH' },
  { id: 'hybrid', label: 'HYBRID' },
]
const OBJECTIVES: { id: Objective; label: string; hint: string }[] = [
  { id: 'sharpe', label: 'Max Sharpe', hint: 'Edge divided by the standard deviation of the return' },
  { id: 'ev', label: 'Max net EV', hint: 'Highest expected return per dollar after fees' },
  { id: 'anchor', label: 'High-probability anchor', hint: 'Favours the combined win probability, then edge' },
]

function Slider({ label, value, min, max, step, format, onChange, id }: { label: string; value: number; min: number; max: number; step: number; format?: (value: number) => string; onChange: (value: number) => void; id: string }) {
  return <div className="sdk-slider">
    <div className="sdk-slider-top">
      <label htmlFor={id}>{label}</label>
      <input type="number" aria-label={`${label} value`} value={format ? Number((value * 100).toFixed(1)) : value} min={format ? min * 100 : min} max={format ? max * 100 : max} step={format ? step * 100 : step}
        onChange={event => {
          const raw = Number(event.target.value)
          if (!Number.isFinite(raw)) return
          const next = format ? raw / 100 : raw
          onChange(Math.min(max, Math.max(min, next)))
        }}/>
    </div>
    <input id={id} type="range" min={min} max={max} step={step} value={value} onChange={event => onChange(Number(event.target.value))} aria-valuetext={format ? format(value) : String(value)}/>
  </div>
}

const PAYOUT_LOW = 1.01
const PAYOUT_HIGH = 5
const PRESETS: { label: string; min: number; max: number }[] = [
  { label: '1.05–1.4x', min: 1.05, max: 1.4 },
  { label: '1.4–2x', min: 1.4, max: 2 },
  { label: '2–4x', min: 2, max: 4 },
  { label: '4–10x', min: 4, max: 10 },
]
const LEG_CHOICES = [0, 2, 3, 4, 5, 6]

const round2 = (value: number) => Math.round(value * 100) / 100

/** Payout range per slip, in decimal odds after the fee: two boxes, a two-handle slider (1.01x to 5x; the boxes go to 50x) and presets. */
function PayoutRange({ low, high, onChange }: { low: number; high: number; onChange: (low: number, high: number) => void }) {
  const place = (value: number) => (Math.min(Math.max(value, PAYOUT_LOW), PAYOUT_HIGH) - PAYOUT_LOW) / (PAYOUT_HIGH - PAYOUT_LOW) * 100
  const setLow = (value: number) => { if (Number.isFinite(value)) onChange(round2(Math.min(Math.max(value, PAYOUT_LOW), high - 0.01)), high) }
  const setHigh = (value: number) => { if (Number.isFinite(value)) onChange(low, round2(Math.max(Math.min(value, 50), low + 0.01))) }
  return <div className="sdk-slider">
    <div className="sdk-slider-top">
      <span id="sdk-payout-label">Payout per combo</span>
      <span className="sdk-x">
        <input type="number" aria-label="Lowest payout per combo, times the stake" value={low} min={PAYOUT_LOW} max={49.99} step={0.01} onChange={event => setLow(Number(event.target.value))}/>x
        {' – '}
        <input type="number" aria-label="Highest payout per combo, times the stake" value={high} min={1.02} max={50} step={0.01} onChange={event => setHigh(Number(event.target.value))}/>x
      </span>
    </div>
    <div className="sdk-dual">
      <div className="sdk-dual-track"/>
      <div className="sdk-dual-fill" style={{ left: `${place(low)}%`, width: `${Math.max(place(high) - place(low), 0)}%` }}/>
      <input type="range" min={PAYOUT_LOW} max={PAYOUT_HIGH} step={0.01} value={Math.min(low, PAYOUT_HIGH)} aria-labelledby="sdk-payout-label" aria-valuetext={`from ${low.toFixed(2)}x`} onChange={event => setLow(Number(event.target.value))}/>
      <input type="range" min={PAYOUT_LOW} max={PAYOUT_HIGH} step={0.01} value={Math.min(high, PAYOUT_HIGH)} aria-labelledby="sdk-payout-label" aria-valuetext={`to ${high.toFixed(2)}x`} onChange={event => setHigh(Number(event.target.value))}/>
    </div>
    <div className="sdk-presets" role="group" aria-label="Payout presets">
      {PRESETS.map(preset => <button key={preset.label} type="button" aria-pressed={low === preset.min && high === preset.max} onClick={() => onChange(preset.min, preset.max)}>{preset.label}</button>)}
    </div>
    <p className="sdk-note">Every combo must pay {low.toFixed(2)}x to {high.toFixed(2)}x: a $100 stake returns {money(100 * low)} to {money(100 * high)} if every leg wins, after the fee.</p>
  </div>
}

export function ControlRail({ request, counts, eligible, running, progress, note, onChange, onGenerate, more, onMore }: Props) {
  const toggle = (sport: SportId) => onChange({ sports: request.sports.includes(sport) ? request.sports.filter(item => item !== sport) : [...request.sports, sport] })
  return <aside className="sdk-rail" aria-label="Combo parameters">
    <section>
      <h3>Sports</h3>
      <div className="sdk-sports">
        {SPORT_IDS.map(sport => <label key={sport} className="sdk-sport" title={SPORTS[sport].label}>
          <input type="checkbox" checked={request.sports.includes(sport)} onChange={() => toggle(sport)}/>
          <b>{sport}</b>
          <span className="sdk-dim sdk-sport-open">{counts[sport].open} open</span>
          {counts[sport].live ? <span className="sdk-badge is-live">{counts[sport].live} live</span> : null}
          <span className="sdk-badge" title="Contracts traded on the open markets">{count(counts[sport].volume / 1000)}k</span>
        </label>)}
      </div>
    </section>
    <section>
      <h3>More sports</h3>
      <p className="sdk-note" style={{ marginBottom: 8 }}>Tennis, soccer and more: Kalshi prices with the Pro Analyzer's chance and ESPN scores. They are not in the combo solver.</p>
      <div className="sdk-more-sports">
        {SPORT_GROUPS.map(group => {
          const leagues = MORE_LEAGUES.filter(league => league.group === group)
          return leagues.length ? <div key={group} className="sdk-more-group">
            <span className="sdk-more-label">{group}</span>
            <div className="sdk-more-chips">{leagues.map(league => <button key={league.key} type="button" aria-pressed={more === league.key} title={league.label} onClick={() => onMore(league.key)}>{league.short}</button>)}</div>
          </div> : null
        })}
      </div>
    </section>
    <section>
      <h3>Market state</h3>
      <div className="sdk-mode" role="group" aria-label="Market state">
        {MODES.map(mode => <button key={mode.id} type="button" className={mode.id === 'live' ? 'is-live' : undefined} aria-pressed={request.mode === mode.id} onClick={() => onChange({ mode: mode.id })}>{mode.label}</button>)}
      </div>
    </section>
    <section style={{ display: 'grid', gap: 12 }}>
      <h3>Combos</h3>
      <Slider id="sdk-n" label="Number of combos" value={request.count} min={1} max={25} step={1} onChange={value => onChange({ count: Math.round(value) })}/>
      <PayoutRange low={request.payoutMin} high={request.payoutMax} onChange={(low, high) => onChange({ payoutMin: low, payoutMax: high })}/>
      <div className="sdk-slider">
        <div className="sdk-slider-top"><span id="sdk-legs-label">Legs per combo</span></div>
        <div className="sdk-seg sdk-legs-seg" role="group" aria-labelledby="sdk-legs-label">
          {LEG_CHOICES.map(choice => <button key={choice} type="button" aria-pressed={request.legs === choice} title={choice ? `Exactly ${choice} legs` : 'Any number of legs from 2 to 6 that fits the payout range'} onClick={() => onChange({ legs: choice })}>{choice || 'Auto'}</button>)}
        </div>
      </div>
    </section>
    <details className="sdk-more">
      <summary>More filters</summary>
      <div style={{ display: 'grid', gap: 10, marginTop: 10 }}>
        <Slider id="sdk-floor" label="Leg win probability floor, %" value={request.legFloor} min={0.5} max={0.95} step={0.01} format={value => pct(value, 0)} onChange={value => onChange({ legFloor: value })}/>
        <Slider id="sdk-edge" label="Minimum net edge per leg, %" value={request.minEdge} min={0} max={0.15} step={0.005} format={value => pct(value, 1)} onChange={value => onChange({ minEdge: value })}/>
        <Slider id="sdk-cap" label="Exposure cap per leg, %" value={request.exposureCap} min={0.1} max={1} step={0.05} format={value => pct(value, 0)} onChange={value => onChange({ exposureCap: value })}/>
        <div>
          <p className="sdk-label">Rank combos by</p>
          <div className="sdk-sports" role="radiogroup" aria-label="Optimization objective">
            {OBJECTIVES.map(item => <label key={item.id} className="sdk-sport" title={item.hint}>
              <input type="radio" name="sdk-objective" checked={request.objective === item.id} onChange={() => onChange({ objective: item.id })}/>
              <span>{item.label}</span>
            </label>)}
          </div>
        </div>
      </div>
    </details>
    <section style={{ display: 'grid', gap: 8 }}>
      <button type="button" className="sdk-btn is-primary sdk-cta" onClick={onGenerate} disabled={running}>
        {running ? <LoaderCircle size={14} className="spin" aria-hidden/> : <Zap size={14} aria-hidden/>} Generate quant combos
      </button>
      <div className="sdk-progress" aria-hidden><span style={{ width: `${Math.round(progress * 100)}%` }}/></div>
      <p className="sdk-note" role="status">{running ? `Solving and running ${count(request.trials)} trials per slip… ${Math.round(progress * 100)}%` : `${eligible} matchups have a leg that passes the filters right now. Press G to generate.`}</p>
      {note ? <p className="sdk-note sdk-amber">{note}</p> : null}
    </section>
  </aside>
}
