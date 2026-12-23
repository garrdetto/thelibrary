/**
 * Lays a wood scan along every log, post and board of a merged model, renderer-free: each separate piece gets its own run of the picture,
 * with the grain (the picture's v) down its longest side. Pieces that aren't wood keep one plain texel.
 */
export interface GrainMesh {
  positions: ArrayLike<number>
  indices: ArrayLike<number>
  /** RGBA per vertex, 0..1; without it everything counts as wood. */
  colors?: ArrayLike<number> | null
}

/** Metres one repeat of the scan covers. */
export const TIMBER_SPAN = 1.7

const scatter = (n: number): number => {
  const s = Math.sin(n * 127.1 + 11.7) * 43758.5453
  return s - Math.floor(s)
}

/** Which separate piece each vertex belongs to, by shared points. */
export function pieces(positions: ArrayLike<number>, indices: ArrayLike<number>): { of: Int32Array; count: number } {
  const n = positions.length / 3
  const parent = new Int32Array(n)
  const at = new Map<string, number>()
  for (let i = 0; i < n; i++) {
    const key = `${Math.round(positions[i * 3] * 2000)},${Math.round(positions[i * 3 + 1] * 2000)},${Math.round(positions[i * 3 + 2] * 2000)}`
    const first = at.get(key)
    if (first === undefined) at.set(key, i)
    parent[i] = first ?? i
  }
  const find = (v: number): number => {
    while (parent[v] !== v) { parent[v] = parent[parent[v]]; v = parent[v] }
    return v
  }
  for (let t = 0; t < indices.length; t += 3) {
    const a = find(indices[t])
    parent[find(indices[t + 1])] = a
    parent[find(indices[t + 2])] = a
  }
  const of = new Int32Array(n)
  const ids = new Map<number, number>()
  for (let i = 0; i < n; i++) {
    const r = find(i)
    if (!ids.has(r)) ids.set(r, ids.size)
    of[i] = ids.get(r)!
  }
  return { of, count: ids.size }
}

/** Longest direction of a cloud of points (power iteration on its covariance); a nearly square panel hangs upright, as doors and shutters do. */
function longest(positions: ArrayLike<number>, members: number[], mid: number[]): number[] {
  const c = [0, 0, 0, 0, 0, 0]
  for (const i of members) {
    const x = positions[i * 3] - mid[0], y = positions[i * 3 + 1] - mid[1], z = positions[i * 3 + 2] - mid[2]
    c[0] += x * x; c[1] += x * y; c[2] += x * z; c[3] += y * y; c[4] += y * z; c[5] += z * z
  }
  let d = c[0] >= c[3] && c[0] >= c[5] ? [1, 0.01, 0.02] : c[3] >= c[5] ? [0.01, 1, 0.02] : [0.02, 0.01, 1]
  for (let k = 0; k < 24; k++) {
    const next = [c[0] * d[0] + c[1] * d[1] + c[2] * d[2], c[1] * d[0] + c[3] * d[1] + c[4] * d[2], c[2] * d[0] + c[4] * d[1] + c[5] * d[2]]
    const l = Math.hypot(next[0], next[1], next[2]) || 1
    d = next.map((v) => v / l)
  }
  const spread = (e: number[]): number => c[0] * e[0] * e[0] + c[3] * e[1] * e[1] + c[5] * e[2] * e[2] + 2 * (c[1] * e[0] * e[1] + c[2] * e[0] * e[2] + c[4] * e[1] * e[2])
  const axis = [Math.abs(d[0]), Math.abs(d[1]), Math.abs(d[2])]
  const straight = Math.max(...axis)
  if (straight < 0.985 && c[3] > spread(d) * 0.45) return [0, 1, 0]
  return d
}

/** Bare or stained timber, and the cabin's green paint over boards. */
const woody = (r: number, g: number, b: number): boolean => (r > 0.05 && r > g * 1.06 && g > b * 1.06 && r - b > 0.05) || (g > r * 1.25 && g > b * 1.15 && g > 0.08)

export interface Grained {
  uv: Float32Array
  /** The old vertex each new one copies: corners between faces that run the picture differently are split. */
  from: Uint32Array
  indices: Uint32Array
}

type V3 = [number, number, number]
const dot3 = (a: ArrayLike<number>, b: ArrayLike<number>): number => a[0] * b[0] + a[1] * b[1] + a[2] * b[2]
const cross3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const unit = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l] }

export function timberGrain(mesh: GrainMesh, span = TIMBER_SPAN): Grained {
  const { positions: p, indices, colors } = mesh
  const { of, count } = pieces(p, indices)
  const members: number[][] = Array.from({ length: count }, () => [])
  const faces: number[][] = Array.from({ length: count }, () => [])
  for (let i = 0; i < of.length; i++) members[of[i]].push(i)
  for (let t = 0; t < indices.length; t += 3) faces[of[indices[t]]].push(t)
  const uv: number[] = [], from: number[] = []
  const out = new Uint32Array(indices.length)
  const made = new Map<number, number>()
  const point = (i: number): V3 => [p[i * 3], p[i * 3 + 1], p[i * 3 + 2]]
  const put = (corner: number, vertex: number, way: number, u: number, v: number): void => {
    const key = vertex * 4 + way
    let at = made.get(key)
    if (at === undefined) {
      at = from.length
      made.set(key, at)
      from.push(vertex)
      uv.push(u, v)
    }
    out[corner] = at
  }
  members.forEach((list, id) => {
    const mid: V3 = [0, 0, 0], tone = [0, 0, 0]
    for (const i of list) for (let k = 0; k < 3; k++) { mid[k] += p[i * 3 + k] / list.length; if (colors) tone[k] += colors[i * 4 + k] / list.length }
    if (colors && !woody(tone[0], tone[1], tone[2])) {
      for (const t of faces[id]) for (let k = 0; k < 3; k++) put(t + k, indices[t + k], 0, 0.5, 0.5)
      return
    }
    const d = longest(p, list, mid) as V3
    const normals = faces[id].map((t): V3 => {
      const a = point(indices[t]), b = point(indices[t + 1]), c = point(indices[t + 2])
      return cross3([b[0] - a[0], b[1] - a[1], b[2] - a[2]], [c[0] - a[0], c[1] - a[1], c[2] - a[2]])
    })
    // The piece's own broad face sets the first direction across the grain.
    let broad: V3 = Math.abs(d[1]) < 0.9 ? [0, 1, 0] : [1, 0, 0], most = 0
    for (const n of normals) {
      const lift = dot3(n, d), flat: V3 = [n[0] - d[0] * lift, n[1] - d[1] * lift, n[2] - d[2] * lift], area = Math.hypot(flat[0], flat[1], flat[2])
      if (area > most * 1.02) { most = area; broad = flat }
    }
    const lean = dot3(broad, d)
    const over = unit([broad[0] - d[0] * lean, broad[1] - d[1] * lean, broad[2] - d[2] * lean])
    const side = cross3(d, over)
    let bent = 0, total = 0
    for (const n of normals) {
      const l = Math.hypot(n[0], n[1], n[2]) || 1, a = Math.abs(dot3(n, side)) / l, b = Math.abs(dot3(n, over)) / l
      if (a + b < 0.5) continue
      total += l
      if (a > 0.3 && b > 0.3) bent += l
    }
    const round = bent > total * 0.25
    const u0 = scatter(id), v0 = scatter(id + 0.37)
    faces[id].forEach((t, f) => {
      const n = normals[f], l = Math.hypot(n[0], n[1], n[2]) || 1
      const nd = Math.abs(dot3(n, d)) / l, na = Math.abs(dot3(n, side)) / l, nb = Math.abs(dot3(n, over)) / l
      const way = nd > 0.75 ? 3 : round ? 2 : na > nb ? 1 : 0
      for (let k = 0; k < 3; k++) {
        const i = indices[t + k], q: V3 = [p[i * 3] - mid[0], p[i * 3 + 1] - mid[1], p[i * 3 + 2] - mid[2]]
        const along = dot3(q, d), a = dot3(q, side), b = dot3(q, over)
        if (way === 3) put(t + k, i, way, u0 + a / span, v0 + b / span)
        // Mirrored halves run the picture round a log without a seam.
        else if (way === 2) put(t + k, i, way, u0 + Math.abs(Math.atan2(b, a)) * Math.hypot(a, b) / span, v0 + along / span)
        else put(t + k, i, way, u0 + (way === 1 ? b : a) / span, v0 + along / span)
      }
    })
  })
  return { uv: new Float32Array(uv), from: new Uint32Array(from), indices: out }
}
