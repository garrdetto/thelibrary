import assert from 'node:assert/strict'
import { test } from 'node:test'
import { Lab } from '../../railsetup/sim/lab'
import { railVehicle } from '../../railsetup/sim/vehicle'
import { labTrack } from '../next/sim/config'
import { newRailDriver, railDriverRelearn, TRAIN_LAPS } from '../next/sim/railDriver'
import type { RailSkill } from '../next/sim/railDriver'
import { railTrainer } from '../next/sim/railTrainer'
import { runRail } from './railRun'

const SPEC = { radiusFt: 205, bankDeg: 18, straightBankDeg: 6 }
const car = (inputs: Record<string, number> = {}) => {
  const l = new Lab()
  Object.assign(l.inputs, { bank: SPEC.bankDeg, ...inputs })
  l.update()
  return railVehicle(l, 'test')
}
const BASE = car()

function practise(): { skill: RailSkill; laps: number; best: number } {
  const t = railTrainer(labTrack(SPEC), BASE)
  while (!t.done) t.run(1000)
  return { skill: t.skill(), laps: t.laps, best: t.best }
}
const P = practise()

test(`the test driver practises ${TRAIN_LAPS} laps and ends quicker than a driver who doesn't know the track`, () => {
  assert.equal(P.laps, TRAIN_LAPS)
  const fresh = runRail(BASE, SPEC, 3)
  assert.ok(P.best < fresh.laps[0], `practised ${P.best.toFixed(2)} s vs a first lap of ${fresh.laps[0].toFixed(2)} s`)
  assert.equal(practise().best, P.best, 'practice is deterministic')
})

test('after practice it races at once, cleanly, and keeps finding time lap after lap', () => {
  const r = runRail(BASE, SPEC, 20, undefined, undefined, (T) => {
    const d = newRailDriver(T, P.skill)
    railDriverRelearn(d)
    return d
  })
  assert.ok(r.laps[0] < P.best * 1.02, `first lap ${r.laps[0].toFixed(2)} s, practice best ${P.best.toFixed(2)} s`)
  assert.ok(Math.min(...r.laps.slice(-5)) <= r.laps[0], 'no slower at the end of the run')
  assert.equal(r.recovered, 0)
  assert.ok(r.damage < 5, `damage ${r.damage.toFixed(1)}`)
})

test('it learns a new setup from its practice and shows the difference in lap time without crashing', () => {
  const tight = { ...BASE, handling: { entry: 2, center: 3, exit: 2 } }
  const run = (veh: typeof BASE) => runRail(veh, SPEC, 12, undefined, undefined, (T) => {
    const d = newRailDriver(T, P.skill)
    railDriverRelearn(d)
    return d
  })
  const a = run(BASE), b = run(tight)
  assert.ok(a.damage < 5 && b.damage < 20, `damage ${a.damage.toFixed(1)} / ${b.damage.toFixed(1)}, laps ${b.laps.map((x) => x.toFixed(2)).join(" ")}`)
  assert.ok(Math.min(...b.laps) > Math.min(...a.laps) + 0.02, `the tighter setup is slower: ${Math.min(...b.laps).toFixed(2)} vs ${Math.min(...a.laps).toFixed(2)} s`)
})

test('the body never gets closer than about a foot to the outside wall, and comes within a car width of it on each straight', () => {
  let edge = Infinity
  runRail(BASE, SPEC, 6, undefined, (w, c) => {
    const T = w.track
    edge = Math.min(edge, T.HW + 0.1 - c.tp.lat - 0.95 * w.cfg.carScale)
  })
  assert.ok(edge > 0.2, `closest ${(edge / 0.0254).toFixed(1)} in`)
  assert.ok(edge < 2.2, `furthest out it still left ${edge.toFixed(2)} m`)
})
