/**
 * The lakes' surface shader, a plugin on a glossy, alpha-blended PBR material (water is one of the gloss rule's exceptions).
 * Water tiles carry each vertex's depth below `WATER_LEVEL` (`tfDepth`, from the terrain tile under them): shallow water is
 * clear and turquoise over the sand bed, deep water dark blue-green and nearly opaque, foam laps at the shoreline, and the
 * surface normal comes from three scrolling copies of the wave map (40 m, 12.5 m and 200 m, all dividing the 1 km origin step),
 * calmed with distance so far water reads as a smooth mirror of the sky. Grazing views turn opaque, as real water does. GLSL and
 * WGSL are kept in step and sampled with explicit gradients.
 */
import type { Engine } from '@babylonjs/core/Engines/engine'
import { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Scene } from '@babylonjs/core/scene'
import { DEPTH_ATTRIBUTE } from './TerrainTile'
import type { TextureLibrary } from './TextureLibrary'

const GLSL_VERTEX_DEFS = `
#ifdef TFWATER
attribute float ${DEPTH_ATTRIBUTE};
varying float vTfDepth;
#endif
`
const GLSL_VERTEX_MAIN = `
#ifdef TFWATER
vTfDepth = ${DEPTH_ATTRIBUTE};
#endif
`
const WGSL_VERTEX_DEFS = `
#ifdef TFWATER
attribute ${DEPTH_ATTRIBUTE}: f32;
varying vTfDepth: f32;
#endif
`
const WGSL_VERTEX_MAIN = `
#ifdef TFWATER
vertexOutputs.vTfDepth = vertexInputs.${DEPTH_ATTRIBUTE};
#endif
`

const GLSL_FRAGMENT_DEFS = `
#ifdef TFWATER
varying float vTfDepth;
uniform sampler2D tfWaterNormal;
#endif
`
const GLSL_FRAGMENT_MAIN = `
#ifdef TFWATER
{
  vec2 wXZ = vPositionW.xz;
  vec2 wDX = dFdx(wXZ);
  vec2 wDY = dFdy(wXZ);
  float wT = tfWaterParams.x;
  float wDist = length(vEyePosition.xyz - vPositionW);
  vec4 w1 = textureGrad(tfWaterNormal, wXZ / 40.0 + vec2(wT * 0.011, wT * 0.006), wDX / 40.0, wDY / 40.0);
  vec4 w2 = textureGrad(tfWaterNormal, wXZ / 12.5 + vec2(-wT * 0.017, wT * 0.021), wDX / 12.5, wDY / 12.5);
  vec4 w3 = textureGrad(tfWaterNormal, wXZ / 200.0 + vec2(wT * 0.0021, -wT * 0.0016), wDX / 200.0, wDY / 200.0);
  vec2 wd = (w1.rg * 2.0 - 1.0) * 0.6 + (w2.rg * 2.0 - 1.0) * 0.4 + (w3.rg * 2.0 - 1.0) * 0.5;
  wd.y = -wd.y;
  float wStrength = tfWaterParams.y * mix(1.0, 0.22, smoothstep(250.0, 5000.0, wDist));
  normalW = normalize(vec3(0.0, 1.0, 0.0) + vec3(wd.x, 0.0, wd.y) * wStrength);
  float wDepth = vTfDepth;
  float wDeep = smoothstep(0.4, 14.0, wDepth);
  vec3 wCol = mix(tfWaterShallow.rgb, tfWaterDeep.rgb, wDeep);
  float wFoamN = w2.b * 0.6 + w1.b * 0.4;
  float wFoam = (1.0 - smoothstep(0.05, 0.85, wDepth)) * smoothstep(0.42, 0.7, wFoamN + 0.18 * sin(wT * 1.3 + wDepth * 7.0));
  wFoam *= 1.0 - smoothstep(1200.0, 3500.0, wDist);
  surfaceAlbedo = mix(wCol, vec3(0.82, 0.85, 0.86), wFoam);
  float wAlpha = mix(mix(0.3, 0.93, smoothstep(0.0, 6.0, wDepth)), 1.0, wFoam);
  wAlpha *= smoothstep(-0.05, 0.15, wDepth);
  float wNdv = abs(normalize(vEyePosition.xyz - vPositionW).y);
  alpha = mix(1.0, wAlpha, smoothstep(0.03, 0.45, wNdv)) * smoothstep(-0.05, 0.15, wDepth);
}
#endif
`

const WGSL_FRAGMENT_DEFS = `
#ifdef TFWATER
varying vTfDepth: f32;
var tfWaterNormalSampler: sampler;
var tfWaterNormal: texture_2d<f32>;
#endif
`
const WGSL_FRAGMENT_MAIN = `
#ifdef TFWATER
{
  let wXZ = fragmentInputs.vPositionW.xz;
  let wDX = dpdx(wXZ);
  let wDY = dpdy(wXZ);
  let wT = uniforms.tfWaterParams.x;
  let wDist = length(scene.vEyePosition.xyz - fragmentInputs.vPositionW);
  let w1 = textureSampleGrad(tfWaterNormal, tfWaterNormalSampler, wXZ / 40.0 + vec2f(wT * 0.011, wT * 0.006), wDX / 40.0, wDY / 40.0);
  let w2 = textureSampleGrad(tfWaterNormal, tfWaterNormalSampler, wXZ / 12.5 + vec2f(-wT * 0.017, wT * 0.021), wDX / 12.5, wDY / 12.5);
  let w3 = textureSampleGrad(tfWaterNormal, tfWaterNormalSampler, wXZ / 200.0 + vec2f(wT * 0.0021, -wT * 0.0016), wDX / 200.0, wDY / 200.0);
  var wd = (w1.rg * 2.0 - 1.0) * 0.6 + (w2.rg * 2.0 - 1.0) * 0.4 + (w3.rg * 2.0 - 1.0) * 0.5;
  wd.y = -wd.y;
  let wStrength = uniforms.tfWaterParams.y * mix(1.0, 0.22, smoothstep(250.0, 5000.0, wDist));
  normalW = normalize(vec3f(0.0, 1.0, 0.0) + vec3f(wd.x, 0.0, wd.y) * wStrength);
  let wDepth = fragmentInputs.vTfDepth;
  let wDeep = smoothstep(0.4, 14.0, wDepth);
  let wCol = mix(uniforms.tfWaterShallow.rgb, uniforms.tfWaterDeep.rgb, wDeep);
  let wFoamN = w2.b * 0.6 + w1.b * 0.4;
  var wFoam = (1.0 - smoothstep(0.05, 0.85, wDepth)) * smoothstep(0.42, 0.7, wFoamN + 0.18 * sin(wT * 1.3 + wDepth * 7.0));
  wFoam = wFoam * (1.0 - smoothstep(1200.0, 3500.0, wDist));
  surfaceAlbedo = mix(wCol, vec3f(0.82, 0.85, 0.86), wFoam);
  var wAlpha = mix(mix(0.3, 0.93, smoothstep(0.0, 6.0, wDepth)), 1.0, wFoam);
  wAlpha = wAlpha * smoothstep(-0.05, 0.15, wDepth);
  let wNdv = abs(normalize(scene.vEyePosition.xyz - fragmentInputs.vPositionW).y);
  alpha = mix(1.0, wAlpha, smoothstep(0.03, 0.45, wNdv)) * smoothstep(-0.05, 0.15, wDepth);
}
#endif
`

export class WaterSurfacePlugin extends MaterialPluginBase {
  /** Seconds, advanced by the renderer. */
  time = 0
  /** Wave normal strength; the weather raises it. */
  strength = 0.55
  readonly shallow = [0.09, 0.27, 0.25]
  readonly deep = [0.012, 0.045, 0.06]
  private active = true

  constructor(material: Material, private readonly library: TextureLibrary) {
    super(material, 'WaterSurface', 220, { TFWATER: false })
    this._enable(true)
  }

  disable(): void {
    if (!this.active) return
    this.active = false
    this._material.markAsDirty(Material.AllDirtyFlag)
  }

  override getClassName(): string {
    return 'WaterSurfacePlugin'
  }

  override isCompatible(): boolean {
    return true
  }

  override isReadyForSubMesh(): boolean {
    return this.library.water.isReady()
  }

  override prepareDefines(defines: Record<string, unknown>, _scene: Scene, mesh: AbstractMesh): void {
    defines.TFWATER = this.active && mesh.isVerticesDataPresent(DEPTH_ATTRIBUTE)
  }

  override getAttributes(attributes: string[], _scene: Scene, mesh: AbstractMesh): void {
    if (this.active && mesh.isVerticesDataPresent(DEPTH_ATTRIBUTE)) attributes.push(DEPTH_ATTRIBUTE)
  }

  override getSamplers(samplers: string[]): void {
    samplers.push('tfWaterNormal')
  }

  override getUniforms(shaderLanguage?: ShaderLanguage) {
    const ubo = [
      { name: 'tfWaterParams', size: 4, type: 'vec4' },
      { name: 'tfWaterShallow', size: 4, type: 'vec4' },
      { name: 'tfWaterDeep', size: 4, type: 'vec4' },
    ]
    return shaderLanguage === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: '#ifdef TFWATER\nuniform vec4 tfWaterParams;\nuniform vec4 tfWaterShallow;\nuniform vec4 tfWaterDeep;\n#endif' }
  }

  override bindForSubMesh(ubo: UniformBuffer, _scene: Scene, _engine: Engine): void {
    if (!this.active) return
    ubo.updateFloat4('tfWaterParams', this.time % 100000, this.strength, 0, 0)
    ubo.updateFloat4('tfWaterShallow', this.shallow[0], this.shallow[1], this.shallow[2], 1)
    ubo.updateFloat4('tfWaterDeep', this.deep[0], this.deep[1], this.deep[2], 1)
    ubo.setTexture('tfWaterNormal', this.library.water)
  }

  override getActiveTextures(list: BaseTexture[]): void {
    list.push(this.library.water)
  }

  override getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): { [point: string]: string } | null {
    const wgsl = shaderLanguage === ShaderLanguage.WGSL
    if (shaderType === 'vertex') {
      return wgsl
        ? { CUSTOM_VERTEX_DEFINITIONS: WGSL_VERTEX_DEFS, CUSTOM_VERTEX_MAIN_END: WGSL_VERTEX_MAIN }
        : { CUSTOM_VERTEX_DEFINITIONS: GLSL_VERTEX_DEFS, CUSTOM_VERTEX_MAIN_END: GLSL_VERTEX_MAIN }
    }
    return wgsl
      ? { CUSTOM_FRAGMENT_DEFINITIONS: WGSL_FRAGMENT_DEFS, CUSTOM_FRAGMENT_UPDATE_ALPHA: WGSL_FRAGMENT_MAIN }
      : { CUSTOM_FRAGMENT_DEFINITIONS: GLSL_FRAGMENT_DEFS, CUSTOM_FRAGMENT_UPDATE_ALPHA: GLSL_FRAGMENT_MAIN }
  }
}
