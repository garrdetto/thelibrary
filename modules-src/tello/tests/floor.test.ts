import assert from 'node:assert/strict'
import test from 'node:test'
import type { TelloLand } from '../region'
import { Floor } from '../world/Floor'

const flat = () => ({ heightAt: (x: number) => x * 0.1, floor: null }) as unknown as TelloLand

test('a raised piece is found inside its edges, at its own height over sloping ground, whichever way round its corners run', () => {
  for (const corners of [[[0, 0], [10, 0], [10, 2], [0, 2]], [[0, 2], [10, 2], [10, 0], [0, 0]]] as [number, number][][]) {
    const floor = new Floor(flat())
    floor.quad(corners, [0.2, 0.2, 0.2, 0.2])
    assert.equal(floor.triangles, 2)
    assert.ok(Math.abs(floor.at(5, 1)! - 0.7) < 1e-6)
    assert.equal(floor.at(5, 3), null)
    assert.equal(floor.at(-900, 40), null)
  }
})

test('the highest of two overlapping pieces is stood on, and slivers are left out', () => {
  const floor = new Floor(flat())
  floor.quad([[-4, -4], [4, -4], [4, 4], [-4, 4]], [0.06, 0.06, 0.06, 0.06])
  floor.quad([[-1, -1], [1, -1], [1, 1], [-1, 1]], [0.2, 0.2, 0.2, 0.2])
  floor.quad([[0, 0], [1, 0], [1, 0], [0, 0]], [9, 9, 9, 9])
  assert.ok(Math.abs(floor.at(0, 0)! - 0.2) < 1e-6)
  assert.ok(Math.abs(floor.at(3, 0)! - 0.36) < 1e-6)
})

test('the solid ground is wound upwards in the physics frame', async () => {
  const land = flat(), floor = new Floor(land)
  floor.quad([[0, 0], [10, 0], [10, 2], [0, 2]], [0.2, 0.2, 0.2, 0.2])
  floor.quad([[0, 6], [10, 6], [10, 4], [0, 4]], [0.2, 0.2, 0.2, 0.2])
  let checked = 0
  await floor.finish({ addGroundMesh: (p: Float32Array, t: Uint32Array) => {
    for (let k = 0; k < t.length; k += 3) {
      const [a, b, c] = [t[k] * 3, t[k + 1] * 3, t[k + 2] * 3]
      const up = (p[b + 2] - p[a + 2]) * (p[c] - p[a]) - (p[b] - p[a]) * (p[c + 2] - p[a + 2])
      assert.ok(up > 0)
      checked++
    }
  } } as never)
  assert.equal(checked, 4)
  assert.equal(land.floor, floor)
})
