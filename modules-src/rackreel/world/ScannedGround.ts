/**
 * The lake country's ground from scans: leaf litter in the woods, meadow turf, a worn trail, pebbles and sand along the water and granite
 * on the steep banks, each with its own normals and height. Every layer knows where it belongs from a few numbers per vertex (woods
 * cover, metres from the trail, marsh, how dry the meadow is) and from the ground's own height and slope at the pixel, and the layers'
 * heights decide which one shows where two meet, so leaves lie between stones instead of fading into them.
 *
 * The same shader wears tyre tracks into the ground (`GroundWear`) and follows the clearing's footpath mask (`bakeClearing`).
 */
import type { Material } from '@babylonjs/core/Materials/material'
import { Material as MaterialFlags } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { RawTexture2DArray } from '@babylonjs/core/Materials/Textures/rawTexture2DArray'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { Scene } from '@babylonjs/core/scene'
import type { GroundWear } from './GroundWear'
import type { LakeTier } from './LakeTier'
import { scanArray } from './ScanTextures'

const LAYERS = ['grass', 'leaves', 'path', 'rock', 'sand', 'pebbles'] as const
/** Metres one repeat of each layer covers. */
const SPAN = [2.6, 2.1, 2.7, 4.2, 2.3, 1.9] as const
/** Vertex data the shader reads: woods cover, metres from the trail (0..8), marsh, meadow dryness. */
export const SPLAT_KIND = 'groundSplat'

const COMMON = {
  scale: SPAN.map((s) => (1 / s).toFixed(4)).join(', '),
}

const GLSL_DEFS = `
#ifdef SCANGROUND
varying vec4 vSplat;
uniform highp sampler2DArray scanColor;
uniform highp sampler2DArray scanSurface;
uniform sampler2D wearSampler;
float gHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float gNoise(vec2 p) { vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f); return mix(mix(gHash(i), gHash(i + vec2(1.0, 0.0)), u.x), mix(gHash(i + vec2(0.0, 1.0)), gHash(i + vec2(1.0, 1.0)), u.x), u.y); }
#endif
`
const GLSL_MAIN = `
#ifdef SCANGROUND
{
  vec2 gp = vPositionW.xz;
  float gDist = distance(vEyePosition.xyz, vPositionW);
  float n1 = gNoise(gp * 0.13), n2 = gNoise(gp * 0.83 + 7.0), n3 = gNoise(gp * 3.1 + 3.0);
  float slope = 1.0 - normalW.y;
  float h = vPositionW.y;
  float worn = texture2D(wearSampler, (gp - wearArea.xy) * wearArea.z).r * wearArea.w;
  float foot = 0.0;
#ifdef AMBIENT
  foot = 1.0 - texture2D(ambientSampler, vAmbientUV).g;
#endif
  float w[6];
  w[0] = 1.0; w[1] = 0.0; w[2] = 0.0; w[3] = 0.0; w[4] = 0.0; w[5] = 0.0;
  float cover[5];
  cover[0] = smoothstep(0.1, 0.42, vSplat.x + (n1 - 0.5) * 0.3 + (n2 - 0.5) * 0.24) * (1.0 - vSplat.z);
  cover[1] = max(max(1.0 - smoothstep(1.0, 2.1, vSplat.y + (n2 - 0.5) * 1.1), smoothstep(0.25, 0.7, foot + (n3 - 0.5) * 0.25)), smoothstep(0.3, 0.95, worn));
  cover[2] = smoothstep(0.1, 0.21, slope + (n2 - 0.5) * 0.05);
  cover[3] = (1.0 - smoothstep(0.5, 1.15, h + (n1 - 0.5) * 0.9 + (n2 - 0.5) * 0.3)) * (1.0 - vSplat.z * 0.85);
  cover[4] = cover[3] * max(smoothstep(0.42, 0.72, n1 * 0.6 + n2 * 0.55), 1.0 - smoothstep(-0.5, 0.15, h)) * 0.95;
  for (int i = 0; i < 5; i++) { for (int j = 0; j <= i; j++) w[j] *= 1.0 - cover[i]; w[i + 1] = cover[i]; }
  float raw[6] = float[6](${COMMON.scale});
  vec2 gdx = dFdx(gp), gdy = dFdy(gp);
  float farK = smoothstep(9.0, 46.0, gDist);
  vec3 cols[6]; vec3 surf[6]; float top = 0.0; float rank[6];
  for (int i = 0; i < 6; i++) {
    cols[i] = vec3(0.0); surf[i] = vec3(0.5); rank[i] = -1.0;
    if (w[i] < 0.012) continue;
    float a = 0.6 + float(i) * 1.7;
    mat2 turn = mat2(cos(a), sin(a), -sin(a), cos(a));
    vec2 at = turn * gp * raw[i], dx = turn * gdx * raw[i], dy = turn * gdy * raw[i];
    vec3 c = vec3(0.0), s = vec3(0.0);
    if (farK < 0.99) { c = textureGrad(scanColor, vec3(at, float(i)), dx, dy).rgb; s = textureGrad(scanSurface, vec3(at, float(i)), dx, dy).rgb; }
    if (farK > 0.01) { c = mix(c, textureGrad(scanColor, vec3(at * 0.27 + 0.37, float(i)), dx * 0.27, dy * 0.27).rgb, farK); s = mix(s, textureGrad(scanSurface, vec3(at * 0.27 + 0.37, float(i)), dx * 0.27, dy * 0.27).rgb, farK); }
    vec2 bump = (s.xy * 2.0 - 1.0) * vec2(1.0, -1.0);
    surf[i] = vec3(bump * turn, s.z);
    cols[i] = c;
    rank[i] = w[i] + (s.z - 0.5) * 0.55 * min(1.0, w[i] * 4.0);
    top = max(top, rank[i]);
  }
  vec3 ground = vec3(0.0); vec3 relief = vec3(0.0); float total = 0.0;
  for (int i = 0; i < 6; i++) { float k = max(rank[i] - top + 0.16, 0.0); ground += cols[i] * k; relief += surf[i] * k; total += k; }
  ground /= total; relief /= total;
  float grassy = clamp(w[0], 0.0, 1.0);
  ground *= mix(vec3(1.0), mix(vec3(0.86, 0.93, 0.86), vec3(1.08, 0.98, 0.9), vSplat.w), grassy);
  ground *= mix(vec3(1.0), vec3(0.66, 0.74, 0.58), vSplat.z * grassy);
  ground *= 0.84 + 0.22 * n1 + 0.1 * gNoise(gp * 0.031 + 11.0);
  ground *= mix(1.0, 0.8, smoothstep(0.004, 0.05, worn) * (1.0 - smoothstep(0.3, 0.9, worn)));
  float wet = 1.0 - smoothstep(0.08, 0.42, h + (n1 - 0.5) * 0.25);
  ground *= mix(vec3(1.0), vec3(0.58, 0.56, 0.54), wet);
  ground *= mix(vec3(1.0), vec3(0.7, 0.74, 0.58), 1.0 - smoothstep(-1.6, -0.1, h));
#ifdef VERTEXCOLOR
  ground *= vColor.rgb;
#endif
  baseColor.rgb = ground;
  normalW = normalize(normalW + vec3(relief.x, 0.0, relief.y) * mix(1.15, 0.5, farK) * (1.0 - wet * 0.35));
}
#endif
`

const WGSL_DEFS = `
#ifdef SCANGROUND
varying vSplat: vec4f;
var scanColorSampler: sampler;
var scanColor: texture_2d_array<f32>;
var scanSurfaceSampler: sampler;
var scanSurface: texture_2d_array<f32>;
var wearSamplerSampler: sampler;
var wearSampler: texture_2d<f32>;
fn gHash(p: vec2f) -> f32 { var q = fract(vec3f(p.x, p.y, p.x) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn gNoise(p: vec2f) -> f32 { let i = floor(p); let f = fract(p); let u = f * f * (3.0 - 2.0 * f); return mix(mix(gHash(i), gHash(i + vec2f(1.0, 0.0)), u.x), mix(gHash(i + vec2f(0.0, 1.0)), gHash(i + vec2f(1.0, 1.0)), u.x), u.y); }
#endif
`
const WGSL_MAIN = `
#ifdef SCANGROUND
{
  let gp = fragmentInputs.vPositionW.xz;
  let gDist = distance(scene.vEyePosition.xyz, fragmentInputs.vPositionW);
  let n1 = gNoise(gp * 0.13);
  let n2 = gNoise(gp * 0.83 + 7.0);
  let n3 = gNoise(gp * 3.1 + 3.0);
  let slope = 1.0 - normalW.y;
  let h = fragmentInputs.vPositionW.y;
  let splat = fragmentInputs.vSplat;
  let worn = textureSampleLevel(wearSampler, wearSamplerSampler, (gp - uniforms.wearArea.xy) * uniforms.wearArea.z, 0.0).r * uniforms.wearArea.w;
  var foot = 0.0;
#ifdef AMBIENT
  foot = 1.0 - textureSampleLevel(ambientSampler, ambientSamplerSampler, fragmentInputs.vAmbientUV, 0.0).g;
#endif
  var w = array<f32, 6>(1.0, 0.0, 0.0, 0.0, 0.0, 0.0);
  var cover = array<f32, 5>();
  cover[0] = smoothstep(0.1, 0.42, splat.x + (n1 - 0.5) * 0.3 + (n2 - 0.5) * 0.24) * (1.0 - splat.z);
  cover[1] = max(max(1.0 - smoothstep(1.0, 2.1, splat.y + (n2 - 0.5) * 1.1), smoothstep(0.25, 0.7, foot + (n3 - 0.5) * 0.25)), smoothstep(0.3, 0.95, worn));
  cover[2] = smoothstep(0.1, 0.21, slope + (n2 - 0.5) * 0.05);
  cover[3] = (1.0 - smoothstep(0.5, 1.15, h + (n1 - 0.5) * 0.9 + (n2 - 0.5) * 0.3)) * (1.0 - splat.z * 0.85);
  cover[4] = cover[3] * max(smoothstep(0.42, 0.72, n1 * 0.6 + n2 * 0.55), 1.0 - smoothstep(-0.5, 0.15, h)) * 0.95;
  for (var i = 0; i < 5; i++) { for (var j = 0; j <= i; j++) { w[j] *= 1.0 - cover[i]; } w[i + 1] = cover[i]; }
  let raw = array<f32, 6>(${COMMON.scale});
  let gdx = dpdx(gp);
  let gdy = dpdy(gp);
  let farK = smoothstep(9.0, 46.0, gDist);
  var cols = array<vec3f, 6>();
  var surf = array<vec3f, 6>();
  var rank = array<f32, 6>();
  var top = 0.0;
  for (var i = 0; i < 6; i++) {
    cols[i] = vec3f(0.0); surf[i] = vec3f(0.5); rank[i] = -1.0;
    if (w[i] < 0.012) { continue; }
    let a = 0.6 + f32(i) * 1.7;
    let turn = mat2x2f(cos(a), sin(a), -sin(a), cos(a));
    let at = turn * gp * raw[i];
    let dx = turn * gdx * raw[i];
    let dy = turn * gdy * raw[i];
    var c = vec3f(0.0);
    var s = vec3f(0.0);
    if (farK < 0.99) { c = textureSampleGrad(scanColor, scanColorSampler, at, i, dx, dy).rgb; s = textureSampleGrad(scanSurface, scanSurfaceSampler, at, i, dx, dy).rgb; }
    if (farK > 0.01) { c = mix(c, textureSampleGrad(scanColor, scanColorSampler, at * 0.27 + 0.37, i, dx * 0.27, dy * 0.27).rgb, farK); s = mix(s, textureSampleGrad(scanSurface, scanSurfaceSampler, at * 0.27 + 0.37, i, dx * 0.27, dy * 0.27).rgb, farK); }
    let bump = (s.xy * 2.0 - 1.0) * vec2f(1.0, -1.0);
    surf[i] = vec3f(bump * turn, s.z);
    cols[i] = c;
    rank[i] = w[i] + (s.z - 0.5) * 0.55 * min(1.0, w[i] * 4.0);
    top = max(top, rank[i]);
  }
  var ground = vec3f(0.0);
  var relief = vec3f(0.0);
  var total = 0.0;
  for (var i = 0; i < 6; i++) { let k = max(rank[i] - top + 0.16, 0.0); ground += cols[i] * k; relief += surf[i] * k; total += k; }
  ground /= total;
  relief /= total;
  let grassy = clamp(w[0], 0.0, 1.0);
  ground *= mix(vec3f(1.0), mix(vec3f(0.86, 0.93, 0.86), vec3f(1.08, 0.98, 0.9), splat.w), grassy);
  ground *= mix(vec3f(1.0), vec3f(0.66, 0.74, 0.58), splat.z * grassy);
  ground *= 0.84 + 0.22 * n1 + 0.1 * gNoise(gp * 0.031 + 11.0);
  ground *= mix(1.0, 0.8, smoothstep(0.004, 0.05, worn) * (1.0 - smoothstep(0.3, 0.9, worn)));
  let wet = 1.0 - smoothstep(0.08, 0.42, h + (n1 - 0.5) * 0.25);
  ground *= mix(vec3f(1.0), vec3f(0.58, 0.56, 0.54), wet);
  ground *= mix(vec3f(1.0), vec3f(0.7, 0.74, 0.58), 1.0 - smoothstep(-1.6, -0.1, h));
#ifdef VERTEXCOLOR
  ground *= fragmentInputs.vColor.rgb;
#endif
  baseColor = vec4f(ground, baseColor.a);
  normalW = normalize(normalW + vec3f(relief.x, 0.0, relief.y) * mix(1.15, 0.5, farK) * (1.0 - wet * 0.35));
}
#endif
`

/** Scan layers for the ground, swapped in place when the Graphics preset changes. */
export class ScannedGround extends MaterialPluginBase {
  private color: RawTexture2DArray | null = null
  private surface: RawTexture2DArray | null = null
  private wanted = ''

  constructor(material: Material, private readonly wear: GroundWear) {
    super(material, 'ScannedGround', 210, { SCANGROUND: false })
    this._enable(true)
  }

  /** Loads the preset's scan sizes; the ground keeps what it has until they are in. */
  async load(scene: Scene, tier: LakeTier): Promise<void> {
    const { color, surface } = tier.ground
    const key = `${color}/${surface}`
    if (key === this.wanted) return
    this.wanted = key
    const [nextColor, nextSurface] = await Promise.all([
      scanArray(scene, 'ground-color', LAYERS.map((l) => `ground/${l}-color-${color}.avif`), tier.anisotropy),
      scanArray(scene, 'ground-surface', LAYERS.map((l) => `ground/${l}-surface-${surface}.avif`), tier.anisotropy),
    ])
    if (this.wanted !== key) {
      nextColor.dispose()
      nextSurface.dispose()
      return
    }
    const old = [this.color, this.surface]
    this.color = nextColor
    this.surface = nextSurface
    const material = this._material as StandardMaterial
    material.unfreeze()
    material.markAsDirty(MaterialFlags.AllDirtyFlag)
    scene.onAfterRenderObservable.addOnce(() => { for (const texture of old) texture?.dispose() })
  }

  override getClassName() { return 'ScannedGround' }
  override isCompatible() { return true }
  override prepareDefines(defines: Record<string, unknown>) { defines.SCANGROUND = this.color !== null }
  override isReadyForSubMesh() { return this.wear.texture.isReady() }
  override getSamplers(samplers: string[]) { samplers.push('scanColor', 'scanSurface', 'wearSampler') }
  override getAttributes(attributes: string[]) { attributes.push(SPLAT_KIND) }

  override getUniforms(language?: ShaderLanguage) {
    const ubo = [{ name: 'wearArea', size: 4, type: 'vec4' }]
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: '#ifdef SCANGROUND\nuniform vec4 wearArea;\n#endif' }
  }

  override bindForSubMesh(ubo: UniformBuffer) {
    const a = this.wear.area
    ubo.updateFloat4('wearArea', a.x, a.y, a.z, a.w)
    if (!this.color) return
    ubo.setTexture('wearSampler', this.wear.texture)
    ubo.setTexture('scanColor', this.color)
    ubo.setTexture('scanSurface', this.surface!)
  }

  override getActiveTextures(list: BaseTexture[]) {
    list.push(this.wear.texture)
    if (this.color) list.push(this.color, this.surface!)
  }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): { [point: string]: string } | null {
    const wgsl = language === ShaderLanguage.WGSL
    if (shaderType === 'vertex') {
      return wgsl
        ? { CUSTOM_VERTEX_DEFINITIONS: `#ifdef SCANGROUND\nattribute ${SPLAT_KIND}: vec4f;\nvarying vSplat: vec4f;\n#endif`, CUSTOM_VERTEX_MAIN_END: `#ifdef SCANGROUND\nvertexOutputs.vSplat = vertexInputs.${SPLAT_KIND};\n#endif` }
        : { CUSTOM_VERTEX_DEFINITIONS: `#ifdef SCANGROUND\nattribute vec4 ${SPLAT_KIND};\nvarying vec4 vSplat;\n#endif`, CUSTOM_VERTEX_MAIN_END: `#ifdef SCANGROUND\nvSplat = ${SPLAT_KIND};\n#endif` }
    }
    return wgsl
      ? { CUSTOM_FRAGMENT_DEFINITIONS: WGSL_DEFS, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: WGSL_MAIN }
      : { CUSTOM_FRAGMENT_DEFINITIONS: GLSL_DEFS, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: GLSL_MAIN }
  }
}
