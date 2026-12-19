import { LoaderCircle, Zap } from 'lucide-react'
import { SPORTS, SPORT_IDS } from '@/lib/sports-desk/sports'
import type { ComboRequest, Objective, SportId, StateMode } from '@/lib/sports-desk/types'
import { count, pct } from './format'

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

function DualSlider({ low, high, onChange }: { low: number; high: number; onChange: (low: number, high: number) => void }) {
  const left = low / 0.9 * 100
  const right = high / 0.9 * 100
  return <div className="sdk-slider">
    <div className="sdk-slider-top">
      <span id="sdk-band-label">Combined win probability band</span>
      <span>
        <input type="number" aria-label="Lowest combined probability, percent" value={Math.round(low * 100)} min={1} max={89} onChange={event => onChange(Math.min(Number(event.target.value) / 100, high - 0.01), high)}/>
        {' – '}
        <input type="number" aria-label="Highest combined probability, percent" value={Math.round(high * 100)} min={2} max={90} onChange={event => onChange(low, Math.max(Number(event.target.value) / 100, low + 0.01))}/>
      </span>
    </div>
    <div className="sdk-dual">
      <div className="sdk-dual-track"/>
      <div className="sdk-dual-fill" style={{ left: `${left}%`, width: `${Math.max(right - left, 0)}%` }}/>
      <input type="range" min={0.01} max={0.9} step={0.01} value={low} aria-labelledby="sdk-band-label" aria-valuetext={`from ${pct(low, 0)}`} onChange={event => onChange(Math.min(Number(event.target.value), high - 0.01), high)}/>
      <input type="range" min={0.01} max={0.9} step={0.01} value={high} aria-labelledby="sdk-band-label" aria-valuetext={`to ${pct(high, 0)}`} onChange={event => onChange(low, Math.max(Number(event.target.value), low + 0.01))}/>
    </div>
  </div>
}

export function ControlRail({ request, counts, eligible, running, progress, note, onChange, onGenerate }: Props) {
  const toggle = (sport: SportId) => onChange({ sports: request.sports.includes(sport) ? request.sports.filter(item => item !== sport) : [...request.sports, sport] })
  return <aside className="sdk-rail" aria-label="Combo parameters">
    <section>
      <h3>Sports</h3>
      <div className="sdk-sports">
        {SPORT_IDS.map(sport => <label key={sport} className="sdk-sport" title={SPORTS[sport].label}>
          <input type="checkbox" checked={request.sports.includes(sport)} onChange={() => toggle(sport)}/>
          <b>{sport}</b>
          <span className="sdk-dim">{counts[sport].open} open</span>
          {counts[sport].live ? <span className="sdk-badge is-live">{counts[sport].live} live</span> : null}
          <span className="sdk-badge" title="Contracts traded on the open markets">{count(counts[sport].volume / 1000)}k</span>
        </label>)}
      </div>
    </section>
    <section>
      <h3>Market state</h3>
      <div className="sdk-mode" role="group" aria-label="Market state">
        {MODES.map(mode => <button key={mode.id} type="button" className={mode.id === 'live' ? 'is-live' : undefined} aria-pressed={request.mode === mode.id} onClick={() => onChange({ mode: mode.id })}>{mode.label}</button>)}
      </div>
    </section>
    <section style={{ display: 'grid', gap: 10 }}>
      <h3>Portfolio</h3>
      <Slider id="sdk-n" label="Combo count (N)" value={request.count} min={1} max={25} step={1} onChange={value => onChange({ count: Math.round(value) })}/>
      <Slider id="sdk-k" label="Legs per combo (K)" value={request.legs} min={2} max={6} step={1} onChange={value => onChange({ legs: Math.round(value) })}/>
      <Slider id="sdk-floor" label="Leg win probability floor, %" value={request.legFloor} min={0.55} max={0.9} step={0.01} format={value => pct(value, 0)} onChange={value => onChange({ legFloor: value })}/>
      <DualSlider low={request.comboMin} high={request.comboMax} onChange={(low, high) => onChange({ comboMin: low, comboMax: high })}/>
      <Slider id="sdk-edge" label="Minimum net edge per leg, %" value={request.minEdge} min={0.015} max={0.15} step={0.005} format={value => pct(value, 1)} onChange={value => onChange({ minEdge: value })}/>
      <Slider id="sdk-cap" label="Exposure cap per leg, %" value={request.exposureCap} min={0.1} max={1} step={0.05} format={value => pct(value, 0)} onChange={value => onChange({ exposureCap: value })}/>
    </section>
    <section>
      <h3>Objective</h3>
      <div className="sdk-sports" role="radiogroup" aria-label="Optimization objective">
        {OBJECTIVES.map(item => <label key={item.id} className="sdk-sport" title={item.hint}>
          <input type="radio" name="sdk-objective" checked={request.objective === item.id} onChange={() => onChange({ objective: item.id })}/>
          <span>{item.label}</span>
        </label>)}
      </div>
    </section>
    <section style={{ display: 'grid', gap: 8 }}>
      <button type="button" className="sdk-btn is-primary sdk-cta" onClick={onGenerate} disabled={running}>
        {running ? <LoaderCircle size={14} className="spin" aria-hidden/> : <Zap size={14} aria-hidden/>} GENERATE QUANT COMBOS
      </button>
      <div className="sdk-progress" aria-hidden><span style={{ width: `${Math.round(progress * 100)}%` }}/></div>
      <p className="sdk-note" role="status">{running ? `Solving and running ${count(request.trials)} trials per slip… ${Math.round(progress * 100)}%` : `${eligible} legs pass the filters right now. Press G to generate.`}</p>
      {note ? <p className="sdk-note sdk-amber">{note}</p> : null}
    </section>
  </aside>
}
