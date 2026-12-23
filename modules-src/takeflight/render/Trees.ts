/**
 * Tree models shared by the countryside, towns and farms: a spruce-like conifer (three drooping tiers) and a broadleaf tree (a
 * lumpy crown of jittered icospheres), each 1 m tall with vertex colours that darken low and inside the crown (a cheap ambient
 * occlusion). Instances scale, turn, lean and tint them through thin-instance matrices and colours.
 */
import type { PBRMaterial } from '@babylonjs/core/Materials/PBR/pbrMaterial'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { CreateIcoSphere } from '@babylonjs/core/Meshes/Builders/icoSphereBuilder'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import { hash2 } from '../sim/SimMath'

type Rgb = [number, number, number]

/** Writes vertex colours from a function of the unit-height position (fake ambient occlusion: darker low and inside). */
function paint(mesh: Mesh, colour: (x: number, y: number, z: number) => Rgb): void {
  const positions = mesh.getVerticesData('position') as number[] | Float32Array
  const count = positions.length / 3
  const data = new Float32Array(count * 4)
  for (let i = 0; i < count; i++) {
    const c = colour(positions[i * 3], positions[i * 3 + 1], positions[i * 3 + 2])
    data.set([c[0], c[1], c[2], 1], i * 4)
  }
  mesh.setVerticesData('color', data, false, 4)
}

function trunk(scene: Scene, height: number, diameter: number): Mesh {
  const mesh = CreateCylinder('takeflight-tree-trunk', { height, diameterTop: diameter * 0.6, diameterBottom: diameter, tessellation: 5 }, scene)
  mesh.position.y = height / 2
  mesh.bakeCurrentTransformIntoVertices()
  paint(mesh, () => [0.13, 0.09, 0.06])
  return mesh
}

/** A spruce-like conifer, 1 m tall: three stacked, slightly drooping cones on a short trunk. */
export function buildConifer(scene: Scene, material: PBRMaterial): Mesh {
  const parts: Mesh[] = [trunk(scene, 0.22, 0.05)]
  const tiers: [number, number, number][] = [[0.12, 0.5, 0.42], [0.36, 0.42, 0.32], [0.58, 0.42, 0.2]]
  for (const [base, height, radius] of tiers) {
    const cone = CreateCylinder('takeflight-conifer-tier', { height, diameterTop: 0, diameterBottom: radius * 2, tessellation: 8, subdivisions: 2 }, scene)
    cone.position.y = base + height / 2
    cone.bakeCurrentTransformIntoVertices()
    paint(cone, (x, y, z) => {
      const rim = Math.min(1, Math.sqrt(x * x + z * z) / radius)
      const k = 0.55 + 0.45 * y + rim * 0.15
      return [0.05 * k, 0.12 * k, 0.06 * k]
    })
    parts.push(cone)
  }
  const tree = Mesh.MergeMeshes(parts, true, true) as Mesh
  tree.name = 'takeflight-conifer'
  tree.material = material
  tree.isPickable = false
  tree.setEnabled(false)
  return tree
}

/** A broadleaf tree, 1 m tall: a lumpy crown of three overlapping, jittered icospheres on a trunk. */
export function buildBroadleaf(scene: Scene, material: PBRMaterial): Mesh {
  const parts: Mesh[] = [trunk(scene, 0.42, 0.07)]
  const lobes: [number, number, number, number][] = [[0, 0.62, 0, 0.34], [0.12, 0.72, 0.08, 0.26], [-0.1, 0.7, -0.08, 0.27]]
  lobes.forEach(([x, y, z, r], index) => {
    const lobe = CreateIcoSphere('takeflight-broadleaf-lobe', { radius: r, subdivisions: 2, flat: false }, scene)
    const positions = lobe.getVerticesData('position') as Float32Array
    for (let i = 0; i < positions.length; i += 3) {
      const n = hash2(Math.round(positions[i] * 40), Math.round(positions[i + 1] * 40) + index * 97, Math.round(positions[i + 2] * 40) + 5) / 4294967296
      const k = 0.86 + n * 0.28
      positions[i] *= k
      positions[i + 1] *= k * 0.85
      positions[i + 2] *= k
    }
    lobe.updateVerticesData('position', positions)
    lobe.position.set(x, y, z)
    lobe.bakeCurrentTransformIntoVertices()
    paint(lobe, (_px, py) => {
      const k = 0.5 + (py - 0.35) * 1.1
      return [0.09 * k, 0.16 * k, 0.06 * k]
    })
    parts.push(lobe)
  })
  const tree = Mesh.MergeMeshes(parts, true, true) as Mesh
  tree.name = 'takeflight-broadleaf'
  const normals: number[] = []
  VertexData.ComputeNormals(tree.getVerticesData('position') as Float32Array, tree.getIndices() as number[], normals)
  tree.setVerticesData('normal', normals)
  tree.material = material
  tree.isPickable = false
  tree.setEnabled(false)
  return tree
}

