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
  /** Pit lot behind the back stretch (`lot`, from `inner` to `outer` metres behind the wall: asphalt for the first
   * `paved` metres, gravel beyond, with the haulers parked from `haulers` metres out), the chute off turn 2 (`entry`)
   * and the lane back onto the back stretch (`exit`).
   * `ramp`: the pit entrance leaves the track `after` metres past the middle of turns 1–2 and climbs at `grade` degrees,
   * cut `width` metres wide into the hillside, until it reaches the top of the hill's slope. */
  pits: { entry: [number, number]; lot: [number, number]; exit: [number, number]; inner: number; outer: number; paved?: number; haulers?: number; ramp?: { after: number; grade: number; width: number } }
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
export type SceneryItem = { id: string; kind: ItemKind; name: string; q: number; lat: number; yaw: number; w: number; d: number; h: number; rise: number; color: string; surface: ItemSurface; frontstretchLog?: boolean; raceHeightScale?: number }
/** One dab of the land brush: `add` raises (or with a negative `h` lowers) the land by `h` at the centre, falling off
 * smoothly to nothing at radius `r`; `level` pulls the land toward height `h` with weight `k` at the centre. */
export type LandStroke = { q: number; lat: number; r: number; h: number; mode: 'add' | 'level'; k: number }

export const ITEM_KINDS: Record<ItemKind, { label: string; w: number; d: number; h: number; color: string; surface: ItemSurface }> = {
  building: { label: 'Building', w: 16, d: 10, h: 5, color: '#c9c2b2', surface: 'concrete' },
  spotter: { label: 'Spotter tower', w: 4, d: 4, h: 9, color: '#e8e4da', surface: 'concrete' },
  parking: { label: 'Parking lot', w: 60, d: 36, h: 0, color: '#3d3f42', surface: 'asphalt' },
  infield: { label: 'Infield', w: 50, d: 24, h: 0, color: '#4f7a3a', surface: 'grass' },
  concession: { label: 'Concession stand', w: 12, d: 5, h: 3.4, color: '#e9e4d6', surface: 'concrete' },
  pressbox: { label: 'Press box', w: 18, d: 6, h: 7, color: '#543628', surface: 'concrete' },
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
  pits: { entry: [1.8, 2], lot: [2, 2.74], exit: [2.32, 2.5], inner: 7, outer: 106, paved: 44, haulers: 58, ramp: { after: 13.7, grade: 4, width: 7 } },
  lidar: true,
}

/** The built-in placed items: the concession stand behind the plank bleachers and the press box over the start line. */
export const DELLS_ITEMS: SceneryItem[] = [
  { id: 'concession', kind: 'concession', name: 'Concession stand', q: 0.3, lat: 0, yaw: 0, w: 12, d: 5, h: 3.4, rise: 0, color: '#e9e4d6', surface: 'concrete' },
  { id: 'pressbox', kind: 'pressbox', name: 'Scorers’ booth', q: 0.5, lat: 0, yaw: 0, w: 18, d: 6, h: 7, rise: 0, color: ITEM_KINDS.pressbox.color, surface: 'concrete' },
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

export function withFrontstretchScorers(layout: DellsLayout, b: Bends): DellsLayout {
  const defaults = defaultItems(layout, b)
  if (!layout.items) return { ...layout, items: defaults }
  const booth = defaults[1]
  const items = layout.items.map(it => {
    if (it.id !== booth.id || it.kind !== 'pressbox') return it
    const legacy = it.color.toLowerCase() === '#d9d4c8'
    return legacy ? { ...it, q: it.q === 0 ? booth.q : it.q, color: booth.color } : it
  })
  if (!items.some(it => it.kind === 'pressbox' && it.q >= 0 && it.q < 1 && it.lat > b.HW)) {
    let id = booth.id
    for (let n = 1; items.some(it => it.id === id); n++) id = `frontstretch-scorers-${n}`
    items.push({ ...booth, id })
  }
  return { ...layout, items }
}

const DELLS_PHOTO_BOOTH = 'pressbox'
const DELLS_PHOTO_PAVILION = 'frontstretch-entry'
export const DELLS_FRONTSTRETCH_WALK_WIDTH = 10 * 0.3048

export function dellsBoardBackLat(layout: DellsLayout, b: Bends): number {
  const { firstRow, rows, pitch } = layout.boards
  return hillFoot(b) + firstRow + (rows - 1) * pitch + 0.35
}

export function dellsFrontstretchWalkway(layout: DellsLayout, b: Bends) {
  const inner = dellsBoardBackLat(layout, b)
  return { inner, outer: inner + DELLS_FRONTSTRETCH_WALK_WIDTH }
}

/** Line up the fronts behind the crowd's walkway. Only an oversized custom layout spills into a second row. */
function alignFrontstretch(items: SceneryItem[], layout: DellsLayout, b: Bends): SceneryItem[] {
  const row = items.filter(it => it.lat > b.HW && it.q >= 0 && it.q < 1 &&
    (it.kind === 'building' || it.kind === 'pressbox' || it.kind === 'concession') || it.id === DELLS_PHOTO_PAVILION)
    .sort((a, z) => a.q - z.q)
  const placed = new Map<SceneryItem, SceneryItem>(), gap = 1.2
  let cursor = 0, face = dellsFrontstretchWalkway(layout, b).outer
  const half = (it: SceneryItem) => Math.min(b.L / 2, (it.w + 1.3) / 2)
  while (cursor < row.length) {
    let end = cursor + 1, span = half(row[cursor]) * 2
    while (end < row.length && span + gap + half(row[end]) * 2 <= b.L) span += gap + half(row[end++]) * 2
    const line = row.slice(cursor, end), centres: number[] = []
    let at = 0
    for (const it of line) {
      const w = half(it)
      const center = Math.max(it.q * b.L, at + w)
      centres.push(center); at = center + w + gap
    }
    at = b.L
    for (let j = line.length - 1; j >= 0; j--) {
      const w = half(line[j])
      centres[j] = Math.min(centres[j], at - w)
      at = centres[j] - w - gap
    }
    line.forEach((it, j) => placed.set(it, {
      ...it, q: centres[j] / b.L, lat: face + it.d / 2, yaw: 0, frontstretchLog: true,
      raceHeightScale: it.id === DELLS_PHOTO_PAVILION ? 1.2 : 1.2 * 1.15,
    }))
    face += Math.max(...line.map(it => it.d)) + DELLS_FRONTSTRETCH_WALK_WIDTH
    cursor = end
  }
  return items.map(it => placed.get(it) ?? it)
}

export function dellsRaceSceneLayout(layout: DellsLayout, b: Bends): DellsLayout {
  const restored = withFrontstretchScorers(layout, b)
  const isScorer = (it: SceneryItem) => it.kind === 'pressbox' && it.lat > b.HW && it.q < 1
  const scorer = restored.items!.find(it => isScorer(it) && it.id === DELLS_PHOTO_BOOTH)
    ?? restored.items!.filter(isScorer).sort((a, z) => Math.abs(a.q - 0.6) - Math.abs(z.q - 0.6))[0]
  const items = restored.items!.map(it => {
    if (it === scorer) return { ...it, name: 'Scorers’ booth', q: it.q === 0.5 ? 0.64 : it.q, w: Math.max(24, Math.min(37, it.w)), d: 6.5, h: 4.2, color: '#65472e' }
    if (isScorer(it) && it.id.startsWith('pressbox-') && it.color.toLowerCase() === '#cb7b0b') {
      return { ...it, w: Math.min(it.w, 19), d: Math.min(it.d, 7), h: 2.8, color: '#403e30' }
    }
    return it
  })
  if (!items.some(it => it.id === DELLS_PHOTO_PAVILION)) {
    items.push({ id: DELLS_PHOTO_PAVILION, kind: 'building', name: 'Front-stretch pavilion', q: 0.5, lat: hillFoot(b) + 19, yaw: 0, w: 8.4, d: 5.4, h: 2.75, rise: 0, color: '#304538', surface: 'concrete' })
  }
  // Race-only finish: leave author dimensions and the building's ground anchor intact.
  const decorated = alignFrontstretch(items, layout, b)
  return { ...restored, items: decorated, metal: { ...layout.metal, height: layout.metal.height * 0.7 } }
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

/** Dells Raceway Park's infield, measured from the owner's aerial photo and a straight-down aerial of the real track
 * (2026-11-30). From the racing surface inwards: a grass ring; the pit road, asphalt between low white concrete walls,
 * shaped like a U that is open toward the back stretch: it is entered from the end of the back stretch (turn 3), runs
 * round the north end, down the front-stretch side past the stalls, round the south end and back out onto the start
 * of the back stretch (turn 2); and in the middle the bare tan pad, walled toward the pit road and toward the back
 * stretch, with a band of grass inside the back wall. Down the back stretch a paved lane runs inside the yellow line.
 * The checkered flag area is a wedge painted between the racing surface and the pit road wall at the finish line.
 * Sizes are metres at the real corner radius; they shrink with a smaller one. */
export const DELLS_INFIELD = {
  /** Grass between the racing surface and the pit road's outer wall. */
  grass: 10.5,
  wall: 0.4, wallH: 0.85,
  /** Pit road width down the front stretch and round the north end, and round the south end. */
  road: 17, roadSouth: 12.5,
  /** Pit stalls against the pad's wall: length along the wall and depth. */
  stall: 6, stallDepth: 5,
  /** Paved lane inside the yellow line down the back stretch, the grass between it and the back wall, and the band of
   * grass inside that wall. */
  lane: 4.5, backGrass: 7.4, padGrass: 7.8,
  /** Lap quarters where the pit road's outer wall ends: at turn 3 (the way in) and at turn 2 (the way out). */
  wallEnds: [3.33, 1.86] as const,
  /** Lanes between the pit road and the back stretch: lap quarters they cover and their width. */
  enter: [2.9, 3.3] as const, exit: [1.78, 2.16] as const, laneW: 7.5,
  /** Checkered flag area: half length along the racing surface, half length at the pit road wall, square size. */
  checker: { half: 14.5, tip: 3.5, square: 1.2 },
  /** Inside edge radius of the real track's racing surface; the plan is drawn for this and scales below it. */
  realEdge: 42.292,
}

/** A point of the infield plan in world metres: x along the track (turns 1–2 at +x), z toward the front stretch. */
export type PlanPoint = [number, number]

export type DellsInfield = {
  /** Scale of the plan (1 at the real corner radius) and whether the pit road fits at all. */
  k: number
  road: boolean
  /** Inside edge of the racing surface as a positive distance in from the centreline (the half width). */
  edge: number
  /** How far in from the racing surface the pit road's outer wall stands at `s` (it swings out to the racing surface
   * at its turn 2 end). */
  outerInset: (s: number) => number
  /** Centre lines of the three walls: the pit road's outer wall, the pad's wall toward the pit road, and the back wall. */
  walls: { outer: PlanPoint[]; pad: PlanPoint[]; back: PlanPoint[] }
  /** Outlines: all the asphalt inside the walls, the tan pad, and the band of grass on it. */
  yard: PlanPoint[]
  pad: PlanPoint[]
  padGrass: PlanPoint[]
  /** The two lanes across the grass: where along the lap, their centre (metres in from the racing surface) and width. */
  lanes: Array<{ name: 'enter' | 'exit'; s0: number; s1: number; inset: (s: number) => number; width: (s: number) => number }>
  /** The paved lane down the back stretch: lap span and its two edges (metres in from the racing surface). */
  backLane: { s0: number; s1: number; from: number; to: number }
  /** Pit stalls: each a quad on the pit road against the pad's wall. */
  stalls: PlanPoint[][]
  /** Painted lane lines on the pit road (centre lines). */
  lines: PlanPoint[][]
  /** The checkered wedge in track coordinates: `s0`–`s1` along the racing surface at `lat0`, `t0`–`t1` at the pit road
   * wall at `lat1`. */
  checker: { s0: number; s1: number; t0: number; t1: number; lat0: number; lat1: number; square: number }
  /** Where the scoring pylon stands (beside the checkers, behind the pit road wall). */
  pylon: PlanPoint
}

/** The infield laid out for a track; `sLine` is the finish line. */
export function dellsInfield(b: Bends, sLine: number): DellsInfield {
  const I = DELLS_INFIELD, R = b.TURN / Math.PI, rin = R - b.HW, k = Math.min(1, rin / I.realEdge), Lh = b.L / 2
  const road = rin >= 16
  const g = I.grass * k, w = I.wall, ro = rin - g
  const point = (s: number, inset: number): PlanPoint => { const p = trackPoint(s, -b.HW - inset, b); return [p.x, p.z] }
  const [qNorth, qSouth] = I.wallEnds, sNorth = quarterS(qNorth, b), sSouth = quarterS(qSouth, b) + b.P, sFlare = quarterS(1.5, b) + b.P
  const outerInset = (s: number) => {
    let u = s
    while (u < sNorth) u += b.P
    while (u > sNorth + b.P) u -= b.P
    return g + (2.9 * k - g) * smooth((u - sFlare) / (sSouth - sFlare))
  }
  const along = (s0: number, s1: number, inset: (s: number) => number, step = 1.5): PlanPoint[] => {
    const n = Math.max(2, Math.ceil((s1 - s0) / step)), out: PlanPoint[] = []
    for (let i = 0; i <= n; i++) { const s = s0 + ((s1 - s0) * i) / n; out.push(point(s, inset(s))) }
    return out
  }
  const outer = along(sNorth, sSouth, outerInset)
  const outerFace = along(sNorth, sSouth, s => outerInset(s) + w / 2)

  const zp = ro - w - I.road * k, xn = -(Lh + ro - w - I.road * k), xs = Lh + ro - w - I.roadSouth * k
  const zb = -(rin - (I.lane + I.backGrass) * k - 0.4), zg = zb + w + I.padGrass * k, cr = 6 * k
  const arc = (cx: number, cz: number, a0: number, a1: number): PlanPoint[] => Array.from({ length: 7 }, (_x, i) => { const a = a0 + ((a1 - a0) * i) / 6; return [cx + Math.cos(a) * cr, cz + Math.sin(a) * cr] as PlanPoint })
  const padWall: PlanPoint[] = [[xn, -7.3 * k], ...arc(xn + cr, zp - cr, Math.PI, Math.PI / 2), ...arc(xs - cr, zp - cr, Math.PI / 2, 0), [xs, -21 * k]]
  const bez = (a: PlanPoint, c: PlanPoint, e: PlanPoint, n = 10): PlanPoint[] => Array.from({ length: n + 1 }, (_x, i) => { const t = i / n, u = 1 - t; return [u * u * a[0] + 2 * u * t * c[0] + t * t * e[0], u * u * a[1] + 2 * u * t * c[1] + t * t * e[1]] as PlanPoint })
  const backStart: PlanPoint = [-Lh - 15.4 * k, -20.9 * k], backEnd: PlanPoint = [Lh + 14 * k, zb + w / 2]
  const back: PlanPoint[] = [...bez(backStart, [-Lh - 3 * k, zb + w / 2], [-Lh + 7 * k, zb + w / 2]), backEnd]
  const shift = (pts: PlanPoint[], d: number): PlanPoint[] => pts.map(([x, z]) => [x, z + d] as PlanPoint)

  const xg = 15.7 * (Lh / 42.05) * k, padBack = zb + w
  const pad: PlanPoint[] = [...padWall, [backEnd[0] - 1, padBack], [xg, padBack], [xg - 3.7 * k, zg], [-Lh + 2 * k, zg], [-Lh - 12 * k, -14.5 * k]]
  const padGrass: PlanPoint[] = [[xg, padBack], [xg - 3.7 * k, zg], [-Lh + 2 * k, zg], [-Lh - 12 * k, -14.5 * k], ...shift(back.slice(0, -1), w / 2 + 0.05)]
  const yard: PlanPoint[] = [...outerFace, ...shift([...back].reverse(), w / 2)]

  const [e0, e1] = I.enter, [x0, x1] = I.exit
  const mouthIn = 14 * k, mouthOut = 7 * k, mid = 0.4 + (I.lane * k) / 2
  const sE0 = quarterS(e0, b), sE1 = quarterS(e1, b), sX0 = quarterS(x0, b), sX1 = quarterS(x1, b)
  const lanes: DellsInfield['lanes'] = [
    { name: 'enter', s0: sE0, s1: sE1 + 6, inset: s => mid + (mouthIn - mid) * smooth((s - sE0) / (sE1 - sE0)) + Math.max(0, s - sE1) * 0.5, width: s => (I.lane + (I.laneW - I.lane) * smooth((s - sE0) / (sE1 - sE0))) * k },
    { name: 'exit', s0: sX0 - 4, s1: sX1, inset: s => mouthOut + (mid - mouthOut) * smooth((s - sX0) / (sX1 - sX0)), width: s => (I.laneW + (I.lane - I.laneW) * smooth((s - sX0) / (sX1 - sX0))) * k },
  ]
  const backLane = { s0: sX1, s1: sE0, from: 0.4, to: 0.4 + I.lane * k }

  const stalls: PlanPoint[][] = [], lines: PlanPoint[][] = [], sd = I.stallDepth * k, face = w / 2
  if (road) {
    const f0 = xn + cr + 1, f1 = xs - cr - 1, nf = Math.max(1, Math.round((f1 - f0) / I.stall)), df = (f1 - f0) / nf
    for (let i = 0; i < nf; i++) stalls.push([[f0 + i * df, zp + face], [f0 + (i + 1) * df, zp + face], [f0 + (i + 1) * df, zp + face + sd], [f0 + i * df, zp + face + sd]])
    const s0z = -20 * k, s1z = zp - cr - 1, ns = Math.max(1, Math.round((s1z - s0z) / I.stall)), ds = (s1z - s0z) / ns
    for (let i = 0; i < ns; i++) stalls.push([[xs + face, s0z + i * ds], [xs + face + sd, s0z + i * ds], [xs + face + sd, s0z + (i + 1) * ds], [xs + face, s0z + (i + 1) * ds]])
    const n0z = -6 * k, n1z = zp - cr - 1, nn = Math.max(1, Math.round((n1z - n0z) / I.stall)), dn = (n1z - n0z) / nn
    for (let i = 0; i < nn; i++) stalls.push([[xn - face, n0z + i * dn], [xn - face - sd, n0z + i * dn], [xn - face - sd, n0z + (i + 1) * dn], [xn - face, n0z + (i + 1) * dn]])
    lines.push(along(quarterS(3.62, b), quarterS(1.3, b) + b.P, () => g + w + 5.2 * k, 2))
    lines.push([[f0 - 2, zp + face + sd + 3.6 * k], [f1 + 2, zp + face + sd + 3.6 * k]])
  }

  const C = I.checker
  return {
    k, road, edge: b.HW, outerInset, walls: { outer, pad: padWall, back }, yard, pad, padGrass, lanes, backLane, stalls, lines,
    checker: { s0: sLine - C.half, s1: sLine + C.half, t0: sLine - C.tip, t1: sLine + C.tip, lat0: -b.HW - 0.45, lat1: -b.HW - (road ? g - 0.15 : Math.min(g, rin * 0.5)), square: C.square },
    pylon: point(sLine - C.tip - 2.2, g + w + 1.4),
  }
}

/** Where the woods stand round Dells Raceway Park (from the aerial photos): metres behind the outside wall at which the
 * trees begin, by lap quarter. Round turns 3 and 4 the woods come right up to the track; behind the pits and south of
 * the track they stand beyond the lots; west of the front stretch is open field. */
export const DELLS_WOODS = {
  edge: [[0, 150], [1, 150], [1.5, 130], [2, 118], [2.7, 114], [2.8, 14], [2.9, 8], [3.9, 8], [3.97, 44], [4, 150]] as Array<[number, number]>,
  /** Lap quarters where the woods are thick; elsewhere only scattered trees stand past the edge. */
  thick: [1.3, 3.97] as [number, number],
  sparse: 0.16,
  /** How far past the edge the woods run before thinning out. */
  depth: 130,
}

/** Metres behind the outside wall where the trees begin at lap quarter `q`. */
export function woodsEdge(q: number): number {
  const K = DELLS_WOODS.edge, u = mod(q, 4)
  for (let i = 0; i + 1 < K.length; i++) if (u >= K[i][0] && u <= K[i + 1][0]) return K[i][1] + (K[i + 1][1] - K[i][1]) * smooth((u - K[i][0]) / (K[i + 1][0] - K[i][0]))
  return K[0][1]
}

/** Share of the ground that is wooded at lap quarter `q`, `d` metres behind the outside wall (0 on open ground). */
export function woodsCover(q: number, d: number): number {
  const W = DELLS_WOODS, past = d - woodsEdge(q)
  if (past < 0) return 0
  const u = mod(q, 4), thick = u >= W.thick[0] && u <= W.thick[1]
  return (thick ? 1 : W.sparse) * (1 - smooth((past - (W.depth - 50)) / 50))
}
