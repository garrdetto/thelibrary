/**
 * Textured ground for the terrain material. Every tile vertex carries eight layer weights (`tfSplatA`/`tfSplatB`: pasture, crop
 * rows, ploughed soil, forest canopy, rock, snow, beach sand, meadow) and its field's value (`tfField`); the fragment shader reads
 * each layer that has weight from the ground texture arrays at its own tile size (every size divides the 1 km origin step, so
 * nothing jumps when the floating origin moves), blends a near and a 5× coarser copy so the repeat does not show, lets each
 * layer's height decide where it wins in a transition (pebbles poke through sand, crowns over meadow), turns crop rows and
 * furrows to run with the field, ripens some crop fields to gold, darkens wet sand at the waterline and adds a 1 km macro
 * variation. The normals from the same layers perturb the surface normal, faded with distance. Matte: no gloss (gloss rule).
 * GLSL and WGSL are kept in step; textures are sampled with explicit gradients so WGSL's uniformity rules allow the per-layer
 * branches. A compile error turns the plugin off and leaves the vertex-coloured ground.
 */
import type { Engine } from '@babylonjs/core/Engines/engine'
import { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Scene } from '@babylonjs/core/scene'
import { WATER_LEVEL } from '../shared/Terrain'
import { FIELD_ATTRIBUTE, SPLAT_A, SPLAT_B } from './TerrainTile'
import type { TextureLibrary } from './TextureLibrary'

const GLSL_VERTEX_DEFS = `
#ifdef TFSPLAT
attribute vec4 ${SPLAT_A};
attribute vec4 ${SPLAT_B};
attribute float ${FIELD_ATTRIBUTE};
varying vec4 vTfSplatA;
varying vec4 vTfSplatB;
varying float vTfField;
#endif
`
const GLSL_VERTEX_MAIN = `
#ifdef TFSPLAT
vTfSplatA = ${SPLAT_A};
vTfSplatB = ${SPLAT_B};
vTfField = ${FIELD_ATTRIBUTE};
#endif
`
const WGSL_VERTEX_DEFS = `
#ifdef TFSPLAT
attribute ${SPLAT_A}: vec4f;
attribute ${SPLAT_B}: vec4f;
attribute ${FIELD_ATTRIBUTE}: f32;
varying vTfSplatA: vec4f;
varying vTfSplatB: vec4f;
varying vTfField: f32;
#endif
`
const WGSL_VERTEX_MAIN = `
#ifdef TFSPLAT
vertexOutputs.vTfSplatA = vertexInputs.${SPLAT_A};
vertexOutputs.vTfSplatB = vertexInputs.${SPLAT_B};
vertexOutputs.vTfField = vertexInputs.${FIELD_ATTRIBUTE};
#endif
`

const GLSL_FRAGMENT_DEFS = `
#ifdef TFSPLAT
varying vec4 vTfSplatA;
varying vec4 vTfSplatB;
varying float vTfField;
uniform highp sampler2DArray tfGroundAlbedo;
uniform highp sampler2DArray tfGroundNormal;
#endif
`
const GLSL_FRAGMENT_MAIN = `
#ifdef TFSPLAT
{
  vec2 tfXZ = vPositionW.xz;
  vec2 tfDX = dFdx(tfXZ);
  vec2 tfDY = dFdy(tfXZ);
  float tfDist = length(vEyePosition.xyz - vPositionW);
  float tfMacro = textureGrad(tfGroundNormal, vec3(tfXZ / 1000.0, 7.0), tfDX / 1000.0, tfDY / 1000.0).b;
  float tfMacro2 = textureGrad(tfGroundNormal, vec3(tfXZ / 250.0 + 0.5, 0.0), tfDX / 250.0, tfDY / 250.0).b;
  float tfW[8];
  tfW[0] = vTfSplatA.x; tfW[1] = vTfSplatA.y; tfW[2] = vTfSplatA.z; tfW[3] = vTfSplatA.w;
  tfW[4] = vTfSplatB.x; tfW[5] = vTfSplatB.y; tfW[6] = vTfSplatB.z; tfW[7] = vTfSplatB.w;
  float tfTile[8];
  tfTile[0] = 20.0; tfTile[1] = 25.0; tfTile[2] = 25.0; tfTile[3] = 50.0;
  tfTile[4] = 40.0; tfTile[5] = 40.0; tfTile[6] = 20.0; tfTile[7] = 20.0;
  bool tfTurn = fract(vTfField * 7.31) > 0.5;
  bool tfRipe = fract(vTfField * 13.7) > 0.55;
  vec3 tfAlb = vec3(0.0);
  vec2 tfNrm = vec2(0.0);
  float tfSum = 0.0;
  for (int i = 0; i < 8; i++) {
    float w = tfW[i];
    if (w < 0.004) continue;
    float tile = tfTile[i];
    vec2 uv = tfXZ / tile;
    vec2 gx = tfDX / tile;
    vec2 gy = tfDY / tile;
    bool turn = (i == 1 || i == 2) && tfTurn;
    if (turn) { uv = uv.yx; gx = gx.yx; gy = gy.yx; }
    float layer = float(i);
    vec4 a = textureGrad(tfGroundAlbedo, vec3(uv, layer), gx, gy);
    vec4 n = textureGrad(tfGroundNormal, vec3(uv, layer), gx, gy);
    vec2 uvf = uv * 0.2 + vec2(0.37, 0.71);
    vec4 af = textureGrad(tfGroundAlbedo, vec3(uvf, layer), gx * 0.2, gy * 0.2);
    vec4 nf = textureGrad(tfGroundNormal, vec3(uvf, layer), gx * 0.2, gy * 0.2);
    float far = mix(0.35, 1.0, smoothstep(tile * 3.0, tile * 30.0, tfDist));
    vec3 c = pow(mix(a.rgb, af.rgb, far), vec3(2.2));
    vec3 nn = mix(n.rgb, nf.rgb, far);
    if (i == 1 && tfRipe) c = dot(c, vec3(0.3, 0.55, 0.15)) * vec3(1.55, 1.2, 0.5);
    if (i == 0) c *= mix(vec3(0.92, 1.02, 0.9), vec3(1.06, 1.0, 0.88), fract(vTfField * 5.3));
    float hw = w * exp2(nn.b * 5.0);
    vec2 d = nn.rg * 2.0 - 1.0;
    d.y = -d.y;
    if (turn) d = d.yx;
    tfAlb += c * hw;
    tfNrm += d * hw;
    tfSum += hw;
  }
  tfAlb /= max(tfSum, 1e-4);
  tfNrm /= max(tfSum, 1e-4);
  tfAlb *= (0.82 + 0.36 * tfMacro) * (0.92 + 0.16 * tfMacro2);
  float tfWet = 1.0 - smoothstep(tfGroundParams.x - 0.3, tfGroundParams.x + 1.4, vPositionW.y);
  tfAlb *= 1.0 - tfWet * 0.42;
  surfaceAlbedo = tfAlb;
  float tfStrength = tfGroundParams.y * (1.0 - 0.7 * smoothstep(800.0, 6000.0, tfDist));
  vec3 tfT = normalize(vec3(1.0, 0.0, 0.0) - normalW * normalW.x);
  vec3 tfB = normalize(vec3(0.0, 0.0, 1.0) - normalW * normalW.z);
  normalW = normalize(normalW + (tfT * tfNrm.x + tfB * tfNrm.y) * tfStrength);
}
#endif
`

const WGSL_FRAGMENT_DEFS = `
#ifdef TFSPLAT
varying vTfSplatA: vec4f;
varying vTfSplatB: vec4f;
varying vTfField: f32;
var tfGroundAlbedoSampler: sampler;
var tfGroundAlbedo: texture_2d_array<f32>;
var tfGroundNormalSampler: sampler;
var tfGroundNormal: texture_2d_array<f32>;
#endif
`
const WGSL_FRAGMENT_MAIN = `
#ifdef TFSPLAT
{
  let tfXZ = fragmentInputs.vPositionW.xz;
  let tfDX = dpdx(tfXZ);
  let tfDY = dpdy(tfXZ);
  let tfDist = length(scene.vEyePosition.xyz - fragmentInputs.vPositionW);
  let tfMacro = textureSampleGrad(tfGroundNormal, tfGroundNormalSampler, tfXZ / 1000.0, 7, tfDX / 1000.0, tfDY / 1000.0).b;
  let tfMacro2 = textureSampleGrad(tfGroundNormal, tfGroundNormalSampler, tfXZ / 250.0 + vec2f(0.5), 0, tfDX / 250.0, tfDY / 250.0).b;
  var tfW = array<f32, 8>(fragmentInputs.vTfSplatA.x, fragmentInputs.vTfSplatA.y, fragmentInputs.vTfSplatA.z, fragmentInputs.vTfSplatA.w,
    fragmentInputs.vTfSplatB.x, fragmentInputs.vTfSplatB.y, fragmentInputs.vTfSplatB.z, fragmentInputs.vTfSplatB.w);
  var tfTile = array<f32, 8>(20.0, 25.0, 25.0, 50.0, 40.0, 40.0, 20.0, 20.0);
  let tfTurn = fract(fragmentInputs.vTfField * 7.31) > 0.5;
  let tfRipe = fract(fragmentInputs.vTfField * 13.7) > 0.55;
  var tfAlb = vec3f(0.0);
  var tfNrm = vec2f(0.0);
  var tfSum = 0.0;
  for (var i = 0; i < 8; i++) {
    let w = tfW[i];
    if (w < 0.004) { continue; }
    let tile = tfTile[i];
    var uv = tfXZ / tile;
    var gx = tfDX / tile;
    var gy = tfDY / tile;
    let turn = (i == 1 || i == 2) && tfTurn;
    if (turn) { uv = uv.yx; gx = gx.yx; gy = gy.yx; }
    let a = textureSampleGrad(tfGroundAlbedo, tfGroundAlbedoSampler, uv, i, gx, gy);
    let n = textureSampleGrad(tfGroundNormal, tfGroundNormalSampler, uv, i, gx, gy);
    let uvf = uv * 0.2 + vec2f(0.37, 0.71);
    let af = textureSampleGrad(tfGroundAlbedo, tfGroundAlbedoSampler, uvf, i, gx * 0.2, gy * 0.2);
    let nf = textureSampleGrad(tfGroundNormal, tfGroundNormalSampler, uvf, i, gx * 0.2, gy * 0.2);
    let far = mix(0.35, 1.0, smoothstep(tile * 3.0, tile * 30.0, tfDist));
    var c = pow(mix(a.rgb, af.rgb, far), vec3f(2.2));
    let nn = mix(n.rgb, nf.rgb, far);
    if (i == 1 && tfRipe) { c = dot(c, vec3f(0.3, 0.55, 0.15)) * vec3f(1.55, 1.2, 0.5); }
    if (i == 0) { c = c * mix(vec3f(0.92, 1.02, 0.9), vec3f(1.06, 1.0, 0.88), fract(fragmentInputs.vTfField * 5.3)); }
    let hw = w * exp2(nn.b * 5.0);
    var d = nn.rg * 2.0 - 1.0;
    d.y = -d.y;
    if (turn) { d = d.yx; }
    tfAlb += c * hw;
    tfNrm += d * hw;
    tfSum += hw;
  }
  tfAlb = tfAlb / max(tfSum, 1e-4);
  tfNrm = tfNrm / max(tfSum, 1e-4);
  tfAlb = tfAlb * (0.82 + 0.36 * tfMacro) * (0.92 + 0.16 * tfMacro2);
  let tfWet = 1.0 - smoothstep(uniforms.tfGroundParams.x - 0.3, uniforms.tfGroundParams.x + 1.4, fragmentInputs.vPositionW.y);
  tfAlb = tfAlb * (1.0 - tfWet * 0.42);
  surfaceAlbedo = tfAlb;
  let tfStrength = uniforms.tfGroundParams.y * (1.0 - 0.7 * smoothstep(800.0, 6000.0, tfDist));
  let tfT = normalize(vec3f(1.0, 0.0, 0.0) - normalW * normalW.x);
  let tfB = normalize(vec3f(0.0, 0.0, 1.0) - normalW * normalW.z);
  normalW = normalize(normalW + (tfT * tfNrm.x + tfB * tfNrm.y) * tfStrength);
}
#endif
`

export class GroundSplatPlugin extends MaterialPluginBase {
  private active = true
  /** Strength of the texture normals (0 flat). */
  normalStrength = 1.1

  constructor(material: Material, private readonly library: TextureLibrary) {
    super(material, 'GroundSplat', 220, { TFSPLAT: false })
    this._enable(true)
  }

  /** Turns the textured ground off for good (after a compile error). */
  disable(): void {
    if (!this.active) return
    this.active = false
    this._material.markAsDirty(Material.AllDirtyFlag)
  }

  get enabled(): boolean {
    return this.active
  }

  override getClassName(): string {
    return 'GroundSplatPlugin'
  }

  override isCompatible(): boolean {
    return true
  }

  override isReadyForSubMesh(): boolean {
    return this.library.groundAlbedo.isReady() && this.library.groundNormal.isReady()
  }

  override prepareDefines(defines: Record<string, unknown>, _scene: Scene, mesh: AbstractMesh): void {
    defines.TFSPLAT = this.active && mesh.isVerticesDataPresent(SPLAT_A)
  }

  override getAttributes(attributes: string[], _scene: Scene, mesh: AbstractMesh): void {
    if (this.active && mesh.isVerticesDataPresent(SPLAT_A)) attributes.push(SPLAT_A, SPLAT_B, FIELD_ATTRIBUTE)
  }

  override getSamplers(samplers: string[]): void {
    samplers.push('tfGroundAlbedo', 'tfGroundNormal')
  }

  override getUniforms(shaderLanguage?: ShaderLanguage) {
    const ubo = [{ name: 'tfGroundParams', size: 4, type: 'vec4' }]
    return shaderLanguage === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: '#ifdef TFSPLAT\nuniform vec4 tfGroundParams;\n#endif' }
  }

  override bindForSubMesh(ubo: UniformBuffer, _scene: Scene, _engine: Engine): void {
    if (!this.active) return
    ubo.updateFloat4('tfGroundParams', WATER_LEVEL, this.normalStrength, 0, 0)
    ubo.setTexture('tfGroundAlbedo', this.library.groundAlbedo)
    ubo.setTexture('tfGroundNormal', this.library.groundNormal)
  }

  override getActiveTextures(list: BaseTexture[]): void {
    list.push(this.library.groundAlbedo, this.library.groundNormal)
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
