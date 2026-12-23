/**
 * Shapes a body and refits what it wears, on plain arrays: the base plus weighted shape targets, joints measured from the result, clothes
 * hung back on the moved vertices, and the skeleton that lines the new body up with the clips. No renderer in here.
 */
import { fromTo, rotate } from '../systems/ArmReach'
import type { ArmChain, Quat, Vec3 } from '../systems/ArmReach'
import type { BodyData, PieceData, Sex } from './PeopleData'

export type Weights = readonly (readonly [shape: string, amount: number])[]

export function bakeBody(body: BodyData, sex: Sex, weights: Weights): Float32Array {
  const out = body.bases[sex].slice()
  for (const [name, amount] of weights) {
    const shape = body.shapes.get(name) ?? body.shapes.get(`${sex}:${name}`)
    if (!shape || !amount) continue
    const k = shape.step * amount
    const { index, move } = shape
    for (let i = 0; i < index.length; i++) {
      const at = index[i] * 3
      out[at] += move[i * 3] * k
      out[at + 1] += move[i * 3 + 1] * k
      out[at + 2] += move[i * 3 + 2] * k
    }
  }
  return out
}

/** Where each joint turns: the middle of the vertices round it. */
export function measureJoints(body: BodyData, positions: Float32Array): Vec3[] {
  return body.joints.map(({ around }) => {
    const sum: Vec3 = [0, 0, 0]
    for (const i of around) for (let k = 0; k < 3; k++) sum[k] += positions[i * 3 + k]
    return [sum[0] / around.length, sum[1] / around.length, sum[2] / around.length]
  })
}

/** Directions the clips were made for, from each limb joint to the next (the arms hang, the legs stand). */
const REST: Record<string, [next: string, dir: Vec3]> = {
  upperArmL: ['foreArmL', [0.027, -0.2684, -0.0081]], foreArmL: ['handL', [0.021, -0.257, 0.015]],
  upperArmR: ['foreArmR', [-0.027, -0.2684, -0.0081]], foreArmR: ['handR', [-0.021, -0.257, 0.015]],
  thighL: ['shinL', [0.012, -0.384, 0.023]], shinL: ['footL', [0.001, -0.365, -0.017]],
  thighR: ['shinR', [-0.012, -0.384, 0.023]], shinR: ['footR', [-0.001, -0.365, -0.017]],
}
const unit = (v: Vec3): Vec3 => { const l = Math.hypot(...v) || 1; return [v[0] / l, v[1] / l, v[2] / l] }
const sub = (a: Vec3, b: Vec3): Vec3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const cross = (a: Vec3, b: Vec3): Vec3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]

export interface Frame {
  /** Joint pivots of the shaped mesh. */
  bind: Vec3[]
  /** How each joint is turned from the shaped mesh to the pose where every joint sits square. */
  ref: Quat[]
  /** Offset from the parent in that pose. */
  rest: Vec3[]
  arms: Record<'L' | 'R', ArmChain>
  /** Axis each finger joint curls about, by joint. */
  curl: (Vec3 | null)[]
}

/** Lines a shaped body up with the clips: its limbs turn to hang and stand the way the clips expect, and hands and feet follow. */
export function frameBody(body: BodyData, bind: Vec3[]): Frame {
  const { joints } = body
  const at = new Map(joints.map((j, i) => [j.name, i]))
  const ref: Quat[] = []
  joints.forEach((j, i) => {
    const limb = REST[j.name]
    if (limb) ref.push(fromTo(unit(sub(bind[at.get(limb[0])!], bind[i])), unit(limb[1])))
    else if (/^(hand|finger)/.test(j.name)) ref.push(ref[j.parent])
    else ref.push([0, 0, 0, 1])
  })
  const rest = joints.map((j, i): Vec3 => (j.parent < 0 ? [...bind[i]] : rotate(ref[j.parent], sub(bind[i], bind[j.parent]))))
  const curl: (Vec3 | null)[] = joints.map(() => null)
  const arms = {} as Frame['arms']
  for (const side of ['L', 'R'] as const) {
    const joint = (name: string) => at.get(name + side)!
    const hand = joint('hand')
    const turn = ref[hand]
    const across = sub(bind[joint('finger51')], bind[joint('finger21')])
    const along = sub(bind[joint('finger31')], bind[hand])
    let palm = unit(cross(across, along))
    // Arms out, palms face the ground.
    if (palm[1] > 0) palm = [-palm[0], -palm[1], -palm[2]]
    const inward = rotate(turn, palm)
    const knuckles: Vec3 = [0, 0, 0]
    for (const f of [2, 3, 4, 5]) for (let k = 0; k < 3; k++) knuckles[k] += bind[joint(`finger${f}1`)][k] / 4
    const middle = sub([0, 1, 2].map((k) => bind[hand][k] * 0.35 + knuckles[k] * 0.65 + palm[k] * 0.028) as Vec3, bind[joint('foreArm')])
    arms[side] = { elbow: rest[joint('foreArm')], palm: rotate(ref[joint('foreArm')], middle) }
    for (let f = 1; f <= 5; f++) for (let k = 1; k <= 3; k++) {
      const here = joint(`finger${f}${k}`)
      const from = k < 3 ? here : joint(`finger${f}2`)
      const to = k < 3 ? joint(`finger${f}${k + 1}`) : here
      const dir = unit(rotate(turn, sub(bind[to], bind[from])))
      // The thumb folds across the palm, the fingers into it.
      const toward = f === 1 ? unit([0, 1, 2].map((n) => inward[n] * 0.55 + unit(rotate(turn, across))[n] * 0.85) as Vec3) : inward
      curl[here] = unit(cross(dir, toward))
    }
  }
  return { bind, ref, rest, arms, curl }
}

export interface Fitted {
  positions: Float32Array
  normals: Float32Array
  /** Four joints then four weights (of 255) per drawn vertex. */
  skin: Uint8Array
}

/** Normals of points shared by several drawn vertices, so texture seams don't show. `at` maps drawn to shared. */
export function sharedNormals(points: Float32Array, at: ArrayLike<number>, tris: ArrayLike<number>): Float32Array {
  const out = new Float32Array(points.length)
  for (let t = 0; t < tris.length; t += 3) {
    const a = at[tris[t]] * 3, b = at[tris[t + 1]] * 3, c = at[tris[t + 2]] * 3
    const ux = points[b] - points[a], uy = points[b + 1] - points[a + 1], uz = points[b + 2] - points[a + 2]
    const vx = points[c] - points[a], vy = points[c + 1] - points[a + 1], vz = points[c + 2] - points[a + 2]
    // Left-handed, clockwise fronts.
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx
    for (const i of [a, b, c]) { out[i] += nx; out[i + 1] += ny; out[i + 2] += nz }
  }
  for (let i = 0; i < out.length; i += 3) {
    const l = Math.hypot(out[i], out[i + 1], out[i + 2]) || 1
    out[i] /= l; out[i + 1] /= l; out[i + 2] /= l
  }
  return out
}

/** Hangs a piece on a shaped body, `puff` metres further out than it was cut. */
export function fitPiece(piece: PieceData, body: Float32Array, puff = 0): Fitted {
  const sources = piece.refs.length / 3
  const count = piece.at.length + piece.cutBy.length
  const spread = (['x', 'y', 'z'] as const).map((axis, k) => { const s = piece.scale[axis]; return s ? Math.abs(body[s[0] * 3 + k] - body[s[1] * 3 + k]) / s[2] : 0.1 })
  const points = new Float32Array(sources * 3)
  const { refs, hang } = piece
  for (let i = 0; i < sources; i++) for (let k = 0; k < 3; k++) {
    let v = hang[i * 6 + 3 + k] * spread[k]
    for (let n = 0; n < 3; n++) v += body[refs[i * 3 + n] * 3 + k] * hang[i * 6 + n]
    points[i * 3 + k] = v
  }
  const whole = piece.at.length
  const drawn = new Uint32Array(count)
  for (let i = 0; i < whole; i++) drawn[i] = piece.at[i]
  // Cut vertices get shared points of their own past the sources.
  const shared = new Float32Array((sources + count - whole) * 3)
  shared.set(points)
  const skin = new Uint8Array(count * 8)
  for (let i = 0; i < whole; i++) skin.set(piece.skin.subarray(piece.at[i] * 8, piece.at[i] * 8 + 8), i * 8)
  for (let i = whole; i < count; i++) {
    const n = i - whole
    const a = piece.cutAt[n * 2], b = piece.cutAt[n * 2 + 1], t = piece.cutBy[n]
    drawn[i] = sources + n
    for (let k = 0; k < 3; k++) shared[(sources + n) * 3 + k] = shared[drawn[a] * 3 + k] * (1 - t) + shared[drawn[b] * 3 + k] * t
    skin.set(skin.subarray((t < 0.5 ? a : b) * 8, (t < 0.5 ? a : b) * 8 + 8), i * 8)
  }
  const smooth = sharedNormals(shared, drawn, piece.tris)
  const positions = new Float32Array(count * 3)
  const normals = new Float32Array(count * 3)
  for (let i = 0; i < count; i++) for (let k = 0; k < 3; k++) {
    normals[i * 3 + k] = smooth[drawn[i] * 3 + k]
    positions[i * 3 + k] = shared[drawn[i] * 3 + k] + normals[i * 3 + k] * puff
  }
  return { positions, normals, skin }
}

export const isHidden = (hides: Uint8Array, vertex: number): boolean => (hides[vertex >> 3] & (1 << (vertex & 7))) !== 0

/** `part` of the way from the joints and weights at `i` to the ones at `from`, kept to four that add up to 255. */
function follow(skin: Uint8Array, i: number, other: Uint8Array, from: number, part: number): void {
  const mix = new Map<number, number>()
  for (let k = 0; k < 4; k++) {
    mix.set(skin[i + k], (mix.get(skin[i + k]) ?? 0) + skin[i + 4 + k] * (1 - part))
    mix.set(other[from + k], (mix.get(other[from + k]) ?? 0) + other[from + 4 + k] * part)
  }
  const top = [...mix].sort((a, b) => b[1] - a[1]).slice(0, 4)
  const total = top.reduce((sum, [, w]) => sum + w, 0) || 1
  let left = 255
  for (let k = 0; k < 4; k++) {
    const w = k < top.length ? Math.min(left, Math.round((top[k][1] / total) * 255)) : 0
    skin[i + k] = k < top.length ? top[k][0] : 0
    skin[i + 4 + k] = w
    left -= w
  }
  skin[i + 4] += left
}

/** How far past the outer layer's edge the inner one still goes along with it: all the way to the first, not at all from the second (metres). */
const TUCK_EDGE = [0.012, 0.03] as const

/** Pushes the cloth of an inner layer under the outer one wherever they lie together, and has it move with it, so it can't show through. */
export function tuck(inner: Pick<Fitted, 'positions' | 'skin'>, outer: Fitted, gap = 0.004): void {
  const cell = 0.03
  const key = (x: number, y: number, z: number) => (Math.floor(x / cell) + 64) * 65536 + (Math.floor(y / cell) + 8) * 256 + Math.floor(z / cell) + 64
  const near = new Map<number, number[]>()
  const p = inner.positions, o = outer.positions, n = outer.normals
  for (let i = 0; i < o.length; i += 3) {
    const k = key(o[i], o[i + 1], o[i + 2])
    const list = near.get(k)
    if (list) list.push(i)
    else near.set(k, [i])
  }
  for (let i = 0; i < p.length; i += 3) {
    const x = p[i], y = p[i + 1], z = p[i + 2]
    let best = -1, away = cell * cell
    for (let a = -1; a < 2; a++) for (let b = -1; b < 2; b++) for (let c = -1; c < 2; c++) for (const j of near.get(key(x + a * cell, y + b * cell, z + c * cell)) ?? []) {
      const d = (o[j] - x) ** 2 + (o[j + 1] - y) ** 2 + (o[j + 2] - z) ** 2
      if (d < away) { away = d; best = j }
    }
    if (best < 0) continue
    const out = (x - o[best]) * n[best] + (y - o[best + 1]) * n[best + 1] + (z - o[best + 2]) * n[best + 2]
    const aside = Math.sqrt(Math.max(0, away - out * out))
    const part = Math.min(1, Math.max(0, (TUCK_EDGE[1] - aside) / (TUCK_EDGE[1] - TUCK_EDGE[0])))
    if (part > 0) follow(inner.skin, (i / 3) * 8, outer.skin, (best / 3) * 8, part)
    if (out > -gap) for (let k = 0; k < 3; k++) p[i + k] -= n[best + k] * (out + gap)
  }
}

/** Drops scraps of skin smaller than `least` triangles, left between garments. */
export function withoutScraps(tris: number[], at: Uint16Array, least: number): number[] {
  const parent = new Map<number, number>()
  const find = (v: number): number => {
    let r = v
    while (parent.get(r) !== undefined && parent.get(r) !== r) r = parent.get(r)!
    while (parent.get(v) !== undefined && v !== r) { const up = parent.get(v)!; parent.set(v, r); v = up }
    return r
  }
  for (let t = 0; t < tris.length; t += 3) {
    const a = find(at[tris[t]])
    parent.set(a, a)
    for (const k of [1, 2]) parent.set(find(at[tris[t + k]]), a)
  }
  const size = new Map<number, number>()
  for (let t = 0; t < tris.length; t += 3) { const r = find(at[tris[t]]); size.set(r, (size.get(r) ?? 0) + 1) }
  return tris.filter((_, i) => size.get(find(at[tris[i - (i % 3)]]))! >= least)
}

/** The triangles of a piece still seen when `hides` is covered: those whose body vertices are not all under something else. */
export function uncovered(piece: PieceData, hides: Uint8Array | null): Uint16Array {
  if (!hides) return piece.tris
  const whole = piece.at.length
  const under = (i: number): boolean => {
    const v = i < whole ? i : piece.cutAt[(i - whole) * 2]
    if (v >= whole) return false
    const at = piece.at[v] * 3
    return isHidden(hides, piece.refs[at]) && isHidden(hides, piece.refs[at + 1]) && isHidden(hides, piece.refs[at + 2])
  }
  const out: number[] = []
  for (let t = 0; t < piece.tris.length; t += 3) if (!(under(piece.tris[t]) && under(piece.tris[t + 1]) && under(piece.tris[t + 2]))) out.push(piece.tris[t], piece.tris[t + 1], piece.tris[t + 2])
  return Uint16Array.from(out)
}
