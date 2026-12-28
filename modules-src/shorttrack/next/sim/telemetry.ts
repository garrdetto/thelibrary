import { aiConsts, aiLine } from './ai'
import { createCar } from './car'
import type { RaceLine, SimCar } from './car'
import { AI_LEVELS, STEP } from './config'
import type { Config, Difficulty, TrackDef } from './config'
import { clamp, mod, rng } from './math'
import { beginRace, createWorld, tick } from './race'
import type { World } from './world'

/**
 * Racing-line telemetry (next vehicle model, asphalt).
 *
 * The player's clean laps are recorded as snapshots every `TELEMETRY.interval` s of simulated time
 * (`{x, y, angle, speed, throttle, brake}`, `y` being the sim's z), the 20 quickest per track are kept
 * (`addLap`, persisted by the module in localStorage under `sts_telemetry_<record key>`), and each AI car is handed one of
 * them at the green as its racing line: the path it steers along and the speeds and braking zones it drives to, times
 * its own `lineSkill` (`LINE_SKILL`). With fewer than 20 player laps the rest of the 20 are baseline laps: variants of
 * the track's minimum-curvature line (`BASE_VARIANTS`), each driven once, headless, by an AI test driver at the grip limit
 * and recorded the same way (`baselineLaps`), so the field races properly on a track nobody has driven yet.
 */
export const TELEMETRY = { interval: 0.05, top: 20, version: 1, format: 'sts-telemetry' }

/** One snapshot: world x, world y (the sim's z), heading (rad), speed (m/s), throttle and brake (0..1). */
export type TelemetrySample = [x: number, y: number, angle: number, speed: number, throttle: number, brake: number]
export type TelemetryLap = { v: 1; track: string; lapTime: number; date: number; source: 'player' | 'baseline'; vehicle?: string; line?: { apex: number; wall: number }; samples: TelemetrySample[] }
export type TelemetryFile = { format: string; version: number; track: string; laps: TelemetryLap[] }

/**
 * Per-car speed multiplier on its line's recorded speeds, drawn per level and spread evenly across the field so the
 * cars string out instead of running in a block. `bounds` holds every draw (and any admin override) inside 0.88..1.03.
 */
export const LINE_SKILL: Record<Difficulty, [number, number]> & { bounds: [number, number] } = { easy: [0.96, 0.99], medium: [0.99, 1.02], hard: [1.02, 1.05], bounds: [0.88, 1.06] }

/** Line variants for the baseline laps: `apex` lifts the line off the apron in the turns (m), `wall` brings it down off the wall on the straights (m). */
export const BASE_VARIANTS: { apex: number; wall: number }[] = [
  { apex: 0, wall: 0 }, { apex: 0.45, wall: 0 }, { apex: 0, wall: 0.5 }, { apex: 0.45, wall: 0.5 }, { apex: 0.9, wall: 0.25 },
]

const r2 = (x: number) => Math.round(x * 100) / 100
const r3 = (x: number) => Math.round(x * 1000) / 1000

/**
 * Records one car's laps. Call `step` after every simulation step; a lap that ends clean (green flag or Time Attack,
 * driven by the player, no hit, no reset, never on autopilot, every snapshot taken) comes back from `step` once.
 */
export class TelemetryRecorder {
  private buf: TelemetrySample[] = []
  private t = 0
  private next = 0
  private cross = -1
  private dirty = true
  private dmg = 0
  constructor(readonly track: string, readonly o: { requireClean?: boolean; vehicle?: string } = {}) {}

  /** Throws away the lap in progress (a reset, a pause or a new race). */
  drop(): void {
    this.buf = []
    this.dirty = true
    this.cross = -1
  }

  step(w: World, c: SimCar, dt: number): TelemetryLap | null {
    const ph = w.race.ph, clean = this.o.requireClean !== false
    const dmg = c.dmg.f + c.dmg.r + c.dmg.l + c.dmg.rt
    if (clean) {
      if (dmg > this.dmg + 1e-6 || c.auto || (ph !== 'green' && ph !== 'attack')) this.dirty = true
      for (const e of w.events) if ((e.t === 'impact' || e.t === 'reset') && e.id === c.id) this.dirty = true
    }
    this.dmg = dmg
    let out: TelemetryLap | null = null
    if (c.cross !== this.cross) {
      const done = this.cross >= 2 && c.cross === this.cross + 1 && c.lastLap != null
      if (done && (!this.dirty || !clean) && this.buf.length > 20) {
        out = { v: 1, track: this.track, lapTime: r3(c.lastLap as number), date: Date.now(), source: this.o.requireClean === false ? 'baseline' : 'player', ...(this.o.vehicle ? { vehicle: this.o.vehicle } : {}), samples: this.buf }
      }
      this.cross = c.cross
      this.buf = []
      this.t = 0
      this.next = 0
      this.dirty = c.cross < 2 || c.fin
    }
    if (this.cross >= 2) {
      if (this.t >= this.next - 1e-9) {
        this.buf.push([r2(c.x), r2(c.z), r3(c.h), r2(Math.hypot(c.vx, c.vz)), r2(c.thr || 0), r2(c.brk || 0)])
        this.next += TELEMETRY.interval
      }
      this.t += dt
    }
    return out
  }
}

/** Is this a usable lap? Finite numbers, a believable lap time and enough snapshots to cover it. */
export function validLap(l: unknown, minLapS = 5): l is TelemetryLap {
  const x = l as TelemetryLap
  if (!x || typeof x !== 'object' || !Array.isArray(x.samples) || !(x.lapTime > minLapS && x.lapTime < 600)) return false
  if (x.samples.length < Math.floor((x.lapTime / TELEMETRY.interval) * 0.8) || x.samples.length > 20000) return false
  return x.samples.every((p) => Array.isArray(p) && p.length >= 4 && p.slice(0, 6).every((n) => typeof n === 'number' && Number.isFinite(n)))
}

/** The book after `lap` is considered: the quickest `TELEMETRY.top` laps, quickest first, and the place the lap took (null: not quick enough). */
export function addLap(book: TelemetryLap[], lap: TelemetryLap): { book: TelemetryLap[]; rank: number | null } {
  const next = [...book.filter((l) => !(l.date === lap.date && l.lapTime === lap.lapTime)), lap].sort((a, b) => a.lapTime - b.lapTime).slice(0, TELEMETRY.top)
  const i = next.indexOf(lap)
  return { book: next, rank: i >= 0 ? i + 1 : null }
}

/** The file the console helper exports and imports. */
export function exportBook(track: string, book: TelemetryLap[]): TelemetryFile {
  return { format: TELEMETRY.format, version: TELEMETRY.version, track, laps: book }
}

/** Reads an exported file (or a bare list of laps); laps for another track or that don't check out are left out. */
export function importBook(text: string | unknown, track: string, minLapS = 5): TelemetryLap[] {
  let d: unknown = text
  if (typeof text === 'string') {
    try {
      d = JSON.parse(text)
    } catch {
      return []
    }
  }
  const f = d as Partial<TelemetryFile>, list = Array.isArray(d) ? (d as unknown[]) : Array.isArray(f?.laps) ? f.laps : []
  if (!Array.isArray(d) && f?.track && f.track !== track) return []
  let book: TelemetryLap[] = []
  for (const l of list) if (validLap(l, minLapS)) book = addLap(book, { ...(l as TelemetryLap), track, v: 1, source: (l as TelemetryLap).source === 'baseline' ? 'baseline' : 'player', samples: (l as TelemetryLap).samples.map((p) => p.slice(0, 6) as TelemetrySample) }).book
  return book
}

function radiiOf(w: World, lat: Float32Array, SPAN = 4): Float32Array {
  const T = w.track, n = lat.length, out = new Float32Array(n)
  const at = (s: number) => {
    const c = T.center(s), l = lat[Math.floor(mod(s, T.P)) % n]
    return [c.x + c.nx * l, c.z + c.nz * l]
  }
  for (let i = 0; i < n; i++) {
    const [ax, az] = at(i - SPAN), [bx, bz] = at(i), [cx, cz] = at(i + SPAN)
    const ab = Math.hypot(bx - ax, bz - az), bc = Math.hypot(cx - bx, cz - bz), ca = Math.hypot(ax - cx, az - cz)
    const cross = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax))
    out[i] = cross < 1e-6 ? 1e4 : Math.min(1e4, (ab * bc * ca) / (2 * cross))
  }
  return out
}

function smoothRing(a: Float32Array, half: number): Float32Array {
  const n = a.length, out = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    let s = 0
    for (let k = -half; k <= half; k++) s += a[(i + k + n) % n]
    out[i] = s / (2 * half + 1)
  }
  return out
}

/** Smoothing (m either side) of a recorded lap's path and speeds before the AI drives it. */
export const LINE_SMOOTH = { lat: 3, v: 2, span: 8, blend: 0.35 }

/**
 * A lap as a racing line: its lateral position and speed every metre of the track (indexed by track distance),
 * smoothed, the path held inside the AI's own limits (`LINE_LO`..`LINE_HI`), with the path's radius every metre (over
 * `LINE_SMOOTH.span` m either side, since a driven path wanders more than a drawn one). A player's path is taken
 * `LINE_SMOOTH.blend` of the way from the field's minimum-curvature line: a driven path includes the slides and the drift
 * up to the wall on exit, which a car steering along it would only add to. A baseline lap keeps the drawn
 * line its driver aimed at (`lap.line`) and takes only its speeds and throttle from the recording.
 * Null when the lap doesn't cover the track (a cut, a spin, a lap from another layout).
 */
export function lineFromLap(w: World, lap: TelemetryLap, id = 'lap'): RaceLine | null {
  const T = w.track, P = T.P, n = Math.ceil(P), k = aiConsts(w)
  const pts: [number, number, number, number][] = []
  let prev = -1, prog = 0
  for (const p of lap.samples) {
    const tp = T.toTrack(p[0], p[1]), here = mod(tp.s - T.S_LINE, P)
    if (Math.abs(tp.lat) > T.HW + T.AP + 2) return null
    if (prev < 0) prog = here > P / 2 ? here - P : here
    else {
      let d = here - prev
      if (d < -P / 2) d += P
      if (d > P / 2) d -= P
      if (d < -2) return null
      prog += Math.max(0, d)
    }
    prev = here
    pts.push([prog, tp.lat, p[3], p[4] ?? 0])
  }
  if (pts.length < 20 || pts[pts.length - 1][0] - pts[0][0] < P * 0.94) return null
  for (let i = 1; i < pts.length; i++) if (pts[i][0] - pts[i - 1][0] > 25) return null
  const lat = new Float32Array(n), v = new Float32Array(n), th = new Float32Array(n), first = pts[0], last = pts[pts.length - 1]
  for (let i = 0; i < n; i++) {
    const x = first[0] + mod(i - T.S_LINE - first[0], P)
    let a: [number, number, number, number], b: [number, number, number, number]
    if (x >= last[0]) {
      a = last
      b = [first[0] + P, first[1], first[2], first[3]]
    } else {
      let lo = 0, hi = pts.length - 1
      while (hi - lo > 1) {
        const m = (lo + hi) >> 1
        if (pts[m][0] <= x) lo = m
        else hi = m
      }
      a = pts[lo]
      b = pts[hi]
    }
    const f = clamp((x - a[0]) / Math.max(1e-6, b[0] - a[0]), 0, 1)
    lat[i] = a[1] + (b[1] - a[1]) * f
    v[i] = a[2] + (b[2] - a[2]) * f
    th[i] = a[3] + (b[3] - a[3]) * f
  }
  const V = smoothRing(v, LINE_SMOOTH.v), TH = smoothRing(th, LINE_SMOOTH.v)
  if (lap.line) {
    const g = geometryLine(w, lap.line.apex, lap.line.wall, id)
    return { ...g, lapTime: lap.lapTime, source: lap.source, v: V, thr: TH }
  }
  const L = smoothRing(lat, LINE_SMOOTH.lat)
  for (let i = 0; i < n; i++) L[i] = clamp(aiLine(w, i) + LINE_SMOOTH.blend * (L[i] - aiLine(w, i)), k.LINE_LO, k.LINE_HI)
  return { id, lapTime: lap.lapTime, source: lap.source, lat: L, v: V, thr: TH, r: radiiOf(w, L, LINE_SMOOTH.span), k: 1 }
}

/** A variant of the track's minimum-curvature line with no speeds: the car drives it at the grip limit. */
export function geometryLine(w: World, apex: number, wall: number, id = `base-${apex}-${wall}`): RaceLine {
  const T = w.track, n = Math.ceil(T.P), k = aiConsts(w), lat = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const b = aiLine(w, i), low = clamp((k.LINE_HI - b) / Math.max(0.1, k.LINE_HI - k.LINE_LO), 0, 1)
    lat[i] = clamp(b + apex * low - wall * (1 - low), k.LINE_LO, k.LINE_HI)
  }
  const L = smoothRing(lat, 2)
  return { id, lapTime: 0, source: 'baseline', lat: L, v: null, thr: null, r: radiiOf(w, L), k: 1 }
}

const baseCache = new Map<string, TelemetryLap[]>()
/** Clean laps each baseline variant drives once it is up to speed; the quickest is kept. */
export const BASE_TRIES = 3

/**
 * The baseline laps: each line variant driven alone, headless, by an AI test driver of the race's level at the grip
 * limit, the quickest of its first `BASE_TRIES` clean laps once up to speed kept (a lap with a wall hit doesn't count).
 * Cached per track shape, level, body and handling. About 150 ms a variant.
 */
export function baselineLaps(def: TrackDef, track: string, diff: Difficulty, o: { cfg?: Partial<Config>; stockCar?: boolean; fl?: number; fw?: number; count?: number } = {}): TelemetryLap[] {
  const count = Math.min(BASE_VARIANTS.length, o.count ?? BASE_VARIANTS.length)
  const key = [track, diff, o.stockCar ?? true, o.fl ?? 1, o.fw ?? 1, count, JSON.stringify(def), o.cfg ? JSON.stringify(o.cfg) : ''].join('|')
  const hit = baseCache.get(key)
  if (hit) return hit
  const out: TelemetryLap[] = []
  for (const vr of BASE_VARIANTS.slice(0, count)) {
    let clock = 1000
    const w = createWorld(def, rng(20261219), () => clock, 'next')
    if (o.cfg) Object.assign(w.cfg, o.cfg)
    if (w.track.dirt) break
    beginRace(w, [{ id: 'test', number: '0', ai: true }], { attack: true, laps: 9999, mode: 'time-attack', myId: 'none', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: o.stockCar ?? true, fl: o.fl, fw: o.fw }) })
    const A = AI_LEVELS[diff], c = w.cars.get('test') as SimCar
    Object.assign(c, { ai: true, local: true, skill: A.sk[0] + A.sk[1] / 2, aiDecel: A.dc, passD: A.pass, gripB: A.gb, powB: A.pb, gripB0: A.gb, powB0: A.pb, laneCD: A.lc, aggr: A.ag, lapTgt: 0, lapHold: false })
    c.rl = geometryLine(w, vr.apex, vr.wall)
    c.lineSkill = 1
    const rec = new TelemetryRecorder(track, { requireClean: false })
    let lap: TelemetryLap | null = null, tries = 0
    for (let i = 0; i < 120 * 150 && tries < BASE_TRIES; i++) {
      clock += STEP
      tick(w, () => null, true)
      const hit = w.events.some((e) => e.t === 'impact' || e.t === 'reset')
      const got = rec.step(w, c, STEP)
      w.events.length = 0
      if (hit) rec.drop()
      if (got && c.cross >= 4) {
        tries++
        if (validLap(got) && (!lap || got.lapTime < lap.lapTime)) lap = got
      }
    }
    if (lap) out.push({ ...lap, line: { apex: vr.apex, wall: vr.wall } })
  }
  baseCache.set(key, out)
  return out
}

/** The 20 lines for a race: the player's laps first, then baseline laps to fill the 20 (each lap becomes one line). */
export function telemetryLines(w: World, player: TelemetryLap[], baseline: TelemetryLap[] = []): RaceLine[] {
  const lines: RaceLine[] = []
  for (const l of player) {
    const r = lineFromLap(w, l, `player-${lines.length + 1}`)
    if (r) lines.push(r)
    if (lines.length >= TELEMETRY.top) break
  }
  for (const l of baseline) {
    if (lines.length >= TELEMETRY.top) break
    const r = lineFromLap(w, l, `base-${lines.length + 1}`)
    if (r) lines.push(r)
  }
  if (!lines.length) for (const vr of BASE_VARIANTS) lines.push(geometryLine(w, vr.apex, vr.wall))
  return lines
}

/**
 * Hands each local AI car its line and its skill at the start of a race. The cars are ranked by a seeded draw and
 * spread evenly through their level's `LINE_SKILL` range; the quickest car takes the quickest line and the rest step
 * through the 20 so neighbours never share a line. `baseScale` (from the record board) scales baseline laps' speeds so
 * a car at skill 1 laps at the board's pace; the player's own laps are never scaled. Clears the old lap-window hold:
 * the line's speeds and the skill set the pace now.
 */
export function assignRaceLines(w: World, lines: RaceLine[], rand: () => number, o: { diff?: Difficulty; baseScale?: number; skill?: [number, number] } = {}): void {
  if (!lines.length || w.model !== 'next' || w.track.dirt) return
  const ai = [...w.cars.values()].filter((c) => c.ai && c.local && !c.isPace).sort((a, b) => (a.gridRow ?? 0) - (b.gridRow ?? 0) || (a.id < b.id ? -1 : 1))
  if (!ai.length) return
  const [lo, hi] = o.skill ?? LINE_SKILL[o.diff ?? 'medium'], [blo, bhi] = LINE_SKILL.bounds, n = ai.length
  const order = ai.map((c) => ({ c, u: rand() })).sort((a, b) => a.u - b.u)
  const sorted = [...lines].sort((a, b) => (a.v ? a.lapTime || 1e9 : 1e9) - (b.v ? b.lapTime || 1e9 : 1e9))
  order.forEach(({ c }, i) => {
    const sk = clamp(hi - ((hi - lo) * (i + rand() * 0.6)) / Math.max(1, n), blo, bhi)
    const line = sorted[i % sorted.length]
    c.rl = line.source === 'baseline' && o.baseScale && line.v ? { ...line, k: clamp(o.baseScale, 0.85, 1.05) } : line
    c.lineSkill = +sk.toFixed(4)
    c.lapHold = false
    c.lineK = 1
  })
}

/** A baseline lap's predicted time at skill 1 (s): what `baseScale` divides the record board's average by. */
export function lapTimeOf(lines: RaceLine[]): number | null {
  const b = lines.filter((l) => l.source === 'baseline' && l.v && l.lapTime > 0).map((l) => l.lapTime)
  return b.length ? b.reduce((a, x) => a + x, 0) / b.length : null
}
