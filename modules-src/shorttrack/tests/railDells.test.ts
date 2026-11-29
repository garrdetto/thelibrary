import assert from 'node:assert/strict'
import { test } from 'node:test'
import { APP_DEFAULTS, withDefaults } from '../../railsetup/sim/inputs'
import { Lab } from '../../railsetup/sim/lab'
import { railVehicle } from '../../railsetup/sim/vehicle'
import { DEFAULT_BASELINE_INPUTS, defaultBaseline } from '../../railsetup/site/baseline'
import { LAB_TRACK, labTrack } from '../next/sim/config'
import { newRailDriver, railDriverRelearn, railDriverTrying, railPhase } from '../next/sim/railDriver'
import { BASELINE_BALANCE } from '../next/sim/railDynamics'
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
  const sorted = [...r.laps].sort((a, b) => a - b), all = r.laps.map((x) => x.toFixed(2)).join(' ')
  assert.ok(sorted[7] >= 13.5 && sorted[7] <= 13.8, `typical lap ${sorted[7].toFixed(3)} s (${all})`)
  assert.ok(sorted[11] <= 13.8, `four laps in five inside the window (${all})`)
  assert.ok(sorted[0] >= 13.45 && sorted[14] <= 13.95, `laps it pushes on stay close (${all})`)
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

test('the baseline is where the driver starts, not the fastest setup: freeing it up finds time, too far or tighter loses it', () => {
  const veh = baseline()
  const t = railTrainer(labTrack(DELLS), veh)
  while (!t.done) t.run(1000)
  const skill = t.skill()
  const said = new Set<string>()
  const run = (k: number) => {
    const car = { ...veh, handling: { entry: k * BASELINE_BALANCE.entry, center: k * BASELINE_BALANCE.center, exit: k * BASELINE_BALANCE.exit } }
    const r = runRail(car, DELLS, 14, undefined, (_w, _c, d) => {
      const what = railDriverTrying(d)
      if (what) said.add(what)
    }, (T) => {
      const d = newRailDriver(T, skill)
      railDriverRelearn(d)
      return d
    })
    return { r, pace: [...r.laps].sort((a, b) => a - b).slice(0, 5).reduce((a, b) => a + b, 0) / 5 }
  }
  const base = run(0), freed = run(-1), loose = run(-3.5), tight = run(1.5)
  const show = `baseline ${base.pace.toFixed(2)}, freed to neutral ${freed.pace.toFixed(2)}, far too free ${loose.pace.toFixed(2)}, tighter ${tight.pace.toFixed(2)} s`
  assert.ok(freed.pace < base.pace - 0.05, `freeing the baseline up to neutral is quicker (${show})`)
  assert.ok(loose.pace > freed.pace + 0.05, `too free is slower than neutral (${show})`)
  assert.ok(tight.pace > base.pace + 0.1, `tighter than the baseline is slower (${show})`)
  for (const x of [base, freed, loose, tight]) assert.equal(x.r.recovered, 0)
  assert.ok([...said].some((x) => x.includes('braking later')) && [...said].some((x) => x.includes('exit throttle')), `it pushes on the brake point and the throttle (${[...said].join(' | ')})`)
  assert.ok([...said].some((x) => x.includes(': ')), `and says what it felt (${[...said].join(' | ')})`)
})
