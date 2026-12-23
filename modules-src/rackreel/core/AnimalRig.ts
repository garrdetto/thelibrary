/** The skinned deer and bear in the scene: one body on a quadruped skeleton at two levels of detail, posed by `AnimalMotion`, with a coat where the host draws one. */
import { Bone } from '@babylonjs/core/Bones/bone'
import { Skeleton } from '@babylonjs/core/Bones/skeleton'
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo'
import type { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Scene } from '@babylonjs/core/scene'
import { ANIMAL_STYLES, AnimalMotion } from '../systems/AnimalGait'
import { COATS, FUR_KIND, FUR_LENGTHS, furGrowth, furMaterials, growCoat } from '../world/Fur'
import type { SkinnedTemplate } from './SkinnedModel'

export type AnimalKind = 'deer' | 'bear'

export interface AnimalTemplate {
  kind: AnimalKind
  model: SkinnedTemplate
  skin: StandardMaterial
  /** Set where coats are drawn (`wearCoats`). */
  coat: { skin: StandardMaterial; shell: StandardMaterial } | null
}

export interface AnimalRig {
  kind: AnimalKind
  root: TransformNode
  joints: Map<string, TransformNode>
  motion: AnimalMotion
  /** What casts its shadow now. */
  meshes: AbstractMesh[]
  /** Writes the motion's pose to the skeleton. */
  apply(): void
  /** Picks the detail for something `distance` metres from the eye, with `fur` layers of coat close up. */
  detail(distance: number, fur: number): void
  dispose(): void
}

/** Metres within which the smooth body is drawn, and within which its coat stands out. */
const NEAR = { plain: 14, coated: 30 }
const COAT = { full: 13, thin: 32 }
const MOST_LAYERS = 20

const BOUNDS_MIN = new Vector3(-0.7, -0.2, -1.3)
const BOUNDS_MAX = new Vector3(0.7, 2.3, 1.7)
let made = 0

export function animalTemplate(model: SkinnedTemplate, kind: AnimalKind): AnimalTemplate {
  return { kind, model, skin: model.material(`tex:${kind}`) as StandardMaterial, coat: null }
}

/** Readies the coat: hair lengths on both bodies and the two materials. */
export function wearCoats(template: AnimalTemplate, scene: Scene): void {
  if (template.coat) return
  for (const { mesh } of template.model.parts) {
    const grow = furGrowth(template.model.joints, mesh.getVerticesData('matricesIndices')!, mesh.getVerticesData('matricesWeights')!, FUR_LENGTHS[template.kind])
    mesh.setVerticesData(FUR_KIND, grow, false, 1)
  }
  template.coat = furMaterials(scene, `rr-${template.kind}`, template.skin, COATS[template.kind])
}

export function instantiateAnimal(template: AnimalTemplate, scene: Scene, seed: number, register?: (mesh: AbstractMesh) => void, unregister?: (mesh: AbstractMesh) => void): AnimalRig {
  const { model, kind, coat } = template
  const id = made++
  const root = new TransformNode(`${kind}-rig`, scene)
  const joints = new Map<string, TransformNode>()
  const order: TransformNode[] = []
  const bones: Bone[] = []
  const skeleton = new Skeleton(`${kind}-skeleton`, `${kind}-skeleton-${id}`, scene)
  model.joints.forEach((j, i) => {
    const node = new TransformNode(`${kind}-${j.name}`, scene)
    node.parent = j.parent < 0 ? root : order[j.parent]
    node.position.set(j.rest[0], j.rest[1], j.rest[2])
    node.rotationQuaternion = Quaternion.Identity()
    const bone = new Bone(j.name, skeleton, j.parent < 0 ? null : bones[j.parent], model.bindLocal[i])
    bone._updateAbsoluteBindMatrices(undefined, false)
    bone.linkTransformNode(node)
    order.push(node)
    bones.push(bone)
    joints.set(j.name, node)
  })
  const wear = (part: string, layered: boolean): Mesh => {
    const mesh = model.parts.find((p) => p.name === part)!.mesh.clone(`${kind}-${part}${layered ? '-coat' : ''}-${id}`, root)
    mesh.skeleton = skeleton
    mesh.numBoneInfluencers = 4
    mesh.material = layered ? coat!.shell : coat ? coat.skin : template.skin
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.setBoundingInfo(new BoundingInfo(BOUNDS_MIN, BOUNDS_MAX))
    if (layered) growCoat(mesh, MOST_LAYERS)
    mesh.setEnabled(false)
    register?.(mesh)
    return mesh
  }
  const near = wear('near', false), far = wear('far', false)
  let shells: { near: Mesh; far: Mesh } | null = null
  far.setEnabled(true)
  const motion = new AnimalMotion(model.joints, (model.meta as unknown as { tips: Record<string, [number, number, number]> }).tips, ANIMAL_STYLES[kind], seed)
  const body = order[model.joints.findIndex((j) => j.name === 'body')]
  const rest = body.position.clone()
  const rig: AnimalRig = {
    kind, root, joints, motion, meshes: [far],
    apply() {
      const { turns } = motion
      for (let i = 0; i < order.length; i++) Quaternion.FromEulerAnglesToRef(turns[i * 3], turns[i * 3 + 1], turns[i * 3 + 2], order[i].rotationQuaternion!)
      body.position.set(rest.x, rest.y + motion.up, rest.z + motion.forward)
    },
    detail(distance, fur) {
      const close = distance < (coat && fur ? NEAR.coated : NEAR.plain)
      if (near.isEnabled() !== close) {
        near.setEnabled(close)
        far.setEnabled(!close)
        rig.meshes[0] = close ? near : far
      }
      const layers = !coat || !fur || distance > COAT.thin ? 0 : distance < COAT.full ? fur : Math.max(4, Math.round(fur * 0.45))
      if (!layers) {
        if (shells) { shells.near.setEnabled(false); shells.far.setEnabled(false) }
        return
      }
      shells ??= { near: wear('near', true), far: wear('far', true) }
      const shell = close ? shells.near : shells.far
      shell.setEnabled(true)
      ;(close ? shells.far : shells.near).setEnabled(false)
      if (shell.thinInstanceCount !== layers) growCoat(shell, layers)
    },
    dispose() {
      for (const mesh of [near, far, ...(shells ? [shells.near, shells.far] : [])]) {
        unregister?.(mesh)
        mesh.dispose()
      }
      skeleton.dispose()
      root.dispose()
    },
  }
  return rig
}
