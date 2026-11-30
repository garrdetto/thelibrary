/**
 * Dells Raceway Park's setting for the Setup Lab's test track (rough draft from the owner's photos, 2026-11-30).
 * Everything is placed in track coordinates: `s` is the distance along the centreline from the start of the front
 * stretch (exit of turn 4), `lat` the distance out from the centreline (outside of the track is positive).
 * Turns are named by quarter: turn 1 is the first half of the first bend, turn 2 the second half, turns 3 and 4 the
 * second bend. All sizes are metres, angles degrees. Kept as plain data so a scenery editor can change it later.
 */
import { DELLS_LIDAR } from './dellsLidar'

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
  /** Things the owner placed in the 3D Track builder (buildings, parking lots, infield pads, the spotter tower, the
   * concession stand and press box). Missing means the built-in ones (`DELLS_ITEMS`). */
  items?: SceneryItem[]
  /** Land shaped with the 3D Track builder's brush, applied in order over the hill and areas outside the walkway. */
  strokes?: LandStroke[]
  /** Ground from the real track's lidar (USGS 3DEP, `dellsLidar.ts`) instead of the drawn hillside; on unless false. */
  lidar?: boolean
}

/** What a placed item is. Parking lots and infield pads are flat surfaces; the rest are buildings. */
export type ItemKind = 'building' | 'spotter' | 'parking' | 'infield' | 'concession' | 'pressbox'
export type ItemSurface = 'asphalt' | 'gravel' | 'concrete' | 'grass' | 'dirt'
/** A placed item: `q` along the lap in quarters, `lat` metres out from the centreline (negative is the infield), `yaw`
 * degrees turned from facing the track, `w` wide (along the track when unturned), `d` deep, `h` tall, `rise` metres
 * above the ground at its centre. Items outside the walkway level the ground under them to their own height. */
export type SceneryItem = { id: string; kind: ItemKind; name: string; q: number; lat: number; yaw: number; w: number; d: number; h: number; rise: number; color: string; surface: ItemSurface }
/** One dab of the land brush: `add` raises (or with a negative `h` lowers) the land by `h` at the centre, falling off
 * smoothly to nothing at radius `r`; `level` pulls the land toward height `h` with weight `k` at the centre. */
export type LandStroke = { q: number; lat: number; r: number; h: number; mode: 'add' | 'level'; k: number }

export const ITEM_KINDS: Record<ItemKind, { label: string; w: number; d: number; h: number; color: string; surface: ItemSurface }> = {
  building: { label: 'Building', w: 16, d: 10, h: 5, color: '#c9c2b2', surface: 'concrete' },
  spotter: { label: 'Spotter tower', w: 4, d: 4, h: 9, color: '#e8e4da', surface: 'concrete' },
  parking: { label: 'Parking lot', w: 60, d: 36, h: 0, color: '#3d3f42', surface: 'asphalt' },
  infield: { label: 'Infield', w: 50, d: 24, h: 0, color: '#4f7a3a', surface: 'grass' },
  concession: { label: 'Concession stand', w: 12, d: 5, h: 3.4, color: '#e9e4d6', surface: 'concrete' },
  pressbox: { label: 'Press box', w: 18, d: 6, h: 7, color: '#d9d4c8', surface: 'concrete' },
}

export type TerrainArea = { id: string; name: string; from: number; to: number; inner: number; outer: number; height: number; grade: number }

/** Limits the Track builder and its saved layout keep to. */
export const DELLS_LIMITS = {
  gradeDeg: [5, 60], climb: [4, 40], top: [0, 120], back: [5, 150], from: [0, 4], to: [0, 4],
  rows: [2, 30], firstRow: [0.5, 10], pitch: [0.6, 2],
  metalAt: [0, 4], width: [10, 80], height: [6, 35], metalRows: [6, 40], setBack: [-10, 30],
  areaLat: [0, 260], areaHeight: [-12, 40], areaGrade: [5, 80], areas: 40,
  items: 80, itemLat: [-120, 280], itemSize: [1, 240], itemHeight: [0, 60], rise: [-10, 20],
  strokes: 800, strokeR: [2, 60], strokeH: [-40, 60],
} as const

/** The track's measures the layout is placed against. */
export type Bends = { L: number; TURN: number; P: number; HW: number }

export const DELLS_LAYOUT: DellsLayout = {
  hill: { gradeDeg: 18, climb: 30, top: 34, back: 60, fade: 25, from: 3.5, to: 1.8, taper: 0.3, shelf: 8 },
  boards: { rows: 14, pitch: 1.0, firstRow: 1.6, seat: 0.45, pegEvery: 2.4, from: 0, to: 1.5 },
  metal: { at: 1.25, width: 40, height: 20, rows: 26, depth: 0.85, setBack: 1.5 },
  pits: { entry: [1.8, 2], lot: [2, 2.88], exit: [2.32, 2.5], inner: 7, outer: 52, ramp: { after: 13.7, grade: 4, width: 7 } },
  lidar: true,
}

/** The built-in placed items: the concession stand behind the plank bleachers and the press box over the start line. */
export const DELLS_ITEMS: SceneryItem[] = [
  { id: 'concession', kind: 'concession', name: 'Concession stand', q: 0.3, lat: 0, yaw: 0, w: 12, d: 5, h: 3.4, rise: 0, color: '#e9e4d6', surface: 'concrete' },
  { id: 'pressbox', kind: 'pressbox', name: 'Press box', q: 0, lat: 0, yaw: 0, w: 18, d: 6, h: 7, rise: 0, color: '#d9d4c8', surface: 'concrete' },
]

/** Where the built-in items stand out from the centreline (they sit on the hilltop, which moves with the hill). */
export function defaultItems(layout: Pick<DellsLayout, 'hill' | 'boards'>, b: Bends): SceneryItem[] {
  const top = hillFoot(b) + layout.hill.climb
  return [
    { ...DELLS_ITEMS[0], q: Math.min(layout.boards.to, Math.max(layout.boards.from, 0.3)), lat: top + 7 },
    { ...DELLS_ITEMS[1], lat: top + 6 },
  ]
}

/** The items a layout shows: its own list, or the built-in ones placed for this track. */
export function layoutItems(layout: DellsLayout, b: Bends): SceneryItem[] {
  return layout.items ?? defaultItems(layout, b)
}

/** The items the scenery builds: the layout's own, less any drawn inside the track (the infield is built from the
 * real track's aerial photo instead, the owner 2026-11-30). */
export function shownItems(layout: DellsLayout, b: Bends): SceneryItem[] {
  return layoutItems(layout, b).filter(it => it.lat > -b.HW)
}

/** World x/z of a point given in track coordinates (the same oval as the sim's `Track.center`). */
export function trackPoint(s: number, lat: number, b: Bends): { x: number; z: number; nx: number; nz: number } {
  const { L, TURN, P } = b, R = TURN / Math.PI
  let u = mod(s, P)
  if (u < L) return { x: -L / 2 + u, z: R + lat, nx: 0, nz: 1 }
  u -= L
  if (u < TURN) { const a = Math.PI / 2 - u / R, c = Math.cos(a), n = Math.sin(a); return { x: L / 2 + (R + lat) * c, z: (R + lat) * n, nx: c, nz: n } }
  u -= TURN
  if (u < L) return { x: L / 2 - u, z: -R - lat, nx: 0, nz: -1 }
  u -= L
  const a = -Math.PI / 2 - u / R, c = Math.cos(a), n = Math.sin(a)
  return { x: -L / 2 + (R + lat) * c, z: (R + lat) * n, nx: c, nz: n }
}

/** Track coordinates of a world point (inverse of `trackPoint`). */
export function trackPos(x: number, z: number, b: Bends): { s: number; lat: number } {
  const { L, TURN } = b, R = TURN / Math.PI
  if (x >= -L / 2 && x <= L / 2) return z >= 0 ? { s: x + L / 2, lat: z - R } : { s: L + TURN + (L / 2 - x), lat: -z - R }
  if (x > L / 2) { const dx = x - L / 2, a = Math.atan2(z, dx); return { s: L + (Math.PI / 2 - a) * R, lat: Math.hypot(dx, z) - R } }
  const dx = x + L / 2
  let a = Math.atan2(z, dx)
  if (a > 0) a -= 2 * Math.PI
  return { s: 2 * L + TURN + (-Math.PI / 2 - a) * R, lat: Math.hypot(dx, z) - R }
}

/** Quarter of the lap (0–4) a distance along the centreline falls in (inverse of `quarterS`). */
export function quarterOf(s: number, b: Bends): number {
  const starts = [0, b.L, b.L + b.TURN, 2 * b.L + b.TURN], lens = [b.L, b.TURN, b.L, b.TURN]
  const u = mod(s, b.P)
  for (let k = 3; k >= 0; k--) if (u >= starts[k]) return k + (u - starts[k]) / lens[k]
  return 0
}

/** An item's centre and facing in the world: `yaw` radians about +y, so its local -z faces the track (or, in the
 * infield, faces out toward it). */
export function itemPose(it: SceneryItem, b: Bends): { x: number; z: number; yaw: number } {
  const p = trackPoint(quarterS(it.q, b), it.lat, b)
  return { x: p.x, z: p.z, yaw: Math.atan2(p.nx, p.nz) + (it.lat < 0 ? Math.PI : 0) + (it.yaw * Math.PI) / 180 }
}

/** True for items that level the ground under them (everything outside the walkway). */
export const levels = (it: SceneryItem, b: Bends) => it.lat > hillFoot(b)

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
  const y = landY(s, lat, base, layout, b)
  if (lat < hillFoot(b) || !layout.items?.length) return y
  return padY(s, lat, base, y, layout, b)
}

/** Ground height before placed items level it: the hill, the pit ramp, the areas and the brush strokes. */
export function landY(s: number, lat: number, base: number, layout: DellsLayout, b: Bends): number {
  let y = rampCut(s, lat, base, hillY(s, lat, base, layout, b), layout, b)
  if (lat < hillFoot(b) || (!layout.areas?.length && !layout.strokes?.length)) return y
  const edge = smooth((lat - hillFoot(b)) / 2)
  for (const a of layout.areas ?? []) {
    const h = areaY(a, s, lat, b)
    if (h === null) continue
    y = a.height >= 0 ? Math.max(y, h * edge) : Math.min(y, h * edge)
  }
  if (layout.strokes?.length) {
    const p = trackPoint(s, lat, b)
    for (const st of layout.strokes) {
      const c = strokeCentre(st, b), d2 = (p.x - c.x) ** 2 + (p.z - c.z) ** 2, r2 = st.r * st.r
      if (d2 >= r2) continue
      const f = (1 - d2 / r2) ** 2 * edge
      y = st.mode === 'add' ? y + st.h * f : y + (st.h - y) * f * st.k
    }
  }
  return y
}

const centreMemo = new WeakMap<LandStroke, { key: string; x: number; z: number }>()
function strokeCentre(st: LandStroke, b: Bends) {
  const key = `${b.L}|${b.TURN}`, hit = centreMemo.get(st)
  if (hit && hit.key === key) return hit
  const p = trackPoint(quarterS(st.q, b), st.lat, b), v = { key, x: p.x, z: p.z }
  centreMemo.set(st, v)
  return v
}

/** Height a levelling item stands at: the land at its centre plus its `rise`. */
export function itemBaseY(it: SceneryItem, base: number, layout: DellsLayout, b: Bends): number {
  if (it.lat < 0) return it.rise
  return landY(quarterS(it.q, b), it.lat, base, layout, b) + it.rise
}

/** Land levelled under items outside the walkway: flat under the footprint, blending back over `PAD_BLEND` metres. */
const PAD_BLEND = 5
function padY(s: number, lat: number, base: number, y: number, layout: DellsLayout, b: Bends): number {
  const p = trackPoint(s, lat, b)
  for (const it of layout.items ?? []) {
    if (!levels(it, b)) continue
    const pose = itemPose(it, b), dx = p.x - pose.x, dz = p.z - pose.z
    const reach = Math.hypot(it.w, it.d) / 2 + PAD_BLEND
    if (dx * dx + dz * dz > reach * reach) continue
    const c = Math.cos(pose.yaw), sn = Math.sin(pose.yaw)
    const lx = dx * c - dz * sn, lz = dx * sn + dz * c
    const ox = Math.max(0, Math.abs(lx) - it.w / 2 - 0.5), oz = Math.max(0, Math.abs(lz) - it.d / 2 - 0.5), out = Math.hypot(ox, oz)
    if (out >= PAD_BLEND) continue
    const w = smooth(1 - out / PAD_BLEND), target = itemBaseY(it, base, layout, b) - (it.kind === 'parking' || it.kind === 'infield' ? 0 : 0.05)
    y = y + (target - y) * w
  }
  return y
}

/** True when the layout reshapes land all round the lap (areas, brush strokes or levelling items). */
export function shapesLand(layout: DellsLayout, b: Bends): boolean {
  return !!(layout.lidar !== false || layout.areas?.length || layout.strokes?.length || layout.items?.some(it => levels(it, b)))
}

/** Furthest any part of the layout's land reaches out from the centreline (for the ground mesh). */
export function landReach(layout: DellsLayout, b: Bends): number {
  const H = layout.hill
  let far = layout.lidar !== false ? hillFoot(b) + LIDAR_REACH : hillFoot(b) + H.climb + H.top + H.back
  for (const a of layout.areas ?? []) far = Math.max(far, Math.max(a.inner, a.outer) + Math.abs(a.height) / Math.tan((Math.max(5, a.grade) * Math.PI) / 180))
  for (const st of layout.strokes ?? []) far = Math.max(far, st.lat + st.r)
  for (const it of layout.items ?? []) if (levels(it, b)) far = Math.max(far, it.lat + Math.hypot(it.w, it.d) / 2 + PAD_BLEND)
  return Math.min(far, 320)
}

const clampN = (v: unknown, [lo, hi]: readonly [number, number], fallback: number) => {
  const n = typeof v === 'number' && Number.isFinite(v) ? v : fallback
  return Math.min(hi, Math.max(lo, n))
}

/** A saved layout over the defaults, every number kept inside `DELLS_LIMITS`. */
export function normalizeDellsLayout(raw: unknown): DellsLayout {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<'hill' | 'boards' | 'metal', Record<string, unknown>>> & { areas?: unknown; items?: unknown; strokes?: unknown; lidar?: unknown }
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
    lidar: r.lidar !== false,
    areas,
    ...(Array.isArray(r.items) ? { items: normalizeItems(r.items) } : {}),
    ...(Array.isArray(r.strokes) ? { strokes: normalizeStrokes(r.strokes) } : {}),
  }
}

const KINDS = Object.keys(ITEM_KINDS) as ItemKind[]
const SURFACES: ItemSurface[] = ['asphalt', 'gravel', 'concrete', 'grass', 'dirt']
const r2 = (v: number) => Math.round(v * 100) / 100

function normalizeItems(list: unknown[]): SceneryItem[] {
  const Lm = DELLS_LIMITS, seen = new Set<string>()
  return list.slice(0, Lm.items).flatMap((x, i): SceneryItem[] => {
    if (!x || typeof x !== 'object') return []
    const a = x as Record<string, unknown>, kind = KINDS.includes(a.kind as ItemKind) ? (a.kind as ItemKind) : 'building', K = ITEM_KINDS[kind]
    let id = typeof a.id === 'string' && /^[\w-]{1,40}$/.test(a.id) ? a.id : `item-${i + 1}`
    while (seen.has(id)) id = `${id.slice(0, 36)}-${i}`
    seen.add(id)
    return [{
      id, kind, name: typeof a.name === 'string' && a.name.trim() ? a.name.slice(0, 60) : K.label,
      q: (Math.round(mod(clampN(a.q, [-8, 8], 0), 4) * 10000) / 10000) % 4,
      lat: r2(clampN(a.lat, Lm.itemLat, 40)), yaw: r2(mod(clampN(a.yaw, [-720, 720], 0) + 180, 360) - 180),
      w: r2(clampN(a.w, Lm.itemSize, K.w)), d: r2(clampN(a.d, Lm.itemSize, K.d)), h: r2(clampN(a.h, Lm.itemHeight, K.h)),
      rise: r2(clampN(a.rise, Lm.rise, 0)),
      color: typeof a.color === 'string' && /^#[0-9a-f]{6}$/i.test(a.color) ? a.color.toLowerCase() : K.color,
      surface: SURFACES.includes(a.surface as ItemSurface) ? (a.surface as ItemSurface) : K.surface,
    }]
  })
}

function normalizeStrokes(list: unknown[]): LandStroke[] {
  const Lm = DELLS_LIMITS
  return list.slice(-Lm.strokes).flatMap((x): LandStroke[] => {
    if (!x || typeof x !== 'object') return []
    const a = x as Record<string, unknown>
    return [{
      q: (Math.round(mod(clampN(a.q, [-8, 8], 0), 4) * 10000) / 10000) % 4, lat: r2(clampN(a.lat, Lm.areaLat, 40)),
      r: r2(clampN(a.r, Lm.strokeR, 8)), h: r2(clampN(a.h, Lm.strokeH, 0)),
      mode: a.mode === 'level' ? 'level' : 'add', k: r2(clampN(a.k, [0, 1], 0.5)),
    }]
  })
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
  if (layout.lidar !== false) return lidarY(s, lat, base, b)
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

/** How far out from the walkway the lidar ground runs; it eases down to the surrounding flat land over the last
 * `LIDAR_FADE` metres. */
export const LIDAR_REACH = 200
const LIDAR_FADE = 45

type LidarGrid = { h: Float32Array; wall: Float32Array; wallMean: number }
let lidarGrid: LidarGrid | null = null
function lidarData(): LidarGrid {
  if (lidarGrid) return lidarGrid
  const L = DELLS_LIDAR, raw = atobBytes(L.out), h = new Float32Array(L.nq * L.nd)
  const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength)
  for (let i = 0; i < h.length; i++) h[i] = view.getInt16(i * 2, true) / 10
  const wall = new Float32Array(L.nq), span = Math.round(0.1 / L.qStep)
  let sum = 0
  for (let i = 0; i < L.nq; i++) {
    let t = 0
    for (let k = -span; k <= span; k++) t += h[mod(i + k, L.nq) * L.nd]
    wall[i] = t / (2 * span + 1)
    sum += h[i * L.nd]
  }
  return (lidarGrid = { h, wall, wallMean: sum / L.nq })
}

function atobBytes(b64: string): Uint8Array {
  if (typeof atob === 'function') { const s = atob(b64), out = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i); return out }
  return new Uint8Array((globalThis as unknown as { Buffer: { from(s: string, e: string): Uint8Array } }).Buffer.from(b64, 'base64'))
}

/** The real land at lap quarter `q`, `d` metres out from the real outside wall, measured from the real wall's ground
 * (near the wall from the wall beside it, so the land meets the walkway; far out from the wall's mean, so the land
 * keeps the site's real tilt). */
export function lidarRel(q: number, d: number): number {
  const L = DELLS_LIDAR, g = lidarData()
  const fq = mod(q, 4) / L.qStep, i0 = Math.floor(fq) % L.nq, i1 = (i0 + 1) % L.nq, tq = fq - Math.floor(fq)
  const fd = Math.min(L.nd - 1.001, Math.max(0, d / L.dStep)), j0 = Math.floor(fd), td = fd - j0
  const at = (i: number) => g.h[i * L.nd + j0] * (1 - td) + g.h[i * L.nd + j0 + 1] * td
  const wall = g.wall[i0] * (1 - tq) + g.wall[i1] * tq, w = smooth(d / 80)
  return at(i0) * (1 - tq) + at(i1) * tq - (wall * (1 - w) + g.wallMean * w)
}

/** Ground height from the lidar at (s, lat): the walkway height `base` at the foot plus the real land's rise or fall,
 * never below the flat land around the track, easing down to it at the edge of `LIDAR_REACH`. */
export function lidarY(s: number, lat: number, base: number, b: Bends): number {
  const d = lat - hillFoot(b)
  if (d < 0) return 0
  const edge = 1 - smooth((d - (LIDAR_REACH - LIDAR_FADE)) / LIDAR_FADE)
  return Math.max(0.05, base + lidarRel(quarterOf(s, b), d)) * edge
}

/** Dells Raceway Park's infield, from the aerial photo (Esri World Imagery): a grass strip inside the racing surface,
 * then the infield pit road, an asphalt ring between low white concrete walls: widest down the front stretch where the
 * pit stalls are (dark stall boxes with white lines against the inner wall), round both ends, and only a narrow lane
 * down the back stretch, where the grass strip is wider. Inside it the centre pad: bare light ground with a band of
 * grass down its back-stretch side. The pit road is entered off turn 4 and left onto turn 1. The checkered flag area is
 * painted on the grass strip at the finish line. Sizes are metres; they shrink for small corner radii. */
export const DELLS_INFIELD = {
  grass: 9, grassBack: 13, ring: 9, ringFront: 14, ringBack: 5, wall: 0.3, wallH: 0.85, laneW: 7, padGrass: 11,
  stalls: [0.1, 0.9] as const, stall: 5, stallDepth: 6, entry: [3.68, 3.95] as const, exit: [1.05, 1.32] as const,
  checker: { from: -12, to: 6, square: 1.5 },
}

export type DellsInfield = {
  /** Inner edge of the racing surface's apron (positive metres in from the centreline). */
  edge: number
  /** Outer face of the pit road's outer wall, the asphalt's two edges, and the inner wall's inner face, as negative
   * lats at `s` (the centre pad runs from `pad(s)` in to `-R`, the oval's middle). */
  outerWall: (s: number) => number
  roadOut: (s: number) => number
  roadIn: (s: number) => number
  pad: (s: number) => number
  /** How much of the back-stretch layout applies at `s` (0 front stretch and ends, 1 down the back stretch). */
  back: (s: number) => number
  R: number
  /** Lane centre (lat) of the turn 4 entry and turn 1 exit across the grass, and the stretch of lap each covers. */
  lanes: Array<{ s0: number; s1: number; lat: (s: number) => number; open: [number, number] }>
  checker: { s0: number; s1: number; lat0: number; lat1: number }
}

/** The infield laid out for a track: `ap` is the apron width inside the racing surface. */
export function dellsInfield(b: Bends, ap: number, sLine: number): DellsInfield {
  const I = DELLS_INFIELD, R = b.TURN / Math.PI, edge = b.HW + ap + 0.3, room = Math.max(6, R - edge)
  const k = Math.min(1, room / 40)
  const side = (s: number, from: number, to: number) => {
    const q = quarterOf(s, b), d = q > 3.5 ? q - 4 : q
    return smooth((d - from + 0.2) / 0.2) * smooth((to + 0.2 - d) / 0.2)
  }
  const frontW = (s: number) => side(s, -0.05, 1.05), back = (s: number) => side(s, 2.05, 2.95)
  const outerWall = (s: number) => -(edge + (I.grass + (I.grassBack - I.grass) * back(s)) * k)
  const roadOut = (s: number) => outerWall(s) - I.wall
  const roadIn = (s: number) => roadOut(s) - k * (I.ring + (I.ringFront - I.ring) * frontW(s) - (I.ring - I.ringBack) * back(s))
  const pad = (s: number) => roadIn(s) - I.wall
  const lane = (q0: number, q1: number, intoRoad: boolean) => {
    let s0 = quarterS(q0, b), s1 = quarterS(q1, b)
    if (s1 < s0) s1 += b.P
    const mid = (s: number) => (roadOut(s) + roadIn(s)) / 2, a = -b.HW - 1
    const lat = (s: number) => { const t = smooth((s - s0) / (s1 - s0)); return intoRoad ? a + (mid(s) - a) * t : mid(s) + (a - mid(s)) * t }
    let lo = s1, hi = s0
    for (let s = s0; s <= s1; s += 0.25) if (Math.abs(lat(s) - outerWall(s)) < I.laneW / 2 + 0.5) { lo = Math.min(lo, s); hi = Math.max(hi, s) }
    return { s0, s1, lat, open: [lo - 0.5, hi + 0.5] as [number, number] }
  }
  const c = I.checker
  return {
    edge, outerWall, roadOut, roadIn, pad, back, R,
    lanes: [lane(I.entry[0], I.entry[1], true), lane(I.exit[0], I.exit[1], false)],
    checker: { s0: sLine + c.from, s1: sLine + c.to, lat0: -edge - 0.8, lat1: outerWall(sLine) + 0.8 },
  }
}
