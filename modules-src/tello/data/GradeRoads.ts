/**
 * Every road is graded the way a real one is built (renderer-free, made at load before the sidewalk streets are levelled).
 * The lidar ground is 4 m apart, so a road laid straight on it leans and ripples wherever a bank, a ditch or a stray
 * return sits beside it. Here each highway, street, lane and gravel drive gets one smooth line of heights along its
 * centre, and the ground under it and just past its edges is set level across to that line, easing back into the survey's
 * ground over a few metres. Wheels, feet and the drawn road all read the same grid, so they agree.
 *
 * Bigger roads are graded first and a smaller one meets them at their height. A road rises or falls to a bridge's deck
 * over its approach, so there is no step at the joint; water and the ground under a deck are left alone.
 */
import type { BridgeData, MapDoc, MapGrids, RoadData, RoadKind } from './MapData'
import type { StreetProfile } from './Streets'
import { resample } from '../world/Poly'

const STEP = 2
/** How far along the road its heights are averaged (the bell curve's width, metres). */
const SMOOTH: Record<number, number> = { 0: 12, 1: 9, 2: 5, 3: 5 }
/** Level ground past the road's edge: a grid cell's reach for roads people drive fast, less along driveways. */
const SHOULDER: Record<number, number> = { 0: 5.7, 1: 5, 2: 3, 3: 3 }
const EASE: Record<number, number> = { 0: 9, 1: 7, 2: 4, 3: 4 }
/** The most a grid node is raised or lowered. */
const MAX_CHANGE: Record<number, number> = { 0: 2, 1: 1.6, 2: 0.8, 3: 0.8 }
/** A road's own line eases to the height of the road it meets over this distance. */
const MEET = 16
/** A road meets a bridge's deck over this distance. */
const APPROACH = 32
/** A deck this far under the road's ground was measured at the water, not on the bridge: the ground carries the road there. */
const DEEP_DECK = 3
/** No grading this close to downtown's stone bridge (`fixBridge` shapes its approaches), and full grading from `BRIDGE_FULL` out. */
const BRIDGE_NONE = 14
const BRIDGE_FULL = 30

const smoothstep = (a: number, b: number, v: number) => {
  const t = Math.min(1, Math.max(0, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Averages `v` (stations at distances `along`) under a bell curve `sigma` metres wide. */
export function smoothAlong(v: readonly number[], along: readonly number[], sigma: number): number[] {
  const reach = sigma * 2.5
  return v.map((_x, i) => {
    let sum = 0, weight = 0
    for (let k = i; k >= 0 && along[i] - along[k] <= reach; k--) {
      const w = Math.exp(-((along[i] - along[k]) ** 2) / (2 * sigma * sigma))
      sum += v[k] * w
      weight += w
    }
    for (let k = i + 1; k < v.length && along[k] - along[i] <= reach; k++) {
      const w = Math.exp(-((along[k] - along[i]) ** 2) / (2 * sigma * sigma))
      sum += v[k] * w
      weight += w
    }
    return sum / weight
  })
}

export function gradeRoads(doc: MapDoc, grids: MapGrids, profiles: Map<RoadData, StreetProfile>): number {
  const f = doc.frame
  const side = grids.side
  const ground = grids.ground
  const groundAt = (x: number, z: number) => {
    const gx = Math.min(side - 1.0001, Math.max(0, (x - f.x0) / f.cell)), gz = Math.min(side - 1.0001, Math.max(0, (z - f.z0) / f.cell))
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j
    const a = ground[j * side + i], b = ground[j * side + i + 1], c = ground[(j + 1) * side + i], d = ground[(j + 1) * side + i + 1]
    return (fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz)) / 100
  }
  const bridges: number[] = []
  for (const b of doc.bridges) if (b.s) for (let k = 0; k < b.p.length; k += 2) bridges.push(b.p[k], b.p[k + 1])
  const decks = doc.bridges.filter((b) => b.k <= 3 && !b.s)
  const bridgeFade = (x: number, z: number) => {
    let near = Infinity
    for (let k = 0; k < bridges.length; k += 2) {
      const dx = Math.abs(bridges[k] - x), dz = Math.abs(bridges[k + 1] - z)
      if (dx < BRIDGE_FULL && dz < BRIDGE_FULL) near = Math.min(near, Math.hypot(dx, dz))
    }
    return smoothstep(BRIDGE_NONE, BRIDGE_FULL, near)
  }
  /** How firmly a node already belongs to a bigger road. */
  const held = new Map<number, number>()
  const order = doc.roads.filter((r) => r.k <= 3 && r.p.length >= 4).sort((a, b) => a.k - b.k || b.w - a.w)
  let moved = 0
  for (const road of order) {
    const kind = road.k as RoadKind
    const pts = resample(road.p, STEP)
    const n = pts.length / 2
    const along = [0]
    for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1]))
    const total = along[n - 1]
    if (total < 3) continue
    const raw: number[] = []
    for (let i = 0; i < n; i++) raw.push(groundAt(pts[i * 2], pts[i * 2 + 1]))
    const y = smoothAlong(raw, along, SMOOTH[kind])
    const first = raw[0] - y[0], last = raw[n - 1] - y[n - 1]
    for (let i = 0; i < n; i++) y[i] += first * (1 - smoothstep(0, MEET, along[i])) + last * (1 - smoothstep(0, MEET, total - along[i]))
    // The deck is flat: hold its height along it, and carry the difference down each approach.
    // A road that ends where a bridge begins has the same approach to climb.
    const ends = [pts[0], pts[1], pts[n * 2 - 2], pts[n * 2 - 1]]
    const touches = (b: BridgeData, x: number, z: number) => Math.min(Math.hypot(b.p[0] - x, b.p[1] - z), Math.hypot(b.p[b.p.length - 2] - x, b.p[b.p.length - 1] - z)) < 2.5
    const own = decks.filter((b) => {
      if (doc.roads[b.r] !== road && !touches(b, ends[0], ends[1]) && !touches(b, ends[2], ends[3])) return false
      const middle = (b.p.length / 4 | 0) * 2
      let line = -Infinity
      for (let i = 0; i < n; i++) if (Math.hypot(pts[i * 2] - b.p[middle], pts[i * 2 + 1] - b.p[middle + 1]) < APPROACH) line = Math.max(line, raw[i])
      return line - b.y < DEEP_DECK
    })
    const over = new Int16Array(n).fill(-1)
    for (let i = 0; i < n; i++) for (let q = 0; q < own.length; q++) if (deckDistance(own[q].p, pts[i * 2], pts[i * 2 + 1]) < 0.6 || touches(own[q], pts[i * 2], pts[i * 2 + 1])) over[i] = q
    for (let q = 0; q < own.length; q++) {
      let a = -1, b = -1
      for (let i = 0; i < n; i++) if (over[i] === q) { if (a < 0) a = i; b = i }
      if (a < 0) continue
      const before = own[q].y - y[Math.max(0, a - 1)], after = own[q].y - y[Math.min(n - 1, b + 1)]
      for (let i = 0; i < n; i++) {
        if (i >= a && i <= b) y[i] = own[q].y
        else if (i < a) y[i] += before * (1 - smoothstep(0, APPROACH, along[a] - along[i]))
        else y[i] += after * (1 - smoothstep(0, APPROACH, along[i] - along[b]))
      }
    }
    const prof = profiles.get(road)
    let half = road.w / 2
    if (prof) for (const h of prof.half) half = Math.max(half, h)
    const level = half + SHOULDER[kind]
    const reach = level + EASE[kind]
    const near = new Map<number, { d: number; y: number; deck: boolean }>()
    const reach2 = reach * reach
    for (let i = 0; i + 1 < n; i++) {
      const ax = pts[i * 2], az = pts[i * 2 + 1], dx = pts[i * 2 + 2] - ax, dz = pts[i * 2 + 3] - az
      const len2 = dx * dx + dz * dz
      if (len2 < 1e-6) continue
      const i0 = Math.max(0, Math.floor((Math.min(ax, ax + dx) - reach - f.x0) / f.cell)), i1 = Math.min(side - 1, Math.ceil((Math.max(ax, ax + dx) + reach - f.x0) / f.cell))
      const j0 = Math.max(0, Math.floor((Math.min(az, az + dz) - reach - f.z0) / f.cell)), j1 = Math.min(side - 1, Math.ceil((Math.max(az, az + dz) + reach - f.z0) / f.cell))
      for (let j = j0; j <= j1; j++) {
        for (let q = i0; q <= i1; q++) {
          const px = f.x0 + q * f.cell - ax, pz = f.z0 + j * f.cell - az
          const t = Math.max(0, Math.min(1, (px * dx + pz * dz) / len2))
          const ex = px - dx * t, ez = pz - dz * t
          const d2 = ex * ex + ez * ez
          if (d2 > reach2) continue
          const k = j * side + q
          const d = Math.sqrt(d2)
          const was = near.get(k)
          if (was && d >= was.d) continue
          const height = y[i] + (y[i + 1] - y[i]) * t, deck = over[i] >= 0 && over[i + 1] >= 0 && t > 0 && t < 1
          if (was) {
            was.d = d
            was.y = height
            was.deck = deck
          } else near.set(k, { d, y: height, deck })
        }
      }
    }
    const hold: [number, number][] = []
    for (const [k, t] of near) {
      const across = 1 - smoothstep(level, reach, t.d)
      hold.push([k, across])
      if (grids.water[k] > ground[k] || t.deck) continue
      const free = 1 - (held.get(k) ?? 0)
      if (across * free <= 0) continue
      const w = across * free * bridgeFade(f.x0 + (k % side) * f.cell, f.z0 + Math.floor(k / side) * f.cell)
      if (w <= 0) continue
      const old = ground[k] / 100
      const change = Math.max(-MAX_CHANGE[kind], Math.min(MAX_CHANGE[kind], t.y - old))
      const next = Math.max(0, Math.round((old + change * w) * 100))
      if (next !== ground[k]) {
        ground[k] = next
        moved++
      }
    }
    for (const [k, w] of hold) if (w > (held.get(k) ?? 0)) held.set(k, w)
  }
  return moved
}

/** Distance from (x, z) to a polyline. */
function deckDistance(p: readonly number[], x: number, z: number): number {
  let best = Infinity
  for (let k = 0; k + 3 < p.length; k += 2) {
    const ax = p[k], az = p[k + 1], dx = p[k + 2] - ax, dz = p[k + 3] - az
    const t = ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)
    if (t < 0 || t > 1) continue
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}
