import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_DEFAULTS, withDefaults } from '../../railsetup/sim/inputs'
import { Lab } from '../../railsetup/sim/lab'
import { railVehicle } from '../../railsetup/sim/vehicle'
import { DEFAULT_BASELINE_INPUTS, defaultBaseline } from '../../railsetup/site/baseline'
import { LAB_TRACK, labTrack } from '../next/sim/config'
import { newRailDriver, railDriverRelearn, railPhase } from '../next/sim/railDriver'
import { railTrainer } from '../next/sim/railTrainer'
import { runRail } from './railRun'

const DELLS = { radiusFt: LAB_TRACK.radiusFt, bankDeg: LAB_TRACK.bank, straightBankDeg: LAB_TRACK.straightBank }
const MPH = 2.23694

function baseline() {
  const lab = new Lab()
  lab.defaults = withDefaults(DEFAULT_BASELINE_INPUTS, APP_DEFAULTS)
  lab.inputs = { ...lab.defaults }
  lab.applySnapshot(defaultBaseline())
  return railVehicle(lab, 'Default Baseline')
}

test('at Dells the Default Baseline laps in 13.5 to 13.8 s at about 105 mph on the straights, driven like a short-track racer', () => {
  const veh = baseline()
  assert.ok(Math.abs((veh.rollout[3] - veh.rollout[2]) / 0.0254 - 3.25) < 1e-6, '3.25 in of rear stagger')
  const t = railTrainer(labTrack(DELLS), veh)
  while (!t.done) t.run(1000)
  const skill = t.skill()
  const seen = { top: 0, low: Infinity, brake: 0, early: 0, roll: 0, full: 0, n: 0, dabs: 0, braking: false }
  const r = runRail(veh, DELLS, 15, undefined, (w, c, d) => {
    if (d.laps < 3) return
    const T = w.track, ph = railPhase(T, c.tp.s, d.line), i = Math.floor((((c.tp.s % T.P) + T.P) % T.P) / d.bin) % d.held.length
    seen.n++
    seen.top = Math.max(seen.top, c.vf)
    seen.low = Math.min(seen.low, c.vf)
    seen.brake = Math.max(seen.brake, d.brk)
    if (d.thr >= 0.99) seen.full++
    if (ph === 'entry' && d.braked && !d.held[i]) seen.roll = Math.max(seen.roll, d.thr)
    if (!seen.braking && d.brk > 0.05) {
      seen.dabs++
      const s = ((c.tp.s % T.P) + T.P) % T.P
      seen.early = Math.max(seen.early, Math.min((((T.T1 - s) % T.P) + T.P) % T.P, (((T.T2 - s) % T.P) + T.P) % T.P))
    }
    seen.braking = d.brk > 0.02
  }, (T) => {
    const d = newRailDriver(T, skill)
    railDriverRelearn(d)
    return d
  })
  assert.equal(r.laps.length, 15)
  for (const lap of r.laps) assert.ok(lap >= 13.5 && lap <= 13.8, `lap ${lap.toFixed(3)} s (${r.laps.map((x) => x.toFixed(2)).join(' ')})`)
  assert.ok(seen.top * MPH > 102 && seen.top * MPH < 108, `top speed ${(seen.top * MPH).toFixed(1)} mph`)
  assert.ok(seen.low * MPH > 62, `slowest ${(seen.low * MPH).toFixed(1)} mph`)
  assert.ok(seen.brake > 0.25 && seen.brake <= 0.6 + 1e-9, `brake pedal ${seen.brake.toFixed(2)}`)
  assert.ok(seen.early < 0.55 * (LAB_TRACK.P / 2 - Math.PI * LAB_TRACK.radiusFt * 0.3048), `flat out through the first half of the straight: it brakes ${seen.early.toFixed(0)} m before the turn`)
  assert.ok(seen.roll < 0.2, `rolls in off the gas from the brake to the apron (${seen.roll.toFixed(2)})`)
  assert.ok(seen.full / seen.n > 0.15, `full throttle ${((100 * seen.full) / seen.n).toFixed(0)} % of the lap`)
  const laps = r.laps.length - 2
  assert.ok(seen.dabs <= 2 * laps + 2, `one squeeze of the brake a turn, never gas then brake again (${seen.dabs} in ${laps} laps)`)
  assert.equal(r.recovered, 0)
  assert.ok(r.damage < 1, `damage ${r.damage.toFixed(1)}`)
})
