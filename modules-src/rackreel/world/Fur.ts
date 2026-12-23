/**
 * Animal coats. `FurSurface` is one plugin on a standard material, in two parts: `skin` (the body itself, with the coat's strands drawn into
 * its picture and shading) and `shell` (thin copies of the body, each a little farther out along the hair, cut to strands). The copies are
 * thin instances of the skinned mesh carrying their layer, so a coat costs no extra geometry. `LakeShading` lights both.
 *
 * Strands are drawn out along the way the hair lies, and found from the body's own resting shape, not its texture coordinates, so they have no seams and stay put as it moves.
 */
import '@babylonjs/core/Meshes/thinInstanceMesh'
import type { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import type { UniformBuffer } from '@babylonjs/core/Materials/uniformBuffer'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'

/** Metres of hair at each vertex. */
export const FUR_KIND = 'furGrow'
/** 0 at the skin, 1 at the tips, per thin instance. */
export const FUR_LAYER = 'furLayer'

export interface Coat {
  /** Metres across one strand close up. */
  strand: number
  /** How far the hair lies down: 0 straight out, 1 flat. */
  lie: number
  /** Color of the hair at its root and at its tip, as a multiple of the picture. */
  root: number
  tip: number
  /** Added to the picture, so black coats still show their strands. */
  sheen: readonly [number, number, number]
  /** How unevenly strands catch the light: 0 smooth, 1 shaggy. */
  shag: number
}

export const COATS: Record<'deer' | 'bear', Coat> = {
  deer: { strand: 0.0026, lie: 0.72, root: 0.78, tip: 1.2, sheen: [0.02, 0.013, 0.006], shag: 0.4 },
  bear: { strand: 0.0036, lie: 0.6, root: 0.45, tip: 1.3, sheen: [0.09, 0.078, 0.07], shag: 1 },
}

/** Metres of hair over each joint. A vertex takes the mix of the joints that move it. */
export const FUR_LENGTHS: Record<'deer' | 'bear', (joint: string) => number> = {
  deer: (joint) => (/^(hoof|toe)/.test(joint) ? 0.004 : /^(cannon|hock)/.test(joint) ? 0.005 : /^(fore|shin)/.test(joint) ? 0.008 : /^ear/.test(joint) ? 0.005 : joint === 'head' ? 0.006 : /^tail/.test(joint) ? 0.05 : /^neck/.test(joint) ? 0.022 : 0.016),
  bear: (joint) => (/^(hoof|toe)/.test(joint) ? 0.012 : /^(cannon|hock)/.test(joint) ? 0.03 : /^(fore|shin)/.test(joint) ? 0.042 : /^ear/.test(joint) ? 0.018 : joint === 'head' ? 0.02 : 0.055),
}

/** Hair length per vertex from the joints that move it. */
export function furGrowth(joints: readonly { name: string }[], indices: ArrayLike<number>, weights: ArrayLike<number>, length: (joint: string) => number): Float32Array {
  const each = joints.map((j) => length(j.name))
  const out = new Float32Array(indices.length / 4)
  for (let i = 0; i < out.length; i++) for (let k = 0; k < 4; k++) out[i] += each[indices[i * 4 + k]] * weights[i * 4 + k]
  return out
}

const HASH_GLSL = 'float furHash(vec3 p) { vec3 q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }'
const HASH_WGSL = 'fn furHash(p: vec3f) -> f32 { var q = fract(p * 0.1031); q += dot(q, q.zyx + 31.32); return fract((q.x + q.y) * q.z); }'
const VARYINGS = ['vFurAt', 'vFurOf'] as const

const GLSL_VERTEX = `
#ifdef FURSURFACE
{
  vFurAt = vec4(position, 0.0);
  vFurOf = vec2(furGrow, 0.0);
#ifdef FURSHELL
  vFurAt.w = furLayer;
  vec3 furLie = vec3(0.0, -0.5, -0.866);
  furLie = normalize(furLie - normal * dot(furLie, normal) + vec3(1e-5));
  float furFold = furShape.y * furLayer;
  positionUpdated += furGrow * furLayer * (normal * (1.0 - 0.55 * furFold) + furLie * furFold * 1.1);
  normalUpdated = normalize(normalUpdated + furLie * 0.35 * furLayer);
#endif
}
#endif
`
const WGSL_VERTEX = `
#ifdef FURSURFACE
{
  vertexOutputs.vFurAt = vec4f(vertexInputs.position, 0.0);
  vertexOutputs.vFurOf = vec2f(vertexInputs.furGrow, 0.0);
#ifdef FURSHELL
  vertexOutputs.vFurAt = vec4f(vertexInputs.position, vertexInputs.furLayer);
  var furLie = vec3f(0.0, -0.5, -0.866);
  furLie = normalize(furLie - vertexInputs.normal * dot(furLie, vertexInputs.normal) + vec3f(1e-5));
  let furFold = uniforms.furShape.y * vertexInputs.furLayer;
  positionUpdated += vertexInputs.furGrow * vertexInputs.furLayer * (vertexInputs.normal * (1.0 - 0.55 * furFold) + furLie * furFold * 1.1);
  normalUpdated = normalize(normalUpdated + furLie * 0.35 * vertexInputs.furLayer);
#endif
}
#endif
`
/** Strands widen by doublings with distance, so they never shrink below a pixel or so and shimmer. */
const GLSL_FRAGMENT = `
#ifdef FURSURFACE
{
  float furPixel = length(fwidth(vPositionW));
  float furStep = exp2(ceil(max(0.0, log2(furPixel * 0.9 / furShape.x))));
  vec3 furP = (vFurAt.xyz - vec3(0.0, -0.5, -0.866) * dot(vFurAt.xyz, vec3(0.0, -0.5, -0.866)) * 0.74) / (furShape.x * furStep);
  vec3 furCell = floor(furP);
  float furSeed = furHash(furCell);
  vec3 furDot = fract(furP) - 0.5 - 0.3 * (vec3(furHash(furCell + 3.0), furHash(furCell + 7.0), furHash(furCell + 13.0)) - 0.5);
  float furReach = length(furDot);
  float furTall = 0.5 + 0.5 * furSeed;
  vec3 furSheen = furSheenAt.rgb * (0.4 + 0.6 * furSeed);
  float furShag = furSheenAt.w;
  float furClump = 1.0 + 0.2 * furShag * (furHash(floor(vFurAt.xyz * vec3(34.0, 22.0, 15.0)) + 40.0) - 0.5);
  float furLight = 1.0 + (furSeed - 0.5) * mix(0.16, 0.36, furShag);
#ifdef FURSHELL
  if (vFurOf.x < 0.002 || vFurAt.w > furTall || furReach > 0.72 * (1.0 - 0.72 * vFurAt.w / furTall)) discard;
  baseColor.rgb = (baseColor.rgb * mix(furShape.z, furShape.w, vFurAt.w) + furSheen * vFurAt.w) * furLight * furClump;
  normalW = normalize(normalW + (vec3(furHash(furCell + 19.0), furHash(furCell + 23.0), furHash(furCell + 29.0)) - 0.5) * mix(0.3, 0.75, furShag));
#else
  float furCoat = smoothstep(0.002, 0.012, vFurOf.x);
  baseColor.rgb = (baseColor.rgb + furSheen * 0.45 * furCoat) * mix(1.0, furLight * furClump, furCoat);
  normalW = normalize(normalW + (vec3(furHash(furCell + 19.0), furHash(furCell + 23.0), furHash(furCell + 29.0)) - 0.5) * mix(0.2, 0.55, furShag) * furCoat);
#endif
}
#endif
`
const WGSL_FRAGMENT = `
#ifdef FURSURFACE
{
  let furAt = fragmentInputs.vFurAt;
  let furLong = fragmentInputs.vFurOf.x;
  let furPixel = length(abs(dpdx(fragmentInputs.vPositionW)) + abs(dpdy(fragmentInputs.vPositionW)));
  let furStep = exp2(ceil(max(0.0, log2(furPixel * 0.9 / uniforms.furShape.x))));
  let furP = (furAt.xyz - vec3f(0.0, -0.5, -0.866) * dot(furAt.xyz, vec3f(0.0, -0.5, -0.866)) * 0.74) / (uniforms.furShape.x * furStep);
  let furCell = floor(furP);
  let furSeed = furHash(furCell);
  let furDot = fract(furP) - 0.5 - 0.3 * (vec3f(furHash(furCell + 3.0), furHash(furCell + 7.0), furHash(furCell + 13.0)) - 0.5);
  let furReach = length(furDot);
  let furTall = 0.5 + 0.5 * furSeed;
  let furSheen = uniforms.furSheenAt.rgb * (0.4 + 0.6 * furSeed);
  let furShag = uniforms.furSheenAt.w;
  let furClump = 1.0 + 0.2 * furShag * (furHash(floor(furAt.xyz * vec3f(34.0, 22.0, 15.0)) + 40.0) - 0.5);
  let furLight = 1.0 + (furSeed - 0.5) * mix(0.16, 0.36, furShag);
#ifdef FURSHELL
  if (furLong < 0.002 || furAt.w > furTall || furReach > 0.72 * (1.0 - 0.72 * furAt.w / furTall)) { discard; }
  baseColor = vec4f((baseColor.rgb * mix(uniforms.furShape.z, uniforms.furShape.w, furAt.w) + furSheen * furAt.w) * furLight * furClump, baseColor.a);
  normalW = normalize(normalW + (vec3f(furHash(furCell + 19.0), furHash(furCell + 23.0), furHash(furCell + 29.0)) - 0.5) * mix(0.3, 0.75, furShag));
#else
  let furCoat = smoothstep(0.002, 0.012, furLong);
  baseColor = vec4f((baseColor.rgb + furSheen * 0.45 * furCoat) * mix(1.0, furLight * furClump, furCoat), baseColor.a);
  normalW = normalize(normalW + (vec3f(furHash(furCell + 19.0), furHash(furCell + 23.0), furHash(furCell + 29.0)) - 0.5) * mix(0.2, 0.55, furShag) * furCoat);
#endif
}
#endif
`

const UNIFORMS = ['furShape', 'furSheenAt'] as const

class FurSurface extends MaterialPluginBase {
  constructor(material: Material, private readonly coat: Coat, private readonly shell: boolean) {
    super(material, 'FurSurface', 206, { FURSURFACE: false, FURSHELL: false })
    this._enable(true)
  }

  override getClassName() { return 'FurSurface' }
  override isCompatible() { return true }
  override prepareDefines(defines: Record<string, unknown>) {
    defines.FURSURFACE = true
    defines.FURSHELL = this.shell
  }
  override getAttributes(attributes: string[]) {
    attributes.push(FUR_KIND)
    if (this.shell) attributes.push(FUR_LAYER)
  }

  override getUniforms(language?: ShaderLanguage) {
    const ubo = UNIFORMS.map((name) => ({ name, size: 4, type: 'vec4' }))
    const plain = `#ifdef FURSURFACE\n${UNIFORMS.map((n) => `uniform vec4 ${n};`).join('\n')}\n#endif`
    return language === ShaderLanguage.WGSL ? { ubo } : { ubo, vertex: plain, fragment: plain }
  }

  override bindForSubMesh(ubo: UniformBuffer) {
    const { strand, lie, root, tip, sheen, shag } = this.coat
    ubo.updateFloat4('furShape', strand, lie, root, tip)
    ubo.updateFloat4('furSheenAt', sheen[0], sheen[1], sheen[2], shag)
  }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): { [point: string]: string } | null {
    const wgsl = language === ShaderLanguage.WGSL
    if (shaderType === 'vertex') {
      return wgsl
        ? { CUSTOM_VERTEX_DEFINITIONS: `#ifdef FURSURFACE\nattribute ${FUR_KIND}: f32;\n#ifdef FURSHELL\nattribute ${FUR_LAYER}: f32;\n#endif\nvarying ${VARYINGS[0]}: vec4f;\nvarying ${VARYINGS[1]}: vec2f;\n#endif`, CUSTOM_VERTEX_UPDATE_POSITION: WGSL_VERTEX }
        : { CUSTOM_VERTEX_DEFINITIONS: `#ifdef FURSURFACE\nattribute float ${FUR_KIND};\n#ifdef FURSHELL\nattribute float ${FUR_LAYER};\n#endif\nvarying vec4 ${VARYINGS[0]};\nvarying vec2 ${VARYINGS[1]};\n#endif`, CUSTOM_VERTEX_UPDATE_POSITION: GLSL_VERTEX }
    }
    return wgsl
      ? { CUSTOM_FRAGMENT_DEFINITIONS: `#ifdef FURSURFACE\nvarying ${VARYINGS[0]}: vec4f;\nvarying ${VARYINGS[1]}: vec2f;\n${HASH_WGSL}\n#endif`, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: WGSL_FRAGMENT }
      : { CUSTOM_FRAGMENT_DEFINITIONS: `#ifdef FURSURFACE\nvarying vec4 ${VARYINGS[0]};\nvarying vec2 ${VARYINGS[1]};\n${HASH_GLSL}\n#endif`, CUSTOM_FRAGMENT_UPDATE_DIFFUSE: GLSL_FRAGMENT }
  }
}

/** The coat's two materials around the animal's own picture. */
export function furMaterials(scene: Scene, name: string, skin: StandardMaterial, coat: Coat): { skin: StandardMaterial; shell: StandardMaterial } {
  const make = (shell: boolean): StandardMaterial => {
    const material = new StandardMaterial(`${name}-${shell ? 'coat' : 'skin'}`, scene)
    material.diffuseTexture = skin.diffuseTexture
    material.diffuseColor = skin.diffuseColor.clone()
    material.specularColor.set(0, 0, 0)
    material.ambientColor = skin.ambientColor.clone()
    new FurSurface(material, coat, shell)
    return material
  }
  return { skin: make(false), shell: make(true) }
}

/** Gives `mesh` its layers of coat as thin instances; `fur` (from `tier.fur`) can be changed later through `thinInstanceCount`. */
export function growCoat(mesh: Mesh, layers: number): void {
  const matrices = new Float32Array(layers * 16)
  const depth = new Float32Array(layers)
  for (let i = 0; i < layers; i++) {
    matrices[i * 16] = matrices[i * 16 + 5] = matrices[i * 16 + 10] = matrices[i * 16 + 15] = 1
    depth[i] = (i + 1) / layers
  }
  mesh.thinInstanceSetBuffer('matrix', matrices, 16, true)
  mesh.thinInstanceSetBuffer(FUR_LAYER, depth, 1, true)
}
