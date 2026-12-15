import { useCallback, useEffect, useMemo, useState } from 'react'
import type { ReactNode } from 'react'
import { Download, LoaderCircle, RotateCcw, Upload, Wand2 } from 'lucide-react'
import { NumberInput } from './NumberInput'
import {
  GATES, ICON_SETS, LIGHTS, QUARRY_SKILLS, SKINS, TOOLS, UI_COLORS, WORK, WORLD_COLORS, XP_SOURCES,
  defaultQuarryTuning, normalizeQuarryTuning, xpForLevel,
} from '../../lib/quarry-tuning'
import type { QuarryTuning, SkillId } from '../../lib/quarry-tuning'
import { PRODUCTS, UNITS } from '../../lib/quarry-plant'
import type { ProductId } from '../../lib/quarry-plant'

const ENDPOINT = '/api/quarry'
const TABS = [
  { id: 'xp', label: 'XP & levels' },
  { id: 'unlocks', label: 'Unlocks' },
  { id: 'gear', label: 'Equipment & skins' },
  { id: 'work', label: 'Work rates' },
  { id: 'economy', label: 'Plant economy' },
  { id: 'world', label: 'World & lights' },
  { id: 'theme', label: 'Page & icons' },
  { id: 'backup', label: 'Backup' },
] as const
type Tab = (typeof TABS)[number]['id']
type Section = Exclude<keyof QuarryTuning, 'v'>

const SECTION_OF: Record<Tab, Section[]> = {
  xp: ['xp'], unlocks: ['gates'], gear: ['tools', 'skins'], work: ['work'], economy: ['economy'], world: ['world', 'lights'], theme: ['ui'], backup: [],
}
const MILESTONES = [5, 10, 20, 30, 40, 50, 60, 70, 80, 90, 99]
const skillName = (id: SkillId) => QUARRY_SKILLS.find(s => s.id === id)?.name ?? id
const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b)
const round = (v: number, places = 2) => Math.round(v * 10 ** places) / 10 ** places
const hours = (xp: number, perHour: number) => perHour > 0 ? xp / perHour : Infinity
const formatHours = (h: number) => !Number.isFinite(h) ? '—' : h < 1 ? `${Math.round(h * 60)} min` : h < 48 ? `${round(h, 1)} h` : `${Math.round(h)} h`
const short = (n: number) => n >= 1e6 ? `${round(n / 1e6, 1)}M` : n >= 1e3 ? `${round(n / 1e3, 1)}k` : String(Math.round(n))

function issuesOf(draft: QuarryTuning) {
  const parsed = normalizeQuarryTuning(draft)
  return parsed.success ? [] : [...new Set(parsed.error.issues.map(issue => issue.message))]
}

function Field({ label, hint, def, value, children, onReset }: { label: string; hint?: string; def?: string; value?: string; children: ReactNode; onReset?: () => void }) {
  const changed = def !== undefined && value !== undefined && def !== value
  return <label className={`qs-field${changed ? ' is-changed' : ''}`}>
    <span className="qs-label">{label}{changed && onReset && <button type="button" className="qs-reset" onClick={event => { event.preventDefault(); onReset() }} title={`Back to ${def}`} aria-label={`Reset ${label} to ${def}`}>↺</button>}</span>
    {children}
    {(hint || changed) && <small>{hint}{changed ? `${hint ? ' · ' : ''}default ${def}` : ''}</small>}
  </label>
}

function SkillSelect({ value, onChange, label }: { value: SkillId; onChange: (value: SkillId) => void; label: string }) {
  return <select className="adm-input" value={value} onChange={event => onChange(event.target.value as SkillId)} aria-label={label}>
    {QUARRY_SKILLS.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
  </select>
}

function CurveChart({ tuning }: { tuning: QuarryTuning }) {
  const W = 560, H = 180, P = 30
  const max = Math.max(xpForLevel(tuning, 99), xpForLevel(defaultQuarryTuning, 99))
  const path = (t: QuarryTuning) => Array.from({ length: 99 }, (_, i) => {
    const x = P + (i / 98) * (W - P - 8), y = H - P - (xpForLevel(t, i + 1) / max) * (H - P - 10)
    return `${i ? 'L' : 'M'}${x.toFixed(1)} ${y.toFixed(1)}`
  }).join(' ')
  return <svg className="qs-chart" viewBox={`0 0 ${W} ${H}`} role="img" aria-label="XP needed for each level, yours against the built-in curve">
    <line x1={P} y1={H - P} x2={W - 8} y2={H - P} className="qs-axis"/>
    <line x1={P} y1={10} x2={P} y2={H - P} className="qs-axis"/>
    {[1, 25, 50, 75, 99].map(l => <text key={l} x={P + ((l - 1) / 98) * (W - P - 8)} y={H - 12} className="qs-tick" textAnchor="middle">{l}</text>)}
    <text x={P - 4} y={16} className="qs-tick" textAnchor="end">{short(max)}</text>
    <path d={path(defaultQuarryTuning)} className="qs-line-default"/>
    <path d={path(tuning)} className="qs-line"/>
  </svg>
}

/** Admin console → Module settings → Quarry Works → Settings: every number and colour the owner can tune. */
export default function QuarrySettings() {
  const [saved, setSaved] = useState<QuarryTuning | null>(null)
  const [draft, setDraft] = useState<QuarryTuning | null>(null)
  const [tab, setTab] = useState<Tab>('xp')
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [perHour, setPerHour] = useState(4000)
  const [spread, setSpread] = useState(1.5)
  const [importText, setImportText] = useState('')

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const response = await fetch(`${ENDPOINT}?action=tuning`, { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) throw new Error()
      const body = await response.json() as { tuning: QuarryTuning }
      setSaved(body.tuning); setDraft(structuredClone(body.tuning))
    } catch {
      setLoadError('The Quarry Works settings could not be loaded.')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const issues = useMemo(() => draft ? issuesOf(draft) : [], [draft])
  const changedSections = useMemo(() => {
    if (!draft || !saved) return new Set<Section>()
    return new Set((Object.keys(draft) as (keyof QuarryTuning)[]).filter(k => k !== 'v' && !same(draft[k], saved[k])) as Section[])
  }, [draft, saved])
  const customSections = useMemo(() => {
    if (!saved) return new Set<Section>()
    return new Set((Object.keys(saved) as (keyof QuarryTuning)[]).filter(k => k !== 'v' && !same(saved[k], defaultQuarryTuning[k])) as Section[])
  }, [saved])

  const post = async (body: unknown, done: string) => {
    setBusy(true); setStatus('')
    try {
      const response = await fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => ({})) as { tuning?: QuarryTuning; error?: string }
      if (!response.ok || !result.tuning) throw new Error(result.error || 'The settings could not be saved.')
      setSaved(result.tuning); setDraft(structuredClone(result.tuning)); setStatus(done)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'The settings could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  if (loadError) return <div><p className="adm-error" role="alert">{loadError}</p><button type="button" className="adm-btn" onClick={() => void load()}>Try again</button></div>
  if (!draft || !saved) return <p className="race-loading" role="status"><LoaderCircle className="spin" size={18}/> Loading the Quarry Works settings…</p>

  const d = defaultQuarryTuning
  const edit = (change: (t: QuarryTuning) => void) => { setDraft(current => { if (!current) return current; const next = structuredClone(current); change(next); return next }); setStatus('') }
  const resetSections = (sections: Section[]) => edit(t => { for (const s of sections) (t as Record<Section, unknown>)[s] = structuredClone(d[s]) })
  const num = (value: number, onChange: (v: number) => void, opts: { min?: number; max?: number; step?: number; integer?: boolean; label: string }) =>
    <NumberInput className="adm-input" value={value} min={opts.min} max={opts.max} step={opts.step} integer={opts.integer} onChange={onChange} aria-label={opts.label}/>

  const unlockRows = [
    ...GATES.map(g => ({ key: `gate-${g.id}`, what: draft.gates[g.id].needs.length ? `${g.label} (also ${draft.gates[g.id].needs.map(n => `${skillName(n.skill)} ${n.level}`).join(', ')})` : g.label, kind: 'Machine or method', skill: draft.gates[g.id].skill, level: draft.gates[g.id].level })),
    ...TOOLS.map(t => ({ key: `tool-${t.id}`, what: t.label, kind: 'Hand equipment', skill: 'hand' as SkillId, level: draft.tools[t.id].level })),
    ...SKINS.map(s => ({ key: `skin-${s.id}`, what: s.label, kind: 'Vehicle skin', skill: draft.skins[s.id].skill, level: draft.skins[s.id].level })),
    ...UNITS.map(u => ({ key: `unit-${u.id}`, what: u.name, kind: 'Plant unit', skill: 'conv' as SkillId, level: draft.economy.units[u.id].level })),
  ]
  const applySpread = () => edit(t => {
    const scale = (l: number) => l <= 1 ? 1 : Math.max(2, Math.min(99, Math.round(l * spread)))
    for (const g of GATES) { t.gates[g.id].level = scale(t.gates[g.id].level); for (const n of t.gates[g.id].needs) n.level = scale(n.level) }
    for (const tool of TOOLS) if (tool.id !== 'shovel') t.tools[tool.id].level = scale(t.tools[tool.id].level)
    for (const s of SKINS) if (t.skins[s.id].level < 99) t.skins[s.id].level = scale(t.skins[s.id].level)
    for (const u of UNITS) if (u.id !== 'jaw') t.economy.units[u.id].level = scale(t.economy.units[u.id].level)
  })

  const tabBody = () => {
    switch (tab) {
      case 'xp': return <>
        <section className="qs-card">
          <h3>Rates</h3>
          <p className="adm-help">Every XP award is its base amount × the overall rate × the skill's rate × the hands-on or autopilot rate.</p>
          <div className="qs-grid">
            <Field label="Overall XP rate" hint="× every award" def={String(d.xp.global)} value={String(draft.xp.global)} onReset={() => edit(t => { t.xp.global = d.xp.global })}>{num(draft.xp.global, v => edit(t => { t.xp.global = v }), { min: 0, max: 100, step: 0.1, label: 'Overall XP rate' })}</Field>
            <Field label="Hands-on rate" hint="you doing the work" def={String(d.xp.manual)} value={String(draft.xp.manual)} onReset={() => edit(t => { t.xp.manual = d.xp.manual })}>{num(draft.xp.manual, v => edit(t => { t.xp.manual = v }), { min: 0, max: 100, step: 0.5, label: 'Hands-on rate' })}</Field>
            <Field label="Autopilot rate" hint="helpers and automation" def={String(d.xp.auto)} value={String(draft.xp.auto)} onReset={() => edit(t => { t.xp.auto = d.xp.auto })}>{num(draft.xp.auto, v => edit(t => { t.xp.auto = v }), { min: 0, max: 100, step: 0.1, label: 'Autopilot rate' })}</Field>
            <Field label="Daily goal bonus" hint="share of the next level" def={String(d.xp.dailyShare)} value={String(draft.xp.dailyShare)} onReset={() => edit(t => { t.xp.dailyShare = d.xp.dailyShare })}>{num(draft.xp.dailyShare, v => edit(t => { t.xp.dailyShare = v }), { min: 0, max: 5, step: 0.01, label: 'Daily goal bonus share' })}</Field>
            <Field label="Smallest daily bonus" hint="XP" def={String(d.xp.dailyMin)} value={String(draft.xp.dailyMin)} onReset={() => edit(t => { t.xp.dailyMin = d.xp.dailyMin })}>{num(draft.xp.dailyMin, v => edit(t => { t.xp.dailyMin = v }), { min: 0, max: 1e6, step: 10, label: 'Smallest daily bonus' })}</Field>
          </div>
        </section>
        <section className="qs-card">
          <h3>Level curve</h3>
          <p className="adm-help">XP to reach level L = linear × (L − 1) + steepness × (L − 1)<sup>power</sup>. A higher power or steepness spreads the levels further apart.</p>
          <div className="qs-grid">
            <Field label="Linear" def={String(d.xp.curve.linear)} value={String(draft.xp.curve.linear)} onReset={() => edit(t => { t.xp.curve.linear = d.xp.curve.linear })}>{num(draft.xp.curve.linear, v => edit(t => { t.xp.curve.linear = v }), { min: 0, max: 100000, step: 5, label: 'Curve linear part' })}</Field>
            <Field label="Steepness" def={String(d.xp.curve.coef)} value={String(draft.xp.curve.coef)} onReset={() => edit(t => { t.xp.curve.coef = d.xp.curve.coef })}>{num(draft.xp.curve.coef, v => edit(t => { t.xp.curve.coef = v }), { min: 0, max: 1000, step: 0.5, label: 'Curve steepness' })}</Field>
            <Field label="Power" def={String(d.xp.curve.power)} value={String(draft.xp.curve.power)} onReset={() => edit(t => { t.xp.curve.power = d.xp.curve.power })}>{num(draft.xp.curve.power, v => edit(t => { t.xp.curve.power = v }), { min: 1, max: 4, step: 0.01, label: 'Curve power' })}</Field>
            <Field label="Estimate at" hint="XP an hour of hands-on work">{num(perHour, setPerHour, { min: 1, max: 1e6, step: 100, label: 'XP an hour for the estimate' })}</Field>
          </div>
          <CurveChart tuning={draft}/>
          <p className="adm-help qs-legend"><span className="qs-key qs-key-now"/> your curve <span className="qs-key qs-key-def"/> built-in</p>
          <div className="qs-scroll"><table className="qs-table">
            <thead><tr><th>Level</th>{MILESTONES.map(l => <th key={l}>{l}</th>)}</tr></thead>
            <tbody>
              <tr><th>XP</th>{MILESTONES.map(l => <td key={l}>{short(xpForLevel(draft, l))}</td>)}</tr>
              <tr><th>Time</th>{MILESTONES.map(l => <td key={l}>{formatHours(hours(xpForLevel(draft, l), perHour * draft.xp.global))}</td>)}</tr>
              <tr className="qs-dim"><th>Built-in</th>{MILESTONES.map(l => <td key={l}>{formatHours(hours(xpForLevel(d, l), perHour))}</td>)}</tr>
            </tbody>
          </table></div>
        </section>
        <section className="qs-card">
          <h3>Rate per skill</h3>
          <div className="qs-grid qs-grid-tight">
            {QUARRY_SKILLS.map(s => <Field key={s.id} label={s.name} def="1" value={String(draft.xp.skills[s.id])} onReset={() => edit(t => { t.xp.skills[s.id] = 1 })}>{num(draft.xp.skills[s.id], v => edit(t => { t.xp.skills[s.id] = v }), { min: 0, max: 100, step: 0.1, label: `${s.name} XP rate` })}</Field>)}
          </div>
        </section>
        <section className="qs-card">
          <h3>XP for each kind of work</h3>
          <p className="adm-help">Base amounts. What a player actually sees for hands-on work is shown on the right.</p>
          <div className="qs-scroll"><table className="qs-table qs-table-left">
            <thead><tr><th>Work</th><th>Skill</th><th>Base</th><th>Hands-on</th></tr></thead>
            <tbody>{XP_SOURCES.map(src => {
              const v = draft.xp.sources[src.id]
              const shown = src.id === 'sale_cap' ? v : v * draft.xp.global * draft.xp.skills[src.skill] * (src.id.startsWith('helper') || src.id.endsWith('_auto') || src.id.startsWith('truck') || src.id.startsWith('skid') || src.id.startsWith('plant') || src.id === 'sale' ? draft.xp.auto : draft.xp.manual)
              return <tr key={src.id} className={v !== src.value ? 'is-changed' : ''}>
                <td>{src.label} <small>{src.per}</small></td>
                <td>{skillName(src.skill)}</td>
                <td>{num(v, nv => edit(t => { t.xp.sources[src.id] = nv }), { min: 0, max: 1e6, step: 0.1, label: `${src.label} XP` })}</td>
                <td>{round(shown, 2)}{v !== src.value && <button type="button" className="qs-reset" onClick={() => edit(t => { t.xp.sources[src.id] = src.value })} aria-label={`Reset ${src.label}`} title={`Back to ${src.value}`}>↺</button>}</td>
              </tr>
            })}</tbody>
          </table></div>
        </section>
      </>
      case 'unlocks': return <>
        <section className="qs-card">
          <h3><Wand2 size={16}/> Spread unlocks out</h3>
          <p className="adm-help">Multiplies every unlock level below (machines, methods, hand equipment, vehicle skins, plant units) by this factor. Level-1 starting kit stays at level 1 and the level-99 skin stays at 99. You can apply it more than once.</p>
          <div className="qs-row">
            <Field label="Factor">{num(spread, setSpread, { min: 0.25, max: 4, step: 0.05, label: 'Spread factor' })}</Field>
            <button type="button" className="adm-btn" onClick={applySpread}>Apply ×{spread}</button>
          </div>
        </section>
        <section className="qs-card">
          <h3>Machines and methods</h3>
          <p className="adm-help">Each unlock needs its main skill and level plus every skill listed under Also needs, so the skills build on each other: hand digging first, then the skid loader, then bigger machines.</p>
          <div className="qs-scroll"><table className="qs-table qs-table-left">
            <thead><tr><th>Unlock</th><th>Skill</th><th>Level</th><th>Also needs</th><th>Built-in</th></tr></thead>
            <tbody>{GATES.map(g => {
              const v = draft.gates[g.id], built = d.gates[g.id], changed = !same(v, built)
              return <tr key={g.id} className={changed ? 'is-changed' : ''}>
                <td>{g.label}</td>
                <td><SkillSelect value={v.skill} label={`${g.label} skill`} onChange={s => edit(t => { t.gates[g.id].skill = s })}/></td>
                <td>{num(v.level, l => edit(t => { t.gates[g.id].level = l }), { min: 1, max: 99, step: 1, integer: true, label: `${g.label} level` })}</td>
                <td><div className="qs-needs">
                  {v.needs.map((n, i) => <span key={i} className="qs-row">
                    <SkillSelect value={n.skill} label={`${g.label} also needs skill ${i + 1}`} onChange={s => edit(t => { t.gates[g.id].needs[i].skill = s })}/>
                    {num(n.level, l => edit(t => { t.gates[g.id].needs[i].level = l }), { min: 1, max: 99, step: 1, integer: true, label: `${g.label} also needs level ${i + 1}` })}
                    <button type="button" className="adm-btn" onClick={() => edit(t => { t.gates[g.id].needs.splice(i, 1) })} aria-label={`Remove ${skillName(n.skill)} from ${g.label}`}>Remove</button>
                  </span>)}
                  {v.needs.length < 6 && <button type="button" className="adm-btn" onClick={() => edit(t => { t.gates[g.id].needs.push({ skill: 'hand', level: 10 }) })} aria-label={`Add a skill ${g.label} needs`}>Add skill</button>}
                </div></td>
                <td>{[`${skillName(g.skill)} ${g.level}`, ...built.needs.map(n => `${skillName(n.skill)} ${n.level}`)].join(' + ')}{changed && <button type="button" className="qs-reset" onClick={() => edit(t => { t.gates[g.id] = structuredClone(built) })} aria-label={`Reset ${g.label}`}>↺</button>}</td>
              </tr>
            })}</tbody>
          </table></div>
        </section>
        <section className="qs-card">
          <h3>Plant units</h3>
          <p className="adm-help">Conveyors level and price for each unit. The jaw crusher comes with every plant.</p>
          <div className="qs-scroll"><table className="qs-table qs-table-left">
            <thead><tr><th>Unit</th><th>Conveyors level</th><th>Cost ($)</th></tr></thead>
            <tbody>{UNITS.map(u => <tr key={u.id} className={same(draft.economy.units[u.id], d.economy.units[u.id]) ? '' : 'is-changed'}>
              <td>{u.name}</td>
              <td>{num(draft.economy.units[u.id].level, l => edit(t => { t.economy.units[u.id].level = l }), { min: 1, max: 99, step: 1, integer: true, label: `${u.name} level` })}</td>
              <td>{num(draft.economy.units[u.id].cost, c => edit(t => { t.economy.units[u.id].cost = c }), { min: 0, max: 1e8, step: 500, label: `${u.name} cost` })}</td>
            </tr>)}</tbody>
          </table></div>
        </section>
        <section className="qs-card">
          <h3>Timeline</h3>
          <p className="adm-help">Everything that unlocks, by skill and level. Equipment and skins are set on the next tab.</p>
          <div className="qs-timeline">
            {QUARRY_SKILLS.map(s => {
              const rows = unlockRows.filter(r => r.skill === s.id).sort((a, b) => a.level - b.level)
              if (!rows.length) return null
              return <div key={s.id} className="qs-track">
                <b>{s.name}</b>
                <div className="qs-bar">{rows.map(r => <span key={r.key} className="qs-pin" style={{ left: `${((r.level - 1) / 98) * 100}%` }} title={`${r.what} (${r.kind}) at ${r.level}`}><i>{r.level}</i></span>)}</div>
                <ul>{rows.map(r => <li key={r.key}><span>{r.level}</span> {r.what} <small>{r.kind}</small></li>)}</ul>
              </div>
            })}
          </div>
        </section>
      </>
      case 'gear': return <>
        <section className="qs-card">
          <h3>Hand equipment</h3>
          <p className="adm-help">Unlocked by Hand Digging. Speed multiplies hand digging and tunnelling. Hardness: 1 soil and gravel, 2 limestone and marble, 3 granite and ore.</p>
          <div className="qs-scroll"><table className="qs-table qs-table-left">
            <thead><tr><th>Equipment</th><th>Level</th><th>Speed ×</th><th>Breaks</th></tr></thead>
            <tbody>{TOOLS.map(tool => { const v = draft.tools[tool.id]; return <tr key={tool.id} className={same(v, d.tools[tool.id]) ? '' : 'is-changed'}>
              <td>{tool.label}</td>
              <td>{tool.id === 'shovel' ? '1' : num(v.level, l => edit(t => { t.tools[tool.id].level = l }), { min: 1, max: 99, step: 1, integer: true, label: `${tool.label} level` })}</td>
              <td>{num(v.speed, sp => edit(t => { t.tools[tool.id].speed = sp }), { min: 0.1, max: 20, step: 0.05, label: `${tool.label} speed` })}</td>
              <td><select className="adm-input" value={v.hardness} onChange={event => edit(t => { t.tools[tool.id].hardness = Number(event.target.value) })} aria-label={`${tool.label} hardness`}>
                <option value={1}>Soil and gravel</option><option value={2}>+ limestone and marble</option><option value={3}>+ granite and ore</option>
              </select></td>
            </tr> })}</tbody>
          </table></div>
        </section>
        <section className="qs-card">
          <h3>Vehicle skins</h3>
          <p className="adm-help">Each skin tints the factory paint (red, green, blue; 1 keeps the factory colour, above 1 brightens).</p>
          <div className="qs-scroll"><table className="qs-table qs-table-left">
            <thead><tr><th/><th>Skin</th><th>Skill</th><th>Level</th><th>Red</th><th>Green</th><th>Blue</th></tr></thead>
            <tbody>{SKINS.map(skin => { const v = draft.skins[skin.id]; const base = [0.95, 0.76, 0.19]
              const rgb = v.tint.map((c, i) => Math.round(Math.min(1, base[i] * c) * 255))
              return <tr key={skin.id} className={same(v, d.skins[skin.id]) ? '' : 'is-changed'}>
                <td><span className="qo-chip" style={{ background: `rgb(${rgb.join(',')})` }} aria-hidden="true"/></td>
                <td>{skin.label}</td>
                <td><SkillSelect value={v.skill} label={`${skin.label} skill`} onChange={s => edit(t => { t.skins[skin.id].skill = s })}/></td>
                <td>{num(v.level, l => edit(t => { t.skins[skin.id].level = l }), { min: 1, max: 99, step: 1, integer: true, label: `${skin.label} level` })}</td>
                {[0, 1, 2].map(i => <td key={i}>{num(v.tint[i], c => edit(t => { t.skins[skin.id].tint[i] = c }), { min: 0, max: 3, step: 0.05, label: `${skin.label} ${['red', 'green', 'blue'][i]}` })}</td>)}
              </tr> })}</tbody>
          </table></div>
        </section>
      </>
      case 'work': return <section className="qs-card">
        <h3>Work rates and sizes</h3>
        <div className="qs-grid">
          {WORK.map(w => <Field key={w.id} label={w.label} hint={w.unit} def={String(w.value)} value={String(draft.work[w.id])} onReset={() => edit(t => { t.work[w.id] = w.value })}>
            {num(draft.work[w.id], v => edit(t => { t.work[w.id] = v }), { min: w.min, max: w.max, step: w.step, label: w.label })}
          </Field>)}
        </div>
      </section>
      case 'economy': return <>
        <section className="qs-card">
          <h3>Plant</h3>
          <div className="qs-grid">
            <Field label="Starting rate" hint="m³ a minute" def={String(d.economy.baseRate)} value={String(draft.economy.baseRate)} onReset={() => edit(t => { t.economy.baseRate = d.economy.baseRate })}>{num(draft.economy.baseRate, v => edit(t => { t.economy.baseRate = v }), { min: 0.05, max: 100, step: 0.1, label: 'Starting plant rate' })}</Field>
            <Field label="Cone crusher" hint="× rate" def={String(d.economy.coneMult)} value={String(draft.economy.coneMult)} onReset={() => edit(t => { t.economy.coneMult = d.economy.coneMult })}>{num(draft.economy.coneMult, v => edit(t => { t.economy.coneMult = v }), { min: 1, max: 10, step: 0.1, label: 'Cone crusher multiplier' })}</Field>
            <Field label="Second line" hint="× rate" def={String(d.economy.line2Mult)} value={String(draft.economy.line2Mult)} onReset={() => edit(t => { t.economy.line2Mult = d.economy.line2Mult })}>{num(draft.economy.line2Mult, v => edit(t => { t.economy.line2Mult = v }), { min: 1, max: 10, step: 0.1, label: 'Second line multiplier' })}</Field>
            <Field label="Screen deck yield" hint="× crushed stone" def={String(d.economy.screenYield)} value={String(draft.economy.screenYield)} onReset={() => edit(t => { t.economy.screenYield = d.economy.screenYield })}>{num(draft.economy.screenYield, v => edit(t => { t.economy.screenYield = v }), { min: 1, max: 3, step: 0.05, label: 'Screen deck yield' })}</Field>
            <Field label="Daily price swing" hint="± share of list price" def={String(d.economy.drift)} value={String(draft.economy.drift)} onReset={() => edit(t => { t.economy.drift = d.economy.drift })}>{num(draft.economy.drift, v => edit(t => { t.economy.drift = v }), { min: 0, max: 0.9, step: 0.01, label: 'Daily price swing' })}</Field>
            <Field label="Catch-up while away" hint="hours" def={String(d.economy.catchUpHours)} value={String(draft.economy.catchUpHours)} onReset={() => edit(t => { t.economy.catchUpHours = d.economy.catchUpHours })}>{num(draft.economy.catchUpHours, v => edit(t => { t.economy.catchUpHours = v }), { min: 0, max: 72, step: 1, label: 'Catch-up hours' })}</Field>
          </div>
        </section>
        <section className="qs-card">
          <h3>List prices</h3>
          <p className="adm-help">Dollars per m³ before the daily swing. Plant unit prices are on the Unlocks tab.</p>
          <div className="qs-grid qs-grid-tight">
            {(Object.keys(PRODUCTS) as ProductId[]).map(id => <Field key={id} label={PRODUCTS[id].name} hint="$ / m³" def={String(d.economy.prices[id])} value={String(draft.economy.prices[id])} onReset={() => edit(t => { t.economy.prices[id] = d.economy.prices[id] })}>
              {num(draft.economy.prices[id], v => edit(t => { t.economy.prices[id] = v }), { min: 0, max: 1e6, step: 1, label: `${PRODUCTS[id].name} price` })}
            </Field>)}
          </div>
        </section>
      </>
      case 'world': return <>
        <section className="qs-card">
          <h3>Sky</h3>
          <div className="qs-grid">
            <Field label="Sunlight strength" hint="×" def={String(d.world.sun)} value={String(draft.world.sun)} onReset={() => edit(t => { t.world.sun = d.world.sun })}>{num(draft.world.sun, v => edit(t => { t.world.sun = v }), { min: 0.05, max: 4, step: 0.05, label: 'Sunlight strength' })}</Field>
            <Field label="Haze" hint="× distance fog" def={String(d.world.fog)} value={String(draft.world.fog)} onReset={() => edit(t => { t.world.fog = d.world.fog })}>{num(draft.world.fog, v => edit(t => { t.world.fog = v }), { min: 0, max: 20, step: 0.1, label: 'Haze' })}</Field>
          </div>
        </section>
        <section className="qs-card">
          <h3>Colours</h3>
          <div className="qs-grid qs-grid-tight">
            {WORLD_COLORS.map(c => <Field key={c.id} label={c.label} def={c.value} value={draft.world.colors[c.id]} onReset={() => edit(t => { t.world.colors[c.id] = c.value })}>
              <input type="color" className="qs-color" value={draft.world.colors[c.id]} onChange={event => edit(t => { t.world.colors[c.id] = event.target.value })} aria-label={c.label}/>
            </Field>)}
          </div>
        </section>
        <section className="qs-card">
          <h3>Underground lights</h3>
          <div className="qs-scroll"><table className="qs-table qs-table-left">
            <thead><tr><th>Light</th><th>Colour</th><th>Brightness</th><th>Reach (m)</th></tr></thead>
            <tbody>{LIGHTS.map(l => { const v = draft.lights[l.id]; return <tr key={l.id} className={same(v, d.lights[l.id]) ? '' : 'is-changed'}>
              <td>{l.label}</td>
              <td><input type="color" className="qs-color" value={v.color} onChange={event => edit(t => { t.lights[l.id].color = event.target.value })} aria-label={`${l.label} colour`}/></td>
              <td>{num(v.intensity, i => edit(t => { t.lights[l.id].intensity = i }), { min: 0, max: 40, step: 0.5, label: `${l.label} brightness` })}</td>
              <td>{num(v.range, r => edit(t => { t.lights[l.id].range = r }), { min: 2, max: 60, step: 1, label: `${l.label} reach` })}</td>
            </tr> })}</tbody>
          </table></div>
        </section>
      </>
      case 'theme': {
        const c = draft.ui.colors
        const panel = `rgba(${[1, 3, 5].map(i => parseInt(c.panel.slice(i, i + 2), 16)).join(',')},${draft.ui.panelAlpha})`
        return <>
        <section className="qs-card">
          <h3>Skill icons</h3>
          <p className="adm-help">The thirteen skill icons in the Skills pane, the menu and the loading screen. Players see the change the next time they open the module.</p>
          <div className="qs-icons" role="radiogroup" aria-label="Skill icon set">
            {ICON_SETS.map(set => <button key={set.id} type="button" role="radio" aria-checked={draft.ui.iconSet === set.id}
              className={`qs-iconset${draft.ui.iconSet === set.id ? ' is-on' : ''}`} onClick={() => edit(t => { t.ui.iconSet = set.id })}>
              <span className="qs-iconset-h"><b>{set.label}</b>{set.id === d.ui.iconSet && <em>default</em>}</span>
              <span className="qs-iconset-row">{QUARRY_SKILLS.map((s, i) => <img key={s.id} src={`/modules/quarry/img/${set.file(i)}`} alt={s.name} title={s.name} loading="lazy" decoding="async"/>)}</span>
              <small>{set.hint}</small>
            </button>)}
          </div>
          <label className="qs-check">
            <input type="checkbox" checked={draft.ui.iconChoice} onChange={event => edit(t => { t.ui.iconChoice = event.target.checked })}/>
            <span>Let players pick their own set in Options<small>Off: everyone sees the set chosen here.</small></span>
          </label>
        </section>
        <section className="qs-card">
          <h3>Page colours</h3>
          <p className="adm-help">The panels, text and notices drawn over the 3D view.</p>
          <div className="qs-theme">
            <div className="qs-grid qs-grid-tight">
              {UI_COLORS.map(u => <Field key={u.id} label={u.label} def={u.value} value={c[u.id]} onReset={() => edit(t => { t.ui.colors[u.id] = u.value })}>
                <input type="color" className="qs-color" value={c[u.id]} onChange={event => edit(t => { t.ui.colors[u.id] = event.target.value })} aria-label={u.label}/>
              </Field>)}
              <Field label="Panel opacity" def={String(d.ui.panelAlpha)} value={String(draft.ui.panelAlpha)} onReset={() => edit(t => { t.ui.panelAlpha = d.ui.panelAlpha })}>{num(draft.ui.panelAlpha, v => edit(t => { t.ui.panelAlpha = v }), { min: 0.2, max: 1, step: 0.05, label: 'Panel opacity' })}</Field>
            </div>
            <div className="qs-preview" aria-label="Preview">
              <div className="qs-pv-panel" style={{ background: panel, color: c.text }}>
                <div className="qs-pv-h" style={{ color: c.accent }}>SKILLS</div>
                <div className="qs-pv-row"><span>Hand Digging</span><b style={{ color: c.highlight }}>24</b></div>
                <div className="qs-pv-bar"><i style={{ background: `linear-gradient(90deg, ${c.bar1}, ${c.bar2})` }}/></div>
                <div className="qs-pv-row" style={{ color: c.dim }}><span>Tunnelling</span><b>3</b></div>
                <div className="qs-pv-toast" style={{ borderColor: c.info }}>Unlocked: tunnel</div>
                <div className="qs-pv-toast" style={{ borderColor: c.good, color: c.good2 }}>Daily goal complete</div>
                <div className="qs-pv-toast" style={{ borderColor: c.warn }}>Too close to the shot</div>
                <div className="qs-pv-chip" style={{ background: c.accent2 }}>TIP</div>
              </div>
            </div>
          </div>
        </section>
        </>
      }
      case 'backup': return <section className="qs-card">
        <h3>Backup and restore</h3>
        <p className="adm-help">Download the current draft as a file, or paste settings saved earlier and load them into the draft (then save).</p>
        <div className="qs-row">
          <button type="button" className="adm-btn" onClick={() => {
            const url = URL.createObjectURL(new Blob([JSON.stringify(draft, null, 2)], { type: 'application/json' }))
            const a = document.createElement('a'); a.href = url; a.download = 'quarry-works-settings.json'; a.click(); URL.revokeObjectURL(url)
          }}><Download size={16}/> Download settings</button>
          <label className="adm-btn adm-btn-ghost qs-file"><Upload size={16}/> Open a file
            <input type="file" accept="application/json,.json" onChange={event => { const file = event.target.files?.[0]; if (file) void file.text().then(setImportText) }}/>
          </label>
        </div>
        <textarea className="adm-input qs-import" rows={8} value={importText} onChange={event => setImportText(event.target.value)} placeholder="Paste saved settings here" aria-label="Settings to load"/>
        <button type="button" className="adm-btn" disabled={!importText.trim()} onClick={() => {
          try {
            const parsed = normalizeQuarryTuning(JSON.parse(importText))
            if (!parsed.success) { setStatus(parsed.error.issues[0]?.message ?? 'Those settings are not valid.'); return }
            setDraft(parsed.data); setStatus('Loaded into the draft. Save to apply.')
          } catch { setStatus('That is not a settings file.') }
        }}>Load into the draft</button>
      </section>
    }
  }

  const sectionsHere = SECTION_OF[tab]
  return <div className="qs">
    <p className="adm-help">Tune Quarry Works for everyone: how fast skills level, what unlocks when, equipment, work rates, the plant's economy, and the colours of the world and the page. Players get changes the next time they open Quarry Works; the plant's prices and units update on the server within a minute. Outfit colours are on the Outfits page.</p>
    <div className="qs-tabs" role="tablist" aria-label="Settings sections">
      {TABS.map(t => {
        const dirty = SECTION_OF[t.id].some(s => changedSections.has(s)), custom = SECTION_OF[t.id].some(s => customSections.has(s))
        return <button key={t.id} type="button" role="tab" aria-selected={tab === t.id} className={tab === t.id ? 'is-active' : ''} onClick={() => setTab(t.id)}>
          {t.label}{dirty ? <span className="qs-dot qs-dot-dirty" title="Unsaved changes"/> : custom ? <span className="qs-dot" title="Differs from the built-in settings"/> : null}
        </button>
      })}
    </div>
    <div className="qs-body" role="tabpanel">{tabBody()}</div>
    {issues.length > 0 && <ul className="adm-error qo-issues" role="alert">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
    <div className="qs-actions">
      <button type="button" className="adm-btn adm-btn-primary" disabled={busy || !changedSections.size || issues.length > 0} onClick={() => void post({ action: 'tuning', tuning: draft }, 'Saved. Players get the new settings the next time they open Quarry Works.')}>
        {busy ? <LoaderCircle className="spin" size={16}/> : null} Save settings
      </button>
      <button type="button" className="adm-btn adm-btn-ghost" disabled={busy || !changedSections.size} onClick={() => { setDraft(structuredClone(saved)); setStatus('') }}>Undo changes</button>
      {sectionsHere.length > 0 && <button type="button" className="adm-btn adm-btn-ghost" disabled={busy || sectionsHere.every(s => same(draft[s], d[s]))} onClick={() => resetSections(sectionsHere)}>
        <RotateCcw size={16}/> Built-in {TABS.find(t => t.id === tab)?.label.toLowerCase()}
      </button>}
      <button type="button" className="adm-btn adm-btn-ghost" disabled={busy} onClick={() => { if (window.confirm('Put every Quarry Works setting back to the built-in values and save?')) void post({ action: 'reset-tuning' }, 'Back to the built-in settings.') }}>
        <RotateCcw size={16}/> Reset everything
      </button>
      {changedSections.size > 0 && <span className="adm-help">Unsaved changes</span>}
      {status && <span className="adm-help" role="status">{status}</span>}
    </div>
  </div>
}
