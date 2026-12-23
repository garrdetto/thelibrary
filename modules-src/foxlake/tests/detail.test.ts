import assert from 'node:assert/strict'
import { test } from 'node:test'
import { CALM_SECONDS, FullSize } from '../core/FullSize'
import { nextLines, LEAST_LINES, SLOW_SAMPLES } from '../core/Supersample'
import { sizeOf, sourceOf, type PhotoKey } from '../surfaces/PhotoSurfaces'
import { DEFAULT_DETAIL, DETAIL, loadDetail } from '../core/Detail'

test('everyone starts on Standard detail, and a visit can ask for either level', () => {
  assert.equal(DEFAULT_DETAIL, 'standard')
  assert.equal(loadDetail(''), 'standard')
  assert.equal(loadDetail('?detail=high'), 'high')
  assert.equal(loadDetail('?detail=standard'), 'standard')
  assert.equal(loadDetail('?detail=ultra'), 'standard')
})

test('Standard draws less than High in every way, and never past what High draws', () => {
  const s = DETAIL.standard
  const h = DETAIL.high
  assert.ok(s.lines < h.lines && h.lines === 1440)
  assert.ok(s.cullReach < h.cullReach)
  assert.ok(s.grass < h.grass && h.grass <= 1.5, 'grass reach stays inside what GrassField.setRange takes')
  assert.ok(s.treeLow < h.treeLow && s.treeOut < h.treeOut)
  assert.ok(s.grassFull === 1 && h.grassFull > 1 && h.grassFull <= 2, 'Standard keeps the usual grass tiers; High draws whole clumps farther, inside what GrassField.setFullness takes')
  assert.ok(s.treeOut <= s.cullReach && h.treeOut <= h.cullReach, 'trees are gone before their stand is culled')
  assert.ok(s.msaa === 1 && h.msaa === 4, 'Standard keeps the blur filter, High multisamples')
  assert.ok(s.crowdCloth < h.crowdCloth)
  assert.equal(s.bloom, false)
})

test('4K is only ever asked for: it draws 2160 lines on any screen, with the largest surfaces, and backs off when a computer cannot keep up', () => {
  assert.equal(loadDetail('?detail=4k'), '4k')
  assert.equal(loadDetail('?detail=ultra'), 'standard')
  const top = DETAIL['4k']
  assert.deepEqual([top.lines, top.surfaces, top.supersample], [2160, 4096, true])
  assert.ok(!DETAIL.standard.supersample && !DETAIL.high.supersample)
  assert.ok(top.treeOut < top.cullReach && DETAIL.high.treeOut < DETAIL.high.cullReach)
  assert.ok(nextLines(2160, 2160, 20) < 2160)
  assert.equal(nextLines(1100, 2160, 5), LEAST_LINES)
  assert.equal(nextLines(2100, 2160, 60), 2160)
  assert.equal(nextLines(1600, 2160, 40), 1600)
})

test('every photographed surface has a 4096-pixel scan, and a missing size falls back to the largest under it', () => {
  const keys: PhotoKey[] = ['asphalt', 'lawn', 'gravel', 'brick', 'siding', 'shingles', 'stucco', 'decking', 'flagstone', 'concrete-pavers', 'forest-floor', 'broomed-concrete', 'granite', 'bark-oak', 'bark-pine', 'bark-birch']
  for (const key of keys) assert.equal(sizeOf(sourceOf(key), 4096), 4096, key)
  const file = { albedo: '', detail: '' }
  assert.equal(sizeOf({ metres: 1, average: [1, 1, 1], tiers: { 1024: file, 2048: file } }, 4096), 2048)
})

test('4K shrinks only after a run of slow samples, and climbs back once frames are quick', () => {
  assert.equal(nextLines(2160, 2160, 15, 1), 2160)
  assert.ok(nextLines(2160, 2160, 15, SLOW_SAMPLES) < 2160)
  assert.ok(nextLines(1500, 2160, 45, 0) > 1500)
  assert.equal(nextLines(1500, 2160, 34, 0), 1500)
})

test('the picture goes back to full size once, a moment after the town is up, and again after a new detail level', () => {
  const full = new FullSize()
  for (let t = 0; t < 40; t += 0.5) assert.equal(full.due(0.5, true), false)
  assert.equal(full.due(CALM_SECONDS / 2, false), false)
  assert.equal(full.due(0.1, true), false)
  assert.equal(full.due(CALM_SECONDS / 2, false), false)
  assert.equal(full.due(CALM_SECONDS / 2, false), true)
  assert.equal(full.due(60, false), false)
  full.rearm()
  assert.equal(full.due(CALM_SECONDS, false), true)
})
