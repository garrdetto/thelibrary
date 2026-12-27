/**
 * Draws a photographed surface (`PhotoSurfaces.ts`) on the town's ground and roads. The scan keeps its real size: `puv`
 * holds metres from an origin that is a multiple of 64 m, which every scan's repeat divides, so neighbouring pieces match
 * and coordinates stay small enough to be exact up close.
 *
 * The material's own colour stays in charge: a scan is divided by its average, so it adds the stones, blades and cracks
 * and leaves the colour the map gave that spot. Each scan is read twice, the second time turned and enlarged, and the two
 * are mixed by a slow noise so no repeat shows from a distance.
 *
 * Roads (`road`) also carry their cross-section in `puv.zw` (metres from the centre line, half width): tyres polish and
 * darken two paths in each lane and grit gathers at the edges. Sidewalks use the same pair for the distance along the walk
 * and -1, which cuts a joint between slabs every five feet. The ground (`splat`) mixes
 * three scans (grass, soil, gravel) by the weights in the `splat` attribute, the higher material showing through first.
 *
 * Written in GLSL (WebGL2) and WGSL (WebGPU) so neither needs a translator at run time. For StandardMaterial, which
 * works in screen light (it is turned to linear as the pixel is written), so the scans are read as they are.
 */
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { PhotoSet } from './PhotoSurfaces'
import { glslOf } from './ShaderWords'

/** Repeats are rounded to sizes that divide 64 m both straight and turned (see `TURN`). */
const REPEATS = [1, 1.6, 2, 4, 8]
export const PUV = 'puv'
export const SPLAT = 'splat'
/** Pieces of a surface measure `puv` from a multiple of this. */
export const PUV_ORIGIN = 64

export interface SurfaceLook {
  /** How strongly the scan's bumps tilt the light. */
  bump: number
  /** Slow light and dark drift over tens of metres (0 none). */
  drift: number
  /** How much of the scan's own contrast shows (1 all). */
  contrast: number
  /** Metres one copy covers; the scan's real size by default. */
  repeat?: number
  road?: boolean
  /** How far tyres and frost have chipped it off the road under it (paint), 0 to 1. */
  worn?: number
}

export function repeatOf(metres: number): number {
  return REPEATS.reduce((best, r) => (Math.abs(Math.log(r / metres)) < Math.abs(Math.log(best / metres)) ? r : best))
}

/** Age on a street: wandering cracks filled with tar, hairline ones between them, drips of oil. Sidewalk slabs differ a little and carry spots. */
const AGE = `
fn phLine(n: f32, scale: f32, wide: f32) -> f32 {
  let px: f32 = max(fwidth(n), 0.00001);
  let d: f32 = abs(n - 0.5);
  let reach: f32 = wide * scale * 1.3;
  return (1.0 - smoothstep(reach, reach + px * 1.4, d)) * clamp(reach * 2.2 / px, 0.0, 1.0);
}
fn phAge(p: vec2f) -> f32 {
  let bent: vec2f = p + (vec2f(phNoise(p * 1.9), phNoise(p * 1.9 + 17.0)) - 0.5) * 0.5 + (vec2f(phNoise(p * 9.0), phNoise(p * 9.0 + 31.0)) - 0.5) * 0.14;
  let tar: f32 = phLine(phNoise(bent * 0.11), 0.11, 0.011) * smoothstep(0.56, 0.66, phNoise(p * 0.061 + 9.0));
  let hair: f32 = phLine(phNoise(bent * 0.47 + 40.0), 0.47, 0.0028) * smoothstep(0.5, 0.68, phNoise(p * 0.093 + 3.0));
  let oil: f32 = smoothstep(0.7, 0.86, phNoise(p * 1.35 + 5.0)) * smoothstep(0.5, 0.75, phNoise(p * 0.27 + 60.0));
  return (1.0 - 0.3 * tar) * (1.0 - 0.3 * hair) * (1.0 - 0.17 * oil);
}
fn phSlabs(p: vec2f, along: f32) -> f32 {
  let slab: f32 = phHash(vec2f(floor(along / 1.524 + 0.5), 7.0));
  let spots: f32 = smoothstep(0.8, 0.88, phNoise(p * 7.3)) * step(0.5, phNoise(p * 0.7 + 20.0));
  let hair: f32 = phLine(phNoise(p * 0.8 + 11.0), 0.8, 0.0022) * step(0.88, slab);
  return (0.92 + 0.13 * slab) * (1.0 - 0.08 * spots) * (1.0 - 0.28 * hair);
}
`

interface Words { v2: string; v3: string; v4: string; f: string; let: string; tex: (name: string, uv: string) => string; puv: string; world: string; eye: string; u: string; fn: (name: string, args: string, ret: string) => string; m2: string; splat: string }

const GLSL: Words = { v2: 'vec2', v3: 'vec3', v4: 'vec4', f: 'float', let: '', tex: (n, uv) => `texture2D(${n}Sampler, ${uv})`, puv: 'vPuv', world: 'vPositionW', eye: 'vEyePosition.xyz', u: '', fn: (n, a, r) => `${r} ${n}(${a.replace(/(\w+): (\w+)/g, '$2 $1')})`, m2: 'mat2', splat: 'vSplat' }
const WGSL: Words = { v2: 'vec2f', v3: 'vec3f', v4: 'vec4f', f: 'f32', let: 'let ', tex: (n, uv) => `textureSample(${n}Sampler, ${n}SamplerSampler, ${uv})`, puv: 'fragmentInputs.vPuv', world: 'fragmentInputs.vPositionW', eye: 'scene.vEyePosition.xyz', u: 'uniforms.', fn: (n, a, r) => `fn ${n}(${a}) -> ${r}`, m2: 'mat2x2f', splat: 'fragmentInputs.vSplat' }

/** One declaration in either language: `let name` in WGSL, `type name` in GLSL. */
function code(w: Words, layers: number, road: boolean): { defs: string; main: string } {
  const wgsl = w === WGSL
  const val = (type: 'v2' | 'v3' | 'v4' | 'f', name: string, expr: string) => (wgsl ? `let ${name} = ${expr};` : `${w[type]} ${name} = ${expr};`)
  const mut = (type: 'v2' | 'v3' | 'v4' | 'f', name: string, expr: string) => (wgsl ? `var ${name}: ${w[type]} = ${expr};` : `${w[type]} ${name} = ${expr};`)
  const samplers = Array.from({ length: layers }, (_v, i) => (['A', 'D'] as const).map((c) => (wgsl ? `var ph${c}${i}SamplerSampler: sampler;\nvar ph${c}${i}Sampler: texture_2d<f32>;` : `uniform sampler2D ph${c}${i}Sampler;`)).join('\n')).join('\n')
  const varying = (name: string, type: 'v4') => (wgsl ? `varying ${name}: ${w[type]};` : `varying ${w[type]} ${name};`)
  const defs = `
${samplers}
${varying('vPuv', 'v4')}
${layers > 1 ? varying('vSplat', 'v4') : ''}
${w.fn('phHash', `p: ${w.v2}`, w.f)} { ${mut('v3', 'q', `fract(${wgsl ? 'vec3f(p.x, p.y, p.x)' : 'vec3(p.xyx)'} * 0.1031)`)} q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
${w.fn('phNoise', `p: ${w.v2}`, w.f)} {
  ${val('v2', 'i', 'floor(p)')} ${val('v2', 'f', 'fract(p)')} ${val('v2', 's', 'f * f * (3.0 - 2.0 * f)')}
  return mix(mix(phHash(i), phHash(i + ${w.v2}(1.0, 0.0)), s.x), mix(phHash(i + ${w.v2}(0.0, 1.0)), phHash(i + ${w.v2}(1.0, 1.0)), s.x), s.y);
}
${road ? (wgsl ? AGE : glslOf(AGE)) : ''}
`
  const read = (i: number) => `
  ${val('v2', `uvA${i}`, `${w.puv}.xy * ${w.u}phScale${i}.x`)}
  ${val('v2', `uvB${i}`, `phTurn * uvA${i} + ${w.v2}(0.37, 0.71)`)}
  ${val('v4', `cA${i}`, w.tex(`phA${i}`, `uvA${i}`))} ${val('v4', `cB${i}`, w.tex(`phA${i}`, `uvB${i}`))}
  ${val('v4', `dA${i}`, w.tex(`phD${i}`, `uvA${i}`))} ${val('v4', `dB${i}`, w.tex(`phD${i}`, `uvB${i}`))}
  ${val('v4', `c${i}`, `mix(cA${i}, cB${i}, phMix)`)}
  ${val('v2', `nB${i}`, `phBack * (dB${i}.xy * 2.0 - 1.0)`)}
  ${val('v3', `n${i}`, `${w.v3}(mix(dA${i}.xy * 2.0 - 1.0, nB${i}, phMix) * ${w.u}phScale${i}.y, mix(dA${i}.a, dB${i}.a, phMix))`)}
  ${val('v3', `r${i}`, `mix(${w.v3}(1.0), c${i}.rgb / pow(${w.u}phMean${i}.rgb, ${w.v3}(1.0 / 2.2)), ${w.u}phScale${i}.z)`)}`
  const single = `
  ${mut('v3', 'phRatio', 'r0')} ${val('v3', 'phDetail', 'n0')}`
  const splat = `
  ${val('v3', 'phW', `${w.splat}.xyz + ${w.v3}(c0.a, c1.a, c2.a) * 0.55 * step(${w.v3}(0.01), ${w.splat}.xyz)`)}
  ${val('f', 'phTop', 'max(phW.x, max(phW.y, phW.z)) - 0.22')}
  ${mut('v3', 'phK', `max(phW - ${w.v3}(phTop), ${w.v3}(0.0))`)}
  phK = phK / max(phK.x + phK.y + phK.z, 0.0001);
  ${mut('v3', 'phRatio', 'r0 * phK.x + r1 * phK.y + r2 * phK.z')} ${val('v3', 'phDetail', 'n0 * phK.x + n1 * phK.y + n2 * phK.z')}`
  const lanes = `
  ${val('f', 'phAged', `mix(phAge(${w.puv}.xy), phSlabs(${w.puv}.xy, ${w.puv}.z), step(${w.puv}.w, -0.5))`)}
  ${val('f', 'phSlab', `abs(fract(${w.puv}.z / 1.524 + 0.5) - 0.5) * 1.524`)}
  ${val('f', 'phSoft', `clamp(fwidth(${w.puv}.z), 0.002, 0.2)`)}
  if (${w.puv}.w < -0.5) {
    phRatio = phRatio * phAged;
    phRatio = phRatio * (1.0 - 0.5 * (1.0 - smoothstep(0.007, 0.007 + phSoft, phSlab)) * clamp(0.012 / phSoft, 0.0, 1.0));
  }
  if (${w.puv}.w > 0.5) {
    ${val('f', 'phA', `abs(${w.puv}.z)`)} ${val('f', 'phH', `${w.puv}.w`)}
    ${val('f', 'phLane', 'min(phH * 0.5, 1.85)')}
    ${val('f', 'phWheel', 'abs(abs(phA - phLane) - 0.82)')}
    ${val('f', 'phWander', `phNoise(${w.world}.xz * 0.11) * 0.16`)}
    ${val('f', 'phPath', '1.0 - smoothstep(0.08, 0.52, phWheel + phWander)')}
    ${val('f', 'phOil', '1.0 - smoothstep(0.05, 0.62, abs(phA - phLane) + phWander)')}
    ${val('f', 'phGrit', 'smoothstep(phH - 0.75, phH - 0.05, phA + phDriftB * 0.3)')}
    phRatio = phRatio * phAged;
    phRatio = phRatio * (1.0 - 0.07 * phPath * step(2.6, phH) - 0.05 * phOil * step(2.6, phH)) * mix(${w.v3}(1.0), ${w.v3}(1.2, 1.15, 1.04), phGrit * 0.6);
  }`
  const main = `
{
  ${wgsl ? 'let phTurn = mat2x2f(0.5, 0.375, -0.375, 0.5);' : 'mat2 phTurn = mat2(0.5, 0.375, -0.375, 0.5);'}
  ${wgsl ? 'let phBack = mat2x2f(0.8, -0.6, 0.6, 0.8);' : 'mat2 phBack = mat2(0.8, -0.6, 0.6, 0.8);'}
  ${val('f', 'phDriftA', `phNoise(${w.world}.xz * 0.31)`)}
  ${val('f', 'phDriftB', `phNoise(${w.world}.xz * 0.043)`)}
  ${val('f', 'phMix', 'smoothstep(0.38, 0.62, phDriftA * 0.7 + phDriftB * 0.3)')}
  ${Array.from({ length: layers }, (_v, i) => read(i)).join('\n')}
  ${layers > 1 ? splat : single}
  ${road ? lanes : ''}
  phRatio = phRatio * (1.0 + (phDriftB * 0.65 + phDriftA * 0.35 - 0.5) * ${w.u}phLook.x) * mix(1.0, phDetail.z, 0.85);
  ${wgsl ? 'baseColor = vec4f(baseColor.rgb * phRatio, baseColor.a);' : 'baseColor.rgb *= phRatio;'}
  ${val('f', 'phChip', `smoothstep(1.02 - ${w.u}phLook.y * 0.62, 1.1 - ${w.u}phLook.y * 0.62, phNoise(${w.puv}.xy * 13.0) * 0.5 + phNoise(${w.puv}.xy * 37.0) * 0.35 + phDriftA * 0.3)`)}
  ${wgsl ? 'baseColor = vec4f(mix(baseColor.rgb, vec3f(0.37, 0.37, 0.365), phChip * uniforms.phLook.z), baseColor.a);' : 'baseColor.rgb = mix(baseColor.rgb, vec3(0.37, 0.37, 0.365), phChip * phLook.z);'}
  normalW = normalize(normalW + ${w.v3}(phDetail.x, 0.0, phDetail.y));
}
`
  return { defs, main }
}

export class SurfacePlugin extends MaterialPluginBase {
  constructor(material: StandardMaterial, private readonly layers: readonly { set: PhotoSet; look: SurfaceLook }[], private readonly drift: number) {
    super(material, 'PhotoSurface', 205, { PHOTO_SURFACE: false }, false)
    // Its shader depends on `layers`, which is only set once the base class is built: join the material now, not in there.
    this.registerForExtraEvents = true
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }

  override getClassName(): string { return 'SurfacePlugin' }
  override isCompatible(): boolean { return true }
  override prepareDefines(defines: Record<string, unknown>): void { defines.PHOTO_SURFACE = true }
  override getAttributes(attributes: string[]): void {
    attributes.push(PUV)
    if (this.layers.length > 1) attributes.push(SPLAT)
  }
  override getSamplers(samplers: string[]): void { this.layers.forEach((_l, i) => samplers.push(`phA${i}Sampler`, `phD${i}Sampler`)) }
  override isReadyForSubMesh(): boolean { return this.layers.every((l) => l.set.albedo.isReady() && l.set.detail.isReady()) }

  override getUniforms(language?: ShaderLanguage): { ubo: { name: string; size: number; type: string }[]; fragment?: string } {
    const ubo = [{ name: 'phLook', size: 4, type: 'vec4' }]
    this.layers.forEach((_l, i) => ubo.push({ name: `phScale${i}`, size: 4, type: 'vec4' }, { name: `phMean${i}`, size: 4, type: 'vec4' }))
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: ubo.map((u) => `uniform vec4 ${u.name};`).join('\n') }
  }

  /** `hardBind` runs even for frozen materials, so a scan that arrives late reaches them. */
  override hardBindForSubMesh(ubo: UniformBuffer): void {
    const worn = this.layers[0].look.worn ?? 0
    ubo.updateFloat4('phLook', this.drift, worn, worn ? 0.85 : 0, 0)
    this.layers.forEach(({ set, look }, i) => {
      ubo.updateFloat4(`phScale${i}`, 1 / (look.repeat ?? repeatOf(set.metres)), look.bump, look.contrast, 0)
      ubo.updateFloat4(`phMean${i}`, set.average[0], set.average[1], set.average[2], 1)
      ubo.setTexture(`phA${i}Sampler`, set.albedo)
      ubo.setTexture(`phD${i}Sampler`, set.detail)
    })
  }

  override hasTexture(texture: BaseTexture): boolean { return this.layers.some((l) => l.set.albedo === texture || l.set.detail === texture) }
  override getActiveTextures(list: BaseTexture[]): void { for (const l of this.layers) list.push(l.set.albedo, l.set.detail) }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): Record<string, string> {
    const wgsl = language === ShaderLanguage.WGSL
    const many = this.layers.length > 1
    if (shaderType === 'vertex') {
      return wgsl
        ? { CUSTOM_VERTEX_DEFINITIONS: `attribute puv: vec4f;\nvarying vPuv: vec4f;\n${many ? 'attribute splat: vec4f;\nvarying vSplat: vec4f;' : ''}`, CUSTOM_VERTEX_MAIN_END: `vertexOutputs.vPuv = vertexInputs.puv;\n${many ? 'vertexOutputs.vSplat = vertexInputs.splat;' : ''}` }
        : { CUSTOM_VERTEX_DEFINITIONS: `attribute vec4 puv;\nvarying vec4 vPuv;\n${many ? 'attribute vec4 splat;\nvarying vec4 vSplat;' : ''}`, CUSTOM_VERTEX_MAIN_END: `vPuv = puv;\n${many ? 'vSplat = splat;' : ''}` }
    }
    const { defs, main } = code(wgsl ? WGSL : GLSL, this.layers.length, !!this.layers[0].look.road)
    return { CUSTOM_FRAGMENT_DEFINITIONS: defs, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: main }
  }
}
