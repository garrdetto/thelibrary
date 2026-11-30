import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DELLS_LAYOUT, DELLS_LIMITS, groundY, hillFoot, hillY, normalizeDellsLayout, quarterS } from '../shared/DellsScenery'
import { labTrack, makeConfig } from '../next/sim/config'
import { Track } from '../next/sim/track'

const def = labTrack({ radiusFt: 165, bankDeg: 9, straightBankDeg: 6 }), T = new Track(def, makeConfig(def))
const b = { L: T.L, TURN: T.TURN, P: T.P, HW: T.HW }
const area = { id: 'a', name: 'Back hill', from: 2.2, to: 2.8, inner: 30, outer: 50, height: 6, grade: 30 }

test('Track builder: a raised area stands at its height and falls away at its grade', () => {
  const layout = normalizeDellsLayout({ ...DELLS_LAYOUT, areas: [area] }), s = quarterS(2.5, b)
  assert.ok(Math.abs(groundY(s, 40, 0, layout, b) - 6) < 1e-9)
  const slope = (groundY(s, 52, 0, layout, b) - groundY(s, 56, 0, layout, b)) / 4
  assert.ok(Math.abs(slope - Math.tan(Math.PI / 6)) < 1e-6, `slope ${slope}`)
  assert.equal(groundY(s, 70, 0, layout, b), 0)
  assert.equal(groundY(s, hillFoot(b) - 0.5, 0, layout, b), 0, 'the track and walkway never move')
})

test('Track builder: a lowered area digs into the hill and no area leaves the built-in hill changed elsewhere', () => {
  const s = quarterS(0.5, b), dig = { ...area, from: 0.4, to: 0.6, inner: hillFoot(b) + 25, outer: hillFoot(b) + 35, height: -3 }
  const layout = normalizeDellsLayout({ ...DELLS_LAYOUT, areas: [dig] })
  assert.ok(Math.abs(groundY(s, hillFoot(b) + 30, 0, layout, b) + 3) < 1e-9)
  const far = quarterS(1.9, b)
  assert.equal(groundY(far, hillFoot(b) + 10, 1, layout, b), hillY(far, hillFoot(b) + 10, 1, DELLS_LAYOUT, b))
})

test('Track builder: saved layouts are kept inside the limits', () => {
  const l = normalizeDellsLayout({ hill: { gradeDeg: 400 }, boards: { rows: -3 }, metal: { width: 1e6 }, areas: Array.from({ length: 99 }, () => ({ ...area, height: 1e3 })) })
  assert.equal(l.hill.gradeDeg, DELLS_LIMITS.gradeDeg[1])
  assert.equal(l.boards.rows, DELLS_LIMITS.rows[0])
  assert.equal(l.metal.width, DELLS_LIMITS.width[1])
  assert.equal(l.areas?.length, DELLS_LIMITS.areas)
  assert.equal(l.areas?.[0].height, DELLS_LIMITS.areaHeight[1])
  assert.deepEqual(normalizeDellsLayout(null).hill, DELLS_LAYOUT.hill)
})
