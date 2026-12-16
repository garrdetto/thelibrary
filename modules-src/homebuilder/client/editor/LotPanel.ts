import type { Engine } from '../wasm/Engine'
import { GradeMode, LAWN_PATTERNS } from '../wasm/Protocol'
import type { LawnPatternKey, LawnSettings } from '../wasm/Protocol'
import { terrainGrid } from '../../shared/project'

export type GroundPoint = { x: number; y: number; z: number }

export type LotHooks = {
  engine: Engine
  /** The graded ground under a pointer, or null off the ground. */
  groundAt: (event: { clientX: number; clientY: number }) => GroundPoint | null
  announce: (text: string) => void
  status: (text: string) => void
  /** Called as grading starts (so the editor can drop other tools) and stops. */
  grading: (on: boolean) => void
  opened: () => void
  /** Ends any other edit in progress (a drag, a drawing, an item preview) before the panel starts one of its own. */
  settleOthers: () => void
}

const modeNames: Record<number, string> = {
  [GradeMode.Raise]: 'Raise',
  [GradeMode.Lower]: 'Lower',
  [GradeMode.Flatten]: 'Flatten',
  [GradeMode.Smooth]: 'Smooth',
  [GradeMode.Level]: 'Level',
  [GradeMode.Slope]: 'Slope',
}

const modeHints: Record<number, string> = {
  [GradeMode.Raise]: 'Press and hold on the ground to build it up.',
  [GradeMode.Lower]: 'Press and hold on the ground to dig it down.',
  [GradeMode.Flatten]: 'Press where the height is right, then paint to bring the ground around it to that height.',
  [GradeMode.Smooth]: 'Paint over bumps and ridges to soften them.',
  [GradeMode.Level]: 'Paint a level pad at the height set below.',
  [GradeMode.Slope]: 'Drag from the top of the grade to its foot: an even slope from the ground there to the height set below.',
}

const defaultLawn: LawnSettings = { pattern: 'stripes', length: 0.06, stripe: 1, angle: 0 }

type Stroke = {
  pointerId: number
  mode: number
  start: [number, number]
  startHeight: number
  at: [number, number]
  /** Where the last dab landed: the path is painted on from here. */
  painted: [number, number]
  /** The pointer is off the ground (above the horizon): the brush rests until it is back. */
  lost: boolean
  last: number
  frame: number
}

/** The lot panel: grading brushes for the ground, and how the lawn is mown. Grading strokes undo as one step each. */
export class LotPanel {
  mode: number | null = null
  private stroke: Stroke | null = null
  private lawnOpen = false
  /** The lot's grading cell: a brush never grades less than three quarters of one around its centre. */
  private cell = 0.5
  /** Half the lot's size (metres): dabs only matter on the grid, which is at most a cell wider. */
  private half: [number, number] = [15, 12]
  /** The lawn as the document holds it; a control only changes its own setting, so the rest keep their exact values. */
  private lawn: LawnSettings = defaultLawn
  private readonly modeButtons: HTMLButtonElement[]
  private readonly radius: HTMLInputElement
  private readonly strength: HTMLInputElement
  private readonly height: HTMLInputElement
  private readonly contours: HTMLInputElement
  private readonly hint: HTMLElement
  private readonly lawnInputs: { pattern: HTMLSelectElement; length: HTMLInputElement; stripe: HTMLInputElement; angle: HTMLInputElement }

  constructor(
    private readonly panel: HTMLElement,
    private readonly toggle: HTMLButtonElement,
    private readonly hooks: LotHooks,
  ) {
    const input = (id: string) => panel.querySelector(`#${id}`) as HTMLInputElement
    this.modeButtons = [...panel.querySelectorAll<HTMLButtonElement>('[data-grade]')]
    this.radius = input('lot-radius')
    this.strength = input('lot-strength')
    this.height = input('lot-height')
    this.contours = input('lot-contours')
    this.hint = panel.querySelector('#lot-hint') as HTMLElement
    this.lawnInputs = {
      pattern: panel.querySelector('#lawn-pattern') as HTMLSelectElement,
      length: input('lawn-length'),
      stripe: input('lawn-stripe'),
      angle: input('lawn-angle'),
    }
    for (const button of this.modeButtons) {
      button.addEventListener('click', () => {
        const mode = Number(button.dataset.grade)
        this.setMode(this.mode === mode ? null : mode)
      })
    }
    this.contours.addEventListener('change', () => this.sendOverlay())
    for (const range of [this.radius, this.strength, this.lawnInputs.length, this.lawnInputs.stripe, this.lawnInputs.angle]) {
      range.addEventListener('input', () => this.showValues())
    }
    this.radius.addEventListener('input', () => this.sendOverlay())
    // Dragging a lawn slider previews the change live and keeps it as one undo step when let go.
    for (const field of ['length', 'stripe', 'angle'] as const) {
      this.lawnInputs[field].addEventListener('input', () => this.previewLawn(field))
      // A drag the browser cuts short may never send change; letting go, losing the pointer or the focus all end it.
      for (const end of ['change', 'pointerup', 'pointercancel', 'lostpointercapture', 'blur'] as const) {
        this.lawnInputs[field].addEventListener(end, () => this.commitLawn())
      }
    }
    this.lawnInputs.pattern.addEventListener('change', () => {
      this.previewLawn('pattern')
      this.commitLawn()
      this.hooks.announce(`Lawn mown in ${this.lawnInputs.pattern.selectedOptions[0]?.textContent?.toLowerCase() ?? 'a new pattern'}.`)
    })
    this.toggle.addEventListener('click', () => this.show(this.panel.hidden))
    ;(panel.querySelector('#lot-close') as HTMLButtonElement).addEventListener('click', () => this.show(false))
    panel.addEventListener('keydown', (event) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      if (this.mode !== null) this.setMode(null)
      else this.show(false)
    })
    this.showValues()
  }

  get open() {
    return !this.panel.hidden
  }

  get grading() {
    return this.mode !== null
  }

  get stroking() {
    return this.stroke !== null
  }

  /** A stroke or a lawn slider drag holds an open edit. */
  get busy() {
    return this.stroke !== null || this.lawnOpen
  }

  /** Ends whatever edit is open: a stroke is dropped, a lawn change is kept. */
  settle() {
    this.cancelStroke()
    this.commitLawn()
  }

  show(open: boolean) {
    if (!open) {
      this.settle()
      this.setMode(null)
    }
    this.panel.hidden = !open
    this.toggle.setAttribute('aria-expanded', String(open))
    if (open) {
      this.refresh()
      this.hooks.opened()
      this.modeButtons[0]?.focus({ preventScroll: true })
    }
  }

  setMode(mode: number | null) {
    this.commitLawn()
    if (mode === this.mode) return
    this.cancelStroke()
    this.mode = mode
    for (const button of this.modeButtons) button.setAttribute('aria-pressed', String(Number(button.dataset.grade) === mode))
    this.hint.textContent = mode === null ? 'Choose a brush to grade the ground.' : modeHints[mode]
    // Level and Slope set the ground to a height outright, so strength does not apply to them.
    const absolute = mode === GradeMode.Level || mode === GradeMode.Slope
    this.strength.disabled = absolute
    this.strength.title = absolute ? 'Level and Slope set the ground to the height given, at full strength.' : ''
    this.hooks.grading(mode !== null)
    if (mode !== null) {
      this.hooks.status(`${modeNames[mode]}: ${modeHints[mode]} Escape stops grading.`)
      this.hooks.announce(`${modeNames[mode]} brush.`)
    } else {
      this.hooks.status('')
    }
    this.sendOverlay()
  }

  /** Reads the lawn back from the document (after undo, redo or opening a project). */
  refresh() {
    if (this.panel.hidden || this.lawnOpen) return
    let lawn = defaultLawn
    try {
      const parsed = JSON.parse(this.hooks.engine.serialize()) as { lot?: { width?: number; depth?: number; lawn?: Partial<LawnSettings> } }
      lawn = { ...defaultLawn, ...parsed.lot?.lawn }
      const width = Number(parsed.lot?.width) || 30
      const depth = Number(parsed.lot?.depth) || 24
      this.cell = terrainGrid(width, depth).cell
      this.half = [width / 2, depth / 2]
      this.showValues()
    } catch {
      lawn = defaultLawn
    }
    this.lawn = { ...lawn, pattern: LAWN_PATTERNS.includes(lawn.pattern) ? lawn.pattern : 'stripes' }
    this.lawnInputs.pattern.value = this.lawn.pattern
    this.lawnInputs.length.value = String(lawn.length)
    this.lawnInputs.stripe.value = String(lawn.stripe)
    this.lawnInputs.angle.value = String(lawn.angle)
    this.showValues()
  }

  /** The ring under the cursor while a brush is chosen. */
  hover(point: GroundPoint | null) {
    if (this.mode === null) return
    this.sendOverlay(point)
  }

  begin(event: PointerEvent, point: GroundPoint) {
    if (this.mode === null) return
    this.settle()
    const engine = this.hooks.engine
    engine.begin()
    this.stroke = {
      pointerId: event.pointerId,
      mode: this.mode,
      start: [point.x, point.z],
      startHeight: point.y,
      at: [point.x, point.z],
      painted: [point.x, point.z],
      lost: false,
      last: performance.now(),
      frame: 0,
    }
    this.sendOverlay(point)
    if (this.mode !== GradeMode.Slope) {
      this.dab(1)
      this.stroke.frame = requestAnimationFrame(this.tick)
    }
  }

  move(point: GroundPoint | null) {
    const stroke = this.stroke
    if (!stroke) return
    if (!point) {
      stroke.lost = true
      this.sendOverlay(null)
      return
    }
    stroke.at = [point.x, point.z]
    if (stroke.lost) {
      // Back on the ground: carry on from here, not across where the pointer was off it.
      stroke.lost = false
      stroke.painted = [...stroke.at]
      if (stroke.mode !== GradeMode.Slope) this.dab(1)
    }
    this.sendOverlay(point)
    if (stroke.mode !== GradeMode.Slope) {
      this.paintTo(stroke.at, false)
      return
    }
    const engine = this.hooks.engine
    // A slope is redrawn whole from the start of the drag each time, so it always runs straight from start to cursor.
    engine.cancel()
    engine.begin()
    engine.grade({
      mode: GradeMode.Slope,
      from: stroke.start,
      to: stroke.at,
      fromHeight: stroke.startHeight,
      toHeight: this.targetHeight(),
      radius: this.brushRadius(),
      strength: 1,
    })
    engine.flush()
  }

  /** Ends the stroke where the pointer was let go, which may be past the last move the browser reported. */
  end(pointerId: number, release: { point: GroundPoint | null } | null = null): boolean {
    const stroke = this.stroke
    if (!stroke || stroke.pointerId !== pointerId) return false
    // A release that moved off the ground leaves the stroke where it last touched it, painting nothing more.
    if (release) this.move(release.point)
    cancelAnimationFrame(stroke.frame)
    // The stroke reaches where the pointer was let go, even if no frame ran since it last moved.
    if (stroke.mode !== GradeMode.Slope && !stroke.lost) this.paintTo(stroke.at, true)
    this.stroke = null
    this.hooks.engine.commit()
    this.hooks.engine.flush()
    this.hooks.announce(`${modeNames[stroke.mode]} done.`)
    return true
  }

  cancelStroke(): boolean {
    const stroke = this.stroke
    if (!stroke) return false
    cancelAnimationFrame(stroke.frame)
    this.stroke = null
    this.hooks.engine.cancel()
    this.hooks.engine.flush()
    this.hooks.announce('Grading cancelled.')
    return true
  }

  /** The level a slope stroke is drawn from, or null for any other brush. */
  planeHeight(): number | null {
    return this.stroke?.mode === GradeMode.Slope ? this.stroke.startHeight : null
  }

  pointerId(): number | null {
    return this.stroke?.pointerId ?? null
  }

  private tick = (now: number) => {
    const stroke = this.stroke
    if (!stroke) return
    // Brushes work at the same rate however fast the screen refreshes.
    const elapsed = Math.min(Math.max((now - stroke.last) / (1000 / 60), 0.25), 3)
    stroke.last = now
    if (!stroke.lost) {
      this.paintTo(stroke.at, false)
      this.dab(elapsed)
    }
    stroke.frame = requestAnimationFrame(this.tick)
  }

  /**
   * Dabs along the way from the last dab to `to`, half a brush apart, so a fast drag grades its whole path; with
   * `reach` the last dab lands on `to` itself.
   */
  private paintTo(to: [number, number], reach: boolean) {
    const stroke = this.stroke
    if (!stroke) return
    const from = stroke.painted
    // Only the part of the way that can reach the grid is painted, so a drag toward the horizon stays cheap.
    const clipped = this.clipToGrid(from, to)
    if (!clipped) {
      stroke.painted = [...to]
      return
    }
    const [[x, z], [endX, endZ]] = clipped
    const dx = endX - x
    const dz = endZ - z
    const length = Math.hypot(dx, dz)
    // Spacing follows the brush the engine really uses, so even the longest drag across a lot stays a few thousand dabs.
    const spacing = Math.max(this.effectiveRadius() * 0.5, 0.1)
    const steps = Math.floor(length / spacing)
    for (let step = 1; step <= steps; step++) {
      const t = (step * spacing) / length
      this.dab(1, [x + dx * t, z + dz * t], false)
    }
    // The last dab is where painting goes on from, so moves shorter than the spacing add up instead of being lost.
    const left = Math.hypot(to[0] - endX, to[1] - endZ) > 1e-4
    if (left) stroke.painted = [...to]
    else if (steps > 0) stroke.painted = [x + (dx * steps * spacing) / length, z + (dz * steps * spacing) / length]
    if (reach && Math.hypot(to[0] - stroke.painted[0], to[1] - stroke.painted[1]) > 1e-4 && this.onGrid(to)) {
      this.dab(1, to, false)
      stroke.painted = [...to]
    }
    this.hooks.engine.flush()
  }

  /** The grid and a brush's reach around it. */
  private reach(): [number, number, number, number] {
    const margin = this.cell + this.effectiveRadius()
    return [-this.half[0] - margin, -this.half[1] - margin, this.half[0] + margin, this.half[1] + margin]
  }

  private onGrid([x, z]: [number, number]) {
    const [minX, minZ, maxX, maxZ] = this.reach()
    return x >= minX && x <= maxX && z >= minZ && z <= maxZ
  }

  /** The stretch of a segment inside the brush's reach of the grid (Liang–Barsky), or null when none is. */
  private clipToGrid(from: [number, number], to: [number, number]): [[number, number], [number, number]] | null {
    const [minX, minZ, maxX, maxZ] = this.reach()
    const dx = to[0] - from[0]
    const dz = to[1] - from[1]
    let t0 = 0
    let t1 = 1
    for (const [p, q] of [[-dx, from[0] - minX], [dx, maxX - from[0]], [-dz, from[1] - minZ], [dz, maxZ - from[1]]] as const) {
      if (p === 0) {
        if (q < 0) return null
        continue
      }
      const r = q / p
      if (p < 0) t0 = Math.max(t0, r)
      else t1 = Math.min(t1, r)
      if (t0 > t1) return null
    }
    return [
      [from[0] + dx * t0, from[1] + dz * t0],
      [from[0] + dx * t1, from[1] + dz * t1],
    ]
  }

  private dab(scale: number, at?: [number, number], flush = true) {
    const stroke = this.stroke
    if (!stroke) return
    const engine = this.hooks.engine
    const level = stroke.mode === GradeMode.Level
    if (!at) stroke.painted = [...stroke.at]
    if (stroke.mode !== GradeMode.Slope && !this.onGrid(at ?? stroke.at)) return
    engine.grade({
      mode: stroke.mode,
      from: stroke.start,
      to: at ?? stroke.at,
      fromHeight: level ? this.targetHeight() : stroke.startHeight,
      toHeight: 0,
      radius: this.brushRadius(),
      strength: Math.min(1, Number(this.strength.value) * 0.2 * scale),
    })
    if (flush) engine.flush()
  }

  private brushRadius() {
    return Math.max(0.25, Math.min(20, Number(this.radius.value) || 2))
  }

  /** The radius the engine grades with: on a large lot's coarse grid a brush always reaches the nearest sample. */
  private effectiveRadius() {
    return Math.max(this.brushRadius(), this.cell * 0.75)
  }

  private targetHeight() {
    const value = Number(this.height.value)
    return Number.isFinite(value) ? Math.max(-8, Math.min(8, value)) : 0
  }

  private sendOverlay(point: GroundPoint | null = null) {
    const contours = this.contours.checked
    const engine = this.hooks.engine
    if (this.mode !== null && point) engine.setGroundOverlay(contours, point.x, point.z, this.effectiveRadius())
    else engine.setGroundOverlay(contours)
    engine.flush()
  }

  private previewLawn(field: keyof LawnSettings) {
    const engine = this.hooks.engine
    if (!this.lawnOpen) {
      this.cancelStroke()
      this.hooks.settleOthers()
      engine.begin()
      this.lawnOpen = true
    }
    if (field === 'pattern') {
      const value = this.lawnInputs.pattern.value
      this.lawn = { ...this.lawn, pattern: (LAWN_PATTERNS as readonly string[]).includes(value) ? (value as LawnPatternKey) : 'stripes' }
    } else {
      const value = Number(this.lawnInputs[field].value)
      if (Number.isFinite(value)) this.lawn = { ...this.lawn, [field]: value }
    }
    engine.setLawn(this.lawn)
    engine.flush()
  }

  private commitLawn() {
    if (!this.lawnOpen) return
    this.lawnOpen = false
    this.hooks.engine.commit()
    this.hooks.engine.flush()
  }

  private showValues() {
    const out = (id: string, text: string) => {
      const element = this.panel.querySelector(`#${id}`)
      if (element) element.textContent = text
    }
    const wider = this.effectiveRadius() > this.brushRadius() + 1e-3
    out('lot-radius-out', `${Number(this.radius.value).toFixed(1)} m${wider ? ` (at least ${this.effectiveRadius().toFixed(1)} m on a lot this size)` : ''}`)
    out('lot-strength-out', `${Math.round(Number(this.strength.value) * 100)}%`)
    out('lawn-length-out', `${Math.round(Number(this.lawnInputs.length.value) * 100)} cm`)
    out('lawn-stripe-out', `${Number(this.lawnInputs.stripe.value).toFixed(1)} m`)
    out('lawn-angle-out', `${Math.round(Number(this.lawnInputs.angle.value))}°`)
  }
}
