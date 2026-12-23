import type { Material } from '@babylonjs/core/Materials/material'
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import '@babylonjs/core/Meshes/thinInstanceMesh'
import '@babylonjs/core/Rendering/boundingBoxRenderer'
import type { EngineContext, TrunkCollider } from '../core/EngineSetup'
import type { ModelName, ModelTemplate } from '../core/ModelLibrary'
import { FloatBatch, composeInstance, crownColor, hash, writeTint } from './FoliagePlacement'
import type { GrassHole, Rgb, TreeKind } from './FoliagePlacement'
import type { FoliageLook, FoliageMaterial, FoliageShading } from './FoliageShader'
import { GrassField } from './GrassField'
import { LAKE_LEVELS, LAKE_TREES, leafTint, speciesOf } from './LakeFlora'
import type { LakeFlora } from './LakeFlora'
import type { LakeTier } from './LakeTier'
import { Woods } from './Woods'
import type { Group, PlantedPart, Planting } from './Woods'
import type { Stone } from './Lakefront'
import { linkGeometry } from './SharedGeometry'
import { HALF, HIGHWAY, Terrain, fbm, forestDensity, highwayCoord, lakeCoord, marshWeight, trailOffset } from './Terrain'

export const STAND_SIZE = 128
const STANDS = Math.round((HALF * 2) / STAND_SIZE)
const LAKE_SCATTER: Record<Scatter, readonly string[]> = { cattail: ['cattail'], fern: ['bracken'], rock: ['rock-a', 'rock-b', 'rock-c', 'rock-d'], log: ['log-a', 'stump-a'] }
const SHADOW_STAND_RADIUS = 150
const FLAGS = new URLSearchParams(typeof location === 'undefined' ? '' : location.search)
const USE_OCCLUSION = FLAGS.get('occ') !== '0'
const USE_LOD = FLAGS.get('lod') !== '0'
const USE_FREEZE = FLAGS.get('freeze') !== '0'
const USE_PARENT = FLAGS.get('parent') !== '0'

const TREE_KINDS: readonly TreeKind[] = ['pine', 'hardwood', 'birch']
type Scatter = 'fern' | 'rock' | 'log' | 'cattail'
const SCATTER: readonly Scatter[] = ['fern', 'rock', 'log', 'cattail']
const SCATTER_PARTS: Record<Scatter, [ModelName, string]> = { fern: ['fern', 'fronds'], rock: ['rock', 'rock'], log: ['log', 'log'], cattail: ['cattail', 'reeds'] }
const SCATTER_CUTOFF: Record<Scatter, number> = { fern: 120, rock: 340, log: 220, cattail: 170 }
const LOD_MODEL: Record<TreeKind, ModelName> = { pine: 'pine-lo', hardwood: 'hardwood-lo', birch: 'birch-lo' }
/** Trunk and crown of a kind share one sway, so the crown stays on the trunk; only the crown's leaves shiver. */
const TREE_SWAY: Record<TreeKind, Pick<FoliageLook, 'threshold' | 'range' | 'sway' | 'speed' | 'ripple'>> = {
  pine: { threshold: 1.2, range: 15, sway: 0.26, speed: 0.9, ripple: 0.05 },
  hardwood: { threshold: 1.0, range: 11, sway: 0.2, speed: 0.8, ripple: 0.05 },
  birch: { threshold: 1.0, range: 10.5, sway: 0.3, speed: 1.0, ripple: 0.05 },
}
const WHITE: Rgb = [1, 1, 1]

export interface Stand {
  node: TransformNode
  center: Vector3
  /** Half the stand's width: host worlds plant wider stands than the lake country's 128 m. */
  half: number
  casters: Mesh[]
  meshes: Mesh[]
}

export class Foliage {
  readonly stands: Stand[] = []
  readonly colliders: TrunkCollider[] = []
  readonly grassHoles: GrassHole[] = []
  /** A host world's fixed shadow casters near `focus`. Return the same array until the set changes. */
  hostCasters: ((focus: Vector3) => readonly AbstractMesh[]) | null = null
  private hostList: readonly AbstractMesh[] | null = null
  readonly grass: GrassField
  /** Called for every stand planted after the woods were built (a host world's trees), so the host can cull it. */
  onStand: ((stand: Stand) => void) | null = null
  private treeLow = 115
  private treeOut = 640
  private shadowStands = new Set<Stand>()
  private shadowsStale = true
  private primed = false
  /** The standalone lake country's trees and scatter; host worlds plant in stands instead. */
  readonly woods: Woods | null = null
  private readonly lakeLook: boolean
  private treeSteps: readonly number[] = [115, 310, 1400]
  /** What `plantTrees` put in `woods`, by the stand it handed out. */
  private readonly hosted = new Map<Stand, Group[]>()
  private readonly lakeTrees: { matrices: FloatBatch; trunk: FloatBatch; crown: FloatBatch; model: string }[] = []
  private readonly lakeProps: { matrices: FloatBatch; tints: FloatBatch; model: string; kind: Scatter }[] = []
  private readonly treeMatrices: Record<TreeKind, FloatBatch> = { pine: new FloatBatch(4096), hardwood: new FloatBatch(4096), birch: new FloatBatch(1024) }
  private readonly trunkTints: Record<TreeKind, FloatBatch> = { pine: new FloatBatch(1024), hardwood: new FloatBatch(1024), birch: new FloatBatch(256) }
  private readonly crownTints: Record<TreeKind, FloatBatch> = { pine: new FloatBatch(1024), hardwood: new FloatBatch(1024), birch: new FloatBatch(256) }
  private readonly scatterMatrices: Record<Scatter, FloatBatch> = { fern: new FloatBatch(4096), rock: new FloatBatch(256), log: new FloatBatch(256), cattail: new FloatBatch(4096) }
  private readonly scatterTints: Record<Scatter, FloatBatch> = { fern: new FloatBatch(1024), rock: new FloatBatch(16), log: new FloatBatch(16), cattail: new FloatBatch(1024) }

  constructor(private readonly ctx: EngineContext, private readonly terrain: Terrain, private readonly models: Map<ModelName, ModelTemplate>, private readonly keepClear: Vector3[], private readonly shading: FoliageShading, private readonly flora: LakeFlora | null = null) {
    this.lakeLook = flora !== null
    for (let sj = 0; sj < STANDS; sj++) for (let si = 0; si < STANDS; si++) this.buildStand(si, sj)
    if (flora) this.woods = this.plantWoods(flora)
    this.grass = new GrassField(ctx, terrain, flora ? flora.mesh('turf', 'blades') : this.models.get('grass')!.parts.get('blades')!.mesh, shading, this.grassHoles, flora)
  }

  private clear(x: number, z: number, r: number): boolean {
    for (const c of this.keepClear) if ((c.x - x) ** 2 + (c.z - z) ** 2 < r * r) return false
    return true
  }

  /** True within `pad` metres of a host world's road or lot (TerrainShape.roadClear). */
  private roadNear(x: number, z: number, pad: number): boolean {
    const clear = this.terrain.shape.roadClear
    return clear ? clear(x, z) < pad : false
  }

  private trunkMaterial(kind: TreeKind): FoliageMaterial {
    return this.shading.material(`${kind}-trunk`, { ...TREE_SWAY[kind], ambient: 0.3 })
  }

  private crownMaterial(kind: TreeKind): FoliageMaterial {
    const source = this.models.get(kind)!.parts.get('crown')!.mesh.material as StandardMaterial
    return this.shading.material(`${kind}-crown`, { ...TREE_SWAY[kind], flutter: 0.035, twoSided: true, translucency: this.lakeLook ? 0.38 : 0.25, upward: this.lakeLook ? 0.22 : 0, ambient: this.lakeLook ? 0.26 : 0, texture: source.diffuseTexture ?? undefined })
  }

  private scatterMaterial(kind: Scatter, source: Mesh): Material {
    if (kind === 'fern') return this.shading.material('fern', { threshold: 0.04, range: 0.5, sway: 0.07, speed: 1.6, ripple: 0.3, flutter: 0.008, twoSided: true, upward: 0.3, translucency: 0.2, ambient: 0.3 })
    if (kind === 'cattail') return this.shading.material('cattail', { threshold: 0.1, range: 1.7, sway: 0.17, speed: 1.3, ripple: 0.25, flutter: 0.004, twoSided: true, upward: 0.2, translucency: 0.15, ambient: 0.3 })
    return source.material!
  }

  private buildStand(si: number, sj: number): void {
    const x0 = -HALF + si * STAND_SIZE
    const z0 = -HALF + sj * STAND_SIZE
    for (const kind of TREE_KINDS) {
      this.treeMatrices[kind].reset()
      this.trunkTints[kind].reset()
      this.crownTints[kind].reset()
    }
    for (const kind of SCATTER) {
      this.scatterMatrices[kind].reset()
      this.scatterTints[kind].reset()
    }
    const treeCell = 6.5
    for (let gz = 0; gz < STAND_SIZE / treeCell; gz++) {
      for (let gx = 0; gx < STAND_SIZE / treeCell; gx++) {
        const cx = x0 + gx * treeCell
        const cz = z0 + gz * treeCell
        const x = cx + hash(cx, cz, 1) * treeCell
        const z = cz + hash(cx, cz, 2) * treeCell
        const density = forestDensity(x, z)
        const h = this.terrain.heightAt(x, z)
        if (h < 0.9 || this.terrain.slopeAt(x, z) > 0.75 || !this.clear(x, z, 11) || this.roadNear(x, z, 4)) continue
        if (hash(cx, cz, 3) > density * 0.92 + 0.012) continue
        const zone = fbm(x * 0.006 + 40, z * 0.006 - 13, 3, 61)
        const pick = hash(cx, cz, 4)
        const kind: TreeKind = pick < 0.12 ? 'birch' : zone + (pick - 0.5) * 0.5 > -0.05 ? 'pine' : 'hardwood'
        const scale = 0.72 + hash(cx, cz, 5) * 0.55
        const yaw = hash(cx, cz, 6) * Math.PI * 2
        const model = this.lakeLook ? LAKE_TREES[kind][Math.floor(hash(cx, cz, 70) * LAKE_TREES[kind].length)] : ''
        const grown = this.lakeLook ? this.treeBatch(model) : null
        const matrices = grown?.matrices ?? this.treeMatrices[kind]
        const at = matrices.reserve(16)
        composeInstance(matrices.data, at, x, h - 0.15, z, yaw, scale, scale * (0.9 + hash(cx, cz, 9) * 0.25), scale, (hash(cx, cz, 7) - 0.5) * 0.06, (hash(cx, cz, 8) - 0.5) * 0.06)
        const phase = hash(cx, cz, 50)
        const trunk = grown?.trunk ?? this.trunkTints[kind]
        const trunkAt = trunk.reserve(4)
        writeTint(trunk.data, trunkAt, WHITE, cx, cz, 31, 0.14, phase)
        const crown = grown?.crown ?? this.crownTints[kind]
        const crownAt = crown.reserve(4)
        writeTint(crown.data, crownAt, this.lakeLook ? leafTint(speciesOf(model), cx, cz) : crownColor(kind, cx, cz), cx, cz, 41, kind === 'pine' ? 0.16 : 0.12, phase)
        const r = (kind === 'birch' ? 0.25 : kind === 'pine' ? 0.34 : 0.42) * scale + 0.25
        this.colliders.push({ x, z, r, min: new Vector3(x - r, h - 1, z - r), max: new Vector3(x + r, h + 12, z + r) })
      }
    }
    const fineCell = 3.2
    for (let gz = 0; gz < STAND_SIZE / fineCell; gz++) {
      for (let gx = 0; gx < STAND_SIZE / fineCell; gx++) {
        const cx = x0 + gx * fineCell
        const cz = z0 + gz * fineCell
        const x = cx + hash(cx, cz, 11) * fineCell
        const z = cz + hash(cx, cz, 12) * fineCell
        const h = this.terrain.heightAt(x, z)
        const roll = hash(cx, cz, 13)
        const { s, angle } = lakeCoord(x, z)
        if (h > -0.5 && h < 0.7 && s > 0.85 && s < 1.6) {
          const marsh = marshWeight(angle)
          if (roll < 0.18 + marsh * 0.6) this.scatter('cattail', cx, cz, x, h - 0.05, z, roll * 40, 0.8 + hash(cx, cz, 14) * 0.5)
          continue
        }
        if (h < 0.9 || !this.clear(x, z, 6) || trailOffset(x, z) < 3 || highwayCoord(x, z).across < HIGHWAY.halfWidth + 3 || this.roadNear(x, z, 2.5)) continue
        const density = forestDensity(x, z)
        if (roll < density * 0.32) {
          this.scatter('fern', cx, cz, x, h - 0.05, z, roll * 60, 0.75 + hash(cx, cz, 15) * 0.7)
        } else if (roll > 0.993 - this.terrain.slopeAt(x, z) * 0.02) {
          const sc = 0.5 + hash(cx, cz, 16) * 1.3
          this.scatter('rock', cx, cz, x, h - 0.25 * sc, z, roll * 90, sc, sc * (0.7 + hash(cx, cz, 17) * 0.5))
          const r = 1.05 * sc
          this.colliders.push({ x, z, r, min: new Vector3(x - r, h - 1, z - r), max: new Vector3(x + r, h + 2, z + r) })
        } else if (roll > 0.985 && density > 0.5) {
          this.scatter('log', cx, cz, x, h - 0.05, z, roll * 70, 0.8 + hash(cx, cz, 18) * 0.4)
        }
      }
    }
    if (this.lakeLook) return
    const node = new TransformNode(`stand_${si}_${sj}`, this.ctx.scene)
    const stand: Stand = { node, center: new Vector3(x0 + STAND_SIZE / 2, 0, z0 + STAND_SIZE / 2), half: STAND_SIZE / 2, casters: [], meshes: [] }
    for (const kind of TREE_KINDS) {
      if (!this.treeMatrices[kind].length) continue
      const matrices = this.treeMatrices[kind].toArray()
      this.addTree(stand, kind, 'trunk', matrices, this.trunkTints[kind].toArray(), this.trunkMaterial(kind))
      this.addTree(stand, kind, 'crown', matrices, this.crownTints[kind].toArray(), this.crownMaterial(kind))
    }
    for (const kind of SCATTER) {
      const batch = this.scatterMatrices[kind]
      if (!batch.length) continue
      const [model, part] = SCATTER_PARTS[kind]
      const source = this.models.get(model)!.parts.get(part)!.mesh
      const swaying = kind === 'fern' || kind === 'cattail'
      const mesh = this.thinMesh(stand, kind, source, batch.toArray(), swaying ? this.scatterTints[kind].toArray() : null, this.scatterMaterial(kind, source))
      if (USE_LOD) mesh.addLODLevel(SCATTER_CUTOFF[kind], null)
      if (!swaying) stand.casters.push(mesh)
    }
    this.stands.push(stand)
  }

  private treeBatch(model: string) {
    let batch = this.lakeTrees.find((b) => b.model === model)
    if (!batch) this.lakeTrees.push((batch = { model, matrices: new FloatBatch(1024), trunk: new FloatBatch(256), crown: new FloatBatch(256) }))
    return batch
  }

  private treePlanting(flora: LakeFlora, batch: typeof this.lakeTrees[number]): Planting {
    const species = speciesOf(batch.model)
    const sway = TREE_SWAY[species === 'fir' ? 'pine' : species === 'birch' ? 'birch' : 'hardwood']
    const levels = (part: string) => LAKE_LEVELS.map((level) => flora.mesh(batch.model + level, part))
    const bark = flora.plant(`${species}-bark`, `${species}-bark`, { ...sway, solid: true })
    const leaves = flora.plant(`${species}-leaves`, `${species}-leaves`, { ...sway, flutter: species === 'fir' ? 0.015 : 0.05, twoSided: true, volume: true, translucency: species === 'fir' ? 0.16 : 0.5 })
    const parts: PlantedPart[] = [{ name: 'trunk', meshes: levels('trunk'), material: bark, tints: batch.trunk.toArray() }, { name: 'crown', meshes: levels('crown'), material: leaves, tints: batch.crown.toArray() }]
    return { name: batch.model, matrices: batch.matrices.toArray(), steps: this.treeSteps, shadow: 1, parts }
  }

  private plantWoods(flora: LakeFlora): Woods {
    const plantings: Planting[] = this.lakeTrees.map((batch) => this.treePlanting(flora, batch))
    for (const batch of this.lakeProps) {
      const sways = batch.kind === 'fern' || batch.kind === 'cattail'
      const [model, part] = SCATTER_PARTS[batch.kind]
      const mesh = batch.kind === 'cattail' ? this.models.get(model)!.parts.get(part)!.mesh : flora.mesh(batch.model, batch.kind === 'fern' ? 'fronds' : part)
      const material = batch.kind === 'fern'
        ? flora.plant('bracken', 'frond', { threshold: 0.04, range: 0.7, sway: 0.08, speed: 1.6, ripple: 0.3, flutter: 0.008, twoSided: true, volume: true, translucency: 0.45 })
        : this.scatterMaterial(batch.kind, mesh)
      plantings.push({ name: batch.model, matrices: batch.matrices.toArray(), steps: [SCATTER_CUTOFF[batch.kind]], shadow: sways ? -1 : 0, parts: [{ name: batch.kind, meshes: [mesh], material, tints: sways ? batch.tints.toArray() : null }] })
    }
    const woods = new Woods(this.ctx.scene, plantings, 240)
    this.shading.lightProbe ??= woods.casters[0]
    return woods
  }

  /** Scanned cobbles along the shore (`Lakefront.ts`). */
  layStones(flora: LakeFlora, stones: readonly Stone[]): void {
    LAKE_SCATTER.rock.forEach((model, k) => {
      const own = stones.filter((_, i) => i % LAKE_SCATTER.rock.length === k)
      const mesh = flora.mesh(model, 'rock')
      const size = mesh.getBoundingInfo().boundingBox.extendSize
      const matrices = new Float32Array(own.length * 16)
      own.forEach((stone, i) => {
        const scale = stone.size / (2 * Math.max(size.x, size.z))
        composeInstance(matrices, i * 16, stone.x, stone.y, stone.z, stone.yaw, scale, scale * 0.8, scale)
      })
      this.woods!.plant({ name: `cobble-${k}`, matrices, steps: [95], shadow: -1, parts: [{ name: 'rock', meshes: [mesh], material: mesh.material!, tints: null }] })
    })
  }

  private setTreeSteps(steps: readonly number[]): void {
    this.treeSteps = steps
    this.woods?.setSteps((name) => /^(fir|maple|oak|birch)-/.test(name), steps)
  }

  /** The lake country's detail for a Graphics preset: how far each tree model and the shadows reach. */
  setTier(tier: LakeTier): void {
    this.setTreeSteps(tier.trees)
    this.woods?.setReach(tier.shadowReach)
  }

  /**
   * Trees a host world places itself (Fox Lake's yards and the forest ring
   * around town), built like the lake country's stands: same models, sway,
   * tints, far versions and cached shadows. Trunk colliders are the host's.
   */
  /**
   * Plants trees grouped in square stands `standSize` metres wide (wider stands for far-reaching woods mean fewer meshes)
   * and returns the stands made, which `removeTrees` takes down again.
   */
  plantTrees(spots: readonly { x: number; y: number; z: number; kind: TreeKind; scale: number; yaw: number }[], standSize = STAND_SIZE): Stand[] {
    const made: Stand[] = []
    const cells = new Map<string, typeof spots[number][]>()
    for (const s of spots) {
      const key = `${Math.floor(s.x / standSize)},${Math.floor(s.z / standSize)}`
      let list = cells.get(key)
      if (!list) cells.set(key, (list = []))
      list.push(s)
    }
    if (this.woods && this.flora) {
      for (const [key, list] of cells) made.push(this.plantHosted(this.woods, this.flora, key, list, standSize))
      this.shadowsStale = true
      return made
    }
    for (const [key, list] of cells) {
      for (const kind of TREE_KINDS) {
        this.treeMatrices[kind].reset()
        this.trunkTints[kind].reset()
        this.crownTints[kind].reset()
      }
      for (const t of list) {
        const cx = Math.round(t.x * 10) / 10
        const cz = Math.round(t.z * 10) / 10
        const matrices = this.treeMatrices[t.kind]
        const at = matrices.reserve(16)
        composeInstance(matrices.data, at, t.x, t.y - 0.15, t.z, t.yaw, t.scale, t.scale * (0.9 + hash(cx, cz, 9) * 0.25), t.scale, (hash(cx, cz, 7) - 0.5) * 0.06, (hash(cx, cz, 8) - 0.5) * 0.06)
        const phase = hash(cx, cz, 50)
        const trunk = this.trunkTints[t.kind]
        writeTint(trunk.data, trunk.reserve(4), WHITE, cx, cz, 31, 0.14, phase)
        const crown = this.crownTints[t.kind]
        writeTint(crown.data, crown.reserve(4), crownColor(t.kind, cx, cz), cx, cz, 41, t.kind === 'pine' ? 0.16 : 0.12, phase)
      }
      const [ci, cj] = key.split(',').map(Number)
      const node = new TransformNode(`hosted_${ci}_${cj}`, this.ctx.scene)
      const stand: Stand = { node, center: new Vector3((ci + 0.5) * standSize, 0, (cj + 0.5) * standSize), half: standSize / 2, casters: [], meshes: [] }
      for (const kind of TREE_KINDS) {
        if (!this.treeMatrices[kind].length) continue
        const matrices = this.treeMatrices[kind].toArray()
        this.addTree(stand, kind, 'trunk', matrices, this.trunkTints[kind].toArray(), this.trunkMaterial(kind))
        this.addTree(stand, kind, 'crown', matrices, this.crownTints[kind].toArray(), this.crownMaterial(kind))
      }
      this.stands.push(stand)
      made.push(stand)
      this.onStand?.(stand)
    }
    this.shadowsStale = true
    return made
  }

  /** The scanned trees for one stand. They live in `woods`, so the stand itself holds no meshes and needs no culling. */
  private plantHosted(woods: Woods, flora: LakeFlora, key: string, list: readonly { x: number; y: number; z: number; kind: TreeKind; scale: number; yaw: number }[], standSize: number): Stand {
    const batches = new Map<string, typeof this.lakeTrees[number]>()
    for (const t of list) {
      const cx = Math.round(t.x * 10) / 10
      const cz = Math.round(t.z * 10) / 10
      const model = LAKE_TREES[t.kind][Math.floor(hash(cx, cz, 70) * LAKE_TREES[t.kind].length)]
      let batch = batches.get(model)
      if (!batch) batches.set(model, (batch = { model, matrices: new FloatBatch(1024), trunk: new FloatBatch(256), crown: new FloatBatch(256) }))
      const at = batch.matrices.reserve(16)
      composeInstance(batch.matrices.data, at, t.x, t.y - 0.15, t.z, t.yaw, t.scale, t.scale * (0.9 + hash(cx, cz, 9) * 0.25), t.scale, (hash(cx, cz, 7) - 0.5) * 0.06, (hash(cx, cz, 8) - 0.5) * 0.06)
      const phase = hash(cx, cz, 50)
      const trunkAt = batch.trunk.reserve(4)
      writeTint(batch.trunk.data, trunkAt, WHITE, cx, cz, 31, 0.14, phase)
      const crownAt = batch.crown.reserve(4)
      writeTint(batch.crown.data, crownAt, leafTint(speciesOf(model), cx, cz), cx, cz, 41, t.kind === 'pine' ? 0.16 : 0.12, phase)
    }
    const [ci, cj] = key.split(',').map(Number)
    const stand: Stand = { node: new TransformNode(`hosted_${ci}_${cj}`, this.ctx.scene), center: new Vector3((ci + 0.5) * standSize, 0, (cj + 0.5) * standSize), half: standSize / 2, casters: [], meshes: [] }
    const groups: Group[] = []
    for (const batch of batches.values()) {
      const group = woods.add(this.treePlanting(flora, batch))
      if (group) groups.push(group)
    }
    this.hosted.set(stand, groups)
    this.shading.lightProbe ??= woods.casters[0] ?? null
    this.stands.push(stand)
    this.onStand?.(stand)
    return stand
  }

  /** Takes down stands `plantTrees` made (a host world dropping woods far behind the player); their meshes leave the scene. */
  removeTrees(stands: readonly Stand[]): void {
    const gone = new Set<Group>()
    for (const stand of stands) {
      const at = this.stands.indexOf(stand)
      if (at < 0) continue
      for (const group of this.hosted.get(stand) ?? []) gone.add(group)
      this.hosted.delete(stand)
      this.stands.splice(at, 1)
      this.shadowStands.delete(stand)
      for (const mesh of stand.meshes) {
        if (this.shading.lightProbe === mesh) this.shading.lightProbe = null
        mesh.dispose()
      }
      stand.node.dispose()
    }
    this.woods?.remove(gone)
    this.shadowsStale = true
  }

  /** Trees swap to their low models at `low` metres and are gone at `out`, for every stand now and later. */
  setTreeDistances(low: number, out: number): void {
    this.treeLow = low
    this.treeOut = out
    if (this.woods) this.setTreeSteps([low * 0.37, low, out])
    for (const stand of this.stands) {
      for (const mesh of stand.casters) {
        const levels = mesh.getLODLevels()
        for (const level of levels) level.distanceOrScreenCoverage = level.mesh ? low : out
        levels.sort((a, b) => b.distanceOrScreenCoverage - a.distanceOrScreenCoverage)
      }
    }
  }

  private scatter(kind: Scatter, cx: number, cz: number, x: number, y: number, z: number, yaw: number, scale: number, sy = scale): void {
    if (this.lakeLook) {
      const choices = LAKE_SCATTER[kind]
      const model = choices[Math.floor(hash(cx, cz, 72) * choices.length)]
      let batch = this.lakeProps.find((b) => b.model === model)
      if (!batch) this.lakeProps.push((batch = { model, kind, matrices: new FloatBatch(1024), tints: new FloatBatch(256) }))
      const at = batch.matrices.reserve(16)
      composeInstance(batch.matrices.data, at, x, y, z, yaw, scale, sy, scale)
      const tintAt = batch.tints.reserve(4)
      writeTint(batch.tints.data, tintAt, WHITE, cx, cz, kind === 'cattail' ? 71 : 61, 0.2, hash(cx, cz, 60))
      return
    }
    const matrices = this.scatterMatrices[kind]
    const at = matrices.reserve(16)
    composeInstance(matrices.data, at, x, y, z, yaw, scale, sy, scale)
    if (kind !== 'fern' && kind !== 'cattail') return
    const tints = this.scatterTints[kind]
    const tintAt = tints.reserve(4)
    writeTint(tints.data, tintAt, WHITE, cx, cz, kind === 'fern' ? 61 : 71, 0.22, hash(cx, cz, 60))
  }

  private addTree(stand: Stand, kind: TreeKind, part: string, matrices: Float32Array, tints: Float32Array, material: Material): void {
    const hi = this.thinMesh(stand, `${kind}-${part}`, this.models.get(kind)!.parts.get(part)!.mesh, matrices, tints, material)
    const lo = this.thinMesh(stand, `${kind}-${part}-lo`, this.models.get(LOD_MODEL[kind])!.parts.get(part)!.mesh, matrices, tints, material, true)
    if (USE_LOD) {
      hi.addLODLevel(this.treeLow, lo)
      hi.addLODLevel(this.treeOut, null)
    } else lo.setEnabled(false)
    stand.casters.push(hi)
  }

  private thinMesh(stand: Stand, name: string, source: Mesh, matrices: Float32Array, tints: Float32Array | null, material: Material, isLod = false): Mesh {
    const mesh = new Mesh(`${stand.node.name}-${name}`, this.ctx.scene)
    linkGeometry(source, mesh)
    mesh.material = material
    if (USE_PARENT) mesh.parent = stand.node
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.thinInstanceSetBuffer('matrix', matrices, 16, true)
    if (tints) {
      mesh.thinInstanceRegisterAttribute('instanceColor', 4)
      mesh.thinInstanceSetBuffer('instanceColor', tints, 4, true)
    }
    if (!isLod && USE_OCCLUSION) {
      mesh.occlusionType = AbstractMesh.OCCLUSION_TYPE_OPTIMISTIC
      mesh.occlusionQueryAlgorithmType = AbstractMesh.OCCLUSION_ALGORITHM_TYPE_CONSERVATIVE
      mesh.occlusionRetryCount = 2
    }
    if (USE_FREEZE) {
      mesh.freezeWorldMatrix()
      mesh.doNotSyncBoundingInfo = true
    }
    stand.meshes.push(mesh)
    this.shading.lightProbe ??= mesh
    return mesh
  }

  updateGrass(center: Vector3): void {
    if (this.primed) {
      this.grass.update(center)
      return
    }
    this.primed = true
    this.grass.prime(center)
  }

  private nearFocus(stand: Stand, focus: Vector3): boolean {
    const dx = Math.max(Math.abs(stand.center.x - focus.x) - stand.half, 0)
    const dz = Math.max(Math.abs(stand.center.z - focus.z) - stand.half, 0)
    return dx * dx + dz * dz < SHADOW_STAND_RADIUS * SHADOW_STAND_RADIUS
  }

  /** Trees, rocks and logs near `focus` go to the cached shadow layer; `moving` (the hunter, animals, vehicles) to the layer redrawn as they move. */
  updateShadowCasters(focus: Vector3, moving: AbstractMesh[]): void {
    const stands = this.stands
    const current = this.shadowStands
    let count = 0
    let changed = this.shadowsStale
    for (let i = 0; i < stands.length; i++) {
      if (!this.nearFocus(stands[i], focus)) continue
      count++
      if (!current.has(stands[i])) changed = true
    }
    const hosted = this.hostCasters?.(focus) ?? null
    if (hosted !== this.hostList) changed = true
    this.hostList = hosted
    const layers = this.ctx.shadowLayers
    if (changed || count !== current.size) {
      this.shadowsStale = false
      current.clear()
      const fixed: AbstractMesh[] = []
      for (let i = 0; i < stands.length; i++) {
        if (!this.nearFocus(stands[i], focus)) continue
        current.add(stands[i])
        for (const mesh of stands[i].casters) fixed.push(mesh)
      }
      if (hosted) for (const mesh of hosted) fixed.push(mesh)
      if (this.woods) fixed.push(...this.woods.casters)
      layers.setFixed(fixed)
    }
    layers.setMoving(moving)
  }

  forceShadowRefresh(): void {
    this.shadowsStale = true
  }

  dispose(): void {
    this.grass.dispose()
    for (const stand of this.stands) {
      for (const mesh of stand.meshes) mesh.dispose()
      stand.node.dispose()
    }
    this.stands.length = 0
    this.woods?.dispose()
    this.shadowStands.clear()
  }
}
