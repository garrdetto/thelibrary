import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, ExternalLink, History, LoaderCircle, RefreshCw, RotateCcw, Search, Upload, Wand2 } from 'lucide-react'
import { NumberInput } from './NumberInput'
import { embeddedModules, learningModules } from '../../lib/modules'
import { loadModuleAccess } from '../../lib/use-module-access'
import { TUNING_GROUPS, accessOf, changedTuning, defaultTuning, isClosedToPlayers, isTunedModule, sanitizeTuning, tuningSpec } from '../../../engine/tuning/spec'
import type { ModuleTuningSpec, TuningField, TuningGroup, TuningValue, TuningValues } from '../../../engine/tuning/spec'
import './module-control.css'

interface TuningVersion { values: TuningValues; savedAt: number; by: string; note: string }
interface TuningRecord extends TuningVersion { updatedAt: number; history: TuningVersion[] }
interface PlayStat { module: string; plays: number; players: number; lastAt: number | null; results: number; resultPlayers: number; daily: number[] }
interface PlayReport { days: number; since: string | null; seriesDays: string[]; modules: PlayStat[] }

interface ModuleRow {
  id: string
  title: string
  accent: string
  threeD: boolean
  tuned: boolean
  src: string
}

const WINDOWS = [{ days: 7, label: '7 days' }, { days: 30, label: '30 days' }, { days: 90, label: '90 days' }, { days: 365, label: 'Year' }, { days: 0, label: 'All time' }] as const

const ROWS: ModuleRow[] = embeddedModules.map(item => {
  const meta = learningModules.find(entry => entry.id === item.id)
  return { id: item.id, title: item.title, accent: meta?.accent ?? '#7c8cff', threeD: Boolean(meta?.modes.includes('3D')), tuned: isTunedModule(item.id), src: item.src }
})

type Preset = { id: string; label: string; help: string; values: (spec: ModuleTuningSpec) => TuningValues }

const has = (spec: ModuleTuningSpec, key: string) => spec.fields.some(field => field.key === key)
const pick = (spec: ModuleTuningSpec, values: TuningValues) => Object.fromEntries(Object.entries(values).filter(([key]) => has(spec, key)))

const PRESETS: Preset[] = [
  { id: 'performance', label: 'Smooth on slow devices', help: 'Low and Medium only, no post effects, smaller shadows, fewer pixels and particles.', values: spec => pick(spec, { 'graphics.max': spec.id === 'shorttrack' ? 'med' : 'medium', 'graphics.post': false, 'graphics.shadowCap': '1024', 'graphics.resolution': 0.8, 'effects.particles': 0.5, 'graphics.boardTexture': '1024', 'graphics.scaleMax': 0.75, 'graphics.texCap': '2k', 'graphics.shadows': false }) },
  { id: 'showcase', label: 'Showcase', help: 'Starts on High with every tier offered, full shadows and post effects.', values: spec => pick(spec, { 'graphics.default': 'high', 'graphics.min': 'low', 'graphics.max': spec.id === 'shorttrack' ? 'high' : 'ultra', 'graphics.post': true, 'graphics.shadows': true, 'graphics.shadowCap': spec.id === 'quarry' ? '4096' : 'tier', 'graphics.texCap': '4k', 'graphics.scaleMax': 1 }) },
  { id: 'easier', label: 'Easier', help: 'Friendlier physics and gentler opponents for new players.', values: spec => pick(spec, { 'difficulty.damage': 0.7, 'difficulty.aiAggression': 0.75, 'difficulty.aiAim': 0.75, 'difficulty.cup': 1.4, 'difficulty.window': 1.4, 'difficulty.miss': 0.6, 'difficulty.wind': 4, 'difficulty.pub': 0.6, 'difficulty.league': 0.35, 'difficulty.county': 0.18, 'difficulty.pro': 0.08, 'difficulty.tension': 0.75, 'difficulty.fishFight': 0.7, 'difficulty.lineWear': 0.6, 'difficulty.sway': 0.6, 'difficulty.throwHook': 35, 'difficulty.ai': 'easy' }) },
  { id: 'harder', label: 'Harder', help: 'Tougher opponents, more damage and tighter timing.', values: spec => pick(spec, { 'difficulty.damage': 1.4, 'difficulty.parts': 1.3, 'difficulty.aiAggression': 1.25, 'difficulty.aiAim': 1.25, 'difficulty.cup': 0.85, 'difficulty.window': 0.7, 'difficulty.miss': 1.4, 'difficulty.wind': 11, 'difficulty.pub': 0.35, 'difficulty.league': 0.18, 'difficulty.county': 0.08, 'difficulty.pro': 0.02, 'difficulty.tension': 1.3, 'difficulty.fishFight': 1.4, 'difficulty.lineWear': 1.5, 'difficulty.sway': 1.5, 'difficulty.throwHook': 12, 'difficulty.ai': 'hard' }) },
]

async function readError(response: Response) {
  try { return ((await response.json()) as { error?: string }).error ?? 'Something went wrong. Please try again.' } catch { return 'Something went wrong. Please try again.' }
}

function Spark({ values, accent }: { values: number[]; accent: string }) {
  const peak = Math.max(1, ...values)
  return <svg className="mcc-spark" viewBox={`0 0 ${values.length * 6} 24`} aria-hidden preserveAspectRatio="none">
    {values.map((value, index) => <rect key={index} x={index * 6 + 0.5} y={24 - Math.max(value ? 2 : 0.5, (value / peak) * 24)} width={5} height={Math.max(value ? 2 : 0.5, (value / peak) * 24)} rx={1} fill={value ? accent : 'currentColor'} opacity={value ? 0.9 : 0.25}/>)}
  </svg>
}

function shownDefault(field: TuningField): string {
  if (field.kind === 'number') return `${field.default}${field.unit ? ` ${field.unit}` : ''}`
  if (field.kind === 'choice') return field.options.find(option => option.value === field.default)?.label ?? field.default
  if (field.kind === 'toggle') return field.default ? 'On' : 'Off'
  return field.default
}

function FieldRow({ field, value, onChange }: { field: TuningField; value: TuningValue; onChange: (value: TuningValue) => void }) {
  const id = `mcc-${field.key.replace(/\./g, '-')}`
  const changed = value !== field.default
  return <li className={`mcc-field${changed ? ' is-changed' : ''}`}>
    <div className="mcc-field-head">
      <label htmlFor={id}>{field.label}</label>
      {field.records && <span className="mcc-tag" title="Changing this makes new results hard to compare with existing records">Affects records</span>}
      {changed && <button type="button" className="mcc-reset" onClick={() => onChange(field.default)} aria-label={`Set ${field.label} back to ${shownDefault(field)}`}><RotateCcw size={13} aria-hidden/> Default</button>}
    </div>
    {field.kind === 'number' && <div className="mcc-number">
      <input type="range" min={field.min} max={field.max} step={field.step} value={Number(value)} aria-label={field.label} onChange={event => onChange(Number(event.target.value))}/>
      <span className="mcc-num"><NumberInput id={id} value={Number(value)} min={field.min} max={field.max} step={field.step} integer={field.integer && field.op === 'set'} aria-describedby={`${id}-help`} onChange={onChange}/>{field.unit && <span aria-hidden>{field.unit}</span>}</span>
    </div>}
    {field.kind === 'choice' && <select id={id} value={String(value)} aria-describedby={`${id}-help`} onChange={event => onChange(event.target.value)}>
      {field.options.map(option => <option key={option.value} value={option.value}>{option.label}</option>)}
    </select>}
    {field.kind === 'toggle' && <label className="mcc-switch"><input id={id} type="checkbox" checked={value === true} aria-describedby={`${id}-help`} onChange={event => onChange(event.target.checked)}/><span>{value ? 'On' : 'Off'}</span></label>}
    {field.kind === 'text' && <input id={id} type="text" maxLength={field.maxLength} value={String(value)} aria-describedby={`${id}-help`} onChange={event => onChange(event.target.value)}/>}
    <p id={`${id}-help`}>{field.help} Default {shownDefault(field)}{field.kind === 'number' ? `; ${field.min} to ${field.max}` : ''}.</p>
  </li>
}

export default function ModuleControl() {
  const [records, setRecords] = useState<Record<string, TuningRecord> | null>(null)
  const [plays, setPlays] = useState<PlayReport | null>(null)
  const [days, setDays] = useState<number>(30)
  const [only3d, setOnly3d] = useState(true)
  const [selected, setSelected] = useState<string>('demoderby')
  const [draft, setDraft] = useState<TuningValues>(() => defaultTuning(tuningSpec('demoderby')))
  const [group, setGroup] = useState<TuningGroup>('access')
  const [query, setQuery] = useState('')
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState(false)
  const [status, setStatus] = useState('')
  const [error, setError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  const loadRecords = useCallback(async () => {
    const response = await fetch('/api/module-tuning?admin=1', { credentials: 'same-origin', cache: 'no-store' })
    if (!response.ok) throw new Error(await readError(response))
    const data = (await response.json()) as { modules: Record<string, TuningRecord> }
    setRecords(data.modules)
    return data.modules
  }, [])

  const loadPlays = useCallback(async (span: number) => {
    const response = await fetch(`/api/module-plays?days=${span}`, { credentials: 'same-origin', cache: 'no-store' })
    if (!response.ok) throw new Error(await readError(response))
    setPlays((await response.json()) as PlayReport)
  }, [])

  useEffect(() => { loadRecords().catch(failure => setError(failure instanceof Error ? failure.message : String(failure))) }, [loadRecords])
  useEffect(() => { loadPlays(days).catch(failure => setError(failure instanceof Error ? failure.message : String(failure))) }, [days, loadPlays])

  const spec = useMemo(() => tuningSpec(selected), [selected])
  const live = useMemo(() => sanitizeTuning(spec, records?.[selected]?.values ?? null), [records, selected, spec])

  useEffect(() => {
    setDraft(live)
    setStatus('')
    setNote('')
  }, [live])

  useEffect(() => {
    if (!spec.fields.some(field => field.group === group)) setGroup('access')
  }, [spec, group])

  const ranked = useMemo(() => {
    const stats = new Map((plays?.modules ?? []).map(item => [item.module, item]))
    return ROWS.filter(row => !only3d || row.threeD)
      .map(row => ({ row, stat: stats.get(row.id) ?? null }))
      .sort((a, b) => (b.stat?.plays ?? 0) - (a.stat?.plays ?? 0) || (b.stat?.results ?? 0) - (a.stat?.results ?? 0) || Number(b.row.tuned) - Number(a.row.tuned) || a.row.title.localeCompare(b.row.title))
  }, [plays, only3d])

  const changedCount = Object.keys(changedTuning(spec, draft)).length
  const dirty = JSON.stringify(changedTuning(spec, draft)) !== JSON.stringify(changedTuning(spec, live))
  const groups = TUNING_GROUPS.filter(item => spec.fields.some(field => field.group === item.id))
  const needle = query.trim().toLowerCase()
  const visibleFields = needle ? spec.fields.filter(field => `${field.label} ${field.help}`.toLowerCase().includes(needle)) : spec.fields.filter(field => field.group === group)
  const row = ROWS.find(item => item.id === selected)
  const record = records?.[selected]

  function choose(id: string) {
    if (dirty && !window.confirm('Leave this module? Your unpublished changes will be lost.')) return
    setSelected(id)
    setQuery('')
    setError('')
  }

  function edit(key: string, value: TuningValue) {
    setDraft(current => sanitizeTuning(spec, { ...current, [key]: value }))
  }

  async function post(body: Record<string, unknown>, done: string) {
    setBusy(true)
    setError('')
    try {
      const response = await fetch('/api/module-tuning', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      if (!response.ok) throw new Error(await readError(response))
      await loadRecords()
      void loadModuleAccess(true)
      setStatus(done)
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : String(failure))
    } finally {
      setBusy(false)
    }
  }

  function exportProfile() {
    const blob = new Blob([JSON.stringify({ module: selected, values: changedTuning(spec, draft) }, null, 2)], { type: 'application/json' })
    const link = document.createElement('a')
    link.href = URL.createObjectURL(blob)
    link.download = `${selected}-tuning.json`
    link.click()
    setTimeout(() => URL.revokeObjectURL(link.href), 1000)
  }

  async function importProfile(file: File) {
    try {
      const data = JSON.parse(await file.text()) as { module?: unknown; values?: unknown }
      if (data.module && data.module !== selected && !window.confirm(`This file is for ${String(data.module)}. Load the settings that ${row?.title ?? selected} shares with it?`)) return
      setDraft(sanitizeTuning(spec, { ...defaultTuning(spec), ...(data.values && typeof data.values === 'object' ? data.values : {}) }))
      setStatus('Loaded the file into your edits. Publish to make it live.')
    } catch {
      setError('That file could not be read as module settings.')
    }
  }

  const access = accessOf(draft)
  const closed = isClosedToPlayers(accessOf(live))

  return <div className="mcc">
    <p className="adm-help">Rank the modules by how often people open them, then tune any of them: who can open it, graphics limits, display, physics, difficulty, rules, scoring, pacing, camera and effects. Every setting starts at the module as built, and each change goes live the next time someone opens the module.</p>
    <section className="mcc-rank" aria-label="Most played modules">
      <div className="mcc-rank-head">
        <h3>Most played</h3>
        <div className="mcc-chips" role="radiogroup" aria-label="Period">
          {WINDOWS.map(item => <button key={item.days} type="button" role="radio" aria-checked={days === item.days} onClick={() => setDays(item.days)}>{item.label}</button>)}
        </div>
        <label className="mcc-check"><input type="checkbox" checked={only3d} onChange={event => setOnly3d(event.target.checked)}/> 3D modules only</label>
        <button type="button" className="adm-btn adm-btn-ghost" onClick={() => { void loadPlays(days); void loadRecords() }} aria-label="Refresh the ranking"><RefreshCw size={15} aria-hidden/></button>
      </div>
      <p className="mcc-note">{plays?.since ? `Opens are counted from ${new Date(`${plays.since}T00:00:00Z`).toLocaleDateString()}, once a minute per person. Results are leaderboard runs saved in the same period.` : 'Opens are counted from today, once a minute per person. Until opens build up, the ranking uses leaderboard runs saved.'}</p>
      <div className="mcc-table-wrap">
        <table className="mcc-table">
          <thead><tr><th scope="col">#</th><th scope="col">Module</th><th scope="col">Opens</th><th scope="col">Players</th><th scope="col">Results</th><th scope="col">Last 14 days</th><th scope="col">Setup</th></tr></thead>
          <tbody>
            {ranked.map(({ row: item, stat }, index) => {
              const saved = records?.[item.id]
              const count = saved ? Object.keys(saved.values).length : 0
              const isClosed = saved ? isClosedToPlayers(accessOf(sanitizeTuning(tuningSpec(item.id), saved.values))) : false
              return <tr key={item.id} className={item.id === selected ? 'is-selected' : ''}>
                <td>{index + 1}</td>
                <td><button type="button" className="mcc-pick" onClick={() => choose(item.id)} aria-pressed={item.id === selected}><span className="mcc-dot" style={{ background: item.accent }} aria-hidden/>{item.title}</button></td>
                <td>{(stat?.plays ?? 0).toLocaleString()}</td>
                <td>{(stat?.players ?? 0).toLocaleString()}</td>
                <td>{(stat?.results ?? 0).toLocaleString()}</td>
                <td><Spark values={stat?.daily ?? Array.from({ length: 14 }, () => 0)} accent={item.accent}/></td>
                <td className="mcc-badges">
                  {isClosed && <span className="mcc-tag is-warn">Closed</span>}
                  {count > 0 && <span className="mcc-tag is-on">{count} changed</span>}
                  {item.tuned ? <span className="mcc-tag">Full controls</span> : <span className="mcc-tag is-dim">Access only</span>}
                </td>
              </tr>
            })}
          </tbody>
        </table>
      </div>
    </section>

    <section className="mcc-editor" aria-label={`${row?.title ?? selected} settings`} style={{ ['--mcc-accent' as string]: row?.accent ?? 'var(--lib-accent)' }}>
      <div className="mcc-editor-head">
        <h3><span className="mcc-dot" style={{ background: row?.accent }} aria-hidden/>{row?.title ?? selected}</h3>
        {closed && <span className="mcc-tag is-warn">{accessOf(live).enabled ? 'Administrators only' : 'Closed to players'}</span>}
        <span className="mcc-count">{changedCount ? `${changedCount} setting${changedCount === 1 ? '' : 's'} off the defaults` : 'Running as built'}</span>
      </div>
      {!row?.tuned && <p className="adm-help">{row?.title ?? 'This module'} only has its access controls here so far.</p>}
      {spec.note && <p className="adm-help">{spec.note}</p>}
      {row?.tuned && <div className="mcc-presets" aria-label="Presets">
        <Wand2 size={16} aria-hidden/>
        {PRESETS.map(preset => {
          const values = preset.values(spec)
          if (!Object.keys(values).length) return null
          return <button key={preset.id} type="button" className="adm-btn" title={preset.help} onClick={() => { setDraft(current => sanitizeTuning(spec, { ...current, ...values })); setStatus(`${preset.label} applied to your edits. Publish to make it live.`) }}>{preset.label}</button>
        })}
      </div>}
      <div className="mcc-search"><Search size={15} aria-hidden/><input type="search" placeholder="Find a setting" aria-label="Find a setting" value={query} onChange={event => setQuery(event.target.value)}/></div>
      {!needle && <div className="sth-tracks" role="tablist" aria-label="Setting groups">
        {groups.map(item => {
          const changed = spec.fields.filter(field => field.group === item.id && draft[field.key] !== field.default).length
          return <button key={item.id} type="button" role="tab" aria-selected={group === item.id} aria-pressed={group === item.id} onClick={() => setGroup(item.id)}>{item.label}<small>{changed ? `${changed} changed` : `${spec.fields.filter(field => field.group === item.id).length} settings`}</small></button>
        })}
      </div>}
      {!needle && <p className="adm-help">{groups.find(item => item.id === group)?.blurb}</p>}
      {group === 'access' && !needle && isClosedToPlayers(access) && <p className="mcc-preview" role="note">Players will see: “{access.message}”</p>}
      <ul className="mcc-fields">
        {visibleFields.map(field => <FieldRow key={field.key} field={field} value={draft[field.key]} onChange={next => edit(field.key, next)}/>)}
        {!visibleFields.length && <li className="mcc-empty">No setting matches “{query}”.</li>}
      </ul>
      <div className="mcc-publish">
        <input type="text" maxLength={160} placeholder="What changed (optional, kept in the history)" aria-label="Note for this version" value={note} onChange={event => setNote(event.target.value)}/>
        <div className="sth-actions">
          <button type="button" className="adm-btn adm-btn-primary" disabled={busy || !dirty} onClick={() => void post({ action: 'save', module: selected, values: changedTuning(spec, draft), ...(note.trim() ? { note: note.trim() } : {}) }, 'Published. It applies the next time someone opens the module.')}>
            {busy ? <LoaderCircle className="spin" size={16} aria-hidden/> : <Upload size={16} aria-hidden/>} Publish
          </button>
          <button type="button" className="adm-btn" disabled={busy || !dirty} onClick={() => { setDraft(live); setStatus('') }}>Undo edits</button>
          <button type="button" className="adm-btn adm-btn-ghost" disabled={busy || changedCount === 0} onClick={() => setDraft(defaultTuning(spec))}><RotateCcw size={16} aria-hidden/> All to defaults</button>
          <button type="button" className="adm-btn adm-btn-ghost" onClick={exportProfile}><Download size={16} aria-hidden/> Export</button>
          <button type="button" className="adm-btn adm-btn-ghost" onClick={() => fileInput.current?.click()}><Upload size={16} aria-hidden/> Import</button>
          <input ref={fileInput} type="file" accept="application/json,.json" hidden onChange={event => { const file = event.target.files?.[0]; event.target.value = ''; if (file) void importProfile(file) }}/>
          {row && <a className="adm-btn adm-btn-ghost" href={row.src} target="_blank" rel="noopener">Open {row.title} <ExternalLink size={15} aria-hidden/></a>}
          {row?.tuned && <a className="adm-btn adm-btn-ghost" href={`${row.src}?tuning=off`} target="_blank" rel="noopener" title="Opens the module as built, ignoring the live settings (administrators only)">Compare as built <ExternalLink size={15} aria-hidden/></a>}
        </div>
      </div>
      <p className="sth-status" role="status" aria-live="polite">{status || (dirty ? 'Unpublished changes.' : record ? `Live since ${new Date(record.updatedAt).toLocaleString()}${record.by ? ` by ${record.by}` : ''}.` : `${row?.title ?? 'This module'} runs as built.`)}</p>
      {error && <p className="adm-error" role="alert">{error}</p>}
      {record && record.history.length > 0 && <details className="mcc-history">
        <summary><History size={15} aria-hidden/> Earlier versions ({record.history.length})</summary>
        <ol>
          {record.history.map(version => <li key={version.savedAt}>
            <span><strong>{new Date(version.savedAt).toLocaleString()}</strong>{version.by ? ` · ${version.by}` : ''} · {Object.keys(version.values).length ? `${Object.keys(version.values).length} changed` : 'as built'}{version.note ? ` · ${version.note}` : ''}</span>
            <button type="button" className="adm-btn adm-btn-ghost" disabled={busy} onClick={() => { if (window.confirm('Publish this earlier version now? The current one goes into the history.')) void post({ action: 'restore', module: selected, savedAt: version.savedAt }, 'Restored. It applies the next time someone opens the module.') }}>Restore</button>
            <button type="button" className="adm-btn adm-btn-ghost" onClick={() => { setDraft(sanitizeTuning(spec, version.values)); setStatus('Loaded that version into your edits.') }}>Load into edits</button>
          </li>)}
        </ol>
      </details>}
    </section>
  </div>
}
