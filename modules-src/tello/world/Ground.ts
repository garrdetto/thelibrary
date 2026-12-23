/**
 * Montello's ground, laid the way Fox Lake lays its own: vertex-coloured
 * meshes over Rack & Reel's detail texture (the scene's sun, sky and fog),
 * 4 m apart, coloured by the lake country's palette from the real ground
 * cover (meadow and dry grass, mown lawns in town, needles and moss under the
 * woods, marsh, bare sand, gravel shoulders along the roads, lake and river
 * beds). One mesh per 256 m, so far ones are culled.
 */
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import { FOX_LAKE_WOODS_FLOOR } from '../../foxlake/look'
import { fbm } from '../../rackreel/world/Terrain'
import { detailTexture } from '../../rackreel/world/World'
import { COVER } from '../data/MapData'
import { riverWallDrop } from '../data/RiverWall'
import { smoothstep, type TelloLand } from '../region'
import { SPLAT } from '../../foxlake/surfaces/SurfacePlugin'
import { isPhotographed, layByMetres, surfaceMaterial } from './Surfaces'

export const GROUND_CHUNK = 64

type Rgb = readonly [number, number, number]
const mown: Rgb = [0.335, 0.395, 0.215]
const meadow: Rgb = [0.41, 0.425, 0.245]
const dry: Rgb = [0.56, 0.52, 0.3]
const stubble: Rgb = [0.62, 0.56, 0.36]
const rgb = (c: readonly number[]): Rgb => [c[0], c[1], c[2]]
const needles = rgb(FOX_LAKE_WOODS_FLOOR.needles)
const moss = rgb(FOX_LAKE_WOODS_FLOOR.moss)
const marsh: Rgb = [0.36, 0.38, 0.2]
const sand: Rgb = [0.62, 0.55, 0.42]
const lakebed: Rgb = [0.36, 0.32, 0.22]
const rock: Rgb = [0.45, 0.44, 0.41]
const shoulder: Rgb = [0.43, 0.39, 0.31]
const lot: Rgb = [0.4, 0.39, 0.37]

function mix(a: Rgb, b: Rgb, t: number): [number, number, number] {
  const k = Math.min(1, Math.max(0, t))
  return [a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k]
}

/** The ground colour at a map point (linear 0..1). */
export function groundColor(land: TelloLand, x: number, z: number): [number, number, number] {
  const cover = land.coverAt(x, z)
  const n = land.side
  const i = Math.min(n - 1, Math.max(0, Math.round((x - land.x0) / land.cell)))
  const j = Math.min(n - 1, Math.max(0, Math.round((z - land.z0) / land.cell)))
  const tone = land.grids.tone[j * n + i] / 255
  const canopy = land.grids.canopy[j * n + i] / 255
  const varN = fbm(x * 0.05, z * 0.05, 3, 13) * 0.5 + 0.5
  let c = mix(meadow, dry, tone * 0.9 + fbm(x * 0.012, z * 0.012, 3, 41) * 0.5 + 0.15)
  if (cover === COVER.lawn) c = mix(c, mown, 0.92)
  else if (cover === COVER.field) c = mix(c, stubble, 0.35 + tone * 0.65)
  else if (cover === COVER.marsh) c = mix(c, marsh, 0.8)
  else if (cover === COVER.bare) c = mix(c, sand, 0.85)
  else if (cover === COVER.lot) c = [lot[0], lot[1], lot[2]]
  c = mix(c, mix(needles, moss, varN * 0.8), smoothstep(0.3, 0.75, canopy) * (cover === COVER.lawn ? 0.3 : 1))
  const clear = land.clearAt(x, z)
  const verge = cover === COVER.lawn || cover === COVER.lot ? 0.4 : 1.4
  if (clear < verge) c = mix(shoulder, c, smoothstep(0, verge, clear))
  c = mix(c, rock, smoothstep(0.5, 0.8, land.slopeAt(x, z)))
  const level = land.waterAt(x, z)
  if (level !== null) {
    const depth = level - land.groundAt(x, z)
    c = mix(c, sand, smoothstep(-0.1, 0.25, depth))
    c = mix(c, lakebed, smoothstep(0.3, 2.2, depth))
  }
  const shade = 0.85 + varN * 0.3
  return [c[0] * shade, c[1] * shade, c[2] * shade]
}

/** How much grass, bare soil and gravel the ground is made of at a map point (for the scans; the colour is `groundColor`'s). */
export function groundSplat(land: TelloLand, x: number, z: number): [number, number, number] {
  const cover = land.coverAt(x, z)
  const n = land.side
  const i = Math.min(n - 1, Math.max(0, Math.round((x - land.x0) / land.cell)))
  const j = Math.min(n - 1, Math.max(0, Math.round((z - land.z0) / land.cell)))
  const canopy = land.grids.canopy[j * n + i] / 255
  let soil = smoothstep(0.25, 0.75, canopy) * (cover === COVER.lawn ? 0.25 : 1)
  if (cover === COVER.field) soil = Math.max(soil, 0.35)
  else if (cover === COVER.marsh) soil = Math.max(soil, 0.3)
  let gravel = cover === COVER.lot ? 1 : cover === COVER.bare ? 0.7 : 0
  const verge = cover === COVER.lawn || cover === COVER.lot ? 0.4 : 1.4
  gravel = Math.max(gravel, 1 - smoothstep(0, verge, land.clearAt(x, z)), smoothstep(0.5, 0.8, land.slopeAt(x, z)))
  const level = land.waterAt(x, z)
  if (level !== null) gravel = Math.max(gravel, smoothstep(-0.1, 0.25, level - land.groundAt(x, z)))
  soil *= 1 - gravel
  return [Math.max(0, 1 - soil - gravel), soil, gravel]
}

/** How far the drawn ground sits under what you stand on: a little everywhere, more under pavement so road ribbons clear it. */
export function groundSink(clear: number): number {
  return 0.05 + 0.16 * (1 - smoothstep(-0.5, 2.2, clear))
}

/** Chunks are given back this many metres past the distance they are built at (`GroundStream.reach`). */
const GROUND_SPARE = 900
/** Chunks this close to the walker are built at once (a teleport lands on ground); farther ones one at a time. */
const GROUND_NEAR = 320
const GROUND_EVERY = 0.06

interface Chunk {
  key: number
  ci: number
  cj: number
  x: number
  z: number
  half: number
}

/**
 * Montello's ground, built chunk by chunk around whoever is moving instead of all at once: the seen ring is three
 * miles across, and every chunk costs a few hundred kilobytes on the GPU and a good while to colour. A chunk is built
 * once it is within `reach`, its vertices are dropped from memory as soon as they are on the GPU, and it is
 * disposed again `GROUND_SPARE` past that.
 */
export class GroundStream {
  /** Montello's ground, also laid on the strips of lawn behind the curbs (`vergeMeshes`). */
  readonly material: StandardMaterial
  private readonly chunks: Chunk[] = []
  private readonly built = new Map<number, Mesh>()
  private clock = 0
  /** Chunks within this many metres of the walker or driver are kept built; the detail level sets it past where the town is culled. */
  reach = 1000

  constructor(private readonly scene: Scene, private readonly land: TelloLand, private readonly onBuilt: (mesh: Mesh, x: number, z: number, radius: number) => void, private readonly onDropped: (mesh: Mesh) => void) {
    const mat = surfaceMaterial(scene, 'tello-ground-mat', {
      color: [1, 1, 1],
      ambient: 0.4,
      drift: 0.22,
      layers: [{ key: 'lawn', repeat: 1.6 }, { key: 'forest-floor' }, { key: 'gravel', bump: 0.9 }],
      painted: { texture: () => detailTexture(scene) },
    })
    mat.backFaceCulling = true
    mat.freeze()
    this.material = mat
    const cells = land.side - 1
    const step = land.cell
    for (let cj = 0; cj < cells; cj += GROUND_CHUNK) {
      for (let ci = 0; ci < cells; ci += GROUND_CHUNK) {
        const nx = Math.min(GROUND_CHUNK, cells - ci)
        const nz = Math.min(GROUND_CHUNK, cells - cj)
        if (!this.anySeen(ci, cj, nx, nz)) continue
        const mx = land.x0 + (ci + nx / 2) * step
        const mz = land.z0 + (cj + nz / 2) * step
        this.chunks.push({ key: cj * land.side + ci, ci, cj, x: land.toSceneX(mx), z: land.toSceneZ(mz), half: (Math.max(nx, nz) * step) / 2 })
      }
    }
  }

  get builtCount(): number {
    return this.built.size
  }

  get chunkCount(): number {
    return this.chunks.length
  }

  get meshes(): Mesh[] {
    return [...this.built.values()]
  }

  private anySeen(ci: number, cj: number, nx: number, nz: number): boolean {
    const land = this.land
    for (let j = 0; j <= nz; j += 2) {
      for (let i = 0; i <= nx; i += 2) if (land.seen(land.x0 + (ci + i) * land.cell, land.z0 + (cj + j) * land.cell)) return true
    }
    return false
  }

  private distance(c: Chunk, x: number, z: number): number {
    return Math.max(0, Math.max(Math.abs(c.x - x), Math.abs(c.z - z)) - c.half)
  }

  /** Builds every chunk within `radius` of a scene point, nearest first, a slice at a time. */
  async prime(x: number, z: number, radius: number, pace?: () => Promise<void>): Promise<void> {
    const wanted = this.chunks.filter((c) => !this.built.has(c.key) && this.distance(c, x, z) <= radius).sort((a, b) => this.distance(a, x, z) - this.distance(b, x, z))
    for (const c of wanted) {
      if (pace) await pace()
      this.build(c)
    }
  }

  /** Keeps the ground built round a scene point: close chunks at once, the rest one every `GROUND_EVERY` seconds; far ones go. */
  update(dt: number, x: number, z: number): void {
    let next: Chunk | null = null
    let nextD = this.reach
    for (const c of this.chunks) {
      const d = this.distance(c, x, z)
      const mesh = this.built.get(c.key)
      if (mesh) {
        if (d > this.reach + GROUND_SPARE) this.drop(c.key, mesh)
        continue
      }
      if (d <= GROUND_NEAR) this.build(c)
      else if (d < nextD) {
        nextD = d
        next = c
      }
    }
    this.clock -= dt
    if (next && this.clock <= 0) {
      this.clock = GROUND_EVERY
      this.build(next)
    }
  }

  private drop(key: number, mesh: Mesh): void {
    this.built.delete(key)
    this.onDropped(mesh)
    mesh.dispose()
  }

  private build(c: Chunk): void {
    if (this.built.has(c.key)) return
    const mesh = buildChunk(this.scene, this.land, this.material, c.ci, c.cj)
    if (!mesh) return
    this.built.set(c.key, mesh)
    const centre = mesh.getBoundingInfo().boundingBox.centerWorld
    this.onBuilt(mesh, centre.x, centre.z, GROUND_CHUNK * this.land.cell * 0.71)
  }
}

function buildChunk(scene: Scene, land: TelloLand, material: StandardMaterial, ci: number, cj: number): Mesh | null {
  const cells = land.side - 1
  const step = land.cell
  const nx = Math.min(GROUND_CHUNK, cells - ci)
  const nz = Math.min(GROUND_CHUNK, cells - cj)
  const vx = nx + 1
  const vz = nz + 1
  const positions = new Float32Array(vx * vz * 3)
  const colors = new Float32Array(vx * vz * 4)
  const uvs = new Float32Array(vx * vz * 2)
  const seen = new Uint8Array(vx * vz)
  const scans = isPhotographed(material)
  const metres = scans ? new Float32Array(vx * vz * 2) : null
  const splat = scans ? new Float32Array(vx * vz * 4) : null
  for (let j = 0; j < vz; j++) {
    for (let i = 0; i < vx; i++) {
      const k = j * vx + i
      const mx = land.x0 + (ci + i) * step
      const mz = land.z0 + (cj + j) * step
      const x = land.toSceneX(mx)
      const z = land.toSceneZ(mz)
      seen[k] = land.seen(mx, mz) ? 1 : 0
      positions[k * 3] = x
      positions[k * 3 + 1] = land.groundAt(mx, mz) - groundSink(land.clearAt(mx, mz)) - riverWallDrop(land.doc, (cj + j) * land.side + ci + i)
      positions[k * 3 + 2] = z
      uvs[k * 2] = x / 7
      uvs[k * 2 + 1] = z / 7
      const c = groundColor(land, mx, mz)
      colors[k * 4] = c[0]
      colors[k * 4 + 1] = c[1]
      colors[k * 4 + 2] = c[2]
      colors[k * 4 + 3] = 1
      if (metres && splat) {
        metres[k * 2] = mx
        metres[k * 2 + 1] = mz
        splat.set(groundSplat(land, mx, mz), k * 4)
      }
    }
  }
  const indices = new Uint16Array(nx * nz * 6)
  let t = 0
  for (let j = 0; j < nz; j++) {
    for (let i = 0; i < nx; i++) {
      const a = j * vx + i
      if (!seen[a] && !seen[a + 1] && !seen[a + vx] && !seen[a + vx + 1]) continue
      indices[t++] = a
      indices[t++] = a + 1
      indices[t++] = a + vx
      indices[t++] = a + vx + 1
      indices[t++] = a + vx
      indices[t++] = a + 1
    }
  }
  if (t === 0) return null
  const used = indices.slice(0, t)
  const normals = new Float32Array(positions.length)
  VertexData.ComputeNormals(positions, used, normals, { useRightHandedSystem: false })
  // The town frame turns z, so this winding gives downward normals: turn them up (as Roads.ts does), or the sun never
  // lights the ground and nothing casts a shadow on it.
  for (let i = 1; i < normals.length; i += 3) {
    if (normals[i] < 0) {
      normals[i - 1] = -normals[i - 1]
      normals[i] = -normals[i]
      normals[i + 1] = -normals[i + 1]
    }
  }
  const data = new VertexData()
  data.positions = positions
  data.indices = used
  data.normals = normals
  data.colors = colors
  data.uvs = uvs
  const mesh = new Mesh(`tello-ground:${ci / GROUND_CHUNK},${cj / GROUND_CHUNK}`, scene)
  data.applyToMesh(mesh, false)
  if (metres && splat) {
    layByMetres(mesh, metres)
    mesh.setVerticesData(SPLAT, splat, false, 4)
  }
  mesh.material = material
  mesh.receiveShadows = true
  mesh.isPickable = false
  mesh.freezeWorldMatrix()
  mesh.doNotSyncBoundingInfo = true
  mesh.geometry?.clearCachedData()
  return mesh
}

/** Collects the strips of lawn behind the curbs and turns them into meshes of the ground's own material. */
export class VergeStrips {
  private readonly cells = new Map<string, { xz: number[]; ys: number[]; indices: number[] }>()

  constructor(private readonly land: TelloLand) {}

  readonly quad = (c: [number, number][], ys: number[]): void => {
    const key = `${Math.floor(c[0][0] / VERGE_CELL)},${Math.floor(c[0][1] / VERGE_CELL)}`
    let cell = this.cells.get(key)
    if (!cell) this.cells.set(key, (cell = { xz: [], ys: [], indices: [] }))
    const v = cell.ys.length
    c.forEach(([x, z], k) => {
      cell.xz.push(x, z)
      cell.ys.push(this.land.heightAt(x, z) + ys[k])
    })
    // Seen from above whichever side of the street the strip is on.
    const up = (c[1][0] - c[0][0]) * (c[2][1] - c[0][1]) - (c[1][1] - c[0][1]) * (c[2][0] - c[0][0]) > 0
    if (up) cell.indices.push(v, v + 1, v + 2, v, v + 2, v + 3)
    else cell.indices.push(v, v + 2, v + 1, v, v + 3, v + 2)
  }

  meshes(scene: Scene, material: StandardMaterial): Mesh[] {
    const { land } = this
    const scans = isPhotographed(material)
    return [...this.cells].map(([key, cell]) => {
      const n = cell.ys.length
      const positions = new Float32Array(n * 3), colors = new Float32Array(n * 4), uvs = new Float32Array(n * 2), splat = new Float32Array(n * 4)
      const normals = new Float32Array(n * 3)
      for (let i = 0; i < n; i++) {
        const x = cell.xz[i * 2], z = cell.xz[i * 2 + 1]
        positions.set([land.toSceneX(x), cell.ys[i], land.toSceneZ(z)], i * 3)
        normals[i * 3 + 1] = 1
        colors.set([...VERGE_COLOR, 1], i * 4)
        uvs.set([land.toSceneX(x) / 7, land.toSceneZ(z) / 7], i * 2)
        splat[i * 4] = 1
      }
      const data = new VertexData()
      Object.assign(data, { positions, normals, colors, uvs, indices: n > 65535 ? Uint32Array.from(cell.indices) : Uint16Array.from(cell.indices) })
      const mesh = new Mesh(`tello-verge:${key}`, scene)
      data.applyToMesh(mesh, false)
      if (scans) {
        layByMetres(mesh, cell.xz)
        mesh.setVerticesData(SPLAT, splat, false, 4)
      }
      mesh.material = material
      mesh.receiveShadows = true
      mesh.isPickable = false
      mesh.freezeWorldMatrix()
      mesh.doNotSyncBoundingInfo = true
      mesh.geometry?.clearCachedData()
      return mesh
    })
  }
}

const VERGE_CELL = 256
const VERGE_COLOR = mown
