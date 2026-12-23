import manifest from '../../shared/assets.json'
import type { Engine, WalkState } from '../wasm/Engine'

const PERSON_KEY = 'tl-homebuilder-person'
const EYES_KEY = 'tl-homebuilder-eyes'
const LOOK_PER_PIXEL = 0.0042
const LOCKED_PER_PIXEL = 0.0022
const TURN_PER_SECOND = 2.1
const ZOOM_PER_WHEEL = 0.0011
const STICK_REACH = 52

type Drag = { x: number; y: number; moved: number; stick: boolean }

export type WalkHooks = {
  announce: (text: string) => void
  /** Ends any edit in progress; the property is only walked, not changed. */
  prepare: () => void
  /** Called after walking starts and after it ends. */
  changed: (walking: boolean) => void
}

const moveKeys: Record<string, [number, number]> = {
  KeyW: [0, 1], ArrowUp: [0, 1], KeyS: [0, -1], ArrowDown: [0, -1], KeyA: [-1, 0], KeyD: [1, 0],
}

function stored(key: string): string | null {
  try {
    return localStorage.getItem(key)
  } catch {
    return null
  }
}

function store(key: string, value: string) {
  try {
    localStorage.setItem(key, value)
  } catch {}
}

const inField = (target: EventTarget | null) => target instanceof HTMLElement && target.closest('input,select,textarea,dialog') !== null

/** "View as human": a person walks the property, steered with keys, mouse, touch or both, seen from behind or through their eyes. */
export class WalkMode {
  active = false
  state: WalkState | null = null

  private readonly bar = document.getElementById('walk-bar') as HTMLElement
  private readonly pad = document.getElementById('walk-pad') as HTMLElement
  private readonly stick = document.getElementById('walk-stick') as HTMLElement
  private readonly person = document.getElementById('walk-person') as HTMLSelectElement
  private readonly eyesButton = document.getElementById('walk-eyes') as HTMLButtonElement
  private readonly jogButton = document.getElementById('walk-jog') as HTMLButtonElement
  private readonly hint = document.getElementById('walk-hint') as HTMLElement
  private readonly startButtons = [...document.querySelectorAll<HTMLButtonElement>('[data-walk-start]')]
  private readonly steady = window.matchMedia('(prefers-reduced-motion: reduce)')
  private readonly held = new Set<string>()
  private readonly drags = new Map<number, Drag>()
  private readonly stickMove = { x: 0, y: 0 }
  private readonly look = { x: 0, y: 0 }
  private zoom = 0
  private jogging = false
  private eyes = stored(EYES_KEY) === '1'
  private last = 0
  private returnFocus: HTMLElement | null = null

  constructor(private readonly engine: Engine, private readonly hooks: WalkHooks) {
    for (const group of ['Women', 'Men']) {
      const list = document.createElement('optgroup')
      list.label = group
      manifest.people.forEach((entry, index) => {
        if (entry.group === group) list.append(new Option(entry.label, String(index)))
      })
      this.person.append(list)
    }
    const saved = manifest.people.findIndex((entry) => entry.key === stored(PERSON_KEY))
    this.person.value = String(Math.max(saved, 0))
    this.person.addEventListener('change', () => {
      store(PERSON_KEY, manifest.people[Number(this.person.value)]?.key ?? '')
      if (this.active) this.engine.walkStart(Number(this.person.value))
    })
    for (const button of this.startButtons) button.addEventListener('click', () => this.start())
    document.getElementById('walk-leave')?.addEventListener('click', () => this.stop())
    this.eyesButton.addEventListener('click', () => this.setEyes(!this.eyes))
    this.jogButton.addEventListener('click', () => this.setJog(!this.jogging))
    this.pad.addEventListener('pointerdown', this.onPointerDown)
    this.pad.addEventListener('pointermove', this.onPointerMove)
    this.pad.addEventListener('pointerup', this.onPointerUp)
    this.pad.addEventListener('pointercancel', this.onPointerUp)
    this.pad.addEventListener('contextmenu', (event) => event.preventDefault())
    this.pad.addEventListener('wheel', (event) => {
      event.preventDefault()
      this.zoom += event.deltaY * (event.deltaMode === 1 ? 33 : event.deltaMode === 2 ? 400 : 1) * ZOOM_PER_WHEEL
    }, { passive: false })
    document.addEventListener('mousemove', (event) => {
      if (!this.active || document.pointerLockElement !== this.pad) return
      this.look.x += event.movementX * LOCKED_PER_PIXEL
      this.look.y -= event.movementY * LOCKED_PER_PIXEL
    })
    document.addEventListener('pointerlockchange', () => this.showHint())
    // Capture, so the editor's own shortcuts do not run while someone walks.
    window.addEventListener('keydown', this.onKey, { capture: true })
    window.addEventListener('keyup', (event) => this.held.delete(event.code), { capture: true })
    window.addEventListener('blur', () => this.release())
    this.setEyes(this.eyes, true)
    this.setJog(false)
  }

  start() {
    if (this.active) return
    this.hooks.prepare()
    if (!this.engine.walkStart(Number(this.person.value))) {
      this.hooks.announce('Finish the change you are making first.')
      return
    }
    this.returnFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null
    this.active = true
    this.last = 0
    this.release()
    document.body.classList.add('walking')
    this.bar.hidden = false
    this.pad.hidden = false
    this.pad.focus({ preventScroll: true })
    this.showHint()
    this.hooks.changed(true)
    this.hooks.announce('Walking the property. W, A, S and D or the arrow keys walk, Shift jogs, V changes the view, Escape goes back to building.')
  }

  stop() {
    if (!this.active) return
    this.active = false
    this.state = null
    this.release()
    if (document.pointerLockElement === this.pad) document.exitPointerLock()
    this.engine.walkStop()
    document.body.classList.remove('walking')
    this.bar.hidden = true
    this.pad.hidden = true
    this.returnFocus?.focus({ preventScroll: true })
    this.hooks.changed(false)
    this.hooks.announce('Back to building.')
  }

  /** Sends this frame's steering to the engine. */
  update(now: number) {
    const seconds = this.last ? Math.min((now - this.last) / 1000, 0.1) : 0
    this.last = now
    let x = this.stickMove.x
    let y = this.stickMove.y
    for (const code of this.held) {
      const move = moveKeys[code]
      if (!move) continue
      x += move[0]
      y += move[1]
    }
    if (this.held.has('ArrowLeft') || this.held.has('KeyQ')) this.look.x -= TURN_PER_SECOND * seconds
    if (this.held.has('ArrowRight') || this.held.has('KeyE')) this.look.x += TURN_PER_SECOND * seconds
    const length = Math.hypot(x, y)
    if (length > 1) {
      x /= length
      y /= length
    }
    const jog = this.jogging || this.held.has('ShiftLeft') || this.held.has('ShiftRight')
    this.engine.walkInput({ x, y }, this.look, this.zoom, { jog, eyes: this.eyes, steady: this.steady.matches })
    this.look.x = 0
    this.look.y = 0
    this.zoom = 0
    const ready = this.state?.ready
    this.state = this.engine.walkState()
    if (this.state?.ready !== ready) this.showHint()
  }

  private setEyes(on: boolean, quiet = false) {
    this.eyes = on
    store(EYES_KEY, on ? '1' : '0')
    this.eyesButton.setAttribute('aria-pressed', String(on))
    if (!quiet) this.hooks.announce(on ? 'Looking through their eyes.' : 'Seen from behind.')
  }

  private setJog(on: boolean) {
    this.jogging = on
    this.jogButton.setAttribute('aria-pressed', String(on))
  }

  private release() {
    this.held.clear()
    this.drags.clear()
    this.stickMove.x = 0
    this.stickMove.y = 0
    this.look.x = 0
    this.look.y = 0
    this.stick.hidden = true
  }

  private showHint() {
    if (!this.state?.ready) this.hint.textContent = 'Getting them ready…'
    else if (document.pointerLockElement === this.pad) this.hint.textContent = 'WASD walk · Shift jog · mouse looks · V view · Esc frees the mouse'
    else if (window.matchMedia('(hover: none)').matches) this.hint.textContent = 'Left side walks · right side looks'
    else this.hint.textContent = 'WASD or arrows walk · Shift jog · drag or click to look · V view · Esc leaves'
  }

  private onKey = (event: KeyboardEvent) => {
    if (!this.active) return
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.stop()
      return
    }
    if (event.key === 'Tab' || ((event.ctrlKey || event.metaKey) && event.key.toLowerCase() === 's')) return
    if (inField(event.target)) return
    const onButton = event.target instanceof HTMLButtonElement && (event.key === 'Enter' || event.key === ' ')
    if (onButton) return
    event.stopImmediatePropagation()
    if (event.ctrlKey || event.metaKey || event.altKey) return
    if (event.code === 'KeyV' && !event.repeat) this.setEyes(!this.eyes)
    if (moveKeys[event.code] || ['ArrowLeft', 'ArrowRight', 'KeyQ', 'KeyE', 'ShiftLeft', 'ShiftRight'].includes(event.code)) {
      this.held.add(event.code)
      event.preventDefault()
    }
  }

  private onPointerDown = (event: PointerEvent) => {
    this.pad.focus({ preventScroll: true })
    if (document.pointerLockElement === this.pad) return
    this.pad.setPointerCapture(event.pointerId)
    const box = this.pad.getBoundingClientRect()
    const stick = event.pointerType === 'touch' && event.clientX - box.left < box.width * 0.42 && ![...this.drags.values()].some((drag) => drag.stick)
    this.drags.set(event.pointerId, { x: event.clientX, y: event.clientY, moved: 0, stick })
    if (stick) {
      this.stick.hidden = false
      this.stick.style.left = `${event.clientX - box.left}px`
      this.stick.style.top = `${event.clientY - box.top}px`
      this.stick.style.setProperty('--x', '0px')
      this.stick.style.setProperty('--y', '0px')
    }
  }

  private onPointerMove = (event: PointerEvent) => {
    const drag = this.drags.get(event.pointerId)
    if (!drag) return
    const dx = event.clientX - drag.x
    const dy = event.clientY - drag.y
    if (drag.stick) {
      const length = Math.max(Math.hypot(dx, dy), 1e-3)
      const reach = Math.min(length, STICK_REACH) / length
      this.stickMove.x = (dx * reach) / STICK_REACH
      this.stickMove.y = (-dy * reach) / STICK_REACH
      this.stick.style.setProperty('--x', `${dx * reach}px`)
      this.stick.style.setProperty('--y', `${dy * reach}px`)
      return
    }
    drag.x = event.clientX
    drag.y = event.clientY
    drag.moved += Math.abs(dx) + Math.abs(dy)
    this.look.x += dx * LOOK_PER_PIXEL
    this.look.y -= dy * LOOK_PER_PIXEL
  }

  private onPointerUp = (event: PointerEvent) => {
    const drag = this.drags.get(event.pointerId)
    this.drags.delete(event.pointerId)
    if (!drag) return
    if (drag.stick) {
      this.stickMove.x = 0
      this.stickMove.y = 0
      this.stick.hidden = true
      return
    }
    // A plain click hands the mouse over to looking around; Escape gives it back.
    if (event.type === 'pointerup' && event.pointerType === 'mouse' && drag.moved < 4 && this.pad.requestPointerLock) {
      void Promise.resolve(this.pad.requestPointerLock() as unknown as Promise<void> | undefined).catch(() => {})
    }
  }
}
