/**
 * Downtown Montello's sidewalks and street paint. Every downtown street has a raised sidewalk from the curb to the
 * building fronts (ten feet; on West Montello Street a five-foot walk along the curb and the storefront apron behind
 * it), dropping to a curb cut at alleys and driveways and stopping at cross streets. The paint: a double yellow centre line, and on each side the white line along the
 * parking lane with a tick at every stall, or a white edge line where there's no room to park. Lines stop short of
 * every cross street and break for alleys and driveways. At the light where Main Street meets State Highway 23 there
 * are stop bars on each approach and ladder crosswalks across West Montello Street and both of Main Street's legs.
 * Streets outside downtown are unmarked; highways and county roads get white edge lines and a broken or double yellow centre line.
 */
import { Color3 } from '@babylonjs/core/Maths/math.color'
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import type { RoadData } from '../data/MapData'
import { CURB, CURB_WALK, isMainLeg, LANE, LEG_WIDTH, townProfiles, type StreetProfile } from '../data/Streets'
import { detailTexture } from '../../rackreel/world/World'
import type { TelloLand } from '../region'
import type { Floor } from './Floor'
import { arcsByRoad, cornerCuts, CURB_TOP, edgeLine, keptSpans, projectOn } from './Curbs'
import { batchOf, CELL, stationsOf, toMesh, type Batch } from './Roads'
import { surfaceMaterial, type SurfaceSpec } from './Surfaces'
import { pavementOf } from './Clearance'
import { FORECOURT } from '../data/Forecourts'
import { pointInRing } from './Poly'

const LIFT = 0.085
/** A piece of sidewalk whose centre is this far onto a road's pavement lies across that road, and is left out. */
const WALK_OVER_ROAD = 0.35
/** A flat piece of walk this close to another road's pavement (or onto it) is left out too, so no slab juts into a junction. */
const WALK_NEAR_ROAD = -0.3
const LINE = 0.11
const STALL = 6.7
const TICK = 1.9
/** Metres the white line moves over for each metre along the street. */
const TAPER = 0.1

type Paint = 'white' | 'yellow' | 'walk' | 'apron' | 'curb'
/** The street's own lift (highway class), and the sidewalk's top above it. */
const ROAD = 0.06
const WALK = ROAD + CURB

interface Gap { x: number; z: number; r: number; full: boolean }

/**
 * Downtown sidewalks and street paint, and the highway lines. The street profiles were worked out before the World
 * Editor's edits ran, so only the streets still on the map are painted.
 */
/** Street paint, sidewalks and highway lines; `pace`, when given, is awaited between streets so a running game keeps drawing frames. */
export async function buildStreetPaint(scene: Scene, land: TelloLand, pace?: () => Promise<void>, floor?: Floor): Promise<Mesh[]> {
  const profiles = townProfiles(land.doc)
  const batches = new Map<string, Batch>()
  const pavement = pavementOf(land)
  const forecourts = land.doc.lots.filter((l) => FORECOURT.test((l as { n?: string }).n ?? ''))
  const quad: Quad = (paint, c, lift = LIFT, ys, along) => {
    if (along !== null && (paint === 'walk' || paint === 'apron' || paint === 'curb')) {
      // Sidewalks stop where another street or lane crosses them, and open onto fuel forecourts.
      const cx = (c[0][0] + c[1][0] + c[2][0] + c[3][0]) / 4, cz = (c[0][1] + c[1][1] + c[2][1] + c[3][1]) / 4
      if (pavement.inside(cx, cz) > (paint === 'curb' ? WALK_OVER_ROAD : WALK_NEAR_ROAD)) return
      if (forecourts.some((l) => pointInRing(l.p, cx, cz))) return
    }
    if (floor && (paint === 'walk' || paint === 'apron')) floor.quad(c, ys ?? [lift, lift, lift, lift])
    const b = batchOf(batches, `${paint}|${Math.floor(c[0][0] / CELL)},${Math.floor(c[0][1] / CELL)}`)
    const v = b.positions.length / 3
    c.forEach(([x, z], k) => {
      b.positions.push(land.toSceneX(x), ys ? land.heightAt(x, z) + ys[k] : land.heightAt(x, z) + lift, land.toSceneZ(z))
      b.uvs.push(x, z + (ys ? ys[k] : 0))
    })
    if (along) along.forEach((d, k) => { b.lane[(v + k) * 2] = d; b.lane[(v + k) * 2 + 1] = -1 })
    b.indices.push(v, v + 1, v + 2, v, v + 2, v + 3)
  }
  const live = new Set(land.doc.roads)
  const arcs = arcsByRoad(land.doc)
  for (const [road, prof] of profiles) {
    if (!live.has(road)) continue
    if (pace) await pace()
    const gaps = gapsFor(land, road)
    paintStreet(prof, gaps, quad)
    sidewalks(road, prof, gaps, arcs, quad, road.n === 'West Montello Street')
  }
  cornerPads(profiles, live, arcs, quad)
  for (const m of junctionMarks(land)) quad('white', m)
  for (const road of land.doc.roads) {
    if (!hasHighwayLines(road) || profiles.has(road)) continue
    if (pace) await pace()
    highwayLines(land, road, gapsFor(land, road), quad)
  }
  const detail = () => detailTexture(scene)
  const slab = (color: SurfaceSpec['color'], tint: Color3): SurfaceSpec => ({ color, zOffset: -12, layers: [{ key: 'broomed-concrete', road: true }], painted: { texture: detail, tint } })
  // Paint lies in the asphalt's grain and wears off its high stones.
  const line = (color: SurfaceSpec['color']): SurfaceSpec => ({ color, zOffset: -12, drift: 0.12, layers: [{ key: 'asphalt', contrast: 0.32, bump: 0.8, worn: 0.32 }], painted: { texture: () => null, tint: new Color3(...color) } })
  const mats: Record<Paint, StandardMaterial> = {
    white: surfaceMaterial(scene, 'tello-paint-white', line([0.66, 0.66, 0.62])),
    yellow: surfaceMaterial(scene, 'tello-paint-yellow', line([0.66, 0.4, 0.045])),
    walk: surfaceMaterial(scene, 'tello-paint-walk', slab([0.31, 0.3, 0.272], new Color3(0.74, 0.73, 0.7))),
    apron: surfaceMaterial(scene, 'tello-paint-apron', slab([0.25, 0.175, 0.14], new Color3(0.6, 0.5, 0.45))),
    curb: surfaceMaterial(scene, 'tello-paint-curb', slab([0.32, 0.31, 0.28], new Color3(0.82, 0.81, 0.78))),
  }
  const out: Mesh[] = []
  for (const [key, b] of batches) {
    if (!b.indices.length) continue
    out.push(toMesh(scene, `tello-paint:${key}`, b, mats[key.split('|')[0] as Paint]))
  }
  return out
}

/** Where `road`'s lines stop: cross streets (everything) and alleys or driveways (just the curb-side lines). */
function gapsFor(land: TelloLand, road: RoadData): Gap[] {
  const out: Gap[] = []
  const p = road.p
  const ends = [[p[0], p[1]], [p[p.length - 2], p[p.length - 1]]]
  const reach = road.w / 2 + 7
  let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
  for (let k = 0; k + 1 < p.length; k += 2) {
    x0 = Math.min(x0, p[k])
    x1 = Math.max(x1, p[k])
    z0 = Math.min(z0, p[k + 1])
    z1 = Math.max(z1, p[k + 1])
  }
  for (const other of land.doc.roads) {
    if (other === road || other.k > 3) continue
    const q = other.p
    for (const [x, z] of [[q[0], q[1]], [q[q.length - 2], q[q.length - 1]]]) {
      if (x < x0 - reach || x > x1 + reach || z < z0 - reach || z > z1 + reach) continue
      if (distTo(p, x, z) > reach) continue
      // The same street carrying on from one of this road's own ends isn't a crossing.
      const ownEnd = ends.some(([ex, ez]) => Math.hypot(ex - x, ez - z) < 0.6)
      if (ownEnd && other.n === road.n && !isMainLeg(other)) continue
      if (other.k <= 1) out.push({ x, z, r: Math.max(other.w / 2 + 2.5, 6.5), full: true })
      else out.push({ x, z, r: other.w / 2 + 1, full: false })
    }
  }
  return out
}

/**
 * Lays one piece: `ys` gives each corner its own height over the ground in place of `lift`, `along` its distance down the
 * street (for the joints between slabs), or null for a piece that is kept whatever lies under it.
 */
type Quad = (paint: Paint, c: [number, number][], lift?: number, ys?: number[], along?: number[] | null) => void

/** Broken yellow centre line where passing is allowed: ten feet of paint, thirty feet of gap. */
const DASH = 3.05
const DASH_GAP = 9.15
/** Highway paint sits over the road, its fills and its junction patches. */
const HIGHWAY_PAINT = 0.1
const EDGE_IN = 0.3
const EDGE_WIDTH = 0.11
const CENTRE_WIDTH = 0.1
const CENTRE_SPLIT = 0.13
/** Tighter than this (radians turned in 48 m, about a 270 m radius) is a curve with no passing. */
const NO_PASS_TURN = 0.18
/** A stretch this close to a cross street has no passing either. */
const NO_PASS_NEAR = 35

/** Residential streets are unmarked; highways and county roads carry edge lines and a yellow centre line. */
export function hasHighwayLines(road: RoadData): boolean {
  return road.k === 0 && !isMainLeg(road) && road.w >= 7
}

/**
 * The lines on a two-lane highway: a white line near each edge, and down the middle a broken yellow line where
 * passing is allowed or a solid double yellow through curves and near cross streets. Everything stops short of cross
 * streets (the edge lines also break for driveways).
 */
function highwayLines(land: TelloLand, road: RoadData, gaps: Gap[], quad: Quad): void {
  const stations = stationsOf(road)
  const n = stations.length
  const half = road.w / 2
  const heading = (i: number) => {
    const a = stations[Math.max(0, i - 1)], b = stations[Math.min(n - 1, i + 1)]
    return Math.atan2(b.z - a.z, b.x - a.x)
  }
  const turnAt = (i: number) => {
    const a = heading(Math.max(0, i - 8)), b = heading(Math.min(n - 1, i + 8))
    return Math.abs(Math.atan2(Math.sin(b - a), Math.cos(b - a)))
  }
  const blocked = (x: number, z: number, curb: boolean) => gaps.some((g) => (g.full || curb) && Math.hypot(g.x - x, g.z - z) < g.r)
  const nearCross = (x: number, z: number) => gaps.some((g) => g.full && Math.hypot(g.x - x, g.z - z) < g.r + NO_PASS_NEAR)
  const strip = (paint: Paint, a: (typeof stations)[number], b: (typeof stations)[number], offA: number, offB: number, width: number) => {
    const w = width / 2
    const ax = a.x + a.sx * offA, az = a.z + a.sz * offA, bx = b.x + b.sx * offB, bz = b.z + b.sz * offB
    quad(paint, [[ax - a.sx * w, az - a.sz * w], [bx - b.sx * w, bz - b.sz * w], [bx + b.sx * w, bz + b.sz * w], [ax + a.sx * w, az + a.sz * w]], HIGHWAY_PAINT)
  }
  for (let i = 0; i < n - 1; i++) {
    const a = stations[i], b = stations[i + 1]
    const mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2
    if (!land.seen(mx, mz, 16) || blocked(mx, mz, false)) continue
    if (!blocked(mx, mz, true)) {
      for (const side of [-1, 1]) strip('white', a, b, side * (half * a.miter - EDGE_IN), side * (half * b.miter - EDGE_IN), EDGE_WIDTH)
    }
    const solid = Math.max(turnAt(i), turnAt(i + 1)) > NO_PASS_TURN || nearCross(mx, mz) || i < 4 || i > n - 6
    if (solid) {
      for (const side of [-1, 1]) strip('yellow', a, b, side * CENTRE_SPLIT, side * CENTRE_SPLIT, CENTRE_WIDTH)
    } else if (((a.along + b.along) / 2) % (DASH + DASH_GAP) < DASH) {
      strip('yellow', a, b, 0, 0, CENTRE_WIDTH * 1.2)
    }
  }
}

function paintStreet(prof: StreetProfile, gaps: Gap[], quad: Quad): void {
  const { pts, half, parking } = prof
  const n = pts.length / 2
  const frames: { x: number; z: number; sx: number; sz: number; tx: number; tz: number; along: number }[] = []
  let along = 0
  for (let i = 0; i < n; i++) {
    const a = Math.max(0, i - 1), c = Math.min(n - 1, i + 1)
    const dx = pts[c * 2] - pts[a * 2], dz = pts[c * 2 + 1] - pts[a * 2 + 1]
    const len = Math.hypot(dx, dz) || 1
    if (i > 0) along += Math.hypot(pts[i * 2] - pts[i * 2 - 2], pts[i * 2 + 1] - pts[i * 2 - 1])
    frames.push({ x: pts[i * 2], z: pts[i * 2 + 1], sx: -dz / len, sz: dx / len, tx: dx / len, tz: dz / len, along })
  }
  const blocked = (x: number, z: number, curb: boolean) => gaps.some((g) => (g.full || curb) && Math.hypot(g.x - x, g.z - z) < g.r)
  // A line `off` metres left of the centre (negative: right), from station i to i + 1.
  const line = (paint: Paint, i: number, off: (k: number) => number, curb: boolean) => {
    const a = frames[i], b = frames[i + 1]
    const oa = off(i), ob = off(i + 1)
    const ax = a.x + a.sx * oa, az = a.z + a.sz * oa, bx = b.x + b.sx * ob, bz = b.z + b.sz * ob
    if (blocked(ax, az, curb) || blocked(bx, bz, curb)) return
    const w = LINE / 2
    quad(paint, [[ax - a.sx * w, az - a.sz * w], [bx - b.sx * w, bz - b.sz * w], [bx + b.sx * w, bz + b.sz * w], [ax + a.sx * w, az + a.sz * w]])
  }
  // The white line runs along the parking lane, or near the curb where there is none, and tapers from one to the other.
  const white = frames.map((f) => {
    let off = Infinity
    frames.forEach((g, k) => { off = Math.min(off, (parking[k] ? LANE : half[k] - 0.3) + Math.abs(g.along - f.along) * TAPER) })
    return off
  })
  for (let i = 0; i < n - 1; i++) {
    line('yellow', i, () => 0.12, false)
    line('yellow', i, () => -0.12, false)
    for (const side of [1, -1]) line('white', i, (k) => side * white[k], true)
  }
  // Stall ticks out from the parking line to the curb.
  let next = STALL / 2
  for (let i = 0; i < n; i++) {
    const f = frames[i]
    if (f.along < next) continue
    next = f.along + STALL
    if (!parking[i]) continue
    for (const side of [1, -1]) {
      const x0 = f.x + f.sx * side * LANE, z0 = f.z + f.sz * side * LANE
      const len = Math.min(TICK, half[i] - LANE - 0.2)
      const x1 = x0 + f.sx * side * len, z1 = z0 + f.sz * side * len
      if (blocked(x0, z0, true) || blocked(x1, z1, true)) continue
      const w = LINE / 2
      quad('white', [[x0 - f.tx * w, z0 - f.tz * w], [x1 - f.tx * w, z1 - f.tz * w], [x1 + f.tx * w, z1 + f.tz * w], [x0 + f.tx * w, z0 + f.tz * w]])
    }
  }
}

function distTo(p: ArrayLike<number>, x: number, z: number): number {
  let best = Infinity
  for (let k = 0; k + 3 < p.length; k += 2) {
    const ax = p[k], az = p[k + 1], dx = p[k + 2] - ax, dz = p[k + 3] - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - (ax + dx * t), z - (az + dz * t)))
  }
  return best
}

/** A point `dist` metres from a polyline's start (or end), with its direction of travel toward that end and its left normal. */
function station(p: number[], fromEnd: boolean, dist: number): { x: number; z: number; tx: number; tz: number; sx: number; sz: number } {
  const q: number[] = []
  if (fromEnd) for (let k = p.length - 2; k >= 0; k -= 2) q.push(p[k], p[k + 1])
  else q.push(...p)
  let left = dist
  for (let k = 0; k + 3 < q.length; k += 2) {
    const dx = q[k + 2] - q[k], dz = q[k + 3] - q[k + 1]
    const len = Math.hypot(dx, dz) || 1
    if (left <= len || k + 4 >= q.length) {
      const t = Math.min(1, left / len)
      // Travel runs toward the chosen end: opposite to walking away from it.
      const tx = -dx / len, tz = -dz / len
      return { x: q[k] + dx * t, z: q[k + 1] + dz * t, tx, tz, sx: -tz, sz: tx }
    }
    left -= len
  }
  return { x: q[0], z: q[1], tx: 1, tz: 0, sx: 0, sz: 1 }
}

/** Stop bars and crosswalks at the light where Main Street's legs meet State Highway 23. */
function junctionMarks(land: TelloLand): [number, number][][] {
  const roads = land.doc.roads
  const profiles = townProfiles(land.doc)
  const out: [number, number][][] = []
  const near = (r: RoadData, x: number, z: number) => Math.hypot(r.p[0] - x, r.p[1] - z) < 0.6 || Math.hypot(r.p[r.p.length - 2] - x, r.p[r.p.length - 1] - z) < 0.6
  const west = roads.find((r) => r.n === 'West Montello Street' && near(r, 102.9, 20.4))
  const east = roads.find((r) => r.n === 'State Highway 23' && near(r, 152.5, 17.9) && near(r, 118.8, 21.9))
  const eastLeg = roads.find((r) => isMainLeg(r) && near(r, 118.8, 21.9))
  const westLeg = roads.find((r) => isMainLeg(r) && near(r, 102.9, 20.4))
  if (!west || !east || !eastLeg || !westLeg) return out
  const endIs = (r: RoadData, x: number, z: number) => Math.hypot(r.p[r.p.length - 2] - x, r.p[r.p.length - 1] - z) < 0.6
  // A bar across the lane on the right of traffic heading for the end, `dist` metres short of it.
  const bar = (r: RoadData, x: number, z: number, dist: number, from: number, to: number) => {
    const s = station(r.p, endIs(r, x, z), dist)
    const rx = -s.sx, rz = -s.sz
    const w = 0.25
    out.push([[s.x + rx * from - s.tx * w, s.z + rz * from - s.tz * w], [s.x + rx * to - s.tx * w, s.z + rz * to - s.tz * w], [s.x + rx * to + s.tx * w, s.z + rz * to + s.tz * w], [s.x + rx * from + s.tx * w, s.z + rz * from + s.tz * w]])
  }
  // A ladder of bars running with traffic, across the whole street.
  const ladder = (r: RoadData, x: number, z: number, dist: number, half: number) => {
    const s = station(r.p, endIs(r, x, z), dist)
    for (let o = -half + 0.4; o < half - 0.3; o += 1.2) {
      const cx = s.x + s.sx * o, cz = s.z + s.sz * o
      const ax = cx - s.tx * 1.5, az = cz - s.tz * 1.5, bx = cx + s.tx * 1.5, bz = cz + s.tz * 1.5
      out.push([[ax - s.sx * 0.3, az - s.sz * 0.3], [bx - s.sx * 0.3, bz - s.sz * 0.3], [bx + s.sx * 0.3, bz + s.sz * 0.3], [ax + s.sx * 0.3, az + s.sz * 0.3]])
    }
  }
  const wHalf = profiles.get(west)?.half
  const eHalf = profiles.get(east)?.half
  const wh = wHalf ? wHalf[wHalf.length - 1] : 4.7
  const eh = eHalf ? eHalf[0] : 4.7
  ladder(west, 102.9, 20.4, 7.5, wh)
  bar(west, 102.9, 20.4, 10.2, 0.25, LANE)
  bar(east, 118.8, 21.9, 8.5, 0.25, LANE + Math.min(0, eh - 6.1))
  ladder(eastLeg, 118.8, 21.9, 8.6, LEG_WIDTH / 2)
  bar(eastLeg, 118.8, 21.9, 11, -LEG_WIDTH / 2 + 0.3, LEG_WIDTH / 2 - 0.3)
  ladder(westLeg, 102.9, 20.4, 9.5, LEG_WIDTH / 2)
  return out
}

/** Metres between the rows of slabs, and how far a slab takes to ramp down to a driveway. */
const SLAB = 1
const RAMP = 1.7

/** Raised sidewalks along both sides of a downtown street, from the curb (`Curbs.ts`) to the buildings, ramping down at driveways and stopping where a corner's pad takes over. */
function sidewalks(road: RoadData, prof: StreetProfile, gaps: Gap[], arcs: ReturnType<typeof arcsByRoad>, quad: Quad, apronStreet: boolean): void {
  const line = edgeLine(prof.pts)
  const n = prof.pts.length / 2
  const total = line.along[n - 1]
  const cuts = cornerCuts(road, line, arcs.get(road) ?? []).filter((c) => c.town)
  const normal = (i: number): [number, number] => {
    const a = Math.max(0, i - 1), c = Math.min(n - 1, i + 1)
    const dx = prof.pts[c * 2] - prof.pts[a * 2], dz = prof.pts[c * 2 + 1] - prof.pts[a * 2 + 1], len = Math.hypot(dx, dz) || 1
    return [-dz / len, dx / len]
  }
  for (const side of [1, -1] as const) {
    const outer = side > 0 ? prof.outerL : prof.outerR
    for (const [from, to] of keptSpans(total, cuts.filter((c) => c.side === side))) {
      const steps = Math.max(1, Math.ceil((to - from) / SLAB))
      let i = 0
      let last: { x: number; z: number; sx: number; sz: number; half: number; outer: number; walk: number; top: number; along: number } | null = null
      for (let s = 0; s <= steps; s++) {
        const along = from + ((to - from) * s) / steps
        while (i + 2 < n && line.along[i + 1] < along) i++
        const t = Math.max(0, Math.min(1, (along - line.along[i]) / (line.along[i + 1] - line.along[i] || 1)))
        const mix = (a: number, b: number) => a + (b - a) * t
        const [ax, az] = normal(i), [bx, bz] = normal(i + 1)
        const nx = mix(ax, bx) * side, nz = mix(az, bz) * side, len = Math.hypot(nx, nz) || 1
        const half = mix(prof.half[i], prof.half[i + 1]), out = mix(outer[i], outer[i + 1])
        const x = mix(prof.pts[i * 2], prof.pts[i * 2 + 2]), z = mix(prof.pts[i * 2 + 1], prof.pts[i * 2 + 3])
        let low = 0
        for (const g of gaps) {
          if (g.full) continue
          const d = Math.hypot(g.x - x - (nx / len) * half, g.z - z - (nz / len) * half)
          low = Math.max(low, 1 - Math.min(1, Math.max(0, (d - g.r) / RAMP)))
        }
        const here = { x, z, sx: nx / len, sz: nz / len, half, outer: out, walk: apronStreet ? Math.min(out, half + CURB_WALK) : out, top: WALK + (ROAD + 0.03 - WALK) * low, along }
        if (last && last.outer > last.half && out > half) slab(quad, last, here, apronStreet)
        last = here
      }
    }
  }
}

interface SlabRow { x: number; z: number; sx: number; sz: number; half: number; outer: number; walk: number; top: number; along: number }

function slab(quad: Quad, a: SlabRow, b: SlabRow, apronStreet: boolean): void {
  const at = (f: SlabRow, off: number): [number, number] => [f.x + f.sx * off, f.z + f.sz * off]
  const tops = [a.top, b.top, b.top, a.top], along = [a.along, b.along, b.along, a.along]
  const inner = CURB_TOP - 0.01
  quad('walk', [at(a, a.half + inner), at(b, b.half + inner), at(b, b.walk), at(a, a.walk)], 0, tops, along)
  if (apronStreet && a.outer > a.walk + 0.1 && b.outer > b.walk + 0.1) quad('apron', [at(a, a.walk), at(b, b.walk), at(b, b.outer), at(a, a.outer)], 0, tops, along)
  // The walk's outer edge steps down to the ground (inside the wall where it meets a building).
  quad('curb', [at(a, a.outer), at(b, b.outer), at(b, b.outer), at(a, a.outer)], 0, [a.top, b.top, -0.05, -0.05])
}

/** The slab in the crook of a downtown corner: from the curb's curve out to where the two sidewalks' far edges meet. */
function cornerPads(profiles: ReturnType<typeof townProfiles>, live: ReadonlySet<RoadData>, arcs: ReturnType<typeof arcsByRoad>, quad: Quad): void {
  const seen = new Set<unknown>()
  const reach = (road: RoadData, x: number, z: number): number => {
    const prof = profiles.get(road)
    if (!prof) return 0
    const line = edgeLine(prof.pts)
    const { at, side } = projectOn(line, x, z)
    let i = 0
    while (i + 1 < line.along.length && line.along[i + 1] <= at) i++
    const outer = side > 0 ? prof.outerL : prof.outerR
    let best = 0
    for (let k = Math.max(0, i - 2); k <= Math.min(outer.length - 1, i + 3); k++) best = Math.max(best, outer[k] - prof.half[k])
    return best
  }
  for (const uses of arcs.values()) {
    for (const { arc } of uses) {
      if (seen.has(arc) || !live.has(arc.a.road) || !live.has(arc.b.road) || arc.a.road.k > 1 || arc.b.road.k > 1) continue
      seen.add(arc)
      const p = arc.pts, n = p.length / 2
      const ta: [number, number] = [p[0], p[1]], tb: [number, number] = [p[n * 2 - 2], p[n * 2 - 1]]
      const wa = reach(arc.a.road, ...ta), wb = reach(arc.b.road, ...tb)
      if (wa < 0.6 && wb < 0.6) continue
      const [ox, oz] = arc.centre
      const out = (x: number, z: number, d: number): [number, number] => {
        const len = Math.hypot(ox - x, oz - z) || 1
        return [x + ((ox - x) / len) * d, z + ((oz - z) / len) * d]
      }
      const w = { a: Math.max(0.6, wa), b: Math.max(0.6, wb) }
      const far = [out(...ta, w.a), out(...tb, w.b)]
      const x = meet(far[0], [arc.a.dx, arc.a.dz], far[1], [arc.b.dx, arc.b.dz])
      if (!x || Math.hypot(x[0] - arc.corner[0], x[1] - arc.corner[1]) > 14) continue
      const lay = (c: [number, number][]) => quad('walk', c, WALK, undefined, null)
      for (let i = 0; i + 1 < n; i++) {
        const a = out(p[i * 2], p[i * 2 + 1], CURB_TOP - 0.01), b = out(p[i * 2 + 2], p[i * 2 + 3], CURB_TOP - 0.01)
        lay([a, b, x, x])
      }
      lay([out(...ta, CURB_TOP - 0.01), x, far[0], far[0]])
      lay([out(...tb, CURB_TOP - 0.01), far[1], x, x])
      for (const end of far) quad('curb', [end, x, x, end], 0, [WALK, WALK, -0.05, -0.05], null)
    }
  }
}

/** Where the line through `p` along `u` crosses the one through `q` along `v`. */
function meet(p: readonly number[], u: readonly number[], q: readonly number[], v: readonly number[]): [number, number] | null {
  const det = u[0] * v[1] - u[1] * v[0]
  if (Math.abs(det) < 0.15) return null
  const t = ((q[0] - p[0]) * v[1] - (q[1] - p[1]) * v[0]) / det
  return [p[0] + u[0] * t, p[1] + u[1] * t]
}
