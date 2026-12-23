import polygonClipping from 'polygon-clipping'
import type { MultiPolygon, Pair } from 'polygon-clipping'
import { DeckStyle, MAX_DECK_OUTLINE } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { DECK_LIMITS, DEFAULT_DECK_HEIGHT, GUARD_HEIGHT, deckRecord, ledgerHeight } from './deck'
import type { DeckSettings } from './deck'
import { GRID, JOIN_TOLERANCE, clampToLot, distance, round, snapTo, wallLength } from './plan'
import type { Plan, Point } from './plan'

/** How near the pointer must come to snap while tracing a deck: to a corner of the house's outside, onto a wall face, or back to the first corner. */
export const DECK_CORNER_REACH = 0.8
export const DECK_FACE_REACH = 0.6
export const DECK_CLOSE_REACH = 0.6
/** A corner drawn out from a wall snaps square to it when it comes this near. */
const SQUARE_REACH = 0.3
const ANGLE_STEP = Math.PI / 12
/** Edges this close to the house's outside lie against it (no fascia, railing or stairs there). */
const HOUSE_PROBE = 0.03
const MIN_CORNER_GAP = 0.01

export type DeckSnapKind = 'free' | 'grid' | 'angle' | 'corner' | 'face' | 'close'
export type DeckSnap = { point: Point; kind: DeckSnapKind; wall?: number }

/** One outside or inside face of a wall: the line along it at half its thickness from the centreline. */
export type WallFace = { wall: ObjectRecord; a: Point; b: Point }

const sub = (p: Point, q: Point): Point => [p[0] - q[0], p[1] - q[1]]
const add = (p: Point, q: Point): Point => [p[0] + q[0], p[1] + q[1]]
const scale = (p: Point, s: number): Point => [p[0] * s, p[1] * s]
const dot = (p: Point, q: Point) => p[0] * q[0] + p[1] * q[1]
const crossOf = (p: Point, q: Point) => p[0] * q[1] - p[1] * q[0]

/** The unit direction along a wall and its left normal (the side `side` +1 of the wall points to). */
function axes(wall: ObjectRecord): { d: Point; n: Point } {
  const length = wallLength(wall) || 1
  const d: Point = [(wall.b[0] - wall.a[0]) / length, (wall.b[1] - wall.a[1]) / length]
  return { d, n: [-d[1], d[0]] }
}

function faceOf(wall: ObjectRecord, side: 1 | -1): WallFace {
  const { n } = axes(wall)
  const offset = scale(n, side * wall.thickness * 0.5)
  return { wall, a: add(wall.a, offset), b: add(wall.b, offset) }
}

function lineMeet(p: Point, d: Point, q: Point, e: Point): Point | null {
  const denom = crossOf(d, e)
  if (Math.abs(denom) < 1e-6) return null
  const s = crossOf(sub(q, p), e) / denom
  return add(p, scale(d, s))
}

function onSegment(face: WallFace, point: Point): { point: Point; distance: number; t: number } {
  const ab = sub(face.b, face.a)
  const length2 = dot(ab, ab) || 1
  const t = Math.max(0, Math.min(1, dot(sub(point, face.a), ab) / length2))
  const on = add(face.a, scale(ab, t))
  return { point: on, distance: distance(point, on), t }
}

function convexHull(points: Point[]): Point[] {
  const sorted = [...points].sort((p, q) => p[0] - q[0] || p[1] - q[1])
  const turn = (o: Point, a: Point, b: Point) => crossOf(sub(a, o), sub(b, o))
  const lower: Point[] = []
  for (const p of sorted) {
    while (lower.length >= 2 && turn(lower[lower.length - 2], lower[lower.length - 1], p) <= 1e-12) lower.pop()
    lower.push(p)
  }
  const upper: Point[] = []
  for (const p of [...sorted].reverse()) {
    while (upper.length >= 2 && turn(upper[upper.length - 2], upper[upper.length - 1], p) <= 1e-12) upper.pop()
    upper.push(p)
  }
  return [...lower.slice(0, -1), ...upper.slice(0, -1)]
}

function insideRing(ring: Point[], point: Point): boolean {
  let inside = false
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]
    const b = ring[j]
    if (a[1] > point[1] !== b[1] > point[1] && point[0] < ((b[0] - a[0]) * (point[1] - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside
  }
  return inside
}

export function ringArea(ring: Point[]): number {
  let area = 0
  for (let i = 0; i < ring.length; i++) area += crossOf(ring[i], ring[(i + 1) % ring.length])
  return area / 2
}

/** What the house is on one floor, in plan: every wall's footprint, the corners where walls meet, and its faces. */
export type HouseOutline = {
  faces: WallFace[]
  /** Corners of the walls' faces where walls meet or end: where a deck's corner snaps first. */
  corners: { point: Point; wall: number }[]
  /** The walls' footprints merged, corners filled where walls meet. */
  footprint: MultiPolygon
}

const houseCache = new WeakMap<Plan, Map<string, HouseOutline>>()

/** The house on `level` (leaving out the walls in `exclude`), cached per plan. */
export function houseOutline(plan: Plan, level: number, exclude: number[] = []): HouseOutline {
  const key = `${level}:${exclude.join(',')}`
  let byKey = houseCache.get(plan)
  if (!byKey) houseCache.set(plan, (byKey = new Map()))
  const cached = byKey.get(key)
  if (cached) return cached
  const walls = plan.walls.filter((wall) => wall.level === level && !exclude.includes(wall.id) && wallLength(wall) > 1e-3)
  const faces: WallFace[] = []
  const corners: { point: Point; wall: number }[] = []
  const pieces: Point[][] = []
  for (const wall of walls) {
    const left = faceOf(wall, 1)
    const right = faceOf(wall, -1)
    faces.push(left, right)
    pieces.push([left.a, left.b, right.b, right.a])
    for (const end of [wall.a, wall.b]) {
      let joined = false
      for (const other of walls) {
        if (other === wall) continue
        const near = onSegment({ wall: other, a: other.a, b: other.b }, end)
        if (near.distance > other.thickness * 0.5 + JOIN_TOLERANCE) continue
        joined = true
        const reach = wall.thickness + other.thickness
        for (const mine of [left, right]) {
          for (const theirs of [faceOf(other, 1), faceOf(other, -1)]) {
            const meet = lineMeet(mine.a, sub(mine.b, mine.a), theirs.a, sub(theirs.b, theirs.a))
            if (!meet || distance(meet, end) > reach) continue
            corners.push({ point: meet, wall: wall.id })
            // Fill the corner between the two walls' ends, so the house's outside is closed where they meet.
            const mineEnd = distance(mine.a, end) < distance(mine.b, end) ? mine.a : mine.b
            const theirsFoot = onSegment(theirs, end).point
            const hull = convexHull([end, mineEnd, meet, theirsFoot])
            if (hull.length >= 3 && Math.abs(ringArea(hull)) > 1e-8) pieces.push(hull)
          }
        }
      }
      if (!joined) {
        const { n } = axes(wall)
        corners.push({ point: add(end, scale(n, wall.thickness * 0.5)), wall: wall.id }, { point: add(end, scale(n, -wall.thickness * 0.5)), wall: wall.id })
      }
    }
  }
  const rings = pieces.map((ring) => [closeRing(ring)])
  const footprint: MultiPolygon = rings.length ? polygonClipping.union(rings[0], ...rings.slice(1)) : []
  // Corners buried inside another wall are no place for a deck's corner.
  const outside = corners.filter((corner) => !pieces.some((ring) => insideShrunk(ring, corner.point)))
  const unique: { point: Point; wall: number }[] = []
  for (const corner of outside) if (!unique.some((other) => distance(other.point, corner.point) < 0.005)) unique.push({ point: [round(corner.point[0]), round(corner.point[1])], wall: corner.wall })
  const house = { faces, corners: unique, footprint }
  byKey.set(key, house)
  return house
}

function insideShrunk(ring: Point[], point: Point): boolean {
  if (!insideRing(ring, point)) return false
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    if (onSegment({ wall: null as unknown as ObjectRecord, a, b }, point).distance < 0.004) return false
  }
  return true
}

const closeRing = (ring: Point[]): Pair[] => [...ring.map((p): Pair => [p[0], p[1]]), [ring[0][0], ring[0][1]]]

/** Whether a plan point is inside the house's walls. */
export function inFootprint(house: HouseOutline, point: Point): boolean {
  return house.footprint.some((polygon) => insideRing(polygon[0] as Point[], point) && !polygon.slice(1).some((hole) => insideRing(hole as Point[], point)))
}

/**
 * Snaps a corner of a deck being traced: back to its first corner (closing it), to a corner of the house's outside, onto a wall's
 * face (square out from the last corner when near), to 15° steps from the last corner, or to the grid. `free` (Alt) turns it off.
 */
export function snapDeckPoint(plan: Plan, level: number, raw: Point, options: { from?: Point; first?: Point; corners?: number; free?: boolean; exclude?: number[] } = {}): DeckSnap {
  if (options.free) return { point: clampToLot(plan, [round(raw[0]), round(raw[1])]), kind: 'free' }
  if (options.first && (options.corners ?? 0) >= 3 && distance(options.first, raw) <= DECK_CLOSE_REACH) return { point: [...options.first], kind: 'close' }
  const house = houseOutline(plan, level, options.exclude)
  let corner: { point: Point; wall: number } | null = null
  for (const candidate of house.corners) {
    if (options.from && distance(candidate.point, options.from) < JOIN_TOLERANCE) continue
    if (distance(candidate.point, raw) <= DECK_CORNER_REACH && (!corner || distance(candidate.point, raw) < distance(corner.point, raw))) corner = candidate
  }
  if (corner) return { point: [...corner.point], kind: 'corner', wall: corner.wall }
  let face: { face: WallFace; point: Point; distance: number; t: number } | null = null
  for (const candidate of house.faces) {
    const near = onSegment(candidate, raw)
    if (near.distance <= DECK_FACE_REACH && (!face || near.distance < face.distance)) face = { face: candidate, ...near }
  }
  if (face) {
    const along = sub(face.face.b, face.face.a)
    const length = Math.hypot(along[0], along[1]) || 1
    let offset = snapTo(face.t * length, GRID)
    const from = options.from
    if (from) {
      // Square out from the last corner, so a deck's side leaves the wall at a right angle.
      const square = dot(sub(from, face.face.a), along) / length
      if (square >= 0 && square <= length && Math.abs(square - face.t * length) <= SQUARE_REACH) offset = square
    }
    offset = Math.max(0, Math.min(length, offset))
    const point = add(face.face.a, scale(along, offset / length))
    return { point: [round(point[0]), round(point[1])], kind: 'face', wall: face.face.wall.id }
  }
  const from = options.from
  if (from) {
    const length = distance(from, raw)
    if (length > 1e-3) {
      const angle = snapTo(Math.atan2(raw[1] - from[1], raw[0] - from[0]), ANGLE_STEP)
      const steps = Math.max(GRID, snapTo(length, GRID))
      const point: Point = [round(from[0] + Math.cos(angle) * steps), round(from[1] + Math.sin(angle) * steps)]
      if (distance(point, raw) <= Math.max(0.3, length * Math.sin(ANGLE_STEP / 2) + GRID)) return { point: clampToLot(plan, point), kind: 'angle' }
    }
  }
  return { point: clampToLot(plan, [round(snapTo(raw[0], GRID)), round(snapTo(raw[1], GRID))]), kind: 'grid' }
}

/** A point well inside a polygon (its centroid when that is inside, else the middle of a scan line across it). */
function interiorPoint(ring: Point[]): Point {
  let cx = 0
  let cy = 0
  for (const p of ring) {
    cx += p[0] / ring.length
    cy += p[1] / ring.length
  }
  if (insideRing(ring, [cx, cy])) return [cx, cy]
  const ys = ring.map((p) => p[1])
  const y = (Math.min(...ys) + Math.max(...ys)) / 2 + 1.234e-4
  const xs: number[] = []
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i]
    const b = ring[(i + 1) % ring.length]
    if (a[1] > y !== b[1] > y) xs.push(a[0] + ((y - a[1]) / (b[1] - a[1])) * (b[0] - a[0]))
  }
  xs.sort((p, q) => p - q)
  return xs.length >= 2 ? [(xs[0] + xs[1]) / 2, y] : [cx, cy]
}

/** Drops repeated corners and corners on a straight run. */
export function simplifyRing(ring: Point[]): Point[] {
  let points = [...ring]
  for (let changed = true; changed && points.length >= 3; ) {
    changed = false
    for (let i = 0; i < points.length; i++) {
      const before = points[(i + points.length - 1) % points.length]
      const after = points[(i + 1) % points.length]
      const here = points[i]
      const d1 = sub(here, before)
      const d2 = sub(after, here)
      const l1 = Math.hypot(d1[0], d1[1])
      const l2 = Math.hypot(d2[0], d2[1])
      const straight = l1 > 0 && l2 > 0 && dot(d1, d2) > 0 && Math.abs(crossOf(d1, d2)) / (l1 + l2) < 0.003
      if (l1 < MIN_CORNER_GAP || straight) {
        points = points.filter((_, index) => index !== i)
        changed = true
        break
      }
    }
  }
  return points
}

function segmentsMeet(p: Point, q: Point, r: Point, s: Point): boolean {
  const d1 = crossOf(sub(s, r), sub(p, r))
  const d2 = crossOf(sub(s, r), sub(q, r))
  const d3 = crossOf(sub(q, p), sub(r, p))
  const d4 = crossOf(sub(q, p), sub(s, p))
  if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true
  const within = (a: Point, b: Point, c: Point) => Math.min(a[0], b[0]) - 1e-9 <= c[0] && c[0] <= Math.max(a[0], b[0]) + 1e-9 && Math.min(a[1], b[1]) - 1e-9 <= c[1] && c[1] <= Math.max(a[1], b[1]) + 1e-9
  return (Math.abs(d1) < 1e-9 && within(r, s, p)) || (Math.abs(d2) < 1e-9 && within(r, s, q)) || (Math.abs(d3) < 1e-9 && within(p, q, r)) || (Math.abs(d4) < 1e-9 && within(p, q, s))
}

/** Whether a closed outline is a simple polygon: no edge crosses or touches another except its neighbours at their shared corner. */
export function simpleRing(ring: Point[]): boolean {
  const n = ring.length
  if (n < 3) return false
  for (let i = 0; i < n; i++) {
    for (let j = i + 2; j < n; j++) {
      if (i === 0 && j === n - 1) continue
      if (segmentsMeet(ring[i], ring[(i + 1) % n], ring[j], ring[(j + 1) % n])) return false
    }
  }
  return true
}

export type TraceContext = {
  plan: Plan
  level: number
  /** Whether a plan point is inside a room on the level. */
  inRoom: (point: Point) => boolean
  settings: DeckSettings
  exclude?: number[]
}

export type TraceResult = { ok: true; record: ObjectRecord; trimmed: boolean; area: number } | { ok: false; message: string }

/**
 * A free deck filling the outline traced through `points` (plan, in order), less whatever of it lies in the house: the walls'
 * footprints and the rooms they enclose. Edges left against a wall's outside are marked as the house's, so the deck sits flush there
 * with no railing. Of several pieces left, the largest is kept.
 */
export function traceDeck(points: Point[], context: TraceContext): TraceResult {
  const ring = simplifyRing(points)
  if (ring.length < 3 || Math.abs(ringArea(ring)) < DECK_LIMITS.minSide * DECK_LIMITS.minSide) return { ok: false, message: 'Trace at least three corners around an open area.' }
  if (!simpleRing(ring)) return { ok: false, message: 'The outline crosses itself.' }
  const house = houseOutline(context.plan, context.level, context.exclude)
  const drawn = Math.abs(ringArea(ring))
  let pieces: MultiPolygon
  try {
    pieces = house.footprint.length ? polygonClipping.difference([closeRing(ring)], house.footprint) : [[closeRing(ring)]]
  } catch {
    return { ok: false, message: 'That outline could not be fitted around the house; trace it again.' }
  }
  let best: { outer: Point[]; holes: Point[][]; area: number } | null = null
  for (const polygon of pieces) {
    const outer = (polygon[0] as Point[]).slice(0, -1)
    const area = Math.abs(ringArea(outer)) - polygon.slice(1).reduce((sum, hole) => sum + Math.abs(ringArea((hole as Point[]).slice(0, -1))), 0)
    if (area < 0.05 || context.inRoom(interiorPoint(outer))) continue
    if (!best || area > best.area) best = { outer, holes: polygon.slice(1).map((hole) => (hole as Point[]).slice(0, -1)), area }
  }
  if (!best) return { ok: false, message: 'That outline is all inside the house. Trace the deck outside the walls.' }
  if (best.holes.some((hole) => Math.abs(ringArea(hole)) > 0.01)) return { ok: false, message: 'A deck cannot wrap all the way around the house: trace it in two parts.' }
  let outline = simplifyRing(best.outer)
  if (ringArea(outline) < 0) outline = outline.reverse()
  if (outline.length > MAX_DECK_OUTLINE) return { ok: false, message: `That outline has ${outline.length} corners; a deck can have up to ${MAX_DECK_OUTLINE}.` }
  const edges = outline.map((a, index) => {
    const b = outline[(index + 1) % outline.length]
    const length = distance(a, b)
    const middle: Point = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2]
    const out: Point = length > 0 ? [(b[1] - a[1]) / length, -(b[0] - a[0]) / length] : [0, 0]
    const probe = add(middle, scale(out, HOUSE_PROBE))
    return { a, b, length, house: inFootprint(house, probe) || context.inRoom(probe) }
  })
  // The deck's sides run along its longest edge against the house (or its longest edge), so its boards follow the wall.
  const guide = [...edges].sort((p, q) => Number(q.house) - Number(p.house) || q.length - p.length)[0]
  const baseYaw = (Math.atan2(-(guide.b[1] - guide.a[1]), guide.b[0] - guide.a[0]) * 180) / Math.PI
  for (const turn of [0, 90]) {
    const yaw = round((((baseYaw + turn) % 180) + 180) % 180)
    const radians = (yaw * Math.PI) / 180
    const x: Point = [Math.cos(radians), -Math.sin(radians)]
    const z: Point = [Math.sin(radians), Math.cos(radians)]
    const local = outline.map((p): Point => [dot(p, x), dot(p, z)])
    const us = local.map((p) => p[0])
    const ws = local.map((p) => p[1])
    const width = Math.max(...us) - Math.min(...us)
    const depth = Math.max(...ws) - Math.min(...ws)
    if (width > DECK_LIMITS.maxWidth - 0.002 || depth > DECK_LIMITS.maxDepth - 0.002) continue
    const cu = round((Math.max(...us) + Math.min(...us)) / 2)
    const cw = round((Math.max(...ws) + Math.min(...ws)) / 2)
    const corners = local.map((p): [number, number] => [round(p[0] - cu), round(p[1] - cw)])
    if (!simpleRing(corners) || ringArea(corners) <= 0) return { ok: false, message: 'The outline is too fine to build; trace it again with fewer corners.' }
    const centre = add(scale(x, cu), scale(z, cw))
    const level = context.level
    const elevation = level === 0 ? DEFAULT_DECK_HEIGHT : ledgerHeight(level)
    let flags = 0
    edges.forEach((edge, index) => {
      if (edge.house) flags = (flags | (1 << index)) >>> 0
    })
    const record: ObjectRecord = {
      ...deckRecord(context.settings),
      position: [round(centre[0]), elevation, round(centre[1])],
      yaw,
      size: [round(Math.max(DECK_LIMITS.minSide, width)), 0, round(Math.max(DECK_LIMITS.minSide, depth))],
      outline: corners,
      flags,
    }
    return { ok: true, record: tracedDefaults(record), trimmed: best.area < drawn - 0.01, area: best.area }
  }
  return { ok: false, message: `A deck can be up to ${DECK_LIMITS.maxWidth} × ${DECK_LIMITS.maxDepth} m.` }
}

/** Railings along every open edge once the deck is high enough to need them, and stairs from its longest open edge. */
export function tracedDefaults(record: ObjectRecord): ObjectRecord {
  const outline = record.outline ?? []
  const high = record.position[1] >= GUARD_HEIGHT
  const stairs = record.position[1] > 0.25
  let longest = -1
  let longestLength = 0
  outline.forEach((a, index) => {
    if (record.flags & (1 << index)) return
    const b = outline[(index + 1) % outline.length]
    const length = Math.hypot(b[0] - a[0], b[1] - a[1])
    if (length > longestLength) {
      longest = index
      longestLength = length
    }
  })
  const withStairs = stairs && longest >= 0 && longestLength >= DECK_LIMITS.minStair
  return {
    ...record,
    style: (high ? 1 | DeckStyle.PostLights : 0) | (withStairs ? DeckStyle.StairLights : 0),
    model: withStairs ? longest + 1 : 0,
    a: withStairs ? [0, round(Math.min(1.2, longestLength))] : [0, 0],
  }
}

/** A rectangle from corner `a` to corner `b` with sides along `yaw` (degrees, as decks turn), as four plan corners. */
export function rectangleCorners(a: Point, b: Point, yaw: number): Point[] {
  const radians = (yaw * Math.PI) / 180
  const x: Point = [Math.cos(radians), -Math.sin(radians)]
  const z: Point = [Math.sin(radians), Math.cos(radians)]
  const d = sub(b, a)
  const du = dot(d, x)
  const dw = dot(d, z)
  return [a, add(a, scale(x, du)), add(add(a, scale(x, du)), scale(z, dw)), add(a, scale(z, dw))]
}
