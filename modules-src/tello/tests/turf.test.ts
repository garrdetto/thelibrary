import assert from 'node:assert/strict'
import test from 'node:test'
import type { TelloLand } from '../region'
import { upwardNormals } from '../world/Roads'
import { Turf } from '../world/Turf'

const flat = { heightAt: () => 0 } as unknown as TelloLand
type Piece = { c: [number, number][]; ys: number[] }

test('turf clear of pavement is laid as it came', async () => {
  const turf = new Turf(flat), out: Piece[] = []
  turf.quad([[0, 0], [4, 0], [4, 2], [0, 2]], [0.2, 0.2, 0.14, 0.14])
  assert.equal(await turf.lay({ at: () => null }, (c, ys) => out.push({ c, ys })), 0)
  assert.equal(out.length, 1)
})

test('turf is tucked under a sidewalk and a street that cross it', async () => {
  const turf = new Turf(flat), out: Piece[] = []
  turf.quad([[0, 0], [8, 0], [8, 2], [0, 2]], [0.2, 0.2, 0.2, 0.2])
  const at = (x: number) => (x > 2 && x < 3.5 ? 0.15 : x > 6 ? 0.05 : null)
  assert.equal(await turf.lay({ at }, (c, ys) => out.push({ c, ys })), 1)
  let clear = 0
  for (const { c, ys } of out) c.forEach(([x], k) => {
    const top = at(x)
    if (top !== null) assert.ok(ys[k] < top, `turf at ${x} is ${ys[k]} high on pavement at ${top}`)
    else if (Math.abs(ys[k] - 0.2) < 1e-9) clear++
  })
  assert.ok(clear > 10, 'the rest of the strip keeps its height')
})

test('a road that doubles back still has a normal everywhere, pointing up', () => {
  // Two strips joined along one edge, the second folded back over the first.
  const positions = Float32Array.from([0, 0, 0, 0, 0, 2, 4, 0, 0, 4, 0, 2, 1, 0, 0, 1, 0, 2])
  const normals = upwardNormals(positions, [0, 1, 2, 2, 1, 3, 2, 3, 4, 4, 3, 5])
  for (let i = 0; i < normals.length; i += 3) assert.ok(normals[i + 1] > 0.99, `normal ${i / 3} is ${normals.slice(i, i + 3).join()}`)
})
