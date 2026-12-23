/**
 * Where each vehicle's steering wheel or handlebar is, how far it turns and where the hands go on it (vehicle frame, metres). Renderer-free;
 * the model's `steering` part turns about the same axis (`tools/builders_rides.py`, `tools/builders_bassboat.py`).
 */
export type Point = readonly [number, number, number]

export interface SteeringSpec {
  at: Point
  /** Unit axis of the column. Turning right is a negative angle about it. */
  axis: Point
  /** Radians of wheel for one unit of the vehicle's `steer`. */
  turn: number
  /** The hands on it when it points straight ahead, from \`at\`. */
  right: Point
  left: Point
}

/** A round wheel whose face looks back at the driver, `tilt` radians up from lying flat, held a little above its middle. */
function wheel(at: Point, tilt: number, radius: number, turn: number): SteeringSpec {
  const high = 0.34
  const across = Math.cos(high) * radius, up = Math.sin(high) * radius
  const s = Math.sin(tilt), c = Math.cos(tilt)
  return { at, axis: [0, -c, s], turn, right: [across, up * s, up * c], left: [-across, up * s, up * c] }
}

export const STEERING = {
  utv: wheel([-0.35, 1.13, 0.17], 0.98, 0.172, 2.1),
  boat: wheel([0.6, 1.12, -0.7], 0.95, 0.17, 1.7),
  bowboat: wheel([-0.55, 1.13, -0.6], 0.95, 0.17, 1.7),
  quad: { at: [0, 1.15, 0.27], axis: [0, -Math.cos(0.45), Math.sin(0.45)], turn: 0.85, right: [0.36, 0.09, -0.2], left: [-0.36, 0.09, -0.2] },
} as const satisfies Record<string, SteeringSpec>

export type SteeredKind = keyof typeof STEERING

/** How far the hands follow the rim before they would let go and slide. */
export const HANDS_FOLLOW = 0.8

export function steeringAngle(spec: SteeringSpec, steer: number): number { return -steer * spec.turn }

/** Turns a point about a unit axis by `angle`, in Babylon's left-handed sense. */
export function turned(p: Point, axis: Point, angle: number): [number, number, number] {
  const c = Math.cos(angle), s = Math.sin(angle)
  const [x, y, z] = p, [a, b, d] = axis
  const along = (x * a + y * b + z * d) * (1 - c)
  return [x * c + (b * z - d * y) * s + a * along, y * c + (d * x - a * z) * s + b * along, z * c + (a * y - b * x) * s + d * along]
}

/** A hand's place on the wheel or grip, in the vehicle's frame. */
export function handAt(spec: SteeringSpec, side: 'right' | 'left', steer: number): [number, number, number] {
  const angle = Math.max(-HANDS_FOLLOW, Math.min(HANDS_FOLLOW, steeringAngle(spec, steer)))
  const p = turned(spec[side], spec.axis, angle)
  return [spec.at[0] + p[0], spec.at[1] + p[1], spec.at[2] + p[2]]
}
