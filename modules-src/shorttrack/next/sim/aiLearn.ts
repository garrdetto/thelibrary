import type { SimCar } from './car'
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
 * In the race every AI car starts on its level's share of what practice found, in the same car as the drivers (no
 * extra grip or power), and steps up when a driver is quicker: on any lap it had clear track and still lapped slower
 * than the quickest driver's best (times its level's `chase`), it takes a bigger share of what it learned, enough to
 * close the gap, up to `CHASE_TOP` of it. That is the learning the drivers see: the field gets quicker lap by lap until it
 * can race them.
 */
export const MARK_KEYS = ['bk', 'en', 'md', 'pk', 'ex'] as const
export type MarkKey = (typeof MARK_KEYS)[number]
export type AiMarks = Record<MarkKey, number>

/** The level's own plan, untouched. */
export const MARK_START: AiMarks = { bk: 1, en: 1, md: 1, pk: 0.55, ex: 1 }
export const MARK_MIN: AiMarks = { bk: 0.7, en: 0.9, md: 0.9, pk: 0.15, ex: 0 }
export const MARK_MAX: AiMarks = { bk: 2.6, en: 1.35, md: 1.3, pk: 0.75, ex: 9 }
export const MARK_STEP: AiMarks = { bk: 0.12, en: 0.025, md: 0.02, pk: 0.07, ex: 0.75 }
/** The way that pushes: brake later, carry more speed, pick the throttle up sooner, gain more on exit. */
const PUSH: AiMarks = { bk: 1, en: 1, md: 1, pk: -1, ex: 1 }
/** A lap has to be this much quicker (s) to count, and a change that failed both ways rests this many rounds. */
const GAIN = 0.004
const REST = 2

/**
 * By level: the share of what practice found a car starts on when the track has no record laps to aim at, and the
 * lap it goes after when a driver is quicker than it (a multiple of that driver's best lap).
 */
export const AI_LEARN: Record<Difficulty, { share: number; chase: number }> = {
  easy: { share: 0.28, chase: 1.03 },
  medium: { share: 0.45, chase: 1.012 },
  hard: { share: 0.55, chase: 0.995 },
}
/**
 * Stepping up: the least and most share a car adds on one lap, the most a level starts on and the most a car ever
 * races on (the rest was found alone on a clear track and is too near the edge for traffic), and the pace trim it may
 * reach once it is there.
 */
export const CHASE_SHARE: [number, number] = [0.04, 0.2]
export const START_TOP = 0.5
export const CHASE_TOP = 0.7
export const CHASE_MAX = 1.1
const CHASE_TRIM = 0.015
/** A car within this of the lap it is after leaves its marks alone. */
const CHASE_NEAR = 1.002
/** It judges itself on the best of this many laps after stepping up, and no lap counts for this long (s) after a green flag, while the field is bunched. */
export const CHASE_LAPS = 3
const GREEN_WAIT = 30
/** Off the groove, door to door or close behind a car it drives this much of its share: the marks were learned alone on the groove. */
export const TRAFFIC_SHARE = 0.6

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
  /** The marks it drives off the groove or with a car alongside (`TRAFFIC_SHARE` of its share). */
  safe: AiMarks | null
  /** The lap it goes after when a driver is quicker (see `AI_LEARN`), its quickest lap since it last stepped up and how many laps that is. */
  chase: number
  own: number
  seen: number
}

export function newAiLearn(marks: AiMarks = MARK_START): AiLearn {
  const zero = (): AiMarks => ({ bk: 0, en: 0, md: 0, pk: 0, ex: 0 })
  return {
    m: { ...marks }, best: Infinity, trial: null, step: { ...MARK_STEP }, dir: { ...PUSH }, miss: zero(), rest: zero(),
    next: 0, timing: true, dirty: true, t0: null, dmg: 0, laps: 0, gains: 0, band: false, frozen: false,
    found: null, share: 0, span: 1, safe: null, chase: 0, own: Infinity, seen: 0,
  }
}

/** A share of the way from the plan to what practice found. */
export function marksShare(m: AiMarks, share: number): AiMarks {
  const out = { ...MARK_START }
  for (const k of MARK_KEYS) out[k] = MARK_START[k] + (m[k] - MARK_START[k]) * share
  return out
}

/** A race car's learner: it drives `share` of what practice found and steps up when a driver is quicker. */
export function raceLearner(found: AiMarks, share: number, span: number, chase: number): AiLearn {
  const s = clamp(share, 0, CHASE_TOP)
  return { ...newAiLearn(marksShare(found, s)), frozen: true, timing: false, found: { ...found }, share: s, span: Math.max(0.05, span), safe: marksShare(found, s * TRAFFIC_SHARE), chase }
}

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
  const want = quickest * L.chase
  if (L.own <= want * CHASE_NEAR) return false
  if (L.share < CHASE_TOP) {
    L.share = Math.min(CHASE_TOP, L.share + clamp((L.own - want) / L.span, CHASE_SHARE[0], CHASE_SHARE[1]))
    L.m = marksShare(L.found, L.share)
    L.safe = marksShare(L.found, L.share * TRAFFIC_SHARE)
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
  if (!(oldSp > w.track.P - 60 && nsp < 60)) return
  const now = w.now(), lap = L.t0 != null ? now - L.t0 : null, d = damage(c)
  L.t0 = now
  if (d > L.dmg || w.race.ph !== 'green' || c.fin || now - w.race.greenT < GREEN_WAIT) L.dirty = true
  L.dmg = d
  if (!L.found) {
    aiLearnLap(L, lap)
    return
  }
  let quickest = Infinity
  for (const o of w.cars.values()) if (!o.ai && !o.isPace && o.bestLap) quickest = Math.min(quickest, o.bestLap)
  aiChaseLap(L, c, lap, quickest, apply)
}
