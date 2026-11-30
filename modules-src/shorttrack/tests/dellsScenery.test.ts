import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DELLS_LAYOUT, quarterS, hillY, hillFoot, hillWeight, inPits, groundY, pitRamp } from '../shared/DellsScenery'
import { DELLS_WALL_STRIPE, DELLS_TURN_EDGE, dellsTurnEdge } from '../dells-raceway.js'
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
  assert.equal(hillWeight(quarterS(DELLS_LAYOUT.pits.lot[0], b), DELLS_LAYOUT, b), 0)
})

test('Dells scenery: the pit entrance leaves 15 yards past the middle of turns 1–2 and climbs gently to the top of the slope', () => {
  const wall = 2.5, r = pitRamp(DELLS_LAYOUT, b, wall), foot = hillFoot(b)
  assert.ok(Math.abs(r.s0 - quarterS(1.5, b) - 13.7) < 0.01)
  assert.ok(r.s1 > r.s0 + 8 && r.s1 < quarterS(DELLS_LAYOUT.hill.to, b), `reaches the top at ${(r.s1 - r.s0).toFixed(1)} m`)
  assert.ok(Math.abs(r.lane(r.s1) - r.top) < 0.01, 'ends at the top of the slope')
  assert.ok(Math.abs(groundY(r.s0, r.lane(r.s0), wall, DELLS_LAYOUT, b) - wall) < 0.05, 'starts at the walkway behind the wall')
  const lip = groundY(r.s1, r.top, wall, DELLS_LAYOUT, b) - hillY(r.s1, r.top, wall, DELLS_LAYOUT, b)
  assert.ok(lip >= -0.05 && lip < 1.2, `meets the hilltop (${lip.toFixed(2)} m)`)
  let prev = groundY(r.s0, r.lane(r.s0), wall, DELLS_LAYOUT, b)
  for (let s = r.s0 + 1; s <= r.s0 + 12; s += 1) {
    const y = groundY(s, r.lane(s), wall, DELLS_LAYOUT, b)
    assert.ok(y - prev >= 0 && y - prev < 0.08, `gentle climb at ${s.toFixed(0)}: ${(y - prev).toFixed(3)} m/m`)
    prev = y
  }
  assert.ok(groundY(r.s0 + 5, foot + 25, wall, DELLS_LAYOUT, b) > groundY(r.s0 + 5, r.lane(r.s0 + 5), wall, DELLS_LAYOUT, b), 'cut into the hillside')
  assert.ok(inPits(r.s0 + 2, r.lane(r.s0 + 2), DELLS_LAYOUT, b))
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

test('Dells scenery: the turns get 3 feet of concrete and a rumble strip, the straights keep the apron and inside wall', () => {
  assert.ok(Math.abs(DELLS_TURN_EDGE.concrete - 0.914) < 0.01, '3 feet of concrete')
  const edge = dellsTurnEdge(b)
  for (const q of [1.05, 1.5, 1.95, 3.05, 3.5, 3.95]) assert.equal(edge.k(quarterS(q, b)), 1, `full turn edge at quarter ${q}`)
  for (const q of [0.5, 2.5]) assert.equal(edge.k(quarterS(q, b)), 0, `plain apron at quarter ${q}`)
  for (const [a, z] of edge.straights) for (let s = a; s <= z; s += 1) assert.ok(edge.k(s) < 1e-9, `inside wall only where the apron is plain (s ${s})`)
})
