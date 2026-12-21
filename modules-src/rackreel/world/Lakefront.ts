import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { EngineContext } from '../core/EngineSetup'
import type { Terrain } from './Terrain'
import type { Cabin } from './Cabin'
import { hash } from './FoliagePlacement'

const tau = Math.PI * 2
const v = (x: number, y: number, z: number) => new Vector3(x, y, z)
const up = v(0, 1, 0)

/** Static vertex colours, with a shared index buffer per patch. No per-object scene nodes. */
class Batch {
  private pos: number[] = []
  private rgb: number[] = []
  private idx: number[] = []

  point(p: Vector3, color: number, gain = 1): number {
    this.pos.push(p.x, p.y, p.z)
    this.rgb.push(((color >> 16) & 255) * gain / 255, ((color >> 8) & 255) * gain / 255, (color & 255) * gain / 255, 1)
    return this.pos.length / 3 - 1
  }

  tri(a: number, b: number, c: number): void { this.idx.push(a, b, c) }

  pole(a: Vector3, b: Vector3, radius: number, color: number, end = radius, sides = 7): void {
    const axis = b.subtract(a).normalize()
    const u = Vector3.Cross(axis, Math.abs(axis.y) < 0.95 ? up : v(1, 0, 0)).normalize()
    const w = Vector3.Cross(axis, u)
    const start = this.pos.length / 3
    for (let i = 0; i < sides; i++) {
      const angle = i * tau / sides
      const d = u.scale(Math.cos(angle)).add(w.scale(Math.sin(angle)))
      const shade = 0.9 + 0.1 * Math.cos(angle * 3)
      this.point(a.add(d.scale(radius)), color, 0.86 * shade)
      this.point(b.add(d.scale(end)), color, shade)
      const j = start + 2 * i
      const k = start + 2 * ((i + 1) % sides)
      this.tri(j, j + 1, k)
      this.tri(k, j + 1, k + 1)
      if (i > 0 && i < sides - 1) {
        this.tri(start, j, k)
        this.tri(start + 1, k + 1, j + 1)
      }
    }
  }

  stone(p: Vector3, r: number, seed: number, color: number): void {
    const angle = hash(seed, 0, 33) * tau
    const height = r * (0.42 + hash(seed, 1, 43) * 0.55)
    const width = 0.57 + hash(seed, 2, 22) * 0.41
    const top = this.point(p.add(v(r * 0.12, height, -r * 0.13)), color, 1.1)
    for (let i = 0; i < 7; i++) {
      const a = i * tau / 7
      const x = r * Math.cos(a)
      const z = r * width * Math.sin(a)
      const offset = v(x * Math.cos(angle) - z * Math.sin(angle), 0, z * Math.cos(angle) + x * Math.sin(angle))
      const noise = hash(seed, i, 17)
      const j = this.point(p.add(offset.scale(0.82 + noise * 0.26)).add(v(0, -height * 0.45, 0)), color, 0.44)
      this.point(p.add(offset.scale(0.62 + noise * 0.32)).add(v(0, height * (0.4 + 0.42 * noise), 0)), color, 0.71 + noise * 0.39)
      const k = i === 6 ? top + 1 : j + 2
      this.tri(j, k, j + 1)
      this.tri(k, k + 1, j + 1)
      this.tri(j + 1, k + 1, top)
    }
  }

  /** Folded leaves with a central vein, a tapered end and a darker base. */
  blade(p: Vector3, a: number, height: number, width: number, bend: number, color: number): void {
    const d = v(Math.sin(a), 0, Math.cos(a))
    const side = v(d.z * width, 0, -d.x * width)
    const mid = p.add(d.scale(bend * 0.32)).add(v(0, height * 0.64, 0))
    const base = this.point(p, color, 0.38)
    const left = this.point(mid.subtract(side), color, 0.78)
    const right = this.point(mid.add(side), color, 0.9)
    const vein = this.point(mid.add(v(0, width * 0.6, 0)), color, 1.17)
    const tip = this.point(p.add(d.scale(bend)).add(v(0, height, 0)), color, 1.06)
    this.tri(base, left, vein)
    this.tri(base, vein, right)
    this.tri(left, tip, vein)
    this.tri(vein, tip, right)
  }

  mount(ctx: EngineContext, name: string, range: number, parent?: TransformNode): Mesh {
    const data = new VertexData()
    data.positions = new Float32Array(this.pos)
    data.colors = new Float32Array(this.rgb)
    data.indices = this.pos.length / 3 > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx)
    data.normals = new Float32Array(this.pos.length)
    VertexData.ComputeNormals(data.positions, data.indices, data.normals)
    const mesh = new Mesh(name, ctx.scene)
    data.applyToMesh(mesh, false)
    const mat = new StandardMaterial(name + '-mat', ctx.scene)
    mat.backFaceCulling = false
    mat.twoSidedLighting = true
    mat.specularColor.set(0, 0, 0)
    mat.ambientColor.set(0.48, 0.5, 0.49)
    mesh.material = mat
    mesh.receiveShadows = true
    mesh.isPickable = false
    if (parent) {
      mesh.parent = parent
      ctx.registerDynamic(mesh)
    } else mesh.freezeWorldMatrix()
    mesh.addLODLevel(range, null)
    return mesh
  }
}

/** Find the actual flooded edge on transects parallel to the pier. */
function shore(ctx: EngineContext, terrain: Terrain, dock: Mesh, length: number): Mesh[] {
  const forward = v(Math.sin(dock.rotation.y), 0, Math.cos(dock.rotation.y))
  const across = v(forward.z, 0, -forward.x)
  const origin = dock.position.subtract(forward.scale(length / 2))
  const at = (x: number, z: number) => {
    const p = origin.add(across.scale(x)).add(forward.scale(z))
    p.y = terrain.heightAt(p.x, p.z)
    return p
  }
  const patches: Mesh[] = []
  const palette = [0x918679, 0x736b60, 0x615f57, 0x8c7961, 0x777876, 0xa09684]
  for (let patch = -3; patch < 3; patch++) {
    const batch = new Batch()
    for (let i = 0; i < 80; i++) {
      const seed = patch * 80 + i
      const rnd = (salt: number) => hash(seed, 10, salt)
      const x = (seed + rnd(1)) * 0.25
      if (Math.abs(x) < 1.18) continue
      let lo = -22, hi = 30
      if (at(x, lo).y < 0 || at(x, hi).y > 0) continue
      for (let j = 0; j < 10; j++) {
        const m = (lo + hi) / 2
        if (at(x, m).y > 0) lo = m
        else hi = m
      }
      const bed = Math.sin(x * 0.83) + Math.cos(x * 0.36)
      const size = 0.05 + rnd(2) ** 3 * (bed > 0 ? 0.55 : 0.18)
      const p = at(x, hi + rnd(3) * 2.6 - 1.6)
      if (p.y > -0.26) batch.stone(p, size, seed, palette[Math.floor(rnd(4) * palette.length)])
      const q = at(x, lo - rnd(5) * 1.8)
      if (bed > -0.7 || rnd(6) < 0.18) {
        for (let j = 0; j < 10; j++) {
          batch.blade(q, j * 2.4 + x, 0.17 + rnd(20 + j) * 0.62, 0.023, 0.12 + rnd(40 + j) * 0.34, j % 3 ? 0x808339 : 0xb19b50)
        }
        if (bed > 0.7 && rnd(7) > 0.48) {
          const head = q.add(v(0.08 * Math.sin(x), 0.81 + rnd(8) * 0.55, 0.06))
          batch.pole(q, head, 0.012, 0x797733, 0.006, 4)
          batch.pole(head, head.add(v(0.009, 0.18, 0.01)), 0.027, 0x62351b, 0.022)
        }
      }
      if (bed < -0.35 && Math.abs(x) > 5) {
        const pad = at(x, hi + 0.4 + rnd(9) * 3.4)
        if (pad.y < -0.04 && pad.y > -1.6) {
          pad.y = 0.018 + rnd(10) * 0.015
          const center = batch.point(pad, 0x42501c)
          const r = 0.08 + rnd(11) * 0.13
          for (let j = 0; j <= 12; j++) {
            const a = x + j * 0.48
            const k = batch.point(pad.add(v(Math.cos(a) * r, 0.01, Math.sin(a) * r * 0.86)), j % 2 ? 0x7c8c3d : 0x607936)
            if (j) batch.tri(center, k - 1, k)
          }
          if (rnd(12) > 0.85) for (let j = 0; j < 8; j++) batch.blade(pad, j * 0.785, 0.05, 0.026, 0.076, 0xffedcf)
        }
      }
    }
    patches.push(batch.mount(ctx, 'bank-' + patch, 88))
  }
  return patches
}

function pier(ctx: EngineContext, dock: Mesh, length: number): Mesh {
  const batch = new Batch()
  const end = length / 2
  for (const s of [-1, 1]) {
    const x = s * 0.77
    batch.pole(v(x, 0.45, -end), v(x, 0.45, end), 0.087, 0x684632, 0.087, 4)
    for (let i = 0; i < Math.floor(length / 0.3); i++) {
      const z = -end + i * 0.3 + 0.15
      batch.pole(v(x, 0.569, z), v(x, 0.588, z), 0.017, 0x483f33, 0.017, 6)
    }
    for (let i = 0; i <= Math.floor(length / 2.4); i++) {
      const z = -end + i * 2.4
      batch.pole(v(s * 0.9, 0.748, z), v(s * 0.9, 0.797, z), 0.123, 0x4b5050, 0.086, 8)
      if (i % 2 === 0 && i > 0) {
        for (const dz of [-0.06, 0.06]) batch.pole(v(x, 0.58, z + dz), v(x, 0.66, z + dz), 0.022, 0x555953)
        batch.pole(v(x, 0.66, z - 0.15), v(x, 0.66, z + 0.15), 0.022, 0xa7a7a0)
      }
      if (s === -1 && i >= 5) {
        const knot = v(-0.91, 0.7, z)
        const top = v(-1.076, 0.55, z)
        batch.pole(knot, top, 0.013, 0xb49d70)
        batch.pole(top, v(-1.076, 0.48, z), 0.04, 0x223349, 0.09)
        batch.pole(v(-1.076, 0.48, z), v(-1.076, 0.14, z), 0.09, 0xe0dbcb, 0.09, 12)
        batch.pole(v(-1.076, 0.14, z), v(-1.076, 0.08, z), 0.09, 0x223349, 0.044)
      }
    }
  }
  // A single continuous coil of weathered line, clear of the walking lane.
  let last = v(0.61, 0.6, end - 1.1)
  for (let i = 1; i <= 96; i++) {
    const a = i * tau / 16
    const r = 0.035 + i * 0.00165
    const next = v(0.58 + r * Math.cos(a), 0.602, end - 1.1 + r * 1.35 * Math.sin(a))
    batch.pole(last, next, 0.012, i % 2 ? 0xb49b72 : 0xbfa77d, 0.012, 5)
    last = next
  }
  return batch.mount(ctx, 'pier-hardware', 59, dock)
}

function rigging(ctx: EngineContext, boat: TransformNode): Mesh {
  const b = new Batch()
  for (const side of [-1, 1]) {
    const x = 1.01 * side
    for (let i = 0; i < 3; i++) {
      const z = -2.32 + i * 0.55
      b.pole(v(x, 0.68, z), v(x, 0.81, z), 0.018, 0x999e9f)
    }
    b.pole(v(x, 0.81, -2.32), v(x, 0.81, -1.22), 0.019, 0xb9bcba)
    for (const z of [-2.51, -0.65, 0.66]) {
      b.pole(v(x, 0.7, z), v(x, 0.73, z), 0.052, 0x777d7d, 0.052, 12)
      b.pole(v(x, 0.73, z), v(x, 0.734, z), 0.041, 0x191c21, 0.041, 12)
    }
    // Stitched seat piping and curved grab handles behind the consoles.
    for (const dx of [-0.16, 0.16]) {
      const sx = side * 0.55 + dx
      b.pole(v(sx, 0.68, -1.13), v(sx, 1.03, -1.195), 0.01, 0x671d1d)
      b.pole(v(sx, 0.68, -1.01), v(sx, 0.66, -0.76), 0.009, 0x671d1d)
    }
    const mid = side * 0.55
    for (const dx of [-0.12, 0.12]) b.pole(v(mid + dx, 0.83, -1.22), v(mid + dx, 0.925, -1.29), 0.012, 0x666c70)
    b.pole(v(mid - 0.12, 0.925, -1.29), v(mid + 0.12, 0.925, -1.29), 0.017, 0x28292a)
  }
  // Two stowed spinning rods with cork handles, reels and tapered blanks.
  for (let i = 0; i < 2; i++) {
    const x = -0.54 + i * 0.16
    const butt = v(x, 0.74, 0.56)
    const grip = v(x, 0.75, 0.93)
    const tip = v(x * 0.46, 0.81, 2.36)
    b.pole(butt, grip, 0.022, 0xbe9251, 0.018)
    b.pole(grip, tip, 0.012, 0x192221, 0.003)
    b.pole(v(x, 0.74, 0.78), v(x, 0.81, 0.78), 0.013, 0x25272a)
    b.pole(v(x, 0.81, 0.74), v(x, 0.81, 0.82), 0.044, 0xaaa79a)
    b.pole(v(x, 0.81, 0.814), v(x, 0.81, 0.831), 0.047, 0x94662d)
    for (let j = 1; j <= 5; j++) {
      const guide = Vector3.Lerp(grip, tip, j / 5)
      b.pole(guide, guide.add(v(0, 0.022, 0)), 0.006, 0xa6a6a3)
    }
  }
  return b.mount(ctx, 'boat-rigging', 48, boat)
}

function clearing(ctx: EngineContext, terrain: Terrain, cabin: Cabin): Mesh {
  const b = new Batch()
  const ground = (x: number, z: number) => {
    const p = cabin.toWorld(v(x, 0, z))
    p.y = terrain.heightAt(p.x, p.z)
    return p
  }
  // A stack of cut birch beside the porch. Bark, end grain and heartwood.
  const pile = ground(5.25, 3.6)
  for (let layer = 0; layer < 5; layer++) for (let log = 0; log < 7 - layer; log++) {
    const offset = (log + layer * 0.5) * 0.211
    const p = ground(4.65 + offset, 3.6)
    p.y = pile.y + 0.1 + layer * 0.178
    const dir = v(Math.sin(cabin.heading), 0, Math.cos(cabin.heading))
    const end = p.add(dir.scale(0.42 + 0.12 * hash(layer, log, 8)))
    b.pole(p.subtract(dir.scale(0.42)), end, 0.104, log % 3 ? 0x645344 : 0xa4977d, 0.105, 10)
    b.pole(end, end.add(dir.scale(0.007)), 0.093, 0xc79b60, 0.094, 10)
    b.pole(end.add(dir.scale(0.007)), end.add(dir.scale(0.01)), 0.054, 0xab7745)
  }
  for (let i = 0; i < 780; i++) {
    const x = (hash(i, 0, 1) - 0.5) * 34, z = hash(i, 0, 2) * 23
    if (Math.abs(x) < 4.4 && z < 5.7) continue
    const p = ground(x, z)
    if (p.y < 0.35) continue
    const angle = hash(i, 0, 3) * tau
    if (Math.abs(x) < 1.28 || i % 3) {
      b.blade(p.add(v(0, 0.019, 0)), angle, 0.022, 0.055, 0.143, [0xaf581d, 0x866129, 0xbd852d, 0x883824][i % 4])
    } else {
      for (let j = 0; j < 7; j++) b.blade(p, angle + j * 2.4, 0.11 + hash(i, j, 4) * 0.29, 0.061, 0.19 + hash(i, j, 5) * 0.24, j % 2 ? 0x667533 : 0x818d3e)
      if (i % 4 === 0) {
        const tip = p.add(v(0.08, 0.54 + hash(i, 1, 9) * 0.24, 0.05))
        b.pole(p, tip, 0.007, 0x60662b, 0.004, 4)
        for (let j = 0; j < 7; j++) b.blade(tip, j * 0.9, 0.06, 0.023, 0.075, 0xe1a032)
      }
    }
  }
  return b.mount(ctx, 'forest-floor', 66)
}

export function dressLakefront(ctx: EngineContext, terrain: Terrain, cabin: Cabin, dock: Mesh, length: number, boat: TransformNode): Mesh[] {
  return [...shore(ctx, terrain, dock, length), pier(ctx, dock, length), rigging(ctx, boat), clearing(ctx, terrain, cabin)]
}
