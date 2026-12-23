/**
 * Skinned models (`.rrs`, written by `tools/builders_skinned.py`): one mesh weighted to a skeleton, cut into a few
 * parts that can each wear their own texture, plus the clips to move it. Every joint is a TransformNode that sits
 * axis-aligned at the reference pose, so posing one works the same as on the rigid `.rrm` rigs; a Babylon bone is
 * linked to each node and its bind matrix carries the turn from the pose the mesh was modelled in.
 */
import { Bone } from '@babylonjs/core/Bones/bone'
import { Skeleton } from '@babylonjs/core/Bones/skeleton'
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo'
import type { Material } from '@babylonjs/core/Materials/material'
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import type { Geometry } from '@babylonjs/core/Meshes/geometry'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { VertexBuffer } from '@babylonjs/core/Buffers/buffer'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Scene } from '@babylonjs/core/scene'
import type { PersonRig } from '../people/Person'
import type { ArmChain } from '../systems/ArmReach'
import type { HeadFrame } from '../systems/FaceShape'
import type { Clip } from '../systems/Locomotion'
import { modelFileUrl } from './ModelLibrary'

interface JointHeader {
  name: string
  parent: number
  rest: [number, number, number]
  bind: [number, number, number]
  ref: [number, number, number, number]
}

interface PartHeader {
  name: string
  material: string
  vertices: number
  indices: number
  wide: boolean
  offset: number
  bytes: number
  item?: string
}

interface TuckHeader {
  item: string
  count: number
  offset: number
}

/** The head vertices a hat would show through, and how far each moves to sit under it (x, y, z per vertex). */
export interface HatTuck {
  index: Uint16Array
  move: Float32Array
}

interface ClipHeader {
  name: string
  seconds: number
  frames: number
  loop: boolean
  speed: number
  offset: number
  bytes: number
}

export interface SkinMeta {
  arms: Record<'L' | 'R', ArmChain>
  hip: number
  height: number
  head: HeadFrame
  wear: { upper: Record<string, string>; lower: Record<string, string> }
}

interface SkinPart {
  name: string
  mesh: Mesh
  material: string
  item?: string
}

export interface SkinnedTemplate {
  name: string
  joints: JointHeader[]
  bindLocal: Matrix[]
  parts: SkinPart[]
  clips: Map<string, Clip>
  meta: SkinMeta
  material: (tag: string) => Material
  /** The face part's vertex positions as modelled, for the face-shape sliders to start from. */
  faceBase: Float32Array
  tucks: Map<string, HatTuck>
  /** Clothes painted from the body's shape (`Tailor`), when the host wants them: rigs from this template dress through it. */
  tailor?: OutfitTailor
  /** Rigs never receive shadows (Life Sim's people). */
  noShadows?: boolean
  /** Makes a shaped and dressed person instead of a copy of this model (the lake country's people). */
  people?: (register?: (mesh: AbstractMesh) => void) => AvatarRig
}

/** What `instantiateSkinned` needs from a tailor: materials for an outfit at a texture size, shared and refcounted. */
export interface OutfitTailor {
  dress(wear: string[], size: number): { keys: [string, string]; ready: Promise<[Material, Material]> }
  release(key: string): void
}

/** The skinned side of a rig: its skeleton, clips and what it can wear. */
export interface SkinRig {
  skeleton: Skeleton
  /** Joint nodes in the order the clips store them. */
  order: TransformNode[]
  clips: Map<string, Clip>
  meta: SkinMeta
  /** Dresses the rig: `items` are catalog ids (a jacket, a vest, pants, a cap, a pack). */
  wear(items: string[]): void
  /** The face part's positions as modelled. Never write to it. */
  faceBase: Float32Array
  /** Per hat id: the head vertices that tuck in under it. */
  tucks: Map<string, HatTuck>
  /**
   * Reshapes this rig's face (it gets a copy of the geometry the first time), or puts the modelled shape back with null.
   * With `share`, the shape is one every rig asking with the same key wears (a hat's tuck on an unshaped face), so the
   * geometry is made once for all of them.
   */
  shapeFace(positions: Float32Array | null, share?: string): void
  /** The head's material: a painted head for this rig, or null for the model's own. */
  paintHead(material: Material | null): void
  /** Texture size this rig's tailored clothes are painted at (the player's own is sharper than a neighbor's). */
  clothSize: number
  /** Gives back the tailored clothes this rig wears. */
  undress(): void
  /** Registers a mesh made for this rig later (its hair) the way its own meshes were. */
  register?: (mesh: AbstractMesh) => void
  /** Set when this is one of the lake country's people: looks go through it instead of the painted heads. */
  person?: PersonRig
}

/** What `Avatar` poses: named joint nodes under a root, the meshes they carry, and the skinned side when there is one. */
export interface AvatarRig {
  root: TransformNode
  joints: Map<string, TransformNode>
  meshes: AbstractMesh[]
  partMeshes: Map<string, AbstractMesh>
  skin?: SkinRig
}

const BOUNDS_MIN = new Vector3(-1.3, -0.4, -1.3)
const BOUNDS_MAX = new Vector3(1.3, 2.4, 1.3)
let rigCount = 0
const faceShares = new WeakMap<SkinnedTemplate, Map<string, Geometry>>()
const sharedFaces = (template: SkinnedTemplate): Map<string, Geometry> => {
  let found = faceShares.get(template)
  if (!found) faceShares.set(template, (found = new Map()))
  return found
}

export async function loadSkinned(scene: Scene, name: string, material: (tag: string) => Material): Promise<SkinnedTemplate> {
  const response = await fetch(modelFileUrl(`${name}.rrs`))
  if (!response.ok) throw new Error(`Missing model ${name}`)
  const buffer = await response.arrayBuffer()
  const view = new DataView(buffer)
  const magic = String.fromCharCode(view.getUint8(0), view.getUint8(1), view.getUint8(2), view.getUint8(3))
  if (magic !== 'RRS1') throw new Error(`Bad model ${name}`)
  const headerLength = view.getUint32(4, true)
  const header = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 8, headerLength))) as { joints: JointHeader[]; parts: PartHeader[]; clips: ClipHeader[]; tucks?: TuckHeader[]; meta: SkinMeta }
  const dataStart = 8 + headerLength
  const parts: SkinPart[] = []
  let faceBase = new Float32Array(0)
  for (const part of header.parts) {
    const v = part.vertices
    let at = dataStart + part.offset
    const positions = new Float32Array(buffer.slice(at, at + v * 12))
    at += v * 12
    const rawNormals = new Int8Array(buffer, at, v * 3)
    at += Math.ceil((v * 3) / 4) * 4
    const uvs = new Float32Array(buffer.slice(at, at + v * 8))
    at += v * 8
    const skin = new Uint8Array(buffer, at, v * 8)
    at += v * 8
    const indices = part.wide ? new Uint32Array(buffer.slice(at, at + part.indices * 4)) : new Uint16Array(buffer.slice(at, at + part.indices * 2))
    const normals = new Float32Array(v * 3)
    for (let i = 0; i < normals.length; i++) normals[i] = rawNormals[i] / 127
    const matricesIndices = new Float32Array(v * 4)
    const matricesWeights = new Float32Array(v * 4)
    for (let i = 0; i < v; i++) {
      for (let k = 0; k < 4; k++) {
        matricesIndices[i * 4 + k] = skin[i * 8 + k]
        matricesWeights[i * 4 + k] = skin[i * 8 + 4 + k] / 255
      }
    }
    if (part.name === 'face') faceBase = positions.slice()
    const mesh = new Mesh(`${name}:${part.name}`, scene)
    const data = new VertexData()
    data.positions = positions
    data.normals = normals
    data.uvs = uvs
    data.matricesIndices = matricesIndices
    data.matricesWeights = matricesWeights
    data.indices = indices
    data.applyToMesh(mesh, false)
    mesh.isPickable = false
    mesh.setEnabled(false)
    parts.push({ name: part.name, mesh, material: part.material, item: part.item })
  }
  const clips = new Map<string, Clip>()
  const joints = header.joints.length
  for (const c of header.clips) {
    const at = dataStart + c.offset
    const hips = new Float32Array(buffer.slice(at, at + c.frames * 12))
    const rot = new Int16Array(buffer.slice(at + c.frames * 12, at + c.frames * 12 + c.frames * joints * 8))
    clips.set(c.name, { name: c.name, seconds: c.seconds, frames: c.frames, loop: c.loop, speed: c.speed, hips, rot })
  }
  const tucks = new Map<string, HatTuck>()
  for (const t of header.tucks ?? []) {
    const at = dataStart + t.offset
    const moves = at + Math.ceil((t.count * 2) / 4) * 4
    tucks.set(t.item, { index: new Uint16Array(buffer.slice(at, at + t.count * 2)), move: new Float32Array(buffer.slice(moves, moves + t.count * 12)) })
  }
  const absolute: Matrix[] = []
  const bindLocal: Matrix[] = []
  const one = Vector3.One()
  for (const j of header.joints) {
    const turn = new Quaternion(-j.ref[0], -j.ref[1], -j.ref[2], j.ref[3])
    const abs = Matrix.Compose(one, turn, new Vector3(j.bind[0], j.bind[1], j.bind[2]))
    absolute.push(abs)
    bindLocal.push(j.parent < 0 ? abs.clone() : abs.multiply(Matrix.Invert(absolute[j.parent])))
  }
  return { name, joints: header.joints, bindLocal, parts, clips, meta: header.meta, material, faceBase, tucks }
}

export function instantiateSkinned(template: SkinnedTemplate, scene: Scene, register?: (mesh: AbstractMesh) => void): AvatarRig {
  if (template.people) return template.people(register)
  const id = rigCount++
  const root = new TransformNode(`${template.name}-rig`, scene)
  const joints = new Map<string, TransformNode>()
  const order: TransformNode[] = []
  const bones: Bone[] = []
  const skeleton = new Skeleton(`${template.name}-skeleton`, `${template.name}-skeleton-${id}`, scene)
  template.joints.forEach((j, i) => {
    const node = new TransformNode(`${template.name}-${j.name}`, scene)
    node.parent = j.parent < 0 ? root : order[j.parent]
    node.position.set(j.rest[0], j.rest[1], j.rest[2])
    node.rotationQuaternion = Quaternion.Identity()
    const bone = new Bone(j.name, skeleton, j.parent < 0 ? null : bones[j.parent], template.bindLocal[i])
    bone._updateAbsoluteBindMatrices(undefined, false)
    bone.linkTransformNode(node)
    order.push(node)
    bones.push(bone)
    joints.set(j.name, node)
  })
  const meshes: AbstractMesh[] = []
  const partMeshes = new Map<string, AbstractMesh>()
  for (const part of template.parts) {
    const mesh = part.mesh.clone(`${template.name}-${part.name}-${id}`, root)
    mesh.skeleton = skeleton
    mesh.numBoneInfluencers = 4
    mesh.material = template.material(part.material)
    mesh.isPickable = false
    mesh.receiveShadows = !template.noShadows
    mesh.setBoundingInfo(new BoundingInfo(BOUNDS_MIN, BOUNDS_MAX))
    mesh.setEnabled(!part.item)
    meshes.push(mesh)
    partMeshes.set(part.name, mesh)
    register?.(mesh)
  }
  const { upper, lower } = template.meta.wear
  const pick = (table: Record<string, string>, items: string[]) => {
    for (const key in table) if (key.split('+').every((item) => items.includes(item))) return table[key]
    return null
  }
  let held: string[] = []
  let dressTurn = 0
  const undress = () => {
    dressTurn++
    for (const key of held) template.tailor?.release(key)
    held = []
  }
  const wear = (items: string[]) => {
    for (const part of template.parts) if (part.item) partMeshes.get(part.name)!.setEnabled(items.includes(part.item))
    const tailor = template.tailor
    if (tailor) {
      const turn = ++dressTurn
      const dressed = tailor.dress(items, skin.clothSize)
      dressed.ready.then(([top, bottom]) => {
        if (turn !== dressTurn) {
          for (const key of dressed.keys) tailor.release(key)
          return
        }
        partMeshes.get('upper')!.material = top
        partMeshes.get('lower')!.material = bottom
        for (const key of held) tailor.release(key)
        held = dressed.keys
      }, () => {
        for (const key of dressed.keys) tailor.release(key)
      })
      return
    }
    const top = pick(upper, items)
    const bottom = pick(lower, items)
    if (top) partMeshes.get('upper')!.material = template.material(top)
    if (bottom) partMeshes.get('lower')!.material = template.material(bottom)
  }
  const face = partMeshes.get('face') as Mesh
  const faceTag = template.parts.find((part) => part.name === 'face')!.material
  const base = face.geometry!
  let own: Geometry | null = null
  const wearGeometry = (g: Geometry) => {
    if (face.geometry === g) return
    g.applyToMesh(face)
    if (own && own !== g) {
      own.dispose()
      own = null
    }
  }
  const shapeFace = (positions: Float32Array | null, share?: string) => {
    if (!positions) {
      wearGeometry(base)
      return
    }
    if (share) {
      let shared = sharedFaces(template).get(share)
      if (!shared || shared.isDisposed()) {
        shared = base.copy(`${template.name}-face-${share}`)
        shared.setVerticesData(VertexBuffer.PositionKind, positions, false)
        sharedFaces(template).set(share, shared)
      }
      wearGeometry(shared)
      return
    }
    if (!own) {
      own = base.copy(`${template.name}-face-${id}`)
      own.setVerticesData(VertexBuffer.PositionKind, positions, true)
      own.applyToMesh(face)
      return
    }
    if (face.geometry !== own) own.applyToMesh(face)
    face.updateVerticesData(VertexBuffer.PositionKind, positions)
  }
  const paintHead = (material: Material | null) => {
    face.material = material ?? template.material(faceTag)
  }
  const skin: SkinRig = { skeleton, order, clips: template.clips, meta: template.meta, wear, faceBase: template.faceBase, tucks: template.tucks, shapeFace, paintHead, clothSize: 1024, undress, register }
  return { root, joints, meshes, partMeshes, skin }
}

/** Frees a rig made by `instantiateSkinned`: its meshes, joints and skeleton. Unparent anything it carries first. */
export function disposeSkinned(rig: AvatarRig, unregister?: (mesh: AbstractMesh) => void): void {
  for (const m of rig.meshes) unregister?.(m)
  rig.skin?.undress()
  rig.skin?.skeleton.dispose()
  rig.root.dispose()
}
