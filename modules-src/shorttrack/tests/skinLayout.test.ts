import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { SKIN_LAYOUTS, SKIN_LAYOUT_IDS, SKIN_SHEET, cleanSkinRef, crossLayout, sidePixels, skinLayoutFor, topPixels } from '../shared/SkinLayout'

const ID = '0f6a1c2e-9b3d-4e5f-8a7b-1c2d3e4f5a6b'

test('every panel sits inside the sheet, clear of the others, with room above for its label', () => {
  for (const id of SKIN_LAYOUT_IDS) {
    const panels = Object.values(SKIN_LAYOUTS[id].panels)
    for (const p of panels) {
      assert.ok(p.x >= 8 && p.y >= 36 && p.x + p.w <= SKIN_SHEET.width - 8 && p.y + p.h <= SKIN_SHEET.height - 8, `${id} panel inside the sheet`)
      assert.ok(p.w > 600 && p.h > 150, `${id} panel large enough to paint`)
    }
    for (let a = 0; a < panels.length; a++) for (let b = a + 1; b < panels.length; b++) {
      const p = panels[a], q = panels[b]
      assert.ok(p.y + p.h + 30 <= q.y || q.y + q.h + 30 <= p.y || p.x + p.w <= q.x || q.x + q.w <= p.x, `${id} panels apart`)
    }
  }
})

test('the side and top panels keep the vehicle in proportion', () => {
  for (const id of SKIN_LAYOUT_IDS) {
    const L = SKIN_LAYOUTS[id], side = (L.side.x1 - L.side.x0) / (L.side.y1 - L.side.y0), top = (L.top.x1 - L.top.x0) / (L.top.z1 - L.top.z0)
    assert.ok(Math.abs(L.panels.L.w / L.panels.L.h - side) < 0.03 * side)
    assert.deepEqual([L.panels.R.w, L.panels.R.h], [L.panels.L.w, L.panels.L.h])
    assert.ok(Math.abs(L.panels.T.w / L.panels.T.h - top) < 0.03 * top)
  }
})

test('the layout sheets the PC paints on were drawn from these panels', () => {
  const manifest = JSON.parse(readFileSync('scripts/pc-bridge/paint-layouts/layouts.json', 'utf8'))
  assert.deepEqual(manifest.sheet, { ...SKIN_SHEET })
  for (const id of SKIN_LAYOUT_IDS) assert.deepEqual(manifest.layouts[id].panels, SKIN_LAYOUTS[id].panels)
})

test('a stretch of the vehicle maps onto its panel: nose left on the left side, nose right on the right side and the top', () => {
  const L = SKIN_LAYOUTS.car, s = L.side, p = L.panels
  assert.deepEqual(sidePixels('car', 'L', s.x0, s.x1, s.y0, s.y1).map(Math.round), [p.L.x, p.L.y, p.L.w, p.L.h])
  const noseL = sidePixels('car', 'L', s.x1 - 1, s.x1, s.y0, s.y1), noseR = sidePixels('car', 'R', s.x1 - 1, s.x1, s.y0, s.y1)
  assert.ok(Math.abs(noseL[0] - p.L.x) < 1e-6, 'the nose is at the left edge of the left side')
  assert.ok(Math.abs(noseR[0] + noseR[2] - (p.R.x + p.R.w)) < 1e-6, 'the nose is at the right edge of the right side')
  const hood = topPixels('car', 1, L.top.x1, L.top.z0, 0)
  assert.ok(Math.abs(hood[0] + hood[2] - (p.T.x + p.T.w)) < 1e-6 && Math.abs(hood[1] - p.T.y) < 1e-6, 'the hood is at the right of the top panel, the driver’s left at the top')
  assert.ok(Math.abs(hood[3] - p.T.h / 2) < 1)
})

test('a sheet painted for one layout is stretched onto the other panel for panel', () => {
  const car = SKIN_LAYOUTS.car.panels.T, truck = SKIN_LAYOUTS.truck.panels.T
  assert.deepEqual(crossLayout('car', 'car', [1, 2, 3, 4], 'T'), [1, 2, 3, 4])
  const whole = crossLayout('car', 'truck', [truck.x, truck.y, truck.w, truck.h], 'T')
  assert.deepEqual(whole.map(Math.round), [car.x, car.y, car.w, car.h])
  const half = crossLayout('truck', 'car', [car.x + car.w / 2, car.y, car.w / 2, car.h], 'T')
  assert.ok(Math.abs(half[0] - (truck.x + truck.w / 2)) < 1e-6 && Math.abs(half[2] - truck.w / 2) < 1e-6)
})

test('a livery only keeps a well-formed reference to a paint sheet', () => {
  assert.deepEqual(cleanSkinRef({ id: ID, layout: 'truck', name: '  Volt   Works <b> ' }), { id: ID, layout: 'truck', name: 'Volt Works b' })
  assert.equal(cleanSkinRef({ id: ID, layout: 'car' })!.name, 'AI paint')
  assert.equal(cleanSkinRef({ id: 'nope', layout: 'car', name: 'x' }), null)
  assert.equal(cleanSkinRef({ id: ID, layout: 'boat', name: 'x' }), null)
  assert.equal(cleanSkinRef({ id: `${ID}/../x`, layout: 'car' }), null)
  assert.equal(cleanSkinRef(null), null)
  assert.equal(cleanSkinRef({ id: ID, layout: 'car', name: 'n'.repeat(80) })!.name.length, 32)
})

test('the truck has its own paint layout and every other body wears the car’s', () => {
  assert.equal(skinLayoutFor('truck'), 'truck')
  assert.equal(skinLayoutFor('car'), 'car')
  assert.equal(skinLayoutFor(`custom:${ID}`), 'car')
})
