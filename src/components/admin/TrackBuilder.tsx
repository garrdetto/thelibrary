import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from 'react'
import type { KeyboardEvent as ReactKeyboardEvent } from 'react'
import { LAB_TRACK, labTrack, makeConfig } from '../../../modules-src/shorttrack/next/sim/config'
import { Track } from '../../../modules-src/shorttrack/next/sim/track'
import { DELLS_LAYOUT, DELLS_LIMITS, ITEM_KINDS, layoutItems, normalizeDellsLayout } from '../../../modules-src/shorttrack/shared/DellsScenery'
import type { Bends, DellsLayout, ItemKind, ItemSurface, LandStroke, SceneryItem } from '../../../modules-src/shorttrack/shared/DellsScenery'
import type { BuilderTool, Spot } from './TrackBuilderStage'

const TrackBuilderStage = lazy(() => import('./TrackBuilderStage'))
const DRAFT_KEY = 'dells-builder-draft', HISTORY = 60
type Status = { kind: 'idle' | 'busy' | 'ok' | 'error'; text: string }

function makeTrack() {
  const def = labTrack({ radiusFt: LAB_TRACK.radiusFt, bankDeg: LAB_TRACK.bank, straightBankDeg: LAB_TRACK.straightBank })
  return new Track(def, makeConfig(def))
}

const quarterName = (q: number) => {
  const names = ['front stretch', 'turn 1', 'turn 2', 'back stretch', 'turn 3', 'turn 4']
  const k = q < 1 ? 0 : q < 1.5 ? 1 : q < 2 ? 2 : q < 3 ? 3 : q < 3.5 ? 4 : 5
  return names[k]
}
const where = (q: number, lat: number) => `${quarterName(q)}, ${lat < 0 ? `${Math.abs(lat).toFixed(0)} m into the infield` : `${lat.toFixed(0)} m out`}`
const SURFACE_COLOR: Record<ItemSurface, string> = { asphalt: '#3d3f42', gravel: '#8b8578', concrete: '#a9a7a0', grass: '#4f7a3a', dirt: '#7a5a3c' }
const SURFACE_NAME: Record<ItemSurface, string> = { asphalt: 'Asphalt', gravel: 'Gravel', concrete: 'Concrete', grass: 'Grass', dirt: 'Dirt' }
const ADDABLE: ItemKind[] = ['parking', 'infield', 'building', 'spotter', 'concession', 'pressbox']
const SCULPT_TOOLS: Array<[BuilderTool, string]> = [['raise', 'Raise land'], ['lower', 'Lower land'], ['flatten', 'Flatten']]

export default function TrackBuilder() {
  const track = useMemo(makeTrack, [])
  const b: Bends = useMemo(() => ({ L: track.L, TURN: track.TURN, P: track.P, HW: track.HW }), [track])
  const [layout, setLayoutRaw] = useState<DellsLayout>(() => normalizeDellsLayout(DELLS_LAYOUT))
  const [past, setPast] = useState<DellsLayout[]>([])
  const [future, setFuture] = useState<DellsLayout[]>([])
  const [saved, setSaved] = useState<string>('')
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [tool, setTool] = useState<BuilderTool>('move')
  const [brush, setBrush] = useState({ size: 10, strength: 0.6 })
  const [status, setStatus] = useState<Status>({ kind: 'busy', text: 'Loading the saved layout…' })
  const [spot, setSpot] = useState<Spot | null>(null)
  const [ask, setAsk] = useState('')
  const [refs, setRefs] = useState('')
  const [askStatus, setAskStatus] = useState<Status>({ kind: 'idle', text: '' })

  useEffect(() => {
    let live = true
    fetch('/api/track-builder?track=dells', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : Promise.reject(new Error('load')))
      .then((j: { layout: unknown; updatedAt: string | null }) => {
        if (!live) return
        const next = normalizeDellsLayout(j.layout ?? DELLS_LAYOUT)
        setLayoutRaw(next); setSaved(JSON.stringify(next)); setUpdatedAt(j.updatedAt)
        setStatus({ kind: 'idle', text: j.layout ? '' : 'Showing the built-in layout. Nothing has been saved yet.' })
      })
      .catch(() => { if (live) { setSaved(JSON.stringify(normalizeDellsLayout(DELLS_LAYOUT))); setStatus({ kind: 'error', text: 'Could not load the saved layout; showing the built-in one.' }) } })
    return () => { live = false }
  }, [])

  const change = useCallback((next: (l: DellsLayout) => DellsLayout) => {
    setLayoutRaw(l => {
      const n = next(l)
      if (n !== l) { setPast(p => [...p.slice(-HISTORY + 1), l]); setFuture([]) }
      return n
    })
  }, [])
  const undo = () => { const prev = past[past.length - 1]; if (!prev) return; setPast(past.slice(0, -1)); setFuture(f => [layout, ...f]); setLayoutRaw(prev) }
  const redo = () => { const next = future[0]; if (!next) return; setFuture(future.slice(1)); setPast(p => [...p, layout]); setLayoutRaw(next) }

  const items = useMemo(() => layoutItems(layout, b), [layout, b])
  const item = items.find(i => i.id === selected) ?? null
  const dirty = saved !== '' && saved !== JSON.stringify(layout)

  const setItems = (fn: (list: SceneryItem[]) => SceneryItem[]) => change(l => normalizeDellsLayout({ ...l, items: fn(layoutItems(l, b)) }))
  const setItem = (patch: Partial<SceneryItem>) => { if (selected) setItems(list => list.map(i => i.id === selected ? { ...i, ...patch } : i)) }
  const removeItem = () => { if (!item) return; setItems(list => list.filter(i => i.id !== item.id)); setSelected(null) }
  const duplicate = () => {
    if (!item) return
    if (items.length >= DELLS_LIMITS.items) { setStatus({ kind: 'error', text: `At most ${DELLS_LIMITS.items} items.` }); return }
    const id = `${item.kind}-${Date.now().toString(36)}`
    setItems(list => [...list, { ...item, id, name: `${item.name} copy`, lat: item.lat + item.d + 4 }]); setSelected(id)
  }
  const place = (kind: ItemKind, at: Spot) => {
    if (items.length >= DELLS_LIMITS.items) { setStatus({ kind: 'error', text: `At most ${DELLS_LIMITS.items} items.` }); return }
    if (at.lat > -track.HW - track.AP && at.lat < track.HW + 3) { setStatus({ kind: 'error', text: 'That spot is on the track. Click the infield or the land outside the wall.' }); return }
    const K = ITEM_KINDS[kind], id = `${kind}-${Date.now().toString(36)}`, n = items.filter(i => i.kind === kind).length + 1
    setItems(list => [...list, { id, kind, name: n > 1 ? `${K.label} ${n}` : K.label, q: at.q, lat: at.lat, yaw: 0, w: K.w, d: K.d, h: K.h, rise: 0, color: K.color, surface: K.surface }])
    setSelected(id); setTool('move'); setStatus({ kind: 'idle', text: '' })
  }
  const addStrokes = (strokes: LandStroke[]) => {
    change(l => {
      const all = [...(l.strokes ?? []), ...strokes]
      if (all.length > DELLS_LIMITS.strokes) setStatus({ kind: 'error', text: `The land brush keeps the last ${DELLS_LIMITS.strokes} dabs; the oldest were dropped. Use a bigger brush for broad shapes.` })
      return normalizeDellsLayout({ ...l, strokes: all })
    })
  }
  const setPart = <K extends 'hill' | 'boards' | 'metal'>(k: K, patch: Partial<DellsLayout[K]>) => change(l => normalizeDellsLayout({ ...l, [k]: { ...l[k], ...patch } }))

  const onKey = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    const tag = (e.target as HTMLElement).tagName
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); if (e.shiftKey) redo(); else undo(); return }
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); redo(); return }
    if ((e.key === 'Delete' || e.key === 'Backspace') && item) { e.preventDefault(); removeItem(); return }
    if (e.key === 'Escape') { setSelected(null); setTool('move') }
    const keys: Record<string, BuilderTool> = { g: 'move', r: 'turn', '1': 'raise', '2': 'lower', '3': 'flatten' }
    if (keys[e.key.toLowerCase()]) setTool(keys[e.key.toLowerCase()])
  }

  const post = async (body: unknown) => {
    const r = await fetch('/api/track-builder', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    const j = await r.json().catch(() => ({})) as { layout?: unknown; updatedAt?: string | null; error?: string }
    if (!r.ok) throw new Error(j.error || 'The layout could not be saved.')
    return j
  }
  const save = async () => {
    setStatus({ kind: 'busy', text: 'Saving…' })
    try {
      const j = await post({ action: 'save', layout })
      const next = normalizeDellsLayout(j.layout); setLayoutRaw(next); setSaved(JSON.stringify(next)); setUpdatedAt(j.updatedAt ?? null)
      setStatus({ kind: 'ok', text: 'Saved. The Setup Lab test track uses it from the next time Test on track opens.' })
    } catch (error) { setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'The layout could not be saved.' }) }
  }
  const reset = async () => {
    if (!window.confirm('Go back to the built-in Dells layout? Your saved land shaping, items and settings are replaced.')) return
    setStatus({ kind: 'busy', text: 'Resetting…' })
    try {
      await post({ action: 'reset' })
      const next = normalizeDellsLayout(DELLS_LAYOUT); change(() => next); setSaved(JSON.stringify(next)); setUpdatedAt(null); setSelected(null)
      setStatus({ kind: 'ok', text: 'Back to the built-in layout.' })
    } catch (error) { setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'Reset failed.' }) }
  }
  const preview = () => {
    try { sessionStorage.setItem(DRAFT_KEY, JSON.stringify(layout)) } catch { /* preview falls back to the saved layout */ }
    window.open('/modules/shorttrack.html?lab=1&builder=1', '_blank', 'noopener')
  }

  const sendToPc = async () => {
    const what = ask.trim()
    if (!what) { setAskStatus({ kind: 'error', text: 'Describe the item or change first.' }); return }
    const at = item ? { q: item.q, lat: item.lat } : spot
    const place = at ? `Place it at quarter ${at.q.toFixed(3)} of the lap (${where(at.q, at.lat)}), ${at.lat.toFixed(1)} m from the track centreline${item ? `, where the placed item "${item.name}" stands` : ''}.` : 'No spot was marked; place it where it fits best.'
    const pics = refs.split(/\s+/).filter(u => /^https?:\/\//.test(u)).slice(0, 8)
    const text = [
      'Track builder request for the Setup Lab test track (Dells Raceway Park scenery, modules-src/shorttrack/dells-raceway.js, dells-items.ts and shared/DellsScenery.ts).',
      `Make or change: ${what}`,
      place,
      pics.length ? `Reference pictures (download and look at them): ${pics.join(' ')}` : '',
      'Build the model with Meshy and/or clean it up in Blender on the laptop runner if a model is needed, then place it in the Dells scenery so it sits on the ground the Track builder layout gives.',
    ].filter(Boolean).join('\n')
    setAskStatus({ kind: 'busy', text: 'Sending to Claude on your PC…' })
    try {
      const r = await fetch('/api/site-changes', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'send', text, autoMerge: false, runner: 'laptop' }) })
      const j = await r.json().catch(() => ({})) as { error?: string }
      if (!r.ok) throw new Error(j.error || 'The request could not be sent.')
      setAsk(''); setAskStatus({ kind: 'ok', text: 'Sent. Follow it in Site changes; it opens a pull request for you to publish.' })
    } catch (error) { setAskStatus({ kind: 'error', text: error instanceof Error ? error.message : 'The request could not be sent.' }) }
  }

  const H = layout.hill, B = layout.boards, M = layout.metal, Lm = DELLS_LIMITS
  const field = (label: string, value: number, range: readonly [number, number], step: number, set: (v: number) => void, unit = '') => (
    <label className="tb-field"><span>{label}</span>
      <input type="range" min={range[0]} max={range[1]} step={step} value={value} onChange={e => set(Number(e.target.value))}/>
      <input type="number" min={range[0]} max={range[1]} step={step} value={Number(value.toFixed(3))} onChange={e => { const v = Number(e.target.value); if (Number.isFinite(v)) set(v) }}/>
      <em>{unit}</em>
    </label>
  )
  const toolButton = (t: BuilderTool, label: string, key?: string) => (
    <button key={t} type="button" className={tool === t ? 'is-on' : ''} aria-pressed={tool === t} onClick={() => setTool(t)} title={key ? `${label} (${key})` : label}>{label}</button>
  )
  const help = tool === 'move' ? 'Click an item to select it, then drag the arrows to move it. Drag empty space to turn the camera, right-drag to pan, scroll to zoom.'
    : tool === 'turn' ? 'Click an item, then drag the ring to turn it.'
    : tool === 'raise' || tool === 'lower' || tool === 'flatten' ? `Click or drag on the land outside the wall to ${tool === 'flatten' ? 'flatten it to the height where you start' : `${tool} it`}. Right-drag turns the camera; the track and walkway never move.`
    : `Click the land or the infield to place the ${ITEM_KINDS[tool].label.toLowerCase()}. Right-drag turns the camera.`

  return (
    <div className="track-builder" onKeyDown={onKey} tabIndex={-1}>
      <div className="tb-toolbar" role="toolbar" aria-label="Track builder tools">
        <div className="tb-group"><span>Edit</span>{toolButton('move', 'Select & move', 'G')}{toolButton('turn', 'Turn', 'R')}</div>
        <div className="tb-group"><span>Land</span>{SCULPT_TOOLS.map(([t, l], i) => toolButton(t, l, String(i + 1)))}</div>
        <div className="tb-group"><span>Add</span>{ADDABLE.map(k => toolButton(k, ITEM_KINDS[k].label))}</div>
        <div className="tb-group"><button type="button" onClick={undo} disabled={!past.length} title="Undo (Ctrl+Z)">Undo</button><button type="button" onClick={redo} disabled={!future.length} title="Redo (Ctrl+Y)">Redo</button></div>
      </div>
      {(tool === 'raise' || tool === 'lower' || tool === 'flatten') && (
        <div className="tb-brush">
          {field('Brush size', brush.size, Lm.strokeR, 1, v => setBrush(x => ({ ...x, size: v })), 'm')}
          {field('Strength', brush.strength, [0.1, 3], 0.1, v => setBrush(x => ({ ...x, strength: v })), tool === 'flatten' ? '' : 'm a dab')}
        </div>
      )}
      <p className="tb-help">{help}</p>
      <div className="tb-layout">
        <div className="tb-map">
          <Suspense fallback={<div className="tb-stage tb-loading">Loading the 3D view…</div>}>
            <TrackBuilderStage track={track} layout={layout} selected={selected} tool={tool} brush={brush}
              onSelect={setSelected} onSpot={setSpot} onPlace={place} onStrokes={addStrokes}
              onMoveItem={(id, at) => setItems(list => list.map(i => i.id === id ? { ...i, ...at } : i))}/>
          </Suspense>
          <div className="tb-actions">
            <button type="button" onClick={save} disabled={status.kind === 'busy' || !dirty}>Save to the site</button>
            <button type="button" onClick={preview}>Drive it (preview)</button>
            <button type="button" onClick={() => { const s = normalizeDellsLayout(JSON.parse(saved || 'null') ?? DELLS_LAYOUT); change(() => s); setSelected(null) }} disabled={!dirty}>Undo unsaved changes</button>
            <button type="button" onClick={reset}>Back to built-in layout</button>
          </div>
          <p className={`tb-status tb-${status.kind}`} role="status">{status.text || (dirty ? 'Unsaved changes.' : updatedAt ? `Saved ${new Date(updatedAt).toLocaleString()}.` : '')}</p>
        </div>
        <div className="tb-side">
          <section>
            <h3>Selected item</h3>
            {!item && <p className="tb-note">Click an item in the 3D view or the list below, or pick something under Add and click where it goes.</p>}
            {item && <>
              <label className="tb-field"><span>Name</span><input type="text" maxLength={60} value={item.name} onChange={e => setItem({ name: e.target.value })}/></label>
              <p className="tb-note">{ITEM_KINDS[item.kind].label} · {where(item.q, item.lat)}</p>
              {field('Width', item.w, Lm.itemSize, 0.5, v => setItem({ w: v }), 'm')}
              {field('Depth', item.d, Lm.itemSize, 0.5, v => setItem({ d: v }), 'm')}
              {item.kind !== 'parking' && item.kind !== 'infield' && field(item.kind === 'spotter' ? 'Deck height' : 'Height', item.h, [1, Lm.itemHeight[1]], 0.25, v => setItem({ h: v }), 'm')}
              {field('Turn', item.yaw, [-180, 180], 1, v => setItem({ yaw: v }), '°')}
              {field('Raise above ground', item.rise, Lm.rise, 0.25, v => setItem({ rise: v }), 'm')}
              {field('Along the lap', item.q, [0, 3.9999], 0.001, v => setItem({ q: v }), 'lap ¼')}
              {field('Out from centre', item.lat, Lm.itemLat, 0.5, v => setItem({ lat: v }), 'm')}
              {(item.kind === 'parking' || item.kind === 'infield') && (
                <label className="tb-field"><span>Surface</span>
                  <select value={item.surface} onChange={e => { const s = e.target.value as ItemSurface; setItem({ surface: s, color: SURFACE_COLOR[s] }) }}>
                    {(Object.keys(SURFACE_NAME) as ItemSurface[]).map(s => <option key={s} value={s}>{SURFACE_NAME[s]}</option>)}
                  </select>
                </label>
              )}
              <label className="tb-field"><span>Colour</span><input type="color" value={item.color} onChange={e => setItem({ color: e.target.value })}/></label>
              <div className="tb-row">
                <button type="button" onClick={duplicate}>Duplicate</button>
                <button type="button" className="tb-danger" onClick={removeItem}>Remove</button>
              </div>
              <p className="tb-note">Parking lots, buildings and towers outside the wall level the land under them. Moving one re-levels it.</p>
            </>}
          </section>
          <section>
            <h3>Items ({items.length})</h3>
            <ul className="tb-list">
              {items.map(i => <li key={i.id}><button type="button" className={i.id === selected ? 'is-on' : ''} onClick={() => { setSelected(i.id); if (tool !== 'turn') setTool('move') }}>{i.name}<small>{ITEM_KINDS[i.kind].label}</small></button></li>)}
            </ul>
          </section>
          <section>
            <h3>Land</h3>
            <p className="tb-note">{layout.strokes?.length ? `${layout.strokes.length} brush dabs.` : 'No brush work yet.'}{layout.areas?.length ? ` ${layout.areas.length} raised or lowered areas from the old map.` : ''}</p>
            <div className="tb-row">
              <button type="button" disabled={!layout.strokes?.length} onClick={() => change(l => ({ ...l, strokes: [] }))}>Clear brush work</button>
              {!!layout.areas?.length && <button type="button" onClick={() => change(l => ({ ...l, areas: [] }))}>Clear old areas</button>}
            </div>
          </section>
          <section>
            <h3>Hillside (turn 4 to turn 2)</h3>
            <label className="tb-row">
              <input type="checkbox" checked={layout.lidar !== false} onChange={e => { const lidar = e.currentTarget.checked; change(l => normalizeDellsLayout({ ...l, lidar })) }} />
              Real Dells land from lidar (USGS 3DEP)
            </label>
            <p className="tb-note">{layout.lidar !== false ? 'The land around the track is the real ground at Dells Raceway Park. Turn this off to use the drawn hillside below.' : 'Using the drawn hillside below.'}</p>
            {field('Grade', H.gradeDeg, Lm.gradeDeg, 1, v => setPart('hill', { gradeDeg: v }), '°')}
            {field('Slope length', H.climb, Lm.climb, 0.5, v => setPart('hill', { climb: v }), 'm')}
            {field('Flat top', H.top, Lm.top, 1, v => setPart('hill', { top: v }), 'm')}
            {field('Back slope', H.back, Lm.back, 1, v => setPart('hill', { back: v }), 'm')}
            {field('Starts', H.from, Lm.from, 0.05, v => setPart('hill', { from: v }), 'lap ¼')}
            {field('Ends', H.to, Lm.to, 0.05, v => setPart('hill', { to: v }), 'lap ¼')}
            {field('Taper to wall', H.taper ?? 0.3, [0, 1], 0.05, v => setPart('hill', { taper: v }), 'lap ¼')}
            <p className="tb-note">Hill height {(Math.tan(H.gradeDeg * Math.PI / 180) * H.climb).toFixed(1)} m.</p>
          </section>
          <section>
            <h3>Plank bleachers</h3>
            {field('Rows', B.rows, Lm.rows, 1, v => setPart('boards', { rows: v }))}
            {field('First row out', B.firstRow, Lm.firstRow, 0.1, v => setPart('boards', { firstRow: v }), 'm')}
            {field('Row spacing', B.pitch, Lm.pitch, 0.05, v => setPart('boards', { pitch: v }), 'm')}
            {field('Start', B.from, Lm.from, 0.05, v => setPart('boards', { from: v }), 'lap ¼')}
            {field('End', B.to, Lm.to, 0.05, v => setPart('boards', { to: v }), 'lap ¼')}
          </section>
          <section>
            <h3>Metal grandstand</h3>
            {field('Centre', M.at, Lm.metalAt, 0.01, v => setPart('metal', { at: v }), 'lap ¼')}
            {field('Width', M.width, Lm.width, 1, v => setPart('metal', { width: v }), 'm')}
            {field('Height', M.height, Lm.height, 0.5, v => setPart('metal', { height: v }), 'm')}
            {field('Rows', M.rows, Lm.metalRows, 1, v => setPart('metal', { rows: v }))}
            {field('Set back', M.setBack, Lm.setBack, 0.5, v => setPart('metal', { setBack: v }), 'm')}
          </section>
          <section>
            <h3>Make an item with AI on your PC</h3>
            <p className="tb-note">Claude runs on your laptop runner with Meshy and Blender, builds the item or tweaks the scenery, and opens a pull request you publish from Site changes. {item ? `It goes where "${item.name}" stands.` : spot ? `Marked spot: ${where(spot.q, spot.lat)}.` : 'Click the land in Select mode to mark where it goes.'} For reference pictures made on your PC, use <a href="#admin/pc-images">PC images</a>.</p>
            <label className="tb-field tb-wide"><span>What to make or change</span><textarea rows={4} maxLength={4000} value={ask} onChange={e => setAsk(e.target.value)} placeholder="e.g. a two-storey wooden concession stand with a green metal roof behind the plank bleachers"/></label>
            <label className="tb-field tb-wide"><span>Reference picture links (optional)</span><textarea rows={2} maxLength={3000} value={refs} onChange={e => setRefs(e.target.value)} placeholder="https://…"/></label>
            <button type="button" onClick={sendToPc} disabled={askStatus.kind === 'busy'}>Send to Claude on my PC</button>
            {askStatus.text && <p className={`tb-status tb-${askStatus.kind}`} role="status">{askStatus.text}</p>}
          </section>
        </div>
      </div>
    </div>
  )
}
