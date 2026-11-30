import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { PointerEvent as ReactPointerEvent } from 'react'
import { LAB_TRACK, labTrack, makeConfig } from '../../../modules-src/shorttrack/next/sim/config'
import { Track } from '../../../modules-src/shorttrack/next/sim/track'
import { DELLS_LAYOUT, DELLS_LIMITS, groundY, hillFoot, landReach, normalizeDellsLayout, quarterS } from '../../../modules-src/shorttrack/shared/DellsScenery'
import type { Bends, DellsLayout, TerrainArea } from '../../../modules-src/shorttrack/shared/DellsScenery'

const CANVAS_W = 960, CANVAS_H = 620, WALL_TOP = 2, DRAFT_KEY = 'dells-builder-draft'
type Spot = { s: number; lat: number }
type Status = { kind: 'idle' | 'busy' | 'ok' | 'error'; text: string }

function makeTrack() {
  const def = labTrack({ radiusFt: LAB_TRACK.radiusFt, bankDeg: LAB_TRACK.bank, straightBankDeg: LAB_TRACK.straightBank })
  return new Track(def, makeConfig(def))
}

function quarterOf(s: number, b: Bends): number {
  const starts = [0, b.L, b.L + b.TURN, 2 * b.L + b.TURN], lens = [b.L, b.TURN, b.L, b.TURN]
  const u = ((s % b.P) + b.P) % b.P
  for (let k = 3; k >= 0; k--) if (u >= starts[k]) return k + (u - starts[k]) / lens[k]
  return 0
}

const round = (v: number, step: number) => Math.round(v / step) * step
const quarterName = (q: number) => {
  const names = ['front stretch', 'turn 1', 'turn 2', 'back stretch', 'turn 3', 'turn 4']
  const k = q < 1 ? 0 : q < 1.5 ? 1 : q < 2 ? 2 : q < 3 ? 3 : q < 3.5 ? 4 : 5
  return names[k]
}

export default function TrackBuilder() {
  const track = useMemo(makeTrack, [])
  const b: Bends = useMemo(() => ({ L: track.L, TURN: track.TURN, P: track.P, HW: track.HW }), [track])
  const [layout, setLayout] = useState<DellsLayout>(() => normalizeDellsLayout(DELLS_LAYOUT))
  const [saved, setSaved] = useState<string>('')
  const [updatedAt, setUpdatedAt] = useState<string | null>(null)
  const [selected, setSelected] = useState<string | null>(null)
  const [status, setStatus] = useState<Status>({ kind: 'busy', text: 'Loading the saved layout…' })
  const [drag, setDrag] = useState<{ a: Spot; b: Spot } | null>(null)
  const [spot, setSpot] = useState<Spot | null>(null)
  const [ask, setAsk] = useState('')
  const [refs, setRefs] = useState('')
  const [askStatus, setAskStatus] = useState<Status>({ kind: 'idle', text: '' })
  const canvas = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    let live = true
    fetch('/api/track-builder?track=dells', { credentials: 'same-origin' }).then(r => r.ok ? r.json() : Promise.reject(new Error('load')))
      .then((j: { layout: unknown; updatedAt: string | null }) => {
        if (!live) return
        const next = normalizeDellsLayout(j.layout ?? DELLS_LAYOUT)
        setLayout(next); setSaved(JSON.stringify(next)); setUpdatedAt(j.updatedAt)
        setStatus({ kind: 'idle', text: j.layout ? '' : 'Showing the built-in layout. Nothing has been saved yet.' })
      })
      .catch(() => { if (live) { setSaved(JSON.stringify(normalizeDellsLayout(DELLS_LAYOUT))); setStatus({ kind: 'error', text: 'Could not load the saved layout; showing the built-in one.' }) } })
    return () => { live = false }
  }, [])

  const view = useMemo(() => {
    const reach = Math.max(landReach(layout, b), hillFoot(b) + 60)
    const w = track.L + 2 * (track.R + reach), h = 2 * (track.R + reach)
    const scale = Math.min(CANVAS_W / w, CANVAS_H / h)
    return { reach, scale, toPx: (x: number, z: number) => [CANVAS_W / 2 + x * scale, CANVAS_H / 2 - z * scale] as const, toWorld: (px: number, py: number) => [(px - CANVAS_W / 2) / scale, -(py - CANVAS_H / 2) / scale] as const }
  }, [layout, b, track])

  const project = useCallback((x: number, z: number): Spot => {
    const { L, R, TURN } = track
    if (x >= L / 2) { const a = Math.atan2(z, x - L / 2); return { s: L + (Math.PI / 2 - a) * R, lat: Math.hypot(x - L / 2, z) - R } }
    if (x <= -L / 2) { const a = Math.atan2(-z, -(x + L / 2)); return { s: 2 * L + TURN + (Math.PI / 2 - a) * R, lat: Math.hypot(x + L / 2, z) - R } }
    return z >= 0 ? { s: x + L / 2, lat: z - R } : { s: L + TURN + (L / 2 - x), lat: -z - R }
  }, [track])

  const areas = layout.areas ?? []
  const area = areas.find(a => a.id === selected) ?? null
  const dirty = saved !== '' && saved !== JSON.stringify(layout)

  useEffect(() => {
    const cv = canvas.current, ctx = cv?.getContext('2d')
    if (!cv || !ctx) return
    ctx.fillStyle = '#5d7d45'; ctx.fillRect(0, 0, CANVAS_W, CANVAS_H)
    const cell = 4, foot = hillFoot(b)
    for (let py = 0; py < CANVAS_H; py += cell) for (let px = 0; px < CANVAS_W; px += cell) {
      const [x, z] = view.toWorld(px + cell / 2, py + cell / 2)
      const p = project(x, z)
      if (p.lat < foot) continue
      const y = groundY(p.s, p.lat, WALL_TOP, layout, b)
      if (Math.abs(y) < 0.05) continue
      if (y > 0) { const t = Math.min(1, y / 25); ctx.fillStyle = `rgb(${Math.round(93 + 120 * t)},${Math.round(125 + 90 * t)},${Math.round(69 + 60 * t)})` }
      else { const t = Math.min(1, -y / 10); ctx.fillStyle = `rgb(${Math.round(93 - 40 * t)},${Math.round(110 - 30 * t)},${Math.round(80 + 60 * t)})` }
      ctx.fillRect(px, py, cell, cell)
    }
    const ring = (lat: number) => { ctx.beginPath(); for (let s = 0; s <= track.P; s += 2) { const c = track.center(s), [px, py] = view.toPx(c.x + c.nx * lat, c.z + c.nz * lat); if (s === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py) } ctx.closePath() }
    ring(track.HW); ctx.fillStyle = '#3b3d40'; ctx.fill()
    ring(-track.HW - track.AP); ctx.fillStyle = '#5d7d45'; ctx.fill()
    ring(track.HW); ctx.strokeStyle = '#f4f4f4'; ctx.lineWidth = 2; ctx.stroke()
    const band = (q0: number, q1: number, lat0: number, lat1: number, fill: string, stroke?: string) => {
      const s0 = quarterS(q0, b), span = ((quarterS(q1, b) - s0) % b.P + b.P) % b.P || b.P
      ctx.beginPath()
      for (let i = 0; i <= 40; i++) { const c = track.center(s0 + span * i / 40), [px, py] = view.toPx(c.x + c.nx * lat0, c.z + c.nz * lat0); if (i === 0) ctx.moveTo(px, py); else ctx.lineTo(px, py) }
      for (let i = 40; i >= 0; i--) { const c = track.center(s0 + span * i / 40), [px, py] = view.toPx(c.x + c.nx * lat1, c.z + c.nz * lat1); ctx.lineTo(px, py) }
      ctx.closePath(); ctx.fillStyle = fill; ctx.fill()
      if (stroke) { ctx.strokeStyle = stroke; ctx.lineWidth = 2; ctx.stroke() }
    }
    const B = layout.boards, M = layout.metal, H = layout.hill
    band(B.from, B.to, foot + B.firstRow, foot + B.firstRow + B.rows * B.pitch, 'rgba(156,122,82,0.85)')
    const radius = b.TURN / Math.PI, front = foot + H.climb + M.setBack, dq = (M.width * radius) / (radius + front) / 2 / b.TURN * 0.5
    band(M.at - dq, M.at + dq, front, front + M.rows * M.depth, 'rgba(195,200,205,0.95)')
    band(layout.pits.lot[0], layout.pits.lot[1], b.HW + layout.pits.inner, b.HW + layout.pits.outer, 'rgba(70,72,76,0.8)')
    for (const a of areas) band(a.from, a.to, a.inner, a.outer, a.height >= 0 ? 'rgba(255,214,90,0.18)' : 'rgba(90,160,255,0.2)', a.id === selected ? '#ffd23f' : 'rgba(255,255,255,0.7)')
    if (drag) {
      const q0 = quarterOf(Math.min(drag.a.s, drag.b.s), b), q1 = quarterOf(Math.max(drag.a.s, drag.b.s), b)
      band(q0, q1, Math.max(foot, Math.min(drag.a.lat, drag.b.lat)), Math.max(drag.a.lat, drag.b.lat), 'rgba(255,255,255,0.25)', '#ffffff')
    }
    if (spot) { const c = track.center(spot.s), [px, py] = view.toPx(c.x + c.nx * spot.lat, c.z + c.nz * spot.lat); ctx.fillStyle = '#e8432f'; ctx.beginPath(); ctx.arc(px, py, 6, 0, Math.PI * 2); ctx.fill() }
    const label = (q: number, text: string) => { const c = track.center(quarterS(q, b)), [px, py] = view.toPx(c.x - c.nx * (track.R * 0.55), c.z - c.nz * (track.R * 0.55)); ctx.fillStyle = '#ffffff'; ctx.font = '12px system-ui, sans-serif'; ctx.textAlign = 'center'; ctx.fillText(text, px, py) }
    label(0.5, 'Front stretch'); label(1.25, 'T1'); label(1.75, 'T2'); label(2.5, 'Back stretch'); label(3.25, 'T3'); label(3.75, 'T4')
  }, [layout, view, project, track, b, areas, selected, drag, spot])

  const eventSpot = (e: ReactPointerEvent<HTMLCanvasElement>): Spot => {
    const r = e.currentTarget.getBoundingClientRect()
    const [x, z] = view.toWorld((e.clientX - r.left) * CANVAS_W / r.width, (e.clientY - r.top) * CANVAS_H / r.height)
    return project(x, z)
  }
  const onDown = (e: ReactPointerEvent<HTMLCanvasElement>) => { const p = eventSpot(e); e.currentTarget.setPointerCapture(e.pointerId); setDrag({ a: p, b: p }) }
  const onMove = (e: ReactPointerEvent<HTMLCanvasElement>) => { if (drag) setDrag({ a: drag.a, b: eventSpot(e) }) }
  const onUp = (e: ReactPointerEvent<HTMLCanvasElement>) => {
    if (!drag) return
    const end = eventSpot(e), start = drag.a
    setDrag(null)
    const along = Math.min(Math.abs(end.s - start.s), b.P - Math.abs(end.s - start.s))
    if (along < 3 && Math.abs(end.lat - start.lat) < 3) {
      setSpot(end)
      const hit = areas.find(a => { const s0 = quarterS(a.from, b), span = ((quarterS(a.to, b) - s0) % b.P + b.P) % b.P, u = ((end.s - s0) % b.P + b.P) % b.P; return u <= span && end.lat >= Math.min(a.inner, a.outer) && end.lat <= Math.max(a.inner, a.outer) })
      setSelected(hit ? hit.id : null)
      return
    }
    if (areas.length >= DELLS_LIMITS.areas) { setStatus({ kind: 'error', text: `At most ${DELLS_LIMITS.areas} areas.` }); return }
    const foot = hillFoot(b), wrap = Math.abs(end.s - start.s) > b.P / 2
    const sA = wrap ? Math.max(start.s, end.s) : Math.min(start.s, end.s), sB = wrap ? Math.min(start.s, end.s) : Math.max(start.s, end.s)
    const id = `area-${Date.now().toString(36)}`
    const next: TerrainArea = {
      id, name: `Area ${areas.length + 1}`, from: round(quarterOf(sA, b), 0.005), to: round(quarterOf(sB, b), 0.005),
      inner: round(Math.max(foot, Math.min(start.lat, end.lat)), 0.5), outer: round(Math.min(DELLS_LIMITS.areaLat[1], Math.max(foot + 2, start.lat, end.lat)), 0.5), height: 3, grade: 30,
    }
    setLayout(l => ({ ...l, areas: [...(l.areas ?? []), next] })); setSelected(id)
  }

  const setArea = (patch: Partial<TerrainArea>) => setLayout(l => ({ ...l, areas: (l.areas ?? []).map(a => a.id === selected ? { ...a, ...patch } : a) }))
  const setPart = <K extends 'hill' | 'boards' | 'metal'>(k: K, patch: Partial<DellsLayout[K]>) => setLayout(l => normalizeDellsLayout({ ...l, [k]: { ...l[k], ...patch } }))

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
      const next = normalizeDellsLayout(j.layout); setLayout(next); setSaved(JSON.stringify(next)); setUpdatedAt(j.updatedAt ?? null)
      setStatus({ kind: 'ok', text: 'Saved. The Setup Lab test track uses it from the next time Test on track opens.' })
    } catch (error) { setStatus({ kind: 'error', text: error instanceof Error ? error.message : 'The layout could not be saved.' }) }
  }
  const reset = async () => {
    if (!window.confirm('Go back to the built-in Dells layout? Your saved areas and settings are replaced.')) return
    setStatus({ kind: 'busy', text: 'Resetting…' })
    try {
      await post({ action: 'reset' })
      const next = normalizeDellsLayout(DELLS_LAYOUT); setLayout(next); setSaved(JSON.stringify(next)); setUpdatedAt(null); setSelected(null)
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
    const where = spot ? `Place it at about ${spot.s.toFixed(0)} m along the lap (${quarterName(quarterOf(spot.s, b))}, quarter ${quarterOf(spot.s, b).toFixed(3)}), ${spot.lat.toFixed(1)} m out from the track centreline.` : 'No spot was marked on the map; place it where it fits best.'
    const pics = refs.split(/\s+/).filter(u => /^https?:\/\//.test(u)).slice(0, 8)
    const text = [
      'Track builder request for the Setup Lab test track (Dells Raceway Park scenery, modules-src/shorttrack/dells-raceway.js and shared/DellsScenery.ts).',
      `Make or change: ${what}`,
      where,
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

  return (
    <div className="track-builder">
      <p className="tb-help">Drag on the map to select an area outside the wall, then set how high to raise it (or a negative height to lower it) and the grade of its sides. Click a spot to mark where a new item should go. Laps run counter-clockwise from the start of the front stretch.</p>
      <div className="tb-layout">
        <div className="tb-map">
          <canvas ref={canvas} width={CANVAS_W} height={CANVAS_H} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} aria-label="Top-down map of the Setup Lab test track. Drag to select an area, click to mark a spot." role="img"/>
          <div className="tb-legend"><span className="tb-sw tb-hill"/>Raised land <span className="tb-sw tb-low"/>Lowered land <span className="tb-sw tb-wood"/>Plank bleachers <span className="tb-sw tb-metal"/>Metal grandstand <span className="tb-sw tb-pit"/>Pits</div>
          <div className="tb-actions">
            <button type="button" onClick={save} disabled={status.kind === 'busy' || !dirty}>Save to the site</button>
            <button type="button" onClick={preview}>Preview in 3D</button>
            <button type="button" onClick={() => { const s = normalizeDellsLayout(JSON.parse(saved || 'null') ?? DELLS_LAYOUT); setLayout(s); setSelected(null) }} disabled={!dirty}>Undo unsaved changes</button>
            <button type="button" onClick={reset}>Back to built-in layout</button>
          </div>
          <p className={`tb-status tb-${status.kind}`} role="status">{status.text || (dirty ? 'Unsaved changes.' : updatedAt ? `Saved ${new Date(updatedAt).toLocaleString()}.` : '')}</p>
        </div>
        <div className="tb-side">
          <section>
            <h3>Selected area</h3>
            {!area && <p className="tb-note">{areas.length ? 'Click an area on the map, or drag to make a new one.' : 'Drag on the map to make your first area.'}</p>}
            {area && <>
              <label className="tb-field"><span>Name</span><input type="text" maxLength={60} value={area.name} onChange={e => setArea({ name: e.target.value })}/></label>
              {field('Height', area.height, Lm.areaHeight, 0.25, v => setArea({ height: v }), 'm')}
              {field('Grade', area.grade, Lm.areaGrade, 1, v => setArea({ grade: v }), '°')}
              {field('Starts', area.from, [0, 4], 0.005, v => setArea({ from: v }), 'lap ¼')}
              {field('Ends', area.to, [0, 4], 0.005, v => setArea({ to: v }), 'lap ¼')}
              {field('Inner edge', area.inner, [hillFoot(b), Lm.areaLat[1]], 0.5, v => setArea({ inner: v }), 'm')}
              {field('Outer edge', area.outer, [hillFoot(b), Lm.areaLat[1]], 0.5, v => setArea({ outer: v }), 'm')}
              <p className="tb-note">{quarterName(area.from)} to {quarterName(area.to)}. Lap quarters: 0–1 front stretch, 1–2 turns 1–2, 2–3 back stretch, 3–4 turns 3–4.</p>
              <button type="button" className="tb-danger" onClick={() => { setLayout(l => ({ ...l, areas: (l.areas ?? []).filter(a => a.id !== area.id) })); setSelected(null) }}>Remove this area</button>
            </>}
          </section>
          <section>
            <h3>Hillside (turn 4 to turn 2)</h3>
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
            <p className="tb-note">Claude runs on your laptop runner with Meshy and Blender, builds the item or tweaks the scenery, and opens a pull request you publish from Site changes. {spot ? `Marked spot: ${quarterName(quarterOf(spot.s, b))}, ${spot.lat.toFixed(0)} m out.` : 'Click the map to mark where it goes.'} For reference pictures made on your PC, use <a href="#admin/pc-images">PC images</a>.</p>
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
