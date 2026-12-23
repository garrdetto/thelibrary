/**
 * Soft edges for the unfiltered cascaded shadows (`CascadedShadows.ts`).
 *
 * The cascades are sampled unfiltered because Babylon's filtered modes (PCF, PCSS) drew no shade with the reversed depth
 * buffer on WebGPU, and an unfiltered lookup gives hard, stair-stepped shadow edges. This swaps the body of Babylon's
 * unfiltered cascade lookup (`computeShadowCSM` in the `shadowsFragmentFunctions` include, GLSL and WGSL) for a 3x3
 * texel filter: sixteen texel reads, each compared with the fragment's depth, weighted bilinearly so the edge moves
 * smoothly between texels. Each texel is compared with the depth the surface itself has there (its slope is read from the
 * neighbouring pixels), so a wall the sun only grazes doesn't shade itself in stripes. Only the cascaded lookup changes, so the cached shadow layers (`ShadowLayers.ts`) that the
 * other modules use are untouched.
 *
 * The includes are imported here so they are in the shader store before the patch, and Babylon's own registration only
 * fills an empty slot, so the patched text stays.
 */
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore'
import { shadowsFragmentFunctions } from '@babylonjs/core/Shaders/ShadersInclude/shadowsFragmentFunctions'
import { shadowsFragmentFunctionsWGSL } from '@babylonjs/core/ShadersWGSL/ShadersInclude/shadowsFragmentFunctions'

const INCLUDE = 'shadowsFragmentFunctions'

/** The most a surface's depth (0..1 across the shadow map's range) may change from one texel to the next. */
const STEEPEST = '0.004'

/** The GLSL lookup: same signature as Babylon's, 3x3 filtered. */
export const SOFT_CSM_GLSL = `float computeShadowCSM(float layer,vec4 vPositionFromLight,float depthMetric,highp sampler2DArray shadowSampler,float darkness,float frustumEdgeFalloff)
{vec3 clipSpace=vPositionFromLight.xyz/vPositionFromLight.w;vec2 uv=0.5*clipSpace.xy+vec2(0.5);float depth=clamp(depthMetric,0.,1.0);
vec2 size=vec2(textureSize(shadowSampler,0).xy);vec2 texel=uv*size-vec2(0.5);vec2 base=floor(texel);vec2 f=texel-base;ivec2 top=ivec2(size)-ivec2(1);float lit=0.;
vec3 ax=vec3(dFdx(texel),dFdx(depthMetric));vec3 ay=vec3(dFdy(texel),dFdy(depthMetric));float det=ax.x*ay.y-ax.y*ay.x;
vec2 slope=abs(det)<1e-8?vec2(0.):clamp(vec2(ax.z*ay.y-ay.z*ax.y,ay.z*ax.x-ax.z*ay.x)/det,vec2(-${STEEPEST}),vec2(${STEEPEST}));
for(int j=0;j<4;j++){float wy=j==0?1.-f.y:(j==3?f.y:1.);for(int i=0;i<4;i++){float wx=i==0?1.-f.x:(i==3?f.x:1.);
ivec2 c=clamp(ivec2(base)+ivec2(i-1,j-1),ivec2(0),top);
#ifndef SHADOWFLOAT
float stored=unpack(texelFetch(shadowSampler,ivec3(c,int(layer)),0));
#else
float stored=texelFetch(shadowSampler,ivec3(c,int(layer)),0).x;
#endif
lit+=wx*wy*(depth+dot(slope,vec2(float(i-1),float(j-1))-f)>stored?0.:1.);}}
return mix(computeFallOff(darkness,clipSpace.xy,frustumEdgeFalloff),1.,lit/9.);}`

/** The WGSL lookup: same signature as Babylon's, 3x3 filtered. */
export const SOFT_CSM_WGSL = `fn computeShadowCSM(layer: i32,vPositionFromLight: vec4f,depthMetric: f32,shadowTexture: texture_2d_array<f32>,shadowSampler: sampler,darkness: f32,frustumEdgeFalloff: f32)->f32
{let clipSpace: vec3f=vPositionFromLight.xyz/vPositionFromLight.w;let uv: vec2f=0.5*clipSpace.xy+vec2f(0.5);let depth: f32=clamp(depthMetric,0.,1.0);
let size: vec2f=vec2f(textureDimensions(shadowTexture,0));let texel: vec2f=uv*size-vec2f(0.5);let base: vec2f=floor(texel);let f: vec2f=texel-base;let top: vec2i=vec2i(size)-vec2i(1);var lit: f32=0.;
let ax: vec3f=vec3f(dpdx(texel),dpdx(depthMetric));let ay: vec3f=vec3f(dpdy(texel),dpdy(depthMetric));let det: f32=ax.x*ay.y-ax.y*ay.x;
let slope: vec2f=select(clamp(vec2f(ax.z*ay.y-ay.z*ax.y,ay.z*ax.x-ax.z*ay.x)/det,vec2f(-${STEEPEST}),vec2f(${STEEPEST})),vec2f(0.),abs(det)<1e-8);
for (var j: i32=0; j<4; j++) {let wy: f32=select(select(1.,f.y,j==3),1.-f.y,j==0);for (var i: i32=0; i<4; i++) {let wx: f32=select(select(1.,f.x,i==3),1.-f.x,i==0);
let c: vec2i=clamp(vec2i(base)+vec2i(i-1,j-1),vec2i(0),top);
#ifndef SHADOWFLOAT
let stored: f32=unpack(textureLoad(shadowTexture,c,layer,0));
#else
let stored: f32=textureLoad(shadowTexture,c,layer,0).x;
#endif
lit+=wx*wy*select(1.,0.,depth+dot(slope,vec2f(f32(i-1),f32(j-1))-f)>stored);}}
return mix(computeFallOff(darkness,clipSpace.xy,frustumEdgeFalloff),1.,lit/9.);}`

/** Babylon's unfiltered lookups end on these returns. */
const GLSL_END = 'return shadowPixelDepth>shadow ? computeFallOff(darkness,clipSpace.xy,frustumEdgeFalloff) : 1.;}'
const WGSL_END = 'return select(1.,computeFallOff(darkness,clipSpace.xy,frustumEdgeFalloff),shadowPixelDepth>shadow );}'

/** Replaces the function that starts at `start` and ends with `end` in `source`; null when it isn't found. */
export function replaceLookup(source: string, start: string, end: string, replacement: string): string | null {
  if (source.includes(replacement)) return source
  const from = source.indexOf(start)
  if (from < 0) return null
  const to = source.indexOf(end, from)
  if (to < 0) return null
  return source.slice(0, from) + replacement + source.slice(to + end.length)
}

let applied = false

/** Patches both shader languages once; true when both lookups were found and replaced. */
export function softenCascadeShadows(): boolean {
  if (applied) return true
  const glsl = ShaderStore.IncludesShadersStore[INCLUDE] ?? shadowsFragmentFunctions.shader
  const wgsl = ShaderStore.IncludesShadersStoreWGSL[INCLUDE] ?? shadowsFragmentFunctionsWGSL.shader
  const softGlsl = replaceLookup(glsl, 'float computeShadowCSM(', GLSL_END, SOFT_CSM_GLSL)
  const softWgsl = replaceLookup(wgsl, 'fn computeShadowCSM(', WGSL_END, SOFT_CSM_WGSL)
  if (softGlsl) ShaderStore.IncludesShadersStore[INCLUDE] = softGlsl
  if (softWgsl) ShaderStore.IncludesShadersStoreWGSL[INCLUDE] = softWgsl
  applied = !!softGlsl && !!softWgsl
  if (!applied) console.warn('[rackreel] soft cascaded shadows: Babylon shadow lookup not found, edges stay hard')
  return applied
}
