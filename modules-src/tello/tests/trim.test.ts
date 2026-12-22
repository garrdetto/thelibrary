import assert from 'node:assert/strict'
import { test } from 'node:test'
import { MeshBuilder } from '../../foxlake/fp/core/Geo'
import { FASCIA, edgeBoard } from '../world/Buildings'

test('a fascia board hangs from the roof edge, faces out and covers the roof sheet', () => {
  const b = new MeshBuilder()
  edgeBoard(b, [0, 5, 0], [4, 5, 0], FASCIA, [0, 0, 1])
  assert.equal(b.vertexCount, 4)
  const ys = []
  for (let i = 1; i < b.pos.length; i += 3) ys.push(b.pos[i])
  assert.ok(Math.max(...ys) > 5, 'the board rises a little above the edge')
  assert.ok(Math.abs(Math.min(...ys) - (Math.max(...ys) - FASCIA)) < 1e-6, 'and hangs its full height below it')
  for (let i = 2; i < b.nrm.length; i += 3) assert.ok(b.nrm[i] > 0.99, 'normals face the way out')
})

test('a rake board follows a sloped gable edge', () => {
  const b = new MeshBuilder()
  edgeBoard(b, [0, 4, 0], [0, 7, 3], 0.16, [1, 0, 0])
  assert.equal(b.vertexCount, 4)
  for (let i = 0; i < b.nrm.length; i += 3) assert.ok(b.nrm[i] > 0.99)
})
