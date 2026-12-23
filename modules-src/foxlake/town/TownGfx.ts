/**
 * The town's drawing hooks inside Rack & Reel's renderer.
 *
 * The town builders (fp/) ask one renderer for the scene and a shadow-caster
 * registry. Here the casters are kept per 128 m cell (town coordinates) and
 * handed to Rack & Reel's cached shadow layer when they are near the player,
 * so standing still in town redraws no shadows at all. The town's PBR
 * materials light from an environment cube baked from Rack & Reel's own sky over a lit ground and tree line (fp/physics/CarEnv.ts)
 * (re-baked when the sky has changed enough), so the town and the lake share
 * one sun, one sky and one tone mapping.
 */
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import type { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { GfxHost } from '../fp/core/Geo'
import { LakeLight } from '../../rackreel/world/LakeShading'
import { skyPolynomial, streetBounce } from '../surfaces/SkyLight'
import { bakeCarEnv, carEnvTexture, disposeCarEnv, lightCarEnv, refreshCarEnv } from '../fp/physics/CarEnv'
import { sceneToTown } from '../region'

const CELL = 128
const NEAR = 190
/** The sky's light is worked out again once the sun or moon has moved round by about four degrees. */
const TURN = Math.cos((4 * Math.PI) / 180)

export class TownGfx implements GfxHost {
  private readonly cells = new Map<string, Set<AbstractMesh>>()
  private readonly cellOf = new Map<AbstractMesh, string>()
  private nearList: AbstractMesh[] = []
  private nearKey = ''
  private dirty = true
  private baked = false
  private lastNight = -1
  private lastGlow = -1
  private readonly light = new LakeLight()
  private readonly toward = { x: 0, z: 0 }

  /** `moving` takes casters that move (vehicles, signs that come and go): Rack & Reel redraws those as they drift. */
  /** `toTown` turns a scene point into the host town's own coordinates (Fox Lake's by default; Tello passes its own). */
  constructor(readonly scene: Scene, private readonly moving: (mesh: AbstractMesh, add: boolean) => void, private readonly toTown: (x: number, y: number, z: number) => { x: number; z: number } = sceneToTown) {}

  addCaster(m: AbstractMesh): void {
    if (this.cellOf.has(m)) return
    if (!m.isWorldMatrixFrozen) {
      this.moving(m, true)
      m.onDisposeObservable.addOnce(() => this.moving(m, false))
      return
    }
    const c = m.getBoundingInfo().boundingBox.centerWorld
    const p = this.toTown(c.x, c.y, c.z)
    const key = `${Math.floor(p.x / CELL)},${Math.floor(p.z / CELL)}`
    let set = this.cells.get(key)
    if (!set) this.cells.set(key, (set = new Set()))
    set.add(m)
    this.cellOf.set(m, key)
    m.onDisposeObservable.addOnce(() => this.removeCaster(m))
    this.dirty = true
  }

  removeCaster(m: AbstractMesh): void {
    const key = this.cellOf.get(m)
    if (key === undefined) {
      this.moving(m, false)
      return
    }
    this.cellOf.delete(m)
    this.cells.get(key)?.delete(m)
    this.dirty = true
  }

  /** The town's casters near `focus` (scene coordinates); the same array until the set changes. */
  near(focus: Vector3): readonly AbstractMesh[] {
    const p = this.toTown(focus.x, focus.y, focus.z)
    const r = Math.ceil(NEAR / CELL)
    const ci = Math.floor(p.x / CELL)
    const cj = Math.floor(p.z / CELL)
    const key = `${ci},${cj}`
    if (!this.dirty && key === this.nearKey) return this.nearList
    this.dirty = false
    this.nearKey = key
    const list: AbstractMesh[] = []
    for (let i = ci - r; i <= ci + r; i++) for (let j = cj - r; j <= cj + r; j++) {
      const set = this.cells.get(`${i},${j}`)
      if (set) for (const m of set) if (!m.isDisposed()) list.push(m)
    }
    this.nearList = list
    return list
  }

  /** Bakes Rack & Reel's sky into the scene's environment cube, which the town's PBR materials light from. */
  bakeSky(sky: Mesh): void {
    if (this.baked) return
    this.baked = true
    bakeCarEnv(this.scene, sky)
    this.scene.environmentTexture = carEnvTexture()
    this.scene.environmentIntensity = 1
  }

  /** Lights the town's PBR surfaces with the sky as it is now, and draws the cube again, when night, the sunset glow or the sun or moon's bearing (x, z) has moved on noticeably. */
  update(night: number, glow: number, x: number, z: number): void {
    if (!this.baked) return
    const l = Math.hypot(x, z) || 1
    const still = Math.abs(night - this.lastNight) < 0.04 && Math.abs(glow - this.lastGlow) < 0.06
    if (still && (x * this.toward.x + z * this.toward.z) / l > TURN) return
    if (!still) {
      this.lastNight = night
      this.lastGlow = glow
      refreshCarEnv()
    }
    this.toward.x = x / l
    this.toward.z = z / l
    this.light.set(night, glow, x, z)
    streetBounce(this.light, 1 - night)
    lightCarEnv(skyPolynomial(this.light))
  }

  dispose(): void {
    disposeCarEnv()
    this.baked = false
    this.cells.clear()
    this.cellOf.clear()
    this.nearList = []
  }
}
