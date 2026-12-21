import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DELLS_LAYOUT, DELLS_LIMITS, groundY, hillFoot, hillY, itemBaseY, landY, layoutItems, normalizeDellsLayout, quarterOf, quarterS, trackPoint, trackPos } from '../shared/DellsScenery'
import { labTrack, makeConfig } from '../next/sim/config'
import { Track } from '../next/sim/track'

const def = labTrack({ radiusFt: 165, bankDeg: 9, straightBankDeg: 6 }), T = new Track(def, makeConfig(def))
const b = { L: T.L, TURN: T.TURN, P: T.P, HW: T.HW }
const DRAWN = { ...DELLS_LAYOUT, lidar: false }
const area = { id: 'a', name: 'Back hill', from: 2.2, to: 2.8, inner: 30, outer: 50, height: 6, grade: 30 }

test('Track builder: a raised area stands at its height and falls away at its grade', () => {
  const layout = normalizeDellsLayout({ ...DRAWN, areas: [area] }), s = quarterS(2.5, b)
  assert.ok(Math.abs(groundY(s, 40, 0, layout, b) - 6) < 1e-9)
  const slope = (groundY(s, 52, 0, layout, b) - groundY(s, 56, 0, layout, b)) / 4
  assert.ok(Math.abs(slope - Math.tan(Math.PI / 6)) < 1e-6, `slope ${slope}`)
  assert.equal(groundY(s, 70, 0, layout, b), 0)
  assert.equal(groundY(s, hillFoot(b) - 0.5, 0, layout, b), 0, 'the track and walkway never move')
})

test('Track builder: a lowered area digs into the hill and no area leaves the built-in hill changed elsewhere', () => {
  const s = quarterS(0.5, b), dig = { ...area, from: 0.4, to: 0.6, inner: hillFoot(b) + 25, outer: hillFoot(b) + 35, height: -3 }
  const layout = normalizeDellsLayout({ ...DRAWN, areas: [dig] })
  assert.ok(Math.abs(groundY(s, hillFoot(b) + 30, 0, layout, b) + 3) < 1e-9)
  const far = quarterS(1.9, b)
  assert.equal(groundY(far, hillFoot(b) + 10, 1, layout, b), hillY(far, hillFoot(b) + 10, 1, DRAWN, b))
})

test('Track builder: saved layouts are kept inside the limits', () => {
  const l = normalizeDellsLayout({ hill: { gradeDeg: 400 }, boards: { rows: -3 }, metal: { width: 1e6 }, areas: Array.from({ length: 99 }, () => ({ ...area, height: 1e3 })) })
  assert.equal(l.hill.gradeDeg, DELLS_LIMITS.gradeDeg[1])
  assert.equal(l.boards.rows, DELLS_LIMITS.rows[0])
  assert.equal(l.metal.width, DELLS_LIMITS.width[1])
  assert.equal(l.areas?.length, DELLS_LIMITS.areas)
  assert.equal(l.areas?.[0].height, DELLS_LIMITS.areaHeight[1])
  assert.deepEqual(normalizeDellsLayout(null).hill, DRAWN.hill)
})

test('3D builder: track coordinates match the sim track both ways', () => {
  for (const s of [0, 20, T.L + 10, T.L + T.TURN + 5, 2 * T.L + T.TURN + 30, T.P - 1]) for (const lat of [-20, 0, 35]) {
    const c = T.center(s), p = trackPoint(s, lat, b)
    assert.ok(Math.abs(p.x - (c.x + c.nx * lat)) < 1e-9 && Math.abs(p.z - (c.z + c.nz * lat)) < 1e-9)
    const back = trackPos(p.x, p.z, b)
    assert.ok(Math.abs(((back.s - s) % T.P + T.P + 1) % T.P - 1) < 1e-6 && Math.abs(back.lat - lat) < 1e-6)
  }
  assert.ok(Math.abs(quarterOf(quarterS(2.37, b), b) - 2.37) < 1e-9)
})

test('3D builder: the land brush raises, lowers and levels outside the walkway only', () => {
  const s = quarterS(2.5, b), up = normalizeDellsLayout({ ...DRAWN, strokes: [{ q: 2.5, lat: 60, r: 10, h: 4, mode: 'add', k: 1 }] })
  assert.ok(Math.abs(groundY(s, 60, 0, up, b) - 4) < 1e-6)
  assert.equal(groundY(s, 71, 0, up, b), 0)
  const down = normalizeDellsLayout({ ...up, strokes: [...up.strokes!, { q: 2.5, lat: 60, r: 10, h: 1, mode: 'level', k: 1 }] })
  assert.ok(Math.abs(groundY(s, 60, 0, down, b) - 1) < 1e-6)
  const near = normalizeDellsLayout({ ...DRAWN, strokes: [{ q: 2.5, lat: hillFoot(b), r: 20, h: 5, mode: 'add', k: 1 }] })
  assert.equal(groundY(s, hillFoot(b) - 0.5, 0, near, b), 0, 'the track and walkway never move')
})

test('3D builder: a parking lot levels the land under it; layouts without items keep the built-in ones', () => {
  const q = 0.5, lat = hillFoot(b) + 50, lot = { id: 'lot', kind: 'parking', name: 'Lot', q, lat, yaw: 0, w: 40, d: 20, h: 0, rise: 0, color: '#3d3f42', surface: 'asphalt' }
  const layout = normalizeDellsLayout({ ...DRAWN, items: [lot] }), s = quarterS(q, b)
  const level = itemBaseY(layout.items![0], 1, layout, b)
  assert.ok(Math.abs(level - landY(s, lat, 1, layout, b)) < 1e-9)
  for (const dl of [-8, 0, 8]) assert.ok(Math.abs(groundY(s, lat + dl, 1, layout, b) - level) < 1e-6)
  const old = normalizeDellsLayout({ hill: DRAWN.hill, areas: [] })
  assert.equal(old.items, undefined)
  assert.deepEqual(layoutItems(old, b).map(i => i.kind), ['concession', 'pressbox'])
  const bad = normalizeDellsLayout({ items: [{ kind: 'rocket', w: 1e6, color: 'red', id: 'x' }, { id: 'x' }] })
  assert.equal(bad.items![0].kind, 'building'); assert.equal(bad.items![0].w, DELLS_LIMITS.itemSize[1]); assert.notEqual(bad.items![0].id, bad.items![1].id)
})


test('Dells race scenery puts the scorers above the start line and restores missing legacy booths', async () => {
  const { withFrontstretchScorers } = await import('../shared/DellsScenery')
  const defaults = withFrontstretchScorers(DELLS_LAYOUT, b).items!
  const booth = defaults.find(i => i.kind === 'pressbox')!
  assert.equal(quarterS(booth.q, b), b.L / 2)
  assert.equal(booth.color, '#543628')
  const saved = { ...DELLS_LAYOUT, items: [defaults[0]] }
  assert.deepEqual(withFrontstretchScorers(saved, b).items, defaults)
  assert.equal(saved.items.length, 1)
  const old = { ...DELLS_LAYOUT, items: [{ ...booth, q: 0, color: '#d9d4c8' }] }
  assert.deepEqual(withFrontstretchScorers(old, b).items, [booth])
  const ownerBooth = { ...booth, id: 'my-pressbox', q: 0.6, w: 12 }
  assert.deepEqual(withFrontstretchScorers({ ...DELLS_LAYOUT, items: [ownerBooth] }, b).items, [ownerBooth])
})

test('Dells race scene reduces the grandstand height by 30% without shrinking the footprint or editing the saved layout', async () => {
  const { dellsRaceSceneLayout } = await import('../shared/DellsScenery')
  for (const height of [20, 11.5]) {
    const saved = { ...DELLS_LAYOUT, metal: { ...DELLS_LAYOUT.metal, height } }
    const race = dellsRaceSceneLayout(saved, b)
    assert.equal(race.metal.height, height * 0.7)
    assert.equal(race.metal.width, saved.metal.width)
    assert.equal(saved.metal.height, height)
    assert.ok(race.items!.some(i => i.id === 'frontstretch-entry'))
    assert.ok(race.items!.some(i => i.name === 'Scorers’ booth' && i.q > 0.5 && i.color === '#65472e'))
  }
})

test('Dells front-stretch roofs retain the log finish and receive the requested height scales', async () => {
  const { dellsRaceSceneLayout } = await import('../shared/DellsScenery')
  const { buildItem } = await import('../dells-items')
  const { Box3, Mesh, MeshStandardMaterial, Vector3 } = await import('three')
  const pad = { ...normalizeDellsLayout({ items: [{ kind: 'parking', q: 0.5, lat: b.HW + 20 }] }).items![0] }
  const otherBuilding = { ...pad, id: 'back-cabin', kind: 'building' as const, q: 2.5 }
  const tower = { ...pad, id: 'flag-stand', kind: 'spotter' as const }
  const saved = { ...DELLS_LAYOUT, items: [pad, otherBuilding, tower] }
  const race = dellsRaceSceneLayout(saved, b)
  for (const it of saved.items) assert.deepEqual(race.items!.find(i => i.id === it.id), it)
  const ctx = { glassMat: new MeshStandardMaterial(), mats: new Map() }
  for (const id of ['pressbox', 'frontstretch-entry']) {
    const it = race.items!.find(i => i.id === id)!
    assert.equal(it.frontstretchLog, true)
    const group = buildItem(it, race, b, () => 0, ctx)
    const neutral = buildItem({ ...it, frontstretchLog: false }, race, b, () => 0, ctx)
    const tall = new Box3().setFromObject(group).getSize(new Vector3())
    const prior = new Box3().setFromObject(neutral).getSize(new Vector3())
    assert.deepEqual(group.position.toArray(), neutral.position.toArray())
    assert.ok(Math.abs(tall.y / prior.y - (id === 'frontstretch-entry' ? 1.2 : 1.2 * 1.15)) < 1e-6)
    assert.ok(Math.abs(tall.x - prior.x) < 1e-6 && Math.abs(tall.z - prior.z) < 1e-6)
    const materials = new Set<string>()
    group.traverse(o => { if (o instanceof Mesh && !Array.isArray(o.material)) materials.add(o.material.name) })
    assert.ok(materials.has('Brown rounded log siding'))
  }
})

test('Dells aligns saved front-stretch buildings behind a ten-foot walkway without overlap', async () => {
  const { dellsRaceSceneLayout, dellsFrontstretchWalkway, dellsBoardBackLat } = await import('../shared/DellsScenery')
  const saved = normalizeDellsLayout({ ...DELLS_LAYOUT, items: [
    { id: 'pressbox', kind: 'pressbox', q: 0.5814, lat: 62.4, w: 37, d: 16, h: 14, color: '#cb7b0b' },
    { id: 'pressbox-left', kind: 'pressbox', q: 0.1551, lat: 60.6, w: 37, d: 16, h: 8.25, color: '#cb7b0b' },
    { id: 'pressbox-right', kind: 'pressbox', q: 0.9103, lat: 62.5, w: 37, d: 16, h: 8.25, color: '#cb7b0b' },
    { id: 'concession', kind: 'concession', q: 0.3, lat: 48, w: 12, d: 5, h: 3.4, yaw: 20 },
    { id: 'frontstretch-entry', kind: 'building', q: 0.5, lat: b.HW + 22, w: 8.4, d: 5.4, h: 2.75 },
    { id: 'pit-office', kind: 'building', q: 2.2, lat: 70, w: 13, d: 7, h: 4 },
  ] })
  const original = JSON.stringify(saved), walk = dellsFrontstretchWalkway(saved, b), race = dellsRaceSceneLayout(saved, b)
  assert.equal(walk.inner, dellsBoardBackLat(saved, b))
  assert.ok(Math.abs(walk.outer - walk.inner - 3.048) < 1e-9)
  const buildings = race.items!.filter(it => it.frontstretchLog).sort((a, z) => a.q - z.q)
  assert.equal(buildings.length, 5)
  let lastEdge = 0
  for (const it of buildings) {
    assert.ok(Math.abs(it.lat - it.d / 2 - walk.outer) < 1e-9, 'the front wall meets the far edge of the walkway')
    assert.equal(it.yaw, 0)
    const [left, right] = [it.q * b.L - it.w / 2, it.q * b.L + it.w / 2]
    assert.ok(left >= lastEdge && right <= b.L, it.id + ' should fit without covering another building')
    lastEdge = right
    assert.equal(it.raceHeightScale, it.id === 'frontstretch-entry' ? 1.2 : 1.2 * 1.15)
  }
  const pavilion = buildings.find(it => it.id === 'frontstretch-entry')!
  assert.ok(pavilion.lat > saved.items!.find(it => it.id === pavilion.id)!.lat)
  assert.deepEqual(race.items!.find(it => it.id === 'pit-office'), saved.items!.find(it => it.id === 'pit-office'))
  assert.equal(JSON.stringify(saved), original)
})
