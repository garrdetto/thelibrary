import assert from 'node:assert/strict'
import { test } from 'node:test'
import { findMainStreet } from '../lake/Spawn'
import { BUILDING_KINDS, buildMontelloPack, HEADER_WORDS, MONTELLO_PACK_MAGIC, MONTELLO_PACK_VERSION, RECT_FLOATS, roofRects, serializePack, TREE_FLOATS } from '../hd/MontelloPack'
import { land } from './montello-land'

const street = findMainStreet(land)
const pack = buildMontelloPack(land, { spawn: { x: street.x, z: -street.z, yaw: -street.heading } })
const f32 = new Float32Array(pack.header.buffer)

test('the HD pack covers the playable area with Life Sim\'s own ground, in the town frame', () => {
  assert.equal(pack.header[0], MONTELLO_PACK_MAGIC)
  assert.equal(pack.header[1], MONTELLO_PACK_VERSION)
  const width = pack.header[2], height = pack.header[3], x0 = f32[4], z0 = f32[5], cell = f32[6]
  assert.equal(pack.ground.length, width * height)
  assert.equal(pack.water.length, width * height)
  assert.equal(pack.surface.length, width * height)
  const play = land.doc.limits.play
  for (let k = 0; k + 1 < play.length; k += 2) {
    const x = play[k], townZ = -play[k + 1]
    assert.ok(x >= x0 && x <= x0 + cell * (width - 1), `play edge x ${x} inside the crop`)
    assert.ok(townZ >= z0 && townZ <= z0 + cell * (height - 1), `play edge z ${townZ} inside the crop`)
  }
  // Every grid node is the land's own ground (town row r is map z = -(z0 + r * cell)).
  for (const [i, r] of [[10, 10], [Math.floor(width / 2), Math.floor(height / 3)], [width - 5, height - 7]]) {
    const x = x0 + i * cell, z = -(z0 + r * cell)
    assert.ok(Math.abs(pack.ground[r * width + i] / 100 - land.groundAt(x, z)) < 0.011, `ground at node ${i},${r}`)
  }
  // The start stands on the ground Life Sim drives on.
  assert.ok(Math.abs(f32[13] - land.heightAt(street.x, street.z)) < 0.01)
})

test('the HD pack carries every road, building and kept tree', () => {
  assert.equal(pack.header[7], land.doc.roads.filter((r) => r.p.length >= 4).length)
  assert.equal(pack.header[8], pack.roads.length)
  const buildings = land.doc.buildings.filter((b) => !b.x && b.p.length >= 6 && b.r.length)
  assert.equal(pack.header[9], buildings.length)
  assert.equal(pack.header[10], pack.buildings.length)
  assert.equal(pack.header[11] * TREE_FLOATS, pack.trees.length)
  assert.ok(pack.header[11] > 100000)
  // Walk the roads: every point within four metres of the next, heights as Life Sim's.
  let at = 0
  for (let n = 0; n < pack.header[7]; n++) {
    const count = pack.roads[at + 2]
    assert.ok(count >= 2)
    for (let k = 0; k < count; k++) {
      const p = at + 3 + k * 3
      if (k + 1 < count) assert.ok(Math.hypot(pack.roads[p + 3] - pack.roads[p], pack.roads[p + 5] - pack.roads[p + 2]) <= 4.01)
    }
    at += 3 + count * 3
  }
  assert.equal(at, pack.roads.length)
  // Walk the buildings: kinds known, rings and roof rectangles whole.
  at = 0
  for (let n = 0; n < pack.header[9]; n++) {
    assert.ok(pack.buildings[at] >= 0 && pack.buildings[at] < BUILDING_KINDS.length)
    const ring = pack.buildings[at + 8]
    at += 9 + ring * 2
    const rects = pack.buildings[at]
    assert.ok(rects >= 1)
    at += 1 + rects * RECT_FLOATS
  }
  assert.equal(at, pack.buildings.length)
})

test('roofs the lidar missed get a roof by their kind, with the first axis turned into the town frame', () => {
  const b = { k: 'house', h: 3, f: 0, l: 0, s: 7, p: [], r: [[10, 20, 6, 4, 0.5]] } as unknown as Parameters<typeof roofRects>[0]
  const [cx, cz, ux, uz, hu, hv, type, eave, ridge] = roofRects(b)
  assert.deepEqual([cx, cz, hu, hv], [10, -20, 6, 4])
  assert.ok(Math.abs(ux - Math.cos(0.5)) < 1e-9 && Math.abs(uz + Math.sin(0.5)) < 1e-9)
  assert.equal(type, 1)
  assert.equal(eave, 3)
  assert.ok(ridge > eave)
})

test('the pack file holds every section in order', () => {
  const bytes = serializePack(pack)
  const view = new DataView(bytes.buffer)
  assert.equal(view.getUint32(0, true), 0x434d4c46)
  assert.equal(view.getUint32(4, true), HEADER_WORDS * 4)
  assert.equal(view.getUint32(8, true), pack.header[0])
})
