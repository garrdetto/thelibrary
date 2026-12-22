import type { InputDeltas } from '../wasm/Protocol'

const ORBIT_PER_PIXEL = 0.006
const PAN_PER_PIXEL = 0.0016
const ZOOM_PER_WHEEL = 0.0012
const KEY_ORBIT = 0.04
const KEY_ZOOM = 0.08

export class CameraInput {
  private deltas: InputDeltas = { orbitX: 0, orbitY: 0, panX: 0, panY: 0, zoom: 0 }
  private pointers = new Map<number, { x: number; y: number }>()
  private pinchDistance = 0
  private panning = false

  constructor(private readonly element: HTMLElement) {
    element.addEventListener('pointerdown', this.onPointerDown)
    element.addEventListener('pointermove', this.onPointerMove)
    element.addEventListener('pointerup', this.onPointerUp)
    element.addEventListener('pointercancel', this.onPointerUp)
    element.addEventListener('wheel', this.onWheel, { passive: false })
    element.addEventListener('keydown', this.onKeyDown)
    element.addEventListener('contextmenu', (event) => event.preventDefault())
  }

  take(): InputDeltas {
    const out = this.deltas
    this.deltas = { orbitX: 0, orbitY: 0, panX: 0, panY: 0, zoom: 0 }
    return out
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button === 1) event.preventDefault()
    this.element.focus({ preventScroll: true })
    this.element.setPointerCapture(event.pointerId)
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    // Left or right drag orbits; the middle button or Shift pans.
    this.panning = event.button === 1 || event.shiftKey
    if (this.pointers.size === 2) this.pinchDistance = this.currentPinch()
  }

  private onPointerMove = (event: PointerEvent) => {
    const previous = this.pointers.get(event.pointerId)
    if (!previous) return
    const dx = event.clientX - previous.x
    const dy = event.clientY - previous.y
    this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY })
    if (this.pointers.size >= 2) {
      const distance = this.currentPinch()
      if (this.pinchDistance > 0 && distance > 0) this.deltas.zoom += Math.log(this.pinchDistance / distance)
      this.pinchDistance = distance
      this.deltas.panX += (dx / this.pointers.size) * PAN_PER_PIXEL
      this.deltas.panY += (dy / this.pointers.size) * PAN_PER_PIXEL
      return
    }
    if (this.panning) {
      this.deltas.panX += dx * PAN_PER_PIXEL
      this.deltas.panY += dy * PAN_PER_PIXEL
    } else {
      this.deltas.orbitX += dx * ORBIT_PER_PIXEL
      this.deltas.orbitY += dy * ORBIT_PER_PIXEL
    }
  }

  private onPointerUp = (event: PointerEvent) => {
    this.pointers.delete(event.pointerId)
    if (this.pointers.size < 2) this.pinchDistance = 0
  }

  private onWheel = (event: WheelEvent) => {
    event.preventDefault()
    const scale = event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1
    this.deltas.zoom += event.deltaY * scale * ZOOM_PER_WHEEL
  }

  private onKeyDown = (event: KeyboardEvent) => {
    switch (event.key) {
      case 'ArrowLeft': this.deltas.orbitX -= KEY_ORBIT * 4; break
      case 'ArrowRight': this.deltas.orbitX += KEY_ORBIT * 4; break
      case 'ArrowUp': this.deltas.orbitY += KEY_ORBIT * 2; break
      case 'ArrowDown': this.deltas.orbitY -= KEY_ORBIT * 2; break
      case '+': case '=': this.deltas.zoom -= KEY_ZOOM; break
      case '-': case '_': this.deltas.zoom += KEY_ZOOM; break
      default: return
    }
    event.preventDefault()
  }

  private currentPinch(): number {
    const points = [...this.pointers.values()]
    if (points.length < 2) return 0
    return Math.hypot(points[0].x - points[1].x, points[0].y - points[1].y)
  }
}
