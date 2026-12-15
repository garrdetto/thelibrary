import type { Engine } from '../wasm/Engine'
import { PickFlags, PickKind } from '../wasm/Protocol'
import type { DocState, ObjectRecord, PickHit } from '../wasm/Protocol'
import { finishes } from './finishes'

const SNAP = 0.05
const DRAG_THRESHOLD = 4
const NUDGE = 0.05
const NUDGE_FAR = 0.5
const ROTATE_STEP = 15

export type EditorHooks = {
  announce: (text: string) => void
  leaveView: () => void
}

type Drag = {
  pointerId: number
  startX: number
  startY: number
  offset: [number, number]
  original: ObjectRecord
  active: boolean
}

const snap = (value: number, step: number) => Math.round(value / step) * step
const round = (value: number) => Math.round(value * 1000) / 1000

export class BuildEditor {
  doc: DocState = { revision: 0, objectCount: 0, canUndo: false, canRedo: false, inTransaction: false, selected: 0 }
  selection: ObjectRecord | null = null
  lastPick: PickHit | null = null
  private drag: Drag | null = null
  private pendingSelect = new Map<number, string>()
  private readonly fields: Record<'x' | 'z' | 'y' | 'yaw' | 'w' | 'd' | 'h', HTMLInputElement>
  private readonly finish: HTMLSelectElement
  private readonly inspector: HTMLElement
  private readonly buttons: Record<'undo' | 'redo' | 'delete' | 'duplicate', HTMLButtonElement>

  constructor(private readonly engine: Engine, private readonly canvas: HTMLCanvasElement, private readonly hooks: EditorHooks) {
    const input = (id: string) => document.getElementById(id) as HTMLInputElement
    this.fields = { x: input('f-x'), z: input('f-z'), y: input('f-y'), yaw: input('f-yaw'), w: input('f-w'), d: input('f-d'), h: input('f-h') }
    this.finish = document.getElementById('f-finish') as HTMLSelectElement
    this.inspector = document.getElementById('inspector') as HTMLElement
    const button = (id: string) => document.getElementById(id) as HTMLButtonElement
    this.buttons = { undo: button('btn-undo'), redo: button('btn-redo'), delete: button('btn-delete'), duplicate: button('btn-duplicate') }

    for (const [index, finish] of finishes.entries()) this.finish.append(new Option(finish.label, String(index)))

    canvas.addEventListener('pointerdown', this.onPointerDown, { capture: true })
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    canvas.addEventListener('keydown', this.onCanvasKey, { capture: true })
    window.addEventListener('keydown', this.onGlobalKey)

    for (const field of Object.values(this.fields)) {
      field.addEventListener('change', () => this.applyFields())
      field.addEventListener('keydown', (event) => {
        if (event.key === 'Escape') {
          event.preventDefault()
          // Put the committed value back before blurring, so the blur fires no change with the typed value.
          this.fillFieldsForce(field)
          field.blur()
        }
      })
    }
    this.finish.addEventListener('change', () => this.applyFields())

    button('btn-undo').addEventListener('click', () => this.undo())
    button('btn-redo').addEventListener('click', () => this.redo())
    button('btn-add').addEventListener('click', () => this.addBlock())
    button('btn-duplicate').addEventListener('click', () => this.duplicate())
    button('btn-delete').addEventListener('click', () => this.deleteSelection())
    button('btn-rotate').addEventListener('click', () => this.rotate(ROTATE_STEP))
    button('btn-deselect').addEventListener('click', () => this.select(0))
  }

  onDocChanged(state: DocState) {
    this.doc = state
    if (state.selected === 0) this.selection = null
    this.buttons.undo.disabled = !state.canUndo
    this.buttons.redo.disabled = !state.canRedo
    this.buttons.delete.disabled = state.selected === 0
    this.buttons.duplicate.disabled = state.selected === 0
    this.inspector.hidden = state.selected === 0
  }

  onObject(object: ObjectRecord) {
    if (object.id !== this.doc.selected) return
    this.selection = object
    this.fillFields()
  }

  onCreated(tag: number, id: number) {
    const label = this.pendingSelect.get(tag)
    if (label === undefined) return
    this.pendingSelect.delete(tag)
    this.select(id)
    this.hooks.announce(label)
  }

  cancelDrag(): boolean {
    if (!this.drag) return false
    const wasActive = this.drag.active
    this.releasePointer(this.drag.pointerId)
    this.drag = null
    if (wasActive) {
      this.engine.cancel()
      this.engine.flush()
      this.hooks.announce('Move cancelled.')
    }
    return wasActive
  }

  private releasePointer(pointerId: number) {
    if (this.canvas.hasPointerCapture(pointerId)) this.canvas.releasePointerCapture(pointerId)
  }

  private ndc(event: { clientX: number; clientY: number }): [number, number] {
    const rect = this.canvas.getBoundingClientRect()
    return [((event.clientX - rect.left) / rect.width) * 2 - 1, 1 - ((event.clientY - rect.top) / rect.height) * 2]
  }

  private pickAt(event: { clientX: number; clientY: number }, flags = 0, exclude = 0): PickHit {
    const [x, y] = this.ndc(event)
    this.lastPick = this.engine.pick(x, y, flags, exclude)
    return this.lastPick
  }

  select(id: number) {
    this.engine.select(id)
    this.engine.flush()
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || this.drag) return
    const hit = this.pickAt(event)
    if (hit.kind !== PickKind.Object) {
      this.drag = null
      this.clickCandidate = { x: event.clientX, y: event.clientY }
      return
    }
    event.stopImmediatePropagation()
    event.preventDefault()
    this.canvas.focus({ preventScroll: true })
    this.canvas.setPointerCapture(event.pointerId)
    if (hit.id !== this.doc.selected) this.select(hit.id)
    const object = this.selection && this.selection.id === hit.id ? this.selection : null
    if (!object) return
    const ground = this.pickAt(event, PickFlags.GroundOnly)
    // Above the horizon there is no ground under the cursor to measure the drag from: select, but do not drag.
    if (ground.kind === PickKind.None) return
    this.drag = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      offset: [ground.point[0] - object.position[0], ground.point[2] - object.position[2]],
      original: { ...object, position: [...object.position], size: [...object.size] },
      active: false,
    }
  }

  private clickCandidate: { x: number; y: number } | null = null

  private onPointerMove = (event: PointerEvent) => {
    const drag = this.drag
    if (!drag || event.pointerId !== drag.pointerId) return
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return
      drag.active = true
      this.engine.begin()
    }
    const ground = this.pickAt(event, PickFlags.GroundOnly | PickFlags.ExcludeObject, drag.original.id)
    if (ground.kind === PickKind.None) return
    let x = ground.point[0] - drag.offset[0]
    let z = ground.point[2] - drag.offset[1]
    if (!event.altKey) {
      x = snap(x, SNAP)
      z = snap(z, SNAP)
    }
    this.engine.update({ ...drag.original, position: [round(x), drag.original.position[1], round(z)] })
  }

  private onPointerUp = (event: PointerEvent) => {
    const drag = this.drag
    if (drag && event.pointerId === drag.pointerId) {
      this.releasePointer(drag.pointerId)
      this.drag = null
      if (drag.active) {
        this.engine.commit()
        this.engine.flush()
        this.hooks.announce('Moved.')
      }
      return
    }
    const click = this.clickCandidate
    this.clickCandidate = null
    if (click && event.button === 0 && Math.hypot(event.clientX - click.x, event.clientY - click.y) < DRAG_THRESHOLD && this.doc.selected !== 0) {
      this.select(0)
    }
  }

  private onPointerCancel = (event: PointerEvent) => {
    if (this.drag && event.pointerId === this.drag.pointerId) this.cancelDrag()
  }

  private onCanvasKey = (event: KeyboardEvent) => {
    const selection = this.selection
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      if (this.cancelDrag()) return
      if (this.doc.selected !== 0) {
        this.select(0)
        this.hooks.announce('Selection cleared.')
        return
      }
      this.hooks.leaveView()
      return
    }
    if (!selection || event.ctrlKey || event.metaKey || event.altKey) return
    const step = event.shiftKey ? NUDGE_FAR : NUDGE
    const move: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const delta = move[event.key]
    if (!delta) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.engine.update({ ...selection, position: [round(selection.position[0] + delta[0]), selection.position[1], round(selection.position[2] + delta[1])] })
    this.engine.flush()
  }

  private onGlobalKey = (event: KeyboardEvent) => {
    const target = event.target as HTMLElement | null
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    if (mod && key === 'z' && !typing) {
      event.preventDefault()
      if (event.shiftKey) this.redo()
      else this.undo()
    } else if (mod && key === 'y' && !typing) {
      event.preventDefault()
      this.redo()
    } else if (mod && key === 'd' && !typing) {
      event.preventDefault()
      this.duplicate()
    } else if (!mod && !typing && (event.key === 'Delete' || event.key === 'Backspace') && this.doc.selected !== 0) {
      event.preventDefault()
      this.deleteSelection()
    } else if (!mod && !typing && key === 'b') {
      event.preventDefault()
      this.addBlock()
    } else if (!mod && !typing && key === 'r' && this.selection) {
      event.preventDefault()
      this.rotate(event.shiftKey ? -ROTATE_STEP : ROTATE_STEP)
    }
  }

  undo() {
    if (this.drag) return
    this.engine.undo()
    this.engine.flush()
    this.hooks.announce('Undone.')
  }

  redo() {
    if (this.drag) return
    this.engine.redo()
    this.engine.flush()
    this.hooks.announce('Redone.')
  }

  addBlock() {
    const centre = this.engine.pick(0, 0, PickFlags.GroundOnly)
    const start: [number, number] = centre.kind === PickKind.None ? [0, 0] : [snap(centre.point[0], SNAP), snap(centre.point[2], SNAP)]
    const [x, z] = this.freeSpot(start, 2, 2)
    const tag = this.engine.create({ id: 0, kind: 1, finish: 0, position: [round(x), 0, round(z)], yaw: 0, size: [2, 1, 2] })
    this.pendingSelect.set(tag, 'Block added.')
    this.engine.flush()
  }

  /** Nearest spot to `start`, on a 0.5 m ring search, whose footprint misses every object's bounding circle. */
  freeSpot(start: [number, number], width: number, depth: number): [number, number] {
    let objects: { position: number[]; size: number[] }[] = []
    let lot = { width: 30, depth: 24 }
    try {
      const parsed = JSON.parse(this.engine.serialize()) as { objects?: typeof objects; lot?: typeof lot }
      objects = parsed.objects ?? []
      if (parsed.lot) lot = parsed.lot
    } catch {
      return start
    }
    // Only consider spots where the whole footprint is on the lot (the engine would clamp anything else back).
    const limitX = Math.max(0, lot.width / 2 - width / 2)
    const limitZ = Math.max(0, lot.depth / 2 - depth / 2)
    const legal = (x: number, z: number) => Math.abs(x) <= limitX && Math.abs(z) <= limitZ
    start = [Math.max(-limitX, Math.min(limitX, start[0])), Math.max(-limitZ, Math.min(limitZ, start[1]))]
    const radius = Math.hypot(width, depth) / 2
    const free = (x: number, z: number) =>
      objects.every((o) => Math.hypot(o.position[0] - x, o.position[2] - z) >= radius + Math.hypot(o.size[0], o.size[2]) / 2)
    if (free(start[0], start[1])) return start
    for (let ring = 1; ring <= 40; ring++) {
      const r = ring * 0.5
      const steps = 8 * ring
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2
        const x = snap(start[0] + Math.cos(a) * r, SNAP)
        const z = snap(start[1] + Math.sin(a) * r, SNAP)
        if (legal(x, z) && free(x, z)) return [x, z]
      }
    }
    return start
  }

  duplicate() {
    const selection = this.selection
    if (!selection) return
    const tag = this.engine.create({ ...selection, id: 0, position: [round(selection.position[0] + 1), selection.position[1], round(selection.position[2] + 1)] })
    this.pendingSelect.set(tag, 'Duplicated.')
    this.engine.flush()
  }

  deleteSelection() {
    const id = this.doc.selected
    if (!id) return
    this.engine.remove(id)
    this.engine.flush()
    this.hooks.announce('Deleted.')
  }

  rotate(degrees: number) {
    const selection = this.selection
    if (!selection) return
    this.engine.update({ ...selection, yaw: (((selection.yaw + degrees) % 360) + 360) % 360 })
    this.engine.flush()
  }

  private fillFields() {
    const object = this.selection
    if (!object) return
    const set = (field: HTMLInputElement, value: number) => {
      if (document.activeElement !== field) field.value = String(round(value))
    }
    set(this.fields.x, object.position[0])
    set(this.fields.y, object.position[1])
    set(this.fields.z, object.position[2])
    set(this.fields.yaw, object.yaw)
    set(this.fields.w, object.size[0])
    set(this.fields.h, object.size[1])
    set(this.fields.d, object.size[2])
    this.finish.value = String(object.finish)
    ;(document.getElementById('inspector-title') as HTMLElement).textContent = `Block #${object.id}`
  }

  private applyFields() {
    const object = this.selection
    if (!object) return
    const read = (field: HTMLInputElement, fallback: number) => {
      const value = Number(field.value)
      return field.value.trim() !== '' && Number.isFinite(value) ? value : fallback
    }
    this.engine.update({
      ...object,
      position: [read(this.fields.x, object.position[0]), read(this.fields.y, object.position[1]), read(this.fields.z, object.position[2])],
      yaw: read(this.fields.yaw, object.yaw),
      size: [read(this.fields.w, object.size[0]), read(this.fields.h, object.size[1]), read(this.fields.d, object.size[2])],
      finish: Number(this.finish.value) || 0,
    })
    this.engine.flush()
    for (const field of Object.values(this.fields)) {
      if (document.activeElement !== field) continue
      const value = field.value
      requestAnimationFrame(() => {
        if (field.value === value) this.fillFieldsForce(field)
      })
    }
  }

  private fillFieldsForce(field: HTMLInputElement) {
    const object = this.selection
    if (!object) return
    const map: Record<string, number> = {
      'f-x': object.position[0], 'f-y': object.position[1], 'f-z': object.position[2], 'f-yaw': object.yaw,
      'f-w': object.size[0], 'f-h': object.size[1], 'f-d': object.size[2],
    }
    if (field.id in map) field.value = String(round(map[field.id]))
  }
}
