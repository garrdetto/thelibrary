import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DELLS_LAYOUT, quarterS, hillY, hillFoot, hillWeight, inPits } from '../shared/DellsScenery'
import { DELLS_WALL_STRIPE } from '../dells-raceway.js'
import { labTrack, makeConfig } from '../next/sim/config'
import { Track } from '../next/sim/track'

const def = labTrack({ radiusFt: 165, bankDeg: 9, straightBankDeg: 6 }), T = new Track(def, makeConfig(def))
const b = { L: T.L, TURN: T.TURN, P: T.P, HW: T.HW }

test('Dells scenery: the hill climbs at 18° from turn 4 round to turn 2 and leaves the back stretch flat', () => {
  const foot = hillFoot(b), s = quarterS(0.5, b)
  const slope = (hillY(s, foot + 12, 0, DELLS_LAYOUT, b) - hillY(s, foot + 2, 0, DELLS_LAYOUT, b)) / 10
  assert.ok(Math.abs(Math.atan(slope) * 180 / Math.PI - 18) < 0.5, `front stretch grade ${(Math.atan(slope) * 180 / Math.PI).toFixed(1)}°`)
  for (const q of [3.75, 1.25, 1.5]) assert.equal(hillWeight(quarterS(q, b), DELLS_LAYOUT, b), 1, `full hill at quarter ${q}`)
  assert.equal(hillY(quarterS(2.5, b), foot + 10, 2, DELLS_LAYOUT, b), 0, 'back stretch flat')
  assert.ok(hillY(s, foot + DELLS_LAYOUT.hill.climb, 0, DELLS_LAYOUT, b) > 9, 'about 9.7 m up')
})

test('Dells scenery: the pit lot lies behind the back stretch, off the hill', () => {
  assert.ok(inPits(quarterS(2.4, b), b.HW + 20, DELLS_LAYOUT, b))
  assert.ok(!inPits(quarterS(0.5, b), b.HW + 20, DELLS_LAYOUT, b))
  for (const q of [DELLS_LAYOUT.pits.entry[0], DELLS_LAYOUT.pits.lot[0]]) assert.equal(hillWeight(quarterS(q, b), DELLS_LAYOUT, b), 0)
})

test('Dells scenery: through turn 2 the hill tapers down to the wall-top walkway level, then ends before the pit chute', () => {
  const foot = hillFoot(b), wall = 2.5, top = foot + DELLS_LAYOUT.hill.climb
  const full = hillY(quarterS(1.5, b), top, wall, DELLS_LAYOUT, b), mid = hillY(quarterS(1.65, b), top, wall, DELLS_LAYOUT, b)
  assert.ok(mid < full && mid > wall * 0.3, `tapering: ${full.toFixed(1)} m → ${mid.toFixed(1)} m`)
  const sShelf = quarterS(DELLS_LAYOUT.hill.to, b) - (DELLS_LAYOUT.hill.shelf ?? 8) - 0.5
  assert.ok(Math.abs(hillY(sShelf, foot + 0.1, wall, DELLS_LAYOUT, b) - wall) < 0.05, 'level with the wall top at its end')
  assert.ok(hillWeight(sShelf, DELLS_LAYOUT, b) < 0.01)
})

test('Dells scenery: the outside wall is painted in black and white sections of about 20 yards', () => {
  const n = 2 * Math.round(T.P / (2 * DELLS_WALL_STRIPE))
  assert.equal(n % 2, 0)
  assert.ok(Math.abs(T.P / n - 18.3) < 1.5, `section ${(T.P / n).toFixed(1)} m`)
})
