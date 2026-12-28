import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ICONIC_FIELD } from '../iconic-schemes.js'
import { STUCK, aiConsts, aiCtl, sgnDs } from '../next/sim/ai'
import { createCar } from '../next/sim/car'
import type { SimCar } from '../next/sim/car'
import { STEP, TRACKS } from '../next/sim/config'
import type { TrackId } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { place } from '../next/sim/physics'
import { beginRace, buildGrid, createWorld, formLane, formV, setPhase, simCarFactory, tick } from '../next/sim/race'
import { LINE_SKILL, TELEMETRY, TelemetryRecorder, addLap, assignRaceLines, baselineLaps, exportBook, geometryLine, importBook, lineFromLap, telemetryLines, validLap } from '../next/sim/telemetry'
import type { TelemetryLap } from '../next/sim/telemetry'

const FIELD = ICONIC_FIELD.map((f: { number: string }) => String(f.number ?? '').replace(/\D/g, '').slice(0, 3))

/** A Time Attack session with the AI driving the player's car, its clean laps recorded. */
function attackLaps(track: TrackId, laps: number): { laps: TelemetryLap[]; times: number[] } {
  let clock = 1000
  const w = createWorld(TRACKS[track], rng(9), () => clock, 'next')
  beginRace(w, [{ id: 'me', number: '7', ai: false }], { attack: true, laps: 9999, mode: 'time-attack', myId: 'me', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: true }) })
  const c = w.cars.get('me') as SimCar
  Object.assign(c, { skill: 1.26, aiDecel: 12.2, gripB: 1.156, powB: 1.1 })
  const rec = new TelemetryRecorder(track), out: TelemetryLap[] = [], times: number[] = []
  let cr = c.cross
  for (let i = 0; i < 120 * 15 * (laps + 5) && out.length < laps; i++) {
    clock += STEP
    tick(w, () => null, true)
    const lap = rec.step(w, c, STEP)
    w.events.length = 0
    if (c.cross !== cr) {
      cr = c.cross
      if (c.lastLap) times.push(c.lastLap)
    }
    if (lap) out.push(lap)
  }
  return { laps: out, times }
}

test('telemetry: a clean lap is recorded every 50 ms of sim time with x, y, angle, speed, throttle and brake', () => {
  const { laps, times } = attackLaps('prison', 2)
  assert.equal(laps.length, 2)
  for (const l of laps) {
    assert.ok(validLap(l))
    assert.equal(l.source, 'player')
    assert.ok(Math.abs(l.samples.length - l.lapTime / TELEMETRY.interval) <= 2, `${l.samples.length} snapshots for a ${l.lapTime} s lap`)
    assert.ok(l.samples.every((p) => p.length === 6 && p[3] > 5 && p[4] >= 0 && p[4] <= 1 && p[5] >= 0 && p[5] <= 1))
    assert.ok(times.some((t) => Math.abs(t - l.lapTime) < 1e-3), 'the lap time is the car\'s own lap')
  }
})

test('telemetry: a lap with a hit, a reset or on autopilot is not recorded', () => {
  let clock = 1000
  const w = createWorld(TRACKS.prison, rng(9), () => clock, 'next')
  beginRace(w, [{ id: 'me', number: '7', ai: false }], { attack: true, laps: 9999, mode: 'time-attack', myId: 'me', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: true }) })
  const c = w.cars.get('me') as SimCar, rec = new TelemetryRecorder('prison')
  let got = 0, hit = false
  for (let i = 0; i < 120 * 70; i++) {
    clock += STEP
    tick(w, () => null, true)
    if (c.cross === 3 && !hit) {
      w.events.push({ t: 'impact', id: 'me', x: 0, y: 0, z: 0, v: 5, vx: 0, vz: 0, nx: 0, nz: 1, k: 'wall' })
      hit = true
    }
    if (rec.step(w, c, STEP)) got++
    w.events.length = 0
  }
  assert.ok(c.cross >= 5)
  assert.equal(got, c.cross - 3, 'every lap but the one with the hit')
})

test('telemetry: the book keeps the 20 quickest laps, quickest first, and survives export and import', () => {
  const { laps } = attackLaps('prison', 1), lap = laps[0]
  let book: TelemetryLap[] = []
  for (let i = 0; i < 25; i++) book = addLap(book, { ...lap, lapTime: 12 + ((i * 7) % 25) * 0.01, date: i }).book
  assert.equal(book.length, TELEMETRY.top)
  assert.deepEqual(book.map((l) => l.lapTime), [...book.map((l) => l.lapTime)].sort((a, b) => a - b))
  assert.equal(book[0].lapTime, 12)
  assert.equal(addLap(book, { ...lap, lapTime: 13, date: 99 }).rank, null, 'too slow for the top 20')
  assert.equal(addLap(book, { ...lap, lapTime: 11.9, date: 99 }).rank, 1)
  const json = JSON.stringify(exportBook('prison-v2', book))
  assert.deepEqual(importBook(json, 'prison-v2').map((l) => l.lapTime), book.map((l) => l.lapTime))
  assert.deepEqual(importBook(json, 'dells-v2'), [], 'another track\'s file is left out')
  assert.deepEqual(importBook('{not json', 'prison-v2'), [])
  assert.equal(importBook([{ ...lap, samples: [[1, 2, 3, NaN, 0, 0]] }], 'prison-v2').length, 0, 'broken laps are left out')
})

test('telemetry: a lap becomes a racing line every metre of the track, inside the AI\'s limits and without gaps', () => {
  for (const id of ['prison', 'bullring', 'parkoval'] as const) {
    const w = createWorld(TRACKS[id], rng(1), () => 0, 'next'), k = aiConsts(w), T = w.track
    const { laps } = attackLaps(id, 1)
    for (const l of [laps[0], baselineLaps(TRACKS[id], id, 'hard', { count: 1 })[0]]) {
      const line = lineFromLap(w, l)
      assert.ok(line, `${id}: ${l.source} lap converts`)
      assert.equal(line.lat.length, Math.ceil(T.P))
      for (let i = 0; i < line.lat.length; i++) {
        assert.ok(line.lat[i] >= k.LINE_LO - 1e-4 && line.lat[i] <= k.LINE_HI + 1e-4, `${id} ${i}: inside the track`)
        assert.ok((line.v as Float32Array)[i] > 15, `${id} ${i}: a speed at every metre (${(line.v as Float32Array)[i]})`)
      }
    }
    const cut = { ...laps[0], samples: laps[0].samples.slice(0, Math.floor(laps[0].samples.length / 2)) }
    assert.equal(lineFromLap(w, cut), null, 'half a lap is not a line')
  }
})

test('telemetry: with no laps the field still gets baseline lines from the track geometry, quicker alone than today\'s Hard pace', () => {
  const w = createWorld(TRACKS.prison, rng(1), () => 0, 'next')
  const geo = telemetryLines(w, [])
  assert.equal(geo.length, 5)
  assert.ok(geo.every((l) => l.v === null && l.source === 'baseline'))
  const base = baselineLaps(TRACKS.prison, 'prison', 'hard')
  assert.equal(base.length, 5)
  assert.ok(base.every((l) => l.lapTime > 10.3 && l.lapTime < 11.2), base.map((l) => l.lapTime).join(' '))
  const lines = telemetryLines(w, [], base)
  assert.ok(lines.length === 5 && lines.every((l) => l.v))
  const g = geometryLine(w, 0.45, 0.5), b = geometryLine(w, 0, 0)
  assert.ok(g.lat[Math.round(w.track.T1 + w.track.TURN / 2)] > b.lat[Math.round(w.track.T1 + w.track.TURN / 2)], 'a variant runs higher at the apex')
})

test('telemetry: every AI car gets a line and a skill inside its level, the fastest car the fastest line, and no lap-window hold', () => {
  let clock = 1000
  const rand = rng(4), w = createWorld(TRACKS.prison, rand, () => clock, 'next')
  beginRace(w, buildGrid(rand, [{ id: 'host', number: '7' }], FIELD, { ai: 19, diff: 'hard' }, 11.666, w.cfg.maxCars, { fast: 11.5, mid: 11.7, slow: 11.9, aim: 11.6 }),
    { attack: false, laps: 5, mode: 'race', myId: 'host', host: true, make: simCarFactory(() => true) })
  const lines = telemetryLines(w, [], baselineLaps(TRACKS.prison, 'prison', 'hard'))
  assignRaceLines(w, lines, rand, { diff: 'hard' })
  const ai = [...w.cars.values()].filter((c) => c.ai && !c.isPace)
  assert.ok(ai.length === 19 && ai.every((c) => c.rl && !c.lapHold))
  const [lo, hi] = LINE_SKILL.hard
  assert.ok(ai.every((c) => (c.lineSkill as number) >= lo - 1e-9 && (c.lineSkill as number) <= hi + 1e-9 && (c.lineSkill as number) <= LINE_SKILL.bounds[1]))
  assert.ok(new Set(ai.map((c) => c.rl?.id)).size === lines.length, 'every line is raced')
  const top = ai.reduce((a, b) => ((a.lineSkill as number) > (b.lineSkill as number) ? a : b)), quickest = [...lines].sort((a, b) => a.lapTime - b.lapTime)[0]
  assert.equal(top.rl?.id, quickest.id)
  assert.ok(!w.cars.get('host')?.rl, 'the human\'s car is left alone')
})

/** An all-AI Hard race on telemetry lines, with its pace lap and green-flag contact counted. */
function lineRace(track: TrackId, laps: number, seed: number) {
  let clock = 1000
  const rand = rng(seed), w = createWorld(TRACKS[track], rand, () => clock, 'next')
  beginRace(w, buildGrid(rand, [], FIELD, { ai: 19, diff: 'hard' }, null, w.cfg.maxCars), { attack: false, laps, mode: 'race', myId: 'none', host: true, make: simCarFactory(() => true) })
  assignRaceLines(w, telemetryLines(w, [], baselineLaps(TRACKS[track], track, 'hard')), rand, { diff: 'hard' })
  const cars = [...w.cars.values()], T = w.track, last = new Map<string, number>(), cross = new Map(cars.map((c) => [c.id, c.cross]))
  let pace = 0, paceHits = 0, hits = 0, resets = 0, n = 0, paceLat = 0
  const lapList: number[] = []
  while (w.race.ph !== 'done' && n < 120 * 60 * (laps + 3)) {
    clock += STEP
    tick(w, () => null, true)
    n++
    for (const e of w.events) {
      if (e.t === 'reset') resets++
      if (e.t !== 'impact' || e.k !== 'car' || (last.get(e.id) ?? -9) > clock - 0.5) continue
      last.set(e.id, clock)
      if (w.race.ph === 'pace') paceHits += 0.5
      else hits += 0.5
    }
    w.events.length = 0
    if (w.race.ph === 'pace') {
      pace += STEP
      if ((w.race.formP ?? 0) > -T.P / 2 + 100) for (const c of cars) paceLat = Math.max(paceLat, Math.abs(c.tp.lat - formLane(w, c, c.tp.s)))
    }
    for (const c of cars) if (c.cross !== cross.get(c.id)) {
      if (c.cross > 3 && c.lastLap && w.race.ph === 'green') lapList.push(c.lastLap)
      cross.set(c.id, c.cross)
    }
  }
  return { w, pace, paceHits, hits100: (hits / Math.max(1, lapList.length)) * 100, resets, lapList, mean: lapList.reduce((a, b) => a + b, 0) / lapList.length, paceLat }
}

test('races on telemetry lines at Prison: quick, clean, nobody stuck, and a pace lap on the racing line with no contact', () => {
  const runs = [20261219, 20261226, 20261233, 20261240].map((seed) => lineRace('prison', 10, seed))
  for (const r of runs) {
    assert.equal(r.w.race.ph, 'done')
    assert.equal(r.resets, 0)
    assert.equal(r.paceHits, 0, 'no contact coming to the green')
    assert.ok(r.pace < 8, `pace lap ${r.pace.toFixed(1)} s (8.3 s before)`)
    assert.ok(r.paceLat < 2.5, `the files hold their lanes on the line (${r.paceLat.toFixed(2)} m)`)
    assert.ok(Math.min(...r.lapList) < 11, `best lap ${Math.min(...r.lapList).toFixed(3)} s`)
  }
  const mean = runs.reduce((a, r) => a + r.mean, 0) / runs.length, hits = runs.reduce((a, r) => a + r.hits100, 0) / runs.length
  assert.ok(mean < 11.6, `mean lap ${mean.toFixed(3)} s (12.0 before the lift-only driving)`)
  assert.ok(hits < 22, `${hits.toFixed(1)} contacts per 100 laps`)
  console.log(`# prison lines: mean ${mean.toFixed(3)} s, ${hits.toFixed(1)} contacts per 100 laps, pace ${runs.map((r) => r.pace.toFixed(1)).join('/')} s`)
})

test('the pace lap on asphalt follows the racing line and comes round quicker', () => {
  const w = createWorld(TRACKS.prison, rng(1), () => 0, 'next'), T = w.track, k = aiConsts(w)
  const mid = T.T1 + T.TURN / 2, inner = { fl: 1, fw: 1, fileLane: 0 }, outer = { fl: 1, fw: 1, fileLane: 5.4 }
  assert.ok(formLane(w, inner, mid) < k.LINE_LO + 0.6, 'the inside file is on the apron mid-turn')
  assert.ok(formLane(w, outer, T.T1 - T.L / 2) > k.LINE_HI - 0.6, 'the outside file is by the wall on the straight')
  assert.ok(formLane(w, outer, mid) - formLane(w, inner, mid) >= k.AI_TOUCH * 1.3, 'with a gap between the doors')
  assert.ok(formV(w) > 29, `average ${formV(w).toFixed(1)} m/s of track (28.2 before)`)
})

test('stuck recovery: a car stopped across the track backs out, turns down the track and drives on without a reset', () => {
  let clock = 1000
  const rand = rng(2), w = createWorld(TRACKS.prison, rand, () => clock, 'next')
  beginRace(w, buildGrid(rand, [], FIELD, { ai: 1, diff: 'hard' }, null, w.cfg.maxCars), { attack: false, laps: 9, mode: 'race', myId: 'none', host: true, make: simCarFactory(() => true) })
  assignRaceLines(w, telemetryLines(w, []), rand, { diff: 'hard' })
  setPhase(w, 'green')
  const c = [...w.cars.values()].find((x) => x.ai) as SimCar, T = w.track
  place(w, c, 60, T.HW - 1.6)
  const tc = T.center(60)
  c.h = Math.atan2(tc.nx, tc.nz)
  c.vx = c.vz = c.vf = 0
  let ctl = aiCtl(w, c, STEP)
  for (let t = 0; t < STUCK.after + 0.1; t += STEP) ctl = aiCtl(w, c, STEP)
  assert.ok((c.recoverT ?? 0) > 0, `it starts backing out after ${STUCK.after} s`)
  assert.equal(ctl.thr, false)
  assert.equal(ctl.brk, true)
  let reversed = false, resets = 0, moving = false
  for (let i = 0; i < 120 * 8; i++) {
    clock += STEP
    tick(w, () => null, true)
    for (const e of w.events) if (e.t === 'reset') resets++
    w.events.length = 0
    if (c.vf < -0.5) reversed = true
    if (reversed && c.vf > 12) moving = true
  }
  assert.ok(reversed, 'it reversed')
  assert.ok(moving, 'then drove on')
  assert.equal(resets, 0, 'without being put back on the track')
  assert.ok(Math.abs(sgnDs(w, c.tp.s, 60)) > 20)
})
