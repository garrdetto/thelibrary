/**
 * Screen-space ambient occlusion (Babylon's SSAO2), the soft darkening in creases, under eaves, where walls meet the
 * ground and round tree trunks that makes a scene sit together (Home Builder and Truck Simulator draw it on their top
 * settings). Off by default: a host turns it on for its best detail level.
 *
 * It runs ahead of the colour grade (`EngineSetup`'s pipeline), so the occlusion lands before tone mapping: when it is
 * switched on, the grade pipeline is detached and attached again behind it. The scene is then drawn into the occlusion
 * pass's own target, so that target carries the multisampling (`samples`) and the grade's own target is left at one.
 *
 * It uses the geometry buffer renderer rather than the pre-pass, because the foliage's custom shader (`FoliageShader`)
 * writes no pre-pass outputs. It steps aside on WebGPU adapters with fewer than 24 inter-stage variables, where the
 * standard materials with cascaded shadows no longer fit beside it.
 */
import type { Camera } from '@babylonjs/core/Cameras/camera'
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'
import '@babylonjs/core/Engines/Extensions/engine.multiRender'
import '@babylonjs/core/Engines/WebGPU/Extensions/engine.multiRender'
import type { DefaultRenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/defaultRenderingPipeline'
import { SSAO2RenderingPipeline } from '@babylonjs/core/PostProcesses/RenderPipeline/Pipelines/ssao2RenderingPipeline'
import '@babylonjs/core/PostProcesses/RenderPipeline/postProcessRenderPipelineManagerSceneComponent'
import '@babylonjs/core/Rendering/geometryBufferRendererSceneComponent'
import type { Scene } from '@babylonjs/core/scene'

export interface OcclusionLook {
  /** World radius the occlusion looks round each point, metres. */
  radius: number
  strength: number
  /** Light kept in the deepest crease (0 black, 1 none). */
  base: number
  /** Beyond this distance, metres, nothing is occluded. */
  maxZ: number
  /** Kernel samples per pixel. */
  samples: number
}

export const OCCLUSION_LOOK: OcclusionLook = { radius: 1.6, strength: 0.9, base: 0.15, maxZ: 220, samples: 8 }

export interface Occlusion {
  /** True while the occlusion pass is drawn. */
  readonly enabled: boolean
  /** Turns the pass on or off; returns whether it is on (false where the adapter can't host it). */
  setEnabled(on: boolean): boolean
  /** Multisampling of the scene's target while the pass is on. */
  setSamples(samples: number): void
  dispose(): void
}

/** Whether this engine can draw the occlusion pass beside the scene's materials. */
export function occlusionFits(engine: AbstractEngine): boolean {
  const gpu = engine as AbstractEngine & { currentLimits?: { maxInterStageShaderVariables?: number }; isWebGPU?: boolean }
  if (!gpu.isWebGPU) return true
  return (gpu.currentLimits?.maxInterStageShaderVariables ?? 16) >= 24
}

export function createOcclusion(scene: Scene, camera: Camera, grade: DefaultRenderingPipeline, look: OcclusionLook = OCCLUSION_LOOK): Occlusion {
  let ssao: SSAO2RenderingPipeline | null = null
  let samples = 1
  const manager = scene.postProcessRenderPipelineManager
  return {
    get enabled() {
      return ssao !== null
    },
    setEnabled(on) {
      if (on === (ssao !== null)) return on
      if (!on) {
        ssao?.dispose()
        ssao = null
        return false
      }
      if (!occlusionFits(scene.getEngine()) || !SSAO2RenderingPipeline.IsSupported) return false
      const made = new SSAO2RenderingPipeline('rr-occlusion', scene, { ssaoRatio: 0.5, blurRatio: 1 }, [camera], true)
      made.radius = look.radius
      made.totalStrength = look.strength
      made.base = look.base
      made.maxZ = look.maxZ
      made.minZAspect = 0.4
      made.samples = look.samples
      made.expensiveBlur = false
      made.textureSamples = samples
      ssao = made
      // Put the grade back behind the occlusion so tone mapping comes last.
      manager.detachCamerasFromRenderPipeline(grade.name, camera)
      manager.attachCamerasToRenderPipeline(grade.name, camera)
      return true
    },
    setSamples(n) {
      samples = n
      if (ssao && ssao.textureSamples !== n) ssao.textureSamples = n
    },
    dispose() {
      ssao?.dispose()
      ssao = null
    },
  }
}
