/**
 * Draws the lake country's planted things (trees, rocks, logs, bracken, cattails): one instanced mesh for each model, part and detail
 * level, refilled as the view moves with just the plants in sight, each at the detail its own distance needs. Fifteen thousand trees
 * cost some eighty meshes and only the few round the player their full models. A second set of instances, seen by the shadow maps alone,
 * holds what stands near enough to throw a shadow, in view or not.
 *
 * Plants come in groups. A host world adds and takes away whole woods as the player travels; groups of the same kind share its meshes.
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

/** Plants added together, sorted by cell; `remove` takes them away again. */
export interface Group {
  layer: Layer
  matrices: Float32Array
  /** Per part. */
  tints: (Float32Array | null)[]
}

interface Layer {
  planting: Planting
  /** Plants in all groups, and how many the buffers hold. */
  count: number
  room: number
  /** Per level, per part. */
  drawn: Mesh[][]
  matrices: Float32Array[]
  tints: (Float32Array | null)[][]
  counts: number[]
  cast: { meshes: Mesh[]; matrices: Float32Array; tints: (Float32Array | null)[]; count: number } | null
}

interface Run {
  group: Group
  from: number
  to: number
  low: number
  high: number
}

interface Cell {
  x: number
  y: number
  z: number
  runs: Run[]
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
    this.add(planting)
  }

  /** Adds plants. The first group of a name brings its models and materials; later ones join its meshes. */
  add(planting: Planting): Group | null {
    const cells = this.byPlace
    const count = planting.matrices.length / 16
    if (!count) return null
    const key = (i: number) => Math.floor(planting.matrices[i * 16 + 12] / CELL) * 4096 + Math.floor(planting.matrices[i * 16 + 14] / CELL)
    const order = Array.from({ length: count }, (_, i) => i).sort((a, b) => key(a) - key(b))
    const sorted = (source: Float32Array, stride: number) => {
      const out = new Float32Array(source.length)
      for (let i = 0; i < count; i++) out.set(source.subarray(order[i] * stride, (order[i] + 1) * stride), i * stride)
      return out
    }
    const matrices = sorted(planting.matrices, 16)
    const tints = planting.parts.map((part) => (part.tints ? sorted(part.tints, 4) : null))
    const layer = this.layers.find((l) => l.planting.name === planting.name) ?? this.layer(planting)
    const group: Group = { layer, matrices, tints }
    layer.count += count
    if (layer.count > layer.room) this.widen(layer, layer.room ? Math.ceil(layer.count * 1.5) : layer.count)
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
      if (!cell) cells.set(id, (cell = { x: (x + 0.5) * CELL, y: 0, z: (z + 0.5) * CELL, runs: [] }))
      cell.runs.push({ group, from: i, to: end, low, high })
      settle(cell)
      i = end
    }
    this.replanted()
    return group
  }

  /** Takes groups away. Their meshes stay for the next group of the same kind. */
  remove(groups: ReadonlySet<Group>): void {
    if (!groups.size) return
    for (const group of groups) group.layer.count -= group.matrices.length / 16
    for (const [id, cell] of this.byPlace) {
      const left = cell.runs.filter((run) => !groups.has(run.group))
      if (left.length === cell.runs.length) continue
      cell.runs = left
      if (left.length) settle(cell)
      else this.byPlace.delete(id)
    }
    this.replanted()
  }

  private replanted(): void {
    this.cells = [...this.byPlace.values()]
    this.seen.fill(Number.NaN)
    this.shadowAt.set(1e9, 0, 1e9)
  }

  private layer(planting: Planting): Layer {
    const { name, parts, steps, shadow } = planting
    const layer: Layer = { planting, count: 0, room: 0, drawn: [], matrices: [], tints: [], counts: steps.map(() => 0), cast: null }
    steps.forEach((_, level) => layer.drawn.push(parts.map((part) => this.mesh(`woods-${name}-${part.name}-${level}`, part.meshes[level], part.material))))
    if (shadow >= 0) {
      const meshes = parts.map((part) => this.mesh(`woods-shadow-${name}-${part.name}`, part.meshes[shadow], part.material))
      for (const mesh of meshes) mesh.layerMask = 0
      layer.cast = { meshes, matrices: new Float32Array(0), tints: [], count: 0 }
      this.casters.push(...meshes)
    }
    this.layers.push(layer)
    return layer
  }

  /** Gives a layer's meshes buffers for `room` plants. */
  private widen(layer: Layer, room: number): void {
    layer.room = room
    const fresh = (meshes: readonly Mesh[]) => {
      const matrices = new Float32Array(room * 16)
      const tints = layer.planting.parts.map((part) => (part.tints ? new Float32Array(room * 4) : null))
      meshes.forEach((mesh, k) => {
        mesh.thinInstanceSetBuffer('matrix', matrices, 16, false)
        const own = tints[k]
        if (own) {
          mesh.thinInstanceRegisterAttribute('instanceColor', 4)
          mesh.thinInstanceSetBuffer('instanceColor', own, 4, false)
        }
        mesh.thinInstanceCount = 0
        mesh.isVisible = false
      })
      return { matrices, tints }
    }
    layer.drawn.forEach((meshes, level) => {
      const { matrices, tints } = fresh(meshes)
      layer.matrices[level] = matrices
      layer.tints[level] = tints
    })
    if (layer.cast) Object.assign(layer.cast, fresh(layer.cast.meshes), { count: 0 })
  }

  private mesh(name: string, source: Mesh, material: Material): Mesh {
    const mesh = new Mesh(name, this.scene)
    linkGeometry(source, mesh)
    mesh.material = material
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.alwaysSelectAsActiveMesh = true
    mesh.doNotSyncBoundingInfo = true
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
      for (const { group, from, to } of cell.runs) {
        const { layer } = group
        const { steps } = layer.planting
        const nearest = levelAt(steps, flat - CELL_RADIUS)
        if (nearest >= steps.length) continue
        if (nearest === levelAt(steps, flat + CELL_RADIUS)) {
          this.copy(group, nearest, from, to)
          continue
        }
        const m = group.matrices
        for (let i = from; i < to; i++) {
          const level = levelAt(steps, Math.hypot(m[i * 16 + 12] - eye.x, m[i * 16 + 14] - eye.z))
          if (level < steps.length) this.copy(group, level, i, i + 1)
        }
      }
    }
    for (const layer of layers) for (let level = 0; level < layer.counts.length; level++) send(layer.drawn[level], layer.counts[level], layer.matrices[level], layer.tints[level])
  }

  private copy(group: Group, level: number, from: number, to: number): void {
    const { layer } = group
    const at = layer.counts[level]
    layer.matrices[level].set(group.matrices.subarray(from * 16, to * 16), at * 16)
    for (let k = 0; k < group.tints.length; k++) {
      const tints = group.tints[k]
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
      for (const { group, from, to } of cell.runs) {
        const { cast } = group.layer
        if (!cast) continue
        cast.matrices.set(group.matrices.subarray(from * 16, to * 16), cast.count * 16)
        group.tints.forEach((tints, k) => { if (tints) cast.tints[k]!.set(tints.subarray(from * 4, to * 4), cast.count * 4) })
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

function settle(cell: Cell): void {
  let low = Infinity
  let high = -Infinity
  for (const run of cell.runs) {
    low = Math.min(low, run.low)
    high = Math.max(high, run.high)
  }
  cell.y = (low + high) / 2
}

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
