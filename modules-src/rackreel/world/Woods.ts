/**
 * Draws the lake country's planted things (trees, rocks, logs, bracken, cattails): one instanced mesh for each model, part and detail
 * level, refilled as the view moves with just the plants in sight, each at the detail its own distance needs. Fifteen thousand trees
 * cost some eighty meshes and only the few round the player their full models. A second set of instances, seen by the shadow maps alone,
 * holds what stands near enough to throw a shadow, in view or not.
 */
import type { Material } from '@babylonjs/core/Materials/material'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import '@babylonjs/core/Meshes/thinInstanceMesh'
import type { Observer } from '@babylonjs/core/Misc/observable'
import type { Nullable } from '@babylonjs/core/types'
import type { Scene } from '@babylonjs/core/scene'
import { linkGeometry } from './SharedGeometry'

const CELL = 32
const CELL_RADIUS = (CELL / 2) * Math.SQRT2
/** Half the height a cell's plants fill, above their ground. */
const CROWN_HALF = 11
/** Metres the player moves before the shadow set is gathered again, and how much farther it reaches to cover that. */
const SHADOW_STEP = 8

export interface PlantedPart {
  name: string
  /** One geometry per detail level, most detailed first. */
  meshes: readonly Mesh[]
  material: Material
  /** Four floats per plant (tint, wind phase), or null for a material that takes none. */
  tints: Float32Array | null
}

export interface Planting {
  name: string
  matrices: Float32Array
  parts: readonly PlantedPart[]
  /** Distance at which each level ends; the last is where the plant is gone. */
  steps: readonly number[]
  /** Detail level that throws the shadow, -1 for none. */
  shadow: number
}

interface Layer {
  planting: Planting
  /** Per level, per part. */
  drawn: Mesh[][]
  matrices: Float32Array[]
  tints: (Float32Array | null)[][]
  counts: number[]
  cast: { meshes: Mesh[]; matrices: Float32Array; tints: (Float32Array | null)[]; count: number } | null
}

interface Cell {
  x: number
  y: number
  z: number
  /** Triples of layer, first plant and one past the last. */
  runs: number[]
}

export class Woods {
  /** Shadow-only meshes; hand them to the shadow maps. */
  readonly casters: Mesh[] = []
  private readonly layers: Layer[] = []
  private cells: Cell[] = []
  private readonly byPlace = new Map<string, Cell>()
  private readonly observer: Nullable<Observer<Scene>>
  private readonly seen = new Float32Array(9)
  private readonly shadowAt = new Vector3(1e9, 0, 1e9)
  private readonly ahead = new Vector3()

  constructor(private readonly scene: Scene, plantings: readonly Planting[], private shadowReach: number) {
    for (const planting of plantings) this.plant(planting)
    this.observer = scene.onBeforeActiveMeshesEvaluationObservable.add(() => this.update())
  }

  /** Adds a kind of plant or stone; its shadow meshes join `casters`. */
  plant(planting: Planting): void {
    const cells = this.byPlace
    const count = planting.matrices.length / 16
    if (!count) return
    const key = (i: number) => Math.floor(planting.matrices[i * 16 + 12] / CELL) * 4096 + Math.floor(planting.matrices[i * 16 + 14] / CELL)
    const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => key(a) - key(b))
    const sorted = (source: Float32Array, stride: number) => {
      const out = new Float32Array(source.length)
      for (let i = 0; i < count; i++) out.set(source.subarray(order[i] * stride, (order[i] + 1) * stride), i * stride)
      return out
    }
    const matrices = sorted(planting.matrices, 16)
    const parts = planting.parts.map((part) => ({ ...part, tints: part.tints ? sorted(part.tints, 4) : null }))
    const own: Planting = { ...planting, matrices, parts }
    const layer: Layer = { planting: own, drawn: [], matrices: [], tints: [], counts: [], cast: null }
    planting.steps.forEach((_, level) => {
      const buffer = new Float32Array(count * 16)
      const tints = parts.map((part) => (part.tints ? new Float32Array(count * 4) : null))
      layer.matrices.push(buffer)
      layer.tints.push(tints)
      layer.counts.push(0)
      layer.drawn.push(parts.map((part, k) => this.mesh(`woods-${planting.name}-${part.name}-${level}`, part.meshes[level], part.material, buffer, tints[k])))
    })
    if (planting.shadow >= 0) {
      const buffer = new Float32Array(count * 16)
      const tints = parts.map((part) => (part.tints ? new Float32Array(count * 4) : null))
      const meshes = parts.map((part, k) => this.mesh(`woods-shadow-${planting.name}-${part.name}`, part.meshes[planting.shadow], part.material, buffer, tints[k]))
      for (const mesh of meshes) mesh.layerMask = 0
      layer.cast = { meshes, matrices: buffer, tints, count: 0 }
      this.casters.push(...meshes)
    }
    const at = this.layers.push(layer) - 1
    for (let i = 0; i < count;) {
      const x = Math.floor(matrices[i * 16 + 12] / CELL)
      const z = Math.floor(matrices[i * 16 + 14] / CELL)
      let end = i
      let low = Infinity
      let high = -Infinity
      while (end < count && Math.floor(matrices[end * 16 + 12] / CELL) === x && Math.floor(matrices[end * 16 + 14] / CELL) === z) {
        low = Math.min(low, matrices[end * 16 + 13])
        high = Math.max(high, matrices[end * 16 + 13])
        end++
      }
      const id = `${x},${z}`
      let cell = cells.get(id)
      if (!cell) cells.set(id, (cell = { x: (x + 0.5) * CELL, y: (low + high) / 2, z: (z + 0.5) * CELL, runs: [] }))
      cell.runs.push(at, i, end)
      i = end
    }
    this.cells = [...cells.values()]
    this.seen.fill(Number.NaN)
    this.shadowAt.set(1e9, 0, 1e9)
  }

  private mesh(name: string, source: Mesh, material: Material, matrices: Float32Array, tints: Float32Array | null): Mesh {
    const mesh = new Mesh(name, this.scene)
    linkGeometry(source, mesh)
    mesh.material = material
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.alwaysSelectAsActiveMesh = true
    mesh.doNotSyncBoundingInfo = true
    mesh.thinInstanceSetBuffer('matrix', matrices, 16, false)
    if (tints) {
      mesh.thinInstanceRegisterAttribute('instanceColor', 4)
      mesh.thinInstanceSetBuffer('instanceColor', tints, 4, false)
    }
    mesh.thinInstanceCount = 0
    mesh.isVisible = false
    mesh.freezeWorldMatrix()
    return mesh
  }

  /** Redraws everything on the next frame, after the detail distances or the shadow reach changed. */
  setReach(shadowReach: number): void {
    this.shadowReach = shadowReach
    this.seen.fill(Number.NaN)
    this.shadowAt.set(1e9, 0, 1e9)
  }

  setSteps(match: (name: string) => boolean, steps: readonly number[]): void {
    for (const layer of this.layers) if (match(layer.planting.name)) layer.planting.steps = steps
    this.seen.fill(Number.NaN)
  }

  update(): void {
    const camera = this.scene.activeCamera
    if (!camera) return
    const eye = camera.globalPosition
    camera.getDirectionToRef(FORWARD, this.ahead)
    const { ahead, seen } = this
    const wide = Math.tan(camera.fov / 2) * this.scene.getEngine().getAspectRatio(camera)
    const spread = Math.atan(Math.hypot(wide, Math.tan(camera.fov / 2)))
    const now = [eye.x, eye.y, eye.z, ahead.x * 50, ahead.y * 50, ahead.z * 50, spread * 50]
    let still = true
    for (let i = 0; i < now.length; i++) if (!(Math.abs(now[i] - seen[i]) < 0.02)) still = false
    if (still) return
    seen.set(now)
    if (Math.hypot(eye.x - this.shadowAt.x, eye.z - this.shadowAt.z) > SHADOW_STEP) this.gatherShadows(eye)
    this.gather(eye, ahead, spread)
  }

  private gather(eye: Vector3, ahead: Vector3, spread: number): void {
    const { layers, cells } = this
    for (const layer of layers) layer.counts.fill(0)
    const sin = Math.sin(spread)
    const cos = Math.cos(spread)
    for (const cell of cells) {
      const dx = cell.x - eye.x
      const dy = cell.y + CROWN_HALF - eye.y
      const dz = cell.z - eye.z
      const along = dx * ahead.x + dy * ahead.y + dz * ahead.z
      const off = Math.sqrt(Math.max(0, dx * dx + dy * dy + dz * dz - along * along))
      // Signed distance from the cone round the view, against the cell's bounding sphere.
      if (off * cos - along * sin > CELL_RADIUS + CROWN_HALF * 0.7) continue
      const flat = Math.hypot(dx, dz)
      const { runs } = cell
      for (let r = 0; r < runs.length; r += 3) {
        const layer = layers[runs[r]]
        const { steps } = layer.planting
        const nearest = levelAt(steps, flat - CELL_RADIUS)
        if (nearest >= steps.length) continue
        if (nearest === levelAt(steps, flat + CELL_RADIUS)) {
          this.copy(layer, nearest, runs[r + 1], runs[r + 2])
          continue
        }
        const m = layer.planting.matrices
        for (let i = runs[r + 1]; i < runs[r + 2]; i++) {
          const level = levelAt(steps, Math.hypot(m[i * 16 + 12] - eye.x, m[i * 16 + 14] - eye.z))
          if (level < steps.length) this.copy(layer, level, i, i + 1)
        }
      }
    }
    for (const layer of layers) for (let level = 0; level < layer.counts.length; level++) send(layer.drawn[level], layer.counts[level], layer.matrices[level], layer.tints[level])
  }

  private copy(layer: Layer, level: number, from: number, to: number): void {
    const at = layer.counts[level]
    const { matrices, parts } = layer.planting
    layer.matrices[level].set(matrices.subarray(from * 16, to * 16), at * 16)
    for (let k = 0; k < parts.length; k++) {
      const tints = parts[k].tints
      if (tints) layer.tints[level][k]!.set(tints.subarray(from * 4, to * 4), at * 4)
    }
    layer.counts[level] = at + to - from
  }

  private gatherShadows(eye: Vector3): void {
    this.shadowAt.copyFrom(eye)
    for (const layer of this.layers) if (layer.cast) layer.cast.count = 0
    const reach = this.shadowReach + SHADOW_STEP + CELL_RADIUS
    for (const cell of this.cells) {
      if (Math.hypot(cell.x - eye.x, cell.z - eye.z) > reach) continue
      for (let r = 0; r < cell.runs.length; r += 3) {
        const { cast, planting } = this.layers[cell.runs[r]]
        if (!cast) continue
        const from = cell.runs[r + 1]
        const to = cell.runs[r + 2]
        cast.matrices.set(planting.matrices.subarray(from * 16, to * 16), cast.count * 16)
        planting.parts.forEach((part, k) => { if (part.tints) cast.tints[k]!.set(part.tints.subarray(from * 4, to * 4), cast.count * 4) })
        cast.count += to - from
      }
    }
    for (const { cast } of this.layers) if (cast) send(cast.meshes, cast.count, cast.matrices, cast.tints)
  }

  dispose(): void {
    this.scene.onBeforeActiveMeshesEvaluationObservable.remove(this.observer)
    for (const layer of this.layers) for (const mesh of [...layer.drawn.flat(), ...(layer.cast?.meshes ?? [])]) mesh.dispose()
  }
}

const FORWARD = new Vector3(0, 0, 1)

/** Which detail level covers `distance`; `steps.length` when the plant is past its last. */
export function levelAt(steps: readonly number[], distance: number): number {
  let level = 0
  while (level < steps.length && distance >= steps[level]) level++
  return level
}

function send(meshes: readonly Mesh[], count: number, matrices: Float32Array, tints: readonly (Float32Array | null)[]): void {
  for (let k = 0; k < meshes.length; k++) {
    const mesh = meshes[k]
    mesh.isVisible = count > 0
    mesh.thinInstanceCount = count
    if (!count) continue
    mesh.thinInstancePartialBufferUpdate('matrix', matrices.subarray(0, count * 16), 0)
    const own = tints[k]
    if (own) mesh.thinInstancePartialBufferUpdate('instanceColor', own.subarray(0, count * 4), 0)
  }
}
