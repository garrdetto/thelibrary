/**
 * Montello's water: Buffalo Lake, Lake Montello, the Fox and Montello rivers
 * and every pond, each at its own surveyed level, drawn with Rack & Reel's
 * water shader (the same waves, sky reflection, sun glitter and shore foam as
 * Bear Paw Lake). The surface is a mesh over the wet cells that follows the
 * level grid, so the rivers step down at the dams. The shader finds the depth
 * under each pixel in a depth map of the whole town; the map repeats, and
 * Tello's centre is a whole map width from the scene's origin, so the
 * shader's origin-centred lookup lands on the right texel.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Vector2, Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { EngineContext } from '../../rackreel/core/EngineSetup'
import { FOG_COLOR, FOG_DENSITY } from '../../rackreel/core/EngineSetup'
import '../../rackreel/world/Shaders'
import type { Lighting } from '../../rackreel/world/Lighting'
import type { TelloLand } from '../region'

export const WATER_CHUNK = 64

/** Depth under each cell centre (the mean of its corners), as the shader's depth map (one byte a texel): depth / 24 m. */
export function depthBytes(land: TelloLand): Uint8Array {
  const n = land.side
  const cells = n - 1
  const { ground, water } = land.grids
  const bytes = new Uint8Array(cells * cells)
  for (let j = 0; j < cells; j++) {
    for (let i = 0; i < cells; i++) {
      const k = j * n + i
      if (!water[k] && !water[k + 1] && !water[k + n] && !water[k + n + 1]) continue
      let depth = 0
      let wet = 0
      for (let c = 0; c < 4; c++) {
        const at = k + (c & 1) + (c >> 1) * n
        if (!water[at]) continue
        const d = (water[at] - ground[at]) / 100
        if (d > 0) {
          depth += d
          wet++
        }
      }
      depth = wet ? depth / 4 : 0
      bytes[j * cells + i] = depth > 0 ? Math.max(1, Math.min(255, Math.round((depth / 24) * 255))) : 0
    }
  }
  return bytes
}

export class Water {
  readonly material: ShaderMaterial
  readonly meshes: Mesh[] = []
  private time = 0
  private readonly sky: ShaderMaterial | null
  private skyMap: BaseTexture | null = null
  private readonly haze = new Color3()

  constructor(private readonly ctx: EngineContext, land: TelloLand) {
    const { scene } = ctx
    const cells = land.side - 1
    const depthMap = RawTexture.CreateRTexture(depthBytes(land), cells, cells, scene, false, false, Texture.BILINEAR_SAMPLINGMODE, Constants.TEXTURETYPE_UNSIGNED_BYTE)
    depthMap.wrapU = Texture.WRAP_ADDRESSMODE
    depthMap.wrapV = Texture.WRAP_ADDRESSMODE
    // The lake country's scanned sky (`GameOptions.scanned`) and the one shader branch that mirrors it.
    const sky = scene.getMaterialByName('sky-mat')
    this.sky = sky instanceof ShaderMaterial && sky.options.samplers.includes('skyMap') ? sky : null
    const scanned = this.sky !== null
    const material = new ShaderMaterial('tello-water-mat', scene, 'rrWater', {
      attributes: ['position'],
      uniforms: ['world', 'viewProjection', 'cameraPos', 'fogColor', 'fogDensity', 'time', 'worldSize', 'mapOrigin', 'sunDir', 'moonDir', 'night', 'glow', 'lampPos', 'lampDir', 'lampColor', ...(scanned ? ['pierFrame', 'pierHalf', 'hullCenter', 'hullYaw', 'hullVisible', 'hazeColor', 'mirrorOn'] : [])],
      defines: scanned ? ['#define RR_LAKE'] : [],
      samplers: ['depthMap', ...(scanned ? ['skyMap', 'mirrorMap'] : [])],
      needAlphaBlending: true,
      shaderLanguage: ctx.engine.isWebGPU ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
    })
    this.material = material
    material.setTexture('depthMap', depthMap)
    material.setVector3('sunDir', ctx.sunDirection.scale(-1))
    material.setVector3('moonDir', ctx.sunDirection.clone())
    material.setFloat('night', 0)
    material.setFloat('glow', 0)
    material.setFloat('time', 0)
    material.setVector3('cameraPos', Vector3.Zero())
    material.setVector3('lampPos', new Vector3(0, -100, 0))
    material.setVector3('lampDir', new Vector3(0, -1, 0))
    material.setVector3('lampColor', Vector3.Zero())
    material.setColor3('fogColor', FOG_COLOR)
    material.setFloat('fogDensity', FOG_DENSITY)
    material.setFloat('worldSize', land.size)
    material.setVector2('mapOrigin', new Vector2(land.offset.x + land.x0 + land.size / 2, land.offset.z + land.z0 + land.size / 2))
    if (scanned) {
      material.setVector4('pierFrame', new Vector4(0, -1e6, 0, 1))
      material.setFloat('pierHalf', 0)
      material.setVector3('hullCenter', new Vector3(0, 0, -1e6))
      material.setFloat('hullYaw', 0)
      material.setFloat('hullVisible', 0)
      material.setFloat('mirrorOn', 0)
      this.wearSky()
    }
    material.alphaMode = Constants.ALPHA_COMBINE
    material.backFaceCulling = false
    material.onBindObservable.add(() => material.getEffect()?.setFloat('fogDensity', scene.fogDensity))
    const n = land.side
    const water = land.grids.water
    for (let cj = 0; cj < cells; cj += WATER_CHUNK) {
      for (let ci = 0; ci < cells; ci += WATER_CHUNK) {
        const positions: number[] = []
        const indices: number[] = []
        const index = new Map<number, number>()
        const vertex = (i: number, j: number): number => {
          const key = j * n + i
          let v = index.get(key)
          if (v === undefined) {
            v = positions.length / 3
            positions.push(land.toSceneX(land.x0 + i * land.cell), water[key] / 100, land.toSceneZ(land.z0 + j * land.cell))
            index.set(key, v)
          }
          return v
        }
        for (let j = cj; j < Math.min(cells, cj + WATER_CHUNK); j++) {
          for (let i = ci; i < Math.min(cells, ci + WATER_CHUNK); i++) {
            if (!water[j * n + i] || !water[j * n + i + 1] || !water[(j + 1) * n + i] || !water[(j + 1) * n + i + 1]) continue
            if (!land.seen(land.x0 + i * land.cell, land.z0 + j * land.cell)) continue
            const a = vertex(i, j)
            const b = vertex(i + 1, j)
            const c = vertex(i, j + 1)
            const d = vertex(i + 1, j + 1)
            indices.push(a, b, c, d, c, b)
          }
        }
        if (!indices.length) continue
        const data = new VertexData()
        data.positions = positions
        data.indices = indices
        const mesh = new Mesh(`tello-water:${ci / WATER_CHUNK},${cj / WATER_CHUNK}`, scene)
        data.applyToMesh(mesh, false)
        mesh.material = material
        mesh.isPickable = false
        mesh.alphaIndex = 0
        mesh.freezeWorldMatrix()
        mesh.doNotSyncBoundingInfo = true
        mesh.geometry?.clearCachedData()
        this.meshes.push(mesh)
      }
    }
  }

  /** The sky picture changes with the detail level: takes whichever the sky wears now. */
  private wearSky(): void {
    const map = this.sky?.getActiveTextures()[0]
    if (!map || map === this.skyMap) return
    this.skyMap = map
    this.material.setTexture('skyMap', map)
    this.material.setTexture('mirrorMap', map)
  }

  /** Keeps the surface under the same sun, moon, fog and clock as everything else. */
  update(dt: number, lighting: Lighting): void {
    this.time += dt
    const m = this.material
    const s = lighting.state
    m.setVector3('sunDir', new Vector3(s.sun.x, s.sun.y, s.sun.z))
    m.setVector3('moonDir', new Vector3(s.moon.x, s.moon.y, s.moon.z))
    m.setFloat('night', s.night)
    m.setFloat('glow', s.glow)
    m.setColor3('fogColor', lighting.fogColor)
    if (this.sky) {
      this.wearSky()
      lighting.fogColor.toLinearSpaceToRef(this.haze)
      m.setColor3('hazeColor', this.haze)
    }
    m.setFloat('time', this.time)
    m.setVector3('cameraPos', this.ctx.camera.globalPosition)
  }
}
