import { AI_LEVELS, STEP, makeConfig } from './config'
import type { AiLevel, Difficulty, TrackDef } from './config'
import { createCar, speedOf } from './car'
import type { Controls, SimCar } from './car'
import { clamp, lerp, mod, rng } from './math'
import { aiConsts, aiCtl, aiLine, aiLineRadius } from './ai'
import { collidePair, place, stepCar } from './physics'
import { Track } from './track'
import { newRaceState } from './world'
import type { Phase, VehicleModel, World } from './world'

export function createWorld(def: TrackDef, rand: () => number, now: () => number, model: VehicleModel = 'classic'): World {
  const cfg = makeConfig(def)
  return { model, def, cfg, track: new Track(def, cfg), cars: new Map(), race: newRaceState(), rand, now, events: [] }
}

/** Rolling-start grid geometry: rows two wide, a car length apart, starting half a lap back. */
export function gridGeometry(w: World): { GRID_S: number; GRID_ROW: number; PACE_LEAD: number } {
  let fl = 0
  for (const c of w.cars.values()) if (!c.isPace) fl = Math.max(fl, c.fl || 1)
  const GRID_ROW = 2 * 4.7 * w.cfg.carScale * (fl || 1)
  return { GRID_S: w.track.S_LINE - w.track.P / 2, GRID_ROW, PACE_LEAD: Math.max(GRID_ROW, 2 * 4.7 * w.cfg.carScale) * 1.6 }
}

/**
 * Rolling-start files. Classic: the inside file on the groove (-3.6) and the outside one beside it (0.6), level.
 * Next model: the outside file runs up by the wall, the inside file a car length further down the track and staggered
 * a car length back (`stagger`), so neither file is door to door.
 */
export function gridLanes(w: World): { outer: number; inner: number; stagger: number } {
  if (w.model !== 'next') return { outer: 0.6, inner: -3.6, stagger: 0 }
  let fl = 0, fw = 0
  for (const c of w.cars.values()) if (!c.isPace) {
    fl = Math.max(fl, c.fl || 1)
    fw = Math.max(fw, c.fw || 1)
  }
  const CS = w.cfg.carScale, len = 2 * 2.35 * CS * (fl || 1), outer = w.track.HW - 1.3 * CS * (fw || 1) - (w.track.dirt ? 1.3 : 1.1)
  return { outer, inner: outer - len, stagger: len }
}

const formCache = new WeakMap<World, number>()

/** Drops the cached formation speed, for when the world's handling changes. */
export function forgetFormV(w: World): void {
  formCache.delete(w)
  paceProfs.delete(w)
}

/**
 * The pace lap on asphalt (next vehicle model, from the owner: every car quicker, on a real short-track racing line,
 * no contact and no brake checks). The two files drive the racing line two wide (`formLane`: the inside file on the
 * line, the outside file `gap` of a car width off its door, the pair held between the apron and the wall; the files
 * ease over from their grid lanes in the first `blendIn` m), and the
 * formation's speed follows the line: `PACE_LINE.share` of the grip limit at the line's radius through the turns, the
 * outside file at most `outer` of the limit in its own lane, up to `vmax` m/s on the straights, speeding up at `accel`
 * and slowing at `decel` m/s² (`paceProfile`). Every car keeps a fixed time gap to the front row along that one speed
 * profile (`paceSlot`), so each car slows and speeds up at the same places as the car ahead of it and the gaps only
 * shrink into the turns as the speed does: no car ever has to brake for the one ahead. Dirt and the classic model keep
 * the rigid fixed-lane formation.
 */
export const PACE_LINE = { share: 0.9, outer: 0.9, accel: 3.5, decel: 3, vmax: 34, gap: 0.35, blendIn: 90 }
export const paceOnLine = (w: World): boolean => w.model === 'next' && !w.track.dirt

/** The lane a car drives on the pace lap on asphalt: its file's place beside the racing line. */
function fileLaneOnLine(w: World, c: Pick<SimCar, 'fl' | 'fw'>, s: number, outer: boolean): number {
  const { AI_TOUCH, LINE_LO, AI_LINE_MAX } = aiConsts(w, c), wide = AI_TOUCH * (1 + PACE_LINE.gap)
  const lo = clamp(aiLine(w, s), LINE_LO, AI_LINE_MAX - wide)
  return outer ? lo + wide : lo
}
export function formLane(w: World, c: Pick<SimCar, 'fl' | 'fw' | 'fileLane'>, s: number): number {
  const lane = fileLaneOnLine(w, c, s, c.fileLane > gridLanes(w).inner + 0.1)
  const fp = w.race.formP, b = fp == null ? 1 : clamp((fp + w.track.P / 2) / PACE_LINE.blendIn, 0, 1)
  return lerp(c.fileLane, lane, b * b * (3 - 2 * b))
}

type PaceProfile = { rate: Float32Array; tc: Float64Array; lap: number; ds: number }
const paceProfs = new WeakMap<World, PaceProfile>()

/** Metres of a lane's path per metre of track distance (longer outside the centreline in the turns). */
function pathK(w: World, s: number, lat: number): number {
  const T = w.track, x = mod(s, T.P), turn = (x >= T.T1 && x < T.T1 + T.TURN) || x >= T.T2
  return turn ? (T.R + lat) / T.R : 1
}

/** The formation's speed along the track (metres of track distance a second) at every metre, and the time to each metre. */
function paceProfile(w: World): PaceProfile {
  let pp = paceProfs.get(w)
  if (pp) return pp
  const T = w.track, n = Math.ceil(T.P), ds = T.P / n, mu = w.cfg.aiGrip, rate = new Float32Array(n), car = { fl: 1, fw: 1 }
  for (let i = 0; i < n; i++) {
    const s = i * ds, li = fileLaneOnLine(w, car, s, false), lo = fileLaneOnLine(w, car, s, true), R = aiLineRadius(w, s)
    const vi = PACE_LINE.share * Math.sqrt(T.aMaxAt(s, li, mu) * R), vo = PACE_LINE.outer * Math.sqrt(T.aMaxAt(s, lo, mu) * (R < 5e3 ? R + (lo - li) : R))
    rate[i] = Math.min(PACE_LINE.vmax / pathK(w, s, li), vi / pathK(w, s, li), vo / pathK(w, s, lo))
  }
  for (let round = 0; round < 3; round++) {
    for (let i = 0; i < n; i++) rate[(i + 1) % n] = Math.min(rate[(i + 1) % n], Math.sqrt(rate[i] * rate[i] + 2 * PACE_LINE.accel * ds))
    for (let i = n - 1; i >= 0; i--) rate[i] = Math.min(rate[i], Math.sqrt(rate[(i + 1) % n] ** 2 + 2 * PACE_LINE.decel * ds))
  }
  const tc = new Float64Array(n + 1)
  for (let i = 0; i < n; i++) tc[i + 1] = tc[i] + (2 * ds) / (rate[i] + rate[(i + 1) % n])
  pp = { rate, tc, lap: tc[n], ds }
  paceProfs.set(w, pp)
  return pp
}

/** The formation's speed along the track here (m/s of track distance). */
export function formRate(w: World, s: number): number {
  const pp = paceProfile(w), x = mod(s, w.track.P) / pp.ds, i = Math.floor(x), n = pp.rate.length
  return lerp(pp.rate[i % n], pp.rate[(i + 1) % n], x - i)
}
function timeAt(pp: PaceProfile, P: number, s: number): number {
  const x = mod(s, P) / pp.ds, i = Math.floor(x), n = pp.rate.length
  return lerp(pp.tc[Math.min(i, n)], pp.tc[Math.min(i + 1, n)], x - i)
}
function distAt(pp: PaceProfile, t: number): number {
  const n = pp.rate.length, x = mod(t, pp.lap)
  let lo = 0, hi = n
  while (hi - lo > 1) {
    const m = (lo + hi) >> 1
    if (pp.tc[m] <= x) lo = m
    else hi = m
  }
  return (lo + (x - pp.tc[lo]) / Math.max(1e-9, pp.tc[lo + 1] - pp.tc[lo])) * pp.ds
}

/** Where a car's slot is on the pace lap (asphalt): the front row's position `gap` seconds ago, `gap` being the car's distance back on the grid, timed along the profile. */
export function paceSlot(w: World, c: SimCar): number {
  const T = w.track, pp = paceProfile(w), { GRID_S, GRID_ROW } = gridGeometry(w), L = gridLanes(w)
  const back = (c.gridRow || 0) * GRID_ROW + (c.fileLane < L.outer - 0.1 ? L.stagger : 0)
  const gap = mod(timeAt(pp, T.P, GRID_S) - timeAt(pp, T.P, GRID_S - back), pp.lap)
  return distAt(pp, timeAt(pp, T.P, T.S_LINE + (w.race.formP ?? 0)) - gap)
}

/** How much quicker the field comes to the green on the next vehicle model: its formation speed and the turn speeds that limit it, times this (the classic model keeps its pace). */
export const NEXT_PACE_LAP = 1.25
export const paceLap = (w: World): number => (w.model === 'next' ? NEXT_PACE_LAP : 1)

/**
 * The formation moves as one rigid block, so its speed is the slowest one both files can hold through the turns
 * (measured on the centerline); the outside file runs proportionally faster there to stay door to door.
 */
export function formV(w: World): number {
  let v = formCache.get(w)
  if (v === undefined && paceOnLine(w)) {
    v = w.track.P / paceProfile(w).lap
    formCache.set(w, v)
  }
  if (v === undefined) {
    const T = w.track, R = T.R
    v = w.cfg.aiPaceSpeed
    const { outer, inner } = gridLanes(w)
    for (const lat of [inner, outer]) for (let i = 0; i <= 8; i++) {
      const s = T.T1 + (T.TURN * i) / 8
      v = Math.min(v, ((0.9 * Math.sqrt(T.aMaxAt(s, lat, w.cfg.aiGrip) * (R + lat))) * R) / (R + lat))
    }
    v *= paceLap(w)
    formCache.set(w, v)
  }
  return v
}

/** + = behind the slot. */
function slotErr(w: World, c: SimCar): number {
  const { GRID_ROW, PACE_LEAD } = gridGeometry(w), P = w.track.P
  if (paceOnLine(w) && !c.isPace) {
    let e = mod(paceSlot(w, c) - c.tp.s, P)
    if (e > P / 2) e -= P
    return e
  }
  const L = gridLanes(w), off = c.isPace ? PACE_LEAD : -(c.gridRow || 0) * GRID_ROW - (c.fileLane < L.outer - 0.1 ? L.stagger : 0)
  let e = mod(w.track.S_LINE + (w.race.formP ?? 0) + off - c.tp.s, P)
  if (e > P / 2) e -= P
  return e
}

export function formSpeed(w: World, c: SimCar): number {
  const T = w.track, R = T.R, s = c.tp.s, lat = c.tp.lat, inTurn = (s >= T.T1 && s < T.T1 + T.TURN) || s >= T.T2, k = inTurn ? (R + lat) / R : 1
  if (paceOnLine(w) && !c.isPace) {
    const lane = formLane(w, c, s), kl = pathK(w, s, lane), Rl = aiLineRadius(w, s), Rlane = Rl < 5e3 ? Math.max(5, Rl + lane - aiLine(w, s)) : Rl
    const v = (formRate(w, s) + clamp(slotErr(w, c) * 0.5, -4, 4)) * kl
    return Math.min(v, 0.98 * Math.sqrt(T.aMaxAt(s, lane, w.cfg.aiGrip) * Rlane))
  }
  let v = (formV(w) + clamp(slotErr(w, c) * 0.5, -5, 5)) * k
  if (inTurn) v = Math.min(v, 0.95 * paceLap(w) * Math.sqrt(T.aMaxAt(s, lat, w.cfg.aiGrip) * (R + lat)))
  return v
}

export function rollAt(w: World, c: SimCar, v: number): void {
  const T = w.track, R = T.R, s = c.tp.s, lat = c.tp.lat, inTurn = (s >= T.T1 && s < T.T1 + T.TURN) || s >= T.T2
  if (paceOnLine(w)) v = formRate(w, s) * pathK(w, s, lat)
  const vMax = inTurn ? Math.sqrt(T.aMaxAt(s, lat, w.cfg.aiGrip) * (R + lat)) * 0.9 * paceLap(w) : v, sp = Math.min(v, vMax)
  c.vx = Math.sin(c.h) * sp
  c.vz = Math.cos(c.h) * sp
  c.vf = sp
}

/**
 * Coming to the green (from the owner): every car, the AI and the drivers' own, goes to full throttle just before the
 * start/finish line, once the front row is within `LAUNCH_D` m of it on the lap the green comes out. The formation
 * holds until then; past it only the gap to the car ahead limits a car.
 */
export const LAUNCH_D = 30
export function launching(w: World): boolean {
  const race = w.race
  return w.model === 'next' && race.ph === 'pace' && race.formP != null && race.formP > -LAUNCH_D && race.formP < w.track.P / 4
}

export function capFor(w: World, c: SimCar): number | null {
  const race = w.race, CFG = w.cfg
  if (c.isPace) return null
  if (race.ph === 'pace' && launching(w)) return null
  if (race.ph === 'pace') {
    if (race.formP == null) return (c.ai ? CFG.aiPaceSpeed : CFG.paceSpeed) * paceLap(w)
    return c.ai ? null : formSpeed(w, c) + 0.6
  }
  if (race.ph === 'caution') return CFG.cautionSpeed
  if (c.fin) return 24
  return null
}

const progOf = (w: World, c: SimCar): number => (c.cross - 2) * w.track.P + c.sp

export function standings(w: World): SimCar[] {
  const arr: SimCar[] = []
  w.cars.forEach((c) => {
    if (!c.isPace && (c.vis || c.fin)) arr.push(c)
  })
  const fo = w.race.fo
  arr.sort((a, b) => {
    const fa = fo.indexOf(a.id), fb = fo.indexOf(b.id)
    if (fa >= 0 || fb >= 0) {
      if (fa < 0) return 1
      if (fb < 0) return -1
      return fa - fb
    }
    return progOf(w, b) - progOf(w, a)
  })
  return arr
}

export function setPhase(w: World, ph: Phase): void {
  const race = w.race, wasPace = race.ph === 'pace'
  race.ph = ph
  const n = w.now()
  if (ph === 'green') {
    race.greenT = n
    race.gn = false
    const inner = gridLanes(w).inner
    if (wasPace) w.cars.forEach((c) => {
      if (c.ai && c.local && !c.isPace && c.gridRow != null) {
        c.passOff = 0
        c.relLane = null
        c.startFile = c.fileLane > inner + 0.1 ? 1 : 0
        c.startHoldT = 4.5 + c.gridRow * 0.3
        c.laneT = c.startHoldT + w.rand() * 1.5
      }
    })
    race.formP = null
  }
  if (ph === 'caution') race.cT = n
  if (ph === 'checkered') race.ckT = n
}

/** Cautions are switched off in the classic module (`startCaution` returns at once); kept that way. */
function startCaution(): void {}

export function raceControl(w: World, dt: number): void {
  const race = w.race, T = w.track, n = w.now(), st = standings(w), lead = st[0]
  if (!lead) return
  const pace = w.cars.get('pace')
  for (const c of st) if (c.fin && !race.fo.includes(c.id)) race.fo.push(c.id)
  if (pace && pace.vis) {
    if ((race.ph === 'pace' && lead.cross >= 1 && lead.sp > mod(T.T2 - T.S_LINE, T.P) + T.TURN * 0.35) || (race.ph === 'caution' && race.gn && lead.sp > T.P * 0.5)) pace.pitting = true
    if (race.ph === 'green' && n - race.greenT > 5) {
      pace.vis = false
      pace.pitting = false
    }
  }
  switch (race.ph) {
    case 'pace':
      if (lead.cross >= 2) setPhase(w, 'green')
      break
    case 'green':
      if (race.fo.length) {
        setPhase(w, 'checkered')
        break
      }
      for (const c of st) {
        if (c.fin) continue
        if (speedOf(c) < 3) c.stopT += dt
        else {
          c.stopT = 0
          c.cautioned = false
        }
        if (c.stopT > 2.5 && !c.cautioned && n - race.greenT > 8) {
          c.cautioned = true
          startCaution()
          break
        }
      }
      break
    case 'caution':
      if (race.fo.length) {
        setPhase(w, 'checkered')
        break
      }
      if (!race.gn && n - race.cT > w.cfg.cautionTime) {
        race.gn = true
        race.gnCross = lead.cross
      }
      if (race.gn && lead.cross > race.gnCross) setPhase(w, 'green')
      break
    case 'checkered':
      if (st.every((c) => c.fin) || n - race.ckT > 40) setPhase(w, 'done')
      break
  }
}

/** Top speed added per position behind the leader on the next vehicle model (the classic model keeps `CFG.packBoost`). */
export const NEXT_PACK_BOOST = 0.05

/** Pack boost: +packBoost top speed per position behind the leader, tapering over 2 s after a pass. A Hard car held to its lap window (`lapHold`) gets none: it would lap far outside it; nor does a car on a telemetry line (`rl`), whose line and skill set its pace. */
export function updateBoosts(w: World, dt: number): void {
  const race = w.race, on = race.ph === 'green' || race.ph === 'checkered', per = w.model === 'next' ? NEXT_PACK_BOOST : w.cfg.packBoost
  standings(w).forEach((c, i) => {
    if (!c.local) return
    const tgt = on && !c.fin && !c.lapHold && !c.rl ? 1 + per * i : 1
    if (tgt >= c.boost) {
      c.boost = tgt
      c.boostRate = 0
    } else {
      if (tgt !== c.boostTgt) c.boostRate = (c.boost - tgt) / 2
      c.boost = Math.max(tgt, c.boost - c.boostRate * dt)
    }
    c.boostTgt = tgt
  })
}

/** One physics step for every visible car, then the pairwise contacts. `input` drives the human-controlled car. */
export function simulate(w: World, dt: number, input: (c: SimCar) => Controls | null): void {
  const race = w.race
  if (race.ph === 'pace' && race.formP != null) race.formP += (paceOnLine(w) ? formRate(w, w.track.S_LINE + race.formP) : formV(w)) * dt
  const arr: SimCar[] = []
  w.cars.forEach((c) => {
    if (c.vis) arr.push(c)
  })
  const formation = race.ph === 'pace' && race.formP != null
  for (const c of arr) {
    if (!c.local) continue
    c.auto = c.isPlayer && formation
    const human = c.isPlayer && !c.auto ? input(c) : null
    const ctl = human ?? aiCtl(w, c, dt)
    stepCar(w, c, dt, ctl, capFor(w, c))
  }
  for (let i = 0; i < arr.length; i++) for (let j = i + 1; j < arr.length; j++) collidePair(w, arr[i], arr[j])
}

/**
 * The reference tick: one physics step, the forward-speed refresh the classic render pass did every frame,
 * race control and the pack boost. Equal to the classic loop running at exactly 120 fps.
 */
export function tick(w: World, input: (c: SimCar) => Controls | null, raceHost: boolean): void {
  simulate(w, STEP, input)
  w.cars.forEach((c) => {
    c.vf = c.vx * Math.sin(c.h) + c.vz * Math.cos(c.h)
  })
  if (raceHost) raceControl(w, STEP)
  updateBoosts(w, STEP)
}

export type GridEntry = { id: string; number: string; ai: boolean; sk?: number; dc?: number; pa?: number; gb?: number; pb?: number; lc?: number; ag?: number; tl?: number; hd?: 1 }

/**
 * Hard's lap window (s, from the owner): every Hard car laps within `HARD_WINDOW.lap` of the average of the track's top
 * 20 Time Attack laps (`mid`), so `fast` and `slow` are that average less and plus it. Laps in traffic only ever come in
 * late, so the field aims `HARD_WINDOW.aim` under the average (`aim`, where practice aims too) and each car's own target
 * is drawn within `HARD_WINDOW.draw` of that: its laps in clear track and in traffic both stay inside the window.
 */
export type LapBand = { fast: number; mid: number; slow: number; aim: number }
export const HARD_WINDOW = { lap: 0.2, draw: 0.1, aim: 0.1, top: 20 }

/** The Hard window from a track's record laps (ms), or null with fewer than 3; a shorter board averages what it has. */
export function hardBand(laps: number[]): LapBand | null {
  const l = laps.filter((ms) => ms > 0).sort((a, b) => a - b).slice(0, HARD_WINDOW.top)
  if (l.length < 3) return null
  const mid = l.reduce((a, b) => a + b, 0) / l.length / 1000
  return { fast: +(mid - HARD_WINDOW.lap).toFixed(3), mid: +mid.toFixed(3), slow: +(mid + HARD_WINDOW.lap).toFixed(3), aim: +(mid - HARD_WINDOW.aim).toFixed(3) }
}

/** A car's lap target from one draw `u` in [0, 1): Hard within `HARD_WINDOW.draw` of the window's aim, the other levels round the baseline. */
function lapTarget(u: number, A: AiLevel, diff: Difficulty, baseline: number | null, band: LapBand | null): number {
  if (diff === 'hard' && band) return +(band.aim + (u * 2 - 1) * HARD_WINDOW.draw).toFixed(3)
  return baseline ? +(baseline * A.pace * (1 + (u * 2 - 1) * A.vary)).toFixed(3) : 0
}

/**
 * The host's grid, drawn exactly as the classic `hostStart` drew it: the fixed AI field shuffled, numbers a human
 * runs sitting out, per-car skill from a seeded stream, and the whole grid shuffled.
 */
export function buildGrid(rand: () => number, humans: { id: string; number: string }[], field: string[], settings: { ai: number; diff: Difficulty; levels?: Record<Difficulty, AiLevel> }, baseline: number | null, maxCars: number, band: LapBand | null = null): GridEntry[] {
  const ents: GridEntry[] = humans.map((p) => ({ id: p.id, number: p.number, ai: false }))
  const r = rng((rand() * 1e9) | 0), used = new Set(ents.map((e) => e.number)), humanNums = new Set(used), nAI = Math.min(settings.ai, maxCars - ents.length)
  const ro = field.slice()
  for (let i = ro.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1))
    ;[ro[i], ro[j]] = [ro[j], ro[i]]
  }
  const roster = ro.slice(0, maxCars).filter((n) => !humanNums.has(n))
  for (let i = 0; i < Math.min(nAI, roster.length); i++) {
    const number = roster[i]
    used.add(number)
    const A = (settings.levels ?? AI_LEVELS)[settings.diff || 'medium']
    ents.push({ id: 'ai' + i, number, ai: true, sk: +(A.sk[0] + r() * A.sk[1]).toFixed(3), dc: A.dc, pa: A.pass, gb: A.gb, pb: A.pb, lc: A.lc, ag: A.ag, tl: lapTarget(r(), A, settings.diff, baseline, band), ...(settings.diff === 'hard' && band ? { hd: 1 as const } : {}) })
  }
  for (let i = ents.length - 1; i > 0; i--) {
    const j = Math.floor(r() * (i + 1))
    ;[ents[i], ents[j]] = [ents[j], ents[i]]
  }
  return ents
}

/** Puts the grid on track: a two-wide rolling start, or a single car for Time Attack. */
export type CarFlags = { local: boolean; ai: boolean; player: boolean }

/**
 * Puts the grid on track: a two-wide rolling start, or a single car for Time Attack. `make` builds each car
 * (the renderer passes one that also builds the model); it must return an object with every SimCar field.
 */
export function beginRace<C extends SimCar>(w: World, grid: GridEntry[], o: { attack: boolean; laps: number; mode: 'time-attack' | 'race' | 'multiplayer'; myId: string; host: boolean; make: (e: GridEntry, flags: CarFlags) => C }): C[] {
  w.cars.clear()
  w.events.length = 0
  const T = w.track, made: C[] = []
  Object.assign(w.race, { ph: o.attack ? 'attack' : 'pace', mode: o.mode, laps: o.attack ? 9999 : o.laps, fo: [], gn: false, gnCross: 0, cT: 0, greenT: 0, ckT: 0, white: false, formP: -T.P / 2 })
  grid.forEach((e, i) => {
    const isMe = e.id === o.myId, local = isMe || (o.host && e.ai)
    const c = o.make(e, { local, ai: e.ai, player: isMe })
    made.push(c)
    c.skill = e.sk || 0.97
    c.aiDecel = e.dc || 0
    c.passD = e.pa || 20
    c.gripB = e.gb || 1
    c.powB = e.pb || 1
    c.laneCD = e.lc || 3
    c.aggr = e.ag ?? 0.5
    c.gripB0 = c.gripB
    c.powB0 = c.powB
    c.lapTgt = +(e.tl ?? 0) || 0
    c.lapHold = !!e.hd && c.lapTgt > 0
    c.paceK = 1
    c.paceCk = null
    c.sideId = null
    c.sideMode = null
    c.sideT = 0
    const row = Math.floor(i / 2)
    c.gridRow = row
    c.fileLane = i % 2 ? 0.6 : -3.6
    c.lane = -3.6
    c.lapDirty = true
  })
  for (const c of made) w.cars.set(c.id, c)
  const { GRID_S, GRID_ROW } = gridGeometry(w), lanes = gridLanes(w)
  made.forEach((c, i) => {
    const row = c.gridRow || 0
    c.fileLane = i % 2 ? lanes.outer : lanes.inner
    const back = i % 2 ? 0 : lanes.stagger
    if (o.attack) {
      place(w, c, T.S_LINE - 70, -2)
      c.cross = 1
    } else {
      place(w, c, GRID_S - row * GRID_ROW - back, c.fileLane)
      c.cross = 1
      rollAt(w, c, formV(w))
    }
  })
  return made
}

/** The default car factory for headless runs: just the simulation state. */
export const simCarFactory = (stockCar: (e: GridEntry) => boolean) => (e: GridEntry, f: CarFlags): SimCar => createCar(e.id, { ...f, stockCar: stockCar(e) })
