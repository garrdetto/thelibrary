/**
 * The country in the distance: past where the ground, woods and streets are drawn in full, the same surveyed land goes on
 * at 16 m a step, with its woods as rolling crowns in autumn colours and its lakes flat, until the haze closes over it.
 * Hills and treelines stand on the horizon where they do round Montello, instead of the land stopping at a kilometre.
 *
 * Inside `near` it is cut away a pixel at a time, since the real ground and trees are there; land past the drawn edge of
 * the map (`TelloLand.seen`) is kept at any distance.
 */
import type { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import type { TelloLand } from '../region'
import { groundColor } from './Ground'

export const HORIZON_STEP = 16
export const HORIZON_CHUNK = 32
const EVERY = 0.05
/** Under the full ground and streets, so they always cover it. */
const UNDER = 0.9
const WOODED = 0.34
type Rgb = readonly [number, number, number]
const CROWNS: readonly Rgb[] = [[0.17, 0.2, 0.07], [0.2, 0.21, 0.08], [0.26, 0.2, 0.07], [0.36, 0.2, 0.06], [0.33, 0.13, 0.05], [0.36, 0.28, 0.08], [0.1, 0.15, 0.07], [0.1, 0.14, 0.07]]
const LAKE: Rgb = [0.3, 0.37, 0.41]

const hash = (x: number, z: number, k: number): number => {
  const h = Math.sin(x * 127.1 + z * 311.7 + k * 74.7) * 43758.5453
  return h - Math.floor(h)
}

/** `cut`: triangles the full ground also covers, cut away close by. `kept`: those past the drawn edge of the map. */
export interface HorizonChunk { positions: Float32Array; colors: Float32Array; cut: number[]; kept: number[] }

/** One square of far land in scene coordinates, its first corner at map (x0, z0). */
export function horizonChunk(land: TelloLand, x0: number, z0: number): HorizonChunk {
  const n = HORIZON_CHUNK
  const side = n + 1
  const positions = new Float32Array(side * side * 3)
  const colors = new Float32Array(side * side * 4)
  const seen = new Uint8Array(side * side)
  for (let j = 0; j < side; j++) {
    for (let i = 0; i < side; i++) {
      const k = j * side + i
      const x = Math.min(land.x0 + land.size, x0 + i * HORIZON_STEP)
      const z = Math.min(land.z0 + land.size, z0 + j * HORIZON_STEP)
      seen[k] = land.seen(x, z) ? 1 : 0
      const water = land.waterAt(x, z)
      let y = water ?? land.groundAt(x, z)
      let c: Rgb = LAKE
      if (water === null) {
        c = groundColor(land, x, z)
        if (land.canopyAt(x, z) > WOODED && land.clearAt(x, z) > 5) {
          y += 8.5 + hash(x, z, 1) * 5.5
          const crown = CROWNS[Math.floor(hash(x, z, 2) * CROWNS.length)]
          const light = 0.8 + hash(x, z, 3) * 0.45
          c = [crown[0] * light, crown[1] * light, crown[2] * light]
        }
      }
      positions.set([land.toSceneX(x), y - UNDER, land.toSceneZ(z)], k * 3)
      colors.set([c[0], c[1], c[2], 1], k * 4)
    }
  }
  const cut: number[] = []
  const kept: number[] = []
  for (let j = 0; j < n; j++) {
    for (let i = 0; i < n; i++) {
      const a = j * side + i
      const whole = seen[a] && seen[a + 1] && seen[a + side] && seen[a + side + 1]
      ;(whole ? cut : kept).push(a, a + 1, a + side + 1, a, a + side + 1, a + side)
    }
  }
  return { positions, colors, cut, kept }
}

const GLSL = `
#ifdef HORIZON
if (distance(vPositionW.xz, vEyePosition.xz) < horizonNear.x) discard;
#endif
`
const WGSL = `
#ifdef HORIZON
if (distance(fragmentInputs.vPositionW.xz, scene.vEyePosition.xz) < uniforms.horizonNear.x) { discard; }
#endif
`

class HorizonPlugin extends MaterialPluginBase {
  near = 0

  constructor(material: Material) {
    super(material, 'Horizon', 210, { HORIZON: false }, false)
    this.registerForExtraEvents = true
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }

  override getClassName(): string { return 'HorizonPlugin' }
  override isCompatible(): boolean { return true }
  override prepareDefines(defines: Record<string, unknown>): void { defines.HORIZON = true }
  override getUniforms(language?: ShaderLanguage): { ubo: { name: string; size: number; type: string }[]; fragment?: string } {
    const ubo = [{ name: 'horizonNear', size: 4, type: 'vec4' }]
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: '#ifdef HORIZON\nuniform vec4 horizonNear;\n#endif' }
  }
  override hardBindForSubMesh(ubo: UniformBuffer): void { ubo.updateFloat4('horizonNear', this.near, 0, 0, 0) }
  override getCustomCode(shaderType: string, language?: ShaderLanguage): Record<string, string> | null {
    if (shaderType !== 'fragment') return null
    return { CUSTOM_FRAGMENT_MAIN_BEGIN: language === ShaderLanguage.WGSL ? WGSL : GLSL }
  }
}

interface Square { x: number; z: number; x0: number; z0: number; meshes: Mesh[] | null }

export class Horizon {
  private readonly squares: Square[] = []
  private readonly plugin: HorizonPlugin
  private readonly near: StandardMaterial
  private readonly past: StandardMaterial
  private far = 0
  private clock = 0

  constructor(private readonly scene: Scene, private readonly land: TelloLand) {
    const matte = (name: string) => {
      const mat = new StandardMaterial(name, scene)
      mat.specularColor = Color3.Black()
      mat.ambientColor = new Color3(0.4, 0.4, 0.4)
      return mat
    }
    this.near = matte('tello-horizon')
    this.past = matte('tello-horizon-past')
    this.plugin = new HorizonPlugin(this.near)
    this.near.freeze()
    this.past.freeze()
    const across = HORIZON_STEP * HORIZON_CHUNK
    for (let z0 = land.z0; z0 < land.z0 + land.size; z0 += across) {
      for (let x0 = land.x0; x0 < land.x0 + land.size; x0 += across) this.squares.push({ x0, z0, x: land.toSceneX(x0 + across / 2), z: land.toSceneZ(z0 + across / 2), meshes: null })
    }
  }

  get builtCount(): number { return this.squares.filter((s) => s.meshes).length }

  /** Cuts the far land away within `near` metres of the camera and ends it at `far`. */
  setReach(near: number, far: number): void {
    this.plugin.near = near
    this.far = far
  }

  /** Builds the nearest missing square in reach every so often, and drops those left far behind. */
  update(dt: number, x: number, z: number): void {
    this.clock -= dt
    if (this.clock > 0) return
    this.clock = EVERY
    let next: Square | null = null
    let nearest = this.far
    for (const s of this.squares) {
      const d = Math.hypot(s.x - x, s.z - z)
      if (s.meshes) {
        if (d > this.far * 1.25) {
          for (const m of s.meshes) m.dispose()
          s.meshes = null
        } else for (const m of s.meshes) m.setEnabled(d < this.far * 1.1)
      } else if (d < nearest) {
        nearest = d
        next = s
      }
    }
    if (next) this.build(next)
  }

  private build(s: Square): void {
    const { positions, colors, cut, kept } = horizonChunk(this.land, s.x0, s.z0)
    const normals: number[] = []
    VertexData.ComputeNormals(positions, [...cut, ...kept], normals)
    s.meshes = []
    for (const [indices, material] of [[cut, this.near], [kept, this.past]] as const) if (indices.length) s.meshes.push(this.mesh(positions, normals, colors, indices, material))
  }

  private mesh(positions: Float32Array, normals: number[], colors: Float32Array, indices: number[], material: Material): Mesh {
    const data = new VertexData()
    data.positions = positions
    data.normals = normals
    data.colors = colors
    data.indices = indices
    const mesh = new Mesh('tello-horizon', this.scene)
    data.applyToMesh(mesh)
    mesh.material = material
    mesh.hasVertexAlpha = false
    mesh.isPickable = false
    mesh.receiveShadows = false
    mesh.freezeWorldMatrix()
    return mesh
  }
}
