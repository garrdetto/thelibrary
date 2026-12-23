/**
 * How deer and bear move, renderer-free. Each foot follows a path over the ground (planted and carried back under the body at walking
 * speed, then swung forward), and the leg above it is solved to reach the foot, so hooves never slide. The body, neck, tail and ears ride
 * on top from a few eased controls. Angles are radians about x (positive turns a hanging leg back and a raised neck down), y and z;
 * lengths are the model's own metres, before its scale.
 */

export interface AnimalJoint {
  name: string
  parent: number
  /** Offset from the parent joint: x right, y up, z forward. */
  rest: readonly [number, number, number]
}

export type LegName = 'FL' | 'FR' | 'BL' | 'BR'
export const LEGS: readonly LegName[] = ['FL', 'FR', 'BL', 'BR']

interface GaitStyle {
  /** When in the cycle each foot lands. */
  land: Record<LegName, number>
  /** Share of the cycle a foot is on the ground. */
  duty: number
  /** Cycles a second: at rest, and added per m/s. */
  pace: readonly [number, number]
  /** Height a foot is carried at. */
  lift: number
  /** How far the body leaves the ground, nods, and bends through the back. */
  leap: number
  nod: number
  flex: number
}

export interface AnimalStyle {
  walk: GaitStyle
  trot: GaitStyle
  run: GaitStyle
  /** Speeds where walk gives way to trot, and trot to run. */
  shift: readonly [readonly [number, number], readonly [number, number]]
  /** Longest a foot may travel under the body. */
  reach: number
  /** Neck, neck, head turned down while walking, running and feeding, with the body's own pitch and drop for feeding. */
  carry: { walk: readonly [number, number, number]; run: readonly [number, number, number]; feed: readonly [number, number, number]; feedPitch: number; feedDrop: number }
  /** Tail joints turned up in flight. */
  flag: readonly [number, number]
}

const LATERAL: Record<LegName, number> = { BL: 0, FL: 0.25, BR: 0.5, FR: 0.75 }
const DIAGONAL: Record<LegName, number> = { BL: 0, FR: 0.02, BR: 0.5, FL: 0.52 }

export const ANIMAL_STYLES: Record<'deer' | 'bear', AnimalStyle> = {
  deer: {
    walk: { land: LATERAL, duty: 0.64, pace: [0.55, 0.42], lift: 0.1, leap: 0.012, nod: 0.012, flex: 0.02 },
    trot: { land: DIAGONAL, duty: 0.42, pace: [1.25, 0.2], lift: 0.2, leap: 0.05, nod: 0.02, flex: 0.03 },
    run: { land: { BL: 0, BR: 0.05, FL: 0.44, FR: 0.5 }, duty: 0.2, pace: [1.75, 0.045], lift: 0.3, leap: 0.36, nod: 0.2, flex: 0.2 },
    shift: [[1.5, 2.6], [5.4, 7.2]],
    reach: 1.1,
    carry: { walk: [0.34, 0.12, -0.32], run: [0.3, 0.1, -0.28], feed: [1.35, 0.72, -0.72], feedPitch: 0.17, feedDrop: 0.07 },
    flag: [1.35, 1.05],
  },
  bear: {
    walk: { land: LATERAL, duty: 0.66, pace: [0.45, 0.45], lift: 0.08, leap: 0.012, nod: 0.02, flex: 0.03 },
    trot: { land: DIAGONAL, duty: 0.48, pace: [1.2, 0.22], lift: 0.12, leap: 0.03, nod: 0.03, flex: 0.05 },
    run: { land: { BL: 0, BR: 0.1, FL: 0.44, FR: 0.55 }, duty: 0.3, pace: [1.5, 0.09], lift: 0.18, leap: 0.11, nod: 0.13, flex: 0.24 },
    shift: [[1.6, 2.6], [3.6, 5]],
    reach: 0.8,
    carry: { walk: [0.12, 0.1, 0.02], run: [0.05, 0.05, -0.05], feed: [0.55, 0.35, 0.12], feedPitch: 0.1, feedDrop: 0.03 },
    flag: [0, 0],
  },
}

const TAU = Math.PI * 2
const clamp = (v: number, lo: number, hi: number): number => Math.max(lo, Math.min(hi, v))
const smooth = (v: number): number => { const t = clamp(v, 0, 1); return t * t * (3 - 2 * t) }
const frac = (v: number): number => v - Math.floor(v)
const mix = (a: number, b: number, t: number): number => a + (b - a) * t

/** Where a foot is in its cycle, relative to its home under the shoulder or hip. */
export interface FootStep { forward: number; up: number; /** Hoof tipped: positive is heel up. */ tip: number; swing: number }

/** `phase` 0..1 with the foot landing at 0; `travel` is how far the body passes over it while it is down. */
export function footStep(phase: number, duty: number, travel: number, lift: number, out: FootStep): FootStep {
  if (phase < duty) {
    const u = phase / duty
    out.forward = travel * (0.5 - u)
    out.up = 0
    out.tip = 0.55 * smooth((u - 0.72) / 0.28)
    out.swing = 0
    return out
  }
  const u = (phase - duty) / (1 - duty)
  // Leaves and meets the ground at the ground's own speed, so it neither jerks nor scuffs.
  const slope = -travel * (1 - duty) / duty
  const u2 = u * u, u3 = u2 * u
  out.forward = (2 * u3 - 3 * u2 + 1) * (-travel / 2) + (u3 - 2 * u2 + u) * slope + (-2 * u3 + 3 * u2) * (travel / 2) + (u3 - u2) * slope
  out.up = lift * Math.sin(Math.PI * Math.pow(u, 0.85)) ** 1.25
  out.tip = u < 0.35 ? mix(0.55, 1.05, smooth(u / 0.35)) : mix(1.05, 0, smooth((u - 0.35) / 0.55))
  out.swing = Math.sin(Math.PI * u)
  return out
}

/** Cycles a second at `speed`, quick enough that no foot has to travel farther than `reach`. */
export const cadence = (g: GaitStyle, speed: number, reach: number): number => Math.max(g.pace[0] + g.pace[1] * speed, (speed * g.duty) / reach)

interface Leg {
  name: LegName
  front: boolean
  /** Joint indexes from the top of the solved chain down to the hoof. */
  chain: readonly [number, number, number, number]
  /** The shoulder blade, for front legs. */
  blade: number
  /** Bones between the chain's joints, and from the hoof joint to its toe: (up, forward). */
  bones: readonly (readonly [number, number])[]
  home: readonly [number, number]
  own: readonly [number, number]
  /** How far each lower joint folds per unit of fold, planted and swinging. */
  fold: { plant: readonly [number, number]; swing: readonly [number, number] }
}

export interface AnimalControls {
  speed: number
  /** Radians a second it is turning. */
  turn: number
  feeding: boolean
  alert: boolean
  fleeing: boolean
  mounted: boolean
  /** Seconds since it went down, or -1. */
  down: number
  /** The side it lies on: 1 its right, -1 its left. */
  side: number
  /** Head turned to the side. */
  look: number
  /** 0..1: a front hoof raised to stamp. */
  stamp: number
  /** Ground under each foot above the plane the animal stands on. */
  ground: Float32Array | null
}

export const MOUNT_REAR = -0.62

export class AnimalMotion {
  /** x, y, z turns per joint. */
  readonly turns: Float32Array
  /** The body joint's shift up and forward. */
  up = 0
  forward = 0
  phase: number
  private readonly at = new Map<string, number>()
  private readonly legs: Leg[]
  private readonly step: FootStep = { forward: 0, up: 0, tip: 0, swing: 0 }
  private readonly spot = [0, 0, 0]
  private moving = 0
  private pitch = 0
  private drop = 0
  private limp = 0
  private rear = 0
  private clock: number

  constructor(private readonly joints: readonly AnimalJoint[], tips: Record<string, readonly [number, number, number]>, private readonly style: AnimalStyle, seed = 0) {
    this.turns = new Float32Array(joints.length * 3)
    joints.forEach((j, i) => this.at.set(j.name, i))
    this.phase = frac(seed * 0.618)
    this.clock = seed * 7.3
    const place = joints.map(() => [0, 0, 0])
    joints.forEach((j, i) => { for (let k = 0; k < 3; k++) place[i][k] = j.rest[k] + (j.parent < 0 ? 0 : place[j.parent][k]) })
    const names = { F: ['upper', 'fore', 'cannon', 'hoof'], B: ['thigh', 'shin', 'hock', 'toe'] }
    this.legs = LEGS.map((name): Leg => {
      const front = name[0] === 'F'
      const own = (part: string, side = name[1]) => this.at.get(part + name[0] + side)!
      const chain = (front ? names.F : names.B).map((part) => own(part)) as unknown as Leg['chain']
      const foot = place[chain[3]], other = place[own(front ? 'hoof' : 'toe', name[1] === 'L' ? 'R' : 'L')]
      const tip = tips[joints[chain[3]].name]
      const bones = [1, 2, 3].map((k): [number, number] => [joints[chain[k]].rest[1], joints[chain[k]].rest[2]])
      bones.push([tip[1] - foot[1], tip[2] - foot[2]])
      return {
        name, front, chain, blade: front ? own('scapula') : -1, bones, own: [foot[1], foot[2]], home: [(foot[1] + other[1]) / 2, (foot[2] + other[2]) / 2],
        fold: front ? { plant: [-0.55, 0.28], swing: [-0.95, 1.35] } : { plant: [0.85, -0.95], swing: [1, -1.05] },
      }
    })
  }

  private set(name: string, x: number, y = 0, z = 0): void {
    const i = this.at.get(name)
    if (i === undefined) return
    this.turns[i * 3] = x; this.turns[i * 3 + 1] = y; this.turns[i * 3 + 2] = z
  }

  private ease(name: string, x: number, y: number, z: number, k: number): void {
    const i = this.at.get(name)
    if (i === undefined) return
    const t = this.turns
    t[i * 3] += (x - t[i * 3]) * k; t[i * 3 + 1] += (y - t[i * 3 + 1]) * k; t[i * 3 + 2] += (z - t[i * 3 + 2]) * k
  }

  /** A joint's place (up, forward) and the turn it has inherited, following the spine's own turns: writes `spot`. */
  private follow(joint: number): number[] {
    const { joints, turns, spot } = this
    const j = joints[joint]
    if (j.parent < 0) {
      spot[0] = j.rest[1] + this.up; spot[1] = j.rest[2] + this.forward; spot[2] = 0
      return spot
    }
    this.follow(j.parent)
    const a = spot[2] + turns[j.parent * 3], c = Math.cos(a), s = Math.sin(a)
    spot[0] += j.rest[1] * c - j.rest[2] * s
    spot[1] += j.rest[1] * s + j.rest[2] * c
    spot[2] = a
    return spot
  }

  /** Where the leg's hoof joint has ended up, for tests and for shadows. */
  foot(name: LegName): [number, number] {
    const [up, forward] = this.follow(this.legs.find((l) => l.name === name)!.chain[3])
    return [up, forward]
  }

  /** Solves one leg so its hoof joint reaches (up, forward), folding the lower joints until the length fits, then aiming the top one. */
  private solve(leg: Leg, up: number, forward: number, tip: number, swing: number): void {
    const { turns } = this
    if (leg.blade >= 0) turns[leg.blade * 3] = clamp((leg.home[1] - forward) * 0.32, -0.3, 0.26)
    const [topUp, topForward, held] = this.follow(leg.chain[0])
    const wantUp = up - topUp, wantForward = forward - topForward
    const want = Math.hypot(wantUp, wantForward)
    const k2 = mix(leg.fold.plant[0], leg.fold.swing[0], swing), k3 = mix(leg.fold.plant[1], leg.fold.swing[1], swing)
    const [b1, b2, b3] = leg.bones
    let endUp = 0, endForward = 0
    const end = (fold: number): number => {
      const a = k2 * fold, b = a + k3 * fold
      endUp = b1[0] + b2[0] * Math.cos(a) - b2[1] * Math.sin(a) + b3[0] * Math.cos(b) - b3[1] * Math.sin(b)
      endForward = b1[1] + b2[0] * Math.sin(a) + b2[1] * Math.cos(a) + b3[0] * Math.sin(b) + b3[1] * Math.cos(b)
      return Math.hypot(endUp, endForward)
    }
    let lo = -0.6, hi = 1.9
    for (let i = 0; i < 15; i++) {
      const fold = (lo + hi) / 2
      if (end(fold) > want) lo = fold
      else hi = fold
    }
    const fold = (lo + hi) / 2
    end(fold)
    const aim = Math.atan2(wantForward, wantUp) - Math.atan2(endForward, endUp)
    const turned = Math.atan2(Math.sin(aim), Math.cos(aim))
    turns[leg.chain[0] * 3] = turned - held
    turns[leg.chain[1] * 3] = k2 * fold
    turns[leg.chain[2] * 3] = k3 * fold
    turns[leg.chain[3] * 3] = clamp(tip - turned - (k2 + k3) * fold, -1.1, 1.3)
  }

  update(dt: number, c: AnimalControls): void {
    const { style } = this
    this.clock += dt
    const calm = Math.min(1, dt * 2.6), quick = Math.min(1, dt * 7)
    const down = c.down >= 0
    const speed = down || c.mounted ? 0 : c.speed
    const trot = smooth((speed - style.shift[0][0]) / (style.shift[0][1] - style.shift[0][0]))
    const run = smooth((speed - style.shift[1][0]) / (style.shift[1][1] - style.shift[1][0]))
    const share = [(1 - trot) * (1 - run), trot * (1 - run), run]
    const styles = [style.walk, style.trot, style.run]
    let rate = 0
    for (let i = 0; i < 3; i++) rate += share[i] * cadence(styles[i], speed, style.reach)
    this.moving += (clamp(speed / 0.4, 0, 1) - this.moving) * Math.min(1, dt * 9)
    this.phase = frac(this.phase + dt * rate * clamp(speed / 0.25, 0, 1))
    const { phase, moving } = this
    const wave = Math.sin(TAU * phase), twice = Math.sin(2 * TAU * phase)
    let leap = 0, nod = 0, flex = 0
    for (let i = 0; i < 2; i++) {
      leap += share[i] * styles[i].leap * twice
      nod += share[i] * styles[i].nod * twice
      flex += share[i] * styles[i].flex * twice
    }
    if (share[2] > 0) {
      const g = style.run, off = g.duty * 0.55, landed = g.land.FL + g.duty * 0.35
      const long = phase > off && phase < landed ? Math.sin(Math.PI * (phase - off) / (landed - off)) : 0
      const from = g.land.FR + g.duty * 0.7
      const short = phase > from ? Math.sin(Math.PI * (phase - from) / (1 - from)) : 0
      leap += share[2] * (g.leap * (long + 0.32 * short) - 0.05)
      nod -= share[2] * g.nod * Math.cos(TAU * (phase - g.duty * 0.7))
      flex += share[2] * g.flex * Math.cos(TAU * (phase - 0.84))
    }
    const feed = c.feeding && !down ? 1 : 0
    this.rear += ((c.mounted ? 1 : 0) - this.rear) * Math.min(1, dt * 4)
    this.pitch += (feed * style.carry.feedPitch - this.pitch) * calm
    this.drop += (feed * style.carry.feedDrop + run * 0.05 - this.drop) * calm
    const breath = Math.sin(this.clock * (speed > 3 ? 5 : 1.7)) * 0.006
    const pitch = this.pitch + nod * moving + MOUNT_REAR * this.rear
    const bend = clamp(c.turn * 0.1, -0.22, 0.22)
    this.up = leap * moving - this.drop
    this.forward = 0
    this.set('body', pitch, 0, wave * 0.018 * moving * (1 - run))
    this.set('loin', -flex * 0.6 * moving, -bend * 0.5, 0)
    this.set('pelvis', -flex * moving, -bend * 0.5, -wave * 0.03 * moving * (1 - run))
    this.set('chest', flex * 0.7 * moving + breath, bend, 0)
    if (this.rear > 0.01) {
      // He rears about his own hips, which stay where they were.
      const [hipUp, hipForward] = this.follow(this.at.get('thighBL')!)
      const parent = this.joints[this.at.get('thighBL')!]
      let restUp = parent.rest[1], restForward = parent.rest[2]
      for (let p = parent.parent; p >= 0; p = this.joints[p].parent) { restUp += this.joints[p].rest[1]; restForward += this.joints[p].rest[2] }
      this.up += (restUp - hipUp) * this.rear
      this.forward += (restForward - hipForward) * this.rear
    }
    this.neck(c, speed, run, moving, feed, pitch, calm, quick, down)
    this.limp += ((down ? 1 : 0) - this.limp) * Math.min(1, dt * 5)
    for (let i = 0; i < 4; i++) {
      const leg = this.legs[i]
      let up = 0, forward = 0, tip = 0, swing = 0
      if (moving > 0.001) for (let k = 0; k < 3; k++) {
        if (share[k] < 0.001) continue
        const g = styles[k]
        const s = footStep(frac(phase - g.land[leg.name]), g.duty, speed * g.duty / Math.max(0.2, rate), g.lift, this.step)
        up += s.up * share[k]; forward += s.forward * share[k]; tip += s.tip * share[k]; swing += s.swing * share[k]
      }
      let atUp = mix(leg.own[0], leg.home[0] + up, moving), atForward = mix(leg.own[1], leg.home[1] + forward, moving)
      tip *= moving; swing *= moving
      if (c.ground) atUp += c.ground[i]
      if (feed && leg.front) atForward += (leg.name === 'FL' ? 0.12 : -0.05) * (this.pitch / style.carry.feedPitch)
      if (c.stamp > 0 && leg.name === 'FL') { atUp += 0.24 * c.stamp; atForward += 0.1 * c.stamp; tip += 0.7 * c.stamp; swing = Math.max(swing, c.stamp) }
      if (tip) {
        // The toe stays put while the heel comes up round it.
        const [toeUp, toeForward] = leg.bones[3], cs = Math.cos(tip), sn = Math.sin(tip)
        atUp += (toeUp - (toeUp * cs - toeForward * sn)) * (1 - swing)
        atForward += (toeForward - (toeUp * sn + toeForward * cs)) * (1 - swing)
      }
      this.solve(leg, atUp, atForward, tip, swing)
      if (this.rear > 0.01 && leg.front) this.blend(leg, [-0.75, -0.5, 0.95, 0.5], this.rear)
      if (this.limp > 0.01) this.blend(leg, leg.front ? [-0.28 - 0.12 * (i % 2), -0.35, 0.55, 0.35] : [0.05 + 0.14 * (i % 2), 0.3, -0.4, 0.3], this.limp)
      this.hang(leg, c.side, this.limp)
    }
  }

  private blend(leg: Leg, pose: readonly number[], share: number): void {
    leg.chain.forEach((j, k) => { this.turns[j * 3] = mix(this.turns[j * 3], pose[k], share) })
  }

  /** Lying on its side, the upper legs hang across to the ground and the lower ones come up level with the belly. */
  private hang(leg: Leg, side: number, share: number): void {
    const upper = (leg.name[1] === 'L') === side > 0
    this.turns[leg.chain[0] * 3 + 2] = -side * (upper ? 0.27 : 0.05) * share
  }

  private neck(c: AnimalControls, speed: number, run: number, moving: number, feed: number, pitch: number, calm: number, quick: number, down: boolean): void {
    const { carry, flag } = this.style
    const { clock } = this
    const nibble = feed * Math.sin(clock * 3.1) * 0.04
    const bob = moving * (1 - run) * Math.sin(2 * TAU * this.phase + 0.6) * 0.045
    const want = [0, 1, 2].map((k) => (down ? [0.35, 0.2, 0.25][k] : feed ? carry.feed[k] : c.alert && speed < 0.3 ? (k === 0 ? -0.06 : 0) : mix(0, mix(carry.walk[k], carry.run[k], run), Math.max(moving, 0.35))))
    const k = c.alert || run > 0.5 ? quick : calm
    const turn = down ? c.look : clamp(c.look, -1.3, 1.3)
    // The head keeps its own level while the body nods under it.
    const level = down || feed ? 0 : -pitch * 0.5
    this.ease('neck1', want[0] + level + bob, turn * 0.3, 0, k)
    this.ease('neck2', want[1] + level + nibble, turn * 0.36, 0, k)
    this.ease('head', want[2] - bob * 1.6 + nibble, turn * (down ? 0.1 : 0.34), 0, k)
    const flick = (offset: number): number => { const t = frac(clock * 0.21 + offset); return t < 0.06 ? Math.sin(t / 0.06 * Math.PI) : 0 }
    const back = c.fleeing ? 0.75 : 0
    this.ease('earL', back * 0.6, -back + flick(0.1) * 0.9 + (c.alert ? 0.35 : 0), 0, quick)
    this.ease('earR', back * 0.6, back - flick(0.63) * 0.9 - (c.alert ? 0.35 : 0), 0, quick)
    const raised = c.fleeing && !down ? 1 : 0
    const swish = flick(0.35) * 0.5 * Math.sin(clock * 22)
    this.ease('tail1', raised * flag[0] + (c.alert ? flag[0] * 0.12 : 0), raised * Math.sin(clock * 11) * 0.28 + swish, 0, quick)
    this.ease('tail2', raised * flag[1], raised * Math.sin(clock * 11 - 0.7) * 0.3 + swish, 0, quick)
  }
}
