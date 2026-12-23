/**
 * What people are made of, as one plugin on standard materials. Cloth is a tint times a printed pattern times a scanned weave, creased by
 * the garment's own sewn folds. Skin takes its pores from the skin picture and grows stubble and cropped hair where the vertices say so.
 * Fuzz is short hair in shells: a beard or a buzz cut drawn as layers of cut strands. `LakeShading` lights all three.
 *
 * Each vertex carries `personAt`: texture coordinates, then for skin how much beard and scalp it has, and for fuzz its layer (0 root, 1
 * tip) and how thickly it grows.
 */
import type { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import type { BaseTexture } from '@babylonjs/core/Materials/Textures/baseTexture'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'

export const PERSON_KIND = 'personAt'
export type SurfaceKind = 'cloth' | 'skin' | 'fuzz'

export interface SurfaceLook {
  kind: SurfaceKind
  /** The skin picture, or the garment's folds (red and green normal, blue shade with 0.6 as plain). */
  map: BaseTexture | null
  weave?: BaseTexture | null
  print?: BaseTexture | null
  /** Cloth dye or hair colour, 0..1 as on screen. */
  tint: readonly [number, number, number]
  /** Repeats of the weave and the print over the whole texture square; for skin and fuzz, strands across it. */
  weaveRepeat: number
  printRepeat?: number
  /** How deep folds and weave are; for skin, how deep the pores. */
  depth: number
  /** How dark the skin's beard shadow and scalp are, 0..1. */
  shadow?: readonly [number, number]
}

const NOISE_GLSL = 'float pHash(vec2 p) { vec3 q = fract(vec3(p.xyx) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }'
const NOISE_WGSL = 'fn pHash(p: vec2f) -> f32 { var q = fract(vec3f(p.x, p.y, p.x) * 0.1031); q += dot(q, q.yzx + 33.33); return fract((q.x + q.y) * q.z); }'

const GLSL_DEFS = `
#ifdef PERSONSURFACE
varying vec4 vPersonAt;
#ifdef PERSONMAP
uniform sampler2D personMap;
#endif
#ifdef PERSONWEAVE
uniform sampler2D personWeave;
#endif
#ifdef PERSONPRINT
uniform sampler2D personPrint;
#endif
${NOISE_GLSL}
#endif
`
const GLSL_MAIN = `
#ifdef PERSONSURFACE
{
  vec2 pUv = vPersonAt.xy;
  vec3 pDx = dFdx(vPositionW), pDy = dFdy(vPositionW);
  vec2 pUx = dFdx(pUv), pUy = dFdy(pUv);
  float pDet = pUx.x * pUy.y - pUx.y * pUy.x;
  float pSide = pDet < 0.0 ? -1.0 : 1.0;
  vec3 pT = normalize((pDx * pUy.y - pDy * pUx.y) * pSide + vec3(1e-9));
  vec3 pB = normalize((pDy * pUx.x - pDx * pUy.x) * pSide + vec3(1e-9));
  vec2 pBump = vec2(0.0);
#ifdef PERSONCLOTH
  vec3 pCloth = personTint.rgb;
#ifdef PERSONPRINT
  pCloth *= texture2D(personPrint, pUv * personScale.y).rgb;
#endif
#ifdef PERSONWEAVE
  vec3 pWeave = texture2D(personWeave, pUv * personScale.x).rgb;
  pCloth *= clamp(pWeave.r * 2.0, 0.0, 1.7);
  pBump += (pWeave.gb * 2.0 - 1.0) * vec2(1.0, -1.0) * 0.7;
#endif
#ifdef PERSONMAP
  vec3 pFold = texture2D(personMap, pUv).rgb;
  pCloth *= clamp(pFold.b / 0.6, 0.0, 1.35);
  pBump += (pFold.rg * 2.0 - 1.0) * vec2(1.0, -1.0) * 1.25;
#endif
  baseColor.rgb = pCloth;
#endif
#ifdef PERSONSKIN
  vec3 pSkin = vec3(0.7, 0.52, 0.42);
#ifdef PERSONMAP
  pSkin = texture2D(personMap, pUv).rgb;
  vec2 pStep = 1.3 / vec2(textureSize(personMap, 0));
  float pHere = dot(pSkin, vec3(0.35, 0.55, 0.1));
  pBump = vec2(pHere - dot(texture2D(personMap, pUv + vec2(pStep.x, 0.0)).rgb, vec3(0.35, 0.55, 0.1)), pHere - dot(texture2D(personMap, pUv + vec2(0.0, pStep.y)).rgb, vec3(0.35, 0.55, 0.1))) * 5.0;
#endif
  vec2 pCell = floor(pUv * personScale.x);
  float pDot = smoothstep(0.55, 0.15, length(fract(pUv * personScale.x) - 0.3 - 0.4 * vec2(pHash(pCell), pHash(pCell + 7.0))));
  float pFar = clamp(fwidth(pUv.x * personScale.x) * 0.9, 0.0, 1.0);
  float pGrow = max(vPersonAt.z * personScale.z, vPersonAt.w * personScale.w);
  pSkin = mix(pSkin, mix(pSkin * 0.62, personTint.rgb, 0.45), clamp(pGrow * mix(0.22 + 0.78 * pDot, 0.45, pFar), 0.0, 1.0));
  baseColor.rgb = pSkin * vec3(0.92, 0.87, 0.84);
#endif
#ifdef PERSONFUZZ
  vec2 pAt = pUv * personScale.x;
  vec2 pCell = floor(pAt);
  float pSeed = pHash(pCell);
  float pTall = vPersonAt.w * (0.55 + 0.45 * pSeed);
  float pLayer = vPersonAt.z;
  float pReach = length(fract(pAt) - 0.5 - 0.22 * (vec2(pHash(pCell + 3.0), pHash(pCell + 5.0)) - 0.5));
  if (pTall < 0.05 || pHash(pCell + 17.0) > smoothstep(0.0, 0.75, vPersonAt.w) || pLayer > pTall || pReach > 0.62 * (1.0 - 0.75 * pLayer / pTall)) discard;
  baseColor.rgb = personTint.rgb * (0.62 + 0.75 * pLayer / max(pTall, 0.2)) * (0.8 + 0.4 * pHash(pCell + 11.0));
  normalW = normalize(normalW + (pT * (pHash(pCell + 23.0) - 0.5) + pB * (pHash(pCell + 29.0) - 0.5)) * 0.9);
#endif
  normalW = normalize(normalW + (pT * pBump.x + pB * pBump.y) * personTint.w);
}
#endif
`
const WGSL_DEFS = `
#ifdef PERSONSURFACE
varying vPersonAt: vec4f;
#ifdef PERSONMAP
var personMapSampler: sampler;
var personMap: texture_2d<f32>;
#endif
#ifdef PERSONWEAVE
var personWeaveSampler: sampler;
var personWeave: texture_2d<f32>;
#endif
#ifdef PERSONPRINT
var personPrintSampler: sampler;
var personPrint: texture_2d<f32>;
#endif
${NOISE_WGSL}
#endif
`
const WGSL_MAIN = `
#ifdef PERSONSURFACE
{
  let pUv = fragmentInputs.vPersonAt.xy;
  let pDx = dpdx(fragmentInputs.vPositionW);
  let pDy = dpdy(fragmentInputs.vPositionW);
  let pUx = dpdx(pUv);
  let pUy = dpdy(pUv);
  let pDet = pUx.x * pUy.y - pUx.y * pUy.x;
  let pSide = select(1.0, -1.0, pDet < 0.0);
  let pT = normalize((pDx * pUy.y - pDy * pUx.y) * pSide + vec3f(1e-9));
  let pB = normalize((pDy * pUx.x - pDx * pUy.x) * pSide + vec3f(1e-9));
  var pBump = vec2f(0.0);
#ifdef PERSONCLOTH
  var pCloth = uniforms.personTint.rgb;
#ifdef PERSONPRINT
  pCloth *= textureSampleGrad(personPrint, personPrintSampler, pUv * uniforms.personScale.y, pUx * uniforms.personScale.y, pUy * uniforms.personScale.y).rgb;
#endif
#ifdef PERSONWEAVE
  let pWeave = textureSampleGrad(personWeave, personWeaveSampler, pUv * uniforms.personScale.x, pUx * uniforms.personScale.x, pUy * uniforms.personScale.x).rgb;
  pCloth *= clamp(pWeave.r * 2.0, 0.0, 1.7);
  pBump += (pWeave.gb * 2.0 - 1.0) * vec2f(1.0, -1.0) * 0.7;
#endif
#ifdef PERSONMAP
  let pFold = textureSampleGrad(personMap, personMapSampler, pUv, pUx, pUy).rgb;
  pCloth *= clamp(pFold.b / 0.6, 0.0, 1.35);
  pBump += (pFold.rg * 2.0 - 1.0) * vec2f(1.0, -1.0) * 1.25;
#endif
  baseColor = vec4f(pCloth, baseColor.a);
#endif
#ifdef PERSONSKIN
  var pSkin = vec3f(0.7, 0.52, 0.42);
#ifdef PERSONMAP
  pSkin = textureSampleGrad(personMap, personMapSampler, pUv, pUx, pUy).rgb;
  let pStep = 1.3 / vec2f(textureDimensions(personMap, 0));
  let pHere = dot(pSkin, vec3f(0.35, 0.55, 0.1));
  pBump = vec2f(pHere - dot(textureSampleGrad(personMap, personMapSampler, pUv + vec2f(pStep.x, 0.0), pUx, pUy).rgb, vec3f(0.35, 0.55, 0.1)), pHere - dot(textureSampleGrad(personMap, personMapSampler, pUv + vec2f(0.0, pStep.y), pUx, pUy).rgb, vec3f(0.35, 0.55, 0.1))) * 5.0;
#endif
  let pCell = floor(pUv * uniforms.personScale.x);
  let pDot = 1.0 - smoothstep(0.15, 0.55, length(fract(pUv * uniforms.personScale.x) - 0.3 - 0.4 * vec2f(pHash(pCell), pHash(pCell + 7.0))));
  let pFar = clamp((abs(pUx.x) + abs(pUy.x)) * uniforms.personScale.x * 0.9, 0.0, 1.0);
  let pGrow = max(fragmentInputs.vPersonAt.z * uniforms.personScale.z, fragmentInputs.vPersonAt.w * uniforms.personScale.w);
  pSkin = mix(pSkin, mix(pSkin * 0.62, uniforms.personTint.rgb, 0.45), clamp(pGrow * mix(0.22 + 0.78 * pDot, 0.45, pFar), 0.0, 1.0));
  baseColor = vec4f(pSkin * vec3f(0.92, 0.87, 0.84), baseColor.a);
#endif
#ifdef PERSONFUZZ
  let pAt = pUv * uniforms.personScale.x;
  let pCell = floor(pAt);
  let pSeed = pHash(pCell);
  let pTall = fragmentInputs.vPersonAt.w * (0.55 + 0.45 * pSeed);
  let pLayer = fragmentInputs.vPersonAt.z;
  let pReach = length(fract(pAt) - 0.5 - 0.22 * (vec2f(pHash(pCell + 3.0), pHash(pCell + 5.0)) - 0.5));
  if (pTall < 0.05 || pHash(pCell + 17.0) > smoothstep(0.0, 0.75, fragmentInputs.vPersonAt.w) || pLayer > pTall || pReach > 0.62 * (1.0 - 0.75 * pLayer / pTall)) { discard; }
  baseColor = vec4f(uniforms.personTint.rgb * (0.62 + 0.75 * pLayer / max(pTall, 0.2)) * (0.8 + 0.4 * pHash(pCell + 11.0)), baseColor.a);
  normalW = normalize(normalW + (pT * (pHash(pCell + 23.0) - 0.5) + pB * (pHash(pCell + 29.0) - 0.5)) * 0.9);
#endif
  normalW = normalize(normalW + (pT * pBump.x + pB * pBump.y) * uniforms.personTint.w);
}
#endif
`
const UNIFORMS = ['personTint', 'personScale'] as const

export class PersonSurface extends MaterialPluginBase {
  constructor(material: Material, readonly look: SurfaceLook) {
    super(material, 'PersonSurface', 205, { PERSONSURFACE: false, PERSONCLOTH: false, PERSONSKIN: false, PERSONFUZZ: false, PERSONMAP: false, PERSONWEAVE: false, PERSONPRINT: false })
    this._enable(true)
  }

  override getClassName() { return 'PersonSurface' }
  override isCompatible() { return true }

  override prepareDefines(defines: Record<string, unknown>) {
    const { kind, map, weave, print } = this.look
    defines.PERSONSURFACE = true
    defines.PERSONCLOTH = kind === 'cloth'
    defines.PERSONSKIN = kind === 'skin'
    defines.PERSONFUZZ = kind === 'fuzz'
    defines.PERSONMAP = !!map
    defines.PERSONWEAVE = !!weave
    defines.PERSONPRINT = !!print
  }

  private get textures(): [string, BaseTexture][] {
    const { map, weave, print } = this.look
    return ([['personMap', map], ['personWeave', weave], ['personPrint', print]] as [string, BaseTexture | null | undefined][]).filter((t): t is [string, BaseTexture] => !!t[1])
  }

  override isReadyForSubMesh() { return this.textures.every(([, t]) => t.isReady()) }
  override getSamplers(samplers: string[]) { samplers.push('personMap', 'personWeave', 'personPrint') }
  override getAttributes(attributes: string[]) { attributes.push(PERSON_KIND) }
  override getActiveTextures(list: BaseTexture[]) { for (const [, t] of this.textures) list.push(t) }

  override getUniforms(language?: ShaderLanguage) {
    const ubo = UNIFORMS.map((name) => ({ name, size: 4, type: 'vec4' }))
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, fragment: `#ifdef PERSONSURFACE\n${UNIFORMS.map((n) => `uniform vec4 ${n};`).join('\n')}\n#endif` }
  }

  override bindForSubMesh(ubo: UniformBuffer) {
    const { tint, depth, weaveRepeat, printRepeat, shadow } = this.look
    ubo.updateFloat4('personTint', tint[0], tint[1], tint[2], depth)
    ubo.updateFloat4('personScale', weaveRepeat, printRepeat ?? 1, shadow?.[0] ?? 0, shadow?.[1] ?? 0)
    for (const [name, texture] of this.textures) ubo.setTexture(name, texture)
  }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): { [point: string]: string } | null {
    const wgsl = language === ShaderLanguage.WGSL
    if (shaderType === 'vertex') {
      return wgsl
        ? { CUSTOM_VERTEX_DEFINITIONS: `#ifdef PERSONSURFACE\nattribute ${PERSON_KIND}: vec4f;\nvarying vPersonAt: vec4f;\n#endif`, CUSTOM_VERTEX_MAIN_END: `#ifdef PERSONSURFACE\nvertexOutputs.vPersonAt = vertexInputs.${PERSON_KIND};\n#endif` }
        : { CUSTOM_VERTEX_DEFINITIONS: `#ifdef PERSONSURFACE\nattribute vec4 ${PERSON_KIND};\nvarying vec4 vPersonAt;\n#endif`, CUSTOM_VERTEX_MAIN_END: `#ifdef PERSONSURFACE\nvPersonAt = ${PERSON_KIND};\n#endif` }
    }
    return wgsl
      ? { CUSTOM_FRAGMENT_DEFINITIONS: WGSL_DEFS, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: WGSL_MAIN }
      : { CUSTOM_FRAGMENT_DEFINITIONS: GLSL_DEFS, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: GLSL_MAIN }
  }
}
