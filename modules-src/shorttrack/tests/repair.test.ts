import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { dentParts, undentParts } from '../body-dents.js'
import { createCar } from '../next/sim/car'
import { repairCar } from '../next/sim/physics'
import type { World } from '../next/sim/world'

test('a repair takes every dent and scuff out of the body', () => {
  const geo = new THREE.SphereGeometry(1, 24, 16)
  geo.setAttribute('color', new THREE.BufferAttribute(new Float32Array(geo.attributes.position.count * 3).fill(1), 3))
  const pos0 = Float32Array.from(geo.attributes.position.array), nor0 = Float32Array.from(geo.attributes.normal.array)
  const parts = [{ geo, orig: Float32Array.from(pos0), scuff: true }]
  for (let k = 0; k < 4; k++) assert.ok(dentParts(parts, [1, 0.1 * k, 0], [-1, 0, 0], 1, 20) > 0)
  assert.notDeepEqual(Float32Array.from(geo.attributes.position.array), pos0)
  undentParts(parts)
  assert.deepEqual(Float32Array.from(geo.attributes.position.array), pos0)
  assert.deepEqual(Float32Array.from(geo.attributes.normal.array), nor0)
  assert.ok((geo.attributes.color.array as Float32Array).every((c) => c === 1))
  assert.ok(dentParts(parts, [1, 0, 0], [-1, 0, 0], 1, 20) > 0, 'dents again after a repair')
})

test('repairCar clears all four damage zones and tells the renderer', () => {
  const c = createCar('p', { local: true, player: true })
  Object.assign(c.dmg, { f: 40, r: 12, l: 70, rt: 5 })
  const w = { events: [] } as unknown as World
  repairCar(w, c)
  assert.deepEqual(c.dmg, { f: 0, r: 0, l: 0, rt: 0 })
  assert.deepEqual(w.events, [{ t: 'repair', id: 'p' }])
})
