import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DELLS_LAYOUT, quarterS, hillY, hillFoot, hillWeight, inPits, groundY, pitRamp } from '../shared/DellsScenery'
import { DELLS_WALL_STRIPE, DELLS_TURN_EDGE, dellsTurnEdge } from '../dells-raceway.js'
import { labTrack, makeConfig } from '../next/sim/config'
import { Track } from '../next/sim/track'

const def = labTrack({ radiusFt: 165, bankDeg: 9, straightBankDeg: 6 }), T = new Track(def, makeConfig(def))
const b = { L: T.L, TURN: T.TURN, P: T.P, HW: T.HW }
const DRAWN = { ...DELLS_LAYOUT, lidar: false }

test('Dells scenery: the hill climbs at 18° from turn 4 round to turn 2 and leaves the back stretch flat', () => {
  const foot = hillFoot(b), s = quarterS(0.5, b)
  const slope = (hillY(s, foot + 12, 0, DRAWN, b) - hillY(s, foot + 2, 0, DRAWN, b)) / 10
  assert.ok(Math.abs(Math.atan(slope) * 180 / Math.PI - 18) < 0.5, `front stretch grade ${(Math.atan(slope) * 180 / Math.PI).toFixed(1)}°`)
  for (const q of [3.75, 1.25, 1.5]) assert.equal(hillWeight(quarterS(q, b), DRAWN, b), 1, `full hill at quarter ${q}`)
  assert.equal(hillY(quarterS(2.5, b), foot + 10, 2, DRAWN, b), 0, 'back stretch flat')
  assert.ok(hillY(s, foot + DRAWN.hill.climb, 0, DRAWN, b) > 9, 'about 9.7 m up')
})

test('Dells scenery: the pit lot lies behind the back stretch, off the hill', () => {
  assert.ok(inPits(quarterS(2.4, b), b.HW + 20, DRAWN, b))
  assert.ok(!inPits(quarterS(0.5, b), b.HW + 20, DRAWN, b))
  assert.equal(hillWeight(quarterS(DRAWN.pits.lot[0], b), DRAWN, b), 0)
})

test('Dells scenery: the pit entrance leaves 15 yards past the middle of turns 1–2 and climbs gently to the top of the slope', () => {
  const wall = 2.5, r = pitRamp(DRAWN, b, wall), foot = hillFoot(b)
  assert.ok(Math.abs(r.s0 - quarterS(1.5, b) - 13.7) < 0.01)
  assert.ok(r.s1 > r.s0 + 8 && r.s1 < quarterS(DRAWN.hill.to, b), `reaches the top at ${(r.s1 - r.s0).toFixed(1)} m`)
  assert.ok(Math.abs(r.lane(r.s1) - r.top) < 0.01, 'ends at the top of the slope')
  assert.ok(Math.abs(groundY(r.s0, r.lane(r.s0), wall, DRAWN, b) - wall) < 0.05, 'starts at the walkway behind the wall')
  const lip = groundY(r.s1, r.top, wall, DRAWN, b) - hillY(r.s1, r.top, wall, DRAWN, b)
  assert.ok(lip >= -0.05 && lip < 1.2, `meets the hilltop (${lip.toFixed(2)} m)`)
  let prev = groundY(r.s0, r.lane(r.s0), wall, DRAWN, b)
  for (let s = r.s0 + 1; s <= r.s0 + 12; s += 1) {
    const y = groundY(s, r.lane(s), wall, DRAWN, b)
    assert.ok(y - prev >= 0 && y - prev < 0.08, `gentle climb at ${s.toFixed(0)}: ${(y - prev).toFixed(3)} m/m`)
    prev = y
  }
  assert.ok(groundY(r.s0 + 5, foot + 25, wall, DRAWN, b) > groundY(r.s0 + 5, r.lane(r.s0 + 5), wall, DRAWN, b), 'cut into the hillside')
  assert.ok(inPits(r.s0 + 2, r.lane(r.s0 + 2), DRAWN, b))
})

test('Dells scenery: through turn 2 the hill tapers down to the wall-top walkway level, then ends before the pit chute', () => {
  const foot = hillFoot(b), wall = 2.5, top = foot + DRAWN.hill.climb
  const full = hillY(quarterS(1.5, b), top, wall, DRAWN, b), mid = hillY(quarterS(1.65, b), top, wall, DRAWN, b)
  assert.ok(mid < full && mid > wall * 0.3, `tapering: ${full.toFixed(1)} m → ${mid.toFixed(1)} m`)
  const sShelf = quarterS(DRAWN.hill.to, b) - (DRAWN.hill.shelf ?? 8) - 0.5
  assert.ok(Math.abs(hillY(sShelf, foot + 0.1, wall, DRAWN, b) - wall) < 0.05, 'level with the wall top at its end')
  assert.ok(hillWeight(sShelf, DRAWN, b) < 0.01)
})

test('Dells scenery: the outside wall is painted in black and white sections of about 20 yards', () => {
  const n = 2 * Math.round(T.P / (2 * DELLS_WALL_STRIPE))
  assert.equal(n % 2, 0)
  assert.ok(Math.abs(T.P / n - 18.3) < 1.5, `section ${(T.P / n).toFixed(1)} m`)
})

test('Dells scenery: the turns get 5 feet of darker concrete and a rumble strip, the straights keep the apron and inside wall', () => {
  assert.ok(Math.abs(DELLS_TURN_EDGE.concrete - 1.524) < 0.01, '5 feet of concrete (3 feet and 2 more)')
  assert.ok(DELLS_TURN_EDGE.concreteTint < 0xffffff && DELLS_TURN_EDGE.concreteTint > 0x808080, 'darker grey, still lighter than the asphalt')
  const edge = dellsTurnEdge(b)
  for (const q of [1.05, 1.5, 1.95, 3.05, 3.5, 3.95]) assert.equal(edge.k(quarterS(q, b)), 1, `full turn edge at quarter ${q}`)
  for (const q of [0.5, 2.5]) assert.equal(edge.k(quarterS(q, b)), 0, `plain apron at quarter ${q}`)
  for (const [a, z] of edge.straights) for (let s = a; s <= z; s += 1) assert.ok(edge.k(s) < 1e-9, `inside wall only where the apron is plain (s ${s})`)
})

test('Dells scenery: the land around the track is the real lidar ground, meeting the walkway and keeping the real rises', async () => {
  const { lidarY, lidarRel, LIDAR_REACH } = await import('../shared/DellsScenery')
  const foot = hillFoot(b), wall = 1.6
  for (const q of [0, 0.5, 1.25, 2.5, 3.25]) {
    const s = quarterS(q, b)
    assert.ok(Math.abs(hillY(s, foot, wall, DELLS_LAYOUT, b) - Math.max(0.05, wall + lidarRel(q, 0))) < 1e-9, `meets the walkway at quarter ${q}`)
    assert.ok(Math.abs(lidarRel(q, 0)) < 0.6, `the wall's own ground at quarter ${q}`)
    for (let d = 0; d <= LIDAR_REACH; d += 5) { const y = lidarY(s, foot + d, wall, b); assert.ok(y >= 0 && y < 16, `height ${y} at ${d} m`) }
    assert.ok(lidarY(s, foot + LIDAR_REACH, wall, b) < 1e-9, 'eases down to the flat land at the edge')
  }
  assert.ok(hillY(quarterS(0.5, b), foot + 12, wall, DELLS_LAYOUT, b) > wall + 1, 'the bank rises behind the front-stretch bleachers')
  assert.ok(hillY(quarterS(1.75, b), foot + 100, wall, DELLS_LAYOUT, b) > wall + 4, 'the high ground past turn 2')
  assert.ok(hillY(quarterS(3.25, b), foot + 30, wall, DELLS_LAYOUT, b) < wall - 1, 'the low ground behind turns 3 and 4')
})

test('Dells scenery: the infield has its pit road ring, the turn 4 entry and turn 1 exit, and the checkered area at the finish line', async () => {
  const { dellsInfield, DELLS_INFIELD } = await import('../shared/DellsScenery')
  const F = dellsInfield(b, 1.5, 20)
  assert.ok(F.outerWall(quarterS(0.5, b)) < -F.edge - 5, 'a grass strip inside the racing surface')
  assert.ok(F.outerWall(quarterS(2.5, b)) < F.outerWall(quarterS(0.5, b)) - 2, 'a wider grass strip down the back stretch')
  for (const q of [0.5, 1.5, 2.5, 3.5]) {
    const s = quarterS(q, b), road = F.roadOut(s) - F.roadIn(s)
    assert.ok(road > DELLS_INFIELD.ringBack - 0.5 && road <= DELLS_INFIELD.ringFront + 0.01, `pit road ${road.toFixed(1)} m wide at quarter ${q}`)
    assert.ok(F.pad(s) > -F.R + 5, `centre pad left at quarter ${q}`)
  }
  const width = (q: number) => F.roadOut(quarterS(q, b)) - F.roadIn(quarterS(q, b))
  assert.ok(width(0.5) > width(1.5) + 3 && width(1.5) > width(2.5) + 2, 'widest down the front stretch for the stalls, a narrow lane down the back stretch')
  assert.equal(F.back(quarterS(2.5, b)), 1); assert.equal(F.back(quarterS(0.5, b)), 0)
  for (const ln of F.lanes) {
    assert.ok(ln.open[1] > ln.open[0], 'an opening in the pit road wall')
    const ends = [ln.lat(ln.s0), ln.lat(ln.s1)]
    assert.ok(ends.some(l => l > -b.HW - 2) && ends.some(l => l < F.roadOut(ln.s0) || l < F.roadOut(ln.s1)), 'runs from the track to the pit road')
  }
  assert.ok(F.checker.s0 < 20 && F.checker.s1 > 20 && F.checker.lat0 < -F.edge && F.checker.lat1 > F.outerWall(20), 'checkered on the grass at the finish line')
  const small = dellsInfield({ ...b, TURN: Math.PI * 25 }, 1.5, 0)
  assert.ok(small.pad(0) > -small.R, 'fits a small corner radius')
  assert.equal(DELLS_LAYOUT.pits.exit[1], 2.5, 'pit lane rejoins the track in the middle of the back stretch')
})

test('Dells scenery: drawings inside the track are left out, the pit exit is an opening in the wall', async () => {
  const { shownItems } = await import('../shared/DellsScenery')
  const { dellsWallGaps, gapRuns } = await import('../dells-raceway.js')
  const items = [
    { id: 'a', kind: 'infield', name: 'Infield', q: 0.5, lat: -40, yaw: 0, w: 100, d: 40, h: 0, rise: 0, color: '#888888', surface: 'dirt' },
    { id: 'b', kind: 'building', name: 'Shed', q: 2.5, lat: 40, yaw: 0, w: 8, d: 6, h: 3, rise: 0, color: '#ffffff', surface: 'concrete' },
  ] as const
  assert.deepEqual(shownItems({ ...DELLS_LAYOUT, items: items as never }, b).map(it => it.id), ['b'])
  const gaps = dellsWallGaps(DELLS_LAYOUT, b), x1 = quarterS(DELLS_LAYOUT.pits.exit[1], b)
  assert.ok(gaps[0][0] < x1 - 10 && gaps[0][1] > x1, 'the opening ends where the exit lane meets the track')
  const runs = gapRuns(0, b.P, gaps)
  assert.equal(runs.length, 2); assert.equal(runs[0][1], gaps[0][0]); assert.equal(runs[1][0], gaps[0][1])
})
