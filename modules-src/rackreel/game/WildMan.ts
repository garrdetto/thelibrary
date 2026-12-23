/** Wisco Wild Man: the driver NPC on the hunter's 11-joint rig. `Avatar` poses him (sitting on his cooler or at the wheel); cheers from `systems/Cheers.ts` are layered on top and blended in and out, and a spring on the mullet keeps it bouncing. */
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { Vector3 } from '@babylonjs/core/Maths/math.vector'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Scene } from '@babylonjs/core/scene'
import type { AvatarRig } from '../core/SkinnedModel'
import { DEFAULT_APPEARANCE } from '../shared/Appearance'
import { DEFAULT_PERSON } from '../shared/PersonLook'
import type { PersonLook } from '../shared/PersonLook'
import { CHEERS, cheerPose, cheerWeight } from '../systems/Cheers'
import type { CheerId } from '../systems/Cheers'
import { STEERING, handAt } from '../systems/Steering'
import { Avatar } from './Avatar'
import type { HeadPaint } from './HeadPaint'

const JOINTS = ['hips', 'torso', 'head', 'upperArmL', 'upperArmR', 'foreArmL', 'foreArmR', 'thighL', 'thighR', 'shinL', 'shinR'] as const

/** How he looks as one of the lake country's people, and what he wears. */
const HIS_LOOK: PersonLook = { ...DEFAULT_PERSON, body: 'm', tone: 'ginger', eyes: 'blue', hue: 'sandy', cut: 'long-1', whiskers: 'full', age: 0.35, weight: 0.45, belly: 0.75, muscle: 0.2, smile: 0.5 }
const HIS_CLOTHES = ['jacket-tank', 'vest-denim', 'cap-backwards', 'pants-jorts', 'pack-none']

export type WildManPlace = 'camp' | 'boat'

export class WildMan {
  readonly avatar: Avatar
  readonly root: TransformNode
  place: WildManPlace = 'camp'
  /** Hip lift from his seat to standing on the floor, and to standing on top of the seat box (metres). */
  standLift = 0.32
  seatLift = 0.88
  onStomp: (() => void) | null = null
  private readonly joints = new Map<string, TransformNode>()
  private readonly base = new Map<string, Vector3>()
  private readonly can: Mesh
  private cheer: { id: CheerId; t: number } | null = null
  private clock = 0
  private look = 0
  private lookTarget = 0
  private lookTimer = 2
  private sip = -1
  private sipTimer = 6
  private mullet = 0
  private mulletVel = 0
  private lastHead = 0
  private lastHeadVel = 0
  private lastHop = 0
  private lastHopVel = 0
  private yaw = 0
  private lift = 0
  private readonly onRight = new Vector3()
  private readonly onLeft = new Vector3()

  constructor(rig: AvatarRig, scene: Scene, paint?: HeadPaint) {
    this.avatar = new Avatar(rig)
    this.root = rig.root
    for (const name of JOINTS) {
      const j = rig.joints.get(name)
      if (j) this.joints.set(name, j)
    }
    const mullet = rig.joints.get('head:mullet')
    if (mullet) this.joints.set('mullet', mullet)
    this.can = CreateCylinder('wildman-can', { height: 0.122, diameter: 0.066, tessellation: 14 }, scene)
    const mat = new StandardMaterial('wildman-can-mat', scene)
    mat.diffuseColor = new Color3(0.72, 0.1, 0.08)
    mat.specularColor = new Color3(0.4, 0.4, 0.4)
    this.can.material = mat
    this.can.parent = this.avatar.rightHand
    this.can.position.set(0.01, -0.29, 0.05)
    this.can.isPickable = false
    if (rig.skin?.person) {
      this.avatar.onFit = () => { const p = this.avatar.palmOffset('right'); this.can.position.set(p[0], p[1], p[2]) }
      this.avatar.setOutfit(HIS_CLOTHES)
      this.avatar.setAppearance({ ...DEFAULT_APPEARANCE, person: HIS_LOOK }, paint!)
      this.avatar.overlay = (dt) => { this.saveBase(); this.lift = this.act(dt) }
    }
  }

  /** The joint's turns this frame: the model's own rotation, or the pose a skinned body is about to take. */
  private turns(name: string): Vector3 | undefined {
    return this.avatar.overlay ? this.avatar.turns(name) : this.joints.get(name)?.rotation
  }

  get cheering(): CheerId | null {
    return this.cheer?.id ?? null
  }

  get meshes() {
    return [...this.avatar.meshes, this.can]
  }

  /** Starts a cheer and returns its line. */
  celebrate(id: CheerId): string {
    this.cheer = { id, t: 0 }
    return CHEERS[id].line
  }

  setYaw(yaw: number): void {
    this.yaw = yaw
  }

  private restoreBase(): void {
    for (const [name, rot] of this.base) {
      this.turns(name)?.copyFrom(rot)
    }
  }

  private saveBase(): void {
    for (const name of JOINTS) {
      const now = this.turns(name)
      if (!now) continue
      const saved = this.base.get(name)
      if (saved) saved.copyFrom(now)
      else this.base.set(name, now.clone())
    }
  }

  /** `wheel` is the boat's helm, when he is at it. */
  update(dt: number, wheel: { root: TransformNode; steer: number } | null = null): void {
    this.clock += dt
    this.restoreBase()
    const atWheel = this.place === 'boat'
    this.avatar.update(dt, { stance: 'sit', hands: atWheel ? 'wheel' : 'free', speed: 0, crouch: false, castPower: 0, aimPitch: 0, climbPhase: 0 })
    if (!this.avatar.overlay) {
      this.saveBase()
      this.lift = this.act(dt)
    }
    this.joints.get('hips')!.position.y += this.lift
    if (atWheel && wheel && !this.cheer) {
      const m = wheel.root.computeWorldMatrix(true)
      const r = handAt(STEERING.bowboat, 'right', wheel.steer), l = handAt(STEERING.bowboat, 'left', wheel.steer)
      this.avatar.solveHands(dt, Vector3.TransformCoordinatesFromFloatsToRef(r[0], r[1], r[2], m, this.onRight), Vector3.TransformCoordinatesFromFloatsToRef(l[0], l[1], l[2], m, this.onLeft))
    } else this.avatar.solveHands(dt, null, null)
  }

  /** Turns his head, sips and cheers on top of the seated pose; returns how far his hips lift off the seat. */
  private act(dt: number): number {
    const atWheel = this.place === 'boat'
    const head = this.turns('head')!
    this.lookTimer -= dt
    if (this.lookTimer <= 0) {
      this.lookTimer = 2 + Math.random() * 4
      this.lookTarget = (Math.random() - 0.5) * (atWheel ? 0.9 : 1.4)
    }
    this.look += (this.lookTarget - this.look) * Math.min(1, dt * 3)
    head.y += this.look
    this.can.setEnabled(!atWheel)
    if (!atWheel && !this.cheer) {
      this.sipTimer -= dt
      if (this.sipTimer <= 0 && this.sip < 0) this.sip = 0
      if (this.sip >= 0) {
        this.sip += dt
        const k = Math.sin(Math.min(1, this.sip / 2) * Math.PI)
        const r = this.turns('upperArmL')!
        const f = this.turns('foreArmL')!
        r.x += (-1.05 - r.x) * k
        r.z += (0.25 - r.z) * k
        f.x += (-2.15 - f.x) * k
        head.x += -0.35 * k
        if (this.sip >= 2) {
          this.sip = -1
          this.sipTimer = 6 + Math.random() * 7
        }
      }
    }
    let lift = 0
    let hop = 0
    let spin = 0
    let kick = 0
    if (this.cheer) {
      const c = this.cheer
      c.t += dt
      const d = CHEERS[c.id].duration
      if (c.t >= d) {
        this.cheer = null
      } else {
        const w = cheerWeight(c.id, c.t)
        const pose = cheerPose(c.id, c.t)
        for (const [name, target] of Object.entries(pose.joints)) {
          const j = this.turns(name)
          if (!j || !target) continue
          j.x += (target[0] - j.x) * w
          j.y += (target[1] - j.y) * w
          j.z += (target[2] - j.z) * w
        }
        lift = w * (pose.stand * this.standLift + pose.onSeat * (this.seatLift - this.standLift))
        hop = w * pose.hop
        spin = w * pose.spin
        kick = w * pose.mullet
        if (pose.stomp) this.onStomp?.()
      }
    }
    this.root.rotation.y = this.yaw + spin
    const headVel = (head.x - this.lastHead) / Math.max(1e-3, dt)
    const headAcc = (headVel - this.lastHeadVel) / Math.max(1e-3, dt)
    this.lastHead = head.x
    this.lastHeadVel = headVel
    const hopVel = (hop - this.lastHop) / Math.max(1e-3, dt)
    const hopAcc = (hopVel - this.lastHopVel) / Math.max(1e-3, dt)
    this.lastHop = hop
    this.lastHopVel = hopVel
    const drive = -headAcc * 0.02 + hopAcc * 0.02 + kick * 6
    this.mulletVel += (-70 * this.mullet - 7 * this.mulletVel + Math.max(-60, Math.min(60, drive))) * dt
    this.mullet = Math.max(-0.5, Math.min(0.85, this.mullet + this.mulletVel * dt))
    const m = this.joints.get('mullet')
    if (m) m.rotation.x = this.mullet + Math.sin(this.clock * 1.3) * 0.015
    return lift + hop
  }
}
