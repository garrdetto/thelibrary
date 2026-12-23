/**
 * Bends a fish along its spine as it swims, flops or hangs. Each fish is one instanced mesh; its bend travels as an instanced attribute, so
 * every fish moves on its own and they still draw together. `spine` is the same curve the shaders use.
 */
import '@babylonjs/core/Meshes/instancedMesh'
import type { Material } from '@babylonjs/core/Materials/material'
import { MaterialPluginBase } from '@babylonjs/core/Materials/materialPluginBase'
import { ShaderLanguage } from '@babylonjs/core/Materials/shaderLanguage'
import { Vector4 } from '@babylonjs/core/Maths/math.vector'
import type { ModelRig, ModelTemplate } from '../core/ModelLibrary'

export const FISH_KIND = 'fishBend'
/** The model's snout and length (z forward), as `builders_meshy.py` frames it. */
const SNOUT = 0.5
const LENGTH = 1.12

/** Sideways shift of the spine at `s` (0 snout .. 1 tail tip), in fish lengths. */
export function spine(s: number, curl: number, wave: number, phase: number): number {
  return curl * 1.6 * ((s - 0.42) ** 2 - 0.09) + wave * (0.12 + 0.88 * s ** 1.8) * Math.sin(phase - 5 * s)
}

const curve = (wgsl: boolean): string => {
  const f = wgsl ? 'f32' : 'float', v = wgsl ? 'vec4f' : 'vec4'
  const head = wgsl ? `fn fishSpine(s: ${f}, b: ${v}) -> ${f}` : `${f} fishSpine(${f} s, ${v} b)`
  return `${head} { return b.x * 1.6 * ((s - 0.42) * (s - 0.42) - 0.09) + b.y * (0.12 + 0.88 * pow(s, 1.8)) * sin(b.z - 5.0 * s); }`
}

const body = (wgsl: boolean): string => {
  const d = wgsl ? 'let ' : 'float ', b = wgsl ? 'vertexInputs.fishBend' : 'fishBend', v3 = wgsl ? 'vec3f' : 'vec3', at = wgsl ? 'let ' : 'vec3 '
  return `
#ifdef FISHBEND
{
  ${d}fishS = clamp((${SNOUT.toFixed(4)} - positionUpdated.z) / ${LENGTH.toFixed(4)}, 0.0, 1.0);
  ${d}fishX = fishSpine(fishS, ${b}) * ${LENGTH.toFixed(4)};
  ${d}fishSlope = -(fishSpine(min(fishS + 0.01, 1.0), ${b}) - fishSpine(max(fishS - 0.01, 0.0), ${b})) / (min(fishS + 0.01, 1.0) - max(fishS - 0.01, 0.0));
  ${d}fishC = 1.0 / sqrt(1.0 + fishSlope * fishSlope);
  ${d}fishN = fishSlope * fishC;
  ${at}fishAt = positionUpdated;
  positionUpdated = ${v3}(fishAt.x * fishC + fishX, fishAt.y, fishAt.z * (1.0 - 0.25 * fishN * fishN) - fishAt.x * fishN);
  ${at}fishNormal = normalUpdated;
  normalUpdated = ${v3}(fishNormal.x * fishC + fishNormal.z * fishN, fishNormal.y, fishNormal.z * fishC - fishNormal.x * fishN);
}
#endif
`
}

export class FishBend extends MaterialPluginBase {
  constructor(material: Material) {
    super(material, 'FishBend', 204, { FISHBEND: false })
    this._enable(true)
  }

  override getClassName() { return 'FishBend' }
  override isCompatible() { return true }
  override prepareDefines(defines: Record<string, unknown>, _scene: unknown, mesh: { isVerticesDataPresent(kind: string): boolean }) {
    defines.FISHBEND = mesh.isVerticesDataPresent(FISH_KIND)
  }
  override getAttributes(attributes: string[], _scene: unknown, mesh: { isVerticesDataPresent(kind: string): boolean }) {
    if (mesh.isVerticesDataPresent(FISH_KIND)) attributes.push(FISH_KIND)
  }

  override getCustomCode(shaderType: string, language?: ShaderLanguage): { [point: string]: string } | null {
    if (shaderType !== 'vertex') return null
    const wgsl = language === ShaderLanguage.WGSL
    return {
      CUSTOM_VERTEX_DEFINITIONS: `#ifdef FISHBEND\n${wgsl ? `attribute ${FISH_KIND}: vec4f;` : `attribute vec4 ${FISH_KIND};`}\n${curve(wgsl)}\n#endif`,
      CUSTOM_VERTEX_UPDATE_POSITION: body(wgsl),
    }
  }
}

/** Readies a fish template: every rig made from it can then be bent. */
export function limberFish(template: ModelTemplate): void {
  for (const part of template.parts.values()) {
    part.mesh.registerInstancedBuffer(FISH_KIND, 4)
    part.mesh.instancedBuffers[FISH_KIND] = new Vector4(0, 0, 0, 0)
  }
}

/** `curl` bows the whole fish to one side, `wave` is the beat's size at the tail (both in fish lengths) and `phase` where the beat is, radians. */
export function bendFish(rig: ModelRig, curl: number, wave: number, phase: number): void {
  for (const mesh of rig.meshes) (mesh.instancedBuffers?.[FISH_KIND] as Vector4 | undefined)?.set(curl, wave, phase, 0)
}
