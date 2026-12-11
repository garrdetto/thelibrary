import { aiPaceApply } from './ai'
import { AI_LEARN, MARK_START, marksShare, newAiLearn, raceLearner } from './aiLearn'
import type { AiMarks } from './aiLearn'
import { createCar } from './car'
import type { SimCar } from './car'
import { AI_LEVELS } from './config'
import type { Config, Difficulty, TrackDef } from './config'
import { clamp, rng } from './math'
import { beginRace, buildGrid, createWorld, tick } from './race'
import type { VehicleModel, World } from './world'

/**
 * Practice before the green, like the Setup Lab's test driver gets: one AI car of the race's level runs alone on a
 * copy of the track, headless, and learns its marks (`aiLearn.ts`): a lap is scored on its time and on how tidy it
 * was, so what it finds is a lap on the racing line without sliding. Then it finds where the level starts: the share
 * of those marks that drives the level's lap target (bisected over a few laps each), or, when all of it is still
 * slower than the target, the pace trim that makes up the rest. Without a target (a track with no record laps yet) the
 * level's own share is used. The host runs it in slices while the field rolls to the green and hands the result to
 * every AI car with `adoptPractice`.
 */
export const PRACTICE_LAPS = 70
/** Laps to settle on new marks before a lap is timed, bisection rounds for the share, and laps for the pace trim. */
const SETTLE = 2
const ROUNDS = 6
const TRIM_LAPS = 8
/** The least lap time the whole share is taken to be worth (s), so a small gain doesn't turn into wild steps. */
const SPAN_MIN = 0.3

export type AiPracticeResult = {
  diff: Difficulty
  /** What practice found. */
  found: AiMarks
  /** The lap on all of it and on none of it (s), with no pace trim. */
  lap: number
  lap0: number
  /** The lap the level aims at (null: none), the share of the marks that starts it there and the pace trim on top. */
  target: number | null
  share: number
  paceK: number
  laps: number
  gains: number
}

export type AiPractice = {
  readonly done: boolean
  readonly laps: number
  /** Runs for about `ms` milliseconds. */
  run(ms: number): void
  result(): AiPracticeResult
}

export function aiPractice(def: TrackDef, model: VehicleModel, diff: Difficulty, target: number | null, o: { cfg?: Partial<Config>; stockCar?: boolean; fl?: number; fw?: number; laps?: number } = {}): AiPractice {
  let clock = 1000
  const rand = rng(20261128), w = createWorld(def, rand, () => clock, model)
  if (o.cfg) Object.assign(w.cfg, o.cfg)
  const grid = buildGrid(rand, [{ id: 'host', number: '7' }], [], { ai: 0, diff }, null, w.cfg.maxCars)
  beginRace(w, grid, { attack: false, laps: 99999, mode: 'race', myId: 'host', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: o.stockCar ?? true, fl: o.fl, fw: o.fw }) })
  const A = AI_LEVELS[diff], c = w.cars.get('host') as SimCar, want = o.laps ?? PRACTICE_LAPS, aim = target && target > 0 ? target : null
  Object.assign(c, { isPlayer: false, ai: true, skill: A.sk[0] + A.sk[1] / 2, aiDecel: A.dc, passD: A.pass, gripB: A.gb, powB: A.pb, gripB0: A.gb, powB0: A.pb, laneCD: A.lc, aggr: A.ag, lapTgt: 0, paceK: 1 })
  const L = (c.learn = newAiLearn())
  let phase: 'learn' | 'all' | 'none' | 'fit' | 'trim' | 'done' = 'learn', found: AiMarks = { ...MARK_START }, lap = Infinity, lap0 = Infinity
  let share = AI_LEARN[diff].share, lo = 0, hi = 1, round = 0, from = 0, ticks = 0
  const drive = (s: number) => {
    L.m = marksShare(found, s)
    from = L.laps
  }
  const timed = () => L.laps >= from + SETTLE + 1 && c.lastLap != null
  const step = () => {
    clock += 1 / 120
    tick(w, () => null, true)
    w.events.length = 0
    if (++ticks > (want + 60) * 120 * 40) phase = 'done'
    if (phase === 'learn' && L.laps >= want) {
      if (L.trial) L.m[L.trial.key] = L.trial.prev
      L.trial = null
      found = { ...L.m }
      L.frozen = true
      phase = 'all'
      drive(1)
    } else if (phase === 'all' && timed()) {
      lap = c.lastLap as number
      phase = 'none'
      drive(0)
    } else if (phase === 'none' && timed()) {
      lap0 = c.lastLap as number
      if (!aim) phase = 'done'
      else if (aim <= Math.min(lap, lap0) || aim >= Math.max(lap, lap0)) {
        share = aim <= Math.min(lap, lap0) ? 1 : 0
        drive(share)
        L.band = true
        c.lapTgt = aim
        c.paceCk = null
        phase = 'trim'
      } else if (lap >= lap0) {
        share = 1
        phase = 'done'
      } else {
        phase = 'fit'
        drive((lo + hi) / 2)
      }
    } else if (phase === 'fit' && timed()) {
      const mid = (lo + hi) / 2
      if ((c.lastLap as number) > (aim as number)) lo = mid
      else hi = mid
      share = (lo + hi) / 2
      if (++round >= ROUNDS) phase = 'done'
      else drive(share)
    } else if (phase === 'trim' && L.laps >= from + TRIM_LAPS) phase = 'done'
  }
  return {
    get done() { return phase === 'done' },
    get laps() { return L.laps },
    run(ms) {
      const until = performance.now() + ms, going = () => phase !== 'done'
      while (going() && performance.now() < until) for (let i = 0; i < 240 && going(); i++) step()
    },
    result: () => ({ diff, found, lap, lap0, target: aim, share, paceK: phase === 'done' && L.band ? c.paceK || 1 : 1, laps: L.laps, gains: L.gains }),
  }
}

/**
 * Hands practice to the race: every AI car the host runs gets the level's share of what practice found, moved by the
 * car's own lap target (each car aims a little off its level's lap), and the pace trim. From then on the cars step up
 * by `aiLearn.ts` instead of being held to a lap time, never past `floor` (s). With `hold` (Hard with record laps) each car
 * is still held to its own lap target by `aiPace` all race, and stepping up moves that target, never past `floor`.
 */
export function adoptPractice(w: World, r: AiPracticeResult, floor = 0, hold = false): number {
  const span = Math.max(SPAN_MIN, r.lap0 - r.lap)
  let n = 0
  for (const c of w.cars.values()) {
    if (!c.ai || !c.local || c.isPace || c.isPlayer || c.learn) continue
    const own = r.target && c.lapTgt ? (r.target - c.lapTgt) / span : 0
    c.learn = raceLearner(r.found, clamp(r.share + own, 0, 1), span, AI_LEARN[r.diff].chase, floor, (hold || !!c.lapHold) && c.lapTgt > 0)
    c.paceK = r.paceK
    aiPaceApply(c)
    n++
  }
  return n
}
