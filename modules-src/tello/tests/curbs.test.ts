import assert from 'node:assert/strict'
import test from 'node:test'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { Scene } from '@babylonjs/core/scene'
import type { Mats } from '../../foxlake/fp/core/Tex'
import { land } from '../../foxlake/tests/montello-land'
import { mainIsland } from '../data/Streets'
import { buildCurbs } from '../world/Curbs'
import { Floor } from '../world/Floor'
import { islandStations } from '../world/Island'
import { pointInRing } from '../world/Poly'
import { buildStreetPaint } from '../world/StreetPaint'

const context = () => new Proxy({}, {
  get: (_target, key) => (String(key).endsWith('ImageData') ? () => ({ data: new Uint8ClampedArray(4 * 1024 * 1024) }) : () => ({ addColorStop: () => {} })),
  set: () => true,
})

test('a curb is level with the sidewalk behind it all over town, driveways and corners included', async () => {
  Object.assign(globalThis, { document: { createElement: () => ({ getContext: context, width: 0, height: 0 }) } })
  const scene = new Scene(new NullEngine())
  const material = new StandardMaterial('stand-in', scene)
  const walks = new Floor(land)
  await buildStreetPaint(scene, land, undefined, walks)
  const steps: number[] = []
  const look = (c: readonly (readonly [number, number])[], y: readonly number[]) => {
    const x = (c[2][0] + c[3][0]) / 2, z = (c[2][1] + c[3][1]) / 2, dx = x - (c[0][0] + c[1][0]) / 2, dz = z - (c[0][1] + c[1][1]) / 2
    const len = Math.hypot(dx, dz) || 1
    const walk = walks.at(x + (dx / len) * 0.12, z + (dz / len) * 0.12)
    if (walk !== null) steps.push(Math.abs(walk - (y[2] + y[3]) / 2))
  }
  const floor = {
    at: (x: number, z: number) => walks.at(x, z),
    quad: (c: readonly (readonly [number, number])[], over: readonly number[]) => look(c, c.map(([x, z], k) => land.heightAt(x, z) + over[k])),
    raised: look,
  } as unknown as Floor
  const mats = { textured: () => material } as unknown as Mats
  // The curbs are measured as they are laid; turning them into meshes needs a real renderer.
  assert.throws(() => buildCurbs(new TransformNode('root', scene), mats, land, () => {}, floor), /renderer not ready/)
  assert.ok(steps.length > 1500, `${steps.length} pieces of curb lie beside a sidewalk`)
  const high = steps.filter((d) => d > 0.03).length
  console.log(`# ${high} of ${steps.length} pieces step by more than 3 cm, worst ${Math.max(...steps).toFixed(3)} m`)
  assert.ok(high / steps.length < 0.01, `${high} of ${steps.length} pieces of curb step more than 3 cm`)
})

test('the island has one closed curb whose section faces into it', () => {
  const ring = mainIsland(), around = islandStations(ring)
  assert.deepEqual(around[0], around[around.length - 1])
  let inside = 0
  for (const s of around) if (pointInRing(ring, s.x + s.nx * 0.12, s.z + s.nz * 0.12)) inside++
  assert.ok(inside / around.length > 0.9, `${inside} of ${around.length} stations face in`)
  for (let i = 0; i + 1 < around.length; i++) assert.ok(Math.hypot(around[i + 1].x - around[i].x, around[i + 1].z - around[i].z) < 1.6)
})
