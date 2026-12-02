/**
 * Finds the windows and the rear spoiler on a custom car body so they stay clear instead of taking
 * the driver's paint. Generated bodies come as one textured material, so the glass and the Lexan
 * spoiler are only regions of the body's texture; this marks them texel by texel.
 *
 * The body's shape is measured first (`measureGreenhouse`): the centreline roof profile gives the
 * roof, the cowl at the bottom of the windshield and the hood, the places where the upper body
 * turns to the side give the A-pillars and the sail panels, and a height map of the whole top
 * surface lets glass that curves down at its sides (lower than the centreline) still count. Then every texel is placed on the body
 * through its triangle and sorted:
 * - windshield: between the roof's front edge and the cowl, inside the pillars; when the model's
 *   texture has darker glass there (generated models usually do), only the dark part;
 * - rear window: between the roof's rear edge and the deck, inside the sail panels;
 * - spoiler: the plate standing on the tail above the deck.
 *
 * Renderer-free (plain arrays and RGBA bytes) so the game and the tests share it.
 */
import type { Bounds, Pixels } from './carRepaint'

export const CLEAR_BODY = 0
export const CLEAR_GLASS = 1
export const CLEAR_SPOILER = 2

export type Greenhouse = {
  lo: [number, number, number]
  hi: [number, number, number]
  length: number
  height: number
  halfWidth: number
  zc: number
  binWidth: number
  ytop: Float64Array
  /** The body's top surface: the highest point in each length × width cell (`BINS` × `ZBINS`). */
  surface: Float64Array
  limit: Float64Array
  roofFront: number
  roofRear: number
  hoodY: number
  cowl: number
  deckY: number
}

const BINS = 64
const ZBINS = 24

function faceNormal(pos: ArrayLike<number>, a: number, b: number, c: number): [number, number, number] {
  const ux = pos[b * 3] - pos[a * 3], uy = pos[b * 3 + 1] - pos[a * 3 + 1], uz = pos[b * 3 + 2] - pos[a * 3 + 2]
  const vx = pos[c * 3] - pos[a * 3], vy = pos[c * 3 + 1] - pos[a * 3 + 1], vz = pos[c * 3 + 2] - pos[a * 3 + 2]
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx, l = Math.hypot(nx, ny, nz) || 1
  return [nx / l, ny / l, nz / l]
}

const triangleCount = (pos: ArrayLike<number>, index: ArrayLike<number> | null) => Math.floor((index ? index.length : pos.length / 3) / 3)
const corner = (index: ArrayLike<number> | null, t: number, k: number) => (index ? index[t * 3 + k] : t * 3 + k)

/** Empty profile bins (a coarse mesh has no vertex in them) take the straight line between their filled neighbours. */
function fillGaps(ytop: Float64Array) {
  let prev = -1
  for (let k = 0; k <= BINS; k++) {
    if (k < BINS && !Number.isFinite(ytop[k])) continue
    for (let j = prev + 1; j < k; j++) {
      if (prev < 0) ytop[j] = k < BINS ? ytop[k] : 0
      else if (k >= BINS) ytop[j] = ytop[prev]
      else ytop[j] = ytop[prev] + ((ytop[k] - ytop[prev]) * (j - prev)) / (k - prev)
    }
    prev = k
  }
}

/** The roof, cowl, pillars and deck of a body in the car frame (+x forward, +y up), or null if it has no roof to measure. */
export function measureGreenhouse(pos: ArrayLike<number>, index: ArrayLike<number> | null, b: Bounds): Greenhouse | null {
  const lo = b.min, hi = b.max
  const length = hi[0] - lo[0], height = hi[1] - Math.min(0, lo[1]), halfWidth = (hi[2] - lo[2]) / 2, zc = (hi[2] + lo[2]) / 2
  if (!(length > 0.5 && height > 0.3 && halfWidth > 0.2)) return null
  const binWidth = length / BINS
  const bin = (x: number) => Math.min(BINS - 1, Math.max(0, Math.floor((x - lo[0]) / binWidth)))
  const ytop = new Float64Array(BINS).fill(-Infinity)
  for (let i = 0; i + 2 < pos.length; i += 3) {
    if (Math.abs(pos[i + 2] - zc) > 0.3 * halfWidth) continue
    const k = bin(pos[i])
    if (pos[i + 1] > ytop[k]) ytop[k] = pos[i + 1]
  }
  fillGaps(ytop)
  const xAt = (k: number) => lo[0] + (k + 0.5) * binWidth
  let top = 0
  for (let k = 1; k < BINS; k++) if (ytop[k] > ytop[top]) top = k
  const roofLine = ytop[top] - 0.04 * height
  let front = top, rear = top
  for (let k = 0; k < BINS; k++) if (ytop[k] > roofLine) { front = Math.max(front, k); rear = Math.min(rear, k) }
  const roofFront = xAt(front), roofRear = xAt(rear)
  const profile = (x: number) => {
    const f = (x - lo[0]) / binWidth - 0.5, k = Math.min(BINS - 1, Math.max(0, Math.floor(f))), t = Math.min(1, Math.max(0, f - k))
    return ytop[k] + (ytop[Math.min(BINS - 1, k + 1)] - ytop[k]) * t
  }
  const hoodY = profile(roofFront + 0.6 * (hi[0] - roofFront))
  let cowl = NaN
  for (let k = front; k < BINS; k++) if (ytop[k] < hoodY + 0.04 * height) { cowl = xAt(k); break }
  const limit = new Float64Array(BINS).fill(Infinity)
  const n = triangleCount(pos, index)
  for (let t = 0; t < n; t++) {
    const a = corner(index, t, 0), bb = corner(index, t, 1), c = corner(index, t, 2)
    const x = (pos[a * 3] + pos[bb * 3] + pos[c * 3]) / 3, y = (pos[a * 3 + 1] + pos[bb * 3 + 1] + pos[c * 3 + 1]) / 3
    const z = Math.abs((pos[a * 3 + 2] + pos[bb * 3 + 2] + pos[c * 3 + 2]) / 3 - zc)
    const nrm = faceNormal(pos, a, bb, c)
    if (Math.abs(nrm[2]) > 0.4 && z > 0.25 * halfWidth && y > hoodY && y > profile(x) - 0.2 * height) {
      const k = bin(x)
      if (z < limit[k]) limit[k] = z
    }
  }
  if (Number.isFinite(cowl)) {
    let last = Infinity
    for (let k = front; k <= bin(cowl); k++) {
      if (Number.isFinite(limit[k])) last = limit[k]
      else limit[k] = last
    }
  }
  const surface = new Float64Array(BINS * ZBINS).fill(-Infinity)
  const zbin = (z: number) => Math.min(ZBINS - 1, Math.max(0, Math.floor(((z - zc) / halfWidth + 1) * ZBINS / 2)))
  const cell = Math.min(binWidth, halfWidth * 2 / ZBINS) / 2
  for (let t = 0; t < n; t++) {
    const a = corner(index, t, 0), bb = corner(index, t, 1), c = corner(index, t, 2)
    const span = Math.max(Math.hypot(pos[a * 3] - pos[bb * 3], pos[a * 3 + 2] - pos[bb * 3 + 2]), Math.hypot(pos[a * 3] - pos[c * 3], pos[a * 3 + 2] - pos[c * 3 + 2]), Math.hypot(pos[bb * 3] - pos[c * 3], pos[bb * 3 + 2] - pos[c * 3 + 2]))
    const steps = Math.min(64, Math.max(1, Math.ceil(span / cell)))
    for (let i = 0; i <= steps; i++) for (let j = 0; i + j <= steps; j++) {
      const u = i / steps, w = j / steps, r = 1 - u - w
      const x = r * pos[a * 3] + u * pos[bb * 3] + w * pos[c * 3], y = r * pos[a * 3 + 1] + u * pos[bb * 3 + 1] + w * pos[c * 3 + 1], z = r * pos[a * 3 + 2] + u * pos[bb * 3 + 2] + w * pos[c * 3 + 2]
      const k = bin(x) * ZBINS + zbin(z)
      if (y > surface[k]) surface[k] = y
    }
  }
  let deckY = Infinity
  for (let k = 0; k < BINS; k++) if (xAt(k) > lo[0] + 0.045 * length && xAt(k) < lo[0] + 0.09 * length) deckY = Math.min(deckY, ytop[k])
  if (!Number.isFinite(deckY)) deckY = NaN
  return { lo: [...lo], hi: [...hi], length, height, halfWidth, zc, binWidth, ytop, surface, limit, roofFront, roofRear, hoodY, cowl, deckY }
}

/** 0 body, 1 windshield, 2 spoiler, 3 rear window for a point on the body with face normal `n`. */
export function regionAt(g: Greenhouse, p: [number, number, number], n: [number, number, number]) {
  const { lo, length: L, height: H, halfWidth: hw } = g
  const x = p[0], y = p[1], z = Math.abs(p[2] - g.zc)
  const f = (x - lo[0]) / g.binWidth - 0.5, k = Math.min(BINS - 1, Math.max(0, Math.floor(f))), t = Math.min(1, Math.max(0, f - k))
  const yt = g.ytop[k] + (g.ytop[Math.min(BINS - 1, k + 1)] - g.ytop[k]) * t
  if (Number.isFinite(g.deckY) && x < lo[0] + 0.06 * L && y > g.deckY + 0.01 * H) return 2
  const top = g.surface[Math.min(BINS - 1, Math.max(0, Math.floor((x - lo[0]) / g.binWidth))) * ZBINS + Math.min(ZBINS - 1, Math.max(0, Math.floor(((p[2] - g.zc) / hw + 1) * ZBINS / 2)))]
  if ((Number.isFinite(top) ? y < top - 0.1 * H : y < yt - 0.1 * H) || Math.abs(n[1]) < 0.2) return 0
  const lim = g.limit[Math.min(BINS - 1, Math.max(0, Math.floor((x - lo[0]) / g.binWidth)))]
  if (!Number.isFinite(lim) || z > lim - 0.04 * hw) return 0
  if (Number.isFinite(g.cowl) && x > g.roofFront - 0.02 * L && x < g.cowl + 0.01 * L && y > g.hoodY + 0.01 * H) return 1
  if (x < g.roofRear - 0.01 * L && x > lo[0] + 0.1 * L && Math.abs(n[2]) < 0.35) return 3
  return 0
}

const lum = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b
const wrapUv = (v: number) => (v < 0 || v > 1 ? v - Math.floor(v) : v)

export type ClearMask = {
  /** Per texel: 0 body, 1 glass, 2 spoiler. */
  mask: Uint8Array
  /** Per triangle: bit 1 it covers clear texels, bit 2 it covers body texels. */
  triangles: Uint8Array
  glass: number
  spoiler: number
}

/**
 * Marks the clear texels of a textured body. `positions` are car-frame metres, `bounds` the whole
 * body's, `flipY` the texture's. Null when the body has nothing clear to show.
 */
export function clearMask(o: { texture: Pixels; positions: ArrayLike<number>; uvs: ArrayLike<number>; index: ArrayLike<number> | null; bounds: Bounds; flipY: boolean }): ClearMask | null {
  const g = measureGreenhouse(o.positions, o.index, o.bounds)
  if (!g) return null
  const W = o.texture.width, H = o.texture.height, px = o.texture.data
  const region = new Uint8Array(W * H), owner = new Int32Array(W * H).fill(-1)
  const pos = o.positions, uv = o.uvs, n = triangleCount(pos, o.index)
  const tx = [0, 0, 0], ty = [0, 0, 0], v = [0, 0, 0]
  const p: [number, number, number] = [0, 0, 0]
  for (let t = 0; t < n; t++) {
    for (let k = 0; k < 3; k++) {
      v[k] = corner(o.index, t, k)
      tx[k] = wrapUv(uv[v[k] * 2]) * W - 0.5
      ty[k] = (o.flipY ? 1 - wrapUv(uv[v[k] * 2 + 1]) : wrapUv(uv[v[k] * 2 + 1])) * H - 0.5
    }
    const d = (tx[1] - tx[0]) * (ty[2] - ty[0]) - (tx[2] - tx[0]) * (ty[1] - ty[0])
    if (Math.abs(d) < 1e-9) continue
    const nrm = faceNormal(pos, v[0], v[1], v[2])
    const x0 = Math.max(0, Math.floor(Math.min(tx[0], tx[1], tx[2]))), x1 = Math.min(W - 1, Math.ceil(Math.max(tx[0], tx[1], tx[2])))
    const y0 = Math.max(0, Math.floor(Math.min(ty[0], ty[1], ty[2]))), y1 = Math.min(H - 1, Math.ceil(Math.max(ty[0], ty[1], ty[2])))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const b1 = ((x - tx[0]) * (ty[2] - ty[0]) - (tx[2] - tx[0]) * (y - ty[0])) / d
      const b2 = ((tx[1] - tx[0]) * (y - ty[0]) - (x - tx[0]) * (ty[1] - ty[0])) / d
      const b0 = 1 - b1 - b2
      if (b0 < -1e-4 || b1 < -1e-4 || b2 < -1e-4) continue
      for (let c = 0; c < 3; c++) p[c] = b0 * pos[v[0] * 3 + c] + b1 * pos[v[1] * 3 + c] + b2 * pos[v[2] * 3 + c]
      const i = y * W + x
      region[i] = regionAt(g, p, nrm); owner[i] = t
    }
  }
  const hist = new Float64Array(256)
  let covered = 0
  for (let i = 0; i < W * H; i++) {
    if (owner[i] < 0) continue
    const l = Math.round(lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]))
    if (l >= 14) { hist[l]++; covered++ }
  }
  let ref = 128
  for (let l = 0, acc = 0; l < 256; l++) { acc += hist[l]; if (acc >= covered / 2) { ref = Math.max(24, l); break } }
  const dark = (i: number) => lum(px[i * 4], px[i * 4 + 1], px[i * 4 + 2]) < 0.8 * ref
  let shield = 0, shieldDark = 0
  const triShield = new Uint32Array(n), triDark = new Uint32Array(n)
  for (let i = 0; i < W * H; i++) if (region[i] === 1) { shield++; triShield[owner[i]]++; if (dark(i)) { shieldDark++; triDark[owner[i]]++ } }
  const darkGlass = shieldDark > 0.25 * shield
  const mask = new Uint8Array(W * H)
  for (let i = 0; i < W * H; i++) {
    const r = region[i]
    if (r === 2) mask[i] = CLEAR_SPOILER
    else if (r === 3) mask[i] = CLEAR_GLASS
    else if (r === 1 && (!darkGlass || dark(i) || triDark[owner[i]] * 2 > triShield[owner[i]])) mask[i] = CLEAR_GLASS
  }
  // Clear islands grow a few texels into uncovered space so filtering at UV seams never pulls paint onto the glass.
  for (let pass = 0; pass < 3; pass++) {
    const grow: number[] = []
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x
      if (owner[i] >= 0 || mask[i]) continue
      const m = (x > 0 && mask[i - 1]) || (x < W - 1 && mask[i + 1]) || (y > 0 && mask[i - W]) || (y < H - 1 && mask[i + W]) || 0
      if (m) grow.push(i, m)
    }
    for (let k = 0; k < grow.length; k += 2) mask[grow[k]] = grow[k + 1]
  }
  const triangles = new Uint8Array(n)
  let glass = 0, spoiler = 0
  for (let i = 0; i < W * H; i++) {
    if (mask[i] === CLEAR_GLASS) glass++
    else if (mask[i] === CLEAR_SPOILER) spoiler++
    if (owner[i] >= 0) triangles[owner[i]] |= mask[i] ? 1 : 2
  }
  if (!glass && !spoiler) return null
  return { mask, triangles, glass, spoiler }
}

/**
 * Triangles (by number) among `[first, first + count)` of a hand-modelled body that make up the rear
 * spoiler, judged at each triangle's centre. For bodies whose spoiler shares the paint material.
 */
export function spoilerTriangles(pos: ArrayLike<number>, index: ArrayLike<number> | null, bounds: Bounds, first: number, count: number) {
  const g = measureGreenhouse(pos, index, bounds)
  const out: number[] = []
  if (!g) return out
  for (let t = first; t < first + count; t++) {
    const a = corner(index, t, 0), b = corner(index, t, 1), c = corner(index, t, 2)
    const p: [number, number, number] = [0, 1, 2].map((k) => (pos[a * 3 + k] + pos[b * 3 + k] + pos[c * 3 + k]) / 3) as [number, number, number]
    if (regionAt(g, p, faceNormal(pos, a, b, c)) === CLEAR_SPOILER) out.push(t)
  }
  return out
}

/** Clear-part looks: lightly smoked windshield and rear glass, nearly clear Lexan spoiler (RGBA, 0–255). */
export const CLEAR_LOOK: Record<number, [number, number, number, number]> = {
  [CLEAR_GLASS]: [60, 74, 84, 96],
  [CLEAR_SPOILER]: [232, 238, 242, 52],
}

/** The RGBA texture the clear parts are drawn with: tinted where clear, fully transparent elsewhere. */
export function clearPixels(m: ClearMask, width: number, height: number) {
  const out = new Uint8ClampedArray(width * height * 4)
  for (let i = 0; i < width * height; i++) {
    const look = CLEAR_LOOK[m.mask[i]]
    if (!look) continue
    out[i * 4] = look[0]; out[i * 4 + 1] = look[1]; out[i * 4 + 2] = look[2]; out[i * 4 + 3] = look[3]
  }
  return out
}

/** Cuts the clear texels out of a body texture (alpha 0) so the painted body leaves holes where the glass sits. */
export function cutClear(px: Uint8ClampedArray, m: ClearMask) {
  for (let i = 0; i < m.mask.length; i++) if (m.mask[i]) px[i * 4 + 3] = 0
}

/**
 * Reorders a triangle list so the body and the clear parts can be drawn as two overlapping groups:
 * body-only triangles, then triangles with both, then clear-only ones. Returns the new index and the
 * two ranges (in index entries).
 */
export function clearGroups(index: ArrayLike<number> | null, triangles: Uint8Array) {
  const n = triangles.length
  const order: number[] = []
  for (const want of [2, 3, 1]) for (let t = 0; t < n; t++) if ((triangles[t] || 2) === want) order.push(t)
  const out = new Uint32Array(order.length * 3)
  order.forEach((t, j) => { for (let k = 0; k < 3; k++) out[j * 3 + k] = index ? index[t * 3 + k] : t * 3 + k })
  let bodyEnd = 0, clearStart = 0
  for (let j = 0; j < order.length; j++) {
    const f = triangles[order[j]] || 2
    if (f & 2) bodyEnd = j + 1
    if (!(f & 1)) clearStart = j + 1
  }
  return { index: out, body: { start: 0, count: bodyEnd * 3 }, clear: { start: clearStart * 3, count: (order.length - clearStart) * 3 } }
}

const MIRROR_CELL = 0.05
const MIRROR_SIDE = 0.2
const MIRROR_DEPTH = 0.12

function insideXY(px: number, py: number, p: number[]): number | null {
  const ax = p[0], ay = p[1], bx = p[3], by = p[4], cx = p[6], cy = p[7]
  const d = (bx - ax) * (cy - ay) - (cx - ax) * (by - ay)
  if (Math.abs(d) < 1e-12) return null
  const u = ((bx - px) * (cy - py) - (cx - px) * (by - py)) / d, v = ((cx - px) * (ay - py) - (ax - px) * (cy - py)) / d, w = 1 - u - v
  if (u < -1e-6 || v < -1e-6 || w < -1e-6) return null
  return u * p[2] + v * p[5] + w * p[8]
}

/**
 * Paint triangles whose mirror image across the car's centre plane is glass: the outermost surface on the
 * other side at the same length and height is glass about as far out. A body decimated one side at a time
 * can lose part of a window to the paint around it; these are the triangles that put it back.
 * `material` holds each triangle's material; the answer lists triangles in `[first, first + count)` whose centre lies in `region`.
 */
export function mirroredGlass(pos: ArrayLike<number>, index: ArrayLike<number> | null, material: ArrayLike<number>, paint: number, glass: number, first: number, count: number, region?: { min: [number, number, number]; max: [number, number, number] }) {
  const n = triangleCount(pos, index), cells = new Map<string, number[]>(), tri: number[][] = new Array(n)
  for (let t = 0; t < n; t++) {
    const p: number[] = []
    for (let k = 0; k < 3; k++) { const v = corner(index, t, k); p.push(pos[v * 3], pos[v * 3 + 1], pos[v * 3 + 2]) }
    tri[t] = p
    if (Math.abs(p[2] + p[5] + p[8]) / 3 < MIRROR_SIDE) continue
    const lx = Math.min(p[0], p[3], p[6]), hx = Math.max(p[0], p[3], p[6]), ly = Math.min(p[1], p[4], p[7]), hy = Math.max(p[1], p[4], p[7])
    if (region && (hx < region.min[0] || lx > region.max[0] || hy < region.min[1] || ly > region.max[1])) continue
    const x0 = Math.floor(lx / MIRROR_CELL), x1 = Math.floor(hx / MIRROR_CELL)
    const y0 = Math.floor(ly / MIRROR_CELL), y1 = Math.floor(hy / MIRROR_CELL)
    for (let i = x0; i <= x1; i++) for (let j = y0; j <= y1; j++) {
      const key = i + ',' + j, list = cells.get(key)
      if (list) list.push(t); else cells.set(key, [t])
    }
  }
  const out: number[] = []
  for (let t = first; t < first + count; t++) {
    if (material[t] !== paint) continue
    const p = tri[t], x = (p[0] + p[3] + p[6]) / 3, y = (p[1] + p[4] + p[7]) / 3, z = (p[2] + p[5] + p[8]) / 3
    if (Math.abs(z) < MIRROR_SIDE) continue
    if (region && (x < region.min[0] || x > region.max[0] || y < region.min[1] || y > region.max[1] || z < region.min[2] || z > region.max[2])) continue
    const side = -Math.sign(z), list = cells.get(Math.floor(x / MIRROR_CELL) + ',' + Math.floor(y / MIRROR_CELL))
    if (!list) continue
    let best = -Infinity, bestMat = -1
    for (const o of list) {
      const q = tri[o]
      if ((q[2] + q[5] + q[8]) * side <= 0) continue
      const d = insideXY(x, y, q)
      if (d !== null && d * side > best) { best = d * side; bestMat = material[o] }
    }
    if (bestMat === glass && Math.abs(best - Math.abs(z)) < MIRROR_DEPTH) out.push(t)
  }
  return out
}
