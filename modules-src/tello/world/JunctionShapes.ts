/**
 * The pavement where roads meet or end, as flat triangles (renderer-free, so the tests read what the page draws).
 * Every road is a ribbon that starts and stops at its junction nodes, so what is left uncovered there is the notch
 * between two arms that open wider than a right angle, and the round end of a road that stops. Each notch is filled
 * to the corner where the two arms' edges meet, and each dead end gets a half disc the width of the road. Two arms of
 * the same road carrying straight on need nothing. Every corner is then eased with a curb return: the arc a truck's
 * wheels follow, wide where highways meet, tighter between streets and tighter still at a driveway (`CORNER_ARC`).
 */
import type { MapDoc, MapGrids, RoadData } from '../data/MapData'
import { isFrozen } from '../data/RoadFixes'
import { halfAt, townProfiles } from '../data/Streets'

/** `reach`: how far the arm runs straight, where the junction isn't one of its road's own points (a driveway on a street's edge). */
export interface JunctionArm { road: RoadData; dx: number; dz: number; half: number; reach?: number }
export interface JunctionNode { x: number; z: number; arms: JunctionArm[] }

/** Gaps between arms that need a fill out to the corner where their edges meet: wider than a right angle (the ribbons cover the rest) but not a straight edge. */
const FILL_FROM = (Math.PI * 90.2) / 180
const FILL_TO = (Math.PI * 176) / 180
const CAP_SEGMENTS = 16
/** Curb return radius by the smaller road at the corner (highway, street, lane, gravel), and downtown's tighter one. */
const CORNER_ARC: Record<number, number> = { 0: 11, 1: 7.5, 2: 3.2, 3: 3.2 }
export const TOWN_ARC = 4.6
/** Arms closer than this to a straight line, or folded tighter than `ARC_MIN`, get no curb return. */
const ARC_MIN = (Math.PI * 28) / 180
const ARC_MAX = (Math.PI * 165) / 180
const ARC_STEP = 0.16

/** Every point two roads share or a road ends at, with the arms leaving it. */
export function junctionNodes(doc: MapDoc): JunctionNode[] {
  const profiles = townProfiles(doc)
  const nodes = new Map<string, JunctionNode & { roads: Set<RoadData>; end: boolean }>()
  for (const road of doc.roads) {
    if (road.k > 3) continue
    const p = road.p
    const n = p.length / 2
    for (let i = 0; i < n; i++) {
      const x = p[i * 2], z = p[i * 2 + 1]
      const id = `${Math.round(x * 2)},${Math.round(z * 2)}`
      let node = nodes.get(id)
      if (!node) nodes.set(id, (node = { x, z, arms: [], roads: new Set(), end: false }))
      node.roads.add(road)
      if (i === 0 || i === n - 1) node.end = true
      const half = halfAt(profiles, road, x, z)
      for (const j of [i - 1, i + 1]) {
        if (j < 0 || j >= n) continue
        const dx = p[j * 2] - x, dz = p[j * 2 + 1] - z
        const len = Math.hypot(dx, dz)
        if (len < 0.3) continue
        node.arms.push({ road, dx: dx / len, dz: dz / len, half })
      }
    }
  }
  const out: JunctionNode[] = []
  for (const node of nodes.values()) if (node.arms.length && (node.roads.size > 1 || node.end)) out.push(node)
  return out
}

export interface JunctionFill {
  /** The junction itself. */
  x: number
  z: number
  /** Flat x, z triples of triangles. */
  tris: number[]
  /** The highest road class lift among the arms that meet here (the fill lies just over it). */
  kind: number
  /** The curb returns at this junction. */
  arcs: CornerArc[]
}

/** One corner's curb return: the arc's points (flat x, z pairs) from arm `a`'s left edge round to arm `b`'s right edge. */
export interface CornerArc { pts: number[]; corner: [number, number]; centre: [number, number]; radius: number; a: JunctionArm; b: JunctionArm; town: boolean }

/** How far the edge of `arm` stays within 12 cm of the straight line it leaves the junction on. */
function straightReach(arm: JunctionArm, x: number, z: number): number {
  if (arm.reach !== undefined) return arm.reach
  const p = arm.road.p
  const n = p.length / 2
  let at = -1, best = 1
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(p[i * 2] - x, p[i * 2 + 1] - z)
    if (d < best) { best = d; at = i }
  }
  if (at < 0) return 0
  const forward = at + 1 < n && (p[at * 2 + 2] - x) * arm.dx + (p[at * 2 + 3] - z) * arm.dz > 0.99 * Math.hypot(p[at * 2 + 2] - x, p[at * 2 + 3] - z)
  let reach = 0
  for (let i = at + (forward ? 1 : -1); i >= 0 && i < n; i += forward ? 1 : -1) {
    const dx = p[i * 2] - x, dz = p[i * 2 + 1] - z
    if (Math.abs(dx * arm.dz - dz * arm.dx) > 0.12) break
    reach = dx * arm.dx + dz * arm.dz
    if (reach > 40) break
  }
  return reach
}

/** The curb return between arm `a` and the next arm round, or null where there is no room for one. */
function cornerArc(node: JunctionNode, a: JunctionArm, b: JunctionArm, gap: number): CornerArc | null {
  if (gap < ARC_MIN || gap > ARC_MAX) return null
  const corner = edgeCorner(a, b)
  if (!corner) return null
  const cx = node.x + corner[0], cz = node.z + corner[1]
  const town = isFrozen(node.x, node.z) && a.road.k <= 1 && b.road.k <= 1
  const smaller = Math.max(a.road.k, b.road.k)
  const want = town ? TOWN_ARC : CORNER_ARC[smaller] ?? 3
  // The arc touches each edge this far from the corner; it must fit on the straight part of both arms.
  const alongA = corner[0] * a.dx + corner[1] * a.dz, alongB = corner[0] * b.dx + corner[1] * b.dz
  const room = Math.min(straightReach(a, node.x, node.z) - alongA, straightReach(b, node.x, node.z) - alongB) * 0.9
  const tan = Math.tan(gap / 2)
  const t = Math.min(want / tan, room, 24)
  const radius = t * tan
  if (!(t > 0.4) || radius < 0.4) return null
  const bx = a.dx + b.dx, bz = a.dz + b.dz
  const bl = Math.hypot(bx, bz) || 1
  const reach = radius / Math.sin(gap / 2)
  const ox = cx + (bx / bl) * reach, oz = cz + (bz / bl) * reach
  const from = Math.atan2(cz + a.dz * t - oz, cx + a.dx * t - ox), to = Math.atan2(cz + b.dz * t - oz, cx + b.dx * t - ox)
  const sweep = Math.atan2(Math.sin(to - from), Math.cos(to - from))
  const steps = Math.max(3, Math.ceil(Math.abs(sweep) / ARC_STEP))
  const pts: number[] = []
  for (let i = 0; i <= steps; i++) {
    const at = from + (sweep * i) / steps
    pts.push(ox + Math.cos(at) * radius, oz + Math.sin(at) * radius)
  }
  return { pts, corner: [cx, cz], centre: [ox, oz], radius, a, b, town }
}

/**
 * The triangles that close each junction's notches and cap each road end. A lane or gravel drive that stops on the
 * edge of a bigger road (the bake's driveways end there, never over the road) gets no cap, which would reach into it.
 */
const fillCache = new WeakMap<RoadData[], { count: number; fills: JunctionFill[] }>()

export function junctionFills(doc: MapDoc): JunctionFill[] {
  const hit = fillCache.get(doc.roads)
  if (hit && hit.count === doc.roads.length) return hit.fills
  const fills = fillsOf(doc)
  fillCache.set(doc.roads, { count: doc.roads.length, fills })
  return fills
}

/** Marks every curb return as pavement in the 2 m pavement field, so the ground tucks under it and no grass grows there. */
export function paveFills(doc: MapDoc, grids: MapGrids): void {
  const f = doc.frame
  const n = grids.fineSide
  for (const fill of fillsOf(doc)) {
    for (const arc of fill.arcs) {
      const [cx, cz] = arc.corner, [ox, oz] = arc.centre
      const reach = Math.hypot(ox - cx, oz - cz) + 3
      const i0 = Math.max(0, Math.floor((Math.min(cx, ox) - reach - f.x0) / f.fine)), i1 = Math.min(n - 1, Math.ceil((Math.max(cx, ox) + reach - f.x0) / f.fine))
      const j0 = Math.max(0, Math.floor((Math.min(cz, oz) - reach - f.z0) / f.fine)), j1 = Math.min(n - 1, Math.ceil((Math.max(cz, oz) + reach - f.z0) / f.fine))
      const p = arc.pts, m = p.length
      for (let j = j0; j <= j1; j++) {
        for (let i = i0; i <= i1; i++) {
          const x = f.x0 + i * f.fine, z = f.z0 + j * f.fine
          // Only the wedge between the two tangent points as seen from the arc's centre belongs to this corner.
          const ax = p[0] - ox, az = p[1] - oz, bx = p[m - 2] - ox, bz = p[m - 1] - oz
          const s = Math.sign(ax * bz - az * bx) || 1
          if (s * (ax * (z - oz) - az * (x - ox)) < 0 || s * ((x - ox) * bz - (z - oz) * bx) < 0) continue
          const v = Math.max(-127, Math.min(127, Math.round((arc.radius - Math.hypot(x - ox, z - oz)) * 4)))
          const k = j * n + i
          if (v < grids.clear[k]) grids.clear[k] = v
        }
      }
    }
  }
}

function fillsOf(doc: MapDoc): JunctionFill[] {
  const out: JunctionFill[] = []
  const edges = roadEdges(doc)
  for (const node of junctionNodes(doc)) {
    const arms = node.arms.map((a) => ({ ...a, angle: Math.atan2(a.dz, a.dx) })).sort((a, b) => a.angle - b.angle)
    const kind = Math.min(...arms.map((a) => a.road.k))
    const tris: number[] = []
    const arcs: CornerArc[] = []
    const met = arms.length === 1 && arms[0].road.k >= 2 ? edges.meets(node.x, node.z, arms[0].road.k) : null
    if (met) {
      // A driveway flares out to both sides where it opens onto the road.
      const lane = arms[0]
      const len = Math.hypot(met.bx - met.ax, met.bz - met.az) || 1
      const ux = (met.bx - met.ax) / len, uz = (met.bz - met.az) / len
      for (const s of [1, -1]) {
        const edge: JunctionArm = { road: met.road, dx: ux * s, dz: uz * s, half: 0, reach: 8 }
        const turn = Math.atan2(lane.dx * edge.dz - lane.dz * edge.dx, lane.dx * edge.dx + lane.dz * edge.dz)
        const arc = turn > 0 ? cornerArc(node, lane, edge, turn) : cornerArc(node, edge, lane, -turn)
        if (arc) arcs.push(arc)
      }
      fanArcs(tris, arcs)
      if (tris.length) out.push({ x: node.x, z: node.z, tris, kind, arcs })
      continue
    }
    if (arms.length === 1) {
      const a = arms[0]
      const base = Math.atan2(-a.dz, -a.dx)
      for (let s = 0; s < CAP_SEGMENTS; s++) {
        const t0 = base - Math.PI / 2 + (s / CAP_SEGMENTS) * Math.PI, t1 = base - Math.PI / 2 + ((s + 1) / CAP_SEGMENTS) * Math.PI
        tris.push(node.x, node.z, node.x + Math.cos(t0) * a.half, node.z + Math.sin(t0) * a.half, node.x + Math.cos(t1) * a.half, node.z + Math.sin(t1) * a.half)
      }
    } else {
      for (let i = 0; i < arms.length; i++) {
        const a = arms[i], b = arms[(i + 1) % arms.length]
        let gap = b.angle - a.angle
        if (gap <= 0) gap += Math.PI * 2
        const arc = cornerArc(node, a, b, gap)
        if (arc) arcs.push(arc)
        if (gap < FILL_FROM) continue
        const ex = node.x - a.dz * a.half, ez = node.z + a.dx * a.half
        const fx = node.x + b.dz * b.half, fz = node.z - b.dx * b.half
        const corner = gap <= FILL_TO ? edgeCorner(a, b) : null
        if (!corner) {
          // The outside of a slight bend: the two square ends open like a book, and a wedge closes them.
          pushTri(tris, node.x, node.z, ex, ez, fx, fz)
          continue
        }
        pushTri(tris, node.x, node.z, ex, ez, node.x + corner[0], node.z + corner[1])
        pushTri(tris, node.x, node.z, node.x + corner[0], node.z + corner[1], fx, fz)
      }
    }
    fanArcs(tris, arcs)
    if (tris.length) out.push({ x: node.x, z: node.z, tris, kind, arcs })
  }
  return out
}

/** Adds a triangle unless it is a sliver too thin to see. */
function pushTri(tris: number[], ax: number, az: number, bx: number, bz: number, cx: number, cz: number): void {
  if (Math.abs((bx - ax) * (cz - az) - (cx - ax) * (bz - az)) > 0.002) tris.push(ax, az, bx, bz, cx, cz)
}

/** The pavement between each corner and its arc. */
function fanArcs(tris: number[], arcs: readonly CornerArc[]): void {
  for (const arc of arcs) {
    for (let q = 0; q + 3 < arc.pts.length; q += 2) tris.push(arc.corner[0], arc.corner[1], arc.pts[q], arc.pts[q + 1], arc.pts[q + 2], arc.pts[q + 3])
  }
}

const EDGE_GRID = 64

/** The streets and highways as segments in a grid, to tell whether a lane's end lies on one's edge. */
interface EdgeSeg { ax: number; az: number; bx: number; bz: number; half: number; k: number; road: RoadData }

function roadEdges(doc: MapDoc): { meets: (x: number, z: number, kind: number) => EdgeSeg | null } {
  const cells = new Map<number, EdgeSeg[]>()
  const key = (gx: number, gz: number) => (gx + 32768) * 65536 + gz + 32768
  for (const road of doc.roads) {
    if (road.k > 1) continue
    const p = road.p
    for (let k = 0; k + 3 < p.length; k += 2) {
      const seg = { ax: p[k], az: p[k + 1], bx: p[k + 2], bz: p[k + 3], half: road.w / 2, k: road.k, road }
      const pad = seg.half + 1
      for (let gx = Math.floor((Math.min(seg.ax, seg.bx) - pad) / EDGE_GRID); gx <= Math.floor((Math.max(seg.ax, seg.bx) + pad) / EDGE_GRID); gx++) {
        for (let gz = Math.floor((Math.min(seg.az, seg.bz) - pad) / EDGE_GRID); gz <= Math.floor((Math.max(seg.az, seg.bz) + pad) / EDGE_GRID); gz++) {
          const id = key(gx, gz)
          let list = cells.get(id)
          if (!list) cells.set(id, (list = []))
          list.push(seg)
        }
      }
    }
  }
  return {
    meets(x, z, kind) {
      for (const s of cells.get(key(Math.floor(x / EDGE_GRID), Math.floor(z / EDGE_GRID))) ?? []) {
        if (s.k >= kind) continue
        const dx = s.bx - s.ax, dz = s.bz - s.az
        const t = Math.max(0, Math.min(1, ((x - s.ax) * dx + (z - s.az) * dz) / (dx * dx + dz * dz || 1)))
        if (Math.hypot(x - s.ax - dx * t, z - s.az - dz * t) <= s.half + 0.35) return s
      }
      return null
    },
  }
}

/** Where arm `a`'s left edge meets arm `b`'s right edge, relative to the node, or null when it is too far off. */
function edgeCorner(a: JunctionArm, b: JunctionArm): [number, number] | null {
  const lx = -a.dz * a.half, lz = a.dx * a.half
  const rx = b.dz * b.half, rz = -b.dx * b.half
  const det = a.dx * -b.dz - a.dz * -b.dx
  if (Math.abs(det) < 1e-6) return null
  const cx = rx - lx, cz = rz - lz
  const t = (cx * -b.dz - cz * -b.dx) / det
  const s = (a.dx * cz - a.dz * cx) / det
  if (t < 0 || s < 0) return null
  const x = lx + a.dx * t, z = lz + a.dz * t
  if (Math.hypot(x, z) > Math.max(a.half, b.half) * 4) return null
  return [x, z]
}
