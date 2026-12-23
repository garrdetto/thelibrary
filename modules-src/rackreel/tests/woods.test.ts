import assert from 'node:assert/strict'
import test from 'node:test'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { FreeCamera } from '@babylonjs/core/Cameras/freeCamera'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { Scene } from '@babylonjs/core/scene'
import { Woods } from '../world/Woods'
import type { Planting } from '../world/Woods'

function world() {
  const scene = new Scene(new NullEngine())
  const camera = new FreeCamera('eye', new Vector3(0, 2, -40), scene)
  camera.setTarget(new Vector3(0, 2, 40))
  camera.computeWorldMatrix(true)
  scene.activeCamera = camera
  const material = new StandardMaterial('leaf', scene)
  const near = CreateBox('near', {}, scene)
  const far = CreateBox('far', {}, scene)
  const row = (name: string, z: number, count: number): Planting => {
    const matrices = new Float32Array(count * 16)
    for (let i = 0; i < count; i++) matrices.set([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, i - count / 2, 0, z, 1], i * 16)
    return { name, matrices, steps: [50, 200], shadow: 1, parts: [{ name: 'crown', meshes: [near, far], material, tints: new Float32Array(count * 4).fill(1) }] }
  }
  const drawn = (name: string) => [0, 1].map((level) => scene.getMeshByName(`woods-${name}-crown-${level}`)).map((mesh) => (mesh && 'thinInstanceCount' in mesh ? Number(mesh.thinInstanceCount) : -1))
  return { scene, row, drawn }
}

test('groups of one kind share meshes and can be taken away again', () => {
  const { scene, row, drawn } = world()
  const woods = new Woods(scene, [row('fir', 0, 6)], 240)
  woods.update()
  assert.deepEqual(drawn('fir'), [6, 0])
  const meshes = scene.meshes.length
  const group = woods.add(row('fir', 60, 10))
  assert.ok(group)
  assert.equal(scene.meshes.length, meshes)
  woods.update()
  assert.deepEqual(drawn('fir'), [6, 10])
  assert.equal(woods.casters.length, 1)
  assert.equal(woods.casters[0].thinInstanceCount, 16)
  woods.remove(new Set([group]))
  woods.update()
  assert.deepEqual(drawn('fir'), [6, 0])
  assert.equal(woods.casters[0].thinInstanceCount, 6)
})

test('an empty planting makes nothing', () => {
  const { scene, row } = world()
  const before = scene.meshes.length
  const woods = new Woods(scene, [], 240)
  assert.equal(woods.add(row('fir', 0, 0)), null)
  assert.equal(scene.meshes.length, before)
})
