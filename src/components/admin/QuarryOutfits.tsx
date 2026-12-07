import { useCallback, useEffect, useMemo, useState } from 'react'
import { LoaderCircle, Plus, RotateCcw, Trash2 } from 'lucide-react'
import { NumberInput } from './NumberInput'
import { defaultQuarryOutfits, quarryOutfitsSchema, quarryOverallLevel } from '../../lib/quarry-outfits'
import type { QuarryOutfits } from '../../lib/quarry-outfits'

const ENDPOINT = '/api/quarry'
const SKILLS = ['Hand digging', 'Excavation', 'Hauling', 'Loading', 'Grading', 'Drilling', 'Blasting', 'Road building', 'Rail', 'Conveyors', 'Surveying', 'Safety']

type Vest = QuarryOutfits['vests'][number]
type Trim = QuarryOutfits['trims'][number]

function slug(name: string, taken: Set<string>) {
  const base = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 26) || 'colour'
  let id = base
  for (let n = 2; taken.has(id); n++) id = `${base}-${n}`
  return id
}

function issuesOf(draft: QuarryOutfits) {
  const parsed = quarryOutfitsSchema.safeParse(draft)
  if (parsed.success) return []
  return [...new Set(parsed.error.issues.map(issue => issue.message.startsWith('Invalid') || issue.message.startsWith('String') || issue.message.startsWith('Too') ? `Check ${issue.path.join(' ')}: ${issue.message.toLowerCase()}` : issue.message))]
}

function Swatch({ vest, trim }: { vest: string; trim: string }) {
  return <svg className="qo-swatch" viewBox="0 0 40 48" aria-hidden="true">
    <path d="M8 4h8l4 6 4-6h8l6 10-4 4v28H6V18l-4-4z" fill={vest} stroke="rgba(0,0,0,.5)" strokeWidth="1"/>
    <rect x="6" y="30" width="28" height="4" fill={trim}/>
    <rect x="13" y="10" width="4" height="36" fill={trim}/>
    <rect x="23" y="10" width="4" height="36" fill={trim}/>
  </svg>
}

/** Admin console → Quarry Works → Outfits: vest and reflective-trim schemes and the overall level each needs. */
export default function QuarryOutfits() {
  const [saved, setSaved] = useState<QuarryOutfits | null>(null)
  const [draft, setDraft] = useState<QuarryOutfits | null>(null)
  const [loadError, setLoadError] = useState('')
  const [status, setStatus] = useState('')
  const [busy, setBusy] = useState(false)
  const [levels, setLevels] = useState<number[]>(() => SKILLS.map(() => 1))

  const load = useCallback(async () => {
    setLoadError('')
    try {
      const response = await fetch(`${ENDPOINT}?action=outfits`, { credentials: 'same-origin', cache: 'no-store' })
      if (!response.ok) throw new Error()
      const body = await response.json() as { outfits: QuarryOutfits }
      setSaved(body.outfits); setDraft(structuredClone(body.outfits))
    } catch {
      setLoadError('The outfit schemes could not be loaded.')
    }
  }, [])
  useEffect(() => { void load() }, [load])

  const issues = useMemo(() => draft ? issuesOf(draft) : [], [draft])
  const changed = useMemo(() => !!draft && !!saved && JSON.stringify(draft) !== JSON.stringify(saved), [draft, saved])
  const overall = draft ? quarryOverallLevel(levels, draft.multiplier) : 0

  const post = async (body: unknown, done: string) => {
    setBusy(true); setStatus('')
    try {
      const response = await fetch(ENDPOINT, { method: 'POST', credentials: 'same-origin', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => ({})) as { outfits?: QuarryOutfits; error?: string }
      if (!response.ok || !result.outfits) throw new Error(result.error || 'The schemes could not be saved.')
      setSaved(result.outfits); setDraft(structuredClone(result.outfits)); setStatus(done)
    } catch (error) {
      setStatus(error instanceof Error ? error.message : 'The schemes could not be saved.')
    } finally {
      setBusy(false)
    }
  }

  if (loadError) return <div><p className="adm-error" role="alert">{loadError}</p><button type="button" className="adm-btn" onClick={() => void load()}>Try again</button></div>
  if (!draft) return <p className="race-loading" role="status"><LoaderCircle className="spin" size={18}/> Loading the outfit schemes…</p>

  const edit = (change: (current: QuarryOutfits) => QuarryOutfits) => { setDraft(current => current && change(structuredClone(current))); setStatus('') }
  const setVest = (index: number, patch: Partial<Vest>) => edit(d => { d.vests[index] = { ...d.vests[index], ...patch }; return d })
  const setTrim = (index: number, patch: Partial<Trim>) => edit(d => { d.trims[index] = { ...d.trims[index], ...patch }; return d })
  const removeVest = (index: number) => edit(d => {
    const id = d.vests[index].id
    d.vests.splice(index, 1)
    for (const t of d.trims) t.onlyWith = t.onlyWith.filter(v => v !== id)
    return d
  })
  const removeTrim = (index: number) => edit(d => {
    const id = d.trims[index].id
    d.trims.splice(index, 1)
    for (const v of d.vests) if (v.lockTrim === id) v.lockTrim = null
    return d
  })
  const addVest = () => edit(d => { d.vests.push({ id: slug('New vest', new Set(d.vests.map(v => v.id))), name: 'New vest', color: '#e0e0e0', level: 10, lockTrim: null }); return d })
  const addTrim = () => edit(d => { d.trims.push({ id: slug('New trim', new Set(d.trims.map(t => t.id))), name: 'New trim', color: '#c8cbcf', level: 10, onlyWith: [] }); return d })
  const trimsFor = (vest: Vest) => vest.lockTrim ? draft.trims.filter(t => t.id === vest.lockTrim) : draft.trims.filter(t => !t.onlyWith.length || t.onlyWith.includes(vest.id))

  return <div className="qo">
    <p className="adm-help">Everyone starts in the level-0 vest and trim. A colour unlocks when a worker's <b>overall level</b> reaches its level: the average of all twelve skill levels times the multiplier. Wearing an unlocked colour is optional. A vest can be locked to one trim (that scheme is never mixed), and a trim can be limited to certain vests. Changes reach players the next time they open Quarry Works.</p>

    <section className="qo-section">
      <h3>Overall level</h3>
      <label className="qo-inline">Multiplier
        <NumberInput value={draft.multiplier} min={0.1} max={5} step={0.1} onChange={value => edit(d => { d.multiplier = value; return d })} aria-label="Overall level multiplier"/>
      </label>
      <details className="qo-calc">
        <summary>Try it: overall level {overall.toFixed(1)}</summary>
        <div className="qo-calc-grid">
          {SKILLS.map((skill, i) => <label key={skill}>{skill}
            <NumberInput value={levels[i]} min={1} max={99} step={1} onChange={value => setLevels(current => current.map((v, k) => k === i ? value : v))} aria-label={`${skill} level`}/>
          </label>)}
        </div>
        <div className="qo-calc-actions">
          <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setLevels(SKILLS.map(() => 10))}>All at 10</button>
          <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setLevels(SKILLS.map((_, i) => i === 0 ? 39 : 1))}>One at 39, rest at 1</button>
          <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setLevels(SKILLS.map(() => 1))}>All at 1</button>
        </div>
        <p className="adm-help">Unlocked at this level: {draft.vests.filter(v => overall >= v.level).map(v => v.name).join(', ') || 'none'}; trims {draft.trims.filter(t => overall >= t.level).map(t => t.name).join(', ') || 'none'}.</p>
      </details>
    </section>

    <section className="qo-section">
      <h3>Vests</h3>
      <ul className="qo-list">
        {draft.vests.map((vest, i) => <li key={vest.id} className="qo-row">
          <Swatch vest={vest.color} trim={(trimsFor(vest)[0] ?? draft.trims[0]).color}/>
          <label>Name<input className="adm-input" value={vest.name} maxLength={40} onChange={event => setVest(i, { name: event.target.value })}/></label>
          <label>Colour<input type="color" value={vest.color} onChange={event => setVest(i, { color: event.target.value })}/></label>
          <label>Overall level<NumberInput value={vest.level} min={0} max={130} step={1} onChange={value => setVest(i, { level: value })} aria-label={`${vest.name} overall level`}/></label>
          <label>Trim
            <select className="adm-input" value={vest.lockTrim ?? ''} onChange={event => setVest(i, { lockTrim: event.target.value || null })}>
              <option value="">Any unlocked trim</option>
              {draft.trims.map(t => <option key={t.id} value={t.id}>Only {t.name} (locked scheme)</option>)}
            </select>
          </label>
          <button type="button" className="adm-btn adm-btn-ghost" disabled={draft.vests.length < 2} onClick={() => removeVest(i)} aria-label={`Remove ${vest.name}`}><Trash2 size={16}/></button>
        </li>)}
      </ul>
      <button type="button" className="adm-btn" onClick={addVest}><Plus size={16}/> Add a vest colour</button>
    </section>

    <section className="qo-section">
      <h3>Reflective trims</h3>
      <ul className="qo-list">
        {draft.trims.map((trim, i) => <li key={trim.id} className="qo-row qo-row-trim">
          <span className="qo-chip" style={{ background: trim.color }} aria-hidden="true"/>
          <label>Name<input className="adm-input" value={trim.name} maxLength={40} onChange={event => setTrim(i, { name: event.target.value })}/></label>
          <label>Colour<input type="color" value={trim.color} onChange={event => setTrim(i, { color: event.target.value })}/></label>
          <label>Overall level<NumberInput value={trim.level} min={0} max={130} step={1} onChange={value => setTrim(i, { level: value })} aria-label={`${trim.name} overall level`}/></label>
          <fieldset className="qo-with">
            <legend>Worn with</legend>
            <label><input type="checkbox" checked={!trim.onlyWith.length} onChange={event => setTrim(i, { onlyWith: event.target.checked ? [] : [draft.vests[0].id] })}/> Any vest</label>
            {trim.onlyWith.length > 0 && draft.vests.map(v => <label key={v.id}><input type="checkbox" checked={trim.onlyWith.includes(v.id)} onChange={event => setTrim(i, { onlyWith: event.target.checked ? [...trim.onlyWith, v.id] : trim.onlyWith.filter(id => id !== v.id) })}/> {v.name}</label>)}
          </fieldset>
          <button type="button" className="adm-btn adm-btn-ghost" disabled={draft.trims.length < 2} onClick={() => removeTrim(i)} aria-label={`Remove ${trim.name}`}><Trash2 size={16}/></button>
        </li>)}
      </ul>
      <button type="button" className="adm-btn" onClick={addTrim}><Plus size={16}/> Add a trim colour</button>
    </section>

    {issues.length > 0 && <ul className="adm-error qo-issues" role="alert">{issues.map(issue => <li key={issue}>{issue}</li>)}</ul>}
    <div className="qo-actions">
      <button type="button" className="adm-btn adm-btn-primary" disabled={busy || !changed || issues.length > 0} onClick={() => void post({ action: 'outfits', outfits: draft }, 'Saved. Players get the new schemes the next time they open Quarry Works.')}>
        {busy ? <LoaderCircle className="spin" size={16}/> : null} Save schemes
      </button>
      <button type="button" className="adm-btn adm-btn-ghost" disabled={busy || !changed} onClick={() => { setDraft(saved && structuredClone(saved)); setStatus('') }}>Undo changes</button>
      <button type="button" className="adm-btn adm-btn-ghost" disabled={busy} onClick={() => { if (window.confirm('Replace every scheme with the built-in defaults?')) void post({ action: 'reset-outfits' }, 'Back to the built-in schemes.') }}>
        <RotateCcw size={16}/> Built-in defaults
      </button>
      {status && <span className="adm-help" role="status">{status}</span>}
    </div>
    <p className="adm-help">Built-in schemes: {defaultQuarryOutfits.vests.length} vests and {defaultQuarryOutfits.trims.length} trims, starting with Safety Yellow and Silver reflective.</p>
  </div>
}
