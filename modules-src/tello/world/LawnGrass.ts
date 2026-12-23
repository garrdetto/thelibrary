/**
 * Mown lawns up close: real blades standing on the turf within a few steps of the player, and fallen leaves lying on
 * grass, walks and gutters under the maples. Squares of blades are looked up once as they come into range and drawn as one
 * instanced mesh each frame; toward the edge of the ring they shrink into the photographed turf, which carries on alone.
 */
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import '@babylonjs/core/Meshes/thinInstanceMesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import { COVER } from '../data/MapData'
import type { TelloLand } from '../region'
import { insideBuilding } from './Clearance'
import { drawnHeight } from './ContactShade'
import type { Floor } from './Floor'
import { groundColor, groundSplat } from './Ground'

const TILE = 0.5
const BLADES = 74
/** Squares are worked out in patches of this many on a side. */
const PATCH = 8
const SPAN = PATCH * TILE
const BUDGET_MS = 1.4
const RESTEP = 0.6
const LEAF_COLORS: readonly (readonly [number, number, number])[] = [[0.66, 0.28, 0.08], [0.72, 0.46, 0.1], [0.5, 0.13, 0.07], [0.42, 0.27, 0.14], [0.6, 0.36, 0.1]]

export interface LawnPatch {
  /** x, height, z, slope along x, slope along z, r, g, b, thickness for each square of blades. */
  tufts: number[]
  /** x, height, z, turn, size, r, g, b for each fallen leaf. */
  leaves: number[]
}

function hash(x: number, z: number, salt = 0): number {
  const s = Math.sin(x * 127.1 + z * 311.7 + salt * 74.7) * 43758.5453
  return s - Math.floor(s)
}

/** What grows and lies on one patch. `turf` holds the lawn strips beside pavement, `floor` everything laid on the ground. */
export function growPatch(land: TelloLand, floor: Pick<Floor, 'at'>, turf: Pick<Floor, 'at'>, px: number, pz: number): LawnPatch {
  const out: LawnPatch = { tufts: [], leaves: [] }
  const canopyAt = (x: number, z: number) => {
    const n = land.side, i = Math.min(n - 1, Math.max(0, Math.round((x - land.x0) / land.cell))), j = Math.min(n - 1, Math.max(0, Math.round((z - land.z0) / land.cell)))
    return land.grids.canopy[j * n + i] / 255
  }
  const lawnAt = (x: number, z: number): boolean => {
    const top = floor.at(x, z)
    if (top !== null) {
      const grass = turf.at(x, z)
      return grass !== null && grass > top - 0.004
    }
    return land.coverAt(x, z) === COVER.lawn && land.clearAt(x, z) > 0.2 && land.waterAt(x, z) === null
  }
  for (let j = 0; j < PATCH; j++) for (let i = 0; i < PATCH; i++) {
    const x = px * SPAN + (i + 0.5) * TILE, z = pz * SPAN + (j + 0.5) * TILE
    if (insideBuilding(land, x, z) > -0.05) continue
    const y = drawnHeight(land, floor, x, z)
    const canopy = canopyAt(x, z)
    const fallen = Math.floor((canopy * 1.6 + 0.1) * (floor.at(x, z) === null || lawnAt(x, z) ? 1.5 : 0.6) * 2 * hash(Math.floor(x / 3), Math.floor(z / 3), 5) + hash(x, z, 6) * 0.7)
    for (let k = 0; k < fallen; k++) {
      const lx = x + (hash(x, z, 10 + k) - 0.5) * TILE, lz = z + (hash(x, z, 20 + k) - 0.5) * TILE
      const c = LEAF_COLORS[Math.floor(hash(x, z, 30 + k) * LEAF_COLORS.length)], shade = 0.75 + 0.4 * hash(x, z, 40 + k)
      if (insideBuilding(land, lx, lz) > -0.05) continue
      out.leaves.push(lx, drawnHeight(land, floor, lx, lz), lz, hash(x, z, 50 + k) * Math.PI * 2, 0.7 + 0.6 * hash(x, z, 60 + k), c[0] * shade, c[1] * shade, c[2] * shade)
    }
    const r = TILE * 0.42
    if (![[0, 0], [r, r], [-r, r], [r, -r], [-r, -r]].every(([dx, dz]) => lawnAt(x + dx, z + dz))) continue
    const grass = groundSplat(land, x, z)[0]
    if (grass < 0.25 + 0.5 * hash(x, z, 1)) continue
    const c = groundColor(land, x, z)
    const sx = (drawnHeight(land, floor, x + r, z) - drawnHeight(land, floor, x - r, z)) / (2 * r), sz = (drawnHeight(land, floor, x, z + r) - drawnHeight(land, floor, x, z - r)) / (2 * r)
    const clump = 0.72 + 0.55 * hash(Math.floor(x / 1.5), Math.floor(z / 1.5), 2) * hash(x, z, 3) + 0.12 * hash(x, z, 4)
    out.tufts.push(x, y, z, Math.abs(sx) < 1 ? sx : 0, Math.abs(sz) < 1 ? sz : 0, c[0], c[1], c[2], clump)
  }
  return out
}

/** A square of standing blades: each a leaning triangle, dark at the root and pale at the tip, lit like the ground it stands on. */
function tuftMesh(scene: Scene): Mesh {
  const positions: number[] = [], normals: number[] = [], colors: number[] = [], indices: number[] = []
  for (let k = 0; k < BLADES; k++) {
    const x = (hash(k, 1) - 0.5) * TILE * 1.1, z = (hash(k, 2) - 0.5) * TILE * 1.1
    const turn = hash(k, 3) * Math.PI * 2, lean = 0.012 + 0.03 * hash(k, 4), tall = 0.034 + 0.036 * hash(k, 5), half = 0.0032 + 0.0024 * hash(k, 6)
    const cx = Math.cos(turn), cz = Math.sin(turn), tone = 0.86 + 0.34 * hash(k, 7), dry = hash(k, 8) > 0.88 ? 1.25 : 1
    const v = positions.length / 3
    positions.push(x - cz * half, -0.01, z + cx * half, x + cz * half, -0.01, z - cx * half, x + cx * lean, tall, z + cz * lean)
    for (let i = 0; i < 3; i++) {
      const light = i === 2 ? tone * 1.32 : tone * 0.62
      normals.push(cx * 0.25, 0.94, cz * 0.25)
      colors.push(light * dry, light, light * (i === 2 ? 0.8 : 0.9), 1)
    }
    indices.push(v, v + 1, v + 2)
  }
  return shape(scene, 'tello-lawn-blades', positions, normals, colors, indices)
}

/** One fallen maple leaf: five points, curled up a little at the rim. */
function leafMesh(scene: Scene): Mesh {
  const positions = [0, 0.012, 0], normals = [0, 1, 0], colors = [0.9, 0.9, 0.9, 1], indices: number[] = []
  const rim = [0.05, 0.022, 0.046, 0.02, 0.04, 0.012, 0.04, 0.02, 0.046, 0.022]
  rim.forEach((r, i) => {
    const a = (i / rim.length) * Math.PI * 2
    positions.push(Math.cos(a) * r, 0.006 + (i % 4 === 0 ? 0.014 : 0.004), Math.sin(a) * r)
    normals.push(Math.cos(a) * 0.2, 0.97, Math.sin(a) * 0.2)
    colors.push(1.05, 1.05, 1.05, 1)
    indices.push(0, 1 + i, 1 + ((i + 1) % rim.length))
  })
  return shape(scene, 'tello-fallen-leaves', positions, normals, colors, indices)
}

function shape(scene: Scene, name: string, positions: number[], normals: number[], colors: number[], indices: number[]): Mesh {
  const data = new VertexData()
  data.positions = positions
  data.normals = normals
  data.colors = colors
  data.indices = indices
  const mesh = new Mesh(name, scene)
  data.applyToMesh(mesh, false)
  const mat = new StandardMaterial(name, scene)
  mat.specularColor = Color3.Black()
  mat.ambientColor = new Color3(0.4, 0.4, 0.4)
  mat.backFaceCulling = false
  mesh.material = mat
  mesh.isPickable = false
  mesh.receiveShadows = true
  mesh.alwaysSelectAsActiveMesh = true
  mesh.freezeWorldMatrix()
  mesh.thinInstanceCount = 0
  mesh.setEnabled(false)
  return mesh
}

class Swarm {
  private matrices = new Float32Array(0)
  private colors = new Float32Array(0)
  count = 0

  constructor(readonly mesh: Mesh) {}

  begin(room: number): void {
    this.count = 0
    if (this.matrices.length >= room * 16) return
    const size = Math.ceil(room * 1.3)
    this.matrices = new Float32Array(size * 16)
    this.colors = new Float32Array(size * 4)
    this.mesh.thinInstanceSetBuffer('matrix', this.matrices, 16, false)
    this.mesh.thinInstanceSetBuffer('color', this.colors, 4, false)
  }

  put(m: readonly number[], r: number, g: number, b: number): void {
    this.matrices.set(m, this.count * 16)
    const at = this.count * 4
    this.colors[at] = r
    this.colors[at + 1] = g
    this.colors[at + 2] = b
    this.colors[at + 3] = 1
    this.count++
  }

  end(): void {
    this.mesh.setEnabled(this.count > 0)
    if (!this.count) return
    this.mesh.thinInstanceCount = this.count
    this.mesh.thinInstanceBufferUpdated('matrix')
    this.mesh.thinInstanceBufferUpdated('color')
  }
}

export class LawnGrass {
  private readonly patches = new Map<string, LawnPatch>()
  private readonly blades: Swarm
  private readonly leaves: Swarm
  private at = { x: Infinity, z: Infinity }
  private filled = false

  /** `reach`: metres the blades stand out to; 0 leaves the lawns to their photograph. */
  constructor(scene: Scene, private readonly land: TelloLand, private readonly floor: Pick<Floor, 'at'>, private readonly turf: Pick<Floor, 'at'>, public reach: number) {
    this.blades = new Swarm(tuftMesh(scene))
    this.leaves = new Swarm(leafMesh(scene))
  }

  setReach(reach: number): void {
    if (reach === this.reach) return
    this.reach = reach
    this.at.x = Infinity
  }

  /** `x`, `z`: the eye (map coordinates). */
  update(x: number, z: number): void {
    const moved = Math.hypot(x - this.at.x, z - this.at.z) > RESTEP
    if (!moved && this.filled) return
    const grew = this.grow(x, z)
    if (!moved && !grew) return
    this.at = { x, z }
    this.lay(x, z)
  }

  private grow(x: number, z: number): boolean {
    const { reach } = this
    const started = performance.now()
    for (const key of this.patches.keys()) {
      const [px, pz] = key.split(',').map(Number)
      if (Math.hypot((px + 0.5) * SPAN - x, (pz + 0.5) * SPAN - z) > reach + SPAN * 3) this.patches.delete(key)
    }
    const wanted: [number, number, number][] = []
    for (let px = Math.floor((x - reach) / SPAN); px <= Math.floor((x + reach) / SPAN); px++) {
      for (let pz = Math.floor((z - reach) / SPAN); pz <= Math.floor((z + reach) / SPAN); pz++) {
        const d = Math.hypot((px + 0.5) * SPAN - x, (pz + 0.5) * SPAN - z)
        if (d < reach + SPAN * 0.7 && !this.patches.has(`${px},${pz}`)) wanted.push([d, px, pz])
      }
    }
    wanted.sort((a, b) => a[0] - b[0])
    let made = 0
    for (const [, px, pz] of wanted) {
      this.patches.set(`${px},${pz}`, growPatch(this.land, this.floor, this.turf, px, pz))
      made++
      if (performance.now() - started > BUDGET_MS) break
    }
    this.filled = made === wanted.length
    return made > 0
  }

  private lay(x: number, z: number): void {
    const { reach, land, blades, leaves } = this
    let tufts = 0, fallen = 0
    for (const p of this.patches.values()) {
      tufts += p.tufts.length / 9
      fallen += p.leaves.length / 8
    }
    blades.begin(tufts)
    leaves.begin(fallen)
    for (const { tufts: t, leaves: l } of this.patches.values()) {
      for (let k = 0; k < t.length; k += 9) {
        const d = Math.hypot(t[k] - x, t[k + 2] - z)
        if (d > reach) continue
        const up = t[k + 8] * Math.min(1, (reach - d) / (reach * 0.45))
        const quarter = Math.floor(hash(t[k], t[k + 2], 9) * 4) * (Math.PI / 2), c = Math.round(Math.cos(quarter)), s = Math.round(Math.sin(quarter))
        blades.put([c, t[k + 3] * c + t[k + 4] * s, s, 0, 0, up, 0, 0, -s, -t[k + 3] * s + t[k + 4] * c, c, 0, land.toSceneX(t[k]), t[k + 1], land.toSceneZ(t[k + 2]), 1], t[k + 5], t[k + 6], t[k + 7])
      }
      for (let k = 0; k < l.length; k += 8) {
        const d = Math.hypot(l[k] - x, l[k + 2] - z)
        if (d > reach) continue
        const size = l[k + 4] * Math.min(1, (reach - d) / (reach * 0.25)), c = Math.cos(l[k + 3]) * size, s = Math.sin(l[k + 3]) * size
        leaves.put([c, 0, s, 0, 0, size, 0, 0, -s, 0, c, 0, land.toSceneX(l[k]), l[k + 1] + 0.004, land.toSceneZ(l[k + 2]), 1], l[k + 5], l[k + 6], l[k + 7])
      }
    }
    blades.end()
    leaves.end()
  }

  dispose(): void {
    for (const { mesh } of [this.blades, this.leaves]) mesh.dispose(false, true)
    this.patches.clear()
  }
}
