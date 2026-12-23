import assert from 'node:assert/strict'
import test from 'node:test'
import { TIMBER_SPAN, pieces, timberGrain } from '../world/TimberGrain'

/** A box from (x, y, z) with sides (w, h, d), corners shared. */
function box(at: number[], size: number[], base = 0): { positions: number[]; indices: number[] } {
  const positions: number[] = []
  for (let i = 0; i < 8; i++) positions.push(at[0] + (i & 1 ? size[0] : 0), at[1] + (i & 2 ? size[1] : 0), at[2] + (i & 4 ? size[2] : 0))
  const quads = [[0, 1, 3, 2], [4, 6, 7, 5], [0, 4, 5, 1], [2, 3, 7, 6], [0, 2, 6, 4], [1, 5, 7, 3]]
  return { positions, indices: quads.flatMap(([a, b, c, d]) => [a, b, c, a, c, d].map((v) => v + base)) }
}

const stretch = (mesh: { positions: number[]; indices: number[] }): number[] => {
  const { uv, from, indices } = timberGrain(mesh)
  const ratios: number[] = []
  for (let t = 0; t < indices.length; t += 3) for (let k = 0; k < 3; k++) {
    const a = indices[t + k], b = indices[t + (k + 1) % 3]
    const far = Math.hypot(...[0, 1, 2].map((c) => mesh.positions[from[a] * 3 + c] - mesh.positions[from[b] * 3 + c]))
    ratios.push(Math.hypot(uv[a * 2] - uv[b * 2], uv[a * 2 + 1] - uv[b * 2 + 1]) * TIMBER_SPAN / far)
  }
  return ratios
}

test('separate boards are separate pieces', () => {
  const a = box([0, 0, 0], [2, 0.05, 0.2]), b = box([0, 0, 0.3], [2, 0.05, 0.2], 8)
  assert.equal(pieces([...a.positions, ...b.positions], [...a.indices, ...b.indices]).count, 2)
})

test('the grain covers every face of a board at its true size', () => {
  for (const size of [[2, 0.05, 0.2], [0.2, 2.4, 0.05], [0.14, 0.14, 3]]) for (const r of stretch(box([1, 2, 3], size))) assert.ok(Math.abs(r - 1) < 0.02, `${size}: ${r}`)
})

test('the grain runs down the longest side', () => {
  const mesh = box([0, 0, 0], [3, 0.1, 0.2])
  const { uv, from } = timberGrain(mesh)
  const along = [...from].map((v, i) => [mesh.positions[v * 3], uv[i * 2 + 1]])
  const span = Math.max(...along.map((p) => p[1])) - Math.min(...along.map((p) => p[1]))
  assert.ok(span >= 3 / TIMBER_SPAN - 1e-6)
})

test('stone and metal keep one plain texel', () => {
  const mesh = box([0, 0, 0], [1, 1, 1])
  const { uv } = timberGrain({ ...mesh, colors: new Float32Array(32).fill(0.4) })
  assert.ok(uv.every((v) => v === 0.5))
})
