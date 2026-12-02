import { createCar } from './car'
import type { TrackDef } from './config'
import { STEP } from './config'
import { rng } from './math'
import { place, repairCar } from './physics'
import { createWorld, simulate } from './race'
import type { RailVehicle } from './railCar'
import { lineLat, newRailDriver, railDriverControls, railDriverLap, railDriverSkill, railRecover, TRAIN_LAPS } from './railDriver'
import type { RailSkill } from './railDriver'
import { newRailState } from './railDynamics'

export type RailTrainer = {
  /** Timed laps run so far, how many it runs, its best clean lap (s) and whether it has finished. */
  readonly laps: number
  readonly total: number
  readonly best: number
  readonly done: boolean
  /** Runs the training for about `ms` milliseconds of compute (call it again until `done`). */
  run(ms: number): void
  /** What the driver has learned so far. */
  skill(): RailSkill
}

/**
 * The test driver's own practice: `total` timed laps alone on the track in `veh` (the test drive baseline), learning
 * lap by lap as in the track test, with the car repaired after every lap so a crash doesn't spoil the next ones. Its
 * skill at the end is the driver's baseline for that track. It starts the way the track test does (just past the line at
 * 12 m/s). Deterministic, and quick (about 20 ms of compute a lap).
 */
export function railTrainer(def: TrackDef, veh: RailVehicle, total = TRAIN_LAPS): RailTrainer {
  let clock = 0
  const w = createWorld(def, rng(7), () => clock, 'next'), T = w.track
  const c = createCar('trainer', { local: true, player: true, stockCar: true })
  w.cars.set(c.id, c)
  const start = () => {
    const s = T.S_LINE + 12
    place(w, c, s, lineLat(T, s))
    c.rail = newRailState(veh, T)
    c.vx = Math.sin(c.h) * 12
    c.vz = Math.cos(c.h) * 12
    c.rail.omega = 12 / ((veh.rollout[2] + veh.rollout[3]) / (4 * Math.PI))
  }
  start()
  w.race.ph = 'attack'
  w.race.mode = 'time-attack'
  const d = newRailDriver(T)
  const limit = Math.round((total + 3) * 90 / STEP)
  let laps = 0, tick = 0, lastCross = c.cross, done = false

  const step = () => {
    clock += STEP
    tick++
    simulate(w, STEP, (car) => railDriverControls(w, car, d))
    w.events.length = 0
    const st = c.rail
    if (!st || !Number.isFinite(c.x + c.z + c.vx + c.vz + st.z + st.pf)) {
      start()
      d.incident = true
    } else if (d.stuck > 2) railRecover(w, c, d)
    if (c.cross !== lastCross) {
      lastCross = c.cross
      const timed = c.lastLap != null && c.cross > 2
      d.hurtLap = d.hurt
      railDriverLap(d, T, timed ? (c.lastLap as number) : undefined)
      repairCar(w, c)
      d.hurt = d.hurtLap = 0
      if (timed) laps++
    }
    if (laps >= total || tick >= limit) done = true
  }

  return {
    get laps() { return laps },
    total,
    get best() { return d.skill.best },
    get done() { return done },
    run(ms: number) {
      const t0 = performance.now()
      while (!done && performance.now() - t0 < ms) for (let k = 0; k < 60 && !done; k++) step()
    },
    skill: () => railDriverSkill(d),
  }
}
