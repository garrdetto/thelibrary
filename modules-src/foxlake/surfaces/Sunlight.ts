/**
 * One sun for both kinds of material. Babylon's physically based materials return a matt surface's sunlight divided by pi; the lake
 * country's light model (`rackreel/world/LakeShading.ts`), which every standard material follows, does not. Left alone, a sunlit house wall
 * is a third as bright as the lawn in front of it. Every physically based material in the world therefore takes its direct light pi times.
 */
import { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import type { Material } from '@babylonjs/core/Materials/material'
import type { Scene } from '@babylonjs/core/scene'

interface DirtyFlag { _blockDirtyMechanism: boolean }

export function matchSunlight(scene: Scene): void {
  const raise = (material: Material) => {
    if (!(material instanceof PBRMaterial)) return
    // The setter would look through every mesh in the scene; the value is sent whenever the material binds.
    const flag = material as unknown as DirtyFlag
    const was = flag._blockDirtyMechanism
    flag._blockDirtyMechanism = true
    material.directIntensity = Math.PI
    flag._blockDirtyMechanism = was
  }
  for (const material of scene.materials) raise(material)
  // A new material announces itself before its own fields are set, so it is raised once it is whole.
  scene.onNewMaterialAddedObservable.add((material) => queueMicrotask(() => raise(material)))
}
