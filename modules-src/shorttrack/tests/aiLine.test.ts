import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ICONIC_FIELD } from '../iconic-schemes.js'
import { aiConsts, aiLine } from '../next/sim/ai'
import { aiChaseLap, raceLearner, MARK_START } from '../next/sim/aiLearn'
import { TRACKS, labTrack } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { LAUNCH_D, beginRace, buildGrid, createWorld, hardBand, simCarFactory, tick } from '../next/sim/race'
import { lineLat } from '../next/sim/railDriver'

const FIELD = ICONIC_FIELD.map((f: { number: string }) => String(f.number ?? '').replace(/\D/g, '').slice(0, 3))
const LAPS = Array.from({ length: 25 }, (_x, i) => 12000 + i * 40)

test('Hard draws every lap target between the 10th and 20th fastest record laps, 0.2 s either side', () => {
  const band = hardBand(LAPS)!
  assert.equal(band.fast, 12.16)
  assert.equal(band.slow, 12.96)
  assert.equal(hardBand([12000, 12100]), null)
  const grid = buildGrid(rng(3), [{ id: 'host', number: '7' }], FIELD, { ai: 19, diff: 'hard' }, 12.4, 20, band)
  const tl = grid.filter((e) => e.ai).map((e) => e.tl as number)
  assert.ok(tl.length > 10)
  for (const t of tl) assert.ok(t >= band.fast && t <= band.slow, `lap target ${t}`)
  const medium = buildGrid(rng(3), [{ id: 'host', number: '7' }], FIELD, { ai: 19, diff: 'medium' }, 12.4, 20, band)
  assert.ok(medium.filter((e) => e.ai).every((e) => Math.abs((e.tl as number) - 12.4 * 0.99375) < 0.1), 'other levels keep the baseline')
})

test('a Hard car never chases a quicker driver past the 10th fastest lap less 0.2 s', () => {
  const found = { ...MARK_START, en: MARK_START.en + 0.1 }, car = { paceK: 1 } as never, apply = () => {}
  const L = raceLearner(found, 0.5, 2, 0.978, 12.36)
  const laps = [12.3, 12.3, 12.3, 12.3].map((t) => aiChaseLap(L, car, t, 11.5, apply))
  assert.deepEqual(laps, [false, false, false, false], 'already at the quick end of the band')
  const S = raceLearner(found, 0.5, 2, 0.978, 12.36)
  ;[12.7, 12.7, 12.7, 12.7].forEach((t) => aiChaseLap(S, car, t, 11.5, apply))
  assert.ok(S.share > 0.5, 'a slower car still steps up toward the band')
})

test('on asphalt the AI drives the Setup Lab test car line, and keeps a fifth of a car width side by side', () => {
  for (const def of [TRACKS.prison, labTrack({ radiusFt: 165, bankDeg: 9, straightBankDeg: 6 })]) {
    const w = createWorld(def, rng(1), () => 0, 'next'), T = w.track
    const k = aiConsts(w)
    for (let s = 0; s < T.P; s += 7) assert.ok(aiLine(w, s) <= lineLat(T, s) + 1e-4 && aiLine(w, s) <= k.LINE_HI + 1e-4, `under the Lab line at ${s}`)
    assert.ok(Math.abs(aiLine(w, T.T1 + T.TURN / 2) - lineLat(T, T.T1 + T.TURN / 2)) < 1e-3, 'on the apron in the middle of the turn')
    assert.ok(Math.abs(k.SIDE_TIGHT - k.AI_TOUCH * 1.2) < 1e-9)
  }
  const dirt = createWorld(TRACKS.dirt, rng(1), () => 0, 'next')
  assert.equal(aiLine(dirt, 10), dirt.track.grooveLat(10), 'dirt keeps its groove')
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
