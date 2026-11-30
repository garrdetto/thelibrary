/**
 * Dells Raceway Park's setting for the Setup Lab's test track (rough draft from the owner's photos, 2026-11-30).
 * Everything is placed in track coordinates: `s` is the distance along the centreline from the start of the front
 * stretch (exit of turn 4), `lat` the distance out from the centreline (outside of the track is positive).
 * Turns are named by quarter: turn 1 is the first half of the first bend, turn 2 the second half, turns 3 and 4 the
 * second bend. All sizes are metres, angles degrees. Kept as plain data so a scenery editor can change it later.
 */
export type DellsLayout = {
  /** Hillside outside the track: the grade, how far up it climbs, the flat top and the gentle back slope. It rises over
   * `fade` metres at `from`, keeps its full height until `taper` quarters before `to`, tapers down to the wall-top
   * walkway level over that stretch, and the walkway shelf drops to the ground in the last `shelf` metres. */
  hill: { gradeDeg: number; climb: number; top: number; back: number; fade: number; from: number; to: number; taper?: number; shelf?: number }
  /** Wooden plank bleachers pegged into the hill: from the start of the front stretch to the middle of turns 1–2. */
  boards: { rows: number; pitch: number; firstRow: number; seat: number; pegEvery: number; from: number; to: number }
  /** The big metal grandstand on top of the hill in turn 1. */
  metal: { at: number; width: number; height: number; rows: number; depth: number; setBack: number }
  /** Pit lot behind the back stretch (`lot`), the entrance chute off turn 2 (`entry`) and the exit onto the back stretch.
   * `ramp`: the pit entrance leaves the track `after` metres past the middle of turns 1–2 and climbs at `grade` degrees,
   * cut `width` metres wide into the hillside, until it reaches the top of the hill's slope. */
  pits: { entry: [number, number]; lot: [number, number]; exit: [number, number]; inner: number; outer: number; ramp?: { after: number; grade: number; width: number } }
  /** Land the owner raised or lowered in the admin Track builder: from/to in quarters of the lap, inner/outer metres
   * out from the centreline, height in metres (negative lowers), grade the slope of its sides in degrees. */
  areas?: TerrainArea[]
}

export type TerrainArea = { id: string; name: string; from: number; to: number; inner: number; outer: number; height: number; grade: number }

/** Limits the Track builder and its saved layout keep to. */
export const DELLS_LIMITS = {
  gradeDeg: [5, 60], climb: [4, 40], top: [0, 120], back: [5, 150], from: [0, 4], to: [0, 4],
  rows: [2, 30], firstRow: [0.5, 10], pitch: [0.6, 2],
  metalAt: [0, 4], width: [10, 80], height: [6, 35], metalRows: [6, 40], setBack: [-10, 30],
  areaLat: [0, 260], areaHeight: [-12, 40], areaGrade: [5, 80], areas: 40,
} as const

/** The track's measures the layout is placed against. */
export type Bends = { L: number; TURN: number; P: number; HW: number }

export const DELLS_LAYOUT: DellsLayout = {
  hill: { gradeDeg: 18, climb: 30, top: 34, back: 60, fade: 25, from: 3.5, to: 1.8, taper: 0.3, shelf: 8 },
  boards: { rows: 14, pitch: 1.0, firstRow: 1.6, seat: 0.45, pegEvery: 2.4, from: 0, to: 1.5 },
  metal: { at: 1.25, width: 40, height: 20, rows: 26, depth: 0.85, setBack: 1.5 },
  pits: { entry: [1.8, 2], lot: [2, 2.88], exit: [2.55, 2.8], inner: 7, outer: 52, ramp: { after: 13.7, grade: 4, width: 7 } },
}

/** `s` of a point given in quarters of the lap from the start of the front stretch: 0–1 front stretch, 1–1.5 turn 1,
 * 1.5–2 turn 2, 2–3 back stretch, 3–3.5 turn 3, 3.5–4 turn 4 (each share of its own leg's length). */
export function quarterS(q: number, b: Bends): number {
  const { L, TURN, P } = b
  const leg = Math.floor(q), f = q - leg
  const starts = [0, L, L + TURN, 2 * L + TURN, P]
  const lens = [L, TURN, L, TURN]
  const k = ((leg % 4) + 4) % 4
  return starts[k] + f * lens[k] + Math.floor(q / 4) * P
}

const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x) }
const mod = (a: number, n: number) => ((a % n) + n) % n

/** Where the hill starts (the outer edge of the walkway behind the wall). */
export const hillFoot = (b: Bends) => b.HW + 3

/** Hill start and length along the lap (the hill runs from turn 4 through the front stretch and turns 1 and 2). */
export function hillSpan(layout: DellsLayout, b: Bends): { s0: number; span: number } {
  const s0 = quarterS(layout.hill.from, b), s1 = quarterS(layout.hill.to + 4, b)
  return { s0, span: mod(s1 - s0, b.P) || b.P }
}

/** How much of the hill stands at `s`: `hill` for the slope itself (0 off the hill, 1 at full height, tapering down
 * through the end of the hill) and `base` for the walkway-level shelf it tapers down to. */
export function hillWeights(s: number, layout: DellsLayout, b: Bends): { hill: number; base: number } {
  const { s0, span } = hillSpan(layout, b), u = mod(s - s0, b.P)
  if (u > span) return { hill: 0, base: 0 }
  const H = layout.hill, rise = smooth(u / H.fade), shelf = H.shelf ?? 8
  const taperFrom = quarterS(H.to - (H.taper ?? 0.3) + 4, b), taper = Math.max(1, mod(quarterS(H.to + 4, b) - taperFrom, b.P) - shelf)
  return { hill: rise * smooth((span - shelf - u) / taper), base: rise * smooth((span - u) / shelf) }
}

/** How much of the full hill stands at `s` (0 off the hill, 1 on it, eased in at the start, tapered at the end). */
export function hillWeight(s: number, layout: DellsLayout, b: Bends): number {
  return hillWeights(s, layout, b).hill
}

/** Height of the hill above the ground at a lateral distance past its foot (before the weight along the lap). */
export function hillProfile(d: number, layout: DellsLayout): number {
  const h = layout.hill, rise = Math.tan((h.gradeDeg * Math.PI) / 180) * h.climb
  if (d <= 0) return 0
  if (d <= h.climb) return d * Math.tan((h.gradeDeg * Math.PI) / 180)
  if (d <= h.climb + h.top) return rise
  return rise * (1 - smooth((d - h.climb - h.top) / h.back))
}

/** Height one builder area gives at (s, lat), or null when it doesn't reach there. Distance along the lap is measured
 * on the centreline, so the sides follow the oval. */
export function areaY(a: TerrainArea, s: number, lat: number, b: Bends): number | null {
  const s0 = quarterS(a.from, b), span = mod(quarterS(a.to, b) - s0, b.P) || b.P, u = mod(s - s0, b.P)
  const along = u <= span ? 0 : Math.min(u - span, b.P - u)
  const lo = Math.min(a.inner, a.outer), hi = Math.max(a.inner, a.outer)
  const across = lat < lo ? lo - lat : lat > hi ? lat - hi : 0
  const d = Math.hypot(along, across), drop = d * Math.tan((Math.min(85, Math.max(1, a.grade)) * Math.PI) / 180)
  if (a.height >= 0) { const y = a.height - drop; return y > 0 ? y : null }
  const y = a.height + drop
  return y < 0 ? y : null
}

/** Ground height with the builder's areas over the hill: raised areas lift it, lowered ones dig into it. The track
 * itself and its walkway (inside `hillFoot`) are never moved. */
export function groundY(s: number, lat: number, base: number, layout: DellsLayout, b: Bends): number {
  let y = rampCut(s, lat, base, hillY(s, lat, base, layout, b), layout, b)
  if (!layout.areas?.length || lat < hillFoot(b)) return y
  const edge = smooth((lat - hillFoot(b)) / 2)
  for (const a of layout.areas) {
    const h = areaY(a, s, lat, b)
    if (h === null) continue
    y = a.height >= 0 ? Math.max(y, h * edge) : Math.min(y, h * edge)
  }
  return y
}

/** Furthest any part of the layout's land reaches out from the centreline (for the ground mesh). */
export function landReach(layout: DellsLayout, b: Bends): number {
  const H = layout.hill
  let far = hillFoot(b) + H.climb + H.top + H.back
  for (const a of layout.areas ?? []) far = Math.max(far, Math.max(a.inner, a.outer) + Math.abs(a.height) / Math.tan((Math.max(5, a.grade) * Math.PI) / 180))
  return Math.min(far, 320)
}

const clampN = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return Math.min(hi, Math.max(lo, n))
}

/** A saved layout over the defaults, every number kept inside `DELLS_LIMITS`. */
export function normalizeDellsLayout(raw: unknown): DellsLayout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof DellsLayout, Record<string, unknown>>> & { areas?: unknown }
  const D = DELLS_LAYOUT, Lm = DELLS_LIMITS, h = r.hill ?? {}, bo = r.boards ?? {}, m = r.metal ?? {}
  const areas = Array.isArray(r.areas) ? r.areas.slice(0, Lm.areas).flatMap((x, i): TerrainArea[] => {
    if (!x || typeof x !== 'object') return []
    const a = x as Record<string, unknown>
    return [{
      id: typeof a.id === 'string' && a.id ? a.id.slice(0, 40) : `area-${i + 1}`,
      name: typeof a.name === 'string' ? a.name.slice(0, 60) : `Area ${i + 1}`,
      from: clampN(a.from, [0, 8], 0), to: clampN(a.to, [0, 8], 0.5),
      inner: clampN(a.inner, Lm.areaLat, 20), outer: clampN(a.outer, Lm.areaLat, 40),
      height: clampN(a.height, Lm.areaHeight, 3), grade: clampN(a.grade, Lm.areaGrade, 30),
    }]
  }) : []
  return {
    hill: {
      gradeDeg: clampN(h.gradeDeg, Lm.gradeDeg, D.hill.gradeDeg), climb: clampN(h.climb, Lm.climb, D.hill.climb),
      top: clampN(h.top, Lm.top, D.hill.top), back: clampN(h.back, Lm.back, D.hill.back), fade: D.hill.fade,
      from: clampN(h.from, Lm.from, D.hill.from), to: clampN(h.to, Lm.to, D.hill.to),
      taper: clampN(h.taper, [0, 1], D.hill.taper ?? 0.3), shelf: D.hill.shelf,
    },
    boards: {
      ...D.boards, rows: Math.round(clampN(bo.rows, Lm.rows, D.boards.rows)), firstRow: clampN(bo.firstRow, Lm.firstRow, D.boards.firstRow),
      pitch: clampN(bo.pitch, Lm.pitch, D.boards.pitch), from: clampN(bo.from, Lm.from, D.boards.from), to: clampN(bo.to, Lm.to, D.boards.to),
    },
    metal: {
      ...D.metal, at: clampN(m.at, Lm.metalAt, D.metal.at), width: clampN(m.width, Lm.width, D.metal.width), height: clampN(m.height, Lm.height, D.metal.height),
      rows: Math.round(clampN(m.rows, Lm.metalRows, D.metal.rows)), setBack: clampN(m.setBack, Lm.setBack, D.metal.setBack),
    },
    pits: D.pits,
    areas,
  }
}

const PIT_RAMP = { after: 13.7, grade: 4, width: 7 }
/** The ramp angles out to the top of the slope over at least this many metres along the lap, so it is no sharp turn. */
const RAMP_REACH = 30

/** The pit entrance ramp: where it leaves the track (`s0`, `after` metres past the middle of turns 1–2), where it
 * reaches the top of the hill's slope (`s1`), and its centre line and height between them. The lane starts at the
 * walkway behind the wall and climbs at `grade` until it is level with the top of the slope, which the tapering hill
 * comes down to meet, while it angles out to the top of the slope; past that it follows the top of the slope down. `base` is the wall-top walkway height. */
export function pitRamp(layout: DellsLayout, b: Bends, base: number): PitRamp {
  const key = `${b.L}|${b.TURN}|${b.HW}|${base.toFixed(2)}`
  let memo = rampMemo.get(layout)
  if (!memo) rampMemo.set(layout, (memo = new Map()))
  const hit = memo.get(key)
  if (hit) return hit
  const r = buildRamp(layout, b, base)
  if (memo.size > 400) memo.clear()
  memo.set(key, r)
  return r
}

type PitRamp = { s0: number; s1: number; width: number; lane: (s: number) => number; y: (s: number) => number; top: number }
const rampMemo = new WeakMap<DellsLayout, Map<string, PitRamp>>()

function buildRamp(layout: DellsLayout, b: Bends, base: number): PitRamp {
  const R = layout.pits.ramp ?? PIT_RAMP, foot = hillFoot(b), top = foot + layout.hill.climb
  const s0 = quarterS(1.5, b) + R.after, rise = Math.tan((R.grade * Math.PI) / 180), end = quarterS(layout.hill.to, b)
  let meet = end
  for (let s = s0 + 8; s <= end; s += 0.5) if (base + rise * (s - s0) >= hillY(s, top, base, layout, b)) { meet = s; break }
  const s1 = Math.min(end, Math.max(meet, s0 + RAMP_REACH))
  const lane = (s: number) => foot + 1 + R.width / 2 + (top - foot - 1 - R.width / 2) * smooth((s - s0) / Math.max(1, s1 - s0))
  const crest = base + rise * (meet - s0)
  const y = (s: number) => s <= meet ? base + rise * Math.max(0, s - s0) : Math.min(crest, hillY(Math.min(s, s1), top, base, layout, b))
  return { s0, s1, width: R.width, lane, y, top }
}

/** The hillside cut down (or built up) to the pit ramp where the lane runs, with sloped banks either side. */
function rampCut(s: number, lat: number, base: number, y: number, layout: DellsLayout, b: Bends): number {
  if (lat < hillFoot(b)) return y
  const r = pitRamp(layout, b, base)
  if (s < r.s0 - 1 || s > r.s1 + 6) return y
  const along = s < r.s0 ? smooth(s - r.s0 + 1) : s > r.s1 ? smooth((r.s1 + 6 - s) / 6) : 1
  const off = Math.abs(lat - r.lane(Math.min(r.s1, Math.max(r.s0, s)))) - r.width / 2
  const w = along * (off <= 0 ? 1 : smooth(1 - off / 5))
  return w <= 0 ? y : y * (1 - w) + r.y(s) * w
}

/** Ground height at (s, lat): the hill above `base` (the wall-top walkway height) where it stands, else 0. */
export function hillY(s: number, lat: number, base: number, layout: DellsLayout, b: Bends): number {
  const w = hillWeights(s, layout, b)
  if (w.base <= 0) return 0
  const d = lat - hillFoot(b)
  if (d < 0) return 0
  const top = layout.hill.climb + layout.hill.top + layout.hill.back
  const groundAtFoot = d >= top ? 0 : base * (1 - smooth(d / top))
  return w.base * groundAtFoot + w.hill * hillProfile(d, layout)
}

/** True inside the pit lot or its lanes (keeps trees and towers out of it). */
export function inPits(s: number, lat: number, layout: DellsLayout, b: Bends): boolean {
  const s0 = quarterS(1.5, b) + (layout.pits.ramp ?? PIT_RAMP).after, s1 = quarterS(layout.pits.lot[1], b)
  return mod(s - s0, b.P) <= mod(s1 - s0, b.P) && lat > b.HW && lat < b.HW + layout.pits.outer + 4
}
