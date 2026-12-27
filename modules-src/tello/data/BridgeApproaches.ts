/**
 * The road up to each end of a bridge (renderer-free, made at load after the streets are levelled). A deck is flat and the
 * ground beside the water is not, so without this the road steps down onto the deck or climbs off it in a few metres.
 * Here the ground carries the deck's height a little way in under the deck and leaves it on one smooth curve that meets
 * the road's own height and slope at the far end of the approach. The river's bed is left alone.
 */
import type { MapDoc, MapGrids, RoadData } from './MapData'
import type { StreetProfile } from './Streets'
import { resample } from '../world/Poly'

const STEP = 1
/** The longest approach, and the shortest one worth shaping when a crossing street cuts it off, metres. */
const LONGEST = 30
const SHORTEST = 14
/** The ground is level with the deck this far in from its end, so the road never rests on a slope running down to the water. */
const ABUTMENT = 4.5
/** The deck runs on over its abutment this far onto land, and the approach's curve starts where it ends. */
const SEAT = 2.5
/** A deck this far under its road was measured at the water, not on the bridge. */
const DEEP_DECK = 3
/** Level ground past the road's edge (its sidewalks, downtown), and the width it eases back over. */
const SHOULDER = 4.5
const EASE = 5

/** Steps along the way out to where the ground is the road's own, clear of the deck's end. */
const BESIDE = 3

type Point = [number, number]

/** Height at `t` (0..1) of a curve that starts level at `from` and arrives at `to` climbing `slope` per metre. */
export function approachHeight(from: number, to: number, slope: number, length: number, t: number): number {
  const t2 = t * t, t3 = t2 * t
  return from * (2 * t3 - 3 * t2 + 1) + to * (3 * t2 - 2 * t3) + slope * length * (t3 - t2)
}

/** The way out from a bridge's end along its road and whatever road carries straight on; stops at a crossing street once it is long enough. */
export function wayOut(roads: readonly RoadData[], start: Point, away: Point): Point[] {
  const out: Point[] = [start]
  let at = start, dir = away, left = LONGEST
  const used = new Set<RoadData>()
  while (left > 0) {
    let best: { road: RoadData; pts: Point[]; dot: number } | null = null
    for (const road of roads) {
      if (used.has(road)) continue
      const line = resample(road.p, STEP), n = line.length / 2
      let near = 0, dist = Infinity
      for (let i = 0; i < n; i++) {
        const d = Math.hypot(line[i * 2] - at[0], line[i * 2 + 1] - at[1])
        if (d < dist) [near, dist] = [i, d]
      }
      if (dist > 1.6) continue
      for (const step of [1, -1]) {
        const pts: Point[] = []
        for (let i = near + step; i >= 0 && i < n; i += step) pts.push([line[i * 2], line[i * 2 + 1]])
        if (pts.length < 2) continue
        const to = pts[Math.min(4, pts.length - 1)], len = Math.hypot(to[0] - at[0], to[1] - at[1]) || 1
        const dot = ((to[0] - at[0]) * dir[0] + (to[1] - at[1]) * dir[1]) / len
        if (dot > 0.8 && (!best || dot > best.dot)) best = { road, pts, dot }
      }
    }
    if (!best) break
    used.add(best.road)
    for (const p of best.pts) {
      const d = Math.hypot(p[0] - at[0], p[1] - at[1])
      if (d < 0.05) continue
      dir = [(p[0] - at[0]) / d, (p[1] - at[1]) / d]
      out.push(p)
      at = p
      left -= d
      if (left <= 0) break
    }
    const crossing = roads.some((r) => !used.has(r) && [0, r.p.length - 2].some((k) => Math.hypot(r.p[k] - at[0], r.p[k + 1] - at[1]) < 1.6))
    if (crossing && LONGEST - left >= SHORTEST && roads.filter((r) => [0, r.p.length - 2].some((k) => Math.hypot(r.p[k] - at[0], r.p[k + 1] - at[1]) < 1.6)).length > 2) break
  }
  return out
}

/** The survey measured some decks low, between the deck and the water: none lies below the line between the road at its two ends. */
export function seatDecks(doc: MapDoc, grids: MapGrids): number {
  const f = doc.frame
  const level = (x: number, z: number) => grids.ground[Math.round((z - f.z0) / f.cell) * grids.side + Math.round((x - f.x0) / f.cell)] / 100
  let raised = 0
  for (const bridge of doc.bridges) {
    if (bridge.k > 1 || bridge.s) continue
    const p = bridge.p, last = p.length - 2
    const ends = [[0, 2], [last, last - 2]].map(([e, inner]) => {
      const back = Math.hypot(p[e] - p[inner], p[e + 1] - p[inner + 1]) || 1
      return level(p[e] + ((p[e] - p[inner]) / back) * f.cell, p[e + 1] + ((p[e + 1] - p[inner + 1]) / back) * f.cell)
    })
    const line = (ends[0] + ends[1]) / 2
    if (line <= bridge.y || line - bridge.y > DEEP_DECK) continue
    bridge.y = Math.round(line * 100) / 100
    raised++
  }
  return raised
}

export function easeBridges(doc: MapDoc, grids: MapGrids, profiles: Map<RoadData, StreetProfile>): number {
  const f = doc.frame, side = grids.side, ground = grids.ground
  const groundAt = (x: number, z: number) => {
    const gx = Math.min(side - 1.0001, Math.max(0, (x - f.x0) / f.cell)), gz = Math.min(side - 1.0001, Math.max(0, (z - f.z0) / f.cell))
    const i = Math.floor(gx), j = Math.floor(gz), fx = gx - i, fz = gz - j
    const a = ground[j * side + i], b = ground[j * side + i + 1], c = ground[(j + 1) * side + i], d = ground[(j + 1) * side + i + 1]
    return (fx + fz <= 1 ? a + (b - a) * fx + (c - a) * fz : d + (c - d) * (1 - fx) + (b - d) * (1 - fz)) / 100
  }
  const roads = doc.roads.filter((r) => r.k <= 1 && r.p.length >= 4)
  let moved = 0
  for (const bridge of doc.bridges) {
    if (bridge.k > 1) continue
    const p = bridge.p, last = p.length - 2
    const seats: [number, number, number][] = []
    for (const [e, inner] of [[0, 2], [last, last - 2]]) {
      const end: Point = [p[e], p[e + 1]]
      const back = Math.hypot(end[0] - p[inner], end[1] - p[inner + 1]) || 1
      const away: Point = [(end[0] - p[inner]) / back, (end[1] - p[inner + 1]) / back]
      const way = wayOut(roads, end, away)
      const along = [0]
      for (let i = 1; i < way.length; i++) along.push(along[i - 1] + Math.hypot(way[i][0] - way[i - 1][0], way[i][1] - way[i - 1][1]))
      const total = along[along.length - 1]
      if (total < SHORTEST) continue
      const n = way.length, to = groundAt(...way[n - 1])
      if (groundAt(...way[BESIDE]) - bridge.y > DEEP_DECK) continue
      const before = Math.max(0, n - 5)
      const slope = (to - groundAt(...way[before])) / (total - along[before] || 1)
      const road = doc.roads[bridge.r]
      const prof = road ? profiles.get(road) : undefined
      const half = prof ? Math.max(...prof.half) : (road?.w ?? bridge.w) / 2
      const level = half + SHOULDER, reach = level + EASE
      const line: { x: number; z: number; y: number }[] = [{ x: end[0] - away[0] * ABUTMENT, z: end[1] - away[1] * ABUTMENT, y: bridge.y }]
      const seat = bridge.s ? 0 : SEAT
      way.forEach(([x, z], i) => line.push({ x, z, y: approachHeight(bridge.y, to, slope, total - seat, Math.max(0, along[i] - seat) / (total - seat)) }))
      if (seat) seats.push([e, end[0] + away[0] * seat, end[1] + away[1] * seat])
      const near = new Map<number, { d: number; y: number }>()
      for (let i = 0; i + 1 < line.length; i++) {
        const a = line[i], b = line[i + 1], dx = b.x - a.x, dz = b.z - a.z, len2 = dx * dx + dz * dz
        if (len2 < 1e-6) continue
        for (let j = Math.max(0, Math.floor((Math.min(a.z, b.z) - reach - f.z0) / f.cell)); j <= Math.min(side - 1, Math.ceil((Math.max(a.z, b.z) + reach - f.z0) / f.cell)); j++) {
          for (let q = Math.max(0, Math.floor((Math.min(a.x, b.x) - reach - f.x0) / f.cell)); q <= Math.min(side - 1, Math.ceil((Math.max(a.x, b.x) + reach - f.x0) / f.cell)); q++) {
            const px = f.x0 + q * f.cell - a.x, pz = f.z0 + j * f.cell - a.z
            const raw = (px * dx + pz * dz) / len2
            // Nothing past either end of the approach: under the deck lies the river, and beyond it the road is already right.
            if ((i === 0 && raw < 0) || (i === line.length - 2 && raw > 1)) continue
            const t = Math.max(0, Math.min(1, raw))
            const d = Math.hypot(px - dx * t, pz - dz * t)
            const k = j * side + q, was = near.get(k)
            if (d <= reach && (!was || d < was.d)) near.set(k, { d, y: a.y + (b.y - a.y) * t })
          }
        }
      }
      for (const [k, t] of near) {
        if (grids.water[k] > ground[k]) continue
        const w = t.d <= level ? 1 : 1 - (t.d - level) / EASE
        const old = ground[k] / 100
        const next = Math.max(0, Math.round((old + (t.y - old) * w * w * (3 - 2 * w)) * 100))
        if (next === ground[k]) continue
        ground[k] = next
        moved++
      }
    }
    for (const [e, x, z] of seats) [p[e], p[e + 1]] = [Math.round(x * 100) / 100, Math.round(z * 100) / 100]
  }
  return moved
}
