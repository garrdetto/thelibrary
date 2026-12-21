import { ObjectKind, POOL_LIMITS, PoolFlag, PoolShape, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { finishes } from './finishes'
import { round } from './plan'
import type { Point } from './plan'

/** A new pool's depths and coping (metres), and its steps' width. */
export const POOL_DEFAULTS = { shallow: 1.1, deep: 1.8, coping: 0.3, steps: 1.8, corner: 1 } as const
/** The coping stands this far above the highest ground round its outer edge, so it never sinks into the lawn. */
export const COPING_RISE = 0.03

const finishIndex = (key: string) => Math.max(0, finishes.findIndex((finish) => finish.key === key))
const mm = (value: number) => Math.round(value * 1000) / 1000
const clamp = (value: number, low: number, high: number) => Math.min(high, Math.max(low, value))

export const isPool = (record: ObjectRecord) => record.kind === ObjectKind.Pool

export const poolShapeNames: Record<number, string> = {
  [PoolShape.Rectangle]: 'rectangle',
  [PoolShape.Rounded]: 'rounded rectangle',
  [PoolShape.Oval]: 'oval',
  [PoolShape.Kidney]: 'kidney',
}

/** The pool's axes in plan: x along its length (shallow end to deep end), z across it, as the engine turns it. */
export function poolAxes(yaw: number): { x: Point; z: Point } {
  const radians = (yaw * Math.PI) / 180
  return { x: [Math.cos(radians), -Math.sin(radians)], z: [Math.sin(radians), Math.cos(radians)] }
}

/** The smallest length and width a shape allows (doc::kMinPoolLength…, kidneys need more room for their lobes). */
export function poolMinimum(shape: number): { length: number; width: number } {
  const kidney = shape === PoolShape.Kidney
  return { length: kidney ? POOL_LIMITS.kidneyLength : POOL_LIMITS.length[0], width: kidney ? POOL_LIMITS.kidneyWidth : POOL_LIMITS.width[0] }
}

/** The deepest the deep end may be: the floor between the ends is no steeper than one in one. */
export const deepestFor = (shallow: number, length: number) => Math.min(POOL_LIMITS.depth[1], Math.floor((shallow + length * POOL_LIMITS.slopeShare) * 1000 + 1e-6) / 1000)

/**
 * Makes a record's sizes agree with the engine's limits for its shape, the way doc::sanitize does, so the preview and the
 * inspector show what the engine will keep.
 */
export function fitPool(record: ObjectRecord): ObjectRecord {
  const min = poolMinimum(record.style)
  const length = mm(clamp(record.size[0], min.length, POOL_LIMITS.length[1]))
  const width = mm(clamp(record.size[2], min.width, Math.min(POOL_LIMITS.width[1], length)))
  const shallow = mm(clamp(record.thickness, POOL_LIMITS.depth[0], POOL_LIMITS.depth[1]))
  const deep = mm(clamp(record.pitch, shallow, deepestFor(shallow, length)))
  const corner = record.style === PoolShape.Rounded ? mm(clamp(record.a[0] || POOL_DEFAULTS.corner, POOL_LIMITS.corner, Math.floor(width * 500 + 1e-6) / 1000)) : 0
  const steps = record.flags & PoolFlag.Steps ? mm(clamp(record.a[1] || POOL_DEFAULTS.steps, POOL_LIMITS.steps, width)) : 0
  return {
    ...record,
    size: [length, 0, width],
    thickness: shallow,
    pitch: deep,
    overhang: mm(clamp(record.overhang, POOL_LIMITS.coping[0], POOL_LIMITS.coping[1])),
    a: [corner, steps],
  }
}

/** A new pool of `shape` with steps and lights, white plaster, travertine coping and blue waterline tile. */
export function defaultPool(shape: number = PoolShape.Rectangle): ObjectRecord {
  return fitPool({
    ...emptyRecord(ObjectKind.Pool),
    style: shape,
    size: [8, 0, 4],
    position: [0, 0.05, 0],
    thickness: POOL_DEFAULTS.shallow,
    pitch: POOL_DEFAULTS.deep,
    overhang: POOL_DEFAULTS.coping,
    a: [POOL_DEFAULTS.corner, POOL_DEFAULTS.steps],
    flags: PoolFlag.Steps | PoolFlag.Lights,
    finish: finishIndex('plaster-white'),
    finish2: finishIndex('travertine'),
    finish3: finishIndex('tile-blue'),
  })
}

/**
 * A pool spanning two corners of its water, `yaw` the direction the lot's x axis is turned to. Its length runs along the
 * longer side, with the shallow end (and its steps) toward the first corner.
 */
export function poolBetween(a: Point, b: Point, shape: number, yaw = 0, base: ObjectRecord = defaultPool(shape)): ObjectRecord {
  const axes = poolAxes(yaw)
  const du = (b[0] - a[0]) * axes.x[0] + (b[1] - a[1]) * axes.x[1]
  const dw = (b[0] - a[0]) * axes.z[0] + (b[1] - a[1]) * axes.z[1]
  const alongU = Math.abs(du) >= Math.abs(dw)
  // Turn the pool so its +x runs from the first corner's end toward the far end, along the longer side.
  const direction: Point = alongU ? [axes.x[0] * Math.sign(du || 1), axes.x[1] * Math.sign(du || 1)] : [axes.z[0] * Math.sign(dw || 1), axes.z[1] * Math.sign(dw || 1)]
  const turned = ((Math.atan2(-direction[1], direction[0]) * 180) / Math.PI + 360) % 360
  const min = poolMinimum(shape)
  const length = clamp(Math.abs(alongU ? du : dw), min.length, POOL_LIMITS.length[1])
  const width = clamp(Math.abs(alongU ? dw : du), min.width, Math.min(POOL_LIMITS.width[1], length))
  const su = Math.sign(du || 1) * (alongU ? length : width) * 0.5
  const sw = Math.sign(dw || 1) * (alongU ? width : length) * 0.5
  const centre: Point = [a[0] + axes.x[0] * su + axes.z[0] * sw, a[1] + axes.x[1] * su + axes.z[1] * sw]
  return fitPool({
    ...base,
    style: shape,
    position: [round(centre[0]), base.position[1], round(centre[1])],
    yaw: mm(turned >= 360 - 5e-4 ? 0 : turned),
    size: [length, 0, width],
  })
}

/** The four corners of the rectangle holding the pool's water, grown by `grow` metres all round (its coping, say). */
export function poolCorners(record: ObjectRecord, grow = 0): Point[] {
  const { x, z } = poolAxes(record.yaw)
  const hl = record.size[0] * 0.5 + grow
  const hw = record.size[2] * 0.5 + grow
  const c: Point = [record.position[0], record.position[2]]
  return [
    [c[0] - x[0] * hl - z[0] * hw, c[1] - x[1] * hl - z[1] * hw],
    [c[0] + x[0] * hl - z[0] * hw, c[1] + x[1] * hl - z[1] * hw],
    [c[0] + x[0] * hl + z[0] * hw, c[1] + x[1] * hl + z[1] * hw],
    [c[0] - x[0] * hl + z[0] * hw, c[1] - x[1] * hl + z[1] * hw],
  ]
}

/** Points round the coping's outer edge and over the pool, every half metre or so, to read the ground under it. */
export function poolSamples(record: ObjectRecord): Point[] {
  const corners = poolCorners(record, record.overhang)
  const points: Point[] = []
  for (let i = 0; i < 4; i++) {
    const a = corners[i]
    const b = corners[(i + 1) % 4]
    const steps = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) / 0.5))
    for (let k = 0; k < steps; k++) points.push([a[0] + ((b[0] - a[0]) * k) / steps, a[1] + ((b[1] - a[1]) * k) / steps])
  }
  points.push([record.position[0], record.position[2]])
  return points
}

/** The coping's height for a pool over this ground: just above the highest ground under its rim, within the engine's range. */
export function copingHeight(record: ObjectRecord, ground: (point: Point) => number): number {
  const highest = Math.max(...poolSamples(record).map(ground))
  return mm(clamp(highest + COPING_RISE, POOL_LIMITS.elevation[0], POOL_LIMITS.elevation[1]))
}

export function describePool(record: ObjectRecord): string {
  return `${poolShapeNames[record.style] ?? 'pool'} ${record.size[0].toFixed(2)} × ${record.size[2].toFixed(2)} m, ${record.thickness.toFixed(2)}–${record.pitch.toFixed(2)} m deep`
}
