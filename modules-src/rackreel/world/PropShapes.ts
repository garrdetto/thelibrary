/** Small hand-shaped things (camp gear, fittings) as one vertex-colored mesh: rounded boxes, turned shapes and bent wire. */
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'

export type Point = readonly [number, number, number]
export type Tint = readonly [number, number, number]

export class PropShape {
  private readonly positions: number[] = []
  private readonly normals: number[] = []
  private readonly colors: number[] = []
  private readonly indices: number[] = []

  private vertex(p: Point, n: Point, c: Tint): number {
    this.positions.push(p[0], p[1], p[2])
    this.normals.push(n[0], n[1], n[2])
    this.colors.push(c[0], c[1], c[2], 1)
    return this.positions.length / 3 - 1
  }

  private quad(a: number, b: number, c: number, d: number): void { this.indices.push(a, b, c, a, c, d) }

  /** A box with rounded edges, `size` over all, centered on `at`; `taper` narrows its foot. */
  box(at: Point, size: Point, round: number, color: Tint, taper = 0): this {
    const steps = 4
    const half = size.map((s) => s / 2 - round) as [number, number, number]
    for (let axis = 0; axis < 3; axis++) for (const way of [-1, 1]) {
      const u = (axis + 1) % 3, v = (axis + 2) % 3
      const line = (k: number): number[] => {
        const list: number[] = []
        for (let i = 0; i <= steps; i++) list.push(-1 + i / steps)
        return [...list.map((t) => -half[k] + t * round), ...list.map((t) => half[k] + (t + 1) * round)]
      }
      const us = line(u), vs = line(v)
      const first = this.positions.length / 3
      for (const a of us) for (const b of vs) {
        const n: [number, number, number] = [0, 0, 0]
        const over = (value: number, k: number) => (Math.abs(value) > half[k] ? (value - Math.sign(value) * half[k]) / round : 0)
        const x = Math.tan(over(a, u) * Math.PI / 4), y = Math.tan(over(b, v) * Math.PI / 4)
        const l = Math.hypot(1, x, y)
        n[axis] = way / l; n[u] = x / l; n[v] = y / l
        const p: [number, number, number] = [0, 0, 0]
        p[axis] = way * half[axis] + n[axis] * round
        p[u] = Math.max(-half[u], Math.min(half[u], a)) + n[u] * round
        p[v] = Math.max(-half[v], Math.min(half[v], b)) + n[v] * round
        const pinch = 1 - taper * (0.5 - p[1] / size[1])
        this.vertex([at[0] + p[0] * pinch, at[1] + p[1], at[2] + p[2] * pinch], n, color)
      }
      const row = vs.length
      for (let i = 0; i < us.length - 1; i++) for (let j = 0; j < row - 1; j++) {
        const a = first + i * row + j, b = a + row
        if (way > 0) this.quad(a, a + 1, b + 1, b)
        else this.quad(a, b, b + 1, a + 1)
      }
    }
    return this
  }

  /** Turns a profile of [radius, height] pairs about the upright through `at`. Repeat a pair for a hard edge. */
  turned(at: Point, profile: readonly (readonly [number, number])[], color: Tint | ((height: number) => Tint), sides = 28): this {
    for (let k = 0; k < profile.length - 1; k++) {
      const [r0, y0] = profile[k], [r1, y1] = profile[k + 1]
      if (Math.abs(r0 - r1) + Math.abs(y0 - y1) < 1e-6) continue
      const slope = (a: number, b: number): [number, number] => {
        const [ra, ya] = profile[Math.max(0, a)], [rb, yb] = profile[Math.min(profile.length - 1, b)]
        const l = Math.hypot(rb - ra, yb - ya) || 1
        return [(yb - ya) / l, -(rb - ra) / l]
      }
      const hard = (i: number) => i <= 0 || i >= profile.length - 1 || (profile[i - 1][0] === profile[i][0] && profile[i - 1][1] === profile[i][1]) || (profile[i + 1][0] === profile[i][0] && profile[i + 1][1] === profile[i][1])
      const n0 = hard(k) ? slope(k, k + 1) : slope(k - 1, k + 1), n1 = hard(k + 1) ? slope(k, k + 1) : slope(k, k + 2)
      const first = this.positions.length / 3
      for (let s = 0; s <= sides; s++) {
        const t = s / sides * Math.PI * 2, c = Math.cos(t), z = Math.sin(t)
        this.vertex([at[0] + c * r0, at[1] + y0, at[2] + z * r0], [c * n0[0], n0[1], z * n0[0]], typeof color === 'function' ? color(y0) : color)
        this.vertex([at[0] + c * r1, at[1] + y1, at[2] + z * r1], [c * n1[0], n1[1], z * n1[0]], typeof color === 'function' ? color(y1) : color)
      }
      for (let s = 0; s < sides; s++) { const a = first + s * 2; this.quad(a, a + 1, a + 3, a + 2) }
    }
    return this
  }

  /** Round wire or tube through `points`. */
  wire(points: readonly Point[], radius: number, color: Tint, sides = 8): this {
    const first = this.positions.length / 3
    let up: [number, number, number] = [0.31, 0.87, 0.38]
    points.forEach((p, i) => {
      const a = points[Math.max(0, i - 1)], b = points[Math.min(points.length - 1, i + 1)]
      const d = [b[0] - a[0], b[1] - a[1], b[2] - a[2]], l = Math.hypot(d[0], d[1], d[2]) || 1
      for (let k = 0; k < 3; k++) d[k] /= l
      const lean = up[0] * d[0] + up[1] * d[1] + up[2] * d[2]
      const u = [up[0] - d[0] * lean, up[1] - d[1] * lean, up[2] - d[2] * lean], ul = Math.hypot(u[0], u[1], u[2]) || 1
      up = [u[0] / ul, u[1] / ul, u[2] / ul]
      const w = [d[1] * up[2] - d[2] * up[1], d[2] * up[0] - d[0] * up[2], d[0] * up[1] - d[1] * up[0]]
      for (let s = 0; s <= sides; s++) {
        const t = s / sides * Math.PI * 2, c = Math.cos(t), z = Math.sin(t)
        const n: Point = [up[0] * c + w[0] * z, up[1] * c + w[1] * z, up[2] * c + w[2] * z]
        this.vertex([p[0] + n[0] * radius, p[1] + n[1] * radius, p[2] + n[2] * radius], n, color)
      }
    })
    const row = sides + 1
    for (let i = 0; i < points.length - 1; i++) for (let s = 0; s < sides; s++) {
      const a = first + i * row + s, b = a + row
      this.quad(a, b, b + 1, a + 1)
    }
    return this
  }

  mesh(name: string, scene: Scene): Mesh {
    const data = new VertexData()
    data.positions = new Float32Array(this.positions)
    data.normals = new Float32Array(this.normals)
    data.colors = new Float32Array(this.colors)
    // Every face turns to agree with its own normals, so callers never think about winding.
    const p = this.positions, n = this.normals, index = this.indices
    for (let t = 0; t < index.length; t += 3) {
      const [a, b, c] = [index[t] * 3, index[t + 1] * 3, index[t + 2] * 3]
      const u = [p[b] - p[a], p[b + 1] - p[a + 1], p[b + 2] - p[a + 2]], v = [p[c] - p[a], p[c + 1] - p[a + 1], p[c + 2] - p[a + 2]]
      const f = [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]]
      const facing = f[0] * (n[a] + n[b] + n[c]) + f[1] * (n[a + 1] + n[b + 1] + n[c + 1]) + f[2] * (n[a + 2] + n[b + 2] + n[c + 2])
      if (facing > 0) { const keep = index[t + 1]; index[t + 1] = index[t + 2]; index[t + 2] = keep }
    }
    data.indices = this.positions.length / 3 > 65535 ? new Uint32Array(index) : new Uint16Array(index)
    const mesh = new Mesh(name, scene)
    data.applyToMesh(mesh, false)
    mesh.isPickable = false
    mesh.receiveShadows = true
    return mesh
  }
}

const arc = (count: number, at: (t: number) => Point): Point[] => Array.from({ length: count + 1 }, (_, i) => at(i / count))

/** Wild Man's cooler, 62 x 47 x 40 cm, its foot at the origin. */
export function coolerShape(): PropShape {
  const white: Tint = [0.8, 0.8, 0.76], lid: Tint = [0.2, 0.33, 0.47], dark: Tint = [0.2, 0.2, 0.21]
  const s = new PropShape()
  s.box([0, 0.205, 0], [0.62, 0.4, 0.4], 0.028, white, 0.07)
  s.box([0, 0.392, 0], [0.632, 0.03, 0.412], 0.012, [0.7, 0.7, 0.67])
  s.box([0, 0.438, 0], [0.645, 0.064, 0.425], 0.024, lid).box([0, 0.468, 0], [0.5, 0.014, 0.29], 0.006, [0.17, 0.29, 0.42])
  s.box([0, 0.4, 0.214], [0.075, 0.07, 0.016], 0.006, dark).box([0.21, 0.07, 0.196], [0.034, 0.034, 0.03], 0.01, dark)
  for (const x of [-0.2, 0.2]) s.box([x, 0.41, -0.212], [0.07, 0.05, 0.014], 0.005, dark)
  for (const x of [-1, 1]) {
    s.box([x * 0.312, 0.3, 0], [0.02, 0.05, 0.2], 0.008, dark)
    s.wire([[x * 0.318, 0.3, -0.09], [x * 0.334, 0.25, -0.088], [x * 0.338, 0.215, -0.07], [x * 0.338, 0.21, 0], [x * 0.338, 0.215, 0.07], [x * 0.334, 0.25, 0.088], [x * 0.318, 0.3, 0.09]], 0.009, dark)
    for (const z of [-0.14, 0.14]) s.box([x * 0.23, 0.008, z], [0.05, 0.016, 0.05], 0.005, dark)
  }
  return s
}

/** A five-gallon bucket with ribs and a wire bail laid to one side. */
export function bucketShape(): PropShape {
  const body: Tint = [0.72, 0.34, 0.13], shade: Tint = [0.38, 0.17, 0.07]
  const s = new PropShape()
  s.turned([0, 0, 0], [[0, 0.004], [0.125, 0.004], [0.13, 0], [0.133, 0.01], [0.143, 0.25], [0.143, 0.25], [0.156, 0.254], [0.156, 0.262], [0.145, 0.266], [0.146, 0.29], [0.158, 0.294], [0.158, 0.302], [0.147, 0.306], [0.148, 0.35], [0.156, 0.354], [0.158, 0.366], [0.153, 0.372], [0.145, 0.366]], body)
  s.turned([0, 0, 0], [[0.145, 0.366], [0.143, 0.34], [0.128, 0.02], [0.128, 0.02], [0, 0.02]], (y) => (y > 0.3 ? body : shade))
  s.wire(arc(16, (t) => { const a = t * Math.PI; return [0.162 * Math.cos(a), 0.318 - 0.02 * Math.sin(a), 0.172 * Math.sin(a)] }), 0.0028, [0.62, 0.62, 0.6], 6)
  s.wire(arc(4, (t) => { const a = (0.42 + t * 0.16) * Math.PI; return [0.162 * Math.cos(a), 0.318 - 0.02 * Math.sin(a), 0.172 * Math.sin(a)] }), 0.0095, [0.16, 0.16, 0.16])
  for (const x of [-1, 1]) s.box([x * 0.158, 0.318, 0], [0.018, 0.036, 0.036], 0.006, body)
  return s
}

/** A gas camp lantern's metalwork; its glowing globe is `globeShape`. */
export function lanternShape(): PropShape {
  const paint: Tint = [0.13, 0.27, 0.17], metal: Tint = [0.58, 0.58, 0.56]
  const s = new PropShape()
  s.turned([0, 0, 0], [[0, 0], [0.07, 0], [0.076, 0.006], [0.08, 0.02], [0.08, 0.055], [0.07, 0.078], [0.045, 0.088], [0.045, 0.088], [0.045, 0.104], [0.056, 0.108], [0.056, 0.116], [0, 0.116]], paint)
  s.turned([0, 0, 0], [[0.052, 0.226], [0.086, 0.232], [0.088, 0.238], [0.07, 0.256], [0.05, 0.264], [0.05, 0.264], [0.046, 0.282], [0.03, 0.292], [0, 0.294]], paint)
  s.turned([0, 0, 0], [[0.086, 0.231], [0.052, 0.226], [0, 0.224]], [0.4, 0.4, 0.38])
  for (let k = 0; k < 6; k++) {
    const a = k * Math.PI / 3, c = Math.cos(a) * 0.056, z = Math.sin(a) * 0.056
    s.wire([[c, 0.112, z], [c * 1.04, 0.17, z * 1.04], [c, 0.23, z]], 0.0018, metal, 6)
  }
  s.wire(arc(18, (t) => { const a = t * Math.PI; return [0.088 * Math.cos(a), 0.2 + 0.15 * Math.sin(a), 0] }), 0.0024, metal, 6)
  s.wire([[0.08, 0.04, 0], [0.1, 0.042, 0], [0.1, 0.042, 0]], 0.004, metal).turned([0, 0, 0], [[0, 0.106], [0.012, 0.106], [0.012, 0.13], [0, 0.134]], metal, 12)
  return s
}

export function globeShape(): PropShape {
  return new PropShape().turned([0, 0, 0], [[0.044, 0.116], [0.05, 0.14], [0.052, 0.17], [0.05, 0.2], [0.044, 0.226]], [1, 0.86, 0.6], 20)
}
