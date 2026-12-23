/**
 * How surfaces take light in the standalone lake country. `LakeShading` attaches one plugin to every standard material in the scene, and
 * the foliage and water shaders use the same functions, so everything is lit alike: in linear light, by the sun or moon (with its shadow),
 * by a light box measured from the scanned sky (`scripts/rackreel/sky.mjs`) and by the sunlit ground below. Paint, metal and glass also
 * carry a faint picture of the sky and the treeline from a cube drawn once per change of light.
 *
 * Host worlds (Life Sim, Tello, Truck Simulator) never create one, and keep the plain standard materials.
 */
import type { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import { Vector4 } from '@babylonjs/core/Maths/math.vector'
import type { Scene } from '@babylonjs/core/scene'

type Rgb = readonly [number, number, number]

/** Light reaching a surface that faces each way: up, down, toward the sun's side of the sky, away from it, and across. */
interface LightBox { up: Rgb; down: Rgb; sun: Rgb; away: Rgb; side: Rgb }

const DAY: LightBox = { up: [0.62, 0.68, 0.85], down: [0.25, 0.215, 0.145], sun: [0.52, 0.56, 0.68], away: [0.31, 0.325, 0.385], side: [0.37, 0.39, 0.465] }
const DUSK: LightBox = { up: [0.2, 0.2, 0.28], down: [0.06, 0.048, 0.036], sun: [0.34, 0.22, 0.15], away: [0.09, 0.095, 0.14], side: [0.13, 0.115, 0.14] }
const NIGHT: LightBox = { up: [0.03, 0.04, 0.072], down: [0.006, 0.008, 0.013], sun: [0.018, 0.025, 0.046], away: [0.014, 0.019, 0.036], side: [0.016, 0.022, 0.041] }
const FACES = ['up', 'down', 'sun', 'away', 'side'] as const

/** How one kind of surface returns light. The owner's gloss rule: cloth, skin, wood, stone and ground have none, paint and metal about 15 % of the usual. */
export interface Finish {
  /** 0 for everything but bare metal. */
  metal: number
  /** 0 mirror .. 1 matt: which mip of the sky cube is read. */
  rough: number
  /** Strength of the sky's picture in it, 0 for none. */
  shine: number
  /** Skin only: how far light bleeds round into the shade. */
  skin: number
}

const MATT: Finish = { metal: 0, rough: 1, shine: 0, skin: 0 }
const FINISHES: readonly [RegExp, Finish][] = [
  [/^rr-(utv|quad|boat|bowboat|gloss|camp-gear)$/, { metal: 0, rough: 0.34, shine: 0.3, skin: 0 }],
  [/^rr-surf-(coat|flake)$/, { metal: 0, rough: 0.2, shine: 0.34, skin: 0 }],
  [/^rr-surf-(plastic|vinyl)$/, { metal: 0, rough: 0.62, shine: 0.16, skin: 0 }],
  [/^rr-surf-metal$/, { metal: 0.6, rough: 0.36, shine: 0.8, skin: 0 }],
  [/^rr-surf-mirror$/, { metal: 0.75, rough: 0, shine: 0.95, skin: 0 }],
  [/^rr-surf-(glass|tint|lens|lamp|headlamp|screen)$/, { metal: 0, rough: 0.04, shine: 0.9, skin: 0 }],
  [/^rr-boat-metal$|sight-metal|seam-finish/, { metal: 0.45, rough: 0.5, shine: 0.32, skin: 0 }],
  [/^rr-eye-/, { metal: 0, rough: 0.12, shine: 0.3, skin: 0 }],
  [/^rr-glasses-/, { metal: 0, rough: 0.25, shine: 0.25, skin: 0 }],
  [/^rr-fish-/, { metal: 0, rough: 0.3, shine: 0.36, skin: 0 }],
  [/^rr-(hunter-(head|base)|head|wildman)/, { metal: 0, rough: 1, shine: 0, skin: 0.5 }],
]

export const finishFor = (name: string): Finish => FINISHES.find(([match]) => match.test(name))?.[1] ?? MATT

/** GLSL and WGSL: light from the box on a surface facing `n`. `axis.xy` is the unit direction of the sun over the ground. */
export const LAKE_BOX_GLSL = /* glsl */ `
vec3 lakeBox(vec3 n, vec4 axis, vec3 up, vec3 down, vec3 toSun, vec3 away, vec3 side) {
  float s = dot(n.xz, axis.xy);
  float t = dot(n.xz, vec2(-axis.y, axis.x));
  return n.y * n.y * (n.y > 0.0 ? up : down) + s * s * (s > 0.0 ? toSun : away) + t * t * side;
}
`
export const LAKE_BOX_WGSL = /* wgsl */ `
fn lakeBox(n: vec3f, axis: vec4f, up: vec3f, down: vec3f, toSun: vec3f, away: vec3f, side: vec3f) -> vec3f {
  let s = dot(n.xz, axis.xy);
  let t = dot(n.xz, vec2f(-axis.y, axis.x));
  return n.y * n.y * select(down, up, n.y > 0.0) + s * s * select(away, toSun, s > 0.0) + t * t * side;
}
`

/** The light box as uniforms, shared by reference with the foliage and water materials. */
export class LakeLight {
  readonly axis = new Vector4(1, 0, 5, 0)
  readonly up = new Vector4()
  readonly down = new Vector4()
  readonly sun = new Vector4()
  readonly away = new Vector4()
  readonly side = new Vector4()

  constructor() { this.set(0, 0, 1, 0) }

  /** `night` and `glow` as in `SkyState`; (x, z) points toward the sun or, after dark, the moon. */
  set(night: number, glow: number, x: number, z: number): void {
    const l = Math.hypot(x, z) || 1
    this.axis.x = x / l
    this.axis.y = z / l
    for (const face of FACES) {
      const mix = (k: 0 | 1 | 2) => {
        const day = DAY[face][k] + (DUSK[face][k] - DAY[face][k]) * glow
        return day + (NIGHT[face][k] - day) * night
      }
      this[face].set(mix(0), mix(1), mix(2), 0)
    }
  }
}

const UNIFORMS = ['lakeAxis', 'lakeUp', 'lakeDown', 'lakeSun', 'lakeAway', 'lakeSide', 'lakeFinish'] as const

const GLSL_DEFS = `
#ifdef LAKESHADE
${LAKE_BOX_GLSL}
#ifdef LAKESHINE
uniform samplerCube lakeCube;
#endif
#endif
`
const WGSL_DEFS = `
#ifdef LAKESHADE
${LAKE_BOX_WGSL}
#ifdef LAKESHINE
var lakeCubeSampler: sampler;
var lakeCube: texture_cube<f32>;
#endif
#endif
`
const GLSL_MAIN = `
#ifdef LAKESHADE
{
  vec3 lakeAlbedo = pow(max(baseColor.rgb * diffuseColor, vec3(0.0)), vec3(2.2));
#ifdef LAKEDUST
  lakeAlbedo += 0.02 * (1.0 - clamp(lakeAlbedo * 6.0, vec3(0.0), vec3(1.0)));
#endif
#ifdef SCANGROUND
  vec3 lakeOcclusion = vec3(baseAmbientColor.r);
#else
  vec3 lakeOcclusion = baseAmbientColor;
#endif
  vec3 lakeFill = lakeBox(normalW, lakeAxis, lakeUp.rgb, lakeDown.rgb, lakeSun.rgb, lakeAway.rgb, lakeSide.rgb);
#ifdef LAKESKIN
  lakeFill += vec3(0.32, 0.075, 0.035) * lakeFinish.w * diffuseBase * (1.0 - clamp(diffuseBase.r * 0.5, 0.0, 1.0));
#endif
  vec3 lakeLit = lakeAlbedo * (1.0 - lakeFinish.x) * (diffuseBase * mix(vec3(1.0), lakeOcclusion, 0.4) + lakeFill * lakeOcclusion);
#ifdef LAKESHINE
  float lakeGrazing = pow(1.0 - clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0), 5.0);
  vec3 lakeMirror = textureLod(lakeCube, reflect(-viewDirectionW, normalW), lakeFinish.y * lakeAxis.z).rgb;
  vec3 lakeF0 = mix(vec3(0.06), lakeAlbedo, lakeFinish.x);
#ifdef LAKEGLASS
  float lakeSheen = (0.05 + 0.95 * lakeGrazing) * lakeFinish.z;
  lakeLit = (lakeLit * color.a + lakeMirror * lakeSheen) / (color.a + lakeSheen);
  color.a = min(1.0, color.a + lakeSheen);
#else
  lakeLit += lakeMirror * (lakeF0 + (1.0 - lakeF0) * lakeGrazing) * lakeFinish.z;
#endif
#endif
  lakeLit += finalSpecular + pow(max(emissiveColor * baseColor.rgb, vec3(0.0)), vec3(2.2));
  color.rgb = pow(max(lakeLit, vec3(0.0)), vec3(1.0 / 2.2));
}
#endif
`
const WGSL_MAIN = `
#ifdef LAKESHADE
{
  var lakeAlbedo = pow(max(baseColor.rgb * diffuseColor, vec3f(0.0)), vec3f(2.2));
#ifdef LAKEDUST
  lakeAlbedo += 0.02 * (1.0 - clamp(lakeAlbedo * 6.0, vec3f(0.0), vec3f(1.0)));
#endif
#ifdef SCANGROUND
  let lakeOcclusion = vec3f(baseAmbientColor.r);
#else
  let lakeOcclusion = baseAmbientColor;
#endif
  var lakeFill = lakeBox(normalW, uniforms.lakeAxis, uniforms.lakeUp.rgb, uniforms.lakeDown.rgb, uniforms.lakeSun.rgb, uniforms.lakeAway.rgb, uniforms.lakeSide.rgb);
#ifdef LAKESKIN
  lakeFill += vec3f(0.32, 0.075, 0.035) * uniforms.lakeFinish.w * diffuseBase * (1.0 - clamp(diffuseBase.r * 0.5, 0.0, 1.0));
#endif
  var lakeLit = lakeAlbedo * (1.0 - uniforms.lakeFinish.x) * (diffuseBase * mix(vec3f(1.0), lakeOcclusion, 0.4) + lakeFill * lakeOcclusion);
#ifdef LAKESHINE
  let lakeGrazing = pow(1.0 - clamp(abs(dot(normalW, viewDirectionW)), 0.0, 1.0), 5.0);
  let lakeMirror = textureSampleLevel(lakeCube, lakeCubeSampler, reflect(-viewDirectionW, normalW), uniforms.lakeFinish.y * uniforms.lakeAxis.z).rgb;
  let lakeF0 = mix(vec3f(0.06), lakeAlbedo, uniforms.lakeFinish.x);
  var lakeClear = color.a;
#ifdef LAKEGLASS
  let lakeSheen = (0.05 + 0.95 * lakeGrazing) * uniforms.lakeFinish.z;
  lakeLit = (lakeLit * lakeClear + lakeMirror * lakeSheen) / (lakeClear + lakeSheen);
  lakeClear = min(1.0, lakeClear + lakeSheen);
#else
  lakeLit += lakeMirror * (lakeF0 + (1.0 - lakeF0) * lakeGrazing) * uniforms.lakeFinish.z;
#endif
  color.a = lakeClear;
#endif
  lakeLit += finalSpecular + pow(max(emissiveColor * baseColor.rgb, vec3f(0.0)), vec3f(2.2));
  color = vec4f(pow(max(lakeLit, vec3f(0.0)), vec3f(1.0 / 2.2)), color.a);
}
#endif
`

class LakePlugin extends MaterialPluginBase {
  private readonly surface: Vector4

  constructor(material: Material, private readonly light: LakeLight, private readonly cube: () => BaseTexture | null, private readonly finish: Finish) {
    super(material, 'LakeShading', 300, { LAKESHADE: false, LAKESHINE: false, LAKESKIN: false, LAKEDUST: false, LAKEGLASS: false })
    this.surface = new Vector4(finish.metal, finish.rough, finish.shine, finish.skin)
    this._enable(true)
  }

  override getClassName() { return 'LakePlugin' }
  override isCompatible() { return true }
  private get lit() { return !(this._material as StandardMaterial).disableLighting }
  private get shines() { return this.finish.shine > 0 && this.cube() !== null }

  override prepareDefines(defines: Record<string, unknown>) {
    defines.LAKESHADE = this.lit
    defines.LAKESHINE = this.lit && this.shines
    defines.LAKEGLASS = this.lit && this._material.name === 'rr-surf-glass' || this.lit && this._material.name === 'rr-surf-tint'
    defines.LAKESKIN = this.lit && this.finish.skin > 0
    // Nothing outdoors is darker than about two percent, however black its paint; only pupils are.
    defines.LAKEDUST = this.lit && !this._material.name.startsWith('rr-eye-')
  }

  override getSamplers(samplers: string[]) { samplers.push('lakeCube') }

  override getUniforms(language?: ShaderLanguage) {
    const ubo = UNIFORMS.map((name) => ({ name, size: 4, type: 'vec4' }))
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: `#ifdef LAKESHADE\n${UNIFORMS.map((n) => `uniform vec4 ${n};`).join('\n')}\n#endif` }
  }

  override bindForSubMesh(ubo: UniformBuffer) {
    const l = this.light
    const values = [l.axis, l.up, l.down, l.sun, l.away, l.side, this.surface]
    for (let i = 0; i < UNIFORMS.length; i++) ubo.updateFloat4(UNIFORMS[i], values[i].x, values[i].y, values[i].z, values[i].w)
    if (this.shines) ubo.setTexture('lakeCube', this.cube()!)
  }

  override getActiveTextures(list: BaseTexture[]) { if (this.shines) list.push(this.cube()!) }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): { [point: string]: string } | null {
    if (shaderType !== 'fragment') return null
    return language === ShaderLanguage.WGSL
      ? { CUSTOM_FRAGMENT_DEFINITIONS: WGSL_DEFS, CUSTOM_FRAGMENT_BEFORE_FOG: WGSL_MAIN }
      : { CUSTOM_FRAGMENT_DEFINITIONS: GLSL_DEFS, CUSTOM_FRAGMENT_BEFORE_FOG: GLSL_MAIN }
  }
}

const REFREEZE_FRAMES = 3

export class LakeShading {
  readonly light = new LakeLight()
  private cube: BaseTexture | null = null
  private night = Number.NaN
  private glow = Number.NaN

  constructor(private readonly scene: Scene) {
    for (const material of scene.materials) this.attach(material)
    // A material is announced from inside its constructor, before its maker has set it up.
    scene.onNewMaterialAddedObservable.add((material) => queueMicrotask(() => this.attach(material)))
  }

  /** The sky and treeline that paint and metal mirror. */
  setCube(cube: BaseTexture): void {
    this.cube = cube
    this.rebind()
  }

  setSky(night: number, glow: number, x: number, z: number): void {
    if (Math.abs(night - this.night) < 0.01 && Math.abs(glow - this.glow) < 0.01) return
    this.night = night
    this.glow = glow
    this.light.set(night, glow, x, z)
    this.rebind()
  }

  private attach(material: Material): void {
    if (!(material instanceof StandardMaterial) || material.pluginManager?.getPlugin('LakeShading')) return
    const frozen = material.isFrozen
    if (frozen) material.unfreeze()
    new LakePlugin(material, this.light, () => this.cube, finishFor(material.name))
    if (frozen) material.freeze()
  }

  /** Frozen materials keep the values they were frozen with: thaw them for a few frames so the new light reaches them. */
  private rebind(): void {
    const { scene } = this
    const thawed = scene.materials.filter((m) => m.isFrozen)
    for (const m of thawed) m.unfreeze()
    let frames = 0
    const observer = scene.onAfterRenderObservable.add(() => {
      if (++frames < REFREEZE_FRAMES) return
      scene.onAfterRenderObservable.remove(observer)
      for (const m of thawed) if (scene.materials.includes(m)) m.freeze()
    })
  }
}
