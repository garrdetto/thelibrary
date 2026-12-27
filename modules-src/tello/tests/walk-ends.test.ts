import test from 'node:test'
import assert from 'node:assert/strict'
import { reachPavement } from '../world/WalkEnds'
import type { Station } from '../world/Stations'

const at = (x: number): Station => ({ x, z: 0, sx: 0, sz: 1, along: x, miter: 1 })

test('a sidewalk is carried on to both edges of a driveway that crosses it', () => {
  const paved = (x: number) => x > 5.2 && x < 10.4
  const line = [0, 4, 8, 12, 16].map(at)
  const { stations, drop } = reachPavement(line, line.map((s) => paved(s.x)), paved)
  assert.equal(stations.length, 7)
  assert.deepEqual(drop, [false, false, false, true, false, false, false])
  assert.ok(Math.abs(stations[2].x - 5.2) < 0.05 && Math.abs(stations[4].x - 10.4) < 0.05)
  for (let i = 1; i < stations.length; i++) assert.ok(stations[i].along > stations[i - 1].along)
})

test('a sidewalk stopped by a wall ends where it did', () => {
  const line = [0, 4, 8].map(at)
  assert.equal(reachPavement(line, [false, true, true], () => false).stations.length, 3)
})
