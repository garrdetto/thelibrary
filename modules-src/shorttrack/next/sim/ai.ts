import { speedOf } from './car'
import type { Controls, RaceLine, SimCar } from './car'
import { clamp, lerp, mod, wrapA } from './math'
import { resetCar } from './physics'
import { PACE_LINE, capFor, formLane, formSpeed, launching, paceLap, paceOnLine } from './race'
import { lineLat } from './railDriver'
import type { World } from './world'

/**
 * Racecraft constants. AI_TOUCH: lateral spacing at which two cars touch (collision circles are 2 * carScale
 * across); AI_GAP adds a safety margin; AI_PASS is the lane width used to pull alongside; AI_SHIFT how fast (m/s)
 * the AI moves across the track; AI_CORNER the share of the real grip limit used in the turns.
 */
type AiConsts = { LINE_LO: number; LINE_HI: number; RAIL: boolean; AI_TOUCH: number; AI_GAP: number; AI_PASS: number; AI_SHIFT: number; AI_CORNER: number; CAR_LEN: number; AI_LINE_MAX: number; SIDE_LEN: number; SIDE_TIGHT: number; SIDE_ROOM: number; SIDE_SHIFT: number }

/**
 * Asphalt on the next vehicle model: cars race each other tight and move across the track smoothly. `NEXT_SHIFT` is
 * how fast (m/s) a car changes lane; with a car alongside it only moves when the two would be closer than a door's
 * width plus `NEXT_SIDE.gap` of a car's width (from the owner: about a fifth of a car width between the inside and outside
 * car, whether it races the other car hard or gives it room), and then at `NEXT_SIDE.shift` m/s, quick enough for the
 * outside car to take its lane a car width and a quarter off the apron as the line drops into a turn, not a swerve.
 * The classic model keeps its wider gaps and quicker moves for its recorded traces.
 */
export const NEXT_SHIFT = 1.4
export const NEXT_SIDE = { gap: 0.2, room: 0, shift: 2.5 }
/**
 * How far (m) the AI keeps its body off the wall at the top of the line: `WALL_ROOM` on banked tracks (18° turns and
 * up), growing to `WALL_ROOM_FLAT` on flat ones (10° and less), where a car coming off the turn under power drifts
 * further up the track before it settles by the wall.
 */
export const WALL_ROOM = 1
export const WALL_ROOM_FLAT = 1.8
function wallRoom(T: World['track']): number {
  const bank = (T.bankAt(T.T1 + T.TURN / 2) * 180) / Math.PI
  return bank >= 18 ? WALL_ROOM : bank <= 10 ? WALL_ROOM_FLAT : WALL_ROOM + ((18 - bank) / 8) * (WALL_ROOM_FLAT - WALL_ROOM)
}
/**
 * Holding the line on asphalt. `kd` (s) steers against the car's sideways speed relative to the line, so it settles on
 * the line instead of overshooting it toward the wall. In the turns each car learns how fast it can go and still hold
 * the apron (`SimCar.lineK`, a share of the line's grip-limit speed): it gives up `down` a second while it runs more than
 * `tol` m above its lane and takes back `up` a second while it doesn't, never under `min`; and while it is more than
 * `tol` + 0.4 m above, it lifts, up to 3 % of its speed (`lift` a metre), once it is over `from` m/s (pulling away
 * from a standstill off its lane it drives on).
 */
export const RAIL_HOLD = { kd: 0.3, lift: 0.03, tol: 0.5, down: 0.03, up: 0.01, min: 0.9, from: 12 }

/**
 * The racing line. On asphalt on the next vehicle model every AI car drives the Setup Lab test car's line single file
 * (`lineLat` in `railDriver.ts`: by the outside wall on the straights, down to the apron through the middle of each turn
 * and back up to the wall on exit); the classic model and dirt keep the track's groove.
 */
export function aiLine(w: World, s: number): number {
  if (!aiConsts(w).RAIL) return w.track.grooveLat(s)
  const t = lineTable(w), n = t.length, x = mod(s, w.track.P), i = Math.floor(x), f = x - i
  return lerp(t[i % n], t[(i + 1) % n], f)
}

/**
 * The AI field's racing line on asphalt: the minimum-curvature line through the track, every metre. It starts from the
 * Lab line and is bent, a little at a time, until the sum of its squared curvature is as small as the track allows,
 * held between the apron (`LINE_LO`: the inside door on the apron edge) and the wall (`LINE_HI`: `WALL_ROOM` of body
 * off it). On a short-track oval that is the line the owner described: by the wall on the straights, down on the apron
 * through the middle of each turn and back up on exit, with the widest turn radius the track has (about 1.4 times the
 * centreline's). Worked out once per track shape and kept.
 */
export const LINE_FIT = { spacing: 3, rounds: 40000, step: 0.05 }
const lineShapes = new Map<string, Float32Array>()
const tables = new WeakMap<World, Float32Array>()
function lineTable(w: World): Float32Array {
  let t = tables.get(w)
  if (t) return t
  const T = w.track, k = aiConsts(w), key = [T.P, T.T1, T.T2, T.TURN, T.R, T.HW, T.AP, k.LINE_LO, k.LINE_HI].map((x) => x.toFixed(4)).join('|')
  t = lineShapes.get(key)
  if (!t) {
    t = fitLine(T, k.LINE_LO, k.LINE_HI)
    lineShapes.set(key, t)
  }
  tables.set(w, t)
  return t
}

function fitLine(T: World['track'], lo: number, hi: number): Float32Array {
  const n = Math.max(24, Math.round(T.P / LINE_FIT.spacing)), ds = T.P / n
  const cx = new Float64Array(n), cz = new Float64Array(n), nx = new Float64Array(n), nz = new Float64Array(n), lat = new Float64Array(n)
  const px = new Float64Array(n), pz = new Float64Array(n), dx = new Float64Array(n), dz = new Float64Array(n)
  for (let i = 0; i < n; i++) {
    const c = T.center(i * ds)
    cx[i] = c.x
    cz[i] = c.z
    nx[i] = c.nx
    nz[i] = c.nz
    lat[i] = clamp(lineLat(T, i * ds), lo, hi)
  }
  for (let round = 0; round < LINE_FIT.rounds; round++) {
    for (let i = 0; i < n; i++) {
      px[i] = cx[i] + nx[i] * lat[i]
      pz[i] = cz[i] + nz[i] * lat[i]
    }
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n
      dx[i] = px[a] - 2 * px[i] + px[b]
      dz[i] = pz[a] - 2 * pz[i] + pz[b]
    }
    for (let i = 0; i < n; i++) {
      const a = (i + n - 1) % n, b = (i + 1) % n, gx = dx[a] - 2 * dx[i] + dx[b], gz = dz[a] - 2 * dz[i] + dz[b]
      lat[i] = clamp(lat[i] - LINE_FIT.step * (gx * nx[i] + gz * nz[i]), lo, hi)
    }
  }
  const m = Math.ceil(T.P), out = new Float32Array(m)
  for (let j = 0; j < m; j++) {
    const x = j / ds, i = Math.floor(x), f = x - i
    out[j] = lerp(lat[i % n], lat[(i + 1) % n], f)
  }
  return out
}
/**
 * Passing without weaving (same model and surface): a car pulls out only once it has been held up for `held` s
 * within `near` car lengths of the car ahead, stays in its lane at least `stay` s, waits `back` s after coming back to
 * the groove before pulling out again, and ignores lane corrections smaller than `dead` m.
 */
export const NEXT_PASS = { near: 3, held: 0.7, stay: 4, back: 3, dead: 0.2 }

const cache = new WeakMap<World, Map<string, AiConsts>>()
const radii = new WeakMap<World, Float32Array>()

/** The racing line's radius (m) at every metre of the lap, from three points `LINE_SPAN` m apart. */
const LINE_SPAN = 4
function lineRadii(w: World): Float32Array {
  let r = radii.get(w)
  if (!r) {
    const T = w.track, n = Math.ceil(T.P), out = new Float32Array(n)
    const at = (s: number) => {
      const c = T.center(s), l = aiLine(w, s)
      return [c.x + c.nx * l, c.z + c.nz * l]
    }
    for (let i = 0; i < n; i++) {
      const [ax, az] = at(i - LINE_SPAN), [bx, bz] = at(i), [cx, cz] = at(i + LINE_SPAN)
      const ab = Math.hypot(bx - ax, bz - az), bc = Math.hypot(cx - bx, cz - bz), ca = Math.hypot(ax - cx, az - cz)
      const cross = Math.abs((bx - ax) * (cz - az) - (bz - az) * (cx - ax))
      out[i] = cross < 1e-6 ? 1e4 : Math.min(1e4, (ab * bc * ca) / (2 * cross))
    }
    radii.set(w, (r = out))
  }
  return r
}

/** The field's racing line's radius (m) here. */
export function aiLineRadius(w: World, s: number): number {
  const r = lineRadii(w)
  return r[Math.floor(mod(s, w.track.P)) % r.length]
}

/**
 * The speed the racing line allows here: each point ahead is taken at the grip its real radius and banking give (as
 * the level's own turn speed is), and the car must be able to brake down to it in the distance left.
 */
function lineSpeed(w: World, c: SimCar, _mu: number, muP: number, mark: number, decel: number): number {
  const T = w.track, r = lineRadii(w), n = r.length, { AI_CORNER } = aiConsts(w, c), v = Math.max(0, c.vf), reach = Math.min(90, (v * v) / (2 * decel) + 8)
  let best = Infinity
  for (let d = 0; d <= reach; d += 2) {
    const s = c.tp.s + d, R = r[Math.floor(mod(s, T.P)) % n], lat = aiLine(w, s)
    const lim = Math.sqrt(T.aMaxAt(s, lat, muP) * R) * AI_CORNER * aiCornerK(c) * mark * (c.lineK ?? 1)
    best = Math.min(best, Math.sqrt(lim * lim + 2 * decel * Math.max(0, d - 4)))
  }
  return best
}

/** Racecraft spacing for car `c`: lengths follow its footprint length, lateral gaps its width (smaller bodies race closer). */
export function aiConsts(w: World, c?: Pick<SimCar, 'fl' | 'fw'>): AiConsts {
  const fl = c?.fl || 1, fw = c?.fw || 1, key = `${fl}:${fw}:${w.model}`
  let byCar = cache.get(w)
  if (!byCar) cache.set(w, (byCar = new Map()))
  let k = byCar.get(key)
  if (!k) {
    const T = w.track, CS = w.cfg.carScale, DIRT = T.dirt, tight = w.model === 'next' && !DIRT, room = (DIRT ? 1.0 : 0.6) * Math.min(1, fw * 1.4), AI_TOUCH = 2 * CS * fw, AI_GAP = AI_TOUCH + room
    const LINE_LO = tight ? Math.min(T.LINE_MIN, lineLat(T, T.T1 + T.TURN / 2)) : T.LINE_MIN, LINE_HI = tight ? T.HW - CS * fw - wallRoom(T) : T.LINE_MAX
    k = {
      LINE_LO, LINE_HI, RAIL: tight,
      AI_TOUCH, AI_GAP, AI_PASS: AI_GAP + 0.9 * Math.min(1, fw * 1.4), AI_SHIFT: DIRT ? 2.2 : tight ? NEXT_SHIFT : 2.8, AI_CORNER: DIRT ? 0.975 : 0.998, CAR_LEN: 5.5 * CS * fl, AI_LINE_MAX: tight ? LINE_HI : T.LINE_MAX - 0.5,
      SIDE_LEN: 6.6 * CS * fl, SIDE_TIGHT: tight ? AI_TOUCH * (1 + NEXT_SIDE.gap) : AI_GAP + 0.2, SIDE_ROOM: tight ? NEXT_SIDE.room : Math.min(1, fw * 1.4), SIDE_SHIFT: tight ? NEXT_SIDE.shift : 4.5,
    }
    byCar.set(key, k)
  }
  return k
}

export const AI_TOUCH = (w: World, c?: Pick<SimCar, 'fl' | 'fw'>): number => aiConsts(w, c).AI_TOUCH

export function sgnDs(w: World, a: number, b: number): number {
  const P = w.track.P
  let d = mod(a - b, P)
  if (d > P / 2) d -= P
  return d
}

function latVel(w: World, o: SimCar): number {
  const cn = w.track.center(o.tp.s)
  return o.vx * cn.nx + o.vz * cn.nz
}

/** How fast (m/s) the racing line itself moves across the track at speed `v`. */
function lineDrift(w: World, s: number, v: number): number {
  return ((aiLine(w, s + 2) - aiLine(w, s - 2)) / 4) * Math.max(0, v)
}

function headingOff(w: World, o: SimCar): number {
  const tc = w.track.center(o.tp.s)
  return Math.abs(wrapA(Math.atan2(tc.tx, tc.tz) - o.h))
}

/** Under this speed (m/s) on the next model a car counts as stopped on the track even to a car that is crawling itself. */
export const STOPPED = 2.5
/** A car that is spinning, sliding sideways, pointed the wrong way or crawling at racing speed. */
export function isHazard(w: World, o: SimCar, v: number): boolean {
  return !o.isPace && !o.fin && (Math.abs(o.av) > 0.55 || headingOff(w, o) > 0.5 || (speedOf(o) < Math.max(7, v * 0.55) && (v > 12 || (w.model === 'next' && speedOf(o) < STOPPED))))
}

/** Is it safe to move from the current line to `lat`? Sweeps the whole strip the car crosses. */
function laneClear(w: World, c: SimCar, lat: number): boolean {
  const { AI_GAP, CAR_LEN } = aiConsts(w, c)
  const cur = c.tp.lat, up = lat > cur, lo = up ? cur + 1.2 : lat - AI_GAP, hi = up ? lat + AI_GAP : cur - 1.2
  for (const o of w.cars.values()) {
    if (o === c || !o.vis) continue
    const ds = sgnDs(w, o.tp.s, c.tp.s), rv = c.vf - o.vf
    if (ds > 0 && ds < CAR_LEN + 1 && Math.abs(o.tp.lat - cur) < AI_GAP) return false
    const back = CAR_LEN + 2 + Math.max(0, -rv) * 1.4, fwd = CAR_LEN + 4 + Math.max(0, rv) * 1.1
    if (ds > -back && ds < fwd && o.tp.lat > lo && o.tp.lat < hi) return false
  }
  return true
}

/**
 * Finds a car alongside. Once per encounter the AI decides, weighted by c.aggr, whether to race it hard (hold its
 * lane, door to door) or give room (an extra car-width and a small lift when the other car is level or ahead).
 */
function sideBySide(w: World, c: SimCar, lane: number): { lane: number; lift: number } {
  const { SIDE_LEN, SIDE_TIGHT, SIDE_ROOM, AI_GAP, AI_TOUCH, LINE_LO, LINE_HI, RAIL } = aiConsts(w, c)
  let o: SimCar | null = null, best = 1e9, ds = 0
  for (const q of w.cars.values()) {
    if (q === c || !q.vis || q.isPace) continue
    const d = sgnDs(w, q.tp.s, c.tp.s)
    const dl = Math.abs(q.tp.lat - c.tp.lat)
    if (Math.abs(d) < SIDE_LEN && dl < SIDE_TIGHT + 2.5 && dl < best) {
      best = dl
      o = q
      ds = d
    }
  }
  if (!o) {
    c.sideT += 1 / 120
    if (c.sideT > 1) {
      c.sideId = null
      c.sideMode = null
    }
    return { lane, lift: 1 }
  }
  c.sideT = 0
  if (c.sideId !== o.id) {
    c.sideId = o.id
    const lead = -ds / SIDE_LEN
    const p = clamp((c.aggr ?? 0.5) + lead * 0.2 + (o.isPlayer ? 0 : -0.05), 0.03, 0.97)
    c.sideMode = w.rand() < p ? 'hard' : 'room'
  }
  const dlat = o.tp.lat - c.tp.lat, outside = Math.abs(dlat) > 0.4 ? dlat > 0 : String(c.id) < String(o.id), sep = (RAIL && c.rl ? AI_TOUCH * (1 + RL_SIDE.gap) : SIDE_TIGHT) + (c.sideMode === 'room' ? SIDE_ROOM : RAIL ? 0 : 0.1)
  const at = o.tp.lat
  let ln = outside ? Math.min(lane, at - sep) : Math.max(lane, at + sep)
  if (RAIL && !outside && inCorner(w, c.tp.s)) ln = c.rl ? Math.max(ln, sideApronLane(w, c)) : Math.max(lane, sideApronLane(w, c))
  ln = clamp(ln, LINE_LO, LINE_HI)
  let lift = 1
  if (c.sideMode === 'room') {
    if (ds > -1.5) lift = 0.985
    if (Math.abs(ln - (outside ? at - sep : at + sep)) > 0.4) lift = Math.min(lift, 0.97)
  }
  if (Math.abs(o.tp.lat - c.tp.lat) < AI_GAP + 0.15 && Math.abs(latVel(w, o) - latVel(w, c)) > 1.2) lift = Math.min(lift, 0.97)
  if (RAIL && c.rl && ds > 0.3 && Math.abs(o.tp.lat - c.tp.lat) < AI_TOUCH * RL_SIDE.lift) lift = Math.min(lift, 1 - RL_SIDE.ease)
  return { lane: ln, lift }
}

/**
 * Side by side through a turn on asphalt (from the owner): the inside car keeps the line down on the apron and the
 * outside car runs its inside door `SIDE_APRON` car widths off the apron edge, so the two race through the turn a lane
 * apart instead of the outside car being pinched down or drifting up to the wall; off the turn both go back to the line
 * and the outside car takes the wall on exit.
 */
export const SIDE_APRON = 1.25
export function sideApronLane(w: World, c: Pick<SimCar, 'fl' | 'fw'>): number {
  const W = aiConsts(w, c).AI_TOUCH
  return -w.track.HW + SIDE_APRON * W + W / 2
}

/** In a turn or the last few metres before one (where the cars commit to their lanes). */
function inCorner(w: World, s: number): boolean {
  const T = w.track, x = mod(s, T.P)
  return (x >= T.T1 - 15 && x < T.T1 + T.TURN) || x >= T.T2 - 15
}

/**
 * Where a passing car runs off the line `line` (m). On asphalt the pass lane keeps its share of the room between the
 * line and the wall (or the apron) that it took when the pass began, so a car passing high climbs to the wall with the
 * line coming off a turn instead of reaching it first; elsewhere it is a fixed offset.
 */
function passAt(w: World, c: SimCar, line: number): number {
  if (!c.passOff || !aiConsts(w, c).RAIL || c.passFrac == null) return c.passOff
  const { LINE_LO, LINE_HI } = aiConsts(w, c)
  return c.passFrac > 0 ? c.passFrac * Math.max(0, LINE_HI - line) : c.passFrac * Math.max(0, line - LINE_LO)
}

/** Picks the side to pass on: inside first, the outside if that is the only room. */
function passLane(w: World, c: SimCar, ahead: SimCar, gl: number): number | null {
  const { AI_PASS, AI_GAP, LINE_LO, LINE_HI } = aiConsts(w, c)
  const onLine = (o: number) => clamp(o, LINE_LO, LINE_HI), low = onLine(Math.min(gl, ahead.tp.lat) - AI_PASS), high = onLine(Math.max(gl, ahead.tp.lat) + AI_PASS)
  const opts = [low, high].filter((l) => Math.abs(l - ahead.tp.lat) >= AI_GAP + 0.3)
  if (c.tp.lat > ahead.tp.lat + 0.8) opts.reverse()
  for (const l of opts) if (laneClear(w, c, l)) return l
  return null
}

/** Two wide off the green: the inside file runs the field's line, the outside file beside it (on asphalt `PACE_LINE.gap` of a car width off its door, as on the pace lap). */
function startLane(w: World, c: SimCar, gl: number): number {
  const { AI_LINE_MAX, AI_PASS, AI_TOUCH, RAIL, LINE_LO } = aiConsts(w, c), wide = RAIL ? AI_TOUCH * (1 + PACE_LINE.gap) : AI_PASS
  const lo = clamp(gl, LINE_LO, AI_LINE_MAX - wide)
  return c.startFile ? lo + wide : lo
}

/**
 * Telemetry racing (asphalt, next model, a car with a racing line `c.rl`; `telemetry.ts` hands the lines out).
 *
 * `RL_LOOKAHEAD`: pure pursuit toward a point on the car's own line `base + perV * speed` metres ahead, held between
 * `min` and `max`, so it steers smoothly at speed and still turns in tight at low speed.
 * `RL_SPEED`: the line's recorded speed `lead` s ahead of the car, times its `lineSkill`, under a braking envelope
 * (the car's decel) over the next `reach` m and never above the grip limit of the line's own radius (`recorded` times it
 * on a line from a player's lap, whose speeds came from real driving through a path that only looks tighter).
 */
export const RL_LOOKAHEAD = { base: 7, perV: 0.45, min: 9, max: 28 }
export const RL_SPEED = { lead: 0.12, reach: 95, recorded: 1.32 }
/**
 * On the gas: where the lap was flat out (smoothed throttle over `thr`) the car aims at the line's speed `lead` s
 * further on, `slack` over it, so it stays flat out the way the lap did instead of trailing the recorded speed (the
 * recorded speed is the most the car can reach there, so aiming at it exactly would always leave it a little short).
 */
export const RL_GAS = { thr: 0.85, lead: 0.5, slack: 0.03 }
/**
 * Throttle and lift only (asphalt, next model; from the owner, after their own record laps): the AI never needs the
 * brake. Its corner speeds use `corner` times the grip limit the track's friction gives (the car's real tires hold about
 * that much more, and the owner's record laps are run there), and it plans every slowdown at the car's lift-off
 * slowing, `decel` m/s² (engine braking, drag and rolling), so it lifts early instead of braking late. It touches the
 * brake only `tight` m/s over its target when about to hit a car or a wreck (`brkTight`: a wreck within 35 m or a car
 * it is nearly touching), or `over` m/s over it for a massive slowdown.
 */
export const LIFT_PLAN = { corner: 1.25, decel: 5, over: 6, tight: 1.5 }

/**
 * Forward path check: any car within `min`..`max` m ahead (stopping distance plus `react` s at the car's speed) whose
 * position is inside the strip the car is about to drive, a car width wide (`width`) and growing `grow` m per metre ahead,
 * limits the car's speed like the car ahead (the passing logic works from the lane check); a car less than `nose` car lengths ahead (alongside, or nose to door) only counts when the
 * two actually overlap, so a car never brakes for the car beside it.
 */
export const CONE = { react: 0.6, min: 25, max: 70, width: 0.9, grow: 0.01, side: 0, nose: 1.15 }
/** Passing a slower car: pull out early, without first sitting on its bumper, once closing faster than `closing` m/s and within `look` s of it. */
export const OVERTAKE = { closing: 1.2, look: 2.4 }
/**
 * Side by side on a telemetry line: the two cars keep `gap` of a car width between their doors (the classic racing
 * line keeps `NEXT_SIDE.gap`), and while closer than `lift` car widths centre to centre the one behind eases off by
 * `ease`, so the car alongside is never squeezed into the one beside it.
 */
export const RL_SIDE = { gap: 0.3, lift: 1.15, ease: 0.015 }
/**
 * Side-by-side separation: a car within `len` car lengths alongside and closer than `radius` car widths (centre to
 * centre) pushes the car's steering lane away by `k` of the overlap, at most `max` m, so the two rub cleanly and
 * never hook.
 */
export const SEPARATION = { len: 1.05, radius: 1.5, k: 0.9, max: 0.7 }
/**
 * Stuck recovery (next model): a car crawling under `speed` m/s while on the throttle or boxed in behind a wreck (or
 * pointed across the track under 6 m/s) for `after` s backs up for `reverse` s, steering its nose back down the track,
 * then drives on; after `tries` failed tries it is put back on the track.
 */
export const STUCK = { speed: 1.5, after: 1, reverse: 1.1, tries: 1 }
/**
 * Going around a wreck (asphalt, next model): with a stopped, spinning or sideways car ahead and room beside it (the
 * evade lane), a car keeps rolling at `crawl` m/s or more while it steers over, as long as it has `room` m plus `run` m
 * of travel per metre it still has to move sideways to clear it by `side` m; only with no room left does it stop (and back up, see `STUCK`).
 * Passing a wreck it has room to clear it lifts gently, never below `roll` m/s.
 */
export const AROUND = { crawl: 6, room: 0.3, run: 1.2, side: 0.3, roll: 14 }
/** No brake checks: with a car within `behind` car lengths behind in its lane, a car skips the lifts it would make by choice (giving room, settling a slide, holding the line). */
export const NO_CHECK = { behind: 1.6 }

/** Lift-only driving (see `LIFT_PLAN`): asphalt on the next vehicle model. */
export function liftOnly(w: World): boolean {
  return w.model === 'next' && !w.track.dirt
}

function rlIdx(rl: RaceLine, w: World, s: number): [number, number, number] {
  const n = rl.lat.length, x = mod(s, w.track.P), i = Math.floor(x) % n
  return [i, (i + 1) % n, x - Math.floor(x)]
}
/** The car's racing line here: its own telemetry line, or the field's shared line. */
export function lineOf(w: World, c: SimCar, s: number): number {
  const rl = c.rl
  if (!rl || !aiConsts(w).RAIL) return aiLine(w, s)
  const [i, j, f] = rlIdx(rl, w, s)
  return lerp(rl.lat[i], rl.lat[j], f)
}
function rlDrift(w: World, c: SimCar, s: number, v: number): number {
  return ((lineOf(w, c, s + 2) - lineOf(w, c, s - 2)) / 4) * Math.max(0, v)
}

/** The speed a car on a telemetry line aims for here (see `RL_SPEED`). */
export function rlSpeed(w: World, c: SimCar, muP: number, decel: number): number {
  const rl = c.rl as RaceLine, T = w.track, { AI_CORNER } = aiConsts(w, c), v = Math.max(0, c.vf), sk = c.lineSkill ?? 1
  if (liftOnly(w)) decel = LIFT_PLAN.decel
  const reach = Math.min(RL_SPEED.reach, (v * v) / (2 * decel) + 8), lead = v * RL_SPEED.lead, lk = c.lineK ?? 1, cornerSk = rl.v ? Math.max(1, sk) : Math.min(1, sk)
  let best = Infinity
  for (let d = 0; d <= reach; d += 2) {
    const s = c.tp.s + d, [i] = rlIdx(rl, w, s)
    let lim = Math.sqrt(T.aMaxAt(s, rl.lat[i], muP) * rl.r[i]) * AI_CORNER * lk * cornerSk * (rl.v && rl.source === 'player' ? RL_SPEED.recorded : LIFT_PLAN.corner)
    if (rl.v) {
      const j = rlIdx(rl, w, s + lead)[0]
      let p = rl.v[j] * sk * rl.k
      if (rl.thr && rl.thr[j] > RL_GAS.thr) p = Math.max(p, rl.v[rlIdx(rl, w, s + v * RL_GAS.lead)[0]] * sk * rl.k) * (1 + RL_GAS.slack)
      lim = Math.min(lim, p)
    }
    best = Math.min(best, Math.sqrt(lim * lim + 2 * decel * Math.max(0, d - 4)))
  }
  return best
}

/** The nearest car in the strip the car is about to drive (see `CONE`), and its distance ahead (m, centre to centre). */
function pathAhead(w: World, c: SimCar, v: number, decel: number): [SimCar | null, number] {
  const T = w.track, { AI_TOUCH, CAR_LEN, LINE_LO, AI_LINE_MAX } = aiConsts(w, c), s = c.tp.s, range = clamp((v * v) / (2 * decel) + v * CONE.react, CONE.min, CONE.max)
  const off = c.relLane ?? c.tp.lat - lineOf(w, c, s)
  let best: SimCar | null = null, bd = 1e9
  for (const o of w.cars.values()) {
    if (o === c || !o.vis || o.isPace) continue
    const ds = mod(o.tp.s - s, T.P)
    if (ds < 0.5 || ds > range || ds >= bd) continue
    const mine = clamp(lineOf(w, c, s + ds) + off, LINE_LO, AI_LINE_MAX), here = lerp(c.tp.lat, mine, clamp(ds / 12, 0, 1))
    if (Math.abs(o.tp.lat - here) < (ds > CAR_LEN * CONE.nose ? AI_TOUCH * CONE.width + CONE.side + ds * CONE.grow : AI_TOUCH * 0.9)) {
      best = o
      bd = ds
    }
  }
  return [best, bd]
}

/** The car's lane is pushed away from a car it is about to rub (see `SEPARATION`): metres, + toward the wall. */
function separation(w: World, c: SimCar): number {
  const { AI_TOUCH, CAR_LEN } = aiConsts(w, c), R = AI_TOUCH * SEPARATION.radius
  let push = 0
  for (const o of w.cars.values()) {
    if (o === c || !o.vis || o.isPace) continue
    const ds = sgnDs(w, o.tp.s, c.tp.s)
    if (Math.abs(ds) > CAR_LEN * SEPARATION.len) continue
    const dl = c.tp.lat - o.tp.lat, a = Math.abs(dl)
    if (a >= R) continue
    push += (a > 0.05 ? Math.sign(dl) : String(c.id) < String(o.id) ? -1 : 1) * (R - a) * SEPARATION.k
  }
  return clamp(push, -SEPARATION.max, SEPARATION.max)
}

/** A car close behind in this car's lane: its lifts by choice would be brake checks. */
function tailgated(w: World, c: SimCar): boolean {
  const { AI_GAP, CAR_LEN } = aiConsts(w, c)
  for (const o of w.cars.values()) {
    if (o === c || !o.vis || o.isPace) continue
    const ds = sgnDs(w, c.tp.s, o.tp.s)
    if (ds > 0 && ds < CAR_LEN * NO_CHECK.behind && Math.abs(o.tp.lat - c.tp.lat) < AI_GAP) return true
  }
  return false
}

/** Backing out of a wall or a wreck: reverse, steering so the nose swings back toward the track ahead (and off the wall, or toward the lane around a wreck). */
function recoverCtl(w: World, c: SimCar): Controls {
  const T = w.track, tc = T.center(c.tp.s), side = (c.evadeT || 0) > 0 && Math.abs(c.evadeLane - c.tp.lat) > 0.5 ? Math.sign(c.evadeLane - c.tp.lat) * 0.45 : c.tp.lat > 0 ? -0.45 : c.tp.lat < -T.HW + 1.5 ? 0.3 : 0
  const hx = tc.tx + tc.nx * side, hz = tc.tz + tc.nz * side, err = wrapA(Math.atan2(hx, hz) - c.h)
  return { thr: false, brk: true, steer: clamp(-err * 2, -1, 1) }
}

export function aiCtl(w: World, c: SimCar, dt: number): Controls {
  const CFG = w.cfg, T = w.track, race = w.race, DIRT = T.dirt, P = T.P, R = T.R, T1 = T.T1, T2 = T.T2, TURN = T.TURN, HW = T.HW
  const { AI_GAP, AI_TOUCH, AI_CORNER, CAR_LEN, AI_LINE_MAX, AI_SHIFT, SIDE_SHIFT, LINE_LO, LINE_HI, RAIL } = aiConsts(w, c)
  const s = c.tp.s, v = c.vf, ph = race.ph
  let lane: number, target: number
  if (c.isPace) {
    lane = c.pitting ? -HW - 3.5 : -1.6
    target = c.pitting ? 32 : ph === 'pace' && race.formP != null ? formSpeed(w, c) : ph === 'pace' ? CFG.paceSpeed * paceLap(w) + 0.3 : CFG.cautionSpeed - 1
  } else {
    const slow = ph === 'pace' || ph === 'caution' || c.fin
    c.laneT -= dt
    c.bumpCD = Math.max(0, (c.bumpCD || 0) - dt)
    c.bumpT = Math.max(0, (c.bumpT || 0) - dt)
    c.looseT = Math.max(0, (c.looseT || 0) - dt)
    c.evadeT = Math.max(0, (c.evadeT || 0) - dt)
    const rl = RAIL && c.rl ? c.rl : null, formRail = ph === 'pace' && race.formP != null && paceOnLine(w)
    const gl = lineOf(w, c, s), onLine = (o: number) => clamp(o, LINE_LO, LINE_HI)
    c.startHoldT = Math.max(0, (c.startHoldT || 0) - dt)
    const cur = slow ? (formRail && !c.fin ? formLane(w, c, s) : c.fileLane) : c.startHoldT > 0 ? startLane(w, c, aiLine(w, s)) : onLine(gl + passAt(w, c, gl))
    let ahead: SimCar | null = null, aheadD = 1e9, haz: SimCar | null = null, hazD = 1e9
    for (const o of w.cars.values()) {
      if (o === c || !o.vis) continue
      const ds = mod(o.tp.s - s, P)
      if (ds > 90) continue
      const dl = slow ? Math.abs(o.tp.lat - cur) : Math.min(Math.abs(o.tp.lat - cur), Math.abs(o.tp.lat - c.tp.lat))
      const near = formRail ? (o.fileLane === c.fileLane && o.gridRow != null) || dl < AI_TOUCH * 0.8 : RAIL && !slow ? dl < (ds > CAR_LEN * CONE.nose ? (rl ? AI_TOUCH + CONE.side : AI_GAP) : AI_TOUCH * 0.9) : dl < AI_GAP
      if (ds < 45 && near && ds < aheadD) {
        aheadD = ds
        ahead = o
      }
      if (!slow && ds > 1 && ds < 85 && ds < hazD && isHazard(w, o, v)) {
        hazD = ds
        haz = o
      }
    }
    const [pa, pd] = rl && !slow ? pathAhead(w, c, v, c.aiDecel || CFG.aiDecel) : [null, 1e9]
    const gap = ahead ? aheadD - CAR_LEN : 1e9
    if (c.lapHold && ahead && gap < 12) c.heldLap = (c.heldLap || 0) + dt
    const next = w.model === 'next', inT1 = s >= T1 && s < T1 + TURN, inT2 = s >= T2, into = inT1 ? (s - T1) / TURN : inT2 ? (s - T2) / TURN : -1
    const bumpZone = !next || into < 0 || into > 0.6
    if (!slow) {
      const held = !!ahead && !ahead.isPace && gap < 10 && ahead.vf < v + 1.5 && !isHazard(w, ahead, v)
      c.heldT = held ? (c.heldT || 0) + dt : Math.max(0, (c.heldT || 0) - dt * 2)
      if (held && ahead && bumpZone && !c.bumpT && !c.bumpCD && c.heldT > lerp(7, 2.5, c.aggr ?? 0.5)) {
        c.bumpT = 1.8
        c.bumpOn = ahead.id
        c.bumpCD = 9 + w.rand() * 5
        c.heldT = 0
      }
      if (c.laneT <= 0) {
        const calm = next && !DIRT
        const closingOn = ahead ? v - ahead.vf : 0, early = !!rl && !(into >= 0 && into < 0.6) && !!ahead && !ahead.isPace && closingOn > OVERTAKE.closing && aheadD < CAR_LEN + closingOn * OVERTAKE.look && !isHazard(w, ahead, v)
        if (c.passOff === 0 && ahead && ((aheadD < (calm ? Math.min(c.passD || 20, CAR_LEN * NEXT_PASS.near) : c.passD || 20) && ahead.vf < v + 1 && (!calm || c.heldT > NEXT_PASS.held)) || early)) {
          const pl = passLane(w, c, ahead, gl)
          if (pl != null) {
            c.passOff = pl - gl
            c.passFrac = c.passOff > 0 ? Math.min(1, c.passOff / Math.max(0.5, LINE_HI - gl)) : -Math.min(1, -c.passOff / Math.max(0.5, gl - LINE_LO))
            c.laneT = calm ? Math.max(NEXT_PASS.stay, c.laneCD || 3) : c.laneCD || 3
          } else c.laneT = calm ? 1 : 0.35
        } else if (c.passOff !== 0 && laneClear(w, c, onLine(gl)) && (!ahead || aheadD > 25)) {
          c.passOff = 0
          c.laneT = calm ? NEXT_PASS.back : (c.laneCD || 3) * 0.66
        }
      }
    }
    lane = slow ? c.fileLane : onLine((RAIL ? aiLine(w, T1 + TURN / 2) : T.GROOVE_LOW) + c.passOff)
    const mu = CFG.aiGrip * (c.gripB || 1) * Math.max(0.8, 1 - 0.0012 * (c.dmg.l + c.dmg.rt))
    const muP = CFG.grip * (c.gripB || 1) * Math.max(0.8, 1 - 0.0012 * (c.dmg.l + c.dmg.rt) - 0.0006 * (c.dmg.f + c.dmg.r))
    const laneNow = lane
    const vAt = (b: number) => {
      const t = Math.tan(b), lim = Math.sqrt(((CFG.g * (muP + t)) / Math.max(0.05, 1 - muP * t)) * (R + laneNow)) * AI_CORNER
      return Math.min(lim, Math.sqrt(((CFG.g * (mu + t)) / (1 - mu * t)) * (R + laneNow)) * 0.95 * c.skill * aiCornerK(c))
    }
    const M = next && c.learn ? c.learn.m : null
    const vE = vAt(T.bankAt(T1)) * (M ? M.en : 1), vM = vAt((CFG.turnBank * Math.PI) / 180) * (M ? M.md : 1)
    if (inT1 || inT2) {
      target = into < 0.2 ? lerp(vE, vM, into / 0.2) : into > (M ? M.pk : 0.55) ? vM * (1 + 0.04 * (M ? M.ex : 1)) : vM
    } else {
      const dT = (s < T1 ? T1 : T2) - s
      target = Math.sqrt(vE * vE + 2 * (liftOnly(w) ? LIFT_PLAN.decel : (c.aiDecel || CFG.aiDecel) * (M ? M.bk : 1)) * Math.max(0, dT - 6))
    }
    if (rl && (!slow || launching(w))) target = rlSpeed(w, c, muP, (c.aiDecel || CFG.aiDecel) * Math.max(1, c.lineSkill ?? 1))
    else if (RAIL && !slow) target = Math.min(target, lineSpeed(w, c, mu, muP, M ? M.md : 1, liftOnly(w) ? LIFT_PLAN.decel : (c.aiDecel || CFG.aiDecel) * (M ? M.bk : 1)))
    if (ph === 'pace' && race.formP != null && !c.fin && !launching(w)) target = Math.min(target, formSpeed(w, c))
    let hazFits = false, boxed = false
    if (haz) {
      const vl = latVel(w, haz), tArr = hazD / Math.max(4, v - speedOf(haz) * 0.5), pl = clamp(haz.tp.lat + vl * Math.min(1.2, tArr), -HW, HW)
      const roomLo = pl - AI_GAP - 0.5 - T.LINE_MIN, roomHi = T.LINE_MAX - (pl + AI_GAP + 0.5)
      const goLow = roomLo >= 0 && (roomHi < 0 || (c.tp.lat < pl ? roomLo > -1 : roomLo > roomHi + 2))
      const el = clamp(goLow ? pl - AI_GAP - 0.6 : pl + AI_GAP + 0.6, T.LINE_MIN, T.LINE_MAX), fits = Math.abs(el - pl) >= AI_GAP
      c.evadeLane = el
      c.evadeT = 0.5
      hazFits = fits
      if (!fits) target = Math.min(target, speedOf(haz) + hazD * 0.3)
      else if (hazD < 35) target = Math.min(target, next && !DIRT ? Math.max(AROUND.roll, v * 0.985) : v * 0.985)
    }
    const around = (o: SimCar | null) => !!o && next && !DIRT && hazFits && isHazard(w, o, v) && Math.abs(o.tp.lat - c.evadeLane) >= AI_GAP
    if (pa && pa !== ahead && !(ahead && aheadD <= pd) && !around(pa)) {
      // A slower car in the strip this car is about to drive, that the lane check missed: match its speed in time
      // (no pass is started on it, the pass logic works from the lane check).
      const pg = pd - CAR_LEN, safe = 1.6 + Math.max(0, v) * 0.1
      target = Math.min(target, pa.vf + Math.sqrt(2 * 5 * Math.max(0, pg - safe)))
    }
    if (ahead && around(ahead)) {
      // A wreck or a stopped car ahead with room beside it: keep rolling and steer around it instead of parking behind it.
      const need = Math.max(0, AI_TOUCH + AROUND.side - Math.abs(c.tp.lat - ahead.tp.lat)), free = gap - AROUND.room - need * AROUND.run
      target = Math.min(target, free > 0 ? Math.max(AROUND.crawl, speedOf(ahead) + Math.sqrt(2 * 5 * free)) : need > 0 ? 0 : AROUND.crawl)
      boxed = free <= 0 && need > 0
    } else if (ahead) {
      const bumping = c.bumpT > 0 && ahead.id === c.bumpOn && !slow
      const safe = ph === 'pace' && !(rl && launching(w)) ? 2.5 : slow && !(rl && launching(w)) ? 7 : bumping ? 0 : (DIRT ? 2.6 : 1.6) + Math.max(0, v) * (DIRT ? 0.14 : 0.1), cl = Math.max(0, v - ahead.vf)
      if (!bumping) target = Math.min(target, ahead.vf + Math.sqrt(2 * 5 * Math.max(0, gap - safe)))
      if (gap < safe) target = Math.min(target, ahead.vf - (safe - gap) * 0.6)
      else if (!bumping && gap < safe + (cl * cl) / 10) target = Math.min(target, ahead.vf + (gap - safe) * 0.5)
      if (bumping) {
        target = Math.min(target, ahead.vf + (next ? (bumpZone ? 1.0 : 0.4) : 1.6))
        if (gap < 0.5) {
          c.bumpT = Math.min(c.bumpT, 0.35)
          c.laneT = 0
        }
      }
    }
    const tail = RAIL && !slow && tailgated(w, c)
    if (c.looseT > 0 && !tail) target *= 0.95
    if (next && c.hitGripT > 0) target *= 1 - c.hitGripR * 0.35
    {
      const room = HW - (RAIL && (!slow || formRail) ? 1 : 1.3) * CFG.carScale * (c.fw || 1) - c.tp.lat
      const drift = latVel(w, c) - (rl && !slow ? rlDrift(w, c, s, v) : RAIL && !slow ? lineDrift(w, s, v) : formRail ? ((formLane(w, c, s + 2) - formLane(w, c, s - 2)) / 4) * Math.max(0, v) : 0)
      if (drift > 0 && room < drift * (DIRT ? 0.7 : RAIL && (!slow || formRail) ? 1.4 : 0.9)) target = Math.min(target, v - (DIRT ? 0.8 : 0.6))
    }
    if (c.lapHold && !slow && (c.lapAhead || 0) > HOLD_GOV.slack) target = Math.min(target, v * (1 - Math.min(HOLD_GOV.max, ((c.lapAhead as number) - HOLD_GOV.slack) * HOLD_GOV.k)))
    const cap = capFor(w, c)
    if (cap) target = Math.min(target, cap - 0.3)
    const tc = T.center(s), mis = Math.abs(wrapA(Math.atan2(tc.tx, tc.tz) - c.h))
    if (next) {
      c.recoverT = Math.max(0, (c.recoverT || 0) - dt)
      if (!c.recoverT && (speedOf(c) < STUCK.speed || (mis > 1.3 && speedOf(c) < 6)) && ph !== 'pace' && (c.thr > 0 || boxed || mis > 1.3)) {
        c.stuckT += dt
        if (c.stuckT > STUCK.after) {
          c.stuckT = 0
          c.recoverN = (c.recoverN || 0) + 1
          if (c.recoverN > STUCK.tries) {
            resetCar(w, c)
            c.recoverN = 0
          } else c.recoverT = STUCK.reverse
        }
      } else if (!c.recoverT) {
        c.stuckT = 0
        if (speedOf(c) > 8) c.recoverN = 0
      }
    } else if (speedOf(c) < 1.5 || (mis > 1.3 && speedOf(c) < 6)) {
      c.stuckT += dt
      if (c.stuckT > 3) {
        resetCar(w, c)
        c.stuckT = 0
      }
    } else c.stuckT = 0
    c.aiTurn = (inT1 || inT2) && ph !== 'pace'
    const closing = ahead ? Math.max(0, v - ahead.vf) : 0, bumpingNow = !!ahead && c.bumpT > 0 && ahead.id === c.bumpOn
    c.brkTight = !!(haz && hazD < 35) || !!(ahead && gap < (DIRT ? 2.6 : 1.6) + Math.max(0, v) * 0.06) || (next && !liftOnly(w) && !!ahead && !bumpingNow && closing > 1.5 && gap < 2 + closing * 1.3)
    c.brkAt = ahead && gap < 14 ? 0.8 : 2.5
  }
  if (!c.isPace && (c.recoverT || 0) > 0) return recoverCtl(w, c)
  const rlOn = RAIL && !!c.rl && !c.isPace, formRail = !c.isPace && ph === 'pace' && race.formP != null && !c.fin && paceOnLine(w)
  const Ld = rlOn || formRail ? clamp(RL_LOOKAHEAD.base + Math.abs(v) * RL_LOOKAHEAD.perV, RL_LOOKAHEAD.min, RL_LOOKAHEAD.max) : 8 + Math.abs(v) * 0.45, tg = T.center(s + Ld)
  if (formRail) lane = clamp(formLane(w, c, s + Ld) + separation(w, c), LINE_LO, AI_LINE_MAX) - RAIL_HOLD.kd * (latVel(w, c) - ((formLane(w, c, s + 2) - formLane(w, c, s - 2)) / 4) * Math.max(0, v))
  if (!c.isPace && !(ph === 'pace' || ph === 'caution' || c.fin)) {
    const base = lineOf(w, c, s + Ld)
    lane = c.startHoldT > 0 ? startLane(w, c, aiLine(w, s + Ld)) : clamp(base + passAt(w, c, base), LINE_LO, AI_LINE_MAX)
    if (c.evadeT > 0) lane = c.evadeLane
    if (c.looseT > 0) lane = Math.min(AI_LINE_MAX, lane + 0.6)
    const want = lane, sb = sideBySide(w, c, lane), tail = rlOn && tailgated(w, c)
    lane = sb.lane
    if (!tail) target *= sb.lift
    if (c.relLane == null) c.relLane = c.tp.lat - base
    const rate = (c.evadeT > 0 ? 7 : sb.lane !== want ? SIDE_SHIFT : AI_SHIFT) * dt
    const move = lane - base - c.relLane
    if (w.model !== 'next' || DIRT || c.evadeT > 0 || Math.abs(move) > NEXT_PASS.dead) c.relLane += clamp(move, -rate, rate)
    lane = clamp(base + c.relLane, LINE_LO, AI_LINE_MAX)
    if (rlOn && c.evadeT <= 0) lane = clamp(lane + separation(w, c), LINE_LO, AI_LINE_MAX)
    if (RAIL && c.evadeT <= 0) {
      const over = c.tp.lat - clamp(lineOf(w, c, s) + c.relLane, LINE_LO, AI_LINE_MAX)
      if (c.aiTurn) c.lineK = clamp((c.lineK ?? 1) + (over > RAIL_HOLD.tol ? -RAIL_HOLD.down : RAIL_HOLD.up) * dt, RAIL_HOLD.min, 1)
      if (c.aiTurn && v > RAIL_HOLD.from && over > RAIL_HOLD.tol + 0.4 && !(tail && over < RAIL_HOLD.tol + 1.2)) target = Math.min(target, v * (1 - Math.min(0.03, (over - RAIL_HOLD.tol - 0.4) * RAIL_HOLD.lift)))
    }
  }
  if (!c.isPace && RAIL && !(ph === 'pace' || ph === 'caution' || c.fin)) {
    lane -= RAIL_HOLD.kd * (latVel(w, c) - (rlOn ? rlDrift(w, c, s, v) : lineDrift(w, s, v)))
  }
  const tx = tg.x + tg.nx * lane, tz = tg.z + tg.nz * lane
  const dx = tx - c.x, dz = tz - c.z, dist = Math.hypot(dx, dz) || 1, alpha = wrapA(Math.atan2(dx, dz) - c.h)
  const delta = Math.atan(((2 * Math.sin(alpha)) / dist) * CFG.wheelbase), sm = CFG.steerLow / (1 + Math.abs(v) * CFG.steerSpeed)
  const sliding = !c.isPace && (DIRT ? Math.abs(c.av) > 0.8 : Math.abs(c.av) > 0.32 || c.slip > 2.6)
  const steer = clamp(delta / sm - (sliding ? clamp(c.av * 0.6, -0.5, 0.5) : 0), -1, 1)
  if (c.learn && !c.learn.found && !c.isPace) {
    c.learn.wide += Math.abs(c.tp.lat - (lineOf(w, c, s) + passAt(w, c, lineOf(w, c, s)))) * dt
    if (sliding) c.learn.slide += dt
  }
  const brkAt = !c.isPace && c.aiTurn && !c.brkTight ? 5 : c.brkAt || 2.5
  // Holding the brake at a standstill is reverse on the next model: the AI only reverses in a stuck recovery (above).
  if (liftOnly(w) && !c.isPace) {
    const brk = v > 0.3 && !sliding && (v > target + LIFT_PLAN.over || (c.brkTight && v > target + LIFT_PLAN.tight))
    return { thr: !sliding && !brk && v < target - 0.2, brk, steer }
  }
  return { thr: !sliding && v < target - 0.2, brk: !sliding && v > target + brkAt && (w.model !== 'next' || v > 0.3), steer }
}

/**
 * Lap pacing: each AI car with a target lap time measures a rolling lap at the line and at half distance and
 * trims c.paceK, which scales its corner speed and power (and grip when it needs more). Green-flag laps only.
 */
const PACE_K: [number, number] = [0.82, 1.1]
/** The most pace trim a Hard car held to its lap window reaches; the dirt field needs more to reach the record laps there. */
export const HOLD_PACE_MAX = { asphalt: 1.1, dirt: 1.25 }

export function aiPace(w: World, c: SimCar, oldSp: number, nsp: number): void {
  const race = w.race, P = w.track.P
  if (!c.ai || !c.local || !c.lapTgt || c.isPace || (c.rl && w.model === 'next' && !w.track.dirt) || (c.learn && !c.learn.band && !c.lapHold)) return
  if (race.ph !== 'green' || c.fin) {
    c.paceCk = null
    c.holdT0 = null
    c.lapAhead = 0
    return
  }
  if (c.lapHold) holdLap(w, c, oldSp, nsp)
  const half = P / 2, hit: -1 | 0 | 1 = oldSp > P - 60 && nsp < 60 ? 0 : oldSp < half && nsp >= half && nsp - oldSp < 60 ? 1 : -1
  if (hit === -1) return
  const now = w.now()
  c.paceCk = c.paceCk || [null, null]
  const prev = c.paceCk[hit], held = c.heldLap || 0
  c.paceCk[hit] = now
  c.heldLap = 0
  if (prev == null || now - race.greenT < c.lapTgt * 1.2) return
  if (c.lapHold && held > HOLD_GOV.traffic * (now - prev)) return
  const lt = now - prev, err = clamp(lt / (c.lapTgt * (c.lapHold ? 1 - HOLD_GOV.reserve : 1)) - 1, -0.05, 0.05)
  c.paceK = clamp((c.paceK || 1) * (1 + 0.85 * err), PACE_K[0], c.lapHold ? (w.track.dirt ? HOLD_PACE_MAX.dirt : HOLD_PACE_MAX.asphalt) : PACE_K[1])
  aiPaceApply(c)
}

/**
 * The held car's lap governor (Hard with record laps): it times its own lap every `HOLD_SPLIT` m, keeps the shape of
 * its laps as shares of the lap time, and from that knows where on the lap it should be for its lap target. `aiPace`
 * trims it `HOLD_GOV.reserve` quicker than the target, so it has speed in hand after traffic, and `aiCtl` lifts while
 * it runs more than `HOLD_GOV.slack` s ahead of where its target lap would be, so its clean laps don't come in early.
 */
export const HOLD_SPLIT = 8
export const HOLD_GOV = { reserve: 0.012, slack: 0.02, k: 0.5, max: 0.04, traffic: 0.15 }

function holdLap(w: World, c: SimCar, oldSp: number, nsp: number): void {
  const P = w.track.P, n = Math.ceil(P / HOLD_SPLIT), now = w.now()
  if (!c.lapCur || c.lapCur.length !== n) c.lapCur = new Float32Array(n).fill(-1)
  const cur = c.lapCur
  if (oldSp > P - 60 && nsp < 60) {
    if (c.holdT0 != null) {
      const lt = now - c.holdT0
      if (lt > c.lapTgt * 0.85 && lt < c.lapTgt * 1.25 && cur.every((x) => x >= 0)) {
        const prev = c.lapProf
        c.lapProf = new Float32Array(n)
        for (let i = 0; i < n; i++) c.lapProf[i] = prev ? (prev[i] + cur[i] / lt) / 2 : cur[i] / lt
      }
    }
    cur.fill(-1)
    cur[0] = 0
    c.holdT0 = now
    c.lapAhead = 0
    return
  }
  if (c.holdT0 == null) return
  const b = Math.min(n - 1, Math.floor(nsp / HOLD_SPLIT))
  if (b !== Math.min(n - 1, Math.floor(oldSp / HOLD_SPLIT))) cur[b] = now - c.holdT0
  c.lapAhead = c.lapProf ? c.lapTgt * c.lapProf[b] - (now - c.holdT0) : 0
}

/** Slowing to a target comes mostly out of the straights (power), so the AI keeps its corner speed. */
export function aiCornerK(c: SimCar): number {
  const k = c.paceK || 1
  return k >= 1 ? k : 1 - (1 - k) * 0.35
}

export function aiPaceApply(c: SimCar): void {
  const k = c.paceK || 1
  c.powB = (c.powB0 || 1) * (k >= 1 ? 1 + (k - 1) * 1.2 : Math.max(0.7, 1 + (k - 1) * 2.2))
  c.gripB = (c.gripB0 || 1) * (k > 1 ? 1 + (k - 1) * 0.7 : 1)
}
