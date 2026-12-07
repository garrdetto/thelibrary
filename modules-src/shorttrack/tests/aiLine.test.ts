import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ICONIC_FIELD } from '../iconic-schemes.js'
import { SIDE_APRON, aiConsts, aiLine, sideApronLane } from '../next/sim/ai'
import { aiChaseLap, raceLearner, MARK_START } from '../next/sim/aiLearn'
import { TRACKS, labTrack } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { LAUNCH_D, beginRace, buildGrid, createWorld, hardBand, simCarFactory, tick } from '../next/sim/race'

const FIELD = ICONIC_FIELD.map((f: { number: string }) => String(f.number ?? '').replace(/\D/g, '').slice(0, 3))
const LAPS = Array.from({ length: 25 }, (_x, i) => 12000 + i * 40)

test('Hard laps within 0.2 s of the average of the top 20 record laps: targets drawn from the average to 0.2 s under it', () => {
  const band = hardBand(LAPS)!
  assert.equal(band.mid, 12.38)
  assert.equal(band.fast, 12.18)
  assert.equal(band.slow, 12.58)
  assert.equal(band.aim, 12.28)
  assert.equal(hardBand([12000, 12100]), null)
  const grid = buildGrid(rng(3), [{ id: 'host', number: '7' }], FIELD, { ai: 19, diff: 'hard' }, 12.4, 20, band)
  const ai = grid.filter((e) => e.ai), tl = ai.map((e) => e.tl as number)
  assert.ok(tl.length > 10)
  for (const t of tl) assert.ok(t >= band.fast - 1e-9 && t <= band.mid + 1e-9, `lap target ${t}`)
  assert.ok(ai.every((e) => e.hd === 1), 'every Hard car is held to its target')
  const medium = buildGrid(rng(3), [{ id: 'host', number: '7' }], FIELD, { ai: 19, diff: 'medium' }, 12.4, 20, band)
  assert.ok(medium.filter((e) => e.ai).every((e) => Math.abs((e.tl as number) - 12.4 * 0.99375) < 0.1 && !e.hd), 'other levels keep the baseline')
})

test('a Hard car never chases a quicker driver past the quick end of the window', () => {
  const found = { ...MARK_START, en: MARK_START.en + 0.1 }, car = { paceK: 1 } as never, apply = () => {}
  const L = raceLearner(found, 0.5, 2, 0.978, 12.36)
  const laps = [12.3, 12.3, 12.3, 12.3].map((t) => aiChaseLap(L, car, t, 11.5, apply))
  assert.deepEqual(laps, [false, false, false, false], 'already at the quick end of the band')
  const S = raceLearner(found, 0.5, 2, 0.978, 12.36)
  ;[12.7, 12.7, 12.7, 12.7].forEach((t) => aiChaseLap(S, car, t, 11.5, apply))
  assert.ok(S.share > 0.5, 'a slower car still steps up toward the band')
  const H = raceLearner(found, 0.5, 2, 0.978, 12.36, true), held = { paceK: 1, lapTgt: 12.5 } as { paceK: number; lapTgt: number }
  ;[12.5, 12.5, 12.5, 12.5].forEach((t) => aiChaseLap(H, held as never, t, 11.5, apply))
  assert.ok(held.lapTgt < 12.5 && held.lapTgt >= 12.36 - 1e-9, `a held car lowers its lap target instead, never past the window (${held.lapTgt})`)
  assert.equal(H.share, 0.5)
})

test('on asphalt the AI line runs down on the apron in the turns and up by the wall on the straights', () => {
  for (const def of [TRACKS.prison, TRACKS.bullring, TRACKS.dells, labTrack({ radiusFt: 165, bankDeg: 9, straightBankDeg: 6 })]) {
    const w = createWorld(def, rng(1), () => 0, 'next'), T = w.track
    const k = aiConsts(w)
    for (let s = 0; s < T.P; s += 3) assert.ok(aiLine(w, s) >= k.LINE_LO - 1e-4 && aiLine(w, s) <= k.LINE_HI + 1e-4, `inside the track at ${s}`)
    assert.ok(aiLine(w, T.T1 + T.TURN / 2) < k.LINE_LO + 0.6, `${def.name}: on the apron in the middle of the turn`)
    assert.ok(aiLine(w, T.T1 - T.L / 2) > k.LINE_HI - 0.6, `${def.name}: by the wall in the middle of the straight`)
    assert.ok(k.LINE_HI < T.HW - k.AI_TOUCH / 2, 'never on the wall')
    assert.ok(Math.abs(k.SIDE_TIGHT - k.AI_TOUCH * 1.2) < 1e-9)
  }
  const dirt = createWorld(TRACKS.dirt, rng(1), () => 0, 'next')
  assert.equal(aiLine(dirt, 10), dirt.track.grooveLat(10), 'dirt keeps its groove')
})

test('side by side in a turn the outside car runs its inside door a car width and a quarter off the apron', () => {
  const w = createWorld(TRACKS.prison, rng(1), () => 0, 'next'), car = { fl: 1, fw: 1 }
  const W = aiConsts(w, car).AI_TOUCH, lane = sideApronLane(w, car)
  assert.equal(SIDE_APRON, 1.25)
  assert.ok(Math.abs(lane - W / 2 - (-w.track.HW + 1.25 * W)) < 1e-9)
  assert.ok(lane + W / 2 < w.track.HW, 'with the wall still outside it')
})

test('a Hard car held to its window gets no pack boost', () => {
  let clock = 1000
  const w = createWorld(TRACKS.prison, rng(5), () => clock, 'next')
  const band = hardBand(LAPS)!
  beginRace(w, buildGrid(rng(5), [{ id: 'host', number: '7' }], FIELD, { ai: 9, diff: 'hard' }, 12.4, w.cfg.maxCars, band),
    { attack: false, laps: 5, mode: 'race', myId: 'host', host: true, make: simCarFactory(() => false) })
  const ai = [...w.cars.values()].filter((c) => c.ai && !c.isPace)
  assert.ok(ai.length >= 9 && ai.every((c) => c.lapHold))
  for (let n = 0; n < 120 * 40; n++) { clock += 1 / 120; tick(w, () => null, true); w.events.length = 0 }
  assert.equal(w.race.ph, 'green')
  assert.ok(ai.every((c) => (c.boost ?? 1) === 1), 'no held car is boosted')
})

test('every car is on full throttle just before the line coming to the green', () => {
  let clock = 1000
  const w = createWorld(TRACKS.prison, rng(5), () => clock, 'next')
  const grid = buildGrid(rng(5), [{ id: 'host', number: '7' }], FIELD, { ai: 9, diff: 'hard' }, 11.666, w.cfg.maxCars)
  beginRace(w, grid, { attack: false, laps: 5, mode: 'race', myId: 'host', host: true, make: simCarFactory(() => false) })
  const host = w.cars.get('host')!
  Object.assign(host, { isPlayer: true })
  const thr = new Map<string, boolean>()
  let n = 0
  while (w.race.ph === 'pace' && n++ < 120 * 120) {
    clock += 1 / 120
    tick(w, () => null, true)
    w.events.length = 0
    if (w.race.formP != null && w.race.formP > -LAUNCH_D + 8) w.cars.forEach((c) => !c.isPace && c.vis && thr.set(c.id, thr.get(c.id) || c.thr >= 0.99))
  }
  assert.equal(w.race.ph, 'green')
  const cars = [...w.cars.values()].filter((c) => !c.isPace && c.vis)
  assert.ok(cars.length >= 10)
  for (const c of cars) assert.ok(thr.get(c.id), `${c.id} on the throttle before the line`)
})
