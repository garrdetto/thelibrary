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

test('Dells scenery: the turns get 5 feet of concrete and a ribbed yellow rumble strip, the straights a yellow line', () => {
  assert.ok(Math.abs(DELLS_TURN_EDGE.concrete - 1.524) < 0.01, '5 feet of concrete (3 feet and 2 more)')
  assert.ok(DELLS_TURN_EDGE.concreteTint < 0xffffff && DELLS_TURN_EDGE.concreteTint > 0x808080, 'grey, lighter than the asphalt')
  assert.ok(DELLS_TURN_EDGE.strip > 1.2 && DELLS_TURN_EDGE.strip < 1.6, `rumble strip ${DELLS_TURN_EDGE.strip} m wide`)
  assert.ok(DELLS_TURN_EDGE.band > 0.2 && DELLS_TURN_EDGE.band < DELLS_TURN_EDGE.strip / 2, 'a solid yellow band on the track side, ribs across the rest')
  assert.ok(DELLS_TURN_EDGE.rib > 0.2 && DELLS_TURN_EDGE.rib < 0.5, 'narrow ribs')
  const edge = dellsTurnEdge(b)
  for (const q of [1.05, 1.5, 1.95, 3.05, 3.5, 3.95]) assert.equal(edge.k(quarterS(q, b)), 1, `full turn edge at quarter ${q}`)
  for (const q of [0.5, 2.5]) assert.equal(edge.k(quarterS(q, b)), 0, `plain edge at quarter ${q}`)
  for (const [a, z] of edge.straights) for (let s = a; s <= z; s += 1) assert.ok(edge.k(s) < 1e-9, `no rumble strip on the straights (s ${s})`)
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

test('Dells scenery: the infield pit road is a U open to the back stretch, entered at turn 3 and left at turn 2', async () => {
  const { dellsInfield, DELLS_INFIELD, trackPos, quarterOf } = await import('../shared/DellsScenery')
  const F = dellsInfield(b, T.S_LINE), I = DELLS_INFIELD
  const inside = (p: [number, number], poly: [number, number][]) => {
    let hit = false
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) if ((poly[i][1] > p[1]) !== (poly[j][1] > p[1]) && p[0] < ((poly[j][0] - poly[i][0]) * (p[1] - poly[i][1])) / (poly[j][1] - poly[i][1]) + poly[i][0]) hit = !hit
    return hit
  }
  const at = (p: [number, number]) => { const t = trackPos(p[0], p[1], b); return { q: quarterOf(t.s, b), inset: -t.lat - b.HW } }
  assert.equal(F.k, 1); assert.ok(F.road)
  assert.ok(Math.abs(F.outerInset(quarterS(0.5, b)) - I.grass) < 1e-9, 'a grass ring inside the racing surface')

  const outer = F.walls.outer.map(at)
  assert.ok(outer.every(o => o.q >= I.wallEnds[0] - 0.01 || o.q <= I.wallEnds[1] + 0.01), 'no outer wall down the back stretch')
  for (const q of [3.5, 0.5, 1.4]) assert.ok(outer.some(o => Math.abs(o.q - q) < 0.02 && Math.abs(o.inset - I.grass) < 0.3), `outer wall at quarter ${q}`)
  assert.ok(outer[outer.length - 1].inset < 3.5, 'its turn 2 end swings out to the racing surface')
  for (const p of F.walls.back.map(at)) assert.ok(p.q > 1.8 && p.q < 3.3 && (p.q < 2 || p.q > 3 || p.inset > I.lane + I.backGrass - 0.5), 'the back wall stands along the back stretch, inside the lane and its grass')

  const [enter, exit] = F.lanes
  assert.equal(enter.name, 'enter'); assert.equal(exit.name, 'exit')
  assert.ok(quarterOf(enter.s0, b) > 2.8 && quarterOf(enter.s0, b) < 3, 'the way in leaves the end of the back stretch')
  assert.ok(enter.inset(enter.s0) < I.lane && enter.inset(enter.s1) > I.grass + 1, 'and cuts in past the end of the outer wall')
  assert.ok(quarterOf(exit.s1, b) > 2 && quarterOf(exit.s1, b) < 2.3 && exit.inset(exit.s1) < I.lane, 'the way out joins the start of the back stretch')
  assert.ok(quarterOf(F.backLane.s0, b) >= 2 && quarterOf(F.backLane.s1, b) <= 3 && F.backLane.to - F.backLane.from === I.lane, 'a paved lane inside the yellow line down the back stretch')

  for (const p of F.pad) assert.ok(inside([p[0] * 0.999, p[1] * 0.999], F.yard), `pad corner ${p.map(v => v.toFixed(1))} inside the walls`)
  for (const p of F.padGrass) assert.ok(Math.abs(p[1]) < T.TURN / Math.PI - b.HW - I.lane - I.backGrass && p[1] < 0, 'the band of grass lies on the back-stretch side of the pad')
  assert.ok(F.stalls.length > 12, `${F.stalls.length} pit stalls`)
  for (const st of F.stalls) { const c: [number, number] = [(st[0][0] + st[2][0]) / 2, (st[0][1] + st[2][1]) / 2]; assert.ok(inside(c, F.yard) && !inside(c, F.pad), 'stalls are on the pit road') }

  const C = F.checker
  assert.ok(Math.abs((C.s0 + C.s1) / 2 - T.S_LINE) < 1e-9 && Math.abs((C.t0 + C.t1) / 2 - T.S_LINE) < 1e-9, 'checkers centred on the finish line')
  assert.ok(C.s1 - C.s0 > (C.t1 - C.t0) * 3 && C.lat0 < -b.HW && C.lat1 < C.lat0 && C.lat1 > -b.HW - I.grass, 'a wedge from the racing surface to the pit road wall')
  const py = at(F.pylon); assert.ok(py.inset > I.grass && py.inset < I.grass + 4 && py.q < 0.5, 'scoring pylon behind the wall beside the checkers')

  const small = dellsInfield({ ...b, TURN: Math.PI * 30 }, 0)
  assert.ok(small.k < 1 && small.road && small.outerInset(quarterS(0.5, b)) < I.grass, 'shrinks for a small corner radius')
  assert.equal(dellsInfield({ ...b, TURN: Math.PI * 14 }, 0).road, false, 'no pit road in a tiny infield')
  assert.equal(DELLS_LAYOUT.pits.exit[1], 2.5, 'pit lane rejoins the track in the middle of the back stretch')
})

test('Dells scenery: haulers park well back from the track, the pit building stands just past turn 2', async () => {
  const { DELLS_PIT_BUILDING } = await import('../dells-raceway.js')
  const Pt = DELLS_LAYOUT.pits
  assert.ok((Pt.haulers ?? 0) >= 50 && (Pt.haulers ?? 0) > (Pt.paved ?? 0), `haulers from ${Pt.haulers} m behind the wall`)
  assert.ok(Pt.outer > (Pt.haulers ?? 0) + 30, 'room for several rows')
  assert.ok(DELLS_PIT_BUILDING.q > 2 && DELLS_PIT_BUILDING.q < 2.3 && DELLS_PIT_BUILDING.lat < 25, 'building near the wall at the start of the back stretch')
  assert.ok(inPits(quarterS(2.4, b), b.HW + 90, DELLS_LAYOUT, b), 'trees keep off the hauler lot')
})

test('Dells scenery: the woods come right up to turns 3 and 4 and stay off the pits and the bleachers', async () => {
  const { woodsEdge, woodsCover } = await import('../shared/DellsScenery')
  const { woodsPlan, WOODS_DETAIL } = await import('../dells-woods.js')
  for (const q of [2.95, 3.25, 3.5, 3.75]) { assert.ok(woodsEdge(q) <= 10, `trees ${woodsEdge(q)} m behind the wall at quarter ${q}`); assert.equal(woodsCover(q, 12), 1) }
  assert.equal(woodsCover(0.5, 60), 0, 'none on the bleachers'); assert.equal(woodsCover(2.4, 60), 0, 'none on the pit lot')
  assert.equal(woodsCover(2.4, 130), 1, 'woods beyond the pit lot')
  assert.ok(woodsCover(0.5, 170) > 0 && woodsCover(0.5, 170) < 0.3, 'scattered trees west of the front stretch')
  const plan = woodsPlan({ b, detail: WOODS_DETAIL.low }), again = woodsPlan({ b, detail: WOODS_DETAIL.low })
  assert.deepEqual(plan, again, 'same woods on every load')
  const north = plan.filter(t => t[0] < -T.L / 2 && t[6] < 2)
  assert.ok(north.length > 120, `${north.length} full trees round turns 3 and 4 on the lowest setting`)
  assert.ok(plan.some(t => t[4] < 3) && plan.some(t => t[4] >= 3), 'pines and oaks')
  assert.ok(woodsPlan({ b, detail: WOODS_DETAIL.high }).filter(t => t[6] < 2).length > north.length, 'more full trees on a higher setting')
  assert.ok(plan.length < 4000, `${plan.length} trees in all`)
})

test('Dells scenery: the painted lines are the finish line, two more across turn 4 and broken lines round the lap', async () => {
  const { DELLS_LINES, dellsOuterDash } = await import('../dells-paint.js')
  assert.equal(DELLS_LINES.restart.length, 2)
  for (let q = 0; q < 4; q += 0.05) { const d = dellsOuterDash(q); assert.ok(d > 2 && d < b.HW * 2 - 4, `broken line ${d.toFixed(1)} m from the wall at quarter ${q.toFixed(2)}`) }
  assert.ok(Math.abs(dellsOuterDash(0) - dellsOuterDash(3.9999)) < 0.01, 'meets itself at the start of the lap')
  assert.ok(dellsOuterDash(3.5) < dellsOuterDash(0.5), 'nearer the wall through turns 3 and 4')
  for (const [a, z] of DELLS_LINES.inner.turns) assert.ok(Math.floor(a) === Math.floor(z) && Math.floor(a) % 2 === 1, 'the inner broken line is painted through the turns only')
})

test('Dells scenery: drawings inside the track are left out, the pit chute and pit exit are openings in the wall', async () => {
  const { shownItems } = await import('../shared/DellsScenery')
  const { dellsWallGaps, dellsPitGaps, gapRuns } = await import('../dells-raceway.js')
  const { pitRamp } = await import('../shared/DellsScenery')
  const items = [
    { id: 'a', kind: 'infield', name: 'Infield', q: 0.5, lat: -40, yaw: 0, w: 100, d: 40, h: 0, rise: 0, color: '#888888', surface: 'dirt' },
    { id: 'b', kind: 'building', name: 'Shed', q: 2.5, lat: 40, yaw: 0, w: 8, d: 6, h: 3, rise: 0, color: '#ffffff', surface: 'concrete' },
  ] as const
  assert.deepEqual(shownItems({ ...DELLS_LAYOUT, items: items as never }, b).map(it => it.id), ['b'])
  const gaps = dellsWallGaps(DELLS_LAYOUT, b), pit = dellsPitGaps(DELLS_LAYOUT, b), x1 = quarterS(DELLS_LAYOUT.pits.exit[1], b)
  assert.ok(pit.exit[0] < x1 - 10 && pit.exit[1] > x1, 'the exit opening ends where the exit lane meets the track')
  const ramp = pitRamp(DELLS_LAYOUT, b, 1.25)
  assert.ok(pit.entry[0] < ramp.s0 && pit.entry[1] > ramp.s0 + 7, 'the chute opening spans where the ramp leaves the track')
  assert.ok(pit.entry[1] < pit.exit[0], 'the chute comes before the exit')
  const runs = gapRuns(0, b.P, gaps)
  assert.equal(runs.length, 3); assert.equal(runs[0][1], pit.entry[0]); assert.equal(runs[1][0], pit.entry[1]); assert.equal(runs[1][1], pit.exit[0]); assert.equal(runs[2][0], pit.exit[1])
})
