/**
 * Sun and moon shadows from Babylon's cascaded shadow maps, behind the same `ShadowLayers` interface as the cached
 * two-layer map (`ShadowLayers.ts`), so every caster list (trees, the town's proxies, the hunter, animals, vehicles)
 * reaches it unchanged.
 *
 * Three cascades split the first `reach` metres in front of the camera, so the ground at your feet gets sharp shadows
 * and the far ones stay soft; the cascades are stabilised (snapped to texels and kept the same size as the view turns),
 * so shadows don't crawl or shimmer while walking. Unlike the cached layer it works with the reversed depth buffer
 * (Babylon's cascaded generator follows `engine.useReverseDepthBuffer`), which Life Sim needs so surfaces a centimetre
 * apart (windows on walls, paint on roads) don't fight at a distance.
 *
 * The casters are redrawn every frame, so the lists handed in should stay near the player (Game's
 * `SHADOW_CASTER_REACH`, the town's merged proxies per cell).
 */
import type { DirectionalLight } from '@babylonjs/core/Lights/directionalLight'
import { CascadedShadowGenerator } from '@babylonjs/core/Lights/Shadows/cascadedShadowGenerator'
import { ShadowGenerator } from '@babylonjs/core/Lights/Shadows/shadowGenerator'
import '@babylonjs/core/Lights/Shadows/shadowGeneratorSceneComponent'
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo'
import { Material } from '@babylonjs/core/Materials/material'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Scene } from '@babylonjs/core/scene'
import type { ShadowLayers } from './ShadowLayers'
import { softenCascadeShadows } from './SoftCascades'

export interface CascadeOptions {
  /** How far in front of the camera shadows are drawn, metres. */
  reach: number
  /** Number of cascades (2 to 4). */
  cascades: number
}

/** How far past the shadow reach casters still count, and how far below and above the camera. */
const CASTER_MARGIN = 80
const CASTER_BELOW = 120
const CASTER_ABOVE = 160

/** Frames frozen materials stay thawed after shadows are switched, long enough for their shaders to be rebuilt. */
const REFREEZE_FRAMES = 90

export const CASCADE_DEFAULTS: CascadeOptions = { reach: 240, cascades: 3 }

export function createCascadedShadows(scene: Scene, sun: DirectionalLight, size: number, options: CascadeOptions = CASCADE_DEFAULTS): ShadowLayers {
  // Full floats where the GPU has them: a half float steps in 1 cm in the nearest cascade and 16 cm in the farthest, which
  // striped every surface the sun grazed. Without them the biases have to be big enough to hide those steps.
  const precise = scene.getEngine().getCaps().textureFloatRender && scene.getEngine().getCaps().textureFloatLinearFiltering
  const csm = new CascadedShadowGenerator(size, sun, true)
  csm.numCascades = Math.max(2, Math.min(4, Math.round(options.cascades)))
  csm.shadowMaxZ = options.reach
  csm.lambda = 0.82
  csm.cascadeBlendPercentage = 0.08
  csm.stabilizeCascades = true
  csm.autoCalcDepthBounds = false
  csm.depthClamp = true
  // Unfiltered: with the reversed depth buffer on WebGPU, Babylon's filtered modes (PCF, PCSS) drew no shade at all in
  // Life Sim (checked in Chrome on 2026-12-21), so the cascades are sampled directly, through a 3x3 texel filter of our
  // own (`SoftCascades.ts`) so the edges stay soft. The bias is small because the
  // casters' bounds are kept to a box round the camera (below), so the depth range is short enough for this bias.
  softenCascadeShadows()
  csm.filter = ShadowGenerator.FILTER_NONE
  csm.bias = precise ? 0.0002 : 0.0005
  // Little normal offset: it moves the inner face of a thin panel out through the outer one, and the filter already allows for slope.
  csm.normalBias = precise ? 0.002 : 0.012
  csm.setDarkness(0.45)
  const map = csm.getShadowMap()!
  map.renderList = []
  // The cascades take their depth range from the casters' bounds, which in Life Sim reach across the whole 8 km map
  // (the sealed lake country, far town proxies), so a bias big enough to stop acne swallowed every small shadow. Keep the
  // bounds to a box round the camera instead.
  csm.freezeShadowCastersBoundingInfo = true
  const boxMin = new Vector3()
  const boxMax = new Vector3()
  const box = new BoundingInfo(boxMin, boxMax)
  scene.onBeforeRenderObservable.add(() => {
    const eye = scene.activeCamera?.globalPosition
    if (!eye) return
    const r = options.reach + CASTER_MARGIN
    boxMin.set(eye.x - r, eye.y - CASTER_BELOW, eye.z - r)
    boxMax.set(eye.x + r, eye.y + CASTER_ABOVE, eye.z + r)
    box.reConstruct(boxMin, boxMax)
    csm.shadowCastersBoundingInfo = box
  })

  const drawn = { fixed: 0, moving: 0 }
  let fixed: AbstractMesh[] = []
  let moving: AbstractMesh[] = []
  let enabled = true
  const rebuild = () => {
    map.renderList = fixed.concat(moving)
  }
  map.onAfterRenderObservable.add(() => {
    drawn.moving++
  })

  return {
    shadows: csm,
    drawn,
    get enabled() {
      return enabled
    },
    setFixed(list) {
      fixed = list
      rebuild()
    },
    setMoving(list) {
      let same = moving.length === list.length
      for (let i = 0; same && i < list.length; i++) same = moving[i] === list[i]
      if (same) return
      moving = list.slice()
      rebuild()
    },
    markTight() {
      // Every caster is redrawn each frame here, so nothing lags.
    },
    setEnabled(on) {
      if (on === enabled) return
      enabled = on
      scene.shadowsEnabled = on
      sun.shadowEnabled = on
      // Frozen materials keep the shader they were built with, so thaw them until they have been rebuilt with or
      // without the shadow lookups, then freeze them again.
      const thawed = scene.materials.filter((m) => m.isFrozen)
      for (const m of thawed) m.unfreeze()
      for (const m of scene.materials) m.markAsDirty(Material.LightDirtyFlag)
      let frames = 0
      const observer = scene.onAfterRenderObservable.add(() => {
        if (++frames < REFREEZE_FRAMES) return
        scene.onAfterRenderObservable.remove(observer)
        for (const m of thawed) if (scene.materials.includes(m)) m.freeze()
      })
    },
  }
}
