/**
 * Facades, roofs and streets for towns, cities, farms and airports, as one PBR material plugin in two modes.
 *
 * TFBUILD (thin-instanced unit boxes and gable roofs): the vertex shader turns the box's local position into metres from the
 * building's centre using the instance matrix's scale, and passes the instance's `tfBuilding` (style, seed, floor height, roof
 * flag). The fragment shader finds the face, lays out bays and floors in metres and draws, per style, a house (siding or brick,
 * framed windows, a front door), a shop (brick or panels, a storefront and an awning band), an office (concrete panels with
 * ribbon windows), a tower (a glass curtain wall with mullions and spandrels), a warehouse (corrugated metal, roller doors and a
 * clerestory) or a farm building (painted boards, big doors). Flat roofs get gravel with a parapet edge; gable roofs shingles.
 * Wall materials come from the urban texture array (tinted by the instance colour), glass reflects a sky gradient with Fresnel
 * (a fake reflection: per-pixel roughness is not reachable from a plugin) and windows light up one by one at night.
 *
 * TFSTREET (street ribbons with `tfStreet`: metres across, half width, metres along): asphalt with sidewalks and kerbs, edge
 * lines, and a dashed centre line on main streets.
 *
 * TFPAVE (airport runways, taxiways and aprons): asphalt or concrete (`layer`) in world metres, a coarser second sample and a
 * very large patch variation so long pavements do not repeat, and slab joints on concrete close up.
 *
 * Matte except the glass, which keeps to about 15 % of a normal sheen (gloss rule). GLSL and WGSL are kept in step and every
 * texture read uses explicit gradients.
 */
import type { Engine } from '@babylonjs/core/Engines/engine'
import { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Scene } from '@babylonjs/core/scene'
import type { TextureLibrary } from './TextureLibrary'

export const BUILDING_ATTRIBUTE = 'tfBuilding'
export const STREET_ATTRIBUTE = 'tfStreet'

/** Facade styles (the first value of `tfBuilding`). */
export const STYLE = { house: 0, shop: 1, office: 2, tower: 3, warehouse: 4, farm: 5, terminal: 6, hangar: 7, plaza: 8 } as const

export interface SkyColours {
  horizon: [number, number, number]
  zenith: [number, number, number]
}

const GLSL_VERTEX_DEFS = `
#ifdef TFBUILD
attribute vec4 ${BUILDING_ATTRIBUTE};
varying vec3 vTfLocal;
varying vec3 vTfSize;
varying vec4 vTfBuild;
#endif
#ifdef TFSTREET
attribute vec3 ${STREET_ATTRIBUTE};
varying vec3 vTfStreet;
#endif
`
const GLSL_VERTEX_MAIN = `
#ifdef TFBUILD
{
  vec3 tfScale = vec3(length(finalWorld[0].xyz), length(finalWorld[1].xyz), length(finalWorld[2].xyz));
  vTfLocal = positionUpdated * tfScale;
  vTfSize = tfScale;
  vTfBuild = ${BUILDING_ATTRIBUTE};
}
#endif
#ifdef TFSTREET
vTfStreet = ${STREET_ATTRIBUTE};
#endif
`
const WGSL_VERTEX_DEFS = `
#ifdef TFBUILD
attribute ${BUILDING_ATTRIBUTE}: vec4f;
varying vTfLocal: vec3f;
varying vTfSize: vec3f;
varying vTfBuild: vec4f;
#endif
#ifdef TFSTREET
attribute ${STREET_ATTRIBUTE}: vec3f;
varying vTfStreet: vec3f;
#endif
`
const WGSL_VERTEX_MAIN = `
#ifdef TFBUILD
{
  let tfScale = vec3f(length(finalWorld[0].xyz), length(finalWorld[1].xyz), length(finalWorld[2].xyz));
  vertexOutputs.vTfLocal = positionUpdated * tfScale;
  vertexOutputs.vTfSize = tfScale;
  vertexOutputs.vTfBuild = vertexInputs.${BUILDING_ATTRIBUTE};
}
#endif
#ifdef TFSTREET
vertexOutputs.vTfStreet = vertexInputs.${STREET_ATTRIBUTE};
#endif
`

const GLSL_FRAGMENT_DEFS = `
#if defined(TFBUILD) || defined(TFSTREET) || defined(TFPAVE)
uniform highp sampler2DArray tfUrbanAlbedo;
uniform highp sampler2DArray tfUrbanNormal;
float tfHash(vec3 p) { return fract(sin(dot(p, vec3(12.9898, 78.233, 37.719))) * 43758.5453); }
float tfBox(vec2 p, vec4 r) { return step(r.x, p.x) * step(p.x, r.z) * step(r.y, p.y) * step(p.y, r.w); }
float tfEdge(vec2 p, vec4 r) { return min(min(p.x - r.x, r.z - p.x), min(p.y - r.y, r.w - p.y)); }
#endif
#ifdef TFBUILD
varying vec3 vTfLocal;
varying vec3 vTfSize;
varying vec4 vTfBuild;
#endif
#ifdef TFSTREET
varying vec3 vTfStreet;
#endif
`

const GLSL_FRAGMENT_MAIN = `
vec3 tfAdd = vec3(0.0);
#ifdef TFBUILD
{
  vec3 L = vTfLocal;
  vec3 hs = max(vTfSize * 0.5, vec3(0.01));
  int style = int(vTfBuild.x + 0.5);
  float seed = vTfBuild.y;
  float floorH = vTfBuild.z;
  bool gable = vTfBuild.w > 0.5;
  vec3 r = abs(L) / hs;
  vec3 viewDir = normalize(vEyePosition.xyz - vPositionW);
  float dist = length(vEyePosition.xyz - vPositionW);
  vec3 faceN = normalW;
  vec3 tint = surfaceAlbedo;
  vec3 alb = tint;
  float glass = 0.0;
  float lit = 0.0;
  vec2 nrm = vec2(0.0);
  bool roof = gable ? r.x < 0.999 : (L.y > 0.0 && r.y >= max(r.x, r.z) - 0.0005);
  vec3 tfT = vec3(1.0, 0.0, 0.0);
  vec3 tfB = vec3(0.0, 0.0, 1.0);
  vec2 tfRoofUv = gable ? vec2(L.x, (hs.z - abs(L.z)) * 1.15 + L.y * 0.25) / 6.0 : L.xz / 8.0;
  vec2 tfRgx = dFdx(tfRoofUv);
  vec2 tfRgy = dFdy(tfRoofUv);
  vec2 tfWallM = vec2(r.x > r.z ? L.z + hs.z : L.x + hs.x, -(gable ? L.y + 10.0 : L.y + hs.y));
  vec2 tfWgx = dFdx(tfWallM);
  vec2 tfWgy = dFdy(tfWallM);
  if (roof) {
    float layer = gable ? (style == 5 ? 7.0 : 2.0) : (style == 8 && floorH > 60.0) ? 1.0 : 3.0;
    vec2 uv = tfRoofUv;
    vec2 gx = tfRgx;
    vec2 gy = tfRgy;
    vec4 a = textureGrad(tfUrbanAlbedo, vec3(uv, layer), gx, gy);
    vec4 n = textureGrad(tfUrbanNormal, vec3(uv, layer), gx, gy);
    vec3 c = pow(a.rgb, vec3(2.2));
    if (gable) {
      alb = c * tint * (style == 5 ? 1.6 : 2.6);
    } else if (style == 8) {
      vec2 slab = abs(fract(L.xz / 1.8) - 0.5);
      alb = c * tint * 1.5 * (1.0 - 0.3 * smoothstep(0.46, 0.49, max(slab.x, slab.y)) * step(60.0, floorH));
    } else {
      float edge = min(hs.x - abs(L.x), hs.z - abs(L.z));
      alb = c * mix(vec3(0.55), vec3(1.0), smoothstep(0.25, 0.7, edge)) * mix(vec3(1.0), vec3(0.85, 0.83, 0.8), tfHash(vec3(seed, 3.0, 1.0)));
      if (style == 6 || style == 7) alb = mix(alb, vec3(0.42, 0.44, 0.46), 0.5);
    }
    nrm = n.rg * 2.0 - 1.0;
    nrm.y = -nrm.y;
    tfT = normalize(vec3(1.0, 0.0, 0.0) - faceN * faceN.x);
    tfB = normalize(cross(tfT, faceN));
  } else {
    float u;
    float faceW;
    bool front;
    if (r.x > r.z) { u = L.z + hs.z; faceW = vTfSize.z; front = L.x > 0.0; } else { u = L.x + hs.x; faceW = vTfSize.x; front = L.z > 0.0; }
    float v = gable ? L.y + 10.0 : L.y + hs.y;
    float layer = 5.0;
    float tile = 3.0;
    if (style == 0) { layer = seed < 0.55 ? 5.0 : 4.0; }
    else if (style == 1) { layer = seed < 0.6 ? 4.0 : 6.0; tile = seed < 0.6 ? 3.0 : 7.0; }
    else if (style == 2 || style == 3 || style == 6) { layer = 6.0; tile = 7.0; }
    else if (style == 4 || style == 7) { layer = 7.0; tile = 4.0; }
    else if (style == 5) { layer = 5.0; tile = 3.0; }
    else if (style == 8) { layer = 1.0; tile = 5.0; }
    vec2 wuv = vec2(u, -v) / tile;
    vec2 gx = tfWgx / tile;
    vec2 gy = tfWgy / tile;
    vec4 a = textureGrad(tfUrbanAlbedo, vec3(wuv, layer), gx, gy);
    vec4 n = textureGrad(tfUrbanNormal, vec3(wuv, layer), gx, gy);
    vec3 wall = pow(a.rgb, vec3(2.2));
    float tintLum = max(dot(tint, vec3(0.3, 0.59, 0.11)), 0.03);
    vec3 tintHue = tint / tintLum;
    if (layer == 4.0) wall *= mix(vec3(1.0), tintHue, 0.2);
    else wall *= mix(vec3(1.0), tintHue, 0.6) * clamp(tintLum * 1.6, 0.55, 1.25);
    if (style == 5) wall = pow(a.rgb, vec3(2.2)) * (seed < 0.5 ? vec3(1.25, 0.32, 0.24) : vec3(0.95, 0.95, 0.92));
    alb = wall;
    nrm = n.rg * 2.0 - 1.0;
    nrm.y = -nrm.y;
    tfT = normalize(cross(vec3(0.0, 1.0, 0.0), faceN));
    tfB = vec3(0.0, -1.0, 0.0);
    float bayW = style == 0 ? 3.2 : style == 1 ? 3.6 : style == 2 ? 3.3 : style == 3 ? 1.6 : style == 6 ? 2.0 : style == 5 ? 4.0 : 6.5;
    float bays = max(1.0, floor(faceW / bayW + 0.5));
    float bw = faceW / bays;
    float bayIdx = floor(u / bw);
    float fu = fract(u / bw);
    float flIdx = floor(v / floorH);
    float fv = fract(v / floorH);
    float top = vTfSize.y - (style == 0 ? 0.3 : 1.1);
    vec2 p = vec2(fu, fv);
    vec4 win = vec4(2.0);
    float winGlass = 0.0;
    if (gable) {
      win = vec4(0.42, 0.25, 0.58, 0.55);
      if (L.y < 0.6 || style != 0) win = vec4(2.0);
    } else if (style == 0) {
      win = vec4(0.3, 0.3, 0.7, 0.82);
      if (flIdx == 0.0 && front && bayIdx == floor(bays * 0.5)) {
        vec4 door = vec4(0.36, 0.0, 0.64, 0.78);
        if (tfBox(p, door) > 0.5) {
          alb = mix(vec3(0.16, 0.09, 0.05), vec3(0.22, 0.24, 0.3), step(0.5, tfHash(vec3(seed, 9.0, 2.0)))) * (tfEdge(p, door) < 0.03 ? 1.8 : 1.0);
          win = vec4(2.0);
        }
      }
    } else if (style == 1) {
      if (flIdx == 0.0) {
        win = vec4(0.04, 0.06, 0.96, 0.78);
        if (fv > 0.8 && fv < 0.95) alb = mix(vec3(0.5, 0.06, 0.05), vec3(0.06, 0.2, 0.32), step(0.5, seed)) * (0.8 + 0.4 * tfHash(vec3(seed, 4.0, 4.0)));
      } else win = vec4(0.25, 0.28, 0.75, 0.82);
    } else if (style == 2) {
      win = vec4(0.0, 0.34, 1.0, 0.86);
    } else if (style == 3 || style == 6) {
      win = vec4(0.0, 0.14, 1.0, 0.97);
    } else if (style == 4 || style == 7) {
      win = vec4(0.05, 0.3, 0.95, 0.55);
      if (v < top - 2.0) win = vec4(2.0);
      if (flIdx == 0.0 && front && mod(bayIdx, 2.0) == 0.0) {
        vec4 door = vec4(0.12, 0.0, 0.88, style == 7 ? 0.98 : 0.75);
        if (tfBox(p, door) > 0.5) alb = vec3(0.32, 0.33, 0.34) * (0.85 + 0.15 * step(0.5, fract(fv * 14.0)));
      }
    } else if (style == 5) {
      if (flIdx == 0.0 && front && bayIdx == floor(bays * 0.5)) {
        vec4 door = vec4(0.08, 0.0, 0.92, 0.85);
        if (tfBox(p, door) > 0.5) alb = mix(alb, vec3(0.08, 0.06, 0.05), 0.55) * (abs(p.x - 0.5) < 0.015 ? 0.6 : 1.0);
      }
      win = vec4(2.0);
    }
    if (v > top || v < 0.4) win = vec4(2.0);
    float inWin = tfBox(p, win);
    vec3 glassTint = style == 3 ? mix(mix(vec3(0.07, 0.11, 0.15), vec3(0.08, 0.12, 0.1), step(0.5, fract(seed * 7.0))), vec3(0.13, 0.11, 0.08), step(0.8, fract(seed * 7.0))) : vec3(0.03, 0.035, 0.04);
    float litShare = style == 0 ? 0.3 : style == 1 ? 0.55 : 0.28;
    vec3 wallAvg = (style == 3 || style == 6) ? mix(wall, vec3(0.09, 0.1, 0.11), 0.6) : wall;
    if (inWin > 0.5) {
      float e = tfEdge(p, win);
      float frame = (style == 3 || style == 6) ? 0.0 : 1.0 - step(0.035, e);
      float mullion = (style == 3 || style == 6) ? 1.0 - step(0.025, min(fu, 1.0 - fu)) : 0.0;
      float cell = tfHash(vec3(bayIdx + floor(L.x * 0.01), flIdx, seed * 91.0 + (front ? 1.0 : 0.0) + (r.x > r.z ? 2.0 : 0.0)));
      vec3 inside = glassTint * (0.7 + 0.6 * cell);
      if (style != 3 && style != 6 && cell > 0.75) inside = mix(inside, vec3(0.45, 0.42, 0.36), 0.35 * (1.0 - smoothstep(0.5, 1.0, fv)));
      alb = mix(inside, (style == 0 || style == 5) ? vec3(0.8, 0.79, 0.76) : vec3(0.12, 0.13, 0.14), max(frame, mullion));
      winGlass = 1.0 - max(frame, mullion);
      lit = step(cell, litShare) * winGlass;
      if (style == 1 && flIdx == 0.0) lit = winGlass;
    } else if ((style == 3 || style == 6) && v <= top && v >= 0.4) {
      alb = mix(alb, vec3(0.09, 0.1, 0.11), 0.6);
    }
    float tfAa = smoothstep(0.3, 0.9, max(max(abs(tfWgx.x), abs(tfWgy.x)) / bw, max(abs(tfWgx.y), abs(tfWgy.y)) / floorH));
    if (tfAa > 0.0 && win.x < 1.5) {
      float area = (win.z - win.x) * (win.w - win.y) * 0.85;
      alb = mix(alb, mix(wallAvg, glassTint, area), tfAa);
      winGlass = mix(winGlass, area, tfAa);
      lit = mix(lit, area * litShare * 0.12, tfAa);
    }
    if (style == 0 && v < 0.5) alb *= 0.6;
    alb *= mix(0.78, 1.0, smoothstep(0.0, 2.5, v));
    glass = winGlass;
  }
  surfaceAlbedo = alb;
  float tfS = 0.9 * (1.0 - smoothstep(300.0, 2500.0, dist)) * (1.0 - glass);
  normalW = normalize(faceN + (tfT * nrm.x + tfB * nrm.y) * tfS);
  if (glass > 0.0) {
    vec3 refl = reflect(-viewDir, faceN);
    vec3 sky = mix(tfSkyHorizon.rgb, tfSkyZenith.rgb, smoothstep(0.0, 0.7, refl.y));
    sky = mix(sky, vec3(0.05, 0.06, 0.05), step(refl.y, 0.0) * smoothstep(0.0, 0.2, -refl.y));
    float ndv = clamp(dot(faceN, viewDir), 0.0, 1.0);
    float fres = 0.12 + 0.88 * pow(1.0 - ndv, 5.0);
    float amount = (style == 3 || style == 6) ? 1.0 : 0.5;
    tfAdd += sky * fres * amount * glass * tfBuildParams.y;
  }
  vec3 warm = mix(vec3(1.0, 0.72, 0.4), vec3(0.85, 0.9, 1.0), step(0.7, fract(seed * 13.0 + lit * 0.37)));
  tfAdd += warm * lit * tfBuildParams.x * 1.4;
}
#endif
#ifdef TFSTREET
{
  float across = vTfStreet.x;
  float halfW = vTfStreet.y;
  float along = vTfStreet.z;
  vec2 xz = vPositionW.xz;
  vec2 uv = xz / 8.0;
  vec2 gx = dFdx(uv);
  vec2 gy = dFdy(uv);
  float side = halfW - abs(across);
  bool walk = side < 2.4;
  float layer = walk ? 1.0 : 0.0;
  vec2 suv = walk ? xz / 20.0 : uv;
  vec2 sgx = walk ? gx * 0.4 : gx;
  vec2 sgy = walk ? gy * 0.4 : gy;
  vec4 a = textureGrad(tfUrbanAlbedo, vec3(suv, layer), sgx, sgy);
  vec4 n = textureGrad(tfUrbanNormal, vec3(suv, layer), sgx, sgy);
  vec3 c = pow(a.rgb, vec3(2.2)) * (walk ? 1.0 : 1.15);
  float kerb = 1.0 - smoothstep(0.0, 0.22, abs(side - 2.4));
  c = mix(c, vec3(0.42, 0.42, 0.4), kerb * 0.8);
  if (!walk) {
    float edgeLine = 1.0 - smoothstep(0.08, 0.14, abs(side - 2.9));
    c = mix(c, vec3(0.62, 0.62, 0.6), edgeLine * 0.8);
    if (halfW > 10.0) {
      float dash = step(0.45, fract(along / 9.0));
      float centre = (1.0 - smoothstep(0.06, 0.11, abs(across))) * dash;
      c = mix(c, vec3(0.7, 0.68, 0.62), centre * 0.85);
    }
  }
  surfaceAlbedo = c;
  vec2 d = n.rg * 2.0 - 1.0;
  normalW = normalize(normalW + vec3(d.x, 0.0, -d.y) * 0.5);
}
#endif
#ifdef TFPAVE
{
  vec2 xz = vPositionW.xz;
  float layer = tfBuildParams.z;
  vec2 uv = xz / 25.0;
  vec2 gx = dFdx(uv);
  vec2 gy = dFdy(uv);
  vec4 a = textureGrad(tfUrbanAlbedo, vec3(uv, layer), gx, gy);
  vec4 b = textureGrad(tfUrbanAlbedo, vec3(uv * 0.2, layer), gx * 0.2, gy * 0.2);
  vec4 m = textureGrad(tfUrbanAlbedo, vec3(uv * 0.025, 3.0), gx * 0.025, gy * 0.025);
  vec4 n = textureGrad(tfUrbanNormal, vec3(uv, layer), gx, gy);
  vec3 c = pow(mix(a.rgb, b.rgb, 0.4), vec3(2.2));
  c *= 0.78 + 0.5 * dot(m.rgb, vec3(0.333));
  vec2 j = abs(fract(xz / 8.0) - 0.5);
  c *= 1.0 - 0.22 * smoothstep(0.484, 0.496, max(j.x, j.y)) * step(0.5, layer) * (1.0 - smoothstep(150.0, 600.0, length(vEyePosition.xyz - vPositionW)));
  surfaceAlbedo = c * surfaceAlbedo;
  vec2 d = n.rg * 2.0 - 1.0;
  normalW = normalize(normalW + vec3(d.x, 0.0, -d.y) * 0.35);
}
#endif
`

const WGSL_FRAGMENT_DEFS = `
#if defined(TFBUILD) || defined(TFSTREET) || defined(TFPAVE)
var tfUrbanAlbedoSampler: sampler;
var tfUrbanAlbedo: texture_2d_array<f32>;
var tfUrbanNormalSampler: sampler;
var tfUrbanNormal: texture_2d_array<f32>;
fn tfHash(p: vec3f) -> f32 { return fract(sin(dot(p, vec3f(12.9898, 78.233, 37.719))) * 43758.5453); }
fn tfBox(p: vec2f, r: vec4f) -> f32 { return step(r.x, p.x) * step(p.x, r.z) * step(r.y, p.y) * step(p.y, r.w); }
fn tfEdge(p: vec2f, r: vec4f) -> f32 { return min(min(p.x - r.x, r.z - p.x), min(p.y - r.y, r.w - p.y)); }
#endif
#ifdef TFBUILD
varying vTfLocal: vec3f;
varying vTfSize: vec3f;
varying vTfBuild: vec4f;
#endif
#ifdef TFSTREET
varying vTfStreet: vec3f;
#endif
`

const WGSL_FRAGMENT_MAIN = `
var tfAdd = vec3f(0.0);
#ifdef TFBUILD
{
  let L = fragmentInputs.vTfLocal;
  let hs = max(fragmentInputs.vTfSize * 0.5, vec3f(0.01));
  let style = i32(fragmentInputs.vTfBuild.x + 0.5);
  let seed = fragmentInputs.vTfBuild.y;
  let floorH = fragmentInputs.vTfBuild.z;
  let gable = fragmentInputs.vTfBuild.w > 0.5;
  let r = abs(L) / hs;
  let viewDir = normalize(scene.vEyePosition.xyz - fragmentInputs.vPositionW);
  let dist = length(scene.vEyePosition.xyz - fragmentInputs.vPositionW);
  let faceN = normalW;
  let tint = surfaceAlbedo;
  var alb = tint;
  var glass = 0.0;
  var lit = 0.0;
  var nrm = vec2f(0.0);
  var roof = false;
  if (gable) { roof = r.x < 0.999; } else { roof = L.y > 0.0 && r.y >= max(r.x, r.z) - 0.0005; }
  var tfT = vec3f(1.0, 0.0, 0.0);
  var tfB = vec3f(0.0, 0.0, 1.0);
  let tfRoofUv = select(L.xz / 8.0, vec2f(L.x, (hs.z - abs(L.z)) * 1.15 + L.y * 0.25) / 6.0, gable);
  let tfRgx = dpdx(tfRoofUv);
  let tfRgy = dpdy(tfRoofUv);
  let tfWallM = vec2f(select(L.x + hs.x, L.z + hs.z, r.x > r.z), -select(L.y + hs.y, L.y + 10.0, gable));
  let tfWgx = dpdx(tfWallM);
  let tfWgy = dpdy(tfWallM);
  if (roof) {
    let layer = select(select(3, 1, style == 8 && floorH > 60.0), select(2, 7, style == 5), gable);
    let uv = tfRoofUv;
    let gx = tfRgx;
    let gy = tfRgy;
    let a = textureSampleGrad(tfUrbanAlbedo, tfUrbanAlbedoSampler, uv, layer, gx, gy);
    let n = textureSampleGrad(tfUrbanNormal, tfUrbanNormalSampler, uv, layer, gx, gy);
    let c = pow(a.rgb, vec3f(2.2));
    if (gable) {
      alb = c * tint * select(2.6, 1.6, style == 5);
    } else if (style == 8) {
      let slab = abs(fract(L.xz / 1.8) - 0.5);
      alb = c * tint * 1.5 * (1.0 - 0.3 * smoothstep(0.46, 0.49, max(slab.x, slab.y)) * step(60.0, floorH));
    } else {
      let edge = min(hs.x - abs(L.x), hs.z - abs(L.z));
      alb = c * mix(vec3f(0.55), vec3f(1.0), smoothstep(0.25, 0.7, edge)) * mix(vec3f(1.0), vec3f(0.85, 0.83, 0.8), tfHash(vec3f(seed, 3.0, 1.0)));
      if (style == 6 || style == 7) { alb = mix(alb, vec3f(0.42, 0.44, 0.46), 0.5); }
    }
    nrm = n.rg * 2.0 - 1.0;
    nrm.y = -nrm.y;
    tfT = normalize(vec3f(1.0, 0.0, 0.0) - faceN * faceN.x);
    tfB = normalize(cross(tfT, faceN));
  } else {
    var u = 0.0;
    var faceW = 0.0;
    var front = false;
    if (r.x > r.z) { u = L.z + hs.z; faceW = fragmentInputs.vTfSize.z; front = L.x > 0.0; } else { u = L.x + hs.x; faceW = fragmentInputs.vTfSize.x; front = L.z > 0.0; }
    var v = L.y + hs.y;
    if (gable) { v = L.y + 10.0; }
    var layer = 5;
    var tile = 3.0;
    if (style == 0) { layer = select(4, 5, seed < 0.55); }
    else if (style == 1) { layer = select(6, 4, seed < 0.6); tile = select(7.0, 3.0, seed < 0.6); }
    else if (style == 2 || style == 3 || style == 6) { layer = 6; tile = 7.0; }
    else if (style == 4 || style == 7) { layer = 7; tile = 4.0; }
    else if (style == 5) { layer = 5; tile = 3.0; }
    else if (style == 8) { layer = 1; tile = 5.0; }
    let wuv = vec2f(u, -v) / tile;
    let gx = tfWgx / tile;
    let gy = tfWgy / tile;
    let a = textureSampleGrad(tfUrbanAlbedo, tfUrbanAlbedoSampler, wuv, layer, gx, gy);
    let n = textureSampleGrad(tfUrbanNormal, tfUrbanNormalSampler, wuv, layer, gx, gy);
    var wall = pow(a.rgb, vec3f(2.2));
    let tintLum = max(dot(tint, vec3f(0.3, 0.59, 0.11)), 0.03);
    let tintHue = tint / tintLum;
    if (layer == 4) { wall = wall * mix(vec3f(1.0), tintHue, 0.2); } else { wall = wall * mix(vec3f(1.0), tintHue, 0.6) * clamp(tintLum * 1.6, 0.55, 1.25); }
    if (style == 5) { wall = pow(a.rgb, vec3f(2.2)) * select(vec3f(0.95, 0.95, 0.92), vec3f(1.25, 0.32, 0.24), seed < 0.5); }
    alb = wall;
    nrm = n.rg * 2.0 - 1.0;
    nrm.y = -nrm.y;
    tfT = normalize(cross(vec3f(0.0, 1.0, 0.0), faceN));
    tfB = vec3f(0.0, -1.0, 0.0);
    var bayW = 6.5;
    if (style == 0) { bayW = 3.2; } else if (style == 1) { bayW = 3.6; } else if (style == 2) { bayW = 3.3; } else if (style == 3) { bayW = 1.6; } else if (style == 6) { bayW = 2.0; } else if (style == 5) { bayW = 4.0; }
    let bays = max(1.0, floor(faceW / bayW + 0.5));
    let bw = faceW / bays;
    let bayIdx = floor(u / bw);
    let fu = fract(u / bw);
    let flIdx = floor(v / floorH);
    let fv = fract(v / floorH);
    let top = fragmentInputs.vTfSize.y - select(1.1, 0.3, style == 0);
    let p = vec2f(fu, fv);
    var win = vec4f(2.0);
    if (gable) {
      win = vec4f(0.42, 0.25, 0.58, 0.55);
      if (L.y < 0.6 || style != 0) { win = vec4f(2.0); }
    } else if (style == 0) {
      win = vec4f(0.3, 0.3, 0.7, 0.82);
      if (flIdx == 0.0 && front && bayIdx == floor(bays * 0.5)) {
        let door = vec4f(0.36, 0.0, 0.64, 0.78);
        if (tfBox(p, door) > 0.5) {
          alb = mix(vec3f(0.16, 0.09, 0.05), vec3f(0.22, 0.24, 0.3), step(0.5, tfHash(vec3f(seed, 9.0, 2.0)))) * select(1.0, 1.8, tfEdge(p, door) < 0.03);
          win = vec4f(2.0);
        }
      }
    } else if (style == 1) {
      if (flIdx == 0.0) {
        win = vec4f(0.04, 0.06, 0.96, 0.78);
        if (fv > 0.8 && fv < 0.95) { alb = mix(vec3f(0.5, 0.06, 0.05), vec3f(0.06, 0.2, 0.32), step(0.5, seed)) * (0.8 + 0.4 * tfHash(vec3f(seed, 4.0, 4.0))); }
      } else { win = vec4f(0.25, 0.28, 0.75, 0.82); }
    } else if (style == 2) {
      win = vec4f(0.0, 0.34, 1.0, 0.86);
    } else if (style == 3 || style == 6) {
      win = vec4f(0.0, 0.14, 1.0, 0.97);
    } else if (style == 4 || style == 7) {
      win = vec4f(0.05, 0.3, 0.95, 0.55);
      if (v < top - 2.0) { win = vec4f(2.0); }
      if (flIdx == 0.0 && front && (bayIdx - 2.0 * floor(bayIdx / 2.0)) == 0.0) {
        let door = vec4f(0.12, 0.0, 0.88, select(0.75, 0.98, style == 7));
        if (tfBox(p, door) > 0.5) { alb = vec3f(0.32, 0.33, 0.34) * (0.85 + 0.15 * step(0.5, fract(fv * 14.0))); }
      }
    } else if (style == 5) {
      if (flIdx == 0.0 && front && bayIdx == floor(bays * 0.5)) {
        let door = vec4f(0.08, 0.0, 0.92, 0.85);
        if (tfBox(p, door) > 0.5) { alb = mix(alb, vec3f(0.08, 0.06, 0.05), 0.55) * select(1.0, 0.6, abs(p.x - 0.5) < 0.015); }
      }
      win = vec4f(2.0);
    }
    if (v > top || v < 0.4) { win = vec4f(2.0); }
    let inWin = tfBox(p, win);
    var winGlass = 0.0;
    let curtain = style == 3 || style == 6;
    var glassTint = vec3f(0.03, 0.035, 0.04);
    if (style == 3) { glassTint = mix(mix(vec3f(0.07, 0.11, 0.15), vec3f(0.08, 0.12, 0.1), step(0.5, fract(seed * 7.0))), vec3f(0.13, 0.11, 0.08), step(0.8, fract(seed * 7.0))); }
    var litShare = 0.28;
    if (style == 0) { litShare = 0.3; } else if (style == 1) { litShare = 0.55; }
    var wallAvg = wall;
    if (curtain) { wallAvg = mix(wall, vec3f(0.09, 0.1, 0.11), 0.6); }
    if (inWin > 0.5) {
      let e = tfEdge(p, win);
      var frame = 1.0 - step(0.035, e);
      var mullion = 0.0;
      if (curtain) { frame = 0.0; mullion = 1.0 - step(0.025, min(fu, 1.0 - fu)); }
      let cell = tfHash(vec3f(bayIdx + floor(L.x * 0.01), flIdx, seed * 91.0 + select(0.0, 1.0, front) + select(0.0, 2.0, r.x > r.z)));
      var inside = glassTint * (0.7 + 0.6 * cell);
      if (!curtain && cell > 0.75) { inside = mix(inside, vec3f(0.45, 0.42, 0.36), 0.35 * (1.0 - smoothstep(0.5, 1.0, fv))); }
      alb = mix(inside, select(vec3f(0.12, 0.13, 0.14), vec3f(0.8, 0.79, 0.76), style == 0 || style == 5), max(frame, mullion));
      winGlass = 1.0 - max(frame, mullion);
      lit = step(cell, litShare) * winGlass;
      if (style == 1 && flIdx == 0.0) { lit = winGlass; }
    } else if (curtain && v <= top && v >= 0.4) {
      alb = mix(alb, vec3f(0.09, 0.1, 0.11), 0.6);
    }
    let tfAa = smoothstep(0.3, 0.9, max(max(abs(tfWgx.x), abs(tfWgy.x)) / bw, max(abs(tfWgx.y), abs(tfWgy.y)) / floorH));
    if (tfAa > 0.0 && win.x < 1.5) {
      let area = (win.z - win.x) * (win.w - win.y) * 0.85;
      alb = mix(alb, mix(wallAvg, glassTint, area), tfAa);
      winGlass = mix(winGlass, area, tfAa);
      lit = mix(lit, area * litShare * 0.12, tfAa);
    }
    if (style == 0 && v < 0.5) { alb = alb * 0.6; }
    alb = alb * mix(0.78, 1.0, smoothstep(0.0, 2.5, v));
    glass = winGlass;
  }
  surfaceAlbedo = alb;
  let tfS = 0.9 * (1.0 - smoothstep(300.0, 2500.0, dist)) * (1.0 - glass);
  normalW = normalize(faceN + (tfT * nrm.x + tfB * nrm.y) * tfS);
  if (glass > 0.0) {
    let refl = reflect(-viewDir, faceN);
    var sky = mix(uniforms.tfSkyHorizon.rgb, uniforms.tfSkyZenith.rgb, smoothstep(0.0, 0.7, refl.y));
    sky = mix(sky, vec3f(0.05, 0.06, 0.05), step(refl.y, 0.0) * smoothstep(0.0, 0.2, -refl.y));
    let ndv = clamp(dot(faceN, viewDir), 0.0, 1.0);
    let fres = 0.12 + 0.88 * pow(1.0 - ndv, 5.0);
    let amount = select(0.5, 1.0, style == 3 || style == 6);
    tfAdd += sky * fres * amount * glass * uniforms.tfBuildParams.y;
  }
  let warm = mix(vec3f(1.0, 0.72, 0.4), vec3f(0.85, 0.9, 1.0), step(0.7, fract(seed * 13.0 + lit * 0.37)));
  tfAdd += warm * lit * uniforms.tfBuildParams.x * 1.4;
}
#endif
#ifdef TFSTREET
{
  let across = fragmentInputs.vTfStreet.x;
  let halfW = fragmentInputs.vTfStreet.y;
  let along = fragmentInputs.vTfStreet.z;
  let xz = fragmentInputs.vPositionW.xz;
  let uv = xz / 8.0;
  let gx = dpdx(uv);
  let gy = dpdy(uv);
  let side = halfW - abs(across);
  let walk = side < 2.4;
  let layer = select(0, 1, walk);
  let suv = select(uv, xz / 20.0, walk);
  let sgx = select(gx, gx * 0.4, walk);
  let sgy = select(gy, gy * 0.4, walk);
  let a = textureSampleGrad(tfUrbanAlbedo, tfUrbanAlbedoSampler, suv, layer, sgx, sgy);
  let n = textureSampleGrad(tfUrbanNormal, tfUrbanNormalSampler, suv, layer, sgx, sgy);
  var c = pow(a.rgb, vec3f(2.2)) * select(1.15, 1.0, walk);
  let kerb = 1.0 - smoothstep(0.0, 0.22, abs(side - 2.4));
  c = mix(c, vec3f(0.42, 0.42, 0.4), kerb * 0.8);
  if (!walk) {
    let edgeLine = 1.0 - smoothstep(0.08, 0.14, abs(side - 2.9));
    c = mix(c, vec3f(0.62, 0.62, 0.6), edgeLine * 0.8);
    if (halfW > 10.0) {
      let dash = step(0.45, fract(along / 9.0));
      let centre = (1.0 - smoothstep(0.06, 0.11, abs(across))) * dash;
      c = mix(c, vec3f(0.7, 0.68, 0.62), centre * 0.85);
    }
  }
  surfaceAlbedo = c;
  let d = n.rg * 2.0 - 1.0;
  normalW = normalize(normalW + vec3f(d.x, 0.0, -d.y) * 0.5);
}
#endif
#ifdef TFPAVE
{
  let xz = fragmentInputs.vPositionW.xz;
  let layer = i32(uniforms.tfBuildParams.z + 0.5);
  let uv = xz / 25.0;
  let gx = dpdx(uv);
  let gy = dpdy(uv);
  let a = textureSampleGrad(tfUrbanAlbedo, tfUrbanAlbedoSampler, uv, layer, gx, gy);
  let b = textureSampleGrad(tfUrbanAlbedo, tfUrbanAlbedoSampler, uv * 0.2, layer, gx * 0.2, gy * 0.2);
  let m = textureSampleGrad(tfUrbanAlbedo, tfUrbanAlbedoSampler, uv * 0.025, 3, gx * 0.025, gy * 0.025);
  let n = textureSampleGrad(tfUrbanNormal, tfUrbanNormalSampler, uv, layer, gx, gy);
  var c = pow(mix(a.rgb, b.rgb, 0.4), vec3f(2.2));
  c = c * (0.78 + 0.5 * dot(m.rgb, vec3f(0.333)));
  let j = abs(fract(xz / 8.0) - 0.5);
  c = c * (1.0 - 0.22 * smoothstep(0.484, 0.496, max(j.x, j.y)) * step(0.5, uniforms.tfBuildParams.z) * (1.0 - smoothstep(150.0, 600.0, length(scene.vEyePosition.xyz - fragmentInputs.vPositionW))));
  surfaceAlbedo = c * surfaceAlbedo;
  let d = n.rg * 2.0 - 1.0;
  normalW = normalize(normalW + vec3f(d.x, 0.0, -d.y) * 0.35);
}
#endif
`

const GLSL_COMPOSE = `
#if defined(TFBUILD) || defined(TFSTREET)
finalAmbient += tfAdd;
#endif
`

export type SurfaceMode = 'building' | 'street' | 'pave'

export class BuildingSurfacePlugin extends MaterialPluginBase {
  /** 0 day .. 1 dark: how many windows glow. */
  night = 0
  /** 0..1 daylight on the glass reflections. */
  daylight = 1
  sky: SkyColours = { horizon: [0.62, 0.7, 0.8], zenith: [0.25, 0.4, 0.65] }
  /** Pave mode: the urban texture layer (0 asphalt, 1 concrete with slab joints). */
  layer = 0
  private active = true

  constructor(material: Material, private readonly library: TextureLibrary, private readonly mode: SurfaceMode) {
    super(material, 'BuildingSurface', 220, { TFBUILD: false, TFSTREET: false, TFPAVE: false })
    this._enable(true)
  }

  disable(): void {
    if (!this.active) return
    this.active = false
    this._material.markAsDirty(Material.AllDirtyFlag)
  }

  get enabled(): boolean {
    return this.active
  }

  override getClassName(): string {
    return 'BuildingSurfacePlugin'
  }

  override isCompatible(): boolean {
    return true
  }

  override isReadyForSubMesh(): boolean {
    return this.library.urbanAlbedo.isReady() && this.library.urbanNormal.isReady()
  }

  private applies(mesh: AbstractMesh): boolean {
    if (!this.active) return false
    return this.mode === 'pave' || mesh.isVerticesDataPresent(this.mode === 'building' ? BUILDING_ATTRIBUTE : STREET_ATTRIBUTE)
  }

  override prepareDefines(defines: Record<string, unknown>, _scene: Scene, mesh: AbstractMesh): void {
    const on = this.applies(mesh)
    defines.TFBUILD = on && this.mode === 'building'
    defines.TFSTREET = on && this.mode === 'street'
    defines.TFPAVE = on && this.mode === 'pave'
  }

  override getAttributes(attributes: string[], _scene: Scene, mesh: AbstractMesh): void {
    if (this.applies(mesh) && this.mode !== 'pave') attributes.push(this.mode === 'building' ? BUILDING_ATTRIBUTE : STREET_ATTRIBUTE)
  }

  override getSamplers(samplers: string[]): void {
    samplers.push('tfUrbanAlbedo', 'tfUrbanNormal')
  }

  override getUniforms(shaderLanguage?: ShaderLanguage) {
    const ubo = [
      { name: 'tfBuildParams', size: 4, type: 'vec4' },
      { name: 'tfSkyHorizon', size: 4, type: 'vec4' },
      { name: 'tfSkyZenith', size: 4, type: 'vec4' },
    ]
    return shaderLanguage === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: '#if defined(TFBUILD) || defined(TFSTREET) || defined(TFPAVE)\nuniform vec4 tfBuildParams;\nuniform vec4 tfSkyHorizon;\nuniform vec4 tfSkyZenith;\n#endif' }
  }

  override bindForSubMesh(ubo: UniformBuffer, _scene: Scene, _engine: Engine): void {
    if (!this.active) return
    ubo.updateFloat4('tfBuildParams', this.night, this.daylight, this.layer, 0)
    const h = this.sky.horizon
    const z = this.sky.zenith
    ubo.updateFloat4('tfSkyHorizon', h[0], h[1], h[2], 1)
    ubo.updateFloat4('tfSkyZenith', z[0], z[1], z[2], 1)
    ubo.setTexture('tfUrbanAlbedo', this.library.urbanAlbedo)
    ubo.setTexture('tfUrbanNormal', this.library.urbanNormal)
  }

  override getActiveTextures(list: BaseTexture[]): void {
    list.push(this.library.urbanAlbedo, this.library.urbanNormal)
  }

  override getCustomCode(shaderType: string, shaderLanguage?: ShaderLanguage): { [point: string]: string } | null {
    const wgsl = shaderLanguage === ShaderLanguage.WGSL
    if (shaderType === 'vertex') {
      return wgsl
        ? { CUSTOM_VERTEX_DEFINITIONS: WGSL_VERTEX_DEFS, CUSTOM_VERTEX_MAIN_END: WGSL_VERTEX_MAIN }
        : { CUSTOM_VERTEX_DEFINITIONS: GLSL_VERTEX_DEFS, CUSTOM_VERTEX_MAIN_END: GLSL_VERTEX_MAIN }
    }
    return wgsl
      ? { CUSTOM_FRAGMENT_DEFINITIONS: WGSL_FRAGMENT_DEFS, CUSTOM_FRAGMENT_UPDATE_ALPHA: WGSL_FRAGMENT_MAIN, CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: GLSL_COMPOSE }
      : { CUSTOM_FRAGMENT_DEFINITIONS: GLSL_FRAGMENT_DEFS, CUSTOM_FRAGMENT_UPDATE_ALPHA: GLSL_FRAGMENT_MAIN, CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: GLSL_COMPOSE }
  }
}
