/**
 * Window glass for the town. Each pane shows a room behind it, worked out for every pixel from where the eye looks in
 * (walls, floor, ceiling and furniture against the back wall), so it shifts as you walk past; a pale pane is a drawn
 * curtain. In front of that lies the reflection: the sky from the town's cube, broken by the trees and roofs across the
 * street, which move against each other as real ones do. After dark a lit window shows the same room by lamplight.
 *
 * The rooms are made up; nothing is known about what is behind the real windows. For the PBR materials of flat panes.
 */
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import { glslOf } from './ShaderWords'

/** Daylight on the street, 1 at noon to 0 at night: how bright rooms and the reflected far side of the street are. */
export const streetLight = { day: 1 }

const DEFS = `
fn wgHash(p: vec2f) -> f32 { var q: vec3f = fract(vec3f(p.x, p.y, p.x) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }
fn wgNoise(p: vec2f) -> f32 {
  let i: vec2f = floor(p); let f: vec2f = fract(p); let s: vec2f = f * f * (3.0 - 2.0 * f);
  return mix(mix(wgHash(i), wgHash(i + vec2f(1.0, 0.0)), s.x), mix(wgHash(i + vec2f(0.0, 1.0)), wgHash(i + vec2f(1.0, 1.0)), s.x), s.y);
}
fn wgRoom(pane: vec2f, seed: f32, dir: vec3f, n: vec3f, along: vec3f, wide: f32) -> vec3f {
  let id: f32 = floor(pane.x / wide);
  let h1: f32 = wgHash(vec2f(id, seed)); let h2: f32 = wgHash(vec2f(id + 41.0, seed)); let h3: f32 = wgHash(vec2f(id, seed + 17.0));
  let high: f32 = mix(2.6, 3.3, step(6.0, wide));
  let deep: f32 = wide * (0.7 + 0.5 * h1);
  let inward: f32 = max(-dot(dir, n), 0.04);
  let du: f32 = dot(dir, along);
  let at: f32 = pane.x - id * wide;
  let up: f32 = pane.y - high * floor(pane.y / high);
  let tBack: f32 = deep / inward;
  let tSide: f32 = mix(at, wide - at, step(0.0, du)) / max(abs(du), 0.0001);
  let tLevel: f32 = mix(up, high - up, step(0.0, dir.y)) / max(abs(dir.y), 0.0001);
  let t: f32 = min(tBack, min(tSide, tLevel));
  let back: f32 = step(tBack, t + 0.0001);
  let level: f32 = step(tLevel, t + 0.0001) * (1.0 - back);
  let paint: vec3f = mix(mix(vec3f(0.62, 0.56, 0.46), vec3f(0.5, 0.53, 0.52), step(0.45, h2)), vec3f(0.56, 0.42, 0.33), step(0.8, h2));
  var room: vec3f = paint * mix(0.72, 1.0, back);
  room = mix(room, mix(vec3f(0.2, 0.13, 0.08), vec3f(0.72, 0.71, 0.68), step(0.0, dir.y)), level);
  let uh: f32 = at + du * t;
  let yh: f32 = up + dir.y * t;
  let slot: f32 = mix(0.85, 1.3, step(6.0, wide));
  let piece: f32 = floor(uh / slot + h3);
  let tall: f32 = wgHash(vec2f(piece + id * 7.0, seed + 3.0));
  let soft: f32 = clamp(fwidth(yh) * 1.5, 0.01, 0.5);
  let top: f32 = 0.5 + 1.5 * tall * tall;
  let furniture: f32 = back * (1.0 - smoothstep(top - soft, top + soft, yh)) * step(0.25, tall);
  let shelf: f32 = 0.55 + 0.45 * step(0.2, fract(yh / 0.36)) * wgHash(vec2f(floor(uh / 0.14), floor(yh / 0.36) + seed));
  room = mix(room, (vec3f(0.17, 0.12, 0.09) + vec3f(0.3, 0.26, 0.24) * wgHash(vec2f(piece, id))) * mix(1.0, shelf, step(6.0, wide)), furniture);
  let frame: f32 = back * step(0.55, h3) * (1.0 - smoothstep(0.32, 0.34 + soft, abs(uh - wide * 0.5))) * (1.0 - smoothstep(0.2, 0.22 + soft, abs(yh - 1.7)));
  room = mix(room, vec3f(0.3, 0.36, 0.4), frame * 0.8);
  return room / (1.0 + 0.09 * t * t);
}
`

/** Runs before lighting: rooms are not lit by the street's sun, curtains hang in soft folds a little behind the glass. */
const PANE = `
let wgN: vec3f = normalize(normalW + vec3f(0.0, 0.0001, 0.0));
let wgSight: vec3f = -viewDirectionW;
let wgTurn: f32 = floor(atan2(wgN.x, wgN.z) / 0.2618 + 0.5) * 0.2618;
let wgSeed: f32 = floor(dot(fragmentInputs.vPositionW, vec3f(sin(wgTurn), 0.0, cos(wgTurn))) * 0.31) + wgTurn;
let wgSide: vec3f = normalize(vec3f(wgN.z, 0.0001, -wgN.x));
let wgSame: f32 = dot(dpdx(fragmentInputs.vPositionW), wgSide) * dpdx(fragmentInputs.vPane.x) + dot(dpdy(fragmentInputs.vPositionW), wgSide) * dpdy(fragmentInputs.vPane.x);
let wgAcross: f32 = fragmentInputs.vPane.x;
let wgCurtain: f32 = smoothstep(0.09, 0.2, dot(surfaceAlbedo, vec3f(0.333)));
let wgFold: f32 = 0.86 + 0.14 * sin(wgAcross * 46.0) * clamp(1.0 - fwidth(wgAcross) * 22.0, 0.0, 1.0);
let wgInside: vec3f = wgRoom(fragmentInputs.vPane, wgSeed, wgSight, wgN, wgSide * (step(0.0, wgSame) * 2.0 - 1.0), uniforms.wgLight.z);
surfaceAlbedo = surfaceAlbedo * wgCurtain * wgFold * 0.62 + vec3f(0.004);
let wgWave: vec2f = vec2f(wgNoise(fragmentInputs.vPositionW.xy * 1.7 + fragmentInputs.vPositionW.zz), wgNoise(fragmentInputs.vPositionW.yz * 1.3 + fragmentInputs.vPositionW.xx * 0.9)) - 0.5;
normalW = normalize(normalW + vec3f(wgWave.x * abs(wgN.z), wgWave.y, wgWave.x * abs(wgN.x)) * 0.022);
`

const REFLECTED = `
let wgBounce: vec3f = reflect(wgSight, normalW);
let wgFlat: f32 = max(length(wgBounce.xz), 0.001);
let wgFar: vec2f = fragmentInputs.vPositionW.xz + wgBounce.xz / wgFlat * 24.0;
let wgUp: f32 = 1.6 + 24.0 * wgBounce.y / wgFlat;
let wgSkyline: f32 = 1.8 + 5.5 * wgNoise(wgFar * 0.13) + 1.6 * wgNoise(wgFar * 0.7);
let wgHides: f32 = 1.0 - smoothstep(wgSkyline - 0.5, wgSkyline + 0.5, wgUp);
let wgLeaf: vec3f = mix(mix(vec3f(0.1, 0.13, 0.05), vec3f(0.34, 0.15, 0.05), smoothstep(0.45, 0.6, wgNoise(wgFar * 0.09 + 31.0))), vec3f(0.26, 0.25, 0.23), smoothstep(0.62, 0.66, wgNoise(wgFar * 0.11 + 7.0)));
let wgStreet: vec3f = mix(vec3f(0.2, 0.2, 0.19), wgLeaf * (0.5 + wgNoise(vec2f(wgFar.x + wgFar.y, wgUp) * 1.4)), smoothstep(0.0, 0.7, wgUp));
finalRadianceScaled = mix(finalRadianceScaled, wgStreet * colorSpecularEnvironmentReflectance * uniforms.wgLight.x * 3.4, wgHides);
`

const INSIDE = `
finalEmissive = finalEmissive * wgInside * 2.3 * (1.0 - wgCurtain * 0.35) + wgInside * (1.0 - wgCurtain) * uniforms.wgLight.y;
`

const wrap = (body: string) => `#ifdef WINDOW_GLASS\n${body}\n#endif\n`
const FINAL = wrap(`#ifdef REFLECTION\n${REFLECTED}\n#endif\n${INSIDE}`)

export class WindowGlass extends MaterialPluginBase {
  /** `wide`: metres across the rooms behind these panes. */
  constructor(target: PBRMaterial, private readonly wide: number) {
    super(target, 'WindowGlass', 207, { WINDOW_GLASS: false }, false)
    this.registerForExtraEvents = true
    this._pluginManager._addPlugin(this)
    this._enable(true)
  }

  override getClassName(): string { return 'WindowGlass' }
  override isCompatible(): boolean { return true }
  override getAttributes(attributes: string[]): void {
    if (!attributes.includes('uv')) attributes.push('uv')
  }

  override prepareDefines(defines: Record<string, unknown>): void { defines.WINDOW_GLASS = true }

  override getUniforms(language?: ShaderLanguage): { ubo: { name: string; size: number; type: string }[]; fragment?: string } {
    const ubo = [{ name: 'wgLight', size: 4, type: 'vec4' }]
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: wrap('uniform vec4 wgLight;') }
  }

  override hardBindForSubMesh(ubo: UniformBuffer): void {
    const { day } = streetLight
    ubo.updateFloat4('wgLight', 0.012 + day, 0.001 + 0.42 * day, this.wide, 0)
  }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): Record<string, string> | null {
    const wgsl = language === ShaderLanguage.WGSL
    if (shaderType === 'vertex') return wgsl
      ? { CUSTOM_VERTEX_DEFINITIONS: 'attribute uv: vec2f;\nvarying vPane: vec2f;', CUSTOM_VERTEX_MAIN_END: 'vertexOutputs.vPane = vertexInputs.uv;' }
      : { CUSTOM_VERTEX_DEFINITIONS: 'attribute vec2 uv;\nvarying vec2 vPane;', CUSTOM_VERTEX_MAIN_END: 'vPane = uv;' }
    const say = wgsl ? (code: string) => code : glslOf
    const pane = wgsl ? 'varying vPane: vec2f;\n' : 'varying vec2 vPane;\n'
    return { CUSTOM_FRAGMENT_DEFINITIONS: pane + say(wrap(DEFS)), CUSTOM_FRAGMENT_UPDATE_ALPHA: say(wrap(PANE)), CUSTOM_FRAGMENT_BEFORE_FINALCOLORCOMPOSITION: say(FINAL) }
  }
}
