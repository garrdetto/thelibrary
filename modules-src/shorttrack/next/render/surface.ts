import { Constants } from '@babylonjs/core/Engines/constants'
import type { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import '@babylonjs/core/Materials/material.detailMapConfiguration'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { RawTexture } from '@babylonjs/core/Materials/Textures/rawTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { Scene } from '@babylonjs/core/scene'
import type * as THREE from 'three'

/** Small deterministic generator so the detail textures are the same on every load. */
function noise(seed: number): () => number {
  let a = seed
  return () => {
    a = (a + 0x6d2b79f5) | 0
    let t = Math.imul(a ^ (a >>> 15), 1 | a)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export type SurfaceKind = 'asphalt' | 'concrete' | 'grass' | 'dirt'

/** What a three.js material carries in `userData.surface`: its kind and how many metres one unit of u and v covers. */
export type SurfaceTag = { kind: SurfaceKind; u: number; v: number; k?: number }

/** Metres per tile, as `scripts/blender/shorttrack/surfaces.py` models them. */
const TILES: Record<SurfaceKind, number> = { asphalt: 1.6, concrete: 2, grass: 1.2, dirt: 2.2 }
const DETAIL: Record<SurfaceKind, { albedo: number; bump: number }> = { asphalt: { albedo: 0.62, bump: 0.6 }, concrete: { albedo: 0.55, bump: 1 }, grass: { albedo: 0.85, bump: 0.75 }, dirt: { albedo: 0.55, bump: 1.1 } }

/** Paint and trim reflect this share of what bare varnish would; clear glass keeps all of it. */
const PAINT_F0 = 0.4

/** Unpainted, unpolished surfaces from this roughness up get no specular at all (the gloss rule in AGENTS.md). */
const MATTE_FROM = 0.7

/**
 * Phase 3 surface detail on top of the materials the bridge mirrors: metallic flake under clear-coated paint
 * (a fine random normal map on the base layer, the coat stays smooth; tires stay matte), and close-up tiles modelled in
 * Blender (stones, pores, grass blades, clods) on every material tagged with a `SurfaceTag`, on every tier.
 */
export class SurfaceDetail {
  private readonly flake: RawTexture
  private readonly tiles = new Map<string, Texture>()

  constructor(private readonly scene: Scene) {
    const N = 256, r = noise(7), flake = new Uint8Array(N * N * 4)
    for (let i = 0; i < N * N; i++) {
      const x = (r() - 0.5) * 0.9, y = (r() - 0.5) * 0.9, z = Math.sqrt(Math.max(0, 1 - x * x - y * y))
      flake.set([Math.round((x * 0.5 + 0.5) * 255), Math.round((y * 0.5 + 0.5) * 255), Math.round((z * 0.5 + 0.5) * 255), 255], i * 4)
    }
    this.flake = new RawTexture(flake, N, N, Constants.TEXTUREFORMAT_RGBA, scene, true, false, Texture.TRILINEAR_SAMPLINGMODE)
    this.flake.wrapU = this.flake.wrapV = Texture.WRAP_ADDRESSMODE
    this.flake.uScale = this.flake.vScale = 24
    this.flake.gammaSpace = false
  }

  /** The detail tile of a surface at its real size; Babylon shares the picture between scales. */
  private tile(s: SurfaceTag): Texture {
    const key = `${s.kind}:${s.u}:${s.v}`
    let texture = this.tiles.get(key)
    if (!texture) {
      texture = new Texture(`/modules/shorttrack/surfaces/${s.kind}.webp`, this.scene, { noMipmap: false, invertY: false, samplingMode: Texture.TRILINEAR_SAMPLINGMODE })
      texture.gammaSpace = false
      texture.wrapU = texture.wrapV = Texture.WRAP_ADDRESSMODE
      texture.uScale = s.u / TILES[s.kind]
      texture.vScale = s.v / TILES[s.kind]
      texture.anisotropicFilteringLevel = 8
      this.tiles.set(key, texture)
    }
    return texture
  }

  /** Called when the bridge applies a material's structural settings; `on` follows the quality tier. */
  apply(mat: PBRMaterial, m: THREE.Material, on: boolean): void {
    const p = m as THREE.MeshPhysicalMaterial, tag = m.userData?.surface as SurfaceTag | undefined
    const paint = (p.clearcoat ?? 0) > 0 && !p.normalMap && !tag
    if (paint) {
      mat.bumpTexture = on ? this.flake : null
      if (on) mat.bumpTexture!.level = 0.18
    }
    mat.sheen.isEnabled = false
    const matte = !paint && (p.metalness ?? 0) < 0.2 && (p.roughness ?? 1) >= MATTE_FROM
    mat.metallicF0Factor = matte ? 0 : p.transparent && !p.map ? 1 : PAINT_F0
    mat.detailMap.isEnabled = !!tag
    if (tag) {
      const d = DETAIL[tag.kind], k = tag.k ?? 1
      mat.detailMap.texture = this.tile(tag)
      mat.detailMap.diffuseBlendLevel = d.albedo * k
      mat.detailMap.roughnessBlendLevel = 0
      mat.detailMap.bumpLevel = d.bump * k
    }
  }
}

/** The classic crowd's cheer (a three `onBeforeCompile` hook), as a Babylon material plugin for both shader languages. */
export class CrowdPlugin extends MaterialPluginBase {
  time = 0
  lift = 0.6
  private enabled = true

  get isEnabled(): boolean {
    return this.enabled
  }

  set isEnabled(on: boolean) {
    if (this.enabled === on) return
    this.enabled = on
    this.markAllDefinesAsDirty()
    this._enable(on)
  }

  constructor(material: Material) {
    super(material, 'Crowd', 200, { CROWD: false })
    this._enable(true)
  }

  override prepareDefines(defines: Record<string, unknown>): void {
    defines.CROWD = this.enabled
  }

  override getClassName(): string {
    return 'CrowdPlugin'
  }

  override isCompatible(): boolean {
    return true
  }

  override getAttributes(attributes: string[]): void {
    attributes.push('crowdPhase')
  }

  override getUniforms(shaderLanguage?: ShaderLanguage): { ubo: { name: string; size: number; type: string }[]; vertex?: string } {
    const ubo = [{ name: 'crowdTime', size: 1, type: 'float' }, { name: 'crowdLift', size: 1, type: 'float' }]
    return shaderLanguage === ShaderLanguage.WGSL ? { ubo } : { ubo, vertex: '#ifdef CROWD\nuniform float crowdTime;\nuniform float crowdLift;\n#endif' }
  }

  override bindForSubMesh(uniformBuffer: UniformBuffer): void {
    uniformBuffer.updateFloat('crowdTime', this.time)
    uniformBuffer.updateFloat('crowdLift', this.lift)
  }

  override getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): { [point: string]: string } | null {
    if (shaderType !== 'vertex') return null
    if (shaderLanguage === ShaderLanguage.WGSL) {
      return {
        CUSTOM_VERTEX_DEFINITIONS: 'attribute crowdPhase: f32;',
        CUSTOM_VERTEX_UPDATE_POSITION: `{
          let ph = vertexInputs.crowdPhase;
          let cheer = step(1.0 - 0.45 * uniforms.crowdLift, ph) * max(0.0, sin(uniforms.crowdTime * (2.2 + ph * 3.0) + ph * 40.0));
          positionUpdated.y += cheer * 0.2;
          positionUpdated.x += sin(uniforms.crowdTime * 1.3 + ph * 20.0) * 0.015;
        }`,
      }
    }
    return {
      CUSTOM_VERTEX_DEFINITIONS: 'attribute float crowdPhase;',
      CUSTOM_VERTEX_UPDATE_POSITION: `{
        float ph = crowdPhase;
        float cheer = step(1.0 - 0.45 * crowdLift, ph) * max(0.0, sin(crowdTime * (2.2 + ph * 3.0) + ph * 40.0));
        positionUpdated.y += cheer * 0.2;
        positionUpdated.x += sin(crowdTime * 1.3 + ph * 20.0) * 0.015;
      }`,
    }
  }
}

/** The per-fan phase the classic shader derived from gl_InstanceID: fract(sin(id * 12.9898) * 43758.5453). */
export function crowdPhases(count: number): Float32Array {
  const out = new Float32Array(count)
  for (let i = 0; i < count; i++) {
    const v = Math.sin(i * 12.9898) * 43758.5453
    out[i] = v - Math.floor(v)
  }
  return out
}
