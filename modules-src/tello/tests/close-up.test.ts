import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ContactStrips } from '../world/ContactShade'
import { growPatch } from '../world/LawnGrass'
import { insideBuilding } from '../world/Clearance'
import { land } from '../../foxlake/tests/montello-land'

const none = { at: () => null }

test('contact shade fades from the wall to nothing', () => {
  const strips = new ContactStrips()
  const row = (z: number): [number, number, number][] => [[0, 0, z], [2, 0, z], [4, 0, z]]
  strips.ribbon([row(0), row(0.5), row(1)], [0.5, 0.2, 0])
  const [cell] = strips.cells.values()
  assert.equal(cell.positions.length / 3, 9)
  assert.equal(cell.indices.length, 2 * 2 * 6)
  assert.deepEqual([cell.colors[3], cell.colors[15], cell.colors[27]], [0.5, 0.2, 0])
})

test('blades stand on lawns only: none on pavement, in a building or in the water', () => {
  let blades = 0
  for (let px = -90; px < -60; px += 3) for (let pz = 25; pz < 55; pz += 3) {
    const { tufts } = growPatch(land, none, none, px, pz)
    for (let k = 0; k < tufts.length; k += 9) {
      const x = tufts[k], z = tufts[k + 2]
      blades++
      assert.ok(land.clearAt(x, z) > 0, `on pavement at ${x}, ${z}`)
      assert.ok(insideBuilding(land, x, z) <= 0, `in a building at ${x}, ${z}`)
      assert.equal(land.waterAt(x, z), null)
    }
  }
  assert.ok(blades > 500, `${blades} squares of blades`)
})

test('a sidewalk laid over the lawn has no blades, the turf strip beside it has', () => {
  const walk = { at: () => 5 }
  assert.equal(growPatch(land, walk, none, -80, 40).tufts.length, 0)
  const spots = [-80, -77, -74, -71].map((px) => growPatch(land, walk, walk, px, 40).tufts.length)
  assert.ok(Math.max(...spots) > 0)
})
