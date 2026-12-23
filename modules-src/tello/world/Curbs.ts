/**
 * Concrete curb and gutter along every street that has a sidewalk: a flat gutter pan flush with the asphalt, a curb face
 * with a rounded nose, and a flat top, swept as one piece along each edge of the street and round every corner's curb
 * return. It dips to a lip at driveways, whose flares carry it down, and stops where another street comes in. Behind it the
 * strip of lawn between the curb and the sidewalk is brought up level with the curb's top, as it is on a real street.
 *
 * Which streets have a curb is read from their sidewalks (the map does not record curbs), so rural roads, highways out of
 * town and streets without a sidewalk keep a plain edge.
 */
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { ChunkedBuilders } from '../../foxlake/fp/core/Geo'
import type { Mats } from '../../foxlake/fp/core/Tex'
import type { MapDoc, RoadData } from '../data/MapData'
import { sidewalkReach, walkIndex } from '../data/LevelStreets'
import { CURB, isMainLeg, townProfiles } from '../data/Streets'
import type { TelloLand } from '../region'
import type { Floor } from './Floor'
import { junctionFills, type CornerArc } from './JunctionShapes'
import { pavementOf } from './Clearance'
import { resample } from './Poly'
import type { LawnQuad } from './Roads'
import { layerPull } from './Surfaces'
import { sectionOf, sweep, type SweepStation } from './Sweep'

/** The asphalt's top over the ground it lies on (the highest road class). */
const ROAD = 0.066
export const GUTTER = 0.45
export const CURB_TOP = 0.16
const STEP = 1
/** Pavement this near a point 0.9 m outside a street's edge belongs to another street (the pavement field is good to a quarter metre). */
const OTHER_ROAD = -0.25
/** A curb eases down to a driveway's lip over this distance along the flare. */
const LIP = 0.12
/** How far behind the pavement's edge the surface that the curb must meet is looked for. */
const BESIDE = CURB_TOP + 0.1
/** Half the width of a mapped sidewalk, near enough. */
const OSM_WALK = 0.8

/** Curb and gutter from the asphalt's side out to the lawn: `out` 0 is the street's edge, `up` 0 the asphalt. */
export const CURB_SECTION = sectionOf(
  [[-GUTTER, 0.004], [-0.012, 0.004], [0.008, CURB - 0.034], [0.02, CURB - 0.012], [0.045, CURB], [CURB_TOP - 0.02, CURB], [CURB_TOP, CURB - 0.02], [CURB_TOP + 0.005, -0.16]],
  new Set([2, 3, 4, 5, 6]),
)

export interface Cut { from: number; to: number; side: 1 | -1; town: boolean }
export interface EdgeLine { pts: number[]; along: number[] }

export function edgeLine(pts: number[]): EdgeLine {
  const along = [0]
  for (let k = 2; k < pts.length; k += 2) along.push(along[along.length - 1] + Math.hypot(pts[k] - pts[k - 2], pts[k + 1] - pts[k - 1]))
  return { pts, along }
}

/** The distance along a line of the point on it nearest (x, z), and which side (x, z) lies on (1 left). */
export function projectOn(line: EdgeLine, x: number, z: number): { at: number; side: 1 | -1; d: number } {
  let best = Infinity, at = 0, side: 1 | -1 = 1
  const p = line.pts
  for (let k = 0; k + 3 < p.length; k += 2) {
    const dx = p[k + 2] - p[k], dz = p[k + 3] - p[k + 1], len2 = dx * dx + dz * dz
    if (len2 < 1e-9) continue
    const t = Math.max(0, Math.min(1, ((x - p[k]) * dx + (z - p[k + 1]) * dz) / len2))
    const d = Math.hypot(x - p[k] - dx * t, z - p[k + 1] - dz * t)
    if (d < best) {
      best = d
      at = line.along[k / 2] + Math.sqrt(len2) * t
      side = dx * (z - p[k + 1]) - dz * (x - p[k]) >= 0 ? 1 : -1
    }
  }
  return { at, side, d: best }
}

interface ArcUse { arc: CornerArc; x: number; z: number }

/** Every corner's curb return, by the roads on its two sides. */
export function arcsByRoad(doc: MapDoc): Map<RoadData, ArcUse[]> {
  const out = new Map<RoadData, ArcUse[]>()
  for (const fill of junctionFills(doc)) {
    for (const arc of fill.arcs) {
      for (const road of new Set([arc.a.road, arc.b.road])) {
        let list = out.get(road)
        if (!list) out.set(road, (list = []))
        list.push({ arc, x: fill.x, z: fill.z })
      }
    }
  }
  return out
}

/** The stretches of each edge of a road given over to a corner: from the junction to where the arc leaves the straight edge. */
export function cornerCuts(road: RoadData, line: EdgeLine, uses: readonly ArcUse[]): Cut[] {
  const out: Cut[] = []
  for (const { arc, x, z } of uses) {
    const n = arc.pts.length
    for (const [arm, tx, tz] of [[arc.a, arc.pts[0], arc.pts[1]], [arc.b, arc.pts[n - 2], arc.pts[n - 1]]] as const) {
      if (arm.road !== road) continue
      const touch = projectOn(line, tx, tz)
      const node = projectOn(line, x, z)
      out.push({ from: Math.min(touch.at, node.at), to: Math.max(touch.at, node.at), side: touch.side, town: arc.a.road.k <= 1 && arc.b.road.k <= 1 })
    }
  }
  return out
}

/** The parts of 0..total left over once `cuts` are taken out. */
export function keptSpans(total: number, cuts: readonly { from: number; to: number }[]): [number, number][] {
  const out: [number, number][] = []
  let at = 0
  for (const c of [...cuts].sort((a, b) => a.from - b.from)) {
    if (c.from > at + 0.05) out.push([at, c.from])
    at = Math.max(at, c.to)
  }
  if (total > at + 0.05) out.push([at, total])
  return out
}

/** A curbed edge of a street: points `STEP` apart on the pavement's edge with the outward direction, and how far the lawn strip runs. */
export interface CurbRun { x: number; z: number; nx: number; nz: number; lawn: number }

export interface CurbPlan { edges: CurbRun[][]; corners: { arc: CornerArc; from: number; to: number }[] }

const plans = new WeakMap<TelloLand, { roads: number; plan: CurbPlan; cells: Set<string> }>()
const cellOf = (x: number, z: number) => `${Math.floor(x / 3)},${Math.floor(z / 3)}`

/** The land's curbs, worked out once. */
export function curbsOf(land: TelloLand): { plan: CurbPlan; cells: Set<string> } {
  const hit = plans.get(land)
  if (hit && hit.roads === land.doc.roads.length) return hit
  const plan = planCurbs(land)
  const cells = new Set<string>()
  for (const run of plan.edges) for (const p of run) for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) cells.add(cellOf(p.x + i * 1.5, p.z + j * 1.5))
  const made = { roads: land.doc.roads.length, plan, cells }
  plans.set(land, made)
  return made
}

/** Whether a street's edge at (x, z) has a curb (within a couple of metres). */
export function curbedAt(land: TelloLand, x: number, z: number): boolean {
  return curbsOf(land).cells.has(cellOf(x, z))
}

/** Where curbs go: along each side with a sidewalk, less the corners, and round the corners whose two streets both have one. */
export function planCurbs(land: TelloLand): CurbPlan {
  const doc = land.doc
  const profiles = townProfiles(doc)
  const walks = walkIndex(doc)
  const arcs = arcsByRoad(doc)
  const pavement = pavementOf(land)
  const plan: CurbPlan = { edges: [], corners: [] }
  const curbed = new Set<string>()
  const keyOf = (x: number, z: number) => `${Math.round(x)},${Math.round(z)}`
  const mark = (x: number, z: number) => { for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) curbed.add(keyOf(x + i, z + j)) }
  for (const road of doc.roads) {
    if (road.k > 1 || road.p.length < 4) continue
    const prof = profiles.get(road)
    if (!prof && !isMainLeg(road) && road.k === 0 && !road.n) continue
    const pts = prof ? prof.pts : resample(road.p, 2)
    const n = pts.length / 2
    const reach = prof ? null : sidewalkReach(road, pts, walks)
    const line = edgeLine(pts)
    const total = line.along[n - 1]
    const cuts = cornerCuts(road, line, arcs.get(road) ?? [])
    for (const side of [1, -1] as const) {
      const outer = prof ? (side > 0 ? prof.outerL : prof.outerR) : side > 0 ? reach!.left : reach!.right
      const has = new Uint8Array(n)
      for (let i = 0; i < n; i++) if (outer[i] > 0) for (let k = Math.max(0, i - 4); k <= Math.min(n - 1, i + 4); k++) has[k] = 1
      for (const [from, to] of keptSpans(total, cuts.filter((c) => c.side === side))) {
        let run: CurbRun[] = []
        const close = () => {
          if (run.length > 2) {
            plan.edges.push(run)
            mark(run[0].x, run[0].z)
            mark(run[run.length - 1].x, run[run.length - 1].z)
          }
          run = []
        }
        const steps = Math.max(1, Math.ceil((to - from) / STEP))
        let i = 0
        for (let s = 0; s <= steps; s++) {
          const at = from + ((to - from) * s) / steps
          while (i + 2 < n && line.along[i + 1] < at) i++
          const t = Math.max(0, Math.min(1, (at - line.along[i]) / (line.along[i + 1] - line.along[i] || 1)))
          const near = t < 0.5 ? i : i + 1
          if (!has[near]) { close(); continue }
          const [ax, az] = normalAt(pts, i), [bx, bz] = normalAt(pts, i + 1)
          let nx = (ax + (bx - ax) * t) * side, nz = (az + (bz - az) * t) * side
          const len = Math.hypot(nx, nz) || 1
          nx /= len
          nz /= len
          const half = prof ? prof.half[i] + (prof.half[i + 1] - prof.half[i]) * t : road.w / 2
          const x = pts[i * 2] + (pts[i * 2 + 2] - pts[i * 2]) * t + nx * half, z = pts[i * 2 + 1] + (pts[i * 2 + 3] - pts[i * 2 + 1]) * t + nz * half
          if (pavement.inside(x + nx * 0.9, z + nz * 0.9) > OTHER_ROAD || land.deckAt(x + nx * 0.6, z + nz * 0.6) !== null) { close(); continue }
          const walk = outer[near] > 0 && !prof ? outer[near] - OSM_WALK - half : 0
          run.push({ x, z, nx, nz, lawn: prof ? 0 : Math.max(0, walk > 0.3 ? walk : 2) })
        }
        close()
      }
    }
  }
  const seen = new Set<CornerArc>()
  for (const uses of arcs.values()) {
    for (const { arc } of uses) {
      if (seen.has(arc)) continue
      seen.add(arc)
      const p = arc.pts, n = p.length
      const a = curbed.has(keyOf(p[0], p[1])), b = curbed.has(keyOf(p[n - 2], p[n - 1]))
      if (!a && !b) continue
      // A driveway's flare carries the street's curb down to a lip at the driveway; so does a corner onto a street without one.
      plan.corners.push({ arc, from: a ? 1 : 0, to: b ? 1 : 0 })
    }
  }
  return plan
}

function normalAt(pts: ArrayLike<number>, i: number): [number, number] {
  const n = pts.length / 2
  const a = Math.max(0, i - 1), c = Math.min(n - 1, i + 1)
  const dx = pts[c * 2] - pts[a * 2], dz = pts[c * 2 + 1] - pts[a * 2 + 1]
  const len = Math.hypot(dx, dz) || 1
  return [-dz / len, dx / len]
}

export function buildCurbs(root: TransformNode, mats: Mats, land: TelloLand, lawn: LawnQuad, floor: Floor): { edges: number; corners: number } {
  const { plan } = curbsOf(land)
  const chunks = new ChunkedBuilders(128)
  const concrete = mats.textured('tello-curb', 'curb', { color: 0xa9a59c, tile: 2.4 })
  concrete.zOffset = layerPull(root.getScene(), -8)
  const at = (x: number, z: number, nx: number, nz: number, k = 1): SweepStation => ({ x, y: land.heightAt(x, z) + ROAD, z: -z, lx: nx, lz: -nz, k })
  const returns = new Set<string>()
  const near = (x: number, z: number) => `${Math.round(x / 2)},${Math.round(z / 2)}`
  for (const { arc, from, to } of plan.corners) {
    const p = arc.pts, n = p.length
    for (const [x, z, k] of [[p[0], p[1], from], [p[n - 2], p[n - 1], to]]) {
      if (k) for (const i of [-1, 0, 1]) for (const j of [-1, 0, 1]) returns.add(near(x + i * 1.2, z + j * 1.2))
    }
  }
  // Where a sidewalk comes right up to the curb the two are one height: the curb dips with it at driveways and corners.
  const meet = (x: number, z: number, nx: number, nz: number, k: number): number => {
    const walk = floor.at(x + nx * BESIDE, z + nz * BESIDE)
    return walk === null ? k : Math.max(LIP, Math.min(1, (walk - land.heightAt(x, z) - ROAD) / CURB))
  }
  const drops = plan.edges.map((run) => {
    // An end that doesn't carry on round a corner slopes down to the street.
    const n = run.length
    const ends = [!returns.has(near(run[0].x, run[0].z)), !returns.has(near(run[n - 1].x, run[n - 1].z))]
    const drop = run.map((_p, i) => Math.min(1, ends[0] ? LIP + (i * (1 - LIP)) / 2 : 1, ends[1] ? LIP + ((n - 1 - i) * (1 - LIP)) / 2 : 1))
    return drop.map((k, i) => meet(run[i].x, run[i].z, run[i].nx, run[i].nz, k))
  })
  const corners = plan.corners.map(({ arc, from, to }) => {
    const p = arc.pts, n = p.length / 2
    const [ox, oz] = arc.centre
    const stations: SweepStation[] = []
    for (let i = 0; i < n; i++) {
      const x = p[i * 2], z = p[i * 2 + 1], len = Math.hypot(ox - x, oz - z) || 1
      const t = i / (n - 1)
      const ease = t * t * (3 - 2 * t)
      const nx = (ox - x) / len, nz = (oz - z) / len
      stations.push(at(x, z, nx, nz, meet(x, z, nx, nz, Math.max(LIP, from + (to - from) * ease))))
    }
    return stations
  })
  plan.edges.forEach((run, r) => {
    const drop = drops[r]
    for (let s = 0; s + 1 < run.length; s += 40) {
      const part = run.slice(s, Math.min(run.length, s + 41))
      sweep(chunks.get(part[0].x, -part[0].z, concrete, { cast: false }), part.map((p, i) => at(p.x, p.z, p.nx, p.nz, drop[s + i])), CURB_SECTION, 1)
    }
    for (let i = 0; i + 1 < run.length; i++) {
      const a = run[i], b = run[i + 1]
      const curb = (r: CurbRun, d: number): [number, number] => [r.x + r.nx * d, r.z + r.nz * d]
      const ha = ROAD + CURB * drop[i], hb = ROAD + CURB * drop[i + 1]
      floor.quad([curb(a, 0), curb(b, 0), curb(b, CURB_TOP), curb(a, CURB_TOP)], [ha, hb, hb, ha])
      if (!a.lawn || !b.lawn) continue
      const p = (r: CurbRun, d: number): [number, number] => [r.x + r.nx * d, r.z + r.nz * d]
      const wa = CURB_TOP + Math.max(0.1, a.lawn - CURB_TOP), wb = CURB_TOP + Math.max(0.1, b.lawn - CURB_TOP)
      lawn([p(a, CURB_TOP - 0.03), p(b, CURB_TOP - 0.03), p(b, wb), p(a, wa)], [ROAD + CURB * drop[i] - 0.012, ROAD + CURB * drop[i + 1] - 0.012, 0.14, 0.14])
      lawn([p(a, wa), p(b, wb), p(b, wb + 1.4), p(a, wa + 1.4)], [0.14, 0.14, -0.06, -0.06])
    }
  })
  for (const stations of corners) {
    for (let i = 0; i + 1 < stations.length; i++) {
      const a = stations[i], b = stations[i + 1]
      const top = (s: SweepStation, d: number): [number, number] => [s.x + s.lx * d, -(s.z + s.lz * d)]
      const ha = a.y + CURB * (a.k ?? 1), hb = b.y + CURB * (b.k ?? 1)
      floor.raised([top(a, 0), top(b, 0), top(b, CURB_TOP), top(a, CURB_TOP)], [ha, hb, hb, ha])
    }
    sweep(chunks.get(stations[0].x, stations[0].z, concrete, { cast: false }), stations, CURB_SECTION, 1)
  }
  chunks.flush(root, 'tello-curbs')
  return { edges: plan.edges.length, corners: plan.corners.length }
}
