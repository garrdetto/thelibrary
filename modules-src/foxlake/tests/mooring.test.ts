import assert from 'node:assert/strict'
import { test } from 'node:test'
import { site } from './montello-land'

const DOCK_HALF = 1
const BOAT_HALF_LENGTH = 3.2
const BOAT_HALF_BEAM = 1.3

test('the boat lies alongside the dock without touching it', () => {
  const { start, end } = site.dock
  const length = Math.hypot(end.x - start.x, end.z - start.z)
  const along = { x: (end.x - start.x) / length, z: (end.z - start.z) / length }
  const bow = { x: Math.sin(site.boatHeading), z: Math.cos(site.boatHeading) }
  for (const f of [-1, 0, 1]) {
    for (const s of [-1, 1]) {
      const x = site.boat.x + bow.x * f * BOAT_HALF_LENGTH + bow.z * s * BOAT_HALF_BEAM - start.x
      const z = site.boat.z + bow.z * f * BOAT_HALF_LENGTH - bow.x * s * BOAT_HALF_BEAM - start.z
      assert.ok(Math.abs(x * along.z - z * along.x) > DOCK_HALF, `corner ${f}, ${s}`)
    }
  }
})
