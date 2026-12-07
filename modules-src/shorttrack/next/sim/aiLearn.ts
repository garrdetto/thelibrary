import type { SimCar } from './car'
import { STEP } from './config'
import type { Difficulty } from './config'
import { clamp } from './math'
import type { World } from './world'

/**
 * How Short Track Showdown's AI drivers learn (next vehicle model), after the Setup Lab's test driver. Each one drives
 * five marks on top of its level's plan: `bk` how late it brakes (a multiple of the level's braking), `en` and `md`
 * its speed into and through the middle of the turns, `pk` where in the turn it goes back to the throttle (share of
 * the turn) and `ex` how much speed it lets itself gain from there to the end of the turn.
 *
 * Practice (`aiPractice.ts`, before the green): every lap the car tries one change, pushing first (later, faster,
 * sooner), and keeps it only if a clean lap came out quicker; a change that cost time is taken back and tried the
 * other way, then in a smaller step. After a change is taken back the next lap only times the car again, so each
 * trial is judged against a lap driven on the same marks.
 *
 * A practice lap is scored on its time and on how tidy it was (`WIDE_COST`, `SLIDE_COST`), so what the field learns
 * is a lap it can hold the racing line on: in practice that is braking a touch sooner, no slide on the way in, and
 * back to the throttle earlier.
 *
 * In the race every AI car starts on its level's share of what practice found and steps up when a driver is quicker:
 * when the best of its last few laps is slower than the quickest driver's best (times its level's `chase`), it takes
 * a bigger share of what it learned, enough to close the gap, and once it uses all of it, a little pace trim. That is
 * the learning the drivers see: the field gets quicker until it can race them.
 */
export const MARK_KEYS = ['bk', 'en', 'md', 'pk', 'ex'] as const
export type MarkKey = (typeof MARK_KEYS)[number]
export type AiMarks = Record<MarkKey, number>

/** The level's own plan, untouched. */
export const MARK_START: AiMarks = { bk: 1, en: 1, md: 1, pk: 0.55, ex: 1 }
export const MARK_MIN: AiMarks = { bk: 0.7, en: 0.9, md: 0.9, pk: 0.3, ex: 0 }
export const MARK_MAX: AiMarks = { bk: 1.6, en: 1.3, md: 1.3, pk: 0.75, ex: 5 }
export const MARK_STEP: AiMarks = { bk: 0.12, en: 0.025, md: 0.02, pk: 0.07, ex: 0.75 }
/** The way that pushes: brake later, carry more speed, pick the throttle up sooner, gain more on exit. */
const PUSH: AiMarks = { bk: 1, en: 1, md: 1, pk: -1, ex: 1 }
/** A lap has to be this much quicker (s) to count, and a change that failed both ways rests this many rounds. */
const GAIN = 0.004
const REST = 2
/**
 * A practice lap is scored on more than its time, so the field learns a lap it can hold the groove on: it pays
 * `WIDE_COST` seconds for every metre it ran off the racing line on average, and `SLIDE_COST` seconds for every
 * second it spent sliding. A change that is quicker only by running wide or sliding is not kept.
 */
export const WIDE_COST = 2
export const SLIDE_COST = 1.5

/**
 * By level: the share of what practice found a car starts on when the track has no record laps to aim at, and the
 * lap it goes after when a driver is quicker than it (a multiple of that driver's best lap).
 */
export const AI_LEARN: Record<Difficulty, { share: number; chase: number }> = {
  easy: { share: 0.75, chase: 1.012 },
  medium: { share: 1, chase: 0.995 },
  hard: { share: 1, chase: 0.978 },
}
/**
 * Stepping up: the least and most share a car adds at a time, the most pace trim a car may reach once it uses all it
 * learned, and the most trim it adds at a time.
 */
export const CHASE_SHARE: [number, number] = [0.05, 0.25]
export const CHASE_MAX = 1.1
const CHASE_TRIM = 0.02
/** A car within this of the lap it is after leaves its marks alone. */
const CHASE_NEAR = 1.002
/** It judges itself on the best of this many laps after stepping up, and the first laps after a green flag don't count, while the field is bunched. */
export const CHASE_LAPS = 3
const GREEN_SKIP = 2

export type AiLearn = {
  m: AiMarks
  /** The lap its current marks drive (s), once timed. */
  best: number
  trial: { key: MarkKey; prev: number } | null
  step: AiMarks
  dir: AiMarks
  miss: AiMarks
  rest: AiMarks
  next: number
  /** The coming lap only times the car. */
  timing: boolean
  /** Something this lap (traffic, a hit, a caution) makes its time no measure of the car. */
  dirty: boolean
  /**
   * In practice: how far the car was from the racing line this lap, summed over time (m·s), how long it slid (s), and
   * how far off the line the level's own plan runs on average (m), which is not held against a lap.
   */
  wide: number
  slide: number
  line: number
  /**
   * Its own clock (s of simulated time, so a page that is slowed in a background tab doesn't read as slow laps), when
   * the lap started on it, and the laps still to skip after a green flag.
   */
  clock: number
  skip: number
  /** When the lap started, the damage the car had then, and the laps and kept changes or steps up so far. */
  t0: number | null
  dmg: number
  laps: number
  gains: number
  /** In practice, lets the lap-time pacing of `aiPace` run (to find the trim that gives the level's lap). */
  band: boolean
  /** No trials: the car drives the marks it has. */
  frozen: boolean
  /** In a race: what practice found, the share of it the car drives with, and the lap time from none of it to all of it (s). */
  found: AiMarks | null
  share: number
  span: number
  /** The lap it goes after when a driver is quicker (see `AI_LEARN`), its quickest lap since it last stepped up and how many laps that is. */
  chase: number
  own: number
  seen: number
  /** The quickest lap it ever goes after (s; 0: no limit). Hard stops at the quick end of its window (`HARD_WINDOW`). */
  floor: number
  /**
   * Hard: the car is held to its own lap target all race by `aiPace` (the window is 0.2 s either side of the record
   * average), and stepping up after a quicker driver moves that target instead of its marks.
   */
  hold: boolean
}

export function newAiLearn(marks: AiMarks = MARK_START): AiLearn {
  const zero = (): AiMarks => ({ bk: 0, en: 0, md: 0, pk: 0, ex: 0 })
  return {
    m: { ...marks }, best: Infinity, trial: null, step: { ...MARK_STEP }, dir: { ...PUSH }, miss: zero(), rest: zero(),
    next: 0, timing: true, dirty: true, wide: 0, slide: 0, line: -1, clock: 0, skip: GREEN_SKIP, t0: null, dmg: 0, laps: 0, gains: 0, band: false, frozen: false,
    found: null, share: 0, span: 1, chase: 0, own: Infinity, seen: 0, floor: 0, hold: false,
  }
}

/** A share of the way from the plan to what practice found. */
export function marksShare(m: AiMarks, share: number): AiMarks {
  const out = { ...MARK_START }
  for (const k of MARK_KEYS) out[k] = MARK_START[k] + (m[k] - MARK_START[k]) * share
  return out
}

/** A race car's learner: it drives `share` of what practice found and steps up when a driver is quicker. */
export function raceLearner(found: AiMarks, share: number, span: number, chase: number, floor = 0, hold = false): AiLearn {
  const s = clamp(share, 0, 1)
  return { ...newAiLearn(marksShare(found, s)), frozen: true, timing: false, found: { ...found }, share: s, span: Math.max(0.05, span), chase, floor: Math.max(0, floor), hold }
}

/** How far (s) a held car moves its lap target a lap when it goes after a quicker driver. */
export const HOLD_STEP = 0.05

/** Starts the next trial: the next mark that isn't resting and has room to move. */
function tryNext(L: AiLearn): void {
  for (let n = 0; n < MARK_KEYS.length; n++) {
    const k = MARK_KEYS[(L.next + n) % MARK_KEYS.length]
    if (L.rest[k] > 0) {
      L.rest[k]--
      continue
    }
    let v = clamp(L.m[k] + L.dir[k] * L.step[k], MARK_MIN[k], MARK_MAX[k])
    if (Math.abs(v - L.m[k]) < 1e-9) {
      L.dir[k] = -L.dir[k]
      v = clamp(L.m[k] + L.dir[k] * L.step[k], MARK_MIN[k], MARK_MAX[k])
      if (Math.abs(v - L.m[k]) < 1e-9) continue
    }
    L.trial = { key: k, prev: L.m[k] }
    L.m[k] = v
    L.next = (L.next + n + 1) % MARK_KEYS.length
    return
  }
}

/** One practice lap done in `lap` seconds (null: not a full lap). Judges the change it was trying and starts the next. */
export function aiLearnLap(L: AiLearn, lap: number | null): void {
  const clean = lap != null && !L.dirty
  L.dirty = false
  L.laps++
  if (L.trial) {
    const t = L.trial, k = t.key
    L.trial = null
    if (clean && (lap as number) < L.best - GAIN) {
      L.best = lap as number
      L.gains++
      L.miss[k] = 0
      L.step[k] = Math.min(MARK_STEP[k] * 2, L.step[k] * 1.25)
    } else {
      L.m[k] = t.prev
      L.timing = true
      if (clean) {
        if (++L.miss[k] === 1) L.dir[k] = -L.dir[k]
        else {
          L.miss[k] = 0
          L.dir[k] = PUSH[k]
          L.step[k] *= 0.5
          L.rest[k] = REST
        }
      }
      return
    }
  } else if (L.timing) {
    if (!clean) return
    L.best = lap as number
    L.timing = false
  }
  if (!L.frozen && Number.isFinite(L.best)) tryNext(L)
}

/**
 * One race lap done. On a lap with clear track that was still slower than the lap the car is after, it takes more of
 * what it learned: enough share to close the gap (`span` is the lap time the whole share is worth), and once it uses
 * everything, a little pace trim. Returns true when it stepped up.
 */
export function aiChaseLap(L: AiLearn, c: SimCar, lap: number | null, quickest: number, apply: (c: SimCar) => void): boolean {
  const clear = lap != null && !L.dirty
  L.dirty = false
  L.laps++
  if (clear) {
    L.own = Math.min(L.own, lap as number)
    L.seen++
  }
  if (!L.found || !(L.chase > 0) || !Number.isFinite(quickest) || L.seen < CHASE_LAPS) return false
  const want = Math.max(quickest * L.chase, L.floor || 0)
  if (L.hold) {
    if (!c.lapTgt || c.lapTgt <= want + 1e-3) return false
    c.lapTgt = +Math.max(want, c.lapTgt - HOLD_STEP).toFixed(3)
    L.own = Infinity
    L.seen = 0
    L.gains++
    return true
  }
  if (L.own <= want * CHASE_NEAR) return false
  if (L.share < 1) {
    L.share = Math.min(1, L.share + clamp((L.own - want) / L.span, CHASE_SHARE[0], CHASE_SHARE[1]))
    L.m = marksShare(L.found, L.share)
  } else if ((c.paceK || 1) < CHASE_MAX) {
    c.paceK = Math.min(CHASE_MAX, (c.paceK || 1) * (1 + Math.min(CHASE_TRIM, L.own / want - 1)))
    apply(c)
  } else return false
  L.own = Infinity
  L.seen = 0
  L.gains++
  return true
}

const damage = (c: SimCar) => c.dmg.f + c.dmg.r + c.dmg.l + c.dmg.rt

/** Called every step with the car's distance past the line before and after it; at the line it closes the learner's lap. */
export function aiLearnStep(w: World, c: SimCar, oldSp: number, nsp: number, apply: (c: SimCar) => void): void {
  const L = c.learn
  if (!L || !c.ai || !c.local || c.isPace) return
  L.clock += STEP
  if (!(oldSp > w.track.P - 60 && nsp < 60)) return
  const lap = L.t0 != null ? L.clock - L.t0 : null, d = damage(c)
  L.t0 = L.clock
  if (w.race.ph !== 'green' || c.fin) {
    L.dirty = true
    L.skip = GREEN_SKIP
  } else if (L.skip > 0) {
    L.skip--
    L.dirty = true
  }
  if (d > L.dmg) L.dirty = true
  L.dmg = d
  if (!L.found) {
    const off = lap ? L.wide / lap : 0
    if (lap != null && !L.dirty && L.line < 0) L.line = off
    const score = lap == null ? null : lap + WIDE_COST * Math.max(0, off - Math.max(0, L.line)) + SLIDE_COST * L.slide
    L.wide = 0
    L.slide = 0
    aiLearnLap(L, score)
    return
  }
  let quickest = Infinity
  for (const o of w.cars.values()) if (!o.ai && !o.isPace && o.bestLap) quickest = Math.min(quickest, o.bestLap)
  aiChaseLap(L, c, lap, quickest, apply)
}
