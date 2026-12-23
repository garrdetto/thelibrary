/**
 * The foliage material: one custom `ShaderMaterial` for grass, ferns, cattails, weeds, trunks and crowns, drawn as thin instances.
 * The vertex shader takes the thin-instance matrix (`world0`..`world3`) and a per-instance `instanceColor` (rgb tint, alpha = wind phase),
 * and bends everything above a height threshold with the wind in world space, so roots and trunk bases stay put. The fragment shader
 * alpha-tests leaf cards (`discard` under 0.3) and lights them the way the scene's standard materials are lit: the sun or moon with its
 * shadow map (or the cascaded maps, picked by distance as Babylon's materials pick them), the hemispheric sky, the scene ambient, the lamps among a mesh's first four lights and exponential fog. Written twice,
 * GLSL for WebGL2 and WGSL for WebGPU.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore'
import { Effect } from '@babylonjs/core/Materials/effect'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { ShaderMaterial } from '@babylonjs/core/Materials/shaderMaterial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import { Light } from '@babylonjs/core/Lights/light'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Matrix, Vector2, Vector3, Vector4 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Observer } from '@babylonjs/core/Misc/observable'
import type { Nullable } from '@babylonjs/core/types'
import type { Scene } from '@babylonjs/core/scene'
import type { EngineContext } from '../core/EngineSetup'
import { LAKE_BOX_GLSL, LAKE_BOX_WGSL } from './LakeShading'
import type { LakeLight } from './LakeShading'

export const ALPHA_CUTOFF = 0.3
const FORWARD = new Vector3(0, 0, 1)
const BACK = new Vector3(0, 0, -1)
const SHADER = 'rrFoliage'

Effect.ShadersStore[`${SHADER}VertexShader`] = /* glsl */ `
precision highp float;
attribute vec3 position;
attribute vec3 normal;
#ifdef VERTEXCOLOR
attribute vec4 color;
#endif
#ifdef DIFFUSE
attribute vec2 uv;
varying vec2 vUV;
#endif
#ifdef INSTANCES
attribute vec4 world0;
attribute vec4 world1;
attribute vec4 world2;
attribute vec4 world3;
#endif
#ifdef INSTANCESCOLOR
attribute vec4 instanceColor;
#endif
uniform mat4 world;
uniform mat4 viewProjection;
uniform float time;
uniform vec4 wind;
uniform vec4 windDir;
uniform vec4 fade;
uniform vec4 shape;
uniform mat4 lightMatrix;
uniform vec2 depthValues;
#ifdef WEAR
uniform sampler2D wearSampler;
uniform vec4 wearArea;
#endif
varying vec3 vPositionW;
varying vec3 vNormalW;
varying vec4 vColor;
varying vec4 vPositionFromLight;
varying float vDepthMetric;
void main() {
#ifdef INSTANCES
  mat4 finalWorld = world * mat4(world0, world1, world2, world3);
#else
  mat4 finalWorld = world;
#endif
  vec4 tint = vec4(1.0);
#ifdef INSTANCESCOLOR
  tint = instanceColor;
#endif
  vec3 origin = finalWorld[3].xyz;
  float keep = 1.0 - smoothstep(0.0, 1.0, (distance(origin.xz, fade.xy) - fade.z) * fade.w);
  vec3 wornTint = vec3(1.0);
#ifdef WEAR
  float worn = textureLod(wearSampler, (origin.xz - wearArea.xy) * wearArea.z, 0.0).r * wearArea.w;
  keep *= 1.0 - smoothstep(0.004, 0.05, worn) * 0.45 - smoothstep(0.25, 0.9, worn) * 0.52;
  wornTint = mix(vec3(1.0), vec3(0.8, 0.74, 0.5), smoothstep(0.004, 0.4, worn));
#endif
  vec3 local = vec3(position.x * shape.x, position.y * keep, position.z * shape.x);
  vec4 worldPos = finalWorld * vec4(local, 1.0);
  vPositionFromLight = lightMatrix * worldPos;
#ifdef REVERSEDEPTH
  vDepthMetric = (-vPositionFromLight.z + depthValues.x) / depthValues.y;
#else
  vDepthMetric = (vPositionFromLight.z + depthValues.x) / depthValues.y;
#endif
  float lift = max(position.y - wind.x, 0.0) * wind.y;
  float weight = lift * lift * keep;
  float stretch = length(finalWorld[1].xyz);
  float along = dot(origin.xz, windDir.xy);
  float phase = along * windDir.z + tint.a * 6.2831853;
  float gust = sin(time * wind.w + phase) + 0.45 * sin(time * wind.w * 2.17 + phase * 1.31);
  float swell = 0.4 + 0.6 * (0.5 + 0.5 * sin(time * 0.31 - along * 0.021));
  float push = (0.55 + 0.45 * gust) * swell * wind.z * weight * stretch;
  float flutter = sin(time * 4.3 + dot(position, vec3(3.1, 2.3, 4.7)) + phase) * windDir.w * weight;
  worldPos.xz += windDir.xy * push + vec2(-windDir.y, windDir.x) * (flutter + gust * 0.18 * wind.z * weight * stretch);
  worldPos.y -= abs(push) * 0.3 * min(lift, 1.0);
  vPositionW = worldPos.xyz;
  vNormalW = normalize(mat3(finalWorld) * normal);
  vColor = vec4(tint.rgb * wornTint, 1.0);
#ifdef VERTEXCOLOR
  vColor.rgb *= color.rgb;
#endif
#ifdef DIFFUSE
  vUV = uv;
#endif
  gl_Position = viewProjection * worldPos;
}`

Effect.ShadersStore[`${SHADER}FragmentShader`] = /* glsl */ `
precision highp float;
varying vec3 vPositionW;
varying vec3 vNormalW;
varying vec4 vColor;
varying vec4 vPositionFromLight;
varying float vDepthMetric;
#ifdef DIFFUSE
varying vec2 vUV;
uniform sampler2D diffuseSampler;
#endif
#ifdef BUMP
uniform sampler2D normalSampler;
// The picture's own axes on the surface, from how its coordinates change across the screen.
vec3 relief(vec3 n, float strength) {
  vec3 dx = dFdx(vPositionW), dy = dFdy(vPositionW);
  vec2 ux = dFdx(vUV), uy = dFdy(vUV);
  float side = ux.x * uy.y - ux.y * uy.x >= 0.0 ? 1.0 : -1.0;
  vec3 t = (dx * uy.y - dy * ux.y) * side, b = (dy * ux.x - dx * uy.x) * side;
  vec2 m = texture2D(normalSampler, vUV).xy * 2.0 - 1.0;
  return normalize(n + (t * inversesqrt(max(dot(t, t), 1e-20)) * m.x - b * inversesqrt(max(dot(b, b), 1e-20)) * m.y) * strength);
}
#endif
#ifdef CASCADED
uniform highp sampler2DArray shadowSampler;
uniform mat4 cascade0;
uniform mat4 cascade1;
uniform mat4 cascade2;
uniform vec4 cascadeZ;
uniform vec3 cascadeLayer;
uniform vec3 cameraForward;
uniform vec2 depthValues;
#else
uniform sampler2D shadowSampler;
#endif
uniform vec3 cameraPosition;
uniform vec4 shape;
uniform vec3 sunDir;
uniform vec3 sunColor;
uniform vec3 skyDir;
uniform vec3 skyColor;
uniform vec3 groundColor;
uniform vec3 ambient;
uniform vec4 point0;
uniform vec3 point0Color;
uniform vec4 point1;
uniform vec3 point1Color;
uniform vec4 shadowInfo;
#ifdef FOG
uniform vec4 vFogInfos;
uniform vec3 vFogColor;
#endif
#ifdef CASCADED
float storedAt(ivec2 c, int layer) {
#ifdef SHADOWFLOAT
  return texelFetch(shadowSampler, ivec3(c, layer), 0).x;
#else
  return dot(texelFetch(shadowSampler, ivec3(c, layer), 0), vec4(1.0 / (255.0 * 255.0 * 255.0), 1.0 / (255.0 * 255.0), 1.0 / 255.0, 1.0));
#endif
}
float cascadeLookup(mat4 m, float layer) {
  vec4 p = m * vec4(vPositionW, 1.0);
  vec2 uv = 0.5 * p.xy / p.w + vec2(0.5);
#ifdef REVERSEDEPTH
  float depth = clamp((-p.z + depthValues.x) / depthValues.y, 0.0, 1.0);
#else
  float depth = clamp((p.z + depthValues.x) / depthValues.y, 0.0, 1.0);
#endif
  vec2 size = vec2(textureSize(shadowSampler, 0).xy);
  vec2 texel = uv * size - vec2(0.5);
  vec2 base = floor(texel);
  vec2 f = texel - base;
  ivec2 top = ivec2(size) - ivec2(1);
  ivec2 b = ivec2(base);
  int l = int(layer);
  float lit = (1.0 - f.x) * (1.0 - f.y) * (depth > storedAt(clamp(b, ivec2(0), top), l) ? 0.0 : 1.0);
  lit += f.x * (1.0 - f.y) * (depth > storedAt(clamp(b + ivec2(1, 0), ivec2(0), top), l) ? 0.0 : 1.0);
  lit += (1.0 - f.x) * f.y * (depth > storedAt(clamp(b + ivec2(0, 1), ivec2(0), top), l) ? 0.0 : 1.0);
  lit += f.x * f.y * (depth > storedAt(clamp(b + ivec2(1, 1), ivec2(0), top), l) ? 0.0 : 1.0);
  return mix(shadowInfo.x, 1.0, lit);
}
float shadowTerm() {
  float z = dot(vPositionW - cameraPosition, cameraForward);
  if (z > cascadeZ.z) return 1.0;
  float s = z <= cascadeZ.x ? cascadeLookup(cascade0, cascadeLayer.x) : (z <= cascadeZ.y ? cascadeLookup(cascade1, cascadeLayer.y) : cascadeLookup(cascade2, cascadeLayer.z));
  return mix(s, 1.0, smoothstep(cascadeZ.z * 0.85, cascadeZ.z, z));
}
#else
float shadowTerm() {
  vec3 clip = vPositionFromLight.xyz / vPositionFromLight.w;
  vec2 uv = 0.5 * clip.xy + vec2(0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) return 1.0;
  float depth = clamp(vDepthMetric, 0.0, 1.0);
#ifdef SHADOWFLOAT
  float stored = texture2D(shadowSampler, uv).x;
#else
  float stored = dot(texture2D(shadowSampler, uv), vec4(1.0 / (255.0 * 255.0 * 255.0), 1.0 / (255.0 * 255.0), 1.0 / 255.0, 1.0));
#endif
  float esm = clamp(exp(min(87.0, -shadowInfo.y * (depth - stored))), shadowInfo.x, 1.0);
  float mask = smoothstep(1.0 - shadowInfo.z, 1.00000012, clamp(dot(clip.xy, clip.xy), 0.0, 1.0));
  return mix(esm, 1.0, mask);
}
#endif
#ifdef LAKE
uniform vec4 lakeAxis;
uniform vec4 lakeUp;
uniform vec4 lakeDown;
uniform vec4 lakeSun;
uniform vec4 lakeAway;
uniform vec4 lakeSide;
${LAKE_BOX_GLSL}
#endif
vec3 lamp(vec4 at, vec3 color, vec3 n) {
  vec3 to = at.xyz - vPositionW;
  float reach = max(0.0, 1.0 - length(to) / at.w);
  return color * max(dot(n, normalize(to)), 0.0) * reach;
}
void main() {
  vec3 base = vColor.rgb;
  float alpha = 1.0;
#ifdef DIFFUSE
  vec4 texel = texture2D(diffuseSampler, vUV);
  base *= texel.rgb;
  alpha = texel.a;
#endif
#ifdef ALPHATEST
#ifdef LAKE
  // Mipmaps thin small leaves out: give the cover back with distance.
  vec2 sx = dFdx(vUV) * vec2(textureSize(diffuseSampler, 0)), sy = dFdy(vUV) * vec2(textureSize(diffuseSampler, 0));
  alpha *= 1.0 + max(0.0, 0.5 * log2(max(dot(sx, sx), dot(sy, sy)))) * 0.24;
#endif
  if (alpha < ${ALPHA_CUTOFF.toFixed(2)}) discard;
#endif
  vec3 n = normalize(vNormalW);
#if defined(TWOSIDED) && !defined(VOLUME)
  n = gl_FrontFacing ? n : -n;
#endif
#ifdef BUMP
#ifdef VOLUME
  n = relief(n, 0.42);
#else
  n = relief(n, 1.0);
#endif
#endif
  n = normalize(mix(n, vec3(0.0, 1.0, 0.0), shape.y));
  float shadow = shadowInfo.w * shape.w > 0.5 ? shadowTerm() : 1.0;
  float facing = dot(n, -sunDir);
  vec3 light = sunColor * (max(facing, 0.0) + max(-facing, 0.0) * shape.z) * shadow;
  light += mix(groundColor, skyColor, dot(n, skyDir) * 0.5 + 0.5);
  light += lamp(point0, point0Color, n) + lamp(point1, point1Color, n);
#ifdef LAKE
  // Linear light: the sun through the leaf as well as on it, and the sky's light box.
  vec3 leaf = pow(clamp(base, vec3(0.0), vec3(1.3)), vec3(2.2));
  vec3 through = leaf * vec3(1.15, 1.1, 0.55) * max(-facing, 0.0) * shape.z;
  light = sunColor * shadow * (leaf * max(facing, 0.0) + through) + leaf * (lakeBox(n, lakeAxis, lakeUp.rgb, lakeDown.rgb, lakeSun.rgb, lakeAway.rgb, lakeSide.rgb) + lamp(point0, point0Color, n) + lamp(point1, point1Color, n));
  vec3 lit = pow(clamp(light, vec3(0.0), vec3(6.0)), vec3(1.0 / 2.2));
#else
  vec3 lit = clamp(light + ambient, 0.0, 1.0) * base;
#endif
#ifdef FOG
  float haze = length(vPositionW - cameraPosition) * vFogInfos.w;
  lit = mix(vFogColor, lit, clamp(exp(-haze * haze), 0.0, 1.0));
#endif
#ifdef LINEAROUT
  lit = pow(max(lit, vec3(0.0)), vec3(2.2));
#endif
  gl_FragColor = vec4(lit, 1.0);
}`

ShaderStore.ShadersStoreWGSL[`${SHADER}VertexShader`] = /* wgsl */ `
attribute position: vec3f;
attribute normal: vec3f;
#ifdef VERTEXCOLOR
attribute color: vec4f;
#endif
#ifdef DIFFUSE
attribute uv: vec2f;
varying vUV: vec2f;
#endif
#ifdef INSTANCES
attribute world0: vec4f;
attribute world1: vec4f;
attribute world2: vec4f;
attribute world3: vec4f;
#endif
#ifdef INSTANCESCOLOR
attribute instanceColor: vec4f;
#endif
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
uniform time: f32;
uniform wind: vec4f;
uniform windDir: vec4f;
uniform fade: vec4f;
uniform shape: vec4f;
uniform lightMatrix: mat4x4f;
uniform depthValues: vec2f;
#ifdef WEAR
var wearSamplerSampler: sampler;
var wearSampler: texture_2d<f32>;
uniform wearArea: vec4f;
#endif
varying vPositionW: vec3f;
varying vNormalW: vec3f;
varying vColor: vec4f;
varying vPositionFromLight: vec4f;
varying vDepthMetric: f32;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
#ifdef INSTANCES
  let finalWorld = uniforms.world * mat4x4f(vertexInputs.world0, vertexInputs.world1, vertexInputs.world2, vertexInputs.world3);
#else
  let finalWorld = uniforms.world;
#endif
  var tint = vec4f(1.0);
#ifdef INSTANCESCOLOR
  tint = vertexInputs.instanceColor;
#endif
  let position = vertexInputs.position;
  let origin = finalWorld[3].xyz;
  var keep = 1.0 - smoothstep(0.0, 1.0, (distance(origin.xz, uniforms.fade.xy) - uniforms.fade.z) * uniforms.fade.w);
  var wornTint = vec3f(1.0);
#ifdef WEAR
  let worn = textureSampleLevel(wearSampler, wearSamplerSampler, (origin.xz - uniforms.wearArea.xy) * uniforms.wearArea.z, 0.0).r * uniforms.wearArea.w;
  keep = keep * (1.0 - smoothstep(0.004, 0.05, worn) * 0.45 - smoothstep(0.25, 0.9, worn) * 0.52);
  wornTint = mix(vec3f(1.0), vec3f(0.8, 0.74, 0.5), smoothstep(0.004, 0.4, worn));
#endif
  let local = vec3f(position.x * uniforms.shape.x, position.y * keep, position.z * uniforms.shape.x);
  var worldPos = finalWorld * vec4f(local, 1.0);
  let fromLight = uniforms.lightMatrix * worldPos;
  vertexOutputs.vPositionFromLight = fromLight;
#ifdef REVERSEDEPTH
  vertexOutputs.vDepthMetric = (-fromLight.z + uniforms.depthValues.x) / uniforms.depthValues.y;
#else
  vertexOutputs.vDepthMetric = (fromLight.z + uniforms.depthValues.x) / uniforms.depthValues.y;
#endif
  let lift = max(position.y - uniforms.wind.x, 0.0) * uniforms.wind.y;
  let weight = lift * lift * keep;
  let stretch = length(finalWorld[1].xyz);
  let along = dot(origin.xz, uniforms.windDir.xy);
  let phase = along * uniforms.windDir.z + tint.a * 6.2831853;
  let gust = sin(uniforms.time * uniforms.wind.w + phase) + 0.45 * sin(uniforms.time * uniforms.wind.w * 2.17 + phase * 1.31);
  let swell = 0.4 + 0.6 * (0.5 + 0.5 * sin(uniforms.time * 0.31 - along * 0.021));
  let push = (0.55 + 0.45 * gust) * swell * uniforms.wind.z * weight * stretch;
  let flutter = sin(uniforms.time * 4.3 + dot(position, vec3f(3.1, 2.3, 4.7)) + phase) * uniforms.windDir.w * weight;
  let sway = uniforms.windDir.xy * push + vec2f(-uniforms.windDir.y, uniforms.windDir.x) * (flutter + gust * 0.18 * uniforms.wind.z * weight * stretch);
  worldPos = vec4f(worldPos.x + sway.x, worldPos.y - abs(push) * 0.3 * min(lift, 1.0), worldPos.z + sway.y, worldPos.w);
  vertexOutputs.vPositionW = worldPos.xyz;
  vertexOutputs.vNormalW = normalize(mat3x3f(finalWorld[0].xyz, finalWorld[1].xyz, finalWorld[2].xyz) * vertexInputs.normal);
  var shade = tint.rgb * wornTint;
#ifdef VERTEXCOLOR
  shade = shade * vertexInputs.color.rgb;
#endif
  vertexOutputs.vColor = vec4f(shade, 1.0);
#ifdef DIFFUSE
  vertexOutputs.vUV = vertexInputs.uv;
#endif
  vertexOutputs.position = uniforms.viewProjection * worldPos;
}`

ShaderStore.ShadersStoreWGSL[`${SHADER}FragmentShader`] = /* wgsl */ `
varying vPositionW: vec3f;
varying vNormalW: vec3f;
varying vColor: vec4f;
varying vPositionFromLight: vec4f;
varying vDepthMetric: f32;
#ifdef DIFFUSE
varying vUV: vec2f;
var diffuseSamplerSampler: sampler;
var diffuseSampler: texture_2d<f32>;
#endif
#ifdef BUMP
var normalSamplerSampler: sampler;
var normalSampler: texture_2d<f32>;
// The picture's own axes on the surface, from how its coordinates change across the screen.
fn relief(n: vec3f, m: vec2f, dx: vec3f, dy: vec3f, ux: vec2f, uy: vec2f, strength: f32) -> vec3f {
  let side = select(-1.0, 1.0, ux.x * uy.y - ux.y * uy.x >= 0.0);
  let t = (dx * uy.y - dy * ux.y) * side;
  let b = (dy * ux.x - dx * uy.x) * side;
  return normalize(n + (t * inverseSqrt(max(dot(t, t), 1e-20)) * m.x - b * inverseSqrt(max(dot(b, b), 1e-20)) * m.y) * strength);
}
#endif
var shadowSamplerSampler: sampler;
#ifdef CASCADED
var shadowSampler: texture_2d_array<f32>;
uniform cascade0: mat4x4f;
uniform cascade1: mat4x4f;
uniform cascade2: mat4x4f;
uniform cascadeZ: vec4f;
uniform cascadeLayer: vec3f;
uniform cameraForward: vec3f;
uniform depthValues: vec2f;
#else
var shadowSampler: texture_2d<f32>;
#endif
uniform cameraPosition: vec3f;
uniform shape: vec4f;
uniform sunDir: vec3f;
uniform sunColor: vec3f;
uniform skyDir: vec3f;
uniform skyColor: vec3f;
uniform groundColor: vec3f;
uniform ambient: vec3f;
uniform point0: vec4f;
uniform point0Color: vec3f;
uniform point1: vec4f;
uniform point1Color: vec3f;
uniform shadowInfo: vec4f;
#ifdef FOG
uniform vFogInfos: vec4f;
uniform vFogColor: vec3f;
#endif
#ifdef CASCADED
fn storedAt(c: vec2i, layer: i32) -> f32 {
#ifdef SHADOWFLOAT
  return textureLoad(shadowSampler, c, layer, 0).x;
#else
  return dot(textureLoad(shadowSampler, c, layer, 0), vec4f(1.0 / (255.0 * 255.0 * 255.0), 1.0 / (255.0 * 255.0), 1.0 / 255.0, 1.0));
#endif
}
fn cascadeLookup(m: mat4x4f, layer: f32, positionW: vec3f) -> f32 {
  let p = m * vec4f(positionW, 1.0);
  let uv = 0.5 * p.xy / p.w + vec2f(0.5);
#ifdef REVERSEDEPTH
  let depth = clamp((-p.z + uniforms.depthValues.x) / uniforms.depthValues.y, 0.0, 1.0);
#else
  let depth = clamp((p.z + uniforms.depthValues.x) / uniforms.depthValues.y, 0.0, 1.0);
#endif
  let size = vec2f(textureDimensions(shadowSampler, 0));
  let texel = uv * size - vec2f(0.5);
  let base = floor(texel);
  let f = texel - base;
  let top = vec2i(size) - vec2i(1);
  let b = vec2i(base);
  let l = i32(layer);
  var lit = (1.0 - f.x) * (1.0 - f.y) * select(1.0, 0.0, depth > storedAt(clamp(b, vec2i(0), top), l));
  lit = lit + f.x * (1.0 - f.y) * select(1.0, 0.0, depth > storedAt(clamp(b + vec2i(1, 0), vec2i(0), top), l));
  lit = lit + (1.0 - f.x) * f.y * select(1.0, 0.0, depth > storedAt(clamp(b + vec2i(0, 1), vec2i(0), top), l));
  lit = lit + f.x * f.y * select(1.0, 0.0, depth > storedAt(clamp(b + vec2i(1, 1), vec2i(0), top), l));
  return mix(uniforms.shadowInfo.x, 1.0, lit);
}
fn shadowTerm(fromLight: vec4f, depthMetric: f32, positionW: vec3f) -> f32 {
  let z = dot(positionW - uniforms.cameraPosition, uniforms.cameraForward);
  if (z > uniforms.cascadeZ.z) {
    return 1.0;
  }
  var s = 1.0;
  if (z <= uniforms.cascadeZ.x) {
    s = cascadeLookup(uniforms.cascade0, uniforms.cascadeLayer.x, positionW);
  } else if (z <= uniforms.cascadeZ.y) {
    s = cascadeLookup(uniforms.cascade1, uniforms.cascadeLayer.y, positionW);
  } else {
    s = cascadeLookup(uniforms.cascade2, uniforms.cascadeLayer.z, positionW);
  }
  return mix(s, 1.0, smoothstep(uniforms.cascadeZ.z * 0.85, uniforms.cascadeZ.z, z));
}
#else
fn shadowTerm(fromLight: vec4f, depthMetric: f32, positionW: vec3f) -> f32 {
  let clip = fromLight.xyz / fromLight.w;
  let uv = 0.5 * clip.xy + vec2f(0.5);
  if (uv.x < 0.0 || uv.x > 1.0 || uv.y < 0.0 || uv.y > 1.0) {
    return 1.0;
  }
  let depth = clamp(depthMetric, 0.0, 1.0);
#ifdef SHADOWFLOAT
  let stored = textureSampleLevel(shadowSampler, shadowSamplerSampler, uv, 0.0).x;
#else
  let stored = dot(textureSampleLevel(shadowSampler, shadowSamplerSampler, uv, 0.0), vec4f(1.0 / (255.0 * 255.0 * 255.0), 1.0 / (255.0 * 255.0), 1.0 / 255.0, 1.0));
#endif
  let esm = clamp(exp(min(87.0, -uniforms.shadowInfo.y * (depth - stored))), uniforms.shadowInfo.x, 1.0);
  let mask = smoothstep(1.0 - uniforms.shadowInfo.z, 1.00000012, clamp(dot(clip.xy, clip.xy), 0.0, 1.0));
  return mix(esm, 1.0, mask);
}
#endif
#ifdef LAKE
uniform lakeAxis: vec4f;
uniform lakeUp: vec4f;
uniform lakeDown: vec4f;
uniform lakeSun: vec4f;
uniform lakeAway: vec4f;
uniform lakeSide: vec4f;
${LAKE_BOX_WGSL}
#endif
fn lamp(at: vec4f, color: vec3f, n: vec3f, positionW: vec3f) -> vec3f {
  let to = at.xyz - positionW;
  let reach = max(0.0, 1.0 - length(to) / at.w);
  return color * max(dot(n, normalize(to)), 0.0) * reach;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  var base = fragmentInputs.vColor.rgb;
  var alpha = 1.0;
#ifdef DIFFUSE
  let texel = textureSample(diffuseSampler, diffuseSamplerSampler, fragmentInputs.vUV);
  base = base * texel.rgb;
  alpha = texel.a;
#endif
#ifdef BUMP
  let ux = dpdx(fragmentInputs.vUV);
  let uy = dpdy(fragmentInputs.vUV);
  let px = dpdx(fragmentInputs.vPositionW);
  let py = dpdy(fragmentInputs.vPositionW);
  let m = textureSample(normalSampler, normalSamplerSampler, fragmentInputs.vUV).xy * 2.0 - 1.0;
#endif
#ifdef ALPHATEST
#ifdef LAKE
  // Mipmaps thin small leaves out: give the cover back with distance.
  let sx = dpdx(fragmentInputs.vUV) * vec2f(textureDimensions(diffuseSampler, 0));
  let sy = dpdy(fragmentInputs.vUV) * vec2f(textureDimensions(diffuseSampler, 0));
  alpha *= 1.0 + max(0.0, 0.5 * log2(max(dot(sx, sx), dot(sy, sy)))) * 0.24;
#endif
  if (alpha < ${ALPHA_CUTOFF.toFixed(2)}) {
    discard;
  }
#endif
  var n = normalize(fragmentInputs.vNormalW);
#if defined(TWOSIDED) && !defined(VOLUME)
  n = select(-n, n, fragmentInputs.frontFacing);
#endif
#ifdef BUMP
#ifdef VOLUME
  n = relief(n, m, px, py, ux, uy, 0.42);
#else
  n = relief(n, m, px, py, ux, uy, 1.0);
#endif
#endif
  n = normalize(mix(n, vec3f(0.0, 1.0, 0.0), uniforms.shape.y));
  var shadow = 1.0;
  if (uniforms.shadowInfo.w * uniforms.shape.w > 0.5) {
    shadow = shadowTerm(fragmentInputs.vPositionFromLight, fragmentInputs.vDepthMetric, fragmentInputs.vPositionW);
  }
  let facing = dot(n, -uniforms.sunDir);
  var light = uniforms.sunColor * (max(facing, 0.0) + max(-facing, 0.0) * uniforms.shape.z) * shadow;
  light = light + mix(uniforms.groundColor, uniforms.skyColor, dot(n, uniforms.skyDir) * 0.5 + 0.5);
  light = light + lamp(uniforms.point0, uniforms.point0Color, n, fragmentInputs.vPositionW) + lamp(uniforms.point1, uniforms.point1Color, n, fragmentInputs.vPositionW);
#ifdef LAKE
  // Linear light: the sun through the leaf as well as on it, and the sky's light box. Colors read past the edge of a tiny far-off blade run wild, so they are held in range.
  let leaf = pow(clamp(base, vec3f(0.0), vec3f(1.3)), vec3f(2.2));
  let through = leaf * vec3f(1.15, 1.1, 0.55) * max(-facing, 0.0) * uniforms.shape.z;
  light = uniforms.sunColor * shadow * (leaf * max(facing, 0.0) + through) + leaf * (lakeBox(n, uniforms.lakeAxis, uniforms.lakeUp.rgb, uniforms.lakeDown.rgb, uniforms.lakeSun.rgb, uniforms.lakeAway.rgb, uniforms.lakeSide.rgb) + lamp(uniforms.point0, uniforms.point0Color, n, fragmentInputs.vPositionW) + lamp(uniforms.point1, uniforms.point1Color, n, fragmentInputs.vPositionW));
  var lit = pow(clamp(light, vec3f(0.0), vec3f(6.0)), vec3f(1.0 / 2.2));
#else
  var lit = clamp(light + uniforms.ambient, vec3f(0.0), vec3f(1.0)) * base;
#endif
#ifdef FOG
  let haze = length(fragmentInputs.vPositionW - uniforms.cameraPosition) * uniforms.vFogInfos.w;
  lit = mix(uniforms.vFogColor, lit, clamp(exp(-haze * haze), 0.0, 1.0));
#endif
#ifdef LINEAROUT
  lit = pow(max(lit, vec3f(0.0)), vec3f(2.2));
#endif
  fragmentOutputs.color = vec4f(lit, 1.0);
}`

/** A `ShaderMaterial` whose alpha-tested leaf cards also cut holes in the shadow map. */
export class FoliageMaterial extends ShaderMaterial {
  alphaCutOff = ALPHA_CUTOFF
  alphaTexture: Nullable<BaseTexture> = null
  readonly wind = new Vector4(0, 1, 0, 1)
  readonly windDir = new Vector4(0.8, 0.6, 0.3, 0)
  readonly shape = new Vector4(1, 0, 0, 1)
  readonly ambient = new Color3(0, 0, 0)
  ambientScale = 0.3

  override getAlphaTestTexture(): Nullable<BaseTexture> {
    return this.alphaTexture
  }
}

export interface FoliageLook {
  /** Local height below which nothing moves, and the height over which the sway grows to full. */
  threshold: number
  range: number
  /** Sway at the top, metres per unit of instance height scale. */
  sway: number
  /** Gust rate, radians per second. */
  speed: number
  /** How quickly the gust phase changes across the ground, radians per metre along the wind. */
  ripple: number
  /** Extra quick shiver of each vertex, metres. */
  flutter?: number
  twoSided?: boolean
  /** 0 keeps the mesh normals; 1 lights the surface as if it faced straight up. */
  upward?: number
  /** Share of the key light that shows through from behind. */
  translucency?: number
  /** Multiplies the scene ambient, as `ambientColor` does on a standard material. */
  ambient?: number
  texture?: BaseTexture
  /** Normal map: the bark's relief, or each leaf's own direction on a card. */
  normal?: BaseTexture
  /** The scan the textures came from, so `retexture` can swap in another size. */
  scan?: string
  /** The mesh's normals describe the whole crown, so both sides of a card keep them. */
  volume?: boolean
  /** The texture has no cut-outs (bark). */
  solid?: boolean
  /** Flattened and yellowed where tyres have worn the ground (`FoliageShading.useWear`). */
  wear?: boolean
  /** Uses the grass ring's shared distance fade. */
  fades?: boolean
  /** Sideways scale of the local mesh (far grass draws fewer, wider blades). */
  widen?: number
  /** False for things the sun's shadow map never darkened (the underwater weeds). */
  shadowed?: boolean
}

const NO_FADE = new Vector4(0, 0, 1e9, 1)
/** A standard material lights a mesh with the first four of its light sources; the foliage takes its lamps from the same four. */
const MAX_LIGHTS = 4
const UNIFORMS = [
  'world', 'viewProjection', 'cameraPosition', 'time', 'wind', 'windDir', 'fade', 'shape', 'lightMatrix', 'depthValues',
  'sunDir', 'sunColor', 'skyDir', 'skyColor', 'groundColor', 'ambient', 'point0', 'point0Color', 'point1', 'point1Color', 'shadowInfo', 'wearArea',
  'cascade0', 'cascade1', 'cascade2', 'cascadeZ', 'cascadeLayer', 'cameraForward',
  'lakeAxis', 'lakeUp', 'lakeDown', 'lakeSun', 'lakeAway', 'lakeSide',
]
/** The cascades the foliage reads; with more, the ground past the third goes unshadowed on grass and leaves. */
const FOLIAGE_CASCADES = 3

/** The part of Babylon's cascaded generator the foliage reads. Its split distances are private, so they are read by name. */
interface Cascades {
  numCascades: number
  getCascadeTransformMatrix(index: number): Nullable<Matrix>
  _viewSpaceFrustumsZ?: number[]
}

/** Builds the foliage materials and feeds them the clock and the scene's lights once a frame. */
export class FoliageShading {
  time = 0
  /** Centre (x, z), start and 1 / length of the grass distance fade. */
  readonly fade = new Vector4(0, 0, 1e9, 1)
  /** Any foliage mesh: its light sources say which lamps reach the foliage. */
  lightProbe: Nullable<AbstractMesh> = null
  private readonly scene: Scene
  private readonly materials: FoliageMaterial[] = []
  private readonly byName = new Map<string, FoliageMaterial>()
  private readonly scans: { mat: FoliageMaterial; key: string; look: FoliageLook }[] = []
  private readonly sunDir = new Vector3(0, -1, 0)
  private readonly sunColor = new Color3()
  private readonly skyDir = new Vector3(0, 1, 0)
  private readonly skyColor = new Color3()
  private readonly groundColor = new Color3()
  private readonly lamps = [new Vector4(0, -1000, 0, 1), new Vector4(0, -1000, 0, 1)]
  private readonly lampColors = [new Color3(), new Color3()]
  private readonly lightMatrix = Matrix.Identity()
  private readonly depthValues = new Vector2(1, 2)
  private readonly shadowInfo = new Vector4(0.6, 60, 0.25, 1)
  private readonly cascadeMatrices = [Matrix.Identity(), Matrix.Identity(), Matrix.Identity()]
  private readonly cascadeZ = new Vector4(0, 0, 0, 0)
  private readonly cascadeLayer = new Vector3(0, 1, 2)
  private readonly cameraForward = new Vector3(0, 0, 1)
  private readonly wgsl: boolean
  private shadowTexture: Nullable<BaseTexture> = null
  private observer: Nullable<Observer<Scene>>
  private wear: { texture: BaseTexture; area: Vector4 } | null = null

  /** `light`: the standalone lake country's light box; host worlds leave it out and keep the sky, ground and ambient colours. */
  constructor(private readonly ctx: EngineContext, private readonly light: LakeLight | null = null) {
    this.scene = ctx.scene
    this.wgsl = ctx.engine.isWebGPU
    this.observer = this.scene.onBeforeRenderObservable.add(() => this.update())
    this.scene.onDisposeObservable.addOnce(() => this.dispose())
    this.update()
  }

  /** The ground-wear texture the `wear` looks read (set before those materials are made). */
  useWear(texture: BaseTexture, area: Vector4): void {
    this.wear = { texture, area }
  }

  material(name: string, look: FoliageLook): FoliageMaterial {
    const found = this.byName.get(name)
    if (found) return found
    const defines: string[] = []
    const samplers = ['shadowSampler']
    const attributes = ['position', 'normal']
    if (look.texture) {
      defines.push('#define DIFFUSE')
      samplers.push('diffuseSampler')
      attributes.push('uv')
    }
    if (look.normal) {
      defines.push('#define BUMP')
      samplers.push('normalSampler')
    }
    if (look.volume) defines.push('#define VOLUME')
    if (look.twoSided) defines.push('#define TWOSIDED')
    const wear = look.wear ? this.wear : null
    if (wear) {
      defines.push('#define WEAR')
      samplers.push('wearSampler')
    }
    if (this.ctx.shadows.getShadowMap()?.textureType !== Constants.TEXTURETYPE_UNSIGNED_BYTE) defines.push('#define SHADOWFLOAT')
    if (this.cascades()) defines.push('#define CASCADED')
    if (this.ctx.engine.useReverseDepthBuffer) defines.push('#define REVERSEDEPTH')
    if (this.scene.imageProcessingConfiguration.applyByPostProcess) defines.push('#define LINEAROUT')
    if (this.light) defines.push('#define LAKE')
    const mat = new FoliageMaterial(`rr-foliage-${name}`, this.scene, SHADER, {
      attributes,
      uniforms: UNIFORMS.slice(),
      samplers,
      defines,
      needAlphaTesting: !!look.texture && !look.solid,
      shaderLanguage: this.wgsl ? ShaderLanguage.WGSL : ShaderLanguage.GLSL,
    })
    mat.backFaceCulling = !look.twoSided
    mat.wind.set(look.threshold, 1 / look.range, look.sway, look.speed)
    mat.windDir.set(0.8, 0.6, look.ripple, look.flutter ?? 0)
    mat.shape.set(look.widen ?? 1, look.upward ?? 0, look.translucency ?? 0, look.shadowed === false ? 0 : 1)
    mat.ambientScale = look.ambient ?? 0.3
    if (look.texture) {
      if (!look.solid) mat.alphaTexture = look.texture
      mat.setTexture('diffuseSampler', look.texture)
    }
    if (look.normal) mat.setTexture('normalSampler', look.normal)
    if (look.scan) this.scans.push({ mat, key: look.scan, look })
    mat.setVector4('wind', mat.wind)
    mat.setVector4('windDir', mat.windDir)
    mat.setVector4('shape', mat.shape)
    mat.setVector4('fade', look.fades ? this.fade : NO_FADE)
    mat.setColor3('ambient', mat.ambient)
    mat.setVector3('sunDir', this.sunDir)
    mat.setColor3('sunColor', this.sunColor)
    mat.setVector3('skyDir', this.skyDir)
    mat.setColor3('skyColor', this.skyColor)
    mat.setColor3('groundColor', this.groundColor)
    mat.setVector4('point0', this.lamps[0])
    mat.setColor3('point0Color', this.lampColors[0])
    mat.setVector4('point1', this.lamps[1])
    mat.setColor3('point1Color', this.lampColors[1])
    mat.setMatrix('lightMatrix', this.lightMatrix)
    mat.setVector2('depthValues', this.depthValues)
    mat.setVector4('shadowInfo', this.shadowInfo)
    mat.setMatrix('cascade0', this.cascadeMatrices[0])
    mat.setMatrix('cascade1', this.cascadeMatrices[1])
    mat.setMatrix('cascade2', this.cascadeMatrices[2])
    mat.setVector4('cascadeZ', this.cascadeZ)
    mat.setVector3('cascadeLayer', this.cascadeLayer)
    mat.setVector3('cameraForward', this.cameraForward)
    mat.setFloat('time', this.time)
    if (this.light) {
      mat.setVector4('lakeAxis', this.light.axis)
      mat.setVector4('lakeUp', this.light.up)
      mat.setVector4('lakeDown', this.light.down)
      mat.setVector4('lakeSun', this.light.sun)
      mat.setVector4('lakeAway', this.light.away)
      mat.setVector4('lakeSide', this.light.side)
    }
    if (this.shadowTexture) mat.setTexture('shadowSampler', this.shadowTexture)
    if (wear) {
      mat.setTexture('wearSampler', wear.texture)
      mat.setVector4('wearArea', wear.area)
    }
    const ambient = this.scene.ambientColor
    mat.ambient.set(ambient.r * mat.ambientScale, ambient.g * mat.ambientScale, ambient.b * mat.ambientScale)
    mat.freeze()
    this.materials.push(mat)
    this.byName.set(name, mat)
    return mat
  }

  /** Swaps every scanned texture for the one `find` returns for its key (`<scan>` and `<scan>-normal`). */
  retexture(find: (key: string) => BaseTexture | undefined): void {
    for (const { mat, key, look } of this.scans) {
      const color = find(key)
      const normal = find(`${key}-normal`)
      if (color) {
        mat.setTexture('diffuseSampler', color)
        if (!look.solid) mat.alphaTexture = color
      }
      if (normal && look.normal) mat.setTexture('normalSampler', normal)
    }
  }

  private update(): void {
    const { ctx, scene } = this
    this.time += Math.min(0.1, ctx.engine.getDeltaTime() / 1000)
    const sun = ctx.sun
    this.sunDir.copyFrom(sun.direction).normalize()
    const sunPower = sun.isEnabled() ? sun.getScaledIntensity() : 0
    this.sunColor.set(sun.diffuse.r * sunPower, sun.diffuse.g * sunPower, sun.diffuse.b * sunPower)
    const sky = ctx.sky
    this.skyDir.copyFrom(sky.direction).normalize()
    const skyPower = sky.isEnabled() ? sky.getScaledIntensity() : 0
    this.skyColor.set(sky.diffuse.r * skyPower, sky.diffuse.g * skyPower, sky.diffuse.b * skyPower)
    this.groundColor.set(sky.groundColor.r * skyPower, sky.groundColor.g * skyPower, sky.groundColor.b * skyPower)
    this.pickLamps()
    const shadows = ctx.shadows
    const map = shadows.getShadowMapForRendering()
    this.lightMatrix.copyFrom(shadows.getTransformMatrix())
    const camera = scene.activeCamera
    if (camera) this.depthValues.set(sun.getDepthMinZ(camera), sun.getDepthMinZ(camera) + sun.getDepthMaxZ(camera))
    // Cascaded shadows (`core/CascadedShadows.ts`) keep their cascades in a texture array: the shader picks the cascade by
    // the fragment's distance along the view, as Babylon's own materials do, and reads it with a 2x2 filter.
    const cascades = this.cascades()
    if (cascades && camera) {
      camera.getDirectionToRef(scene.useRightHandedSystem ? BACK : FORWARD, this.cameraForward)
      this.readCascades(cascades)
    }
    this.shadowInfo.set(shadows.getDarkness(), shadows.depthScale, shadows.frustumEdgeFalloff, map && sun.shadowEnabled && scene.shadowsEnabled ? 1 : 0)
    const swap = map !== this.shadowTexture
    this.shadowTexture = map
    const ambient = scene.ambientColor
    for (let i = 0; i < this.materials.length; i++) {
      const mat = this.materials[i]
      mat.setFloat('time', this.time)
      mat.ambient.set(ambient.r * mat.ambientScale, ambient.g * mat.ambientScale, ambient.b * mat.ambientScale)
      if (swap && map) mat.setTexture('shadowSampler', map)
    }
  }

  private cascades(): Cascades | null {
    const shadows = this.ctx.shadows as unknown as Partial<Cascades>
    return typeof shadows.numCascades === 'number' && typeof shadows.getCascadeTransformMatrix === 'function' ? (shadows as Cascades) : null
  }

  private readCascades(cascades: Cascades): void {
    const count = Math.min(FOLIAGE_CASCADES, cascades.numCascades)
    const splits = cascades._viewSpaceFrustumsZ ?? []
    const z = [0, 0, 0]
    for (let i = 0; i < FOLIAGE_CASCADES; i++) {
      const at = Math.min(i, count - 1)
      const m = cascades.getCascadeTransformMatrix(at)
      if (m) this.cascadeMatrices[i].copyFrom(m)
      z[i] = splits[at] ?? 0
    }
    this.cascadeZ.set(z[0], z[1], z[2], count)
    this.cascadeLayer.set(0, Math.min(1, count - 1), Math.min(2, count - 1))
  }

  /** The point lights among the probe mesh's first four light sources: the lamps a standard material on that mesh would use. */
  private pickLamps(): void {
    const sources = this.lightProbe?.lightSources
    let slot = 0
    if (sources) {
      for (let i = 0; i < sources.length && i < MAX_LIGHTS && slot < this.lamps.length; i++) {
        const light = sources[i]
        if (light.getTypeID() === Light.LIGHTTYPEID_POINTLIGHT && light.isEnabled()) this.setLamp(slot++, light)
      }
    }
    for (; slot < this.lamps.length; slot++) this.setLamp(slot, null)
  }

  private setLamp(slot: number, light: Light | null): void {
    const at = this.lamps[slot]
    const color = this.lampColors[slot]
    if (!light) {
      at.set(0, -1000, 0, 1)
      color.set(0, 0, 0)
      return
    }
    const p = light.getAbsolutePosition()
    at.set(p.x, p.y, p.z, Math.max(0.001, light.range))
    const power = light.getScaledIntensity()
    color.set(light.diffuse.r * power, light.diffuse.g * power, light.diffuse.b * power)
  }

  dispose(): void {
    if (this.observer) this.scene.onBeforeRenderObservable.remove(this.observer)
    this.observer = null
    for (const mat of this.materials) mat.dispose()
    this.materials.length = 0
    this.byName.clear()
    this.shadowTexture = null
    this.lightProbe = null
  }
}
