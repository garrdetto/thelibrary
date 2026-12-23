/**
 * Puts a photographed surface (`PhotoSurfaces.ts`) on a town material that is laid out by its mesh's own UVs, in metres:
 * house siding, brick fronts, roofs, porches, concrete work. The material keeps its colour (paint, vertex colours, night
 * tint); the scan is divided by its average, so it adds only what the camera saw on top of that. A slow noise in world
 * space weathers big walls a little so two houses never match exactly.
 *
 * Written in GLSL (WebGL2) and WGSL (WebGPU), for PBRMaterial.
 */
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { PhotoSet } from './PhotoSurfaces'

/**
 * `even`: how much of a scan's own large light and dark patches and dents is taken out (0..1), so a wide roof shows no
 * repeating stripes. `stretch`: copies up a surface for each copy across it.
 * `triplanar`: laid by where the surface is in the world instead of by its UVs, from three sides at once (rock faces and boulders).
 */
export interface WallLook { repeat: number; bump: number; contrast: number; triplanar?: boolean; even?: number; stretch?: number }

const GLSL_DEFS = `
#ifdef PHOTO_WALL
uniform sampler2D pwAlbedoSampler;
uniform sampler2D pwDetailSampler;
float pwHash(vec3 p) { vec3 q = fract(p * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
float pwNoise(vec3 p) {
  vec3 i = floor(p); vec3 f = fract(p); vec3 s = f * f * (3.0 - 2.0 * f);
  float a = mix(mix(pwHash(i), pwHash(i + vec3(1.0, 0.0, 0.0)), s.x), mix(pwHash(i + vec3(0.0, 1.0, 0.0)), pwHash(i + vec3(1.0, 1.0, 0.0)), s.x), s.y);
  float b = mix(mix(pwHash(i + vec3(0.0, 0.0, 1.0)), pwHash(i + vec3(1.0, 0.0, 1.0)), s.x), mix(pwHash(i + vec3(0.0, 1.0, 1.0)), pwHash(i + vec3(1.0, 1.0, 1.0)), s.x), s.y);
  return mix(a, b, s.z);
}
#endif
`
const GLSL_MAIN = `
#ifdef PHOTO_WALL
{
#ifdef PHOTO_ROCK
  vec3 pwP = vPositionW * pwLook.x;
  vec3 pwW = pow(abs(normalW), vec3(4.0));
  pwW /= pwW.x + pwW.y + pwW.z;
  vec3 pwColor = pow(texture2D(pwAlbedoSampler, pwP.zy).rgb, vec3(2.2)) * pwW.x + pow(texture2D(pwAlbedoSampler, pwP.xz).rgb, vec3(2.2)) * pwW.y + pow(texture2D(pwAlbedoSampler, pwP.xy).rgb, vec3(2.2)) * pwW.z;
  vec4 pwDx = texture2D(pwDetailSampler, pwP.zy), pwDy = texture2D(pwDetailSampler, pwP.xz), pwDz = texture2D(pwDetailSampler, pwP.xy);
  vec4 pwDetail = pwDx * pwW.x + pwDy * pwW.y + pwDz * pwW.z;
  vec2 pwNx = pwDx.xy * 2.0 - 1.0, pwNy = pwDy.xy * 2.0 - 1.0, pwNz = pwDz.xy * 2.0 - 1.0;
  normalW = normalize(normalW + (vec3(0.0, pwNx.y, pwNx.x) * pwW.x + vec3(pwNy.x, 0.0, pwNy.y) * pwW.y + vec3(pwNz.x, pwNz.y, 0.0) * pwW.z) * pwLook.y);
#else
  vec2 pwUv = vec2(vAlbedoUV.x, -vAlbedoUV.y * pwMean.w) * pwLook.x;
  vec3 pwColor = pow(texture2D(pwAlbedoSampler, pwUv).rgb, vec3(2.2));
  vec4 pwDetail = texture2D(pwDetailSampler, pwUv);
  if (pwLook.w > 0.0) {
    float pwTop = log2(float(textureSize(pwAlbedoSampler, 0).x)) - 3.0;
    vec3 pwPatch = pow(textureLod(pwAlbedoSampler, pwUv, pwTop).rgb, vec3(2.2));
    vec4 pwLean = textureLod(pwDetailSampler, pwUv, pwTop);
    pwColor *= mix(vec3(1.0), pwMean.rgb / max(pwPatch, vec3(0.004)), pwLook.w);
    pwDetail.xy -= (pwLean.xy - 0.5) * pwLook.w;
  }
#endif
  // Pale walls are painted: one even coat, with only the joints and dents showing through.
  float pwCoat = smoothstep(0.5, 0.74, min(surfaceAlbedo.r, min(surfaceAlbedo.g, surfaceAlbedo.b)));
  vec3 pwOver = pwColor / pwMean.rgb;
  pwOver = mix(pwOver, vec3(mix(1.0, dot(pwOver, vec3(0.333)), 0.35)), pwCoat);
  surfaceAlbedo *= mix(vec3(1.0), pwOver, pwLook.z) * mix(1.0, pwDetail.a, 0.8);
  surfaceAlbedo *= 0.93 + 0.14 * pwNoise(vPositionW * vec3(0.55, 0.32, 0.55));
  surfaceAlbedo *= 0.94 + 0.1 * pwNoise(vPositionW * vec3(6.1, 0.42, 6.1));
  #if defined(BUMP) && !defined(PHOTO_ROCK)
    vec2 pwN = (pwDetail.xy * 2.0 - 1.0) * vec2(1.0, -1.0);
    normalW = perturbNormalBase(TBN, normalize(vec3(pwN, sqrt(max(0.05, 1.0 - dot(pwN, pwN))))), pwLook.y);
  #endif
}
#endif
`
const WGSL_DEFS = `
#ifdef PHOTO_WALL
var pwAlbedoSamplerSampler: sampler;
var pwAlbedoSampler: texture_2d<f32>;
var pwDetailSamplerSampler: sampler;
var pwDetailSampler: texture_2d<f32>;
fn pwHash(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn pwNoise(p: vec3f) -> f32 {
  let i = floor(p); let f = fract(p); let s = f * f * (3.0 - 2.0 * f);
  let a = mix(mix(pwHash(i), pwHash(i + vec3f(1.0, 0.0, 0.0)), s.x), mix(pwHash(i + vec3f(0.0, 1.0, 0.0)), pwHash(i + vec3f(1.0, 1.0, 0.0)), s.x), s.y);
  let b = mix(mix(pwHash(i + vec3f(0.0, 0.0, 1.0)), pwHash(i + vec3f(1.0, 0.0, 1.0)), s.x), mix(pwHash(i + vec3f(0.0, 1.0, 1.0)), pwHash(i + vec3f(1.0, 1.0, 1.0)), s.x), s.y);
  return mix(a, b, s.z);
}
#endif
`
const WGSL_MAIN = `
#ifdef PHOTO_WALL
{
#ifdef PHOTO_ROCK
  let pwP = fragmentInputs.vPositionW * uniforms.pwLook.x;
  var pwW = pow(abs(normalW), vec3f(4.0));
  pwW = pwW / (pwW.x + pwW.y + pwW.z);
  let pwColor = pow(textureSample(pwAlbedoSampler, pwAlbedoSamplerSampler, pwP.zy).rgb, vec3f(2.2)) * pwW.x + pow(textureSample(pwAlbedoSampler, pwAlbedoSamplerSampler, pwP.xz).rgb, vec3f(2.2)) * pwW.y + pow(textureSample(pwAlbedoSampler, pwAlbedoSamplerSampler, pwP.xy).rgb, vec3f(2.2)) * pwW.z;
  let pwDx = textureSample(pwDetailSampler, pwDetailSamplerSampler, pwP.zy);
  let pwDy = textureSample(pwDetailSampler, pwDetailSamplerSampler, pwP.xz);
  let pwDz = textureSample(pwDetailSampler, pwDetailSamplerSampler, pwP.xy);
  let pwDetail = pwDx * pwW.x + pwDy * pwW.y + pwDz * pwW.z;
  let pwNx = pwDx.xy * 2.0 - 1.0;
  let pwNy = pwDy.xy * 2.0 - 1.0;
  let pwNz = pwDz.xy * 2.0 - 1.0;
  normalW = normalize(normalW + (vec3f(0.0, pwNx.y, pwNx.x) * pwW.x + vec3f(pwNy.x, 0.0, pwNy.y) * pwW.y + vec3f(pwNz.x, pwNz.y, 0.0) * pwW.z) * uniforms.pwLook.y);
#else
  let pwUv = vec2f(fragmentInputs.vAlbedoUV.x, -fragmentInputs.vAlbedoUV.y * uniforms.pwMean.w) * uniforms.pwLook.x;
  var pwColor = pow(textureSample(pwAlbedoSampler, pwAlbedoSamplerSampler, pwUv).rgb, vec3f(2.2));
  var pwDetail = textureSample(pwDetailSampler, pwDetailSamplerSampler, pwUv);
  if (uniforms.pwLook.w > 0.0) {
    let pwTop = log2(f32(textureDimensions(pwAlbedoSampler, 0).x)) - 3.0;
    let pwPatch = pow(textureSampleLevel(pwAlbedoSampler, pwAlbedoSamplerSampler, pwUv, pwTop).rgb, vec3f(2.2));
    let pwLean = textureSampleLevel(pwDetailSampler, pwDetailSamplerSampler, pwUv, pwTop);
    pwColor = pwColor * mix(vec3f(1.0), uniforms.pwMean.rgb / max(pwPatch, vec3f(0.004)), uniforms.pwLook.w);
    pwDetail = vec4f(pwDetail.xy - (pwLean.xy - 0.5) * uniforms.pwLook.w, pwDetail.zw);
  }
#endif
  let pwCoat = smoothstep(0.5, 0.74, min(surfaceAlbedo.r, min(surfaceAlbedo.g, surfaceAlbedo.b)));
  var pwOver = pwColor / uniforms.pwMean.rgb;
  pwOver = mix(pwOver, vec3f(mix(1.0, dot(pwOver, vec3f(0.333)), 0.35)), pwCoat);
  surfaceAlbedo = surfaceAlbedo * mix(vec3f(1.0), pwOver, uniforms.pwLook.z) * mix(1.0, pwDetail.a, 0.8);
  surfaceAlbedo = surfaceAlbedo * (0.93 + 0.14 * pwNoise(fragmentInputs.vPositionW * vec3f(0.55, 0.32, 0.55)));
  surfaceAlbedo = surfaceAlbedo * (0.94 + 0.1 * pwNoise(fragmentInputs.vPositionW * vec3f(6.1, 0.42, 6.1)));
  #if defined(BUMP) && !defined(PHOTO_ROCK)
    let pwN = (pwDetail.xy * 2.0 - 1.0) * vec2f(1.0, -1.0);
    normalW = perturbNormalBase(TBN, normalize(vec3f(pwN, sqrt(max(0.05, 1.0 - dot(pwN, pwN))))), uniforms.pwLook.y);
  #endif
}
#endif
`

/** The sky's light on a bump facing hard away from it can come out below zero and eat the sunlight: black flecks along siding laps. */
const GLSL_LIGHT = `
#if defined(PHOTO_WALL) && defined(REFLECTION)
finalIrradiance = max(finalIrradiance, vec3(0.0));
finalRadianceScaled = max(finalRadianceScaled, vec3(0.0));
#endif
`
const WGSL_LIGHT = GLSL_LIGHT.replaceAll('vec3(0.0)', 'vec3f(0.0)')

export class PhotoWallPlugin extends MaterialPluginBase {
  private on = true

  constructor(private readonly target: PBRMaterial, private readonly set: PhotoSet, private readonly look: WallLook) {
    super(target, 'PhotoWall', 206, { PHOTO_WALL: false, PHOTO_ROCK: false }, false)
    // `hardBindForSubMesh` runs for frozen materials too, so scans that arrive late reach them; it has to be asked for before joining.
    this.registerForExtraEvents = true
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }

  /** Takes the scan off again (its images could not be had). */
  off(): void {
    this.on = false
    const frozen = this.target.isFrozen
    if (frozen) this.target.unfreeze()
    this.markAllDefinesAsDirty()
    if (frozen) this.target.freeze()
  }

  override getClassName(): string { return 'PhotoWallPlugin' }
  override isCompatible(): boolean { return true }
  override prepareDefines(defines: Record<string, unknown>): void {
    defines.PHOTO_WALL = this.on
    defines.PHOTO_ROCK = this.on && !!this.look.triplanar
  }
  override getSamplers(samplers: string[]): void { samplers.push('pwAlbedoSampler', 'pwDetailSampler') }
  override isReadyForSubMesh(): boolean { return !this.on || (this.set.albedo.isReady() && this.set.detail.isReady()) }

  override getUniforms(language?: ShaderLanguage): { ubo: { name: string; size: number; type: string }[]; fragment?: string } {
    const ubo = [{ name: 'pwLook', size: 4, type: 'vec4' }, { name: 'pwMean', size: 4, type: 'vec4' }]
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: '#ifdef PHOTO_WALL\nuniform vec4 pwLook;\nuniform vec4 pwMean;\n#endif' }
  }

  override hardBindForSubMesh(ubo: UniformBuffer): void {
    const { set, look } = this
    ubo.updateFloat4('pwLook', 1 / look.repeat, look.bump, look.contrast, look.even ?? 0)
    ubo.updateFloat4('pwMean', set.average[0], set.average[1], set.average[2], look.stretch ?? 1)
    if (!this.on) return
    ubo.setTexture('pwAlbedoSampler', set.albedo)
    ubo.setTexture('pwDetailSampler', set.detail)
  }

  override hasTexture(texture: BaseTexture): boolean { return this.set.albedo === texture || this.set.detail === texture }
  override getActiveTextures(list: BaseTexture[]): void { if (this.on) list.push(this.set.albedo, this.set.detail) }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): Record<string, string> | null {
    if (shaderType === 'vertex') return null
    return language === ShaderLanguage.WGSL
      ? { CUSTOM_FRAGMENT_DEFINITIONS: WGSL_DEFS, CUSTOM_FRAGMENT_UPDATE_ALPHA: WGSL_MAIN, CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: WGSL_LIGHT }
      : { CUSTOM_FRAGMENT_DEFINITIONS: GLSL_DEFS, CUSTOM_FRAGMENT_UPDATE_ALPHA: GLSL_MAIN, CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: GLSL_LIGHT }
  }
}
