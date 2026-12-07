import { Key, type ArenaEngine } from './Arena'

const KEY_BITS: Record<string, number> = {
  KeyW: Key.Forward,
  ArrowUp: Key.Forward,
  KeyS: Key.Back,
  ArrowDown: Key.Back,
  KeyA: Key.Left,
  ArrowLeft: Key.Left,
  KeyD: Key.Right,
  ArrowRight: Key.Right,
  Space: Key.Jump,
  ShiftLeft: Key.Sprint,
  ShiftRight: Key.Sprint,
}
const SPIKE = 700

export class Input {
  private keys = 0
  private buttons = 0
  private enabled = true

  constructor(private readonly engine: ArenaEngine, private readonly canvas: HTMLCanvasElement) {
    const exports = engine.exports
    window.addEventListener('keydown', event => {
      if (this.typing(event)) return
      const bit = KEY_BITS[event.code]
      if (bit) {
        if (event.code === 'Space' || event.code.startsWith('Arrow')) event.preventDefault()
        this.keys |= bit
        this.push()
      }
      if (event.repeat || !this.locked || !this.enabled) return
      switch (event.code) {
        case 'Digit1': exports.input_select(0); break
        case 'Digit2': exports.input_select(1); break
        case 'Digit3': exports.input_select(2); break
        case 'Digit4': exports.input_select(3); break
        case 'KeyQ': exports.input_cycle(1); break
        case 'KeyR': exports.input_reload(); break
        case 'KeyG': exports.input_grenade(); break
      }
    })
    window.addEventListener('keyup', event => {
      const bit = KEY_BITS[event.code]
      if (!bit) return
      this.keys &= ~bit
      this.push()
    })
    window.addEventListener('blur', () => this.reset())
    canvas.addEventListener('contextmenu', event => event.preventDefault())
    const buttons = (event: MouseEvent) => {
      this.buttons = this.locked && this.enabled ? event.buttons : 0
      this.push()
    }
    canvas.addEventListener('mousedown', buttons)
    window.addEventListener('mouseup', buttons)
    document.addEventListener('mousemove', event => {
      if (!this.locked || !this.enabled) return
      const dx = event.movementX, dy = event.movementY
      if (Math.abs(dx) > SPIKE || Math.abs(dy) > SPIKE) return
      if (dx || dy) exports.input_look(dx, dy)
      if (event.buttons !== this.buttons) buttons(event)
    })
    canvas.addEventListener('wheel', event => {
      if (!this.locked || !this.enabled) return
      event.preventDefault()
      if (engine.readout().scoped === 2) exports.input_zoom_step()
      else exports.input_cycle(event.deltaY > 0 ? 1 : -1)
    }, { passive: false })
    canvas.addEventListener('click', () => this.lock())
    document.addEventListener('pointerlockchange', () => {
      document.body.classList.toggle('locked', this.locked)
      if (!this.locked) {
        this.buttons = 0
        this.push()
      }
    })
  }

  private typing(event: KeyboardEvent): boolean {
    const target = event.target as HTMLElement | null
    return Boolean(target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT'))
  }

  get locked(): boolean {
    return document.pointerLockElement === this.canvas
  }

  lock(): void {
    if (this.locked) return
    const request = this.canvas.requestPointerLock as unknown as (options?: { unadjustedMovement?: boolean }) => Promise<void> | void
    try {
      const result = request.call(this.canvas, { unadjustedMovement: true })
      if (result && typeof (result as Promise<void>).catch === 'function') {
        ;(result as Promise<void>).catch(() => {
          try {
            const fallback = request.call(this.canvas)
            if (fallback && typeof (fallback as Promise<void>).catch === 'function') (fallback as Promise<void>).catch(() => this.canvas.focus())
          } catch {
            this.canvas.focus()
          }
        })
      }
    } catch {
      this.canvas.focus()
    }
  }

  setEnabled(enabled: boolean): void {
    this.enabled = enabled
    if (!enabled) this.reset()
  }

  reset(): void {
    this.keys = 0
    this.buttons = 0
    this.push()
  }

  private push(): void {
    let bits = this.keys
    if (this.enabled && this.locked) {
      if (this.buttons & 1) bits |= Key.Fire
      if (this.buttons & 2) bits |= Key.Aim
    }
    this.engine.exports.input_keys(bits)
  }
}
