import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cornersFromScales, cornersOnCar, scalesFromCorners } from '../site/corners'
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

test('rounds move the corner weights on the car and its cross, not the scale readings', () => {
  const s = { wt: 2750, ls: 57.8, rp: 48, cr: 52 }
  const lab = new Lab()
  Object.assign(lab.inputs, { ...s, adv: 0, bpre: 0, rnlf: 0, rnrf: 0, rnlr: 0, rnrr: 2 })
  const m = lab.update()
  const scaled = cornersFromScales(s), car = cornersOnCar(scaled, m.dStatic)
  assert.ok(m.cross * 100 < s.cr - 0.3, `two rounds into the RR take cross out (${(m.cross * 100).toFixed(2)} %)`)
  assert.ok(Math.abs((car[1] + car[2]) / s.wt * 100 - m.cross * 100) < 1e-9, 'cross of the four corners on the car is the cross the model reports')
  assert.ok(car[3] > scaled[3] + 5 && car[0] > scaled[0] + 5 && car[1] < scaled[1] - 5 && car[2] < scaled[2] - 5, 'the RR and LF gain what the RF and LR lose')
  assert.ok(Math.abs(car.reduce((a, b) => a + b, 0) - s.wt) < 1e-6, 'the total stays the weight of the car')
  assert.ok(Math.abs((car[0] + car[2]) / s.wt * 100 - s.ls) < 0.05 && Math.abs((car[2] + car[3]) / s.wt * 100 - s.rp) < 0.05, 'left and rear percent hardly move')
  lab.inputs.rnrr = 0
  const flat = lab.update()
  assert.ok(Math.abs(flat.cross * 100 - s.cr) < 1e-6, 'no rounds, no bar preload: the car is as scaled')
})
