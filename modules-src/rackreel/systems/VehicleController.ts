import { STEERING, steeringAngle, type SteeredKind, type SteeringSpec } from './Steering'
import { Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { EngineContext } from '../core/EngineSetup'
import type { ModelRig } from '../core/ModelLibrary'
import { WATER_LEVEL } from '../world/Terrain'
import type { Terrain } from '../world/Terrain'
import { bufferedSine } from './Waves'

export { bufferedSine, SINE_BUFFER } from './Waves'

export type VehicleMode = 'NONE' | VehicleKind
export type VehicleKind = 'ATV' | 'BOAT' | 'CAR'

/**
 * A vehicle a host world simulates itself (Fox Lake's town cars run on Rapier).
 * `step` drives it for one frame and writes the vehicle's position (scene
 * coordinates), heading, pitch, roll and speed; the controller then leaves its
 * transform alone.
 */
export interface ExternalDriver {
  step(dt: number, input: DriveInput, vehicle: Vehicle): void
  /** Stops it where it is (the driver got out). */
  park?(vehicle: Vehicle): void
  /** The controls toast shown when the player takes the seat, if this vehicle has its own (a helicopter). */
  controlsHint?(vehicle: Vehicle): string | null
}

export interface DriveInput {
  throttle: number
  steer: number
  brake: boolean
  /** Shift: a host world's helicopter descends (Life Sim). */
  down?: boolean
}

/** Metres a wheel moves up or down on its springs to follow the ground under it. */
const WHEEL_TRAVEL = 0.055

export const ATV_TUNING = {
  maxForward: 17,
  maxReverse: 6,
  accel: 7.5,
  brake: 16,
  rolling: 0.9,
  drag: 0.012,
  wheelBase: 1.95,
  track: 1.24,
  maxSteer: 0.6,
  wheelRadius: 0.34,
  rideHeight: 0.02,
  maxClimb: 0.68,
  wadeDepth: 0.55,
  spring: 60,
  damping: 13,
}

export const BOAT_TUNING = {
  maxForward: 15,
  maxReverse: 3.5,
  accel: 4.8,
  drag: 0.045,
  idleDrag: 0.6,
  turnRate: 0.85,
  minDepth: 0.45,
  draft: 0.12,
  bobAmplitude: 0.055,
  pitchAmplitude: 0.022,
  rollAmplitude: 0.03,
  planeLift: 0.13,
  anchorSwing: 0.025,
}

export interface Vehicle {
  kind: VehicleKind
  rig: ModelRig
  /** Shown on the HUD for host-world vehicles ("Maple Hauler"). */
  label?: string
  external?: ExternalDriver
  root: TransformNode
  position: Vector3
  heading: number
  speed: number
  steer: number
  pitch: number
  roll: number
  vy: number
  slopeAngle: number
  wheelSpin: number
  seat: Vector3
  exitSide: Vector3
  clock: number
  occupied: boolean
  power: number
  anchored: boolean
}

const PARKED_INPUT: DriveInput = { throttle: 0, steer: 0, brake: true }
/** A parked UTV or quad whose height and lean changed less than this in a frame (metres, radians) has settled on its springs. */
const REST_SLACK = 1e-3
/** Below this (m/s) with the brake on, all that is left is the nudge a slope gives each frame, which would otherwise creep it downhill. */
const REST_SPEED = 0.25
/** ...and its springs are moving slower than this (m/s). */
const REST_BOUNCE = 0.01

/** The wheel or bar a vehicle is steered with, if its model has one. */
export function steeringOf(v: Vehicle): SteeringSpec | null {
  const kind = v.rig.root.name.replace(/-rig$/, '')
  return v.rig.joints.has('steering') && kind in STEERING ? STEERING[kind as SteeredKind] : null
}

export class VehicleController {
  mode: VehicleMode = 'NONE'
  active: Vehicle | null = null
  readonly vehicles: Vehicle[] = []
  /** Parked UTVs and quads that have settled: they skip the wheel ray-casts until someone climbs on or they are moved. */
  private readonly parked = new Set<Vehicle>()
  private readonly lift = [0, 0, 0, 0]
  private readonly restHeight = new WeakMap<TransformNode, number>()
  private readonly column = new Vector3()
  private readonly wheelLocal = [
    { name: 'wheelFL', x: 0.62, z: 1.0 },
    { name: 'wheelFR', x: -0.62, z: 1.0 },
    { name: 'wheelBL', x: 0.62, z: -0.95 },
    { name: 'wheelBR', x: -0.62, z: -0.95 },
  ]

  /** A host world's solid things (buildings, walls) that land vehicles bump into. */
  obstacle: ((x: number, z: number, radius: number) => boolean) | null = null
  /** The last tree the driven UTV or quad ran into this frame (speed in m/s, + forward); the game reads and clears it. */
  treeHit: { vehicle: Vehicle; speed: number; trunk: { x: number; z: number } } | null = null
  /** A built floor under (x, z) above the terrain (Fox Outfitters' garage), or null. */
  floor: ((x: number, z: number) => number | null) | null = null

  constructor(private readonly ctx: EngineContext, private readonly terrain: Terrain, private readonly ground: Mesh) {}

  /** Adds a vehicle simulated by a host world. `root` is drawn and placed by the driver. */
  addExternal(root: TransformNode, driver: ExternalDriver, position: Vector3, heading: number, seat: Vector3, exitSide: Vector3, label: string): Vehicle {
    const vehicle: Vehicle = {
      kind: 'CAR', rig: { root, joints: new Map(), meshes: [], partMeshes: new Map() }, root, label, external: driver,
      position: position.clone(), heading, speed: 0, steer: 0, pitch: 0, roll: 0, vy: 0, slopeAngle: 0, wheelSpin: 0,
      seat: seat.clone(), exitSide: exitSide.clone(), clock: 0, occupied: false, power: 1, anchored: false,
    }
    this.vehicles.push(vehicle)
    return vehicle
  }

  /** Takes a vehicle out of the world (a host world put it away). */
  remove(vehicle: Vehicle): void {
    if (this.active === vehicle) this.release()
    this.parked.delete(vehicle)
    const i = this.vehicles.indexOf(vehicle)
    if (i >= 0) this.vehicles.splice(i, 1)
  }

  add(kind: 'ATV' | 'BOAT', rig: ModelRig, position: Vector3, heading: number): Vehicle {
    const root = rig.root
    root.rotationQuaternion = new Quaternion()
    const vehicle: Vehicle = {
      kind, rig, root, position: position.clone(), heading, speed: 0, steer: 0, pitch: 0, roll: 0, vy: 0, slopeAngle: 0, wheelSpin: 0,
      seat: kind === 'ATV' ? new Vector3(-0.35, 0.96, -0.28) : new Vector3(0.6, 1.16, -1.14),
      exitSide: kind === 'ATV' ? new Vector3(-1.6, 0, 0) : new Vector3(2.1, 0, 0),
      clock: Math.random() * 10,
      occupied: false,
      power: 1,
      anchored: false,
    }
    if (kind === 'ATV') vehicle.position.y = this.terrain.heightAt(position.x, position.z) + ATV_TUNING.rideHeight
    this.vehicles.push(vehicle)
    this.applyTransform(vehicle)
    return vehicle
  }

  nearest(point: Vector3, range: number): Vehicle | null {
    let best: Vehicle | null = null
    let bestD = range
    for (const v of this.vehicles) {
      const d = Vector3.Distance(point, v.position)
      if (d < bestD) {
        bestD = d
        best = v
      }
    }
    return best
  }

  enter(vehicle: Vehicle): void {
    this.active = vehicle
    this.mode = vehicle.kind
    vehicle.occupied = true
  }

  exit(): Vector3 | null {
    const v = this.active
    if (!v) return null
    const side = this.localToWorld(v, v.exitSide)
    let spot = side
    if (v.kind === 'BOAT' || this.terrain.depthAt(side.x, side.z) > 0.7) spot = this.shoreNear(v.position) ?? side
    if (v.kind === 'BOAT' && this.terrain.depthAt(spot.x, spot.z) > 0.9) return null
    v.occupied = false
    v.anchored = false
    v.speed = 0
    v.external?.park?.(v)
    this.active = null
    this.mode = 'NONE'
    spot.y = this.terrain.heightAt(spot.x, spot.z)
    return spot
  }

  /** Gets out wherever the vehicle is (deep water included); used by Respawn. */
  release(): void {
    const v = this.active
    if (v) {
      v.occupied = false
      v.speed = 0
      v.external?.park?.(v)
    }
    this.active = null
    this.mode = 'NONE'
  }

  /** Puts a vehicle back at its mooring or parking spot, stopped and unanchored. */
  moor(v: Vehicle, position: Vector3, heading: number): void {
    v.position.copyFrom(position)
    if (v.kind === 'ATV') v.position.y = this.terrain.heightAt(position.x, position.z) + ATV_TUNING.rideHeight
    v.heading = heading
    v.speed = 0
    v.steer = 0
    v.pitch = 0
    v.roll = 0
    v.vy = 0
    v.anchored = false
    this.parked.delete(v)
    this.applyTransform(v)
  }

  shoreNear(point: Vector3): Vector3 | null {
    for (let r = 2; r < 12; r += 1) {
      for (let a = 0; a < 16; a++) {
        const ang = (a / 16) * Math.PI * 2
        const x = point.x + Math.cos(ang) * r
        const z = point.z + Math.sin(ang) * r
        if (this.terrain.heightAt(x, z) > 0.15) return new Vector3(x, 0, z)
      }
    }
    return null
  }

  localToWorld(v: Vehicle, local: Vector3): Vector3 {
    const c = Math.cos(v.heading)
    const s = Math.sin(v.heading)
    return new Vector3(v.position.x + local.x * c + local.z * s, v.position.y + local.y, v.position.z - local.x * s + local.z * c)
  }

  forward(v: Vehicle): Vector3 {
    return new Vector3(Math.sin(v.heading), 0, Math.cos(v.heading))
  }

  update(dt: number, input: DriveInput): void {
    for (const v of this.vehicles) {
      v.clock += dt
      if (v === this.active) this.parked.delete(v)
      else if (this.parked.has(v)) continue
      const drive = v === this.active && !v.anchored ? input : PARKED_INPUT
      if (v.external) {
        v.external.step(dt, drive, v)
        continue
      }
      if (v.kind === 'ATV') {
        const y = v.position.y
        const pitch = v.pitch
        const roll = v.roll
        this.updateAtv(v, dt, drive)
        const still = Math.abs(v.speed) < REST_SPEED && Math.abs(v.vy) < REST_BOUNCE && Math.abs(v.position.y - y) < REST_SLACK && Math.abs(v.pitch - pitch) < REST_SLACK && Math.abs(v.roll - roll) < REST_SLACK
        if (still && v !== this.active) {
          v.speed = 0
          v.vy = 0
          this.parked.add(v)
        }
      } else this.updateBoat(v, dt, drive)
      this.applyTransform(v)
    }
  }

  private wheelContact(v: Vehicle, lx: number, lz: number, x: number, z: number): { y: number; nx: number; ny: number; nz: number } {
    const c = Math.cos(v.heading)
    const s = Math.sin(v.heading)
    const wx = x + lx * c + lz * s
    const wz = z - lx * s + lz * c
    const built = this.floor?.(wx, wz) ?? null
    const hit = this.ctx.groundRay(this.ground, wx, wz)
    if (hit && (built === null || hit.y >= built)) return { y: hit.y, nx: hit.normal.x, ny: hit.normal.y, nz: hit.normal.z }
    if (built !== null) return { y: Math.max(built, hit?.y ?? this.terrain.heightAt(wx, wz)), nx: 0, ny: 1, nz: 0 }
    return { y: this.terrain.heightAt(wx, wz), nx: 0, ny: 1, nz: 0 }
  }

  private trunkAt(x: number, z: number, radius: number): { x: number; z: number } | null {
    for (const t of this.ctx.queryTrunks(x, z, radius)) {
      if ((t.x - x) ** 2 + (t.z - z) ** 2 < (t.r + radius) ** 2) return t
    }
    return null
  }

  private updateAtv(v: Vehicle, dt: number, input: DriveInput): void {
    const T = ATV_TUNING
    const targetSteer = input.steer * T.maxSteer * (1 - Math.min(0.55, Math.abs(v.speed) / T.maxForward * 0.55))
    v.steer += (targetSteer - v.steer) * Math.min(1, dt * 6)
    if (input.brake) v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), T.brake * dt)
    else if (input.throttle > 0) v.speed += input.throttle * T.accel * v.power * dt * (v.speed < 0 ? 2.2 : 1)
    else if (input.throttle < 0) v.speed += input.throttle * T.accel * dt * (v.speed > 0 ? 2.2 : 0.7)
    v.speed -= Math.sign(v.speed) * Math.min(Math.abs(v.speed), (T.rolling + T.drag * v.speed * v.speed) * dt)
    v.speed -= Math.sin(v.pitch) * 9.8 * dt * 0.55
    v.speed = Math.max(-T.maxReverse, Math.min(T.maxForward * v.power, v.speed))
    const yawRate = (v.speed / T.wheelBase) * Math.tan(v.steer)
    const nextHeading = v.heading + yawRate * dt
    const fx = Math.sin(nextHeading)
    const fz = Math.cos(nextHeading)
    let nx = v.position.x + fx * v.speed * dt
    let nz = v.position.z + fz * v.speed * dt
    const probeX = nx + fx * Math.sign(v.speed) * 1.1
    const probeZ = nz + fz * Math.sign(v.speed) * 1.1
    const trunk = this.trunkAt(probeX, probeZ, 0.7)
    if (trunk && v === this.active) this.treeHit = { vehicle: v, speed: v.speed, trunk: { x: trunk.x, z: trunk.z } }
    const blocked = trunk !== null || this.terrain.depthAt(probeX, probeZ) > T.wadeDepth || !this.terrain.inBounds(probeX, probeZ) || (this.obstacle?.(probeX, probeZ, 0.9) ?? false)
    const climb = this.terrain.slopeAt(probeX, probeZ)
    const uphill = this.terrain.heightAt(probeX, probeZ) > this.terrain.heightAt(nx, nz)
    if (blocked || (climb > T.maxClimb && uphill && Math.abs(v.speed) > 0.2)) {
      v.speed = -v.speed * 0.2
      nx = v.position.x
      nz = v.position.z
    } else {
      v.heading = nextHeading
    }
    const contacts = this.wheelLocal.map((w) => this.wheelContact(v, w.x, w.z, nx, nz))
    const [fl, fr, bl, br] = contacts
    const front = (fl.y + fr.y) / 2
    const back = (bl.y + br.y) / 2
    const left = (fl.y + bl.y) / 2
    const right = (fr.y + br.y) / 2
    const targetY = (front + back) / 2 + T.rideHeight
    const targetPitch = -Math.atan2(front - back, T.wheelBase)
    const targetRoll = Math.atan2(left - right, T.track)
    let ny = 0
    for (const c of contacts) ny += c.ny
    v.slopeAngle = Math.acos(Math.min(1, ny / 4))
    if (v.position.y > targetY + 0.08) {
      v.vy -= 9.8 * dt
    } else {
      const springForce = (targetY - v.position.y) * T.spring - v.vy * T.damping
      v.vy += springForce * dt
    }
    v.position.set(nx, Math.max(v.position.y + v.vy * dt, targetY - 0.05), nz)
    if (v.position.y <= targetY - 0.049 && v.vy < 0) v.vy = 0
    contacts.forEach((c, i) => { this.lift[i] = Math.max(-WHEEL_TRAVEL, Math.min(WHEEL_TRAVEL, c.y - (front + back) / 2 - (this.wheelLocal[i].z / T.wheelBase) * (front - back) - (this.wheelLocal[i].x / T.track) * (left - right))) })
    const k = Math.min(1, dt * 9)
    v.pitch += (targetPitch - v.pitch) * k
    v.roll += (targetRoll - v.roll) * k
    v.wheelSpin += (v.speed / T.wheelRadius) * dt
    this.wheelLocal.forEach((w, i) => {
      const joint = v.rig.joints.get(w.name)
      if (!joint) return
      let rest = this.restHeight.get(joint)
      if (rest === undefined) this.restHeight.set(joint, (rest = joint.position.y))
      joint.position.y += (rest + this.lift[i] - joint.position.y) * Math.min(1, dt * 18)
      joint.rotation.x = v.wheelSpin
      joint.rotation.y = w.z > 0 ? v.steer : 0
    })
    this.turnWheel(v)
  }

  private updateBoat(v: Vehicle, dt: number, input: DriveInput): void {
    const T = BOAT_TUNING
    v.steer += (input.steer - v.steer) * Math.min(1, dt * 3)
    if (input.throttle > 0) v.speed += input.throttle * T.accel * v.power * dt
    else if (input.throttle < 0) v.speed += input.throttle * T.accel * dt * (v.speed > 0 ? 1.6 : 0.8)
    const drag = T.drag * v.speed * Math.abs(v.speed) + Math.sign(v.speed) * T.idleDrag * (input.throttle === 0 ? 1 : 0.2)
    v.speed -= Math.sign(drag) * Math.min(Math.abs(v.speed), Math.abs(drag) * dt)
    if (input.brake) v.speed *= Math.max(0, 1 - dt * 1.5)
    if (v.anchored) {
      v.speed *= Math.max(0, 1 - dt * 2.5)
      v.heading += T.anchorSwing * bufferedSine(v.clock * 0.23 + 0.4) * dt
    }
    v.speed = Math.max(-T.maxReverse, Math.min(T.maxForward * v.power, v.speed))
    const authority = Math.min(1, 0.25 + Math.abs(v.speed) / 5)
    v.heading += v.steer * T.turnRate * authority * dt * (v.speed < 0 ? -1 : 1)
    const fx = Math.sin(v.heading)
    const fz = Math.cos(v.heading)
    const nx = v.position.x + fx * v.speed * dt
    const nz = v.position.z + fz * v.speed * dt
    const bowX = nx + fx * 2.6 * Math.sign(v.speed || 1)
    const bowZ = nz + fz * 2.6 * Math.sign(v.speed || 1)
    if (this.terrain.depthAt(bowX, bowZ) < T.minDepth || this.terrain.depthAt(nx, nz) < T.minDepth) {
      v.speed = -v.speed * 0.15
    } else {
      v.position.x = nx
      v.position.z = nz
    }
    const t = v.clock
    const planing = Math.min(1, Math.abs(v.speed) / T.maxForward)
    const swell = T.bobAmplitude * (bufferedSine(t * 1.35) * 0.65 + bufferedSine(t * 2.31 + 1.7) * 0.35) * (1 - planing * 0.5)
    const targetY = WATER_LEVEL - T.draft + swell + planing * 0.08
    v.position.y += (targetY - v.position.y) * Math.min(1, dt * 4)
    const targetPitch = -planing * T.planeLift + T.pitchAmplitude * bufferedSine(t * 1.05 + 0.6) + (planing > 0.3 ? T.pitchAmplitude * 0.5 * bufferedSine(t * 7.3) * planing : 0)
    const targetRoll = T.rollAmplitude * bufferedSine(t * 0.87 + 2.1) - v.steer * planing * 0.08
    v.pitch += (targetPitch - v.pitch) * Math.min(1, dt * 3)
    v.roll += (targetRoll - v.roll) * Math.min(1, dt * 3)
    const motor = v.rig.joints.get('motor')
    if (motor) motor.rotation.y = -v.steer * 0.45
    const prop = v.rig.joints.get('prop')
    if (prop) prop.rotation.z += (v.speed * 3 + input.throttle * 14) * dt
    this.turnWheel(v)
  }

  private turnWheel(v: Vehicle): void {
    const joint = v.rig.joints.get('steering')
    const spec = steeringOf(v)
    if (!joint || !spec) return
    joint.rotationQuaternion = Quaternion.RotationAxisToRef(this.column.set(spec.axis[0], spec.axis[1], spec.axis[2]), steeringAngle(spec, v.steer), joint.rotationQuaternion ?? new Quaternion())
  }

  private applyTransform(v: Vehicle): void {
    if (v.external) return
    v.root.position.copyFrom(v.position)
    Quaternion.FromEulerAnglesToRef(v.pitch, v.heading, v.roll, v.root.rotationQuaternion!)
  }

  driverTransform(v: Vehicle): { position: Vector3; rotation: Quaternion } {
    return { position: this.localToWorld(v, v.seat), rotation: v.root.rotationQuaternion!.clone() }
  }
}

export function attachDriver(parent: TransformNode, seat: Vector3): TransformNode {
  const node = new TransformNode('driver-seat', parent.getScene())
  node.parent = parent
  node.position.copyFrom(seat)
  return node
}
