import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ICONIC_FIELD } from '../iconic-schemes.js'
import { LIFT_PLAN } from '../next/sim/ai'
import { createCar } from '../next/sim/car'
import type { SimCar } from '../next/sim/car'
import { AI_LEVELS, STEP, TRACKS } from '../next/sim/config'
import type { TrackId } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { beginRace, buildGrid, createWorld, simCarFactory, tick } from '../next/sim/race'
import { assignRaceLines, baselineLaps, geometryLine, telemetryLines } from '../next/sim/telemetry'

const FIELD = ICONIC_FIELD.map((f: { number: string }) => String(f.number ?? '').replace(/\D/g, '').slice(0, 3))

/** One Hard AI car alone on the field's line: its lap times and how often it touched the brake once rolling. */
function soloLaps(track: TrackId, laps: number): { times: number[]; brake: number; walls: number } {
  let clock = 1000
  const w = createWorld(TRACKS[track], rng(1), () => clock, 'next')
  beginRace(w, [{ id: 'test', number: '0', ai: true }], { attack: true, laps: 9999, mode: 'time-attack', myId: 'none', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: true }) })
  const A = AI_LEVELS.hard, c = w.cars.get('test') as SimCar
  Object.assign(c, { ai: true, local: true, skill: A.sk[0], aiDecel: A.dc, passD: A.pass, gripB: A.gb, powB: A.pb, gripB0: A.gb, powB0: A.pb, laneCD: A.lc, aggr: A.ag, lapTgt: 0, lapHold: false })
  c.rl = geometryLine(w, 0, 0)
  c.lineSkill = 1
  const times: number[] = []
  let cross = c.cross, brake = 0, walls = 0
  for (let i = 0; i < 120 * 20 * (laps + 3) && times.length < laps; i++) {
    clock += STEP
    tick(w, () => null, true)
    for (const e of w.events) if (e.t === 'impact') walls++
    w.events.length = 0
    if (c.cross > 2 && c.brk) brake++
    if (c.cross !== cross) {
      if (c.cross > 3 && c.lastLap) times.push(c.lastLap)
      cross = c.cross
    }
  }
  return { times, brake, walls }
}

test('lift-only: alone on the line the AI laps on throttle and lift, never the brake, near the record laps', () => {
  for (const [track, under] of [['prison', 10.8], ['dells', 11.8], ['bullring', 12.2]] as [TrackId, number][]) {
    const r = soloLaps(track, 4)
    assert.equal(r.times.length, 4, track)
    assert.equal(r.brake, 0, `${track}: no brake once rolling`)
    assert.equal(r.walls, 0, `${track}: no wall`)
    assert.ok(Math.max(...r.times) < under, `${track}: laps ${r.times.map((t) => t.toFixed(3)).join(' ')}`)
  }
  assert.ok(LIFT_PLAN.decel < AI_LEVELS.hard.dc / 2, 'slowdowns are planned at the lift-off rate, not the brakes')
})

/** A Hard race at Prison. With `freeze`, a car mid-field is stopped sideways 20 s after the green and held there for `freeze` s. */
function wreckRace(seed: number, freeze: number) {
  let clock = 1000
  const rand = rng(seed), w = createWorld(TRACKS.prison, rand, () => clock, 'next')
  beginRace(w, buildGrid(rand, [], FIELD, { ai: 15, diff: 'hard' }, null, w.cfg.maxCars), { attack: false, laps: 12, mode: 'race', myId: 'none', host: true, make: simCarFactory(() => true) })
  assignRaceLines(w, telemetryLines(w, [], baselineLaps(TRACKS.prison, 'prison', 'hard')), rand, { diff: 'hard' })
  const cars = [...w.cars.values()].filter((c) => !c.isPace), stopped = new Map<string, number>()
  let n = 0, green = -1, victim: SimCar | null = null, brake = 0, rolling = 0
  while (w.race.ph !== 'done' && n < 120 * 200) {
    clock += STEP
    n++
    tick(w, () => null, true)
    w.events.length = 0
    if (w.race.ph === 'green' && green < 0) green = n
    if (green < 0) continue
    const t = (n - green) / 120
    if (freeze && t > 20 && !victim) {
      victim = [...cars].sort((a, b) => a.tp.s - b.tp.s)[Math.floor(cars.length / 2)]
      const tc = w.track.center(victim.tp.s)
      Object.assign(victim, { h: Math.atan2(tc.tx, tc.tz) + Math.PI / 2, ai: false, isPlayer: true })
    }
    if (victim && t < 20 + freeze) victim.vx = victim.vz = victim.av = 0
    for (const c of cars) {
      if (c === victim || !c.vis || c.fin || w.race.ph !== 'green') continue
      rolling++
      if (c.brk) brake++
      if (Math.hypot(c.vx, c.vz) < 4) stopped.set(c.id, (stopped.get(c.id) ?? 0) + STEP)
    }
  }
  return { done: w.race.ph === 'done', stopped: Math.max(0, ...stopped.values()), brake: brake / Math.max(1, rolling) }
}

test('lift-only: a Hard field races on the gas and lift, touching the brake only in traffic', () => {
  const r = wreckRace(777, 0)
  assert.ok(r.done)
  assert.ok(r.brake < 0.02, `brake ${(r.brake * 100).toFixed(2)} % of the time`)
  assert.ok(r.stopped < 1, `no car stops on the track (${r.stopped.toFixed(1)} s)`)
})

test('a car stopped sideways in front of the field: the cars behind go around it instead of parking behind it', () => {
  for (const seed of [777, 790, 803]) {
    const r = wreckRace(seed, 8)
    assert.ok(r.done, `seed ${seed}`)
    assert.ok(r.stopped < 4.5, `seed ${seed}: the longest any other car sat still was ${r.stopped.toFixed(1)} s (about 10 s and up to 14 cars before)`)
  }
})
