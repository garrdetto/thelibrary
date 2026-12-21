import type { AiLearn } from './aiLearn'
import type { Dyn } from './dynamics'
import type { RailState } from './railDynamics'
import type { TrackPos } from './track'

export type Zone = 'f' | 'r' | 'l' | 'rt'
export type Damage = Record<Zone, number>
export type Controls = { thr: boolean | number; brk: boolean | number; steer: number }
export type SideMode = 'hard' | 'room' | null

/**
 * An AI car's racing line (`telemetry.ts`): lateral position (m), recorded speed (m/s, null for a geometry line that is
 * driven at the grip limit), throttle (0..1, where the lap was on the gas) and path radius (m) every metre of track distance, the lap it came from (s), and `k`, a
 * scale on its speeds (baseline laps scaled to the record board's pace; 1 for the player's own laps).
 */
export type RaceLine = { id: string; lapTime: number; source: 'player' | 'baseline'; lat: Float32Array; v: Float32Array | null; thr: Float32Array | null; r: Float32Array; k: number }

/** Everything the classic `Car` carried that the simulation reads or writes. Field names are kept for the port. */
export type SimCar = {
  id: string
  local: boolean
  ai: boolean
  isPace: boolean
  isPlayer: boolean
  auto: boolean
  /** True for the Super Late Model and custom cars (`m.car` in the classic module), false for the truck. */
  stockCar: boolean
  /** Racing footprint relative to the stock car's: length and width (1 for the truck, stock car and full-size bodies). */
  fl: number; fw: number
  x: number; z: number; h: number; vx: number; vz: number; vf: number; av: number
  steer: number; steerV: number; thr: number; brk: number; slip: number
  dmg: Damage
  cross: number; sp: number
  lapStart: number | null; lastLap: number | null; bestLap: number | null; lapDirty: boolean
  fin: boolean; stopT: number; stuckT: number; cautioned: boolean; vis: boolean
  lane: number; passOff: number; aiDecel: number; fileLane: number; laneT: number; skill: number
  boost: number; boostRate: number; boostTgt: number; pitting: boolean
  tp: TrackPos
  ck: number; cf: number
  gripB: number; powB: number; gripB0: number; powB0: number
  passD: number; laneCD: number; aggr: number; lapTgt: number; paceK: number; paceCk: [number | null, number | null] | null
  sideId: string | null; sideMode: SideMode; sideT: number
  gridRow: number | null; startFile: number; startHoldT: number
  relLane: number | null; evadeLane: number; evadeT: number; looseT: number
  bumpT: number; bumpCD: number; bumpOn: string | null; heldT: number
  aiTurn: boolean; brkTight: boolean; brkAt: number
  /** Grip a car-to-car hit took from the front and rear tires (0..1 shares) and how long it lasts (s); `hitHoldT` is the
   * longer window after a hit in which the car is kept from spinning around. */
  hitGripF: number; hitGripR: number; hitGripT: number; hitHoldT: number
  /** State of the Phase 4 vehicle model (`World.model === 'next'`). */
  dyn?: Dyn
  /** What an AI driver has learned and is trying (`aiLearn.ts`); without it the car drives its level's plan to a lap target. */
  learn?: AiLearn
  /** Hard with record laps: held to its lap target all race (`aiPace`), within `HARD_WINDOW` of the record average, and no pack boost. */
  lapHold?: boolean
  /**
   * The held car's lap governor (`holdLap` in `ai.ts`): its own lap as shares of the lap time every `HOLD_SPLIT` m, the
   * times of the lap it is on, when that lap started on the simulated clock, and how far ahead (s) of its target it is.
   */
  lapProf?: Float32Array | null
  lapCur?: Float32Array | null
  holdT0?: number | null
  lapAhead?: number
  /** Seconds this half lap spent close behind another car; a held car's pace trim doesn't learn from a lap spent in traffic. */
  heldLap?: number
  /** Asphalt: the share of the room off the line (toward the wall if positive, the apron if negative) the car's pass lane takes. */
  passFrac?: number
  /** Asphalt racing line: the share of the line's grip-limit speed this car has found it can hold the apron at (`RAIL_HOLD`). */
  lineK?: number
  /** The racing line this AI car drives (asphalt, next model) and its speed multiplier on the line's speeds (`LINE_SKILL`). */
  rl?: RaceLine
  lineSkill?: number
  /** Stuck recovery: seconds left of the reverse-and-re-angle move, and tries since the car last got going. */
  recoverT?: number
  recoverN?: number
  /** The Setup Lab's car on the track test (`railDynamics.ts`): when set, it replaces both vehicle models. */
  rail?: RailState
}

export function createCar(id: string, o: { local?: boolean; ai?: boolean; pace?: boolean; player?: boolean; stockCar?: boolean; fl?: number; fw?: number } = {}): SimCar {
  return {
    id, local: !!o.local, ai: !!o.ai, isPace: !!o.pace, isPlayer: !!o.player, auto: false, stockCar: !!o.stockCar, fl: o.fl || 1, fw: o.fw || 1,
    x: 0, z: 0, h: 0, vx: 0, vz: 0, vf: 0, av: 0, steer: 0, steerV: 0, thr: 0, brk: 0, slip: 0,
    dmg: { f: 0, r: 0, l: 0, rt: 0 }, cross: 0, sp: 0, lapStart: null, lastLap: null, bestLap: null, lapDirty: false,
    fin: false, stopT: 0, stuckT: 0, cautioned: false, vis: true,
    lane: -3.6, passOff: 0, aiDecel: 0, fileLane: -3.6, laneT: 0, skill: 0.97,
    boost: 1, boostRate: 0, boostTgt: 1, pitting: false,
    tp: { s: 0, lat: 0 }, ck: 0, cf: 1,
    gripB: 1, powB: 1, gripB0: 1, powB0: 1, passD: 20, laneCD: 3, aggr: 0.5, lapTgt: 0, paceK: 1, paceCk: null,
    sideId: null, sideMode: null, sideT: 0, gridRow: null, startFile: 0, startHoldT: 0,
    relLane: null, evadeLane: 0, evadeT: 0, looseT: 0, bumpT: 0, bumpCD: 0, bumpOn: null, heldT: 0,
    aiTurn: false, brkTight: false, brkAt: 0, hitGripF: 0, hitGripR: 0, hitGripT: 0, hitHoldT: 0,
  }
}

export const speedOf = (c: SimCar): number => Math.hypot(c.vx, c.vz)
