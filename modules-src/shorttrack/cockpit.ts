import * as THREE from 'three'
import { batchStatic } from '../_shared/static-batch.js'

/**
 * The view from the driver's seat: an original late-model cockpit (dash, gauges, switch panel, roll cage with padded
 * bars, door bars, a round side mirror, the steering wheel with its centre mark and the driver's gloved hands) that is
 * fitted inside a body by a `CockpitFit` and hung on the car's sprung body, so it rolls and pitches with it. The wheel
 * turns with the car's real steering and the hands and forearms go with it. Nothing here comes from a model file: the
 * parts are built from the fit's numbers, so one builder serves the Super Late Model, the truck and custom bodies.
 */

/** Metres in the car's frame: +x left, +y up, +z forward, origin on the ground under the middle of the car. */
export type CockpitFit = {
  /** The driver's eye. */
  eye: [number, number, number]
  /** Windshield base: height, distance ahead of the car's middle and half width. */
  cowl: { y: number; z: number; w: number }
  /** Windshield top. */
  header: { y: number; z: number; w: number }
  /** Roof inside, window sill, inside half width at the sill, rear bulkhead and floor. */
  roof: number
  belt: number
  wide: number
  back: number
  floor: number
}

export const COCKPIT_FITS: Record<'car' | 'truck', CockpitFit> = {
  car: { eye: [0.34, 0.985, -0.3], cowl: { y: 0.8, z: 0.66, w: 0.9 }, header: { y: 1.115, z: 0.14, w: 0.52 }, roof: 1.17, belt: 0.82, wide: 1, back: -1.05, floor: 0.16 },
  truck: { eye: [0.33, 1.27, -0.08], cowl: { y: 1.075, z: 0.88, w: 0.74 }, header: { y: 1.45, z: 0.27, w: 0.6 }, roof: 1.47, belt: 1.07, wide: 0.77, back: -0.6, floor: 0.55 },
}

/** Vertical field of view from the seat, degrees, and how far the view looks down, radians. */
export const COCKPIT_FOV = 58
export const COCKPIT_PITCH = 0.02
/** Turns of the steering wheel per turn of the road wheels. */
export const STEER_RATIO = 10
/** The steering wheel never shows more than this, radians either way. */
export const WHEEL_MAX = 2.4
const WHEEL_R = 0.17
const WHEEL_TILT = 0.3
const REDLINE = 8000

export type Cockpit = {
  root: THREE.Group
  fit: CockpitFit
  /** The steering wheel's shown angle, radians (+ left). */
  wheelAngle(): number
  /** Camera position, a point ahead to look at and the up vector, in world space. */
  pose(pos: THREE.Vector3, look: THREE.Vector3, up: THREE.Vector3): void
  /** `wheel`: steering wheel angle in radians, + left. `rpm`: engine speed for the tachometer. */
  update(wheel: number, rpm: number, dt: number): void
  dispose(): void
}

/** The steering wheel angle for a road-wheel steer angle (radians, + left). */
export function steeringWheelAngle(roadWheel: number): number {
  return Math.max(-WHEEL_MAX, Math.min(WHEEL_MAX, roadWheel * STEER_RATIO))
}

/** The fit for a body scaled to `size` of the stock car (admin-made bodies carry a size). */
export function scaledFit(fit: CockpitFit, size: number): CockpitFit {
  const s = (v: number) => v * size
  return { eye: [s(fit.eye[0]), s(fit.eye[1]), s(fit.eye[2])], cowl: { y: s(fit.cowl.y), z: s(fit.cowl.z), w: s(fit.cowl.w) }, header: { y: s(fit.header.y), z: s(fit.header.z), w: s(fit.header.w) }, roof: s(fit.roof), belt: s(fit.belt), wide: s(fit.wide), back: s(fit.back), floor: s(fit.floor) }
}

type P3 = [number, number, number]
const UP = new THREE.Vector3(0, 1, 0)

/** Canvas art needs a page; without one (the tests) the faces stay plain. */
const canDraw = typeof document !== 'undefined'

function dialTexture(): THREE.CanvasTexture | null {
  if (!canDraw) return null
  const c = document.createElement('canvas')
  c.width = 512
  c.height = 192
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.fillStyle = '#3d4046'
  g.fillRect(0, 0, 512, 192)
  const dial = (cx: number, r: number, marks: string[], label: string) => {
    g.fillStyle = '#0a0b0d'
    g.beginPath()
    g.arc(cx, 96, r, 0, Math.PI * 2)
    g.fill()
    g.strokeStyle = '#c9ccd1'
    g.lineWidth = 5
    g.stroke()
    g.fillStyle = '#f1f1ee'
    g.font = `800 ${Math.round(r * 0.26)}px Arial, sans-serif`
    g.textAlign = 'center'
    g.textBaseline = 'middle'
    marks.forEach((m, i) => {
      const a = Math.PI * 0.75 + (i / (marks.length - 1)) * Math.PI * 1.5
      g.fillText(m, cx + Math.cos(a) * r * 0.68, 96 + Math.sin(a) * r * 0.68)
      g.strokeStyle = '#f1f1ee'
      g.lineWidth = 3
      g.beginPath()
      g.moveTo(cx + Math.cos(a) * r * 0.86, 96 + Math.sin(a) * r * 0.86)
      g.lineTo(cx + Math.cos(a) * r * 0.97, 96 + Math.sin(a) * r * 0.97)
      g.stroke()
    })
    g.fillStyle = '#9aa0a8'
    g.font = `700 ${Math.round(r * 0.2)}px Arial, sans-serif`
    g.fillText(label, cx, 96 + r * 0.45)
  }
  dial(150, 84, ['0', '1', '2', '3', '4', '5', '6', '7', '8'], 'RPM ×1000')
  dial(330, 58, ['100', '160', '220', '280'], 'WATER')
  dial(450, 50, ['0', '40', '80'], 'OIL')
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function switchTexture(): THREE.CanvasTexture | null {
  if (!canDraw) return null
  const c = document.createElement('canvas')
  c.width = 384
  c.height = 144
  const g = c.getContext('2d') as CanvasRenderingContext2D
  g.fillStyle = '#17191c'
  g.fillRect(0, 0, 384, 144)
  g.strokeStyle = '#6b7078'
  g.lineWidth = 4
  g.strokeRect(4, 4, 376, 136)
  g.textAlign = 'center'
  g.font = '800 20px Arial, sans-serif'
  ;['IGN', 'START', 'FAN', 'PUMP'].forEach((name, i) => {
    const x = 54 + i * 92
    g.fillStyle = '#e9e9e4'
    g.fillText(name, x, 36)
    g.fillStyle = i === 1 ? '#b3241d' : '#c9ccd1'
    g.beginPath()
    g.arc(x, 84, i === 1 ? 20 : 12, 0, Math.PI * 2)
    g.fill()
    if (i !== 1) {
      g.fillStyle = '#8f949c'
      g.fillRect(x - 5, 52, 10, 34)
    }
  })
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

function mirrorTexture(): THREE.CanvasTexture | null {
  if (!canDraw) return null
  const c = document.createElement('canvas')
  c.width = c.height = 64
  const g = c.getContext('2d') as CanvasRenderingContext2D
  const sky = g.createLinearGradient(0, 0, 0, 64)
  sky.addColorStop(0, '#8fb4d6')
  sky.addColorStop(0.55, '#c9d6de')
  sky.addColorStop(0.56, '#5d6064')
  sky.addColorStop(1, '#3b3d40')
  g.fillStyle = sky
  g.fillRect(0, 0, 64, 64)
  const t = new THREE.CanvasTexture(c)
  t.colorSpace = THREE.SRGBColorSpace
  return t
}

/** `sc` sizes the parts the driver handles (wheel, hands, dials) for a smaller or larger body. */
export function createCockpit(fit: CockpitFit, sc = 1): Cockpit {
  const root = new THREE.Group()
  root.name = 'Cockpit'
  const fixed = new THREE.Group()
  root.add(fixed)
  const [ex, ey, ez] = fit.eye, c = fit.cowl, h = fit.header, W = fit.wide

  const flat = (color: number, rough = 1, metal = 0) => new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, side: THREE.DoubleSide })
  const M = {
    dash: flat(0x0d0c0b),
    face: flat(0x45423d, 0.9),
    sheet: flat(0x23211e, 0.95),
    shell: flat(0x141312),
    cage: flat(0x7f7a72, 0.85),
    pad: flat(0x090909),
    grip: flat(0x0b0b0c),
    tape: flat(0xd8421c, 0.9),
    alloy: flat(0x8d8a84, 0.7, 0.3),
    glove: flat(0xcfc8bb, 1),
    cuff: flat(0x1a1918, 1),
    sleeve: flat(0xc4bcae, 1),
    needle: new THREE.MeshBasicMaterial({ color: 0xff5a1f }),
    dials: new THREE.MeshBasicMaterial({ map: dialTexture(), color: canDraw ? 0xffffff : 0x3d4046 }),
    switches: new THREE.MeshBasicMaterial({ map: switchTexture(), color: canDraw ? 0xffffff : 0x17191c }),
    mirror: new THREE.MeshBasicMaterial({ map: mirrorTexture(), color: canDraw ? 0xffffff : 0x9fb0bd }),
  }

  const add = (mesh: THREE.Mesh, into: THREE.Object3D = fixed) => {
    mesh.castShadow = false
    mesh.receiveShadow = true
    into.add(mesh)
    return mesh
  }
  const tube = (a: P3, b: P3, r: number, mat: THREE.Material, into: THREE.Object3D = fixed) => {
    const va = new THREE.Vector3(...a), d = new THREE.Vector3(...b).sub(va), len = d.length()
    const m = add(new THREE.Mesh(new THREE.CylinderGeometry(r, r, len, 10), mat), into)
    m.position.copy(va).addScaledVector(d, 0.5)
    m.quaternion.setFromUnitVectors(UP, d.normalize())
    return m
  }
  const panel = (p: [P3, P3, P3, P3], mat: THREE.Material) => {
    const g = new THREE.BufferGeometry(), a = new THREE.Vector3(...p[0])
    const n = new THREE.Vector3(...p[1]).sub(a).cross(new THREE.Vector3(...p[2]).sub(a))
    if (n.dot(new THREE.Vector3(ex, ey, ez).sub(a)) < 0) p = [p[1], p[0], p[3], p[2]]
    g.setAttribute('position', new THREE.Float32BufferAttribute(p.flat(), 3))
    g.setAttribute('uv', new THREE.Float32BufferAttribute([0, 1, 1, 1, 1, 0, 0, 0], 2))
    g.setIndex([0, 1, 2, 0, 2, 3])
    g.computeVertexNormals()
    return add(new THREE.Mesh(g, mat))
  }
  const card = (w: number, hh: number, at: P3, mat: THREE.Material) => {
    const m = add(new THREE.Mesh(new THREE.PlaneGeometry(w, hh), mat))
    m.position.set(...at)
    m.rotation.y = Math.PI
    return m
  }

  // ---- shell: dash, firewall, floor, door panels, pillars and roof ----
  const dz = c.z - 0.36, dy = c.y - 0.015, faceBot = dy - 0.27 * sc, cz = c.z + 0.1
  panel([[W, c.y, cz], [-W, c.y, cz], [-W, dy, dz], [W, dy, dz]], M.dash)
  panel([[W, dy, dz], [-W, dy, dz], [-W, faceBot, dz], [W, faceBot, dz]], M.face)
  panel([[W, faceBot, dz], [-W, faceBot, dz], [-W, fit.floor, c.z], [W, fit.floor, c.z]], M.shell)
  panel([[W, fit.floor, cz], [-W, fit.floor, cz], [-W, fit.floor, fit.back], [W, fit.floor, fit.back]], M.shell)
  for (const s of [1, -1]) {
    panel([[s * W, fit.floor, cz], [s * W, fit.belt, cz], [s * W, fit.belt, fit.back], [s * W, fit.floor, fit.back]], M.sheet)
    tube([s * c.w, c.y - 0.02, c.z], [s * h.w, h.y, h.z], 0.042, M.shell)
    tube([s * h.w, h.y, h.z], [s * (h.w + 0.05), fit.roof - 0.01, fit.back], 0.036, M.shell)
    tube([s * W, fit.belt, cz], [s * W, fit.belt, fit.back], 0.02, M.shell)
  }
  tube([h.w, h.y, h.z], [-h.w, h.y, h.z], 0.036, M.shell)
  panel([[h.w + 0.02, h.y, h.z], [-h.w - 0.02, h.y, h.z], [-h.w - 0.05, fit.roof, fit.back], [h.w + 0.05, fit.roof, fit.back]], M.shell)
  panel([[W, fit.floor, fit.back], [-W, fit.floor, fit.back], [-W, fit.roof, fit.back], [W, fit.roof, fit.back]], M.shell)

  // ---- roll cage ----
  const ct = 0.021, top = (s: number): P3 => [s * (h.w - 0.05), h.y - 0.04, h.z - 0.05], rear = fit.back + 0.2
  for (const s of [1, -1]) {
    tube([s * (c.w - 0.04), c.y - 0.03, c.z - 0.1], top(s), ct, M.cage)
    tube([s * (c.w - 0.03), fit.floor, c.z - 0.08], [s * (c.w - 0.04), c.y - 0.03, c.z - 0.1], ct, M.cage)
    tube(top(s), [s * (h.w - 0.02), fit.roof - 0.045, rear], ct, M.cage)
  }
  tube([W - 0.02, dy - 0.012, dz - 0.004], [-W + 0.02, dy - 0.012, dz - 0.004], 0.014, M.dash)
  tube([ex - 0.4, c.y - 0.02, c.z - 0.2], [ex - 0.46, h.y - 0.04, h.z - 0.05], 0.014, M.cage)
  tube([ex - 0.66, c.y - 0.02, c.z - 0.2], [ex - 0.58, h.y - 0.04, h.z - 0.05], 0.014, M.cage)
  const door = fit.belt - fit.floor
  for (const f of [0.08, 0.36, 0.64]) tube([W - 0.06, fit.belt - door * f, c.z - 0.1], [W - 0.06, fit.belt - door * f, rear], ct, M.cage)
  tube([-W + 0.06, fit.belt - door * 0.08, c.z - 0.1], [-W + 0.06, fit.belt - door * 0.08, rear], ct, M.cage)
  tube([-W + 0.06, fit.belt - door * 0.1, c.z - 0.1], [-W + 0.06, fit.floor + 0.1, rear], ct, M.cage)
  tube([-W + 0.06, fit.floor + 0.1, c.z - 0.1], [-W + 0.06, fit.belt - door * 0.1, rear], ct, M.cage)
  const mid = ex - 0.36 * sc
  tube([mid, h.y - 0.04, h.z - 0.05], [mid, fit.roof - 0.045, rear], ct, M.cage)
  tube([mid, h.y - 0.045, h.z - 0.03], [mid, fit.roof - 0.05, rear], 0.04, M.pad)
  tube([h.w - 0.04, h.y - 0.01, ez + 0.3], [h.w - 0.02, fit.roof - 0.05, rear], 0.04, M.pad)
  tube([mid, fit.roof - 0.06, rear], [-W + 0.28, faceBot - 0.04, dz - 0.02], ct, M.cage)

  // ---- instruments, switches, side mirror ----
  const dialW = 0.33 * sc, dialH = dialW * (192 / 512), dialAt: P3 = [ex, dy - 0.03 - dialH / 2, dz - 0.004]
  card(dialW, dialH, dialAt, M.dials)
  const tachAt = new THREE.Vector3(ex + dialW * (0.5 - 150 / 512), dialAt[1], dz - 0.007)
  const needle = new THREE.Group()
  needle.position.copy(tachAt)
  root.add(needle)
  const hand = add(new THREE.Mesh(new THREE.BoxGeometry(0.004 * sc, dialH * 0.36, 0.002), M.needle), needle)
  hand.position.y = dialH * 0.16
  card(0.21 * sc, 0.21 * sc * (144 / 384), [ex - 0.4 * sc, dy - 0.085 * sc, dz - 0.004], M.switches)
  const box = add(new THREE.Mesh(new THREE.BoxGeometry(0.17 * sc, 0.11 * sc, 0.07), M.pad))
  box.position.set(ex - 0.68 * sc, faceBot + 0.075 * sc, dz - 0.04)
  const strip = add(new THREE.Mesh(new THREE.BoxGeometry(0.15 * sc, 0.02 * sc, 0.01), M.tape))
  strip.position.set(ex - 0.68 * sc, faceBot + 0.03 * sc, dz - 0.078)
  const mirrorAt = new THREE.Vector3(W - 0.09, c.y + (h.y - c.y) * 0.4, c.z - 0.3)
  const glass = add(new THREE.Mesh(new THREE.CircleGeometry(0.058 * sc, 24), M.mirror))
  glass.position.copy(mirrorAt)
  glass.lookAt(ex, ey, ez)
  const rim = add(new THREE.Mesh(new THREE.TorusGeometry(0.06 * sc, 0.008 * sc, 8, 24), M.pad))
  rim.position.copy(mirrorAt)
  rim.quaternion.copy(glass.quaternion)
  tube([W - 0.03, mirrorAt.y - 0.02, mirrorAt.z + 0.05], [mirrorAt.x, mirrorAt.y, mirrorAt.z + 0.012], 0.008, M.cage)

  batchStatic(fixed, [glass])

  // ---- steering wheel: local +z points at the driver, +x to the driver's right ----
  const R = WHEEL_R * sc, centre = new THREE.Vector3(ex, ey - 0.3 * sc, ez + 0.42 * sc)
  const axis = new THREE.Vector3(0, Math.sin(WHEEL_TILT), -Math.cos(WHEEL_TILT)), right = new THREE.Vector3(-1, 0, 0), upW = new THREE.Vector3().crossVectors(axis, right)
  const column = new THREE.Group()
  column.position.copy(centre)
  column.quaternion.setFromRotationMatrix(new THREE.Matrix4().makeBasis(right, upW, axis))
  root.add(column)
  const shaft = add(new THREE.Mesh(new THREE.CylinderGeometry(0.016, 0.016, 0.34, 10).rotateX(Math.PI / 2), M.alloy), column)
  shaft.position.z = -0.19
  const collar = add(new THREE.Mesh(new THREE.CylinderGeometry(0.03, 0.03, 0.05, 14).rotateX(Math.PI / 2), M.pad), column)
  collar.position.z = -0.03
  const spin = new THREE.Group()
  column.add(spin)
  const still = new THREE.Group()
  spin.add(still)
  add(new THREE.Mesh(new THREE.TorusGeometry(R, 0.017 * sc, 12, 44), M.grip), still)
  const mark = add(new THREE.Mesh(new THREE.TorusGeometry(R, 0.0185 * sc, 10, 6, 0.17), M.tape), still)
  mark.rotation.z = Math.PI / 2 - 0.085
  const hub = add(new THREE.Mesh(new THREE.CylinderGeometry(0.036 * sc, 0.036 * sc, 0.012, 18).rotateX(Math.PI / 2), M.alloy), still)
  hub.position.z = -0.008
  for (const a of [0, Math.PI, -Math.PI / 2]) {
    const spoke = add(new THREE.Mesh(new THREE.BoxGeometry(R - 0.01, 0.03 * sc, 0.004), M.alloy), still)
    spoke.position.set(Math.cos(a) * R * 0.5, Math.sin(a) * R * 0.5, -0.008)
    spoke.rotation.z = a
  }
  // gloves grip the rim at about ten and two and turn with it
  const grips = [Math.PI - 0.22, 0.22]
  for (const a of grips) {
    const fist = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.032 * sc, 0.04 * sc, 4, 10), M.glove), still)
    fist.position.set(Math.cos(a) * R, Math.sin(a) * R, 0.012)
    fist.rotation.z = a
    fist.scale.set(1.05, 1, 1.25)
    const t = a + (Math.cos(a) > 0 ? 0.3 : -0.3), thumb = add(new THREE.Mesh(new THREE.CapsuleGeometry(0.011 * sc, 0.035 * sc, 4, 8), M.glove), still)
    thumb.position.set(Math.cos(t) * (R - 0.004 * sc), Math.sin(t) * (R - 0.004 * sc), 0.024 * sc)
    thumb.rotation.z = t
  }
  batchStatic(still)

  // forearms run from fixed elbows to the wrists
  const elbows = [new THREE.Vector3(ex + 0.27 * sc, ey - 0.4 * sc, ez + 0.08 * sc), new THREE.Vector3(ex - 0.27 * sc, ey - 0.4 * sc, ez + 0.08 * sc)]
  const arms = elbows.map(() => {
    const g = new THREE.Group()
    root.add(g)
    const sleeve = add(new THREE.Mesh(new THREE.CylinderGeometry(0.03 * sc, 0.046 * sc, 1, 12), M.sleeve), g)
    sleeve.position.y = 0.5
    const cuff = add(new THREE.Mesh(new THREE.CylinderGeometry(0.033 * sc, 0.034 * sc, 0.1, 12), M.cuff), g)
    cuff.position.y = 0.94
    return g
  })

  const eye = new THREE.Object3D(), ahead = new THREE.Object3D()
  eye.position.set(ex, ey, ez)
  ahead.position.set(ex, ey - Math.tan(COCKPIT_PITCH) * 20, ez + 20)
  root.add(eye, ahead)

  let shown = 0, rev = 0
  const wrist = new THREE.Vector3(), dir = new THREE.Vector3(), q = new THREE.Quaternion()
  const place = () => {
    spin.rotation.z = shown
    grips.forEach((a, i) => {
      const t = a + shown
      wrist.copy(centre).addScaledVector(right, Math.cos(t) * R).addScaledVector(upW, Math.sin(t) * R).addScaledVector(axis, 0.04 * sc)
      dir.subVectors(wrist, elbows[i])
      const len = dir.length()
      arms[i].position.copy(elbows[i])
      arms[i].quaternion.setFromUnitVectors(UP, dir.normalize())
      arms[i].scale.set(1, len, 1)
    })
    needle.rotation.z = rev * Math.PI * 1.5 - Math.PI * 0.75
  }
  place()

  return {
    root,
    fit,
    wheelAngle: () => shown,
    pose(pos, look, up) {
      root.updateWorldMatrix(true, true)
      eye.getWorldPosition(pos)
      ahead.getWorldPosition(look)
      up.set(0, 1, 0).applyQuaternion(root.getWorldQuaternion(q))
    },
    update(wheel, rpm, dt) {
      const target = Math.max(-WHEEL_MAX, Math.min(WHEEL_MAX, wheel))
      shown += (target - shown) * (1 - Math.exp(-dt * 30))
      rev += (Math.max(0, Math.min(1, rpm / REDLINE)) - rev) * (1 - Math.exp(-dt * 12))
      place()
    },
    dispose() {
      root.removeFromParent()
      root.traverse((o) => {
        const m = o as THREE.Mesh
        if (!m.isMesh) return
        m.geometry.dispose()
      })
      for (const m of Object.values(M)) {
        ;(m as THREE.MeshBasicMaterial).map?.dispose()
        m.dispose()
      }
    },
  }
}
