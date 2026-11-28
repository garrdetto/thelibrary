import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cornersFromScales, scalesFromCorners } from '../site/corners'
import { Lab } from '../sim/lab'

test('cross, left and rear come from the four corner weights', () => {
  const s = scalesFromCorners([792, 638, 797, 523])
  assert.ok(s)
  assert.equal(s.wt, 2750)
  assert.ok(Math.abs(s.cr - (638 + 797) / 2750 * 100) < 1e-12)
  assert.ok(Math.abs(s.ls - (792 + 797) / 2750 * 100) < 1e-12)
  assert.ok(Math.abs(s.rp - 48) < 1e-12)
  const back = cornersFromScales(s)
  ;[792, 638, 797, 523].forEach((w, i) => assert.ok(Math.abs(back[i] - w) < 1e-9))
})

test('half-typed corner weights are ignored', () => {
  assert.equal(scalesFromCorners([792, Number.NaN, 797, 523]), null)
  assert.equal(scalesFromCorners([792, 0, 797, 523]), null)
})

test('corner weights match the scale loads the model uses', () => {
  const lab = new Lab()
  Object.assign(lab.inputs, { wt: 2763, ls: 57.6, rp: 48.2, cr: 52.3 })
  const c = cornersFromScales({ wt: 2763, ls: 57.6, rp: 48.2, cr: 52.3 })
  lab.scaleLoads().forEach((x: number, i: number) => assert.ok(Math.abs(x - c[i]) < 1e-9))
})
