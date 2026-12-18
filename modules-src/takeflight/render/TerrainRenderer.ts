/**
 * The region's terrain as a quadtree of tiles around the camera. Each frame the tree is walked from 16 km roots; a tile splits
 * while the camera is within `terrainSplit` times its size and stops at `minTile`. Every tile is a 33 × 33 grid with a skirt that
 * hides cracks against coarser neighbours. With the texture library the shared matte material is textured by `GroundSplat.ts` from
 * per-vertex layer weights (pasture, crop rows, ploughed soil, forest canopy, rock, snow, beaches, meadow); without it the vertex
 * colours and a tiling detail texture stand in. Tiles that dip below `WATER_LEVEL` also get a water surface carrying the depth
 * of the ground under it (`WaterSurface.ts`), so lakes show clear shallows, deep water and foam at the shore. Tile data is built in `terrain.worker.ts` (synchronously while loading, and where
 * workers are unavailable); until a tile is ready its nearest built ancestor stands in. Vertices geomorph toward their parent's
 * grid before the hand-over (`TerrainMorph.ts`), so LOD changes do not pop. Finest tiles also carry thin-instanced conifers and broadleaf trees, each
 * with its own size, lean and colour. Unused tiles are kept in a small cache and disposed
 * oldest first. Heights come from `shared/Terrain`, so the ground the wheels roll on is the ground you see.
 */
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder'
import '@babylonjs/core/Meshes/thinInstanceMesh'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Scene } from '@babylonjs/core/scene'
import { hash2 } from '../sim/SimMath'
import { REGION_HALF, WATER_LEVEL, WORLD_SEED, fieldShade, forestDensity, terrainHeight } from '../shared/Terrain'
import { DEPTH_ATTRIBUTE, FIELD_ATTRIBUTE, GRID, MORPH_ATTRIBUTE, SPLAT_A, SPLAT_B, TILE_INDICES, buildTileData } from './TerrainTile'
import type { TileData } from './TerrainTile'
import { GroundSplatPlugin } from './GroundSplat'
import { WaterSurfacePlugin } from './WaterSurface'
import type { TextureLibrary } from './TextureLibrary'
import { townWeight } from '../shared/Towns'
import type { FlightQuality } from './Quality'
import { TerrainMorphPlugin } from './TerrainMorph'
import type { TileRequest } from './terrain.worker'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'

const ROOT_SIZE = 16384

interface PendingTile {
  key: number
  x0: number
  z0: number
  size: number
}

const KEY_OFFSET = 262144

/** A tile's numeric key: its corner (whole metres within ±262 km) and size (a power of two). */
export function tileKey(x0: number, z0: number, size: number): number {
  return ((x0 + KEY_OFFSET) * 524288 + (z0 + KEY_OFFSET)) * 32 + Math.round(Math.log2(size))
}

const largestFirst = (a: PendingTile, b: PendingTile) => b.size - a.size
const CACHE_LIMIT = 420
const MAX_INFLIGHT = 8
const MAX_READY = 64
const TREE_CELL = 15
const MAX_TREES = 900

interface Tile {
  key: number
  x0: number
  z0: number
  size: number
  mesh: Mesh
  water: Mesh | null
  trees: Mesh[]
  lastUsed: number
  minY: number
  maxY: number
}

function detailTexture(scene: Scene): DynamicTexture {
  const size = 256
  const texture = new DynamicTexture('takeflight-ground-detail', { width: size, height: size }, scene, true, Texture.TRILINEAR_SAMPLINGMODE)
  const context = texture.getContext()
  const image = context.getImageData(0, 0, size, size)
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const n = (hash2(x, y, 11) / 4294967296) * 0.5 + (hash2(x >> 2, y >> 2, 12) / 4294967296) * 0.3 + (hash2(x >> 4, y >> 4, 13) / 4294967296) * 0.2
      const v = Math.round(196 + (n - 0.5) * 70)
      const at = (y * size + x) * 4
      image.data[at] = v
      image.data[at + 1] = v
      image.data[at + 2] = v
      image.data[at + 3] = 255
    }
  }
  context.putImageData(image, 0, 0)
  texture.update(true)
  texture.wrapU = Texture.WRAP_ADDRESSMODE
  texture.wrapV = Texture.WRAP_ADDRESSMODE
  texture.anisotropicFilteringLevel = 8
  return texture
}

type Rgb = [number, number, number]

/** Writes vertex colours from a function of the unit-height position (fake ambient occlusion: darker low and inside). */
function paint(mesh: Mesh, colour: (x: number, y: number, z: number) => Rgb): void {
  const positions = mesh.getVerticesData('position') as number[] | Float32Array
  const count = positions.length / 3
  const data = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const c = colour(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
    data.set([c[0], c[1], c[2], 1], i * 4)
  }
  mesh.setVerticesData('color', data, false, 4)
}

function trunk(scene: Scene, height: number, diameter: number): Mesh {
  const mesh = CreateCylinder('takeflight-tree-trunk', { height, diameterTop: diameter * 0.6, diameterBottom: diameter, tessellation: 5 }, scene)
  mesh.position.y = height / 2
  mesh.bakeCurrentTransformIntoVertices()
  paint(mesh, () => [0.13, 0.09, 0.06])
  return mesh
}

/** A spruce-like conifer, 1 m tall: three stacked, slightly drooping cones on a short trunk. */
function buildConifer(scene: Scene, material: PBRMaterial): Mesh {
  const parts: Mesh[] = [trunk(scene, 0.22, 0.05)]
  const tiers: [number, number, number][] = [[0.12, 0.5, 0.42], [0.36, 0.42, 0.32], [0.58, 0.42, 0.2]]
  for (const [base, height, radius] of tiers) {
    const cone = CreateCylinder('takeflight-conifer-tier', { height, diameterTop: 0, diameterBottom: radius * 2, tessellation: 8, subdivisions: 2 }, scene)
    cone.position.y = base + height / 2
    cone.bakeCurrentTransformIntoVertices()
    paint(cone, (x, y, z) => {
      const rim = Math.min(1, Math.sqrt(x * x + z * z) / radius)
      const k = 0.55 + 0.45 * y + rim * 0.15
      return [0.05 * k, 0.12 * k, 0.06 * k]
    })
    parts.push(cone)
  }
  const tree = Mesh.MergeMeshes(parts, true, true) as Mesh
  tree.name = 'takeflight-conifer'
  tree.material = material
  tree.isPickable = false
  tree.setEnabled(false)
  return tree
}

/** A broadleaf tree, 1 m tall: a lumpy crown of three overlapping, jittered icospheres on a trunk. */
function buildBroadleaf(scene: Scene, material: PBRMaterial): Mesh {
  const parts: Mesh[] = [trunk(scene, 0.42, 0.07)]
  const lobes: [number, number, number, number][] = [[0, 0.62, 0, 0.34], [0.12, 0.72, 0.08, 0.26], [-0.1, 0.7, -0.08, 0.27]]
  lobes.forEach(([x, y, z, r], index) => {
    const lobe = CreateIcoSphere('takeflight-broadleaf-lobe', { radius: r, subdivisions: 2, flat: false }, scene)
    const positions = lobe.getVerticesData('position') as Float32Array
    for (let i = 0; i < positions.length; i += 3) {
      const n = hash2(Math.round(positions[i] * 40), Math.round(positions[i + 1] * 40) + index * 97, Math.round(positions[i + 2] * 40) + 5) / 4294967296
      const k = 0.86 + n * 0.28
      positions[i] *= k
      positions[i + 1] *= k * 0.85
      positions[i + 2] *= k
    }
    lobe.updateVerticesData('position', positions)
    lobe.position.set(x, y, z)
    lobe.bakeCurrentTransformIntoVertices()
    paint(lobe, (_px, py) => {
      const k = 0.5 + (py - 0.35) * 1.1
      return [0.09 * k, 0.16 * k, 0.06 * k]
    })
    parts.push(lobe)
  })
  const tree = Mesh.MergeMeshes(parts, true, true) as Mesh
  tree.name = 'takeflight-broadleaf'
  const normals: number[] = []
  VertexData.ComputeNormals(tree.getVerticesData('position') as Float32Array, tree.getIndices() as number[], normals)
  tree.setVerticesData('normal', normals)
  tree.material = material
  tree.isPickable = false
  tree.setEnabled(false)
  return tree
}

export interface TerrainStats {
  tiles: number
  visible: number
  built: number
  trees: number
}

export class TerrainRenderer {
  readonly material: PBRMaterial
  private readonly treeMaterial: PBRMaterial
  private readonly treeTemplates: Mesh[]
  private readonly detail: DynamicTexture | null
  private readonly splat: GroundSplatPlugin | null = null
  readonly waterMaterial: PBRMaterial
  private readonly waterSurface: WaterSurfacePlugin | null = null
  private readonly tiles = new Map<number, Tile>()
  private visible = new Set<Tile>()
  private readonly wanted: Tile[] = []
  private readonly pending: PendingTile[] = []
  private readonly pendingPool: PendingTile[] = []
  private showing = new Set<Tile>()
  private readonly morph: TerrainMorphPlugin
  private readonly eyeScene = new Vector3()
  private worker: Worker | null = null
  private readonly inflight = new Set<number>()
  private readonly ready = new Map<number, TileData>()
  private frame = 0
  private builtThisFrame = 0
  private treeCount = 0
  private quality: FlightQuality

  constructor(private readonly scene: Scene, quality: FlightQuality, private readonly parent: TransformNode | null = null, library: TextureLibrary | null = null) {
    this.quality = quality
    this.detail = !library && (typeof OffscreenCanvas !== 'undefined' || typeof document !== 'undefined') ? detailTexture(scene) : null
    const material = new PBRMaterial('takeflight-ground', scene)
    material.albedoColor = new Color3(1, 1, 1)
    material.albedoTexture = this.detail
    material.metallic = 0
    material.roughness = 1
    material.metallicF0Factor = 0
    material.environmentIntensity = 0.55
    material.maxSimultaneousLights = 2
    this.material = material
    this.morph = new TerrainMorphPlugin(material)
    this.morph.split = quality.terrainSplit
    if (library) this.splat = new GroundSplatPlugin(material, library)
    material.onError = (_effect, errors) => {
      if (this.splat?.enabled) {
        console.warn('Take Flight: textured ground unavailable', errors)
        this.splat.disable()
        return
      }
      console.warn('Take Flight: terrain morphing unavailable', errors)
      this.morph.disable()
    }
    const water = new PBRMaterial('takeflight-water', scene)
    water.albedoColor = new Color3(0.02, 0.06, 0.08)
    water.metallic = 0
    water.roughness = 0.07
    water.environmentIntensity = 1
    water.maxSimultaneousLights = 2
    if (library) {
      water.albedoColor = new Color3(1, 1, 1)
      water.transparencyMode = PBRMaterial.PBRMATERIAL_ALPHABLEND
      this.waterSurface = new WaterSurfacePlugin(water, library)
      water.onError = (_effect, errors) => {
        console.warn('Take Flight: water shading unavailable', errors)
        this.waterSurface?.disable()
        water.transparencyMode = PBRMaterial.PBRMATERIAL_OPAQUE
        water.albedoColor = new Color3(0.02, 0.06, 0.08)
      }
    }
    this.waterMaterial = water
    if (typeof Worker !== 'undefined') {
      try {
        this.worker = new Worker(new URL('./terrain.worker.ts', import.meta.url), { type: 'module' })
        this.worker.onmessage = (event: MessageEvent<{ key: number; data: TileData }>) => {
          this.inflight.delete(event.data.key)
          if (this.ready.size < MAX_READY) this.ready.set(event.data.key, event.data.data)
        }
        this.worker.onerror = () => {
          this.worker?.terminate()
          this.worker = null
          this.inflight.clear()
        }
      } catch {
        this.worker = null
      }
    }
    const treeMaterial = new PBRMaterial('takeflight-trees', scene)
    treeMaterial.albedoColor = new Color3(1, 1, 1)
    treeMaterial.metallic = 0
    treeMaterial.roughness = 1
    treeMaterial.metallicF0Factor = 0
    treeMaterial.environmentIntensity = 0.45
    treeMaterial.maxSimultaneousLights = 2
    this.treeMaterial = treeMaterial
    this.treeTemplates = [buildConifer(scene, treeMaterial), buildBroadleaf(scene, treeMaterial)]
  }

  /** Advances the waves (seconds) and sets how rough the lakes are (0 calm .. 1 storm). */
  animateWater(seconds: number, roughness: number): void {
    if (!this.waterSurface) return
    this.waterSurface.time = seconds
    this.waterSurface.strength = 0.4 + roughness * 0.7
  }

  setQuality(quality: FlightQuality): void {
    this.quality = quality
    this.morph.split = quality.terrainSplit
    for (const tile of this.tiles.values()) this.disposeTile(tile)
    this.tiles.clear()
    this.visible.clear()
  }

  get stats(): TerrainStats {
    return { tiles: this.tiles.size, visible: this.visible.size, built: this.builtThisFrame, trees: this.treeCount }
  }

  /** Height of the drawn surface (the same function the sim uses). */
  heightAt(x: number, z: number): number {
    return terrainHeight(x, z)
  }

  /**
   * Selects and shows tiles for a camera at (cx, cy, cz). With `budgetMs` of Infinity every needed tile is built now (loading
   * screen); otherwise building stops when the budget is used and coarser ancestors fill in.
   */
  update(cx: number, cy: number, cz: number, budgetMs = this.quality.buildBudgetMs): void {
    this.frame++
    this.builtThisFrame = 0
    this.wanted.length = 0
    this.pending.length = 0
    const groundY = terrainHeight(cx, cz)
    const height = Math.max(0, cy - groundY)
    const roots = Math.ceil((REGION_HALF * 2) / ROOT_SIZE)
    const origin = -roots * ROOT_SIZE * 0.5
    for (let i = 0; i < roots; i++) {
      for (let j = 0; j < roots; j++) this.select(origin + i * ROOT_SIZE, origin + j * ROOT_SIZE, ROOT_SIZE, cx, cz, height)
    }
    const start = performance.now()
    this.pending.sort(largestFirst)
    const show = this.showing
    show.clear()
    const parent = this.parent?.position
    this.morph.eye = this.eyeScene.set(cx + (parent ? parent.x : 0), cy, cz + (parent ? parent.z : 0))
    const loading = budgetMs === Infinity
    for (const want of this.pending) {
      let tile = this.tiles.get(want.key)
      if (!tile) {
        const data = this.ready.get(want.key)
        if (data) {
          this.ready.delete(want.key)
          tile = this.buildTile(want.key, want.x0, want.z0, want.size, data)
          this.builtThisFrame++
        } else if (this.worker && !loading) {
          if (!this.inflight.has(want.key) && this.inflight.size < MAX_INFLIGHT) {
            this.inflight.add(want.key)
            const request: TileRequest = { key: want.key, x0: want.x0, z0: want.z0, size: want.size }
            this.worker.postMessage(request)
          }
        } else if (performance.now() - start < budgetMs) {
          tile = this.buildTile(want.key, want.x0, want.z0, want.size)
          this.builtThisFrame++
        }
      }
      if (tile) {
        show.add(tile)
        continue
      }
      let size = want.size * 2
      while (size <= ROOT_SIZE) {
        const ax = Math.floor((want.x0 - origin) / size) * size + origin
        const az = Math.floor((want.z0 - origin) / size) * size + origin
        const ancestor = this.tiles.get(tileKey(ax, az, size))
        if (ancestor) {
          show.add(ancestor)
          break
        }
        size *= 2
      }
    }
    for (const tile of this.visible) {
      if (show.has(tile)) continue
      tile.mesh.setEnabled(false)
      tile.water?.setEnabled(false)
      for (const trees of tile.trees) trees.setEnabled(false)
    }
    this.treeCount = 0
    for (const tile of show) {
      tile.lastUsed = this.frame
      if (!tile.mesh.isEnabled()) tile.mesh.setEnabled(true)
      if (tile.water && !tile.water.isEnabled()) tile.water.setEnabled(true)
      if (tile.trees.length > 0) {
        const dx = Math.max(0, Math.abs(cx - (tile.x0 + tile.size / 2)) - tile.size / 2)
        const dz = Math.max(0, Math.abs(cz - (tile.z0 + tile.size / 2)) - tile.size / 2)
        const near = dx * dx + dz * dz < this.quality.treeRange * this.quality.treeRange
        for (const trees of tile.trees) {
          trees.setEnabled(near)
          if (near) this.treeCount += trees.thinInstanceCount
        }
      }
    }
    this.showing = this.visible
    this.visible = show
    if (this.tiles.size > CACHE_LIMIT) this.evict()
  }

  private select(x0: number, z0: number, size: number, cx: number, cz: number, height: number): void {
    const dx = Math.max(0, Math.abs(cx - (x0 + size / 2)) - size / 2)
    const dz = Math.max(0, Math.abs(cz - (z0 + size / 2)) - size / 2)
    const flat = Math.sqrt(dx * dx + dz * dz)
    if (flat > this.quality.viewDistance) return
    const distance = Math.sqrt(flat * flat + height * height)
    if (size > this.quality.minTile && distance < size * this.quality.terrainSplit) {
      const half = size / 2
      this.select(x0, z0, half, cx, cz, height)
      this.select(x0 + half, z0, half, cx, cz, height)
      this.select(x0, z0 + half, half, cx, cz, height)
      this.select(x0 + half, z0 + half, half, cx, cz, height)
      return
    }
    const index = this.pending.length
    const want = this.pendingPool[index] ?? (this.pendingPool[index] = { key: 0, x0: 0, z0: 0, size: 0 })
    want.key = tileKey(x0, z0, size)
    want.x0 = x0
    want.z0 = z0
    want.size = size
    this.pending.push(want)
  }

  private buildTile(key: number, x0: number, z0: number, size: number, data: TileData = buildTileData(x0, z0, size)): Tile {
    const mesh = new Mesh(`takeflight-terrain-${key}`, this.scene)
    const vertexData = new VertexData()
    vertexData.positions = data.positions
    vertexData.normals = data.normals
    vertexData.colors = data.colors
    vertexData.uvs = data.uvs
    vertexData.indices = TILE_INDICES
    vertexData.applyToMesh(mesh, false)
    mesh.setVerticesData(MORPH_ATTRIBUTE, data.morph, false, 1)
    if (this.splat) {
      mesh.setVerticesData(SPLAT_A, data.splatA, false, 4)
      mesh.setVerticesData(SPLAT_B, data.splatB, false, 4)
      mesh.setVerticesData(FIELD_ATTRIBUTE, data.field, false, 1)
    }
    mesh.metadata = { morphSize: size }
    const minY = data.minY
    const maxY = data.maxY
    mesh.position.set(x0, 0, z0)
    mesh.parent = this.parent
    mesh.material = this.material
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.freezeWorldMatrix()
    mesh.doNotSyncBoundingInfo = true
    const trees = size <= 512 ? this.plantTrees(key, x0, z0, size, mesh) : []
    const water = data.depth ? this.buildWater(key, size, data, mesh) : null
    const tile: Tile = { key, x0, z0, size, mesh, water, trees, lastUsed: this.frame, minY, maxY }
    this.tiles.set(key, tile)
    return tile
  }

  /** A water surface over the tile's grid at `WATER_LEVEL`, skipping cells that are dry at every corner. */
  private buildWater(key: number, size: number, data: TileData, parent: Mesh): Mesh | null {
    const depth = data.depth as Float32Array
    const step = size / GRID
    const positions = new Float32Array((GRID + 1) * (GRID + 1) * 3)
    for (let j = 0; j <= GRID; j++) {
      for (let i = 0; i <= GRID; i++) {
        const index = j * (GRID + 1) + i
        positions[index * 3] = i * step
        positions[index * 3 + 1] = WATER_LEVEL - 0.15
        positions[index * 3 + 2] = j * step
      }
    }
    const indices: number[] = []
    for (let j = 0; j < GRID; j++) {
      for (let i = 0; i < GRID; i++) {
        const a = j * (GRID + 1) + i
        const b = a + 1
        const c = a + GRID + 1
        const d = c + 1
        if (Math.max(depth[a], depth[b], depth[c], depth[d]) < -0.4) continue
        indices.push(a, b, c, b, d, c)
      }
    }
    if (indices.length === 0) return null
    const normals = new Float32Array(positions.length)
    for (let i = 1; i < normals.length; i += 3) normals[i] = 1
    const mesh = new Mesh(`takeflight-water-${key}`, this.scene)
    const vertexData = new VertexData()
    vertexData.positions = positions
    vertexData.normals = normals
    vertexData.indices = indices
    vertexData.applyToMesh(mesh, false)
    mesh.setVerticesData(DEPTH_ATTRIBUTE, depth, false, 1)
    mesh.parent = parent
    mesh.material = this.waterMaterial
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.alphaIndex = 10
    mesh.freezeWorldMatrix()
    mesh.doNotSyncBoundingInfo = true
    return mesh
  }

  private plantTrees(key: number, x0: number, z0: number, size: number, parent: Mesh): Mesh[] {
    const cells = Math.floor(size / TREE_CELL)
    const matrices: number[][] = [[], []]
    const colours: number[][] = [[], []]
    const density = this.quality.treeDensity
    let planted = 0
    for (let j = 0; j < cells && planted < MAX_TREES; j++) {
      for (let i = 0; i < cells; i++) {
        const gx = Math.floor((x0 + i * TREE_CELL) / TREE_CELL)
        const gz = Math.floor((z0 + j * TREE_CELL) / TREE_CELL)
        const r1 = hash2(gx, gz, WORLD_SEED + 71) / 4294967296
        if (r1 > density) continue
        const r2 = hash2(gx, gz, WORLD_SEED + 72) / 4294967296
        const r3 = hash2(gx, gz, WORLD_SEED + 73) / 4294967296
        const r4 = hash2(gx, gz, WORLD_SEED + 74) / 4294967296
        const x = x0 + (i + r2) * TREE_CELL
        const z = z0 + (j + r3) * TREE_CELL
        if (townWeight(x, z) > 0.2) continue
        const forest = forestDensity(x, z)
        const hedge = fieldShade(x + 9, z) > 0.94 ? 0.5 : 0
        if (forest + hedge < 0.35 + r1 * 0.5) continue
        const h = terrainHeight(x, z)
        if (h < WATER_LEVEL + 1 || h > 1250) continue
        const conifer = r4 < 0.25 + Math.min(0.65, Math.max(0, (h - 250) / 600))
        const kind = conifer ? 0 : 1
        const height = conifer ? 12 + r2 * 16 : 10 + r2 * 12
        const width = height * (conifer ? 0.95 + r3 * 0.3 : 1.05 + r3 * 0.45)
        const yaw = r1 * 6.283
        const cy = Math.cos(yaw)
        const sy = Math.sin(yaw)
        const lean = (r3 - 0.5) * 0.06
        matrices[kind].push(cy * width, 0, -sy * width, 0, lean * height, height, 0, 0, sy * width, 0, cy * width, 0, x - x0, h - 0.4, z - z0, 1)
        const tone = 0.8 + r4 * 0.45
        const autumn = !conifer && r1 < 0.08 ? 1 : 0
        colours[kind].push(tone * (1 + autumn * 0.9), tone * (1 + autumn * 0.25), tone * (1 - autumn * 0.2), 1)
        if (++planted >= MAX_TREES) break
      }
    }
    const meshes: Mesh[] = []
    this.treeTemplates.forEach((template, kind) => {
      if (matrices[kind].length === 0) return
      const trees = template.clone(`${template.name}s-${key}`, null, true, false) as Mesh
      trees.makeGeometryUnique()
      trees.parent = parent
      trees.setEnabled(true)
      trees.thinInstanceSetBuffer('matrix', new Float32Array(matrices[kind]), 16, true)
      trees.thinInstanceSetBuffer('color', new Float32Array(colours[kind]), 4, true)
      trees.isPickable = false
      trees.alwaysSelectAsActiveMesh = false
      trees.thinInstanceRefreshBoundingInfo(false)
      meshes.push(trees)
    })
    return meshes
  }

  private evict(): void {
    const idle = [...this.tiles.values()].filter((tile) => !this.visible.has(tile)).sort((a, b) => a.lastUsed - b.lastUsed)
    let excess = this.tiles.size - CACHE_LIMIT
    for (const tile of idle) {
      if (excess <= 0) break
      this.disposeTile(tile)
      this.tiles.delete(tile.key)
      excess--
    }
  }

  private disposeTile(tile: Tile): void {
    for (const trees of tile.trees) trees.dispose()
    tile.water?.dispose()
    tile.mesh.dispose()
  }

  dispose(): void {
    for (const tile of this.tiles.values()) this.disposeTile(tile)
    this.tiles.clear()
    this.visible.clear()
    this.worker?.terminate()
    this.worker = null
    this.ready.clear()
    this.inflight.clear()
    for (const template of this.treeTemplates) template.dispose()
    this.treeMaterial.dispose()
    this.waterMaterial.dispose()
    this.material.dispose()
    this.detail?.dispose()
  }
}
