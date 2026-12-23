/** Where hair grows on the body mesh, per body vertex, measured once on the average face: beard, scalp and the knitted cap's reach. */
import type { BodyData } from './PeopleData'

export interface HairMap {
  /** 0..1 per body vertex. */
  beard: Float32Array
  moustache: Float32Array
  goatee: Float32Array
  scalp: Float32Array
  /** Vertices a knitted cap covers. */
  cap: Float32Array
  /** How far below that cap's edge a vertex is, metres. */
  capLift: Float32Array
  ears: Uint8Array
}

const smooth = (a: number, b: number, v: number): number => {
  const t = Math.max(0, Math.min(1, (v - a) / (b - a)))
  return t * t * (3 - 2 * t)
}

/** Height of a line drawn round the head through (depth, height) points, front last. */
const line = (points: readonly (readonly [number, number])[], z: number): number => {
  if (z <= points[0][0]) return points[0][1]
  for (let i = 1; i < points.length; i++) if (z <= points[i][0]) {
    const [z0, y0] = points[i - 1], [z1, y1] = points[i]
    return y0 + ((y1 - y0) * (z - z0)) / (z1 - z0)
  }
  return points[points.length - 1][1]
}

/** Metres on the average male head: nape, behind the ear, over it, the sideburn, the temple and the forehead. */
const HAIRLINE = [[-0.05, 0.752], [-0.01, 0.768], [0.012, 0.812], [0.035, 0.838], [0.05, 0.826], [0.064, 0.836], [0.082, 0.872], [0.1, 0.892], [0.125, 0.899]] as const
const CAP_LINE = [[-0.05, 0.796], [0.03, 0.815], [0.09, 0.862], [0.13, 0.868]] as const

export function hairMap(body: BodyData): HairMap {
  const p = body.bases.m
  const out: HairMap = { beard: new Float32Array(body.vertices), moustache: new Float32Array(body.vertices), goatee: new Float32Array(body.vertices), scalp: new Float32Array(body.vertices), cap: new Float32Array(body.vertices), capLift: new Float32Array(body.vertices), ears: new Uint8Array(body.vertices) }
  const off = new Uint8Array(body.vertices)
  for (const name of ['upper-lip+', 'lower-lip+', 'ears+']) {
    const shape = body.shapes.get(name)!
    let most = 0
    for (const m of shape.move) most = Math.max(most, Math.abs(m))
    for (let i = 0; i < shape.index.length; i++) if (Math.hypot(shape.move[i * 3], shape.move[i * 3 + 1], shape.move[i * 3 + 2]) > most * (name === 'ears+' ? 0.3 : 0.4)) off[shape.index[i]] = name === 'ears+' ? 2 : 1
  }
  for (const i of new Set(body.at)) {
    const x = Math.abs(p[i * 3]), y = p[i * 3 + 1], z = p[i * 3 + 2]
    if (y < 0.66) continue
    if (off[i] === 2) out.ears[i] = 1
    else out.scalp[i] = smooth(-0.004, 0.006, y - line(HAIRLINE, z))
    out.cap[i] = y > line(CAP_LINE, z) ? 1 : 0
    out.capLift[i] = Math.max(0, line(CAP_LINE, z) - y)
    if (off[i]) continue
    // Down the cheek from the sideburn to beside the mouth, then under the jaw to the top of the throat.
    const top = z > 0.128 ? 0.7705 : line([[0.036, 0.83], [0.06, 0.815], [0.085, 0.78], [0.11, 0.766], [0.128, 0.768]], z)
    const side = smooth(0.03, 0.042, z) * smooth(0.004, -0.006, y - top)
    const throat = smooth(0.672, 0.7, y - 0.12 * Math.max(0, 0.09 - z))
    const lipGap = x < 0.022 && Math.abs(y - 0.75) < 0.0065 && z > 0.14 ? 0 : 1
    const soulPatch = y < 0.741 && y > 0.73 && x > 0.009 && x < 0.02 ? 0.45 : 1
    out.beard[i] = side * throat * lipGap * soulPatch
    out.moustache[i] = out.beard[i] * smooth(0.752, 0.757, y) * smooth(0.036, 0.028, x)
    out.goatee[i] = out.beard[i] * Math.max(out.moustache[i], smooth(0.038, 0.027, x) * smooth(0.1, 0.115, z))
  }
  return out
}
