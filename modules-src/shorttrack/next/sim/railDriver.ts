import type { Controls, SimCar } from './car'
import { clamp, lerp, mod } from './math'
import type { RailState } from './railDynamics'
import { newRailState, railSteerMax } from './railDynamics'
import { place } from './physics'
import type { Track } from './track'
import type { World } from './world'

/**
 * The track test's driver, run like a real oval racer through four phases each end: on the straight it runs up by the
 * outside wall flat out, and stays flat out as it starts down toward the turn; at its braking marker it squeezes the
 * brake once and trails off the pedal as it turns down across the track, then rolls in off the gas to the apron; on the
 * apron (inside tires on its edge, through the middle of the turn and the hold past it) it carries one speed on light
 * throttle; and on exit it squeezes the throttle back to full as it unwinds the wheel, letting the car run back out
 * toward the wall, lifting if the car would hit it. Its skill is what it learns lap by lap, like a racer chasing a lap
 * time: each lap it tries one change on both turns (more or less corner speed, a later or earlier braking marker, a
 * quicker or gentler throttle on exit) and keeps it only when the lap is faster and clean (no wall, no spin, no reset)
 * without running up off the apron; otherwise it goes back and tries the other way or a smaller step. It pushes every
 * lap and reads which way to go from what the car did the lap before (pushed, stepped out, had grip to spare). Its line
 * (where it turns in and how long it holds the apron) is set, not learned. `railTrainer` runs 100 of those laps before the test so it starts as a driver who already
 * knows the track (its own baseline), then it learns the setup from there. It never reads the setup, so a looser or
 * tighter car shows up as a different line, more sliding and a different lap time, the way a test driver feels it.
 * Fully deterministic.
 */
export type RailDriver = {
  bin: number
  T: Track
  /** The line it drives (learned with its skill) and the key of the line its stretches were last measured on. */
  line: RailLine
  lineKey: string
  grip: Float64Array
  /** Corner speed of each stretch (m/s) from the line's curvature and banking at a nominal grip, before the driver's skill. */
  base: Float64Array
  /** Which turn each stretch belongs to (0 or 1, the nearer one; the turns' halves meet in the middle of the straights). */
  turn: Uint8Array
  plan: Float64Array
  /** Curvature of the driving line (1/m, + = left) and its length per stretch. */
  kappa: Float64Array
  ds: Float64Array
  /** Corner phase of each stretch (index into PHASES), and whether it is on the apron hold (the middle of the turn and the stretch past it the line stays down for). */
  phase: Uint8Array
  held: Uint8Array
  beta: Float64Array
  err: Float64Array
  wall: Uint8Array
  laps: number
  /** The driver's feet: throttle squeezes in, comes off fast; brake goes on hard and trails off. */
  thr: number
  brk: number
  /** Most steering used in this corner, for unwinding it against the throttle on exit. */
  lock: number
  /** Peak steering of the last corner: the brake is trailed off against it as the wheel goes in. */
  peak: number
  /** Seconds spent stopped or barely moving; past 2 s the page puts the car back on the groove. */
  stuck: number
  /** Set when the car had to be put back on track this lap: every corner backs off. */
  incident: boolean
  /** Seconds left on a sudden throttle lift after the rear stepped out, and what the driver is reacting to now. */
  lift: number
  note: RailNote
  /** How far up the track (m) a push may carry the car before that corner is slowed: more when the setup is tight. */
  pushOk: number
  /** Corner speeds it ran before the last setup change: it never backs off more than `FLOOR` of them, so a badly balanced car still pushes into the wall or spins. */
  ref: Float64Array | null
  skill: RailSkillState
  /** Damage the car has (sum of the four zones) now and at the end of the last lap: when it gets hurt, the driver times itself again. */
  hurt: number
  hurtLap: number
  /** Throttle it has rolled on to so far in this exit: it only ever goes up until the car slides or nears the wall. */
  exitThr: number
  /** Set once it has gone to the brake for the coming turn: until then it stays flat out, after it never goes back to full before the exit. */
  braked: boolean
  /** What the car did this lap and the lap before (the one it reads its next move from). */
  feel: RailFeel
  felt: RailFeel
  /** How far above its line it ran through the apex and the apron hold this lap (m, the mean while above it), from the running sum and count. */
  wide: number
  wideSum: number
  wideN: number
  /** The same for the lap before. */
  wideLast: number
}

/**
 * What the driver has learned: `v` holds, per turn, corner speed into and through the middle (0, 1), braking point
 * (2, 3: the deceleration it plans on, later as it grows), exit throttle strength (4, 5) and exit corner speed (6, 7),
 * each a scale on its starting value, then brake strength (8: a scale on `BRAKE_PEAK`), throttle timing (9: how far
 * past the apex the throttle comes back in, as a scale on `PICKUP`) and the line it drives but never searches, turn-in
 * (10) and apron hold (11); `best` is its fastest clean lap with them (s);
 * `peak` the steering it had at its last apex (it trails the brake off against it).
 */
export type RailSkill = { v: number[]; best: number; peak?: number }
/** The search behind it: the step and direction it tries next for each, which directions failed since the last gain, whose turn it is, the change on trial this lap and the least corner speed it may drop to after a setup change. */
type RailSkillState = RailSkill & { score: number; step: number[]; dir: number[]; tried: number[]; burned: number[]; next: number; trial: { p: number; prev: number; prev2: number; why: RailWhy } | null; floor: number[] | null; laps: number; gains: number; misses: number }

/** The two turns of the Lab's oval are the same, so each per-turn mark is learned for both at once: its twin (-1: a shared mark). */
const twin = (p: number): number => (p < 8 ? p ^ 1 : -1)

/** Takes back the change on trial. */
function undo(sk: RailSkillState): void {
  const t = sk.trial
  if (!t) return
  sk.v[t.p] = t.prev
  if (twin(t.p) >= 0) sk.v[twin(t.p)] = t.prev2
  sk.trial = null
}

/**
 * What the car did this lap, as the driver felt it, by part of the corner (ticks at 120 Hz unless said): on the way in
 * from the brake to the apron, the fronts pushing, the rear stepping out, the most grip in use front and rear (0..1) and
 * how far over its planned speed it reached the apron (m/s); on the apron, the same; and on exit from the apron to the
 * wall, the rear stepping out or spinning its tires, the fronts pushing on the throttle, lifting for the wall and the
 * most rear grip in use. It reads its next move from this (`hint`).
 */
export type RailFeel = {
  inPush: number; inLoose: number; inF: number; inR: number; over: number
  midPush: number; midLoose: number; midF: number; midR: number
  outLoose: number; outTight: number; outWall: number; outR: number
}
const newFeel = (): RailFeel => ({ inPush: 0, inLoose: 0, inF: 0, inR: 0, over: 0, midPush: 0, midLoose: 0, midF: 0, midR: 0, outLoose: 0, outTight: 0, outWall: 0, outR: 0 })

/** Why it is trying a change: what it felt the lap before. */
export type RailWhy = '' | 'room-in' | 'push-in' | 'loose-in' | 'hot' | 'room-mid' | 'push-mid' | 'loose-mid' | 'room-off' | 'loose-off' | 'wall'
const WHY_TEXT: Record<RailWhy, string> = {
  '': '',
  'room-in': 'it had grip to spare on the way in',
  'push-in': 'the nose pushed on the way in',
  'loose-in': 'the rear stepped out on the way in',
  hot: 'it got to the apron too fast',
  'room-mid': 'it had grip to spare on the apron',
  'push-mid': 'the nose pushed up off the apron',
  'loose-mid': 'the rear slid on the apron',
  'room-off': 'the rear took the throttle',
  'loose-off': 'the rear stepped out on the throttle',
  wall: 'it had to lift for the wall',
}

export type RailNote = '' | 'push' | 'tight-exit' | 'loose' | 'catch' | 'spin'

export type RailPhase = 'straight' | 'entry' | 'apex' | 'exit'
const PHASES: readonly RailPhase[] = ['straight', 'entry', 'apex', 'exit']

const BIN = 2
/** Straight-line braking the plan counts on (m/s²) and the deceleration a full brake pedal gives. */
const DECEL = 9
const BRAKE_FULL = 20
/** How fast it squeezes the brake on and trails it off (pedal per second): smooth, never stabbed or dropped. */
const BRAKE_ON = 3
const BRAKE_OFF = 1.5
/** Most brake the driver uses (wheels straight) and the maintenance throttle at the apex. */
const BRAKE_PEAK = 0.6
const APEX_THR = 0.15
/** Most throttle it uses between the brake and the throttle pick-up to hold the speed it planned through the middle, and how hard it leans on it per m/s under that speed. */
const CATCH_UP = 0.45
/**
 * How the driver feels the car: throttle it adds per m/s under its planned speed on the apron (`carry`), body slip
 * past the geometric angle, yaw rate past what the line asks for and rear slip angle from which the rear counts as
 * stepping out (`looseSlip`, `looseYaw`, `rearAlpha`), the share of a stretch's grip in use under which it is as good as
 * straight (`light`: it stays flat out there until it has braked), how far above its line through the apron hold it may
 * run for free and what each metre past that costs on the lap time it learns by (`wideOk` m, `wideCost` s/m), how fast it
 * unwinds the wheel on exit (`unwind`, per s), how far under its plan it lets the car roll in off the gas before it
 * helps with the throttle (`roll`, m/s) and how far down the straight the run-out to the wall may reach (`exitReach`).
 */
export const DRV = { carry: 0.25, looseSlip: 0.085, looseYaw: 0.14, rearAlpha: 0.085, light: 0.5, wideOk: 0.3, wideCost: 0.6, unwind: 1.5, roll: 0.6, exitReach: 0.6 }
/** Share of the way from the throttle pick-up to the wall by which the throttle is all the way in. */
const FULL_BY = 0.85
/** Fastest it squeezes the throttle in (pedal per second; quicker from a near stop): a smooth roll-on, never a stab. */
const EXIT_SQUEEZE = 1.2
const START_MU = 1.35
const TURNING = 0.004
/** Least share of the previous setup's corner speeds the driver drops to while learning a new one. */
const FLOOR = 0.92
/** The driver's marks (see `RailSkill`): their ranges, first steps and the smallest steps it keeps probing with. */
const SKILL_MIN = [0.7, 0.7, 0.6, 0.6, 0.4, 0.4, 0.7, 0.7, 0.5, 0, 0.6, 0]
const SKILL_MAX = [1.6, 1.6, 1.8, 1.8, 4, 4, 1.6, 1.6, 1, 4.5, 1.8, 0.4]
const SKILL_STEP = [0.04, 0.04, 0.06, 0.06, 0.25, 0.25, 0.04, 0.04, 0.05, 0.25, 0.1, 0.04]
const SKILL_FINE = [0.0025, 0.0025, 0.005, 0.005, 0.02, 0.02, 0.0025, 0.0025, 0.005, 0.02, 0.01, 0.005]
/** Share of the turn past the middle (on top of `APEX_SPAN`) it first holds the apron for. */
const HOLD = 0.12
const TURN_IN = 1.15
const SKILL_START = [1, 1, 1.1, 1.1, 1.2, 1.2, 1, 1, 1, 1, TURN_IN, HOLD]
/** Where the throttle comes back in on exit at timing 1: this share of the turn past its middle. */
const PICKUP = 0.1
const SPEED = [0, 1, 6, 7]
const NS = SKILL_STEP.length
/** The way each mark is pushed: more corner speed, later braking, more exit throttle and speed, harder braking, the throttle in sooner. */
const PUSH = [1, 1, 1, 1, 1, 1, 1, 1, 1, -1, 1, 1]
/** How many of the marks it searches by lap time: the two after them (turn-in and apron hold) are the line, which stays where it is set. */
const LEARNED = 10
/** Laps the driver trains on its own before the track test, and the least a lap must gain to count. */
export const TRAIN_LAPS = 100
const GAIN = 0.001
/** Failed tries in a row after which it times its own laps again (the car or the track may have changed under it). */
const STALE = 12
/** Body clearance to the wall (m) that counts as touching it. */
const NEAR_WALL = 0.1
/**
 * Margin it races with over what its practice found (corner speed share, exit throttle share), and the rounds it waits
 * before pushing a setting again after that push went wrong.
 */
const RACE_MARGIN = 0.004
const EXIT_MARGIN = 0.06
const BURNED = 3
/** Share of the first practice steps it pushes with in the track test. */
const LIVE_STEP = 0.5
/** Body slip (rad) past which a lap doesn't count as clean (the car was sliding, not driven). */
const SPIN = 0.12

/** Distance from the outside wall and the inside edge (apron) to the car's centre on the line, m. */
const WALL_GAP = 1.3
/** Room the driver keeps between the body and the outside wall (1 ft), and how far ahead it reads the car closing on it, s. */
const WALL_KEEP = 0.305
const WALL_LOOK = 0.25
const APRON_GAP = 1.0
/** Balance points of tightness from which the driver stops lifting to save a push from the wall (all the way at 6 more). */
const PUSH_WALL = 6

/** Half the stretch held on the apron through the middle of each turn, as a share of the turn. */
const APEX_SPAN = 0.1
/** Where the exit starts (and the throttle comes back in): this share of the turn past its middle. */
const EXIT_AT = 0.02

type Ends = { entry: number; exit: number }

/**
 * The shape of the driving line: `turnIn` scales how far up the straight it leaves the wall (more turns in earlier),
 * `hold` is how long it stays on the apron past the middle of the turn, as a share of the turn on top of `APEX_SPAN`.
 */
export type RailLine = { turnIn: number; hold: number }
export const DEFAULT_LINE: RailLine = { turnIn: TURN_IN, hold: HOLD }

/** How far down each straight the line leaves the wall before a turn (entry) and gets back to it after (exit), m. */
function ends(T: Track, L: RailLine = DEFAULT_LINE): Ends {
  const entry = Math.min((0.5 - APEX_SPAN) * T.TURN, 0.5 * T.L)
  return { entry: Math.min(entry * L.turnIn, 0.8 * T.L), exit: Math.min(entry * 1.8, DRV.exitReach * T.L) }
}

/** Signed distance from the middle of turn `k` (0 or 1; - before it), m. */
function fromTurn(T: Track, s: number, k: number): number {
  return mod(s - ((k ? T.T2 : T.T1) + T.TURN / 2) + T.P / 2, T.P) - T.P / 2
}

/** Signed distance from the middle of the nearer turn (- before it), m. */
function fromApex(T: Track, s: number): number {
  const a = fromTurn(T, s, 0), b = fromTurn(T, s, 1)
  return Math.abs(a) < Math.abs(b) ? a : b
}

/** How far one turn pulls the car in from the wall toward the apron (0..1) at signed distance `d` from its middle. */
function pull(T: Track, d: number, e: Ends, L: RailLine): number {
  const b = T.TURN / 2 + (d < 0 ? e.entry : e.exit)
  const a = Math.min((APEX_SPAN + (d < 0 ? 0 : L.hold)) * T.TURN, b - 10)
  return 1 - smoother(clamp((Math.abs(d) - a) / (b - a), 0, 1))
}

const smoother = (x: number): number => x * x * x * (x * (6 * x - 15) + 10)
const smoothstep = (x: number): number => x * x * (3 - 2 * x)

/**
 * The driving line: by the outside wall on the straights, turning down off it before the turn, on the apron through the
 * middle of the turn and back up to the wall down the next straight. Its radius tightens toward the apex and opens up
 * again on exit, so the driver trails the brake in and squeezes the throttle out.
 */
export function lineLat(T: Track, s: number, L: RailLine = DEFAULT_LINE): number {
  const e = ends(T, L)
  return lerp(T.HW - WALL_GAP, -T.HW + APRON_GAP, Math.min(1, pull(T, fromTurn(T, s, 0), e, L) + pull(T, fromTurn(T, s, 1), e, L)))
}

/** True through the middle of a turn and the stretch past it the line stays down on the apron for. */
function onApron(T: Track, s: number, L: RailLine): boolean {
  const d = fromApex(T, s)
  return d > -APEX_SPAN * T.TURN && d < (APEX_SPAN + L.hold) * T.TURN
}

/** Which of the four phases of a corner the driver is in at `s` (`entry` covers the braking zone too). */
export function railPhase(T: Track, s: number, L: RailLine = DEFAULT_LINE): RailPhase {
  const e = ends(T, L), d = fromApex(T, s)
  if (d < -(T.TURN / 2 + e.entry)) return 'straight'
  if (d < -APEX_SPAN * T.TURN) return 'entry'
  if (d < EXIT_AT * T.TURN) return 'apex'
  return d < T.TURN / 2 + e.exit ? 'exit' : 'straight'
}

function linePoint(T: Track, s: number, L: RailLine): [number, number] {
  const c = T.center(s), l = lineLat(T, s, L)
  return [c.x + c.nx * l, c.z + c.nz * l]
}

function lineShape(T: Track, s: number, L: RailLine): { kappa: number; ds: number } {
  const h = BIN / 2, [ax, az] = linePoint(T, s - h, L), [bx, bz] = linePoint(T, s, L), [cx, cz] = linePoint(T, s + h, L)
  const ux = bx - ax, uz = bz - az, vx = cx - bx, vz = cz - bz
  const la = Math.hypot(ux, uz), lb = Math.hypot(vx, vz), cross = ux * vz - uz * vx
  const turn = Math.atan2(cross, ux * vx + uz * vz)
  return { kappa: -turn / Math.max(1e-6, (la + lb) / 2), ds: la + lb }
}

/** Which turn a point belongs to: the nearer one (0 = T1, 1 = T2). */
function turnOf(T: Track, s: number): number {
  const a = mod(s - (T.T1 + T.TURN / 2) + T.P / 2, T.P) - T.P / 2, b = mod(s - (T.T2 + T.TURN / 2) + T.P / 2, T.P) - T.P / 2
  return Math.abs(a) < Math.abs(b) ? 0 : 1
}

function newSkill(v?: readonly number[]): RailSkillState {
  return { v: v && v.length === NS ? [...v] : SKILL_START.slice(), best: Infinity, score: Infinity, step: [...SKILL_STEP], dir: [...PUSH], tried: SKILL_STEP.map(() => 0), burned: SKILL_STEP.map(() => 0), next: 0, trial: null, floor: null, laps: 0, gains: 0, misses: 0 }
}

/** Measures the driver's line: each stretch's phase, turn, curvature, length and nominal corner speed. */
function measureLine(d: RailDriver): void {
  const T = d.T, L = d.line
  for (let i = 0; i < d.grip.length; i++) {
    const s = i * BIN, t = Math.tan(T.bankAt(s)), shape = lineShape(T, s, L)
    d.phase[i] = PHASES.indexOf(railPhase(T, s, L))
    d.held[i] = onApron(T, s, L) ? 1 : 0
    d.turn[i] = turnOf(T, s)
    d.kappa[i] = shape.kappa
    d.ds[i] = shape.ds
    const k = Math.abs(shape.kappa)
    d.base[i] = k > TURNING ? Math.min(80, Math.sqrt((T.cfg.g * (START_MU + t)) / ((1 - START_MU * t) * k))) : 80
  }
  d.lineKey = `${L.turnIn}|${L.hold}`
}

export function newRailDriver(T: Track, skill?: RailSkill): RailDriver {
  const n = Math.ceil(T.P / BIN), f = () => new Float64Array(n)
  const d: RailDriver = { bin: BIN, T, line: { ...DEFAULT_LINE }, lineKey: '', grip: f(), base: f(), turn: new Uint8Array(n), plan: f(), kappa: f(), ds: f(), phase: new Uint8Array(n), held: new Uint8Array(n), beta: new Float64Array(n), err: new Float64Array(n), wall: new Uint8Array(n), laps: 0, thr: 0, brk: 0, lock: 0, peak: 0, stuck: 0, incident: false, lift: 0, note: '', pushOk: 1.5, ref: null, skill: newSkill(), hurt: 0, hurtLap: 0, exitThr: APEX_THR, braked: false, feel: newFeel(), felt: newFeel(), wide: 0, wideSum: 0, wideN: 0, wideLast: 0 }
  if (skill) railDriverAdopt(d, skill)
  else replan(d)
  return d
}

/** Starts the driver from a skill it learned before (its practice laps): the same markers, its speeds and exit throttle with a race margin, pushing on from there in fine steps. */
export function railDriverAdopt(d: RailDriver, skill: RailSkill): void {
  d.skill = newSkill(skill.v.map((x, p) => (SPEED.includes(p) ? x * (1 - RACE_MARGIN) : p >= 4 && p < 6 ? x * (1 - EXIT_MARGIN) : x)))
  d.skill.step = SKILL_STEP.map((x) => x * LIVE_STEP)
  if (skill.peak) d.peak = skill.peak
  replan(d)
}

/** The driver's marks people can set from the track test: brake strength, braking point, throttle strength and throttle timing. */
export type RailMarks = { brake: number; brakeAt: number; throttle: number; throttleAt: number; turnIn: number; hold: number }

/** The marks as it drives them now (both turns averaged): brake pedal share, planned braking (m/s²), exit throttle scale and pick-up point (share of the turn past its middle). */
export function railDriverMarks(d: RailDriver): RailMarks {
  const v = railDriverSkill(d).v
  return { brake: BRAKE_PEAK * v[8], brakeAt: (DECEL * (v[2] + v[3])) / 2, throttle: (v[4] + v[5]) / 2, throttleAt: PICKUP * v[9], turnIn: v[10], hold: APEX_SPAN + v[11] }
}

/** The limits of each mark, in the units `railDriverMarks` gives. */
export const MARK_RANGE: Record<keyof RailMarks, [number, number]> = {
  brake: [BRAKE_PEAK * SKILL_MIN[8], BRAKE_PEAK * SKILL_MAX[8]],
  brakeAt: [DECEL * SKILL_MIN[2], DECEL * SKILL_MAX[2]],
  throttle: [SKILL_MIN[4], SKILL_MAX[4]],
  throttleAt: [0, PICKUP * SKILL_MAX[9]],
  turnIn: [SKILL_MIN[10], SKILL_MAX[10]],
  hold: [APEX_SPAN + SKILL_MIN[11], APEX_SPAN + SKILL_MAX[11]],
}

/** The owner's marks the test driver starts every new setup on (and every return to the test), learning on from there. */
export const RAIL_START_MARKS: Partial<RailMarks> = { brake: 0.49, brakeAt: 16.2, throttle: 1.7, turnIn: 1.1 }

/** Sets some of the marks (both turns), and the driver learns on from them: it times itself again with fresh steps. */
export function railDriverSetMarks(d: RailDriver, m: Partial<RailMarks>): void {
  const sk = d.skill
  undo(sk)
  const put = (p: number, x: number) => { sk.v[p] = clamp(x, SKILL_MIN[p], SKILL_MAX[p]); sk.dir[p] = PUSH[p]; sk.tried[p] = 0; sk.burned[p] = 0 }
  if (m.brake != null) put(8, m.brake / BRAKE_PEAK)
  if (m.brakeAt != null) { put(2, m.brakeAt / DECEL); put(3, m.brakeAt / DECEL) }
  if (m.throttle != null) { put(4, m.throttle); put(5, m.throttle) }
  if (m.throttleAt != null) put(9, m.throttleAt / PICKUP)
  if (m.turnIn != null) put(10, m.turnIn)
  if (m.hold != null) put(11, m.hold - APEX_SPAN)
  sk.score = Infinity
  sk.misses = 0
  sk.step = SKILL_STEP.map((x) => x * LIVE_STEP)
  replan(d)
}

/** The change it is trying this lap, in words (empty when it is running its best marks or timing itself). */
export function railDriverTrying(d: RailDriver): string {
  const t = d.skill.trial
  if (!t) return ''
  const up = d.skill.v[t.p] > t.prev
  const what = [
    up ? 'more corner speed' : 'less corner speed', up ? 'more corner speed' : 'less corner speed',
    up ? 'braking later' : 'braking earlier', up ? 'braking later' : 'braking earlier',
    up ? 'more exit throttle' : 'less exit throttle', up ? 'more exit throttle' : 'less exit throttle',
    up ? 'more exit speed' : 'less exit speed', up ? 'more exit speed' : 'less exit speed',
    up ? 'harder braking' : 'softer braking', up ? 'later throttle' : 'earlier throttle',
    up ? 'turning in earlier' : 'turning in later', up ? 'holding the apron longer' : 'leaving the apron sooner',
  ][t.p]
  return t.why ? `${what}: ${WHY_TEXT[t.why]}` : what
}

/** What the driver knows now, to start another driver from (a change still on trial is left out). */
export function railDriverSkill(d: RailDriver): RailSkill {
  const sk = d.skill, v = [...sk.v]
  if (sk.trial) {
    v[sk.trial.p] = sk.trial.prev
    if (twin(sk.trial.p) >= 0) v[twin(sk.trial.p)] = sk.trial.prev2
  }
  return { v, best: sk.best, peak: d.peak }
}

/** Speed plan: each stretch's corner speed, reached by braking that eases off (trail braking) as the car loads up in the turn. */
function replan(d: RailDriver): void {
  const n = d.grip.length, v = d.skill.v
  d.line = { turnIn: v[10], hold: v[11] }
  if (d.lineKey !== `${d.line.turnIn}|${d.line.hold}`) measureLine(d)
  for (let i = 0; i < n; i++) d.grip[i] = Math.abs(d.kappa[i]) > TURNING ? Math.min(80, d.base[i] * v[(d.phase[i] === 3 && !d.held[i] ? 6 : 0) + d.turn[i]]) : 80
  d.plan.set(d.grip)
  const brakeBack = () => {
    for (let k = 2 * n; k >= 0; k--) {
      const i = k % n, j = (i + 1) % n, used = (d.plan[j] / d.grip[j]) ** 2
      const a = DECEL * v[2 + d.turn[j]] * Math.sqrt(Math.max(0.04, 1 - used * used * (Math.abs(d.kappa[j]) > TURNING ? 1 : 0)))
      d.plan[i] = Math.min(d.plan[i], Math.sqrt(d.plan[j] * d.plan[j] + 2 * a * d.ds[i]))
    }
  }
  brakeBack()
  let start = 0
  while (d.phase[start] === 1 || d.phase[start] === 2) start++
  for (let k = 1, apex = Infinity; k <= n; k++) {
    const i = (start + k) % n, p = d.phase[i], prev = (i - 1 + n) % n
    if (p !== 1 && p !== 2) continue
    if (d.phase[prev] !== 1 && d.phase[prev] !== 2) {
      apex = Infinity
      for (let j = i; d.phase[j] === 1 || d.phase[j] === 2; j = (j + 1) % n) if (d.phase[j] === 2) apex = Math.min(apex, d.plan[j])
      continue
    }
    d.plan[i] = Math.min(d.plan[i], Math.max(d.plan[prev], apex))
  }
  brakeBack()
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n
    if (d.phase[i] !== 1 || d.phase[(i - 1 + n) % n] === 1) continue
    let from = -1, len = 0, to = i
    for (let j = i, run = 0; d.phase[j] === 1; j = (j + 1) % n) {
      to = (j + 1) % n
      if (from < 0 && d.plan[j] <= d.plan[(j + 1) % n] + 1e-6) from = j
      if (from >= 0) run += d.ds[j]
      len = run
    }
    if (from < 0 || d.plan[to] >= d.plan[from]) continue
    const v0 = d.plan[from] ** 2, v1 = d.plan[to] ** 2
    for (let j = from, run = 0; j !== to; j = (j + 1) % n) {
      d.plan[j] = Math.min(d.plan[j], Math.sqrt(v0 + ((v1 - v0) * run) / len))
      run += d.ds[j]
    }
  }
  for (let k = 1; k <= n; k++) {
    const i = (start + k) % n, prev = (i - 1 + n) % n
    if (d.phase[i] === 3 && d.phase[prev] !== 0) d.plan[i] = Math.max(d.plan[i], d.plan[prev])
  }
}

/** A new setup: it keeps its skill as the starting point and learns this car from there, never backing a turn's speed off below `FLOOR` of what it ran. */
export function railDriverRelearn(d: RailDriver): void {
  const sk = d.skill
  undo(sk)
  d.ref = Float64Array.from(d.grip)
  sk.floor = sk.v.map((x, p) => (SPEED.includes(p) ? x * FLOOR : -Infinity))
  sk.score = Infinity
  sk.step = SKILL_STEP.map((x) => x * LIVE_STEP)
  sk.burned = SKILL_STEP.map(() => 0)
  sk.dir = [...PUSH]
  sk.tried = SKILL_STEP.map(() => 0)
  sk.misses = 0
  replan(d)
}

/** A tenth of a second of something happening in a lap (ticks): from there the driver counts it as felt. */
const FELT = 12
/** Grip in use (0..1) under which an end of the car still had some to spare. */
const SPARE = 0.93

/**
 * Which way the driver would move mark `p` after what it felt last lap (+ up, - down, 0: no feeling either way), and
 * why. A car that stepped out or pushed is backed off where it did; one with grip to spare is driven in further, rolled
 * faster or given the throttle sooner and harder.
 */
function hint(d: RailDriver, p: number): [number, RailWhy] {
  const f = d.felt
  switch (p) {
    case 0:
    case 1:
      if (f.midLoose > FELT) return [-1, 'loose-mid']
      if (f.midPush > 3 * FELT || d.wideLast > 2 * DRV.wideOk) return [-1, 'push-mid']
      return Math.max(f.midF, f.midR) < SPARE ? [1, 'room-mid'] : [0, '']
    case 2:
    case 3:
      if (f.inLoose > FELT) return [-1, 'loose-in']
      if (f.over > 1) return [-1, 'hot']
      if (f.inPush > 3 * FELT) return [-1, 'push-in']
      return [1, Math.max(f.inF, f.inR) < SPARE ? 'room-in' : '']
    case 4:
    case 5:
      if (f.outLoose > FELT) return [-1, 'loose-off']
      if (f.outWall > FELT) return [-1, 'wall']
      return [1, f.outR < SPARE ? 'room-off' : '']
    case 6:
    case 7:
      if (f.outWall > FELT) return [-1, 'wall']
      return f.outLoose > FELT ? [-1, 'loose-off'] : [0, '']
    case 8:
      if (f.inLoose > FELT) return [-1, 'loose-in']
      return f.over > 1 ? [1, 'hot'] : [0, '']
    case 9:
      return f.outLoose > 2 * FELT ? [1, 'loose-off'] : [-1, f.outR < SPARE ? 'room-off' : '']
    default:
      return [0, '']
  }
}

/** The mark it should look at first after last lap: where the car stepped out, got in too fast, pushed off the apron or needed a lift for the wall (-1: nothing pressing, take the next in turn). */
function pressing(d: RailDriver): number {
  const f = d.felt
  if (f.outLoose > FELT) return 4
  if (f.inLoose > FELT) return 8
  if (f.over > 1) return 2
  return f.midLoose > FELT || f.midPush > 3 * FELT || d.wideLast > 2 * DRV.wideOk ? 0 : -1
}

const clampSkill = (sk: RailSkillState, p: number, x: number) => Math.max(clamp(x, SKILL_MIN[p], SKILL_MAX[p]), sk.floor ? sk.floor[p] : -Infinity)

/**
 * Ends a lap (`time`, s, when it was a full timed lap). A lap is clean when the car didn't touch the wall, spin or need
 * putting back. If a change was on trial, it stays when the lap was clean and faster than the best, and the next try
 * in that direction is bolder; otherwise it goes back, and the next try goes the other way, or a smaller step once
 * both ways failed (a dirty lap turns it straight back, in a smaller step). After `STALE` misses in a row it times
 * itself again. A dirty lap without a trial backs the corner speeds off 1 % and the exit throttle 5 %. Then it picks
 * the next change to try.
 */
export function railDriverLap(d: RailDriver, _T?: Track, time?: number): void {
  const sk = d.skill, timed = time != null && Number.isFinite(time) && time > 0
  let spin = 0
  for (let i = 0; i < d.beta.length; i++) spin = Math.max(spin, d.beta[i])
  const clean = timed && !d.incident && spin < SPIN && !d.wall.some((x) => x > 0)
  const t = clean ? (time as number) + DRV.wideCost * Math.max(0, d.wide - DRV.wideOk) : Infinity
  let kept = !sk.trial
  if (sk.trial) {
    const p = sk.trial.p
    if (t < sk.score - GAIN) {
      sk.score = t
      sk.best = time as number
      sk.step[p] = Math.min(sk.step[p] * 1.25, SKILL_STEP[p])
      sk.tried[p] = 0
      sk.gains++
      sk.misses = 0
      kept = true
    } else {
      undo(sk)
      sk.misses++
      if (!clean) {
        sk.step[p] = Math.max(SKILL_FINE[p], sk.step[p] * 0.5)
        sk.tried[p] = sk.dir[p] > 0 ? 1 : 2
        sk.dir[p] = -sk.dir[p]
        if (sk.dir[p] !== PUSH[p]) sk.burned[p] = BURNED
      } else {
        sk.tried[p] |= sk.dir[p] > 0 ? 1 : 2
        if (sk.tried[p] === 3) {
          sk.step[p] = Math.max(SKILL_FINE[p], sk.step[p] * 0.5)
          sk.tried[p] = 0
        }
        sk.dir[p] = -sk.dir[p]
      }
      if (sk.misses >= STALE) {
        sk.score = Infinity
        sk.misses = 0
      }
    }
    sk.trial = null
  } else if (clean) {
    if (t < sk.score) {
      sk.score = t
      sk.best = time as number
    }
  } else if (timed || d.incident) {
    for (const p of SPEED) sk.v[p] = clampSkill(sk, p, sk.v[p] * 0.99)
    for (const p of [4, 5]) sk.v[p] = clampSkill(sk, p, sk.v[p] * 0.95)
  }
  if (d.hurt > d.hurtLap + 0.5) sk.score = Infinity
  d.hurtLap = d.hurt
  if (kept) {
    d.felt = d.feel
    d.wideLast = d.wide
  }
  if (Number.isFinite(sk.score)) {
    const first = pressing(d)
    for (let k = first >= 0 ? -1 : 0; k < LEARNED && !sk.trial; k++) {
      const p = k < 0 ? first : sk.next % LEARNED, q = twin(p)
      if (k >= 0) sk.next++
      if (q >= 0 && p > q) continue
      const [way, why] = hint(d, p), fresh = way !== 0 && !(sk.tried[p] & (way > 0 ? 1 : 2))
      if (k < 0 && !fresh) continue
      if (fresh) sk.dir[p] = way
      if (sk.dir[p] === PUSH[p] && sk.burned[p] > 0) {
        if (k >= 0) sk.burned[p]--
        continue
      }
      let x = clampSkill(sk, p, sk.v[p] + sk.dir[p] * sk.step[p])
      if (x === sk.v[p] && !fresh) {
        sk.dir[p] = -sk.dir[p]
        x = clampSkill(sk, p, sk.v[p] + sk.dir[p] * sk.step[p])
      }
      if (x === sk.v[p]) continue
      sk.trial = { p, prev: sk.v[p], prev2: q >= 0 ? sk.v[q] : 0, why: fresh ? why : '' }
      if (q >= 0) sk.v[q] = clampSkill(sk, q, sk.v[q] + x - sk.v[p])
      sk.v[p] = x
    }
  }
  sk.laps++
  d.beta.fill(0)
  d.err.fill(0)
  d.wall.fill(0)
  d.feel = newFeel()
  d.wide = d.wideSum = d.wideN = 0
  d.incident = false
  d.laps++
  replan(d)
}

export function railDriverControls(w: World, c: SimCar, d: RailDriver): Controls {
  const T = w.track, st = c.rail as RailState, v = st.veh
  st.direct = true
  const hd = v.handling
  d.hurt = c.dmg.f + c.dmg.r + c.dmg.l + c.dmg.rt
  d.pushOk = 1.5 + 0.25 * Math.max(0, hd?.entry ?? 0, hd?.center ?? 0)
  let note: RailNote = ''
  const sh = Math.sin(c.h), ch = Math.cos(c.h)
  const u = c.vx * sh + c.vz * ch, vl = c.vx * ch - c.vz * sh
  const s = c.tp.s, n = d.grip.length, i = Math.floor(mod(s, T.P) / d.bin) % n
  const beta = Math.atan2(vl, Math.max(Math.abs(u), 3))
  const rearShare = v.scales.rear > 1 ? v.scales.rear / 100 : v.scales.rear
  const slip = Math.max(0, Math.abs(beta) - Math.atan(v.wheelbase * (1 - rearShare) * Math.abs(d.kappa[i]))) * Math.sign(beta)
  const err = c.tp.lat - lineLat(T, s, d.line)
  const phase = railPhase(T, s, d.line)
  d.beta[i] = Math.max(d.beta[i], Math.abs(slip))
  if (phase === 'entry' || phase === 'apex') d.err[i] = Math.max(d.err[i], err)
  const apexD = fromApex(T, s)
  if (d.held[i]) {
    d.wideSum += Math.max(0, err)
    d.wideN++
    d.wide = d.wideSum / d.wideN
  }

  const Ld = clamp(6 + 0.45 * Math.abs(u), 8, 28)
  const cn = T.center(s + Ld)
  let lat = lineLat(T, s + Ld, d.line)
  if (phase === 'exit' && err > 0 && !d.held[i]) {
    const left = Math.max(Ld, T.TURN / 2 + ends(T, d.line).exit - apexD)
    lat = Math.min(T.HW - WALL_GAP, lat + err * (1 - Ld / left))
  }
  const here0 = T.center(s), hw = 0.95 * w.cfg.carScale * (c.fw || 1), hl = 2.35 * w.cfg.carScale * (c.fl || 1)
  const yaw = Math.abs(sh * here0.tz - ch * here0.tx), toWall = Math.max(0, c.vx * here0.nx + c.vz * here0.nz)
  const edge = T.HW + 0.1 - c.tp.lat - hw * Math.sqrt(1 - yaw * yaw) - hl * yaw
  if (edge < NEAR_WALL) d.wall[i] = 1
  lat = Math.min(lat, c.tp.lat + edge - WALL_KEEP - toWall * WALL_LOOK)
  const px = cn.x + cn.nx * lat - c.x, pz = cn.z + cn.nz * lat - c.z
  const dx = px * sh + pz * ch, dy = px * ch - pz * sh
  const kappa = (2 * dy) / Math.max(1, dx * dx + dy * dy)
  const um = Math.max(Math.abs(u), 8)
  const excess = st.r - um * kappa
  const slide = Math.max(0, Math.abs(slip) - 0.05) * Math.sign(slip)
  const delta = Math.atan(v.wheelbase * kappa) - ((excess > 0 ? 1.1 : 0.35) * v.wheelbase / um) * excess + 0.2 * beta + 1.1 * slide
  let steer = clamp(delta / railSteerMax(w.cfg, u), -1, 1)
  const frontAlpha = (Math.abs(st.alpha[0]) + Math.abs(st.alpha[1])) / 2
  if (frontAlpha > 0.105 && Math.abs(steer) > Math.abs(c.steer) && Math.sign(steer) === Math.sign(c.steer)) steer = c.steer
  if (phase === 'exit' && c.steer > 0 && steer < c.steer && Math.abs(slip) < 0.06) steer = Math.max(steer, c.steer - DRV.unwind / 120)

  const look = Math.max(1, Math.round((Math.max(4, u * 0.25)) / d.bin)), ahead = (i + look) % n
  let dist = 0
  for (let k = 0; k < look; k++) dist += d.ds[(i + k) % n]
  const here = d.plan[i], vt = d.plan[ahead], brakeMax = BRAKE_PEAK * d.skill.v[8]
  const need = (u * u - vt * vt) / (2 * Math.max(1, dist)) + 1.2 * (u - here)
  let thr: number, brk = 0
  if (phase === 'entry' || phase === 'apex') d.lock = Math.max(d.lock, Math.abs(steer))
  if (phase === 'exit') d.braked = false
  const light = (u / d.grip[i]) ** 2 < DRV.light
  let flatOut = false
  if (need > 0.6 && (phase === 'straight' || phase === 'entry' || (phase === 'apex' && u > here + 0.4))) {
    thr = 0
    brk = clamp(need / BRAKE_FULL, 0, brakeMax)
    if (phase !== 'straight' && d.peak > 0.02) brk = Math.min(brk, brakeMax * clamp(1.1 - Math.abs(steer) / d.peak, 0.2, 1))
    d.braked = true
  } else if (phase === 'straight' || (phase === 'entry' && !d.braked && light)) {
    thr = 1
    flatOut = true
  } else if (phase === 'entry' && d.braked && !d.held[i]) {
    thr = u < here - DRV.roll ? clamp((here - DRV.roll - u) * DRV.carry, 0, CATCH_UP) : 0
  } else if (phase === 'entry' || phase === 'apex') {
    thr = u > here + 0.2 ? 0 : clamp(APEX_THR + (here - u) * DRV.carry, APEX_THR, CATCH_UP)
  } else {
    const pick = PICKUP * d.skill.v[9] * T.TURN, out = clamp((apexD - pick) / (FULL_BY * (T.TURN / 2 + ends(T, d.line).exit - pick)), 0, 1)
    d.exitThr = Math.max(d.exitThr, APEX_THR + (1 - APEX_THR) * smoothstep(clamp(out * d.skill.v[4 + d.turn[i]], 0, 1)))
    thr = Math.max(d.exitThr, apexD < pick ? clamp(APEX_THR + (here - u) * DRV.carry, APEX_THR, CATCH_UP) : 0)
  }
  if (phase !== 'exit') d.exitThr = APEX_THR
  if (phase !== 'entry' && phase !== 'apex' && d.lock > 0) {
    d.peak = d.lock
    d.lock = 0
  }

  const flat = flatOut && Math.abs(slip) < 0.06
  const spin = flat ? 0 : Math.max(st.slipR[0], st.slipR[1])
  if (spin > 0.1) thr *= clamp(1 - (spin - 0.1) * 5, 0.3, 1)
  const loose = Math.max(excess - DRV.looseYaw, Math.abs(slip) - DRV.looseSlip)
  if (!flat && loose > 0 && u > 8) {
    thr *= clamp(1 - loose * 12, 0.25, 1)
    note = 'loose'
    if (loose > 0.03 && d.lift <= 0) d.lift = 0.3
  }
  if (d.lift > 0) {
    d.lift -= 1 / 120
    thr = Math.min(thr, loose > 0.03 ? 0 : 0.12 + (0.3 - d.lift) * 2)
    note = 'catch'
  }
  const rearAlpha = Math.max(Math.abs(st.alpha[2]), Math.abs(st.alpha[3]))
  if (!flat && rearAlpha > DRV.rearAlpha && u > 8) thr *= clamp(1 - (rearAlpha - DRV.rearAlpha) * 15, 0.3, 1)
  if (excess < -0.08 && err > 1 && (phase === 'entry' || phase === 'apex')) thr *= 0.6
  const frontUse = Math.min(st.use[0], st.use[1])
  if (note === '' && (phase === 'entry' || phase === 'apex') && frontUse > 0.95 && excess < -0.02 && err > 0.5) note = 'push'
  const commit = phase === 'exit' ? clamp(((hd?.exit ?? 0) - 6) / 6, 0, 1) : 0
  if (phase === 'exit' && frontUse > 0.93 && excess < -0.02 && u > 8) {
    thr = Math.min(thr, clamp(0.85 - (frontUse - 0.93) * 6 - Math.max(0, err) * 0.08, 0.2 + 0.4 * commit, 0.85))
    if (note === '') note = 'tight-exit'
  }
  const cp = T.center(s), outward = c.vx * cp.nx + c.vz * cp.nz
  const pushing = Math.min(st.use[0], st.use[1]) > 0.97 && excess < -0.03
  const tightest = Math.max(hd?.entry ?? 0, hd?.center ?? 0, hd?.exit ?? 0), save = Math.max(commit, clamp((tightest - PUSH_WALL) / 6, 0, 1))
  let walled = false
  if (toWall > 0.2 && save < 1) {
    const tEdge = (edge - 0.05) / toWall
    if (tEdge < 0.6) {
      const cap = Math.max(clamp((tEdge - 0.15) / 0.45, 0, 1), 0.5 * save)
      walled = cap < 0.5 && cap < thr
      thr = Math.min(thr, cap)
    }
  }
  if (outward > 0.3 && pushing && save < 1) {
    const tWall = (T.HW - 1.2 - c.tp.lat) / outward
    if (tWall < 1.2) {
      thr = Math.min(thr, Math.max(clamp(tWall - 0.4, 0, 1), 0.5 * save))
    }
  }
  if (Math.abs(beta) > 0.35) {
    thr = Math.min(thr, 0.35)
    brk = 0
    note = 'spin'
  }
  if (u > 8) {
    const f = d.feel, useF = Math.max(st.use[0], st.use[1]), useR = Math.max(st.use[2], st.use[3])
    const nose = frontUse > 0.95 && excess < -0.02, tail = (!flat && loose > 0) || note === 'catch' || note === 'spin'
    if (d.held[i]) {
      if (nose && err > 0.3) f.midPush++
      if (tail) f.midLoose++
      f.midF = Math.max(f.midF, useF)
      f.midR = Math.max(f.midR, useR)
      if (apexD < (4 - APEX_SPAN * T.TURN)) f.over = Math.max(f.over, u - here)
    } else if (phase === 'entry' && d.braked) {
      if (nose && err > 0.3) f.inPush++
      if (tail) f.inLoose++
      f.inF = Math.max(f.inF, useF)
      f.inR = Math.max(f.inR, useR)
    } else if (phase === 'exit') {
      if (tail || spin > 0.1) f.outLoose++
      if (note === 'tight-exit') f.outTight++
      if (walled) f.outWall++
      f.outR = Math.max(f.outR, useR)
    }
  }
  if (brk > 0 && Math.min(st.use[0], st.use[1]) > 0.99) brk *= 0.75
  if (u < 5) brk = 0
  d.thr = thr > d.thr ? Math.min(thr, d.thr + (u < 8 ? 4 : EXIT_SQUEEZE) / 120) : thr
  d.brk = brk > d.brk ? Math.min(brk, d.brk + BRAKE_ON / 120) : u < 5 || Math.abs(beta) > 0.35 ? brk : Math.max(brk, d.brk - BRAKE_OFF / 120)
  d.stuck = Math.abs(u) < 2 ? d.stuck + 1 / 120 : 0
  d.note = note
  return { thr: d.thr, brk: d.brk, steer }
}

/** Puts a stopped or spun car back on the groove where it is, rolling at 10 m/s; the lap it was on doesn't count. */
export function railRecover(w: World, c: SimCar, d?: RailDriver): void {
  const T = w.track, st = c.rail as RailState, s = c.tp.s
  place(w, c, s, lineLat(T, s, d?.line))
  c.vx = Math.sin(c.h) * 10
  c.vz = Math.cos(c.h) * 10
  c.rail = { ...newRailState(st.veh, T), peak: st.peak, direct: st.direct }
  c.rail.omega = 10 / ((st.veh.rollout[2] + st.veh.rollout[3]) / (4 * Math.PI))
  c.steer = 0
  c.steerV = 0
  c.lapDirty = true
  if (d) {
    d.stuck = 0
    d.thr = 0
    d.brk = 0
    d.lock = 0
    d.lift = 0
    d.note = ''
    d.incident = true
  }
}
