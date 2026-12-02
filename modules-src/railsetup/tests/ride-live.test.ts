import { test } from 'node:test'
import assert from 'node:assert/strict'
import { liveRideHeights, RIDE_POINTS } from '../site/ride-live'
import { Lab, PER } from '../sim/lab'

test('the live ride heights use the same corner points as the model', () => {
  assert.deepEqual(RIDE_POINTS, PER.pts)
})

test('at rest the live ride heights are the ride heights now', () => {
  const lab = new Lab()
  Object.assign(lab.inputs, { g: 0, gx: 0 })
  const m = lab.update()
  liveRideHeights(m, lab.TIRE).forEach((h, i) => assert.ok(Math.abs(h - m.rest.hNow[i]) < 1e-3, `corner ${i}: ${h} vs ${m.rest.hNow[i]}`))
})

test('heave lowers all four corners by the heave', () => {
  const lab = new Lab()
  Object.assign(lab.inputs, { g: 0, gx: 0 })
  const rest = lab.update().rest.hNow.slice()
  lab.heave = 1
  const m = lab.update()
  liveRideHeights(m, lab.TIRE).forEach((h, i) => assert.ok(Math.abs(rest[i] - h - 1) < 0.05, `corner ${i}: ${rest[i]} → ${h}`))
})

test('in a left turn the right side drops against the left', () => {
  const lab = new Lab()
  Object.assign(lab.inputs, { g: 1, gx: 0 })
  const m = lab.update()
  const h = liveRideHeights(m, lab.TIRE), d = h.map((x, i) => x - m.rest.hNow[i])
  assert.ok(d[1] < d[0] && d[3] < d[2], `changes ${d.map(x => x.toFixed(3)).join(', ')}`)
})
