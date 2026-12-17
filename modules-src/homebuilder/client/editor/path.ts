import { ObjectKind, PathEdging, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { finishes } from './finishes'
import { GRID, JOIN_TOLERANCE, clampToLot, distance, round, snapTo } from './plan'
import type { Plan, Point, WallEnd } from './plan'

/** Mirror doc::kMinPathWidth and kMaxPathWidth. */
export const PATH_WIDTH = { min: 0.3, max: 12 } as const
const ANGLE_STEP = Math.PI / 12

export const isPath = (record: ObjectRecord) => record.kind === ObjectKind.Path

const finishAt = (key: string) => Math.max(0, finishes.findIndex((finish) => finish.key === key))

/** What a new path is made of: width, paving, edging and the edging's finish. */
export type PathSettings = { width: number; finish: number; edging: number; edge: number }

export type PathPreset = { label: string; width: number; finish: string; edging: number; edge: string }

export const pathPresets: readonly PathPreset[] = [
  { label: 'Walkway, concrete', width: 1.2, finish: 'concrete-light', edging: PathEdging.None, edge: 'concrete' },
  { label: 'Garden path, flagstone', width: 0.9, finish: 'flagstone', edging: PathEdging.None, edge: 'concrete' },
  { label: 'Front walk, pavers with a brick border', width: 1.5, finish: 'pavers-sand', edging: PathEdging.Border, edge: 'pavers-brick' },
  { label: 'Driveway, asphalt with concrete curbs', width: 3.6, finish: 'asphalt', edging: PathEdging.Curb, edge: 'concrete-light' },
  { label: 'Driveway, concrete', width: 3.6, finish: 'concrete-light', edging: PathEdging.None, edge: 'concrete' },
  { label: 'Driveway, grey pavers with a border', width: 3.6, finish: 'pavers-grey', edging: PathEdging.Border, edge: 'pavers-brick' },
  { label: 'Driveway, gravel', width: 3.0, finish: 'gravel', edging: PathEdging.Border, edge: 'concrete' },
  { label: 'Patio, sandstone pavers', width: 4.0, finish: 'pavers-sand', edging: PathEdging.Border, edge: 'pavers-brick' },
]

export const presetSettings = (preset: PathPreset): PathSettings => ({ width: preset.width, finish: finishAt(preset.finish), edging: preset.edging, edge: finishAt(preset.edge) })

/** The preset a path matches, or -1. */
export function presetOf(record: ObjectRecord): number {
  return pathPresets.findIndex((preset) => {
    const settings = presetSettings(preset)
    return Math.abs(record.thickness - settings.width) < 1e-3 && record.finish === settings.finish && record.style === settings.edging && (settings.edging === PathEdging.None || record.finish2 === settings.edge)
  })
}

export const defaultPathSettings = (): PathSettings => presetSettings(pathPresets[0])

export const settingsOf = (record: ObjectRecord): PathSettings => ({ width: record.thickness, finish: record.finish, edging: record.style, edge: record.finish2 })

export const defaultPath = (settings: PathSettings, a: Point, b: Point, bend = 0): ObjectRecord => ({
  ...emptyRecord(ObjectKind.Path),
  a,
  b,
  thickness: settings.width,
  pitch: bend,
  style: settings.edging,
  finish: settings.finish,
  finish2: settings.edge,
})

/** The largest bend the engine keeps for a path (doc path::maxBend): a half circle that never folds its inside. */
export function maxBend(length: number, width: number) {
  const half = length / 2
  const radius = width / 2
  if (half >= radius) return half
  return radius - Math.sqrt(Math.max(0, radius * radius - half * half))
}

/** Every path end on `point` (the ends a node drag moves together). */
export function pathEndsAt(plan: Plan, point: Point): WallEnd[] {
  const ends: WallEnd[] = []
  for (const path of plan.paths) {
    if (distance(path.a, point) <= JOIN_TOLERANCE) ends.push({ id: path.id, end: 'a' })
    if (distance(path.b, point) <= JOIN_TOLERANCE) ends.push({ id: path.id, end: 'b' })
  }
  return ends
}

/** The paths joined to one, end to end, however far the chain runs (the path itself first). */
export function pathChain(plan: Plan, id: number): ObjectRecord[] {
  const start = plan.paths.find((path) => path.id === id)
  if (!start) return []
  const chain = [start]
  const seen = new Set([id])
  for (let i = 0; i < chain.length; i++) {
    for (const end of [chain[i].a, chain[i].b]) {
      for (const other of plan.paths) {
        if (seen.has(other.id)) continue
        if (distance(other.a, end) <= JOIN_TOLERANCE || distance(other.b, end) <= JOIN_TOLERANCE) {
          seen.add(other.id)
          chain.push(other)
        }
      }
    }
  }
  return chain
}

export type PathSnap = { point: Point; kind: 'free' | 'grid' | 'end' | 'edge' | 'angle' }

/**
 * The nearest point on a path's centreline (the engine's arc, doc path.cpp arcOf), how far along it lies (0 at a, 1 at b,
 * outside past the ends), the direction of travel there and the distance to it.
 */
export function projectOnPath(path: ObjectRecord, point: Point): { point: Point; t: number; tangent: Point; distance: number } {
  const chord: Point = [path.b[0] - path.a[0], path.b[1] - path.a[1]]
  const length = Math.hypot(chord[0], chord[1])
  const bend = Math.max(-length / 2, Math.min(length / 2, path.pitch))
  if (length < 1e-4 || Math.abs(bend) < 1e-3) {
    const l2 = Math.max(length * length, 1e-12)
    const t = ((point[0] - path.a[0]) * chord[0] + (point[1] - path.a[1]) * chord[1]) / l2
    const clamped = Math.max(0, Math.min(1, t))
    const on: Point = [path.a[0] + chord[0] * clamped, path.a[1] + chord[1] * clamped]
    return { point: on, t, tangent: length > 1e-9 ? [chord[0] / length, chord[1] / length] : [1, 0], distance: distance(point, on) }
  }
  const sag = Math.abs(bend)
  const normal: Point = [-chord[1] / length, chord[0] / length]
  const radius = ((length * length) / 4 + sag * sag) / (2 * sag)
  const side = bend > 0 ? 1 : -1
  const centre: Point = [(path.a[0] + path.b[0]) / 2 - normal[0] * side * (radius - sag), (path.a[1] + path.b[1]) / 2 - normal[1] * side * (radius - sag)]
  const start: Point = [path.a[0] - centre[0], path.a[1] - centre[1]]
  const sweep = 2 * Math.asin(Math.min(1, length / (2 * radius)))
  const rotate = (v: Point, angle: number): Point => [v[0] * Math.cos(angle) - v[1] * Math.sin(angle), v[0] * Math.sin(angle) + v[1] * Math.cos(angle)]
  const end: Point = [path.b[0] - centre[0], path.b[1] - centre[1]]
  const turn = distance(rotate(start, sweep), end) <= distance(rotate(start, -sweep), end) ? 1 : -1
  const v: Point = [point[0] - centre[0], point[1] - centre[1]]
  let angle = Math.atan2(start[0] * v[1] - start[1] * v[0], start[0] * v[0] + start[1] * v[1]) * turn
  if (angle < 0) angle += 2 * Math.PI
  if (angle > sweep + (2 * Math.PI - sweep) / 2) angle -= 2 * Math.PI
  const t = angle / sweep
  const along = rotate(start, turn * sweep * Math.max(0, Math.min(1, t)))
  const on: Point = [centre[0] + along[0], centre[1] + along[1]]
  const tangent: Point = [(-along[1] * turn) / radius, (along[0] * turn) / radius]
  return { point: on, t, tangent, distance: distance(point, on) }
}


/** Snaps a point for drawing paths: to path ends, then (from a point) to 15° steps with a length on the grid, else to the grid. */
export function snapPathPoint(plan: Plan, raw: Point, options: { from?: Point; free?: boolean; reach?: number; exclude?: number[] } = {}): PathSnap {
  const reach = options.reach ?? 0.3
  const exclude = options.exclude ?? []
  if (options.free) return { point: clampToLot(plan, [round(raw[0]), round(raw[1])]), kind: 'free' }
  let best: Point | null = null
  for (const path of plan.paths) {
    if (exclude.includes(path.id)) continue
    for (const end of [path.a, path.b]) {
      if (distance(end, raw) <= reach && (!best || distance(end, raw) < distance(best, raw))) best = end
    }
  }
  if (best) return { point: [...best], kind: 'end' }
  // Onto another path's edge, so a walk or branch starts where the paving it leaves from ends.
  let edge: { point: Point; gap: number } | null = null
  for (const path of plan.paths) {
    if (exclude.includes(path.id)) continue
    const near = projectOnPath(path, raw)
    if (near.t < 0 || near.t > 1) continue
    const half = path.thickness / 2
    const gap = Math.abs(near.distance - half)
    if (near.distance > half + reach || (edge && gap >= edge.gap)) continue
    const left: Point = [-near.tangent[1], near.tangent[0]]
    const side = (raw[0] - near.point[0]) * left[0] + (raw[1] - near.point[1]) * left[1] >= 0 ? 1 : -1
    edge = { point: [round(near.point[0] + left[0] * side * half), round(near.point[1] + left[1] * side * half)], gap }
  }
  if (edge) return { point: clampToLot(plan, edge.point), kind: 'edge' }
  const from = options.from
  if (from) {
    const length = distance(from, raw)
    if (length > 1e-3) {
      const angle = snapTo(Math.atan2(raw[1] - from[1], raw[0] - from[0]), ANGLE_STEP)
      const snapped = Math.max(GRID, snapTo(length, GRID))
      const point: Point = [round(from[0] + Math.cos(angle) * snapped), round(from[1] + Math.sin(angle) * snapped)]
      if (distance(point, raw) <= Math.max(reach, length * Math.sin(ANGLE_STEP / 2) + GRID)) return { point: clampToLot(plan, point), kind: 'angle' }
    }
  }
  return { point: clampToLot(plan, [round(snapTo(raw[0], GRID)), round(snapTo(raw[1], GRID))]), kind: 'grid' }
}

const unit = (from: Point, to: Point): Point => {
  const length = distance(from, to)
  return length > 1e-9 ? [(to[0] - from[0]) / length, (to[1] - from[1]) / length] : [1, 0]
}

/** The angle that turns `from` onto `to`, positive toward the left (from +x toward +z). */
const turnAngle = (from: Point, to: Point) => Math.atan2(from[0] * to[1] - from[1] * to[0], from[0] * to[0] + from[1] * to[1])

/**
 * Bends for a chain of points that make it one smooth curve: each segment is the circular arc whose ends best match the
 * direction of travel through its corners (the average of the segments either side). Straight chains get no bend.
 */
export function smoothBends(points: Point[]): number[] {
  const tangents: (Point | null)[] = points.map((point, index) => {
    if (index === 0 || index === points.length - 1) return null
    const before = unit(points[index - 1], point)
    const after = unit(point, points[index + 1])
    const sum: Point = [before[0] + after[0], before[1] + after[1]]
    const length = Math.hypot(sum[0], sum[1])
    return length > 1e-6 ? [sum[0] / length, sum[1] / length] : null
  })
  const bends: number[] = []
  for (let k = 0; k + 1 < points.length; k++) {
    const chord = unit(points[k], points[k + 1])
    const turns: number[] = []
    const start = tangents[k]
    const end = tangents[k + 1]
    // An arc leaves its start turned `half` to the left of its chord and arrives turned `half` to the right.
    if (start) turns.push(turnAngle(chord, start))
    if (end) turns.push(turnAngle(end, chord))
    const half = turns.length ? turns.reduce((sum, value) => sum + value, 0) / turns.length : 0
    const clamped = Math.max(-Math.PI / 2, Math.min(Math.PI / 2, half))
    bends.push(round((distance(points[k], points[k + 1]) / 2) * Math.tan(clamped / 2)))
  }
  return bends
}
