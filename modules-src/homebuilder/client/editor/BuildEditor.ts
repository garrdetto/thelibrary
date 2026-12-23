import type { Engine, RoomLabel } from '../wasm/Engine'
import { FIRST_GARAGE_STYLE, ObjectKind, PickFlags, PickKind, RoofFlag, RoofStyle, WallView, copyRecord, emptyRecord } from '../wasm/Protocol'
import type { DocState, ObjectRecord, PickHit } from '../wasm/Protocol'
import { deckOnWall, deckPresetOf, deckPresetSettings, deckPresets, deckSettingsOf, isDeck } from './deck'
import { isPath, pathChain, pathEndsAt, pathPresets, presetSettings, settingsOf, snapPathPoint } from './path'
import { finishes } from './finishes'
import { catalogModel } from './catalog'
import { Library } from '../ui/Library'
import type { Entry, Section } from './library'
import { entryById } from './library'
import { paint } from './paint'
import type { PaintSurface } from './paint'
import { fenceSettings, fenceSettingsOf, fenceStyles, isFence, isPlaced, snapFencePoint } from './placed'
import { copingHeight, isPool } from './pool'
import { DrawTools } from './DrawTools'
import type { Measure, ToolName } from './DrawTools'
import { Inspector, recordName } from './Inspector'
import { ItemPlacer, itemPlaceable, placedPlaceable } from './ItemPlacer'
import type { Placeable } from './ItemPlacer'
import { LotPanel } from './LotPanel'
import {
  GRID,
  MAX_LEVEL,
  defaultOpening,
  distance,
  endsAt,
  fitOpeningOffset,
  levelElevation,
  mergeOverlaps,
  parsePlan,
  projectOnWall,
  projectToScreen,
  round,
  snapPoint,
  snapTo,
  wallLength,
} from './plan'
import type { Plan, Point, WallEnd } from './plan'

/** The icon at a snap point: a square on a wall's end or corner, a diamond on a wall's face, a ring on the first corner. */
function snapIcon(kind: 'end' | 'wall' | 'close', x: number, y: number): string {
  const at = (value: number) => value.toFixed(1)
  if (kind === 'end') return `<g class="snap-icon"><rect x="${at(x - 7)}" y="${at(y - 7)}" width="14" height="14" rx="2" /><circle class="dot" cx="${at(x)}" cy="${at(y)}" r="2" /></g>`
  if (kind === 'wall') return `<g class="snap-icon"><path d="M${at(x)} ${at(y - 8)}L${at(x + 8)} ${at(y)}L${at(x)} ${at(y + 8)}L${at(x - 8)} ${at(y)}Z" /><circle class="dot" cx="${at(x)}" cy="${at(y)}" r="2" /></g>`
  return `<g class="snap-icon"><circle cx="${at(x)}" cy="${at(y)}" r="9" /><circle cx="${at(x)}" cy="${at(y)}" r="4" /></g>`
}

const DRAG_THRESHOLD = 4
const NUDGE = 0.05
const NUDGE_FAR = 0.5
const ROTATE_STEP = 15
const NODE_REACH = 0.4

export type EditorHooks = {
  announce: (text: string) => void
  leaveView: () => void
}

export type ViewName = keyof typeof WallView

type Move = { record: ObjectRecord; ends: ('a' | 'b')[] }

type Drag = {
  pointerId: number
  startX: number
  startY: number
  active: boolean
  original: ObjectRecord
  /** Height of the plane the drag is measured on. */
  plane: number
  start: Point
  /** Walls that move with a wall or corner drag, each with the ends that move. */
  moves: Move[]
  node: 'a' | 'b' | null
}

/** A press with a drawing tool: a release where it began is a click, a drag past the threshold draws. */
type ToolPress = { pointerId: number; x: number; y: number; dragging: boolean; ground: Point | null; hit: PickHit | null; free: boolean }

/** How many recent steps the history list offers to undo back to. */
const HISTORY_STEPS = 10

const emptyPlan: Plan = { lot: { width: 30, depth: 24 }, records: [], walls: [], openings: [], blocks: [], items: [], decks: [], paths: [], pools: [], fences: [], rooms: [] }
const isOpening = (record: ObjectRecord) => record.kind === ObjectKind.Door || record.kind === ObjectKind.Window
/** Openings and wall items: they slide along their wall. */
const isHosted = (record: ObjectRecord) => isOpening(record) || (record.kind === ObjectKind.Item && record.host !== 0)
/** Things that ride on a wall: hosted objects, and decks on a ledger (which slide along it, but stay when it goes). */
const onWall = (record: ObjectRecord) => isHosted(record) || deckOnWall(record)
const turns = (record: ObjectRecord) =>
  record.kind === ObjectKind.Block || record.kind === ObjectKind.Roof || record.kind === ObjectKind.Item || record.kind === ObjectKind.Deck ||
  record.kind === ObjectKind.Pool || isPlaced(record)
/** Paths and fences: lines on the ground between two ends, joined end to end in chains. */
const isGroundLine = (record: ObjectRecord) => isPath(record) || isFence(record)
/** The plan as the path helpers read it, with the chains of this record's own kind in it. */
const chainsOf = (plan: Plan, record: ObjectRecord): Plan => (isFence(record) ? { ...plan, paths: plan.fences } : plan)

export class BuildEditor {
  doc: DocState = { revision: 0, objectCount: 0, canUndo: false, canRedo: false, inTransaction: false, selected: 0 }
  selection: ObjectRecord | null = null
  lastPick: PickHit | null = null
  level = 0
  view: ViewName = 'Cutaway'
  rooms: RoomLabel[] = []
  readonly tools: DrawTools
  readonly placer: ItemPlacer
  readonly library: Library
  /** What the finish tool puts on, and where. */
  private brush: { surface: PaintSurface; finish: number } = { surface: 'floor', finish: 0 }
  private placing: string | null = null
  /** Where on screen the grading stroke's pointer was last heard of. */
  private strokeScreen: [number, number] | null = null
  readonly lot: LotPanel
  private drag: Drag | null = null
  private clickCandidate: { x: number; y: number } | null = null
  private toolPress: ToolPress | null = null
  private measure: Measure | null = null
  private readonly measureLabel: HTMLElement
  private readonly guideLayer: SVGSVGElement
  private readonly historyButton: HTMLButtonElement
  private readonly historyList: HTMLElement
  private readonly applyFloorButton: HTMLButtonElement
  private pendingSelect = new Map<number, string>()
  private created = new Map<number, number>()
  private planCache: Plan | null = null
  private planRevision = -1
  private roomsRevision = -1
  private readonly inspector: Inspector
  private readonly inspectorPanel: HTMLElement
  private readonly toolStatus: HTMLElement
  private readonly roomLayer: HTMLElement
  private readonly buttons: Record<'undo' | 'redo' | 'delete' | 'duplicate' | 'rotate', HTMLButtonElement>
  private readonly selectButton: HTMLButtonElement
  private readonly levelSelect: HTMLSelectElement
  /** The style Add roof uses, chosen from its list. */
  private roofStyle: number = RoofStyle.Gable
  private readonly viewSelect: HTMLSelectElement

  constructor(private readonly engine: Engine, private readonly canvas: HTMLCanvasElement, private readonly hooks: EditorHooks) {
    const button = (id: string) => document.getElementById(id) as HTMLButtonElement
    this.inspectorPanel = document.getElementById('inspector') as HTMLElement
    this.inspector = new Inspector(document.getElementById('inspector-fields') as HTMLElement, document.getElementById('inspector-title') as HTMLElement, (record) => this.applyInspector(record))
    this.toolStatus = document.getElementById('tool-status') as HTMLElement
    this.roomLayer = document.getElementById('room-labels') as HTMLElement
    this.buttons = { undo: button('btn-undo'), redo: button('btn-redo'), delete: button('btn-delete'), duplicate: button('btn-duplicate'), rotate: button('btn-rotate') }
    this.selectButton = button('tool-select')
    this.measureLabel = document.getElementById('measure') as HTMLElement
    this.guideLayer = document.getElementById('guides') as unknown as SVGSVGElement
    this.historyButton = button('btn-history')
    this.historyList = document.getElementById('history-list') as HTMLElement
    this.applyFloorButton = button('btn-apply-floor')
    this.applyFloorButton.addEventListener('click', () => this.applyOutsideToFloor())
    this.levelSelect = document.getElementById('level') as HTMLSelectElement
    this.viewSelect = document.getElementById('wall-view') as HTMLSelectElement

    this.tools = new DrawTools({
      engine,
      plan: () => this.plan(),
      level: () => this.level,
      createNow: (record) => this.createNow(record),
      announce: (text) => this.hooks.announce(text),
      status: (text) => this.setToolStatus(text),
      select: (id) => this.select(id),
      measure: (measure) => {
        this.measure = measure
      },
      inRoom: (level, point) => this.engine.ceiling(level, point[0], point[1]) !== null,
      mergeWalls: (ids) => this.mergeWalls(ids),
      paint: (hit, all) => this.paint(hit, all),
    })

    this.placer = new ItemPlacer({
      engine,
      plan: () => this.plan(),
      level: () => this.level,
      createNow: (record) => this.createNow(record),
      select: (id) => this.select(id),
      announce: (text) => this.hooks.announce(text),
      status: (text) => this.setToolStatus(text),
      freeSpot: (start, width, depth, span) => this.freeSpot(start, width, depth, span),
    })
    this.library = new Library(document.getElementById('library') as HTMLElement, {
      choose: (entry, fromKeyboard) => this.choose(entry, fromKeyboard),
      open: (section) => this.openSection(section),
      changed: () => this.markLibrary(),
    })
    this.lot = new LotPanel(document.getElementById('lot') as HTMLElement, {
      engine,
      groundAt: (event) => this.groundAt(event),
      announce: (text) => this.hooks.announce(text),
      status: (text) => this.setToolStatus(text),
      grading: (on) => {
        if (!on) {
          this.canvas.style.cursor = this.tools.active ? 'crosshair' : ''
          return
        }
        this.cancelDrag()
        if (this.placer.cancel()) this.refreshHistory()
        if (this.tools.active) this.setTool('select', { keepGrading: true })
        if (this.doc.selected !== 0) this.select(0)
        this.canvas.style.cursor = 'crosshair'
      },
      opened: () => this.settleOthers(),
      settleOthers: () => this.settleOthers(),
    })

    canvas.addEventListener('pointerdown', this.onPointerDown, { capture: true })
    canvas.addEventListener('pointermove', this.onPointerMove)
    canvas.addEventListener('pointerup', this.onPointerUp)
    canvas.addEventListener('pointercancel', this.onPointerCancel)
    // The see-through door or window preview stays on the canvas: it goes when the pointer leaves or anything else is used.
    canvas.addEventListener('pointerleave', () => this.tools.clearGhost())
    document.addEventListener('pointerdown', (event) => {
      if (event.target !== canvas) this.tools.clearGhost()
    }, { capture: true })
    canvas.addEventListener('dblclick', () => this.tools.finish())
    canvas.addEventListener('keydown', this.onCanvasKey, { capture: true })
    window.addEventListener('keydown', this.onGlobalKey)

    button('btn-undo').addEventListener('click', () => this.undo())
    button('btn-redo').addEventListener('click', () => this.redo())
    button('btn-duplicate').addEventListener('click', () => this.duplicate())
    button('btn-delete').addEventListener('click', () => this.deleteSelection())
    button('btn-rotate').addEventListener('click', () => this.rotate(ROTATE_STEP))
    this.historyButton.addEventListener('click', () => this.toggleHistory())
    this.historyList.addEventListener('keydown', (event) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        this.toggleHistory(false)
        this.historyButton.focus()
      }
    })
    document.addEventListener('pointerdown', (event) => {
      if (this.historyList.hidden) return
      const target = event.target as Node
      if (!this.historyList.contains(target) && !this.historyButton.contains(target)) this.toggleHistory(false)
    })
    button('btn-deselect').addEventListener('click', () => this.select(0))
    this.selectButton.addEventListener('click', () => this.setTool('select'))

    for (let level = 0; level <= MAX_LEVEL; level++) this.levelSelect.append(new Option(level === 0 ? 'Ground floor' : `Floor ${level}`, String(level)))
    this.levelSelect.addEventListener('change', () => this.setLevel(Number(this.levelSelect.value)))
    this.viewSelect.value = this.view
    this.viewSelect.addEventListener('change', () => this.setView(this.viewSelect.value as ViewName))
    this.sendView()
    this.setTool('select')
  }

  onDocChanged(state: DocState) {
    const revised = state.revision !== this.doc.revision
    this.doc = state
    if (revised && !state.inTransaction) this.lot.refresh()
    if (state.selected === 0) this.selection = null
    this.refreshHistory()
    this.buttons.delete.disabled = state.selected === 0
    this.buttons.duplicate.disabled = state.selected === 0
    this.inspectorPanel.hidden = state.selected === 0
  }

  /** Undo and Redo also stop item placement, so they stay available while placing (its preview holds an open edit). */
  private refreshHistory() {
    this.buttons.undo.disabled = !this.doc.canUndo && !this.placer.active
    this.buttons.redo.disabled = !this.doc.canRedo && !this.placer.active
    this.historyButton.disabled = !this.doc.canUndo
    if (!this.doc.canUndo) this.toggleHistory(false)
    else if (!this.historyList.hidden) this.fillHistory()
  }

  /** Opens or closes the list of recent steps; choosing one undoes back to just before it. */
  toggleHistory(open = this.historyList.hidden) {
    if (open && !this.doc.canUndo) open = false
    this.historyList.hidden = !open
    this.historyButton.setAttribute('aria-expanded', String(open))
    if (!open) return
    this.fillHistory()
    ;(this.historyList.querySelector('button') as HTMLButtonElement | null)?.focus()
  }

  private fillHistory() {
    const steps = this.engine.history(HISTORY_STEPS)
    const items = steps.map((label, index) => {
      const item = document.createElement('li')
      const choose = document.createElement('button')
      choose.type = 'button'
      const count = index + 1
      choose.innerHTML = ''
      const name = document.createElement('span')
      name.textContent = label
      const meta = document.createElement('small')
      meta.textContent = count === 1 ? 'last step' : `${count} steps back`
      choose.append(name, meta)
      choose.title = `Undo ${count === 1 ? 'this step' : `the last ${count} steps`}, back to before "${label}"`
      choose.addEventListener('click', () => this.undoSteps(count))
      item.append(choose)
      return item
    })
    this.historyList.replaceChildren(...items)
  }

  /** Undoes the last `count` steps (any kind: walls, openings, grading…), up to HISTORY_STEPS. */
  undoSteps(count: number) {
    this.toggleHistory(false)
    this.stopPlacing()
    if (this.drag || this.tools.drawing || this.lot.busy) this.settle()
    let done = 0
    for (let step = 0; step < Math.min(count, HISTORY_STEPS); step++) {
      this.engine.undo()
      done++
    }
    this.engine.flush()
    this.hooks.announce(done === 1 ? 'Undone 1 step.' : `Undone ${done} steps.`)
  }

  onObject(object: ObjectRecord) {
    if (object.id !== this.doc.selected) return
    this.selection = object
    if (isPool(object)) this.tools.poolShape = object.style
    // The next path drawn is made like the last one chosen.
    if (isPath(object)) this.tools.pathSettings = settingsOf(object)
    if (isDeck(object)) this.tools.deckSettings = deckSettingsOf(object)
    // The next door, garage door or window placed is made like this one.
    if (isOpening(object)) {
      const tool = object.kind === ObjectKind.Window ? 'window' : object.style >= FIRST_GARAGE_STYLE ? 'garage' : 'door'
      this.tools.openings[tool] = { style: object.style, size: [object.size[0], object.size[1]], sill: object.position[1], finish: object.finish, flags: object.flags, accent: object.finish2 }
    }
    if (isFence(object)) this.tools.fence = fenceSettingsOf(object)
    this.markLibrary()
    this.buttons.rotate.disabled = !turns(object)
    this.buttons.rotate.textContent = onWall(object) && !isOpening(object) ? 'Other side' : 'Rotate 15°'
    this.buttons.rotate.hidden = !turns(object)
    this.applyFloorButton.hidden = object.kind !== ObjectKind.Wall
    this.inspector.show(object)
  }

  onCreated(tag: number, id: number) {
    this.created.set(tag, id)
    const label = this.pendingSelect.get(tag)
    if (label === undefined) return
    this.pendingSelect.delete(tag)
    this.created.delete(tag)
    this.select(id)
    this.hooks.announce(label)
  }

  /** The document as plain records, reparsed when the revision moves on. */
  plan(): Plan {
    if (this.planCache && this.planRevision === this.doc.revision) return this.planCache
    this.planCache = parsePlan(this.engine.serialize()) ?? emptyPlan
    this.planRevision = this.doc.revision
    return this.planCache
  }

  /**
   * Inside an open edit: every wall in `ids` that lies over another wall on the same line merges with it into one wall, so
   * overlapping walls never stack. Returns how many walls were merged away.
   */
  mergeWalls(ids: number[]): number {
    let merged = 0
    for (const id of ids) {
      const merge = mergeOverlaps(this.plan(), id)
      if (!merge) continue
      this.engine.update(merge.keep)
      for (const record of merge.moved) this.engine.update(record)
      for (const removed of merge.remove) this.engine.remove(removed)
      this.engine.flush()
      merged += merge.remove.length
    }
    return merged
  }

  private createNow(record: ObjectRecord): number {
    const tag = this.engine.create(record)
    this.engine.flush()
    const id = this.created.get(tag) ?? 0
    this.created.delete(tag)
    return id
  }

  /** True while the user is in the middle of an edit: a drag, a drawing, a grading stroke, a lawn slider or an item preview. */
  get editing() {
    return this.drag !== null || this.tools.drawing || this.lot.busy || this.placer.active
  }

  /** Ends any drag or drawing preview, so the document holds only what the user placed. */
  settle() {
    this.lot.settle()
    this.settleOthers()
  }

  /** Ends a drag, a drawing preview or an item preview, leaving the lot panel's own edits alone. */
  private settleOthers() {
    this.dropToolPress()
    this.cancelDrag()
    this.tools.cancel()
    if (this.placer.cancel()) {
      this.canvas.style.cursor = ''
      this.refreshHistory()
    }
  }

  /** Does what a card of the library says: sets what a tool makes next and starts it, or starts placing the thing. */
  choose(entry: Entry, fromKeyboard = false) {
    const choice = entry.choice
    if (choice.type === 'item') this.place(itemPlaceable(choice.index), entry.id, fromKeyboard)
    else if (choice.type === 'place') this.place(placedPlaceable(choice.kind, choice.style, choice.planting), entry.id, fromKeyboard)
    else if (choice.type === 'roof') {
      this.roofStyle = choice.style
      this.addRoof()
    } else if (choice.type === 'opening') {
      const kept = this.tools.openings[choice.tool]
      const made = defaultOpening(choice.tool === 'window' ? ObjectKind.Window : ObjectKind.Door, 0, 0, choice.style)
      // The finish and trim carry over to the next style; the size is the new style's own.
      this.tools.openings[choice.tool] = {
        style: choice.style, size: [made.size[0], made.size[1]], sill: made.position[1],
        finish: kept?.finish ?? made.finish, flags: kept?.flags ?? made.flags, accent: kept?.accent ?? made.finish2,
      }
      this.setTool(choice.tool)
      this.hooks.announce(`Next ${choice.tool === 'garage' ? 'garage door' : choice.tool}: ${entry.label}. Point at a wall to place it.`)
    } else if (choice.type === 'deck') {
      this.tools.deckSettings = deckPresetSettings(deckPresets[choice.preset])
      this.setTool('deck')
      this.hooks.announce(`Next deck: ${entry.label}. Click its corners to trace it.`)
    } else if (choice.type === 'path') {
      this.tools.pathSettings = presetSettings(pathPresets[choice.preset])
      this.setTool('path')
      this.hooks.announce(`Next path: ${entry.label}. Click to start it.`)
    } else if (choice.type === 'pool') {
      this.tools.poolShape = choice.shape
      this.setTool('pool')
      this.hooks.announce(`Next pool: ${entry.label}. Drag it out on open ground.`)
    } else if (choice.type === 'fence') {
      this.tools.fence = fenceSettings(choice.style)
      this.setTool('fence')
      this.hooks.announce(`Next fence: ${entry.label}. Click to start it.`)
    } else {
      this.brush = { surface: choice.surface, finish: choice.finish }
      this.setTool('paint')
      this.hooks.announce(`${entry.label} chosen. Click where it should go.`)
    }
    this.library.reveal(entry.id)
    this.markLibrary()
  }

  /** A section of the library was opened: starts its tool or does what its button says. */
  private openSection(section: Section) {
    if (section.action === 'lot') {
      this.lot.show(!this.lot.open)
      return
    }
    this.lot.show(false)
    if (section.action === 'block') this.addBlock()
    else if (section.tool) this.setTool(section.tool)
    else if (this.tools.active || this.placer.active) this.setTool('select')
  }

  /** The card that is in use now: what is being placed, or what the tool makes next. */
  private currentCard(): string | null {
    if (this.placer.active) return this.placing
    const tools = this.tools
    switch (tools.tool) {
      case 'door': return `door:${tools.openings.door?.style ?? 0}`
      case 'garage': return `door:${tools.openings.garage?.style ?? FIRST_GARAGE_STYLE}`
      case 'window': return `window:${tools.openings.window?.style ?? 0}`
      case 'pool': return `pool:${tools.poolShape}`
      case 'fence': return `fence:${fenceStyles[tools.fence.style]?.key}`
      case 'deck': return `deck:${deckPresetOf(tools.deckSettings)}`
      case 'path': {
        const { width, finish, edging, edge } = tools.pathSettings
        return `path:${pathPresets.map(presetSettings).findIndex((wanted) => Math.abs(wanted.width - width) < 1e-3 && wanted.finish === finish && wanted.edging === edging && wanted.edge === edge)}`
      }
      case 'paint': return `paint:${this.brush.surface}:${finishes[this.brush.finish]?.key}`
      default: return null
    }
  }

  private markLibrary() {
    this.library?.mark(this.currentCard(), this.tools.tool)
  }

  /** Puts the finish tool's finish on what was clicked, as one undo step. */
  private paint(hit: PickHit | null, all: boolean) {
    const result = paint({
      plan: () => this.plan(),
      rooms: () => this.engine.rooms(),
      roomAt: (level, point) => this.engine.roomAt(level, point[0], point[1]),
    }, this.brush.surface, this.brush.finish, hit, all)
    if ('message' in result) {
      this.hooks.announce(result.message)
      this.setToolStatus(result.message)
      return
    }
    this.engine.begin()
    for (const record of result.changes) {
      if (record.id) this.engine.update(record)
      else this.engine.create(record)
    }
    this.engine.commit()
    this.engine.flush()
    const text = `${finishes[this.brush.finish].label} is on the ${result.label}.`
    this.hooks.announce(text)
    this.setToolStatus(`${text} Click another, or press Escape to stop.`)
  }

  /** Starts placing a catalog item by its place in the catalog. */
  placeItem(index: number, fromKeyboard: boolean) {
    this.choose(entryById(`item:${catalogModel(index).key}`) as Entry, fromKeyboard)
  }

  /** Starts placing something, or (from the keyboard) places it near the middle of the view at once. */
  private place(what: Placeable, card: string, fromKeyboard: boolean) {
    this.settle()
    if (this.tools.active) this.setTool('select')
    if (this.doc.selected !== 0) this.select(0)
    if (fromKeyboard) {
      const centre = this.engine.pickPlane(0, 0, levelElevation(this.level))
      this.placer.placeNow(what, centre.kind === PickKind.None ? [0, 0] : [snapTo(centre.point[0], GRID), snapTo(centre.point[2], GRID)])
      return
    }
    this.lot.show(false)
    this.placing = card
    this.placer.start(what)
    this.refreshHistory()
    this.canvas.style.cursor = 'crosshair'
    if (window.matchMedia('(max-width: 760px)').matches) document.getElementById('library')?.classList.add('collapsed')
  }

  private placerInput(event: PointerEvent) {
    return {
      hit: this.pickAt(event, this.placer.previewId ? PickFlags.ExcludeObject : 0, this.placer.previewId),
      plane: (height: number) => this.planeAt(event, height),
      free: event.altKey,
    }
  }

  /** Switching tools stops grading, except when a brush itself drops the drawing tool. */
  setTool(tool: ToolName, options: { keepGrading?: boolean } = {}) {
    if (!options.keepGrading) this.lot.setMode(null)
    this.dropToolPress()
    this.cancelDrag()
    if (this.placer.cancel()) {
      this.canvas.style.cursor = ''
      this.refreshHistory()
    }
    this.tools.setTool(tool)
    this.selectButton.setAttribute('aria-pressed', String(tool === 'select'))
    this.markLibrary()
    this.canvas.style.cursor = tool === 'select' ? '' : 'crosshair'
    if (tool !== 'select' && this.doc.selected !== 0) this.select(0)
  }

  setLevel(level: number) {
    this.settle()
    this.level = Math.max(0, Math.min(MAX_LEVEL, level))
    this.levelSelect.value = String(this.level)
    this.sendView()
    this.hooks.announce(this.level === 0 ? 'Ground floor.' : `Floor ${this.level}.`)
  }

  setView(view: ViewName) {
    this.view = view
    this.viewSelect.value = view
    this.sendView()
  }

  private sendView() {
    this.engine.setView(WallView[this.view], this.level)
    this.engine.flush()
  }

  private setToolStatus(text: string) {
    this.toolStatus.textContent = text
    this.toolStatus.hidden = text === ''
  }

  /** Draws the live measurement and alignment guides of the drawing tool over the view. */
  private updateMeasure() {
    const measure = this.tools.active ? this.measure : null
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    const lines: string[] = []
    let label: [number, number] | null = null
    if (measure) {
      const matrix = this.engine.viewProjection()
      const y = levelElevation(this.level) + 0.02
      const screen = (point: Point) => projectToScreen(matrix, point[0], y, point[1], width, height)
      label = measure.text ? screen(measure.at) : null
      const tip = screen(measure.at)
      for (const guide of measure.guides ?? []) {
        const from = screen(guide)
        // The guide runs from the corner it lines up with to the point being drawn (the end of the wall, not its middle).
        const end = measure.from ? screen([2 * measure.at[0] - measure.from[0], 2 * measure.at[1] - measure.from[1]]) : tip
        if (from && end) lines.push(`<line x1="${from[0].toFixed(1)}" y1="${from[1].toFixed(1)}" x2="${end[0].toFixed(1)}" y2="${end[1].toFixed(1)}" /><circle cx="${from[0].toFixed(1)}" cy="${from[1].toFixed(1)}" r="4" />`)
      }
      if (measure.trace && measure.trace.length >= 2) {
        const points = measure.trace.map(screen)
        if (points.every((point) => point)) {
          lines.push(`<polyline class="trace" points="${points.map((point) => `${point![0].toFixed(1)},${point![1].toFixed(1)}`).join(' ')}" />`)
          for (const point of points.slice(0, -1)) lines.push(`<rect class="trace-corner" x="${(point![0] - 3).toFixed(1)}" y="${(point![1] - 3).toFixed(1)}" width="6" height="6" />`)
        }
      }
      const mark = measure.snap ? screen(measure.snap.at) : null
      if (mark && measure.snap) lines.push(snapIcon(measure.snap.kind, mark[0], mark[1]))
    }
    const markup = lines.join('')
    if (this.guideLayer.dataset.markup !== markup) {
      this.guideLayer.innerHTML = markup
      this.guideLayer.dataset.markup = markup
    }
    this.measureLabel.hidden = !label
    if (label && measure) {
      if (this.measureLabel.textContent !== measure.text) this.measureLabel.textContent = measure.text
      this.measureLabel.style.transform = `translate(${label[0].toFixed(1)}px, ${label[1].toFixed(1)}px) translate(-50%, -140%)`
    }
  }

  /** Places the room-area labels over the view; call once a frame. */
  updateOverlay() {
    this.updateMeasure()
    if (this.roomsRevision !== this.doc.revision) {
      this.rooms = this.engine.rooms()
      this.roomsRevision = this.doc.revision
    }
    // With the walls and roofs up the labels would float over them, so they show only in the cut-down views.
    const visible = this.view === 'Full' ? [] : this.rooms.filter((room) => room.level === this.level)
    while (this.roomLayer.children.length > visible.length) this.roomLayer.lastElementChild!.remove()
    while (this.roomLayer.children.length < visible.length) this.roomLayer.append(document.createElement('span'))
    if (!visible.length) return
    const matrix = this.engine.viewProjection()
    const width = this.canvas.clientWidth
    const height = this.canvas.clientHeight
    visible.forEach((room, index) => {
      const label = this.roomLayer.children[index] as HTMLElement
      const text = `${room.area.toFixed(1)} m²`
      if (label.textContent !== text) label.textContent = text
      const at = projectToScreen(matrix, room.x, levelElevation(room.level) + 0.05, room.z, width, height)
      label.hidden = !at
      if (at) label.style.transform = `translate(${at[0].toFixed(1)}px, ${at[1].toFixed(1)}px) translate(-50%, -50%)`
    })
  }

  /** Forgets a press of a drawing tool, so its release places nothing (after Escape, Undo or a tool change). */
  private dropToolPress() {
    if (!this.toolPress) return
    this.releasePointer(this.toolPress.pointerId)
    this.toolPress = null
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

  private groundAt(event: { clientX: number; clientY: number }) {
    const hit = this.pickAt(event, PickFlags.GroundOnly)
    return hit.kind === PickKind.Ground ? { x: hit.point[0], y: hit.point[1], z: hit.point[2] } : null
  }

  private planeAt(event: { clientX: number; clientY: number }, height: number): Point | null {
    const [x, y] = this.ndc(event)
    const hit = this.engine.pickPlane(x, y, height)
    return hit.kind === PickKind.None ? null : [hit.point[0], hit.point[2]]
  }

  /**
   * Where a grading stroke is under the pointer. A slope is found on the level of its start, so the slope it is
   * drawing never moves its own end; other brushes follow the ground as it is graded.
   */
  private strokeAt(event: { clientX: number; clientY: number }) {
    const height = this.lot.planeHeight()
    if (height === null) return this.groundAt(event)
    const point = this.planeAt(event, height)
    return point ? { x: point[0], y: height, z: point[1] } : null
  }

  select(id: number) {
    // Grading and object editing never share an edit: choosing an object puts the brush down.
    if (id !== 0) this.lot.setMode(null)
    this.engine.select(id)
    this.engine.flush()
  }

  private onPointerDown = (event: PointerEvent) => {
    if (event.button === 0 && event.shiftKey && !this.lot.grading && (this.placer.active || this.tools.tool === 'paint')) {
      // Shift-drag still pans; a Shift-click places another, or gives the finish to everything like it.
      this.clickCandidate = { x: event.clientX, y: event.clientY }
      return
    }
    if (event.button !== 0 || event.shiftKey || event.ctrlKey || event.metaKey || this.drag) return
    if (this.lot.grading && !this.lot.stroking) {
      const ground = this.groundAt(event)
      if (!ground) return
      event.stopImmediatePropagation()
      event.preventDefault()
      this.canvas.focus({ preventScroll: true })
      this.canvas.setPointerCapture(event.pointerId)
      this.strokeScreen = [event.clientX, event.clientY]
      this.lot.begin(event, ground)
      return
    }
    // Touch keeps tap-to-place, so one finger still orbits and two still pinch while a drawing tool is on.
    if (this.tools.active && this.tools.draggable && !this.placer.active && event.pointerType !== 'touch') {
      // Drawing tools take the left button for themselves: a drag draws instead of orbiting (right-drag or Ctrl-drag orbits).
      event.stopImmediatePropagation()
      event.preventDefault()
      this.canvas.focus({ preventScroll: true })
      this.canvas.setPointerCapture(event.pointerId)
      this.toolPress = { pointerId: event.pointerId, x: event.clientX, y: event.clientY, dragging: false, ground: this.toolPoint(event), hit: this.toolPick(event), free: event.altKey }
      return
    }
    if (this.tools.active || this.placer.active) {
      this.clickCandidate = { x: event.clientX, y: event.clientY }
      return
    }
    const hit = this.pickAt(event)
    if (hit.kind !== PickKind.Object) {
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
    this.drag = this.startDrag(event, object, hit)
  }

  private startDrag(event: PointerEvent, object: ObjectRecord, hit: PickHit): Drag | null {
    const plan = this.plan()
    let plane = object.position[1]
    let moves: Move[] = []
    let node: 'a' | 'b' | null = null
    if (object.kind === ObjectKind.Wall) {
      plane = levelElevation(object.level)
      const length = wallLength(object)
      const along = projectOnWall(object, [hit.point[0], hit.point[2]]).offset
      const reach = Math.min(NODE_REACH, length / 3)
      node = along <= reach ? 'a' : along >= length - reach ? 'b' : null
      const ends: WallEnd[] = node ? endsAt(plan, object.level, object[node]) : [...endsAt(plan, object.level, object.a), ...endsAt(plan, object.level, object.b)]
      moves = this.collectMoves(plan, ends)
      if (!moves.some((move) => move.record.id === object.id)) moves.push({ record: copyRecord(object), ends: node ? [node] : ['a', 'b'] })
    } else if (isGroundLine(object)) {
      // Paths and fences are dragged on the ground where they were grabbed; near an end, that end (and the ends joined to it) moves.
      plane = hit.point[1]
      const grabbed: Point = [hit.point[0], hit.point[2]]
      const reach = Math.min(Math.max(NODE_REACH, object.thickness / 2), wallLength(object) / 3)
      node = distance(grabbed, object.a) <= reach ? 'a' : distance(grabbed, object.b) <= reach ? 'b' : null
      const chains = chainsOf(plan, object)
      const ends = node ? pathEndsAt(chains, object[node]) : [...pathEndsAt(chains, object.a), ...pathEndsAt(chains, object.b)]
      moves = this.collectMoves(plan, ends)
      if (!moves.some((move) => move.record.id === object.id)) moves.push({ record: copyRecord(object), ends: node ? [node] : ['a', 'b'] })
    } else if (isHosted(object)) {
      const host = plan.walls.find((wall) => wall.id === object.host)
      if (!host) return null
      plane = levelElevation(host.level)
    } else if (deckOnWall(object)) {
      if (!plan.walls.some((wall) => wall.id === object.host)) return null
    } else if (object.kind === ObjectKind.Item) {
      plane = levelElevation(object.level) + object.position[1]
    } else if (isPlaced(object)) {
      // Dragged on the height where it was grabbed, so what is under the pointer stays there.
      plane = hit.point[1]
    }
    const start = this.planeAt(event, plane)
    // Above the horizon there is no plane under the cursor to measure the drag from: select, but do not drag.
    if (!start) return null
    return { pointerId: event.pointerId, startX: event.clientX, startY: event.clientY, active: false, original: copyRecord(object), plane, start, moves, node }
  }

  private collectMoves(plan: Plan, ends: WallEnd[]): Move[] {
    const byId = new Map<number, Move>()
    for (const end of ends) {
      const record = plan.records.find((candidate) => candidate.id === end.id)
      if (!record) continue
      const move = byId.get(end.id) ?? { record: copyRecord(record), ends: [] }
      if (!move.ends.includes(end.end)) move.ends.push(end.end)
      byId.set(end.id, move)
    }
    return [...byId.values()]
  }

  private onPointerMove = (event: PointerEvent) => {
    if (this.lot.stroking) {
      if (event.pointerId === this.lot.pointerId()) {
        this.strokeScreen = [event.clientX, event.clientY]
        this.lot.move(this.strokeAt(event))
      }
      return
    }
    if (this.lot.grading && event.buttons === 0) {
      this.lot.hover(this.groundAt(event))
      return
    }
    const press = this.toolPress
    if (press && event.pointerId === press.pointerId) {
      if (!press.dragging) {
        if (Math.hypot(event.clientX - press.x, event.clientY - press.y) < DRAG_THRESHOLD) return
        press.dragging = true
        this.tools.dragStart(press.ground, press.free, press.hit)
      }
      this.tools.hover(this.toolPoint(event), event.altKey, this.toolPick(event))
      return
    }
    const drag = this.drag
    if (!drag) {
      if (this.placer.active && event.buttons === 0) this.placer.hover(this.placerInput(event))
      else if (this.tools.active && event.buttons === 0) this.tools.hover(this.toolPoint(event), event.altKey, this.toolPick(event))
      return
    }
    if (event.pointerId !== drag.pointerId) return
    if (!drag.active) {
      if (Math.hypot(event.clientX - drag.startX, event.clientY - drag.startY) < DRAG_THRESHOLD) return
      drag.active = true
      this.engine.begin()
    }
    const point = this.planeAt(event, drag.plane)
    if (!point) return
    this.applyDrag(drag, point, event.altKey)
  }

  /** Where a drawing tool points: paths lie on the graded ground, everything else on the active floor's plane. */
  private toolPoint(event: PointerEvent): Point | null {
    if (this.tools.tool === 'path' || this.tools.tool === 'fence') {
      const ground = this.groundAt(event)
      return ground ? [ground.x, ground.z] : null
    }
    return this.planeAt(event, levelElevation(this.level))
  }

  private toolPick(event: PointerEvent): PickHit | null {
    const tool = this.tools.tool
    return tool === 'door' || tool === 'garage' || tool === 'window' || tool === 'dormer' || tool === 'deck' || tool === 'paint' ? this.pickAt(event) : null
  }

  private applyDrag(drag: Drag, point: Point, free: boolean) {
    const original = drag.original
    const plan = this.plan()
    if (original.kind === ObjectKind.Wall || isGroundLine(original)) {
      let delta: Point
      if (drag.node) {
        const corner = original[drag.node]
        const raw: Point = [corner[0] + point[0] - drag.start[0], corner[1] + point[1] - drag.start[1]]
        const exclude = drag.moves.map((move) => move.record.id)
        const target = isPath(original) ? snapPathPoint(plan, raw, { free, exclude }).point : isFence(original) ? snapFencePoint(plan, raw, { free, exclude }).point : snapPoint(plan, original.level, raw, { free, exclude }).point
        delta = [target[0] - corner[0], target[1] - corner[1]]
      } else {
        delta = [point[0] - drag.start[0], point[1] - drag.start[1]]
        if (!free) delta = [snapTo(delta[0], GRID), snapTo(delta[1], GRID)]
      }
      this.moveWalls(drag.moves, delta)
      return
    }
    if (onWall(original)) {
      const host = plan.walls.find((wall) => wall.id === original.host)
      if (!host) return
      // Slide by how far the pointer moved along the wall, so the part grabbed stays under the pointer.
      const along = [host.b[0] - host.a[0], host.b[1] - host.a[1]]
      const length = Math.hypot(along[0], along[1]) || 1
      const moved = ((point[0] - drag.start[0]) * along[0] + (point[1] - drag.start[1]) * along[1]) / length
      const offset = this.fitOnWall(host, original, original.position[0] + moved)
      this.engine.update({ ...copyRecord(original), position: [offset, original.position[1], original.position[2]] })
      return
    }
    let x = original.position[0] + point[0] - drag.start[0]
    let z = original.position[2] + point[1] - drag.start[1]
    if (!free) {
      x = snapTo(x, GRID)
      z = snapTo(z, GRID)
    }
    const moved: ObjectRecord = { ...copyRecord(original), position: [round(x), original.position[1], round(z)] }
    // A pool's coping follows the ground it is moved over.
    if (isPool(moved)) moved.position[1] = copingHeight(moved, (spot) => this.engine.ground(spot[0], spot[1]))
    this.engine.update(moved)
  }

  /** Keeps an opening (with its margins) or a wall item inside its wall. */
  private fitOnWall(host: ObjectRecord, record: ObjectRecord, offset: number): number {
    if (isOpening(record)) return fitOpeningOffset(host, offset, record.size[0])
    // A deck's ledger keeps its middle on the wall; the deck itself may run past the wall's ends.
    if (isDeck(record)) return round(Math.max(0, Math.min(wallLength(host), offset)))
    const half = Math.min(record.size[0] / 2, wallLength(host) / 2)
    return round(Math.max(half, Math.min(wallLength(host) - half, offset)))
  }

  private moveWalls(moves: Move[], delta: Point) {
    for (const move of moves) {
      const next = copyRecord(move.record)
      for (const end of move.ends) next[end] = [round(move.record[end][0] + delta[0]), round(move.record[end][1] + delta[1])]
      if (distance(next.a, next.b) < 0.1) continue
      this.engine.update(next)
    }
  }

  private onPointerUp = (event: PointerEvent) => {
    // A release where the pointer last was adds nothing: picking again would hit ground the stroke has just raised.
    const moved = !this.strokeScreen || this.strokeScreen[0] !== event.clientX || this.strokeScreen[1] !== event.clientY
    if (this.lot.stroking && this.lot.end(event.pointerId, moved ? { point: this.strokeAt(event) } : null)) {
      this.releasePointer(event.pointerId)
      return
    }
    const press = this.toolPress
    if (press && event.pointerId === press.pointerId) {
      this.toolPress = null
      this.releasePointer(press.pointerId)
      if (press.dragging) this.tools.dragEnd(this.toolPoint(event), event.altKey, this.toolPick(event))
      else this.tools.click(this.toolPoint(event), event.altKey, this.toolPick(event))
      return
    }
    const drag = this.drag
    if (drag && event.pointerId === drag.pointerId) {
      this.releasePointer(drag.pointerId)
      this.drag = null
      if (drag.active) {
        if (drag.original.kind === ObjectKind.Wall) this.mergeWalls(drag.moves.map((move) => move.record.id))
        this.engine.commit()
        this.engine.flush()
        this.hooks.announce(drag.node ? 'Corner moved.' : 'Moved.')
      }
      return
    }
    const click = this.clickCandidate
    this.clickCandidate = null
    if (!click || event.button !== 0 || Math.hypot(event.clientX - click.x, event.clientY - click.y) >= DRAG_THRESHOLD) return
    if (this.placer.active) {
      this.canvas.focus({ preventScroll: true })
      this.placer.click(this.placerInput(event), event.shiftKey)
      this.refreshHistory()
      this.markLibrary()
      if (!this.placer.active) this.canvas.style.cursor = this.tools.active ? 'crosshair' : ''
      return
    }
    if (this.tools.active) {
      this.canvas.focus({ preventScroll: true })
      this.tools.click(this.toolPoint(event), event.altKey, this.toolPick(event), event.shiftKey)
      return
    }
    const room = this.roomRecordAt(event)
    if (this.doc.selected !== room) this.select(room)
  }

  /** The record holding the surfaces of the room whose floor is under the pointer, or 0. */
  private roomRecordAt(event: PointerEvent): number {
    const plan = this.plan()
    if (!plan.rooms.length) return 0
    const hit = this.pickAt(event)
    if (hit.kind !== PickKind.Floor) return 0
    const room = this.engine.roomAt(this.level, hit.point[0], hit.point[2])
    if (room === null) return 0
    return [...plan.rooms].reverse().find((record) => record.level === this.level && this.engine.roomAt(this.level, record.position[0], record.position[2]) === room)?.id ?? 0
  }

  private onPointerCancel = (event: PointerEvent) => {
    if (this.lot.stroking && event.pointerId === this.lot.pointerId()) {
      this.lot.cancelStroke()
      this.releasePointer(event.pointerId)
      return
    }
    if (this.drag && event.pointerId === this.drag.pointerId) this.cancelDrag()
    if (this.toolPress && event.pointerId === this.toolPress.pointerId) {
      this.toolPress = null
      this.tools.cancel()
    }
  }

  private onCanvasKey = (event: KeyboardEvent) => {
    // During a grading stroke only Escape (which cancels it) does anything, so no other edit joins the stroke.
    if (this.lot.stroking && event.key !== 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    const selection = this.selection
    if (event.key === 'Escape') {
      event.preventDefault()
      event.stopImmediatePropagation()
      this.dropToolPress()
      if (this.cancelDrag()) return
      if (this.lot.cancelStroke()) return
      if (this.lot.grading) {
        this.lot.setMode(null)
        this.canvas.style.cursor = ''
        this.hooks.announce('Grading stopped.')
        return
      }
      if (this.placer.cancel()) {
        this.refreshHistory()
        this.markLibrary()
        this.canvas.style.cursor = ''
        this.hooks.announce('Placement stopped.')
        return
      }
      if (this.tools.cancel()) {
        this.hooks.announce('Drawing stopped.')
        return
      }
      if (this.tools.active) {
        this.setTool('select')
        this.hooks.announce('Select tool.')
        return
      }
      if (this.doc.selected !== 0) {
        this.select(0)
        this.hooks.announce('Selection cleared.')
        return
      }
      if (this.lot.open) {
        this.lot.show(false)
        this.hooks.announce('Lot and lawn panel closed.')
        return
      }
      this.hooks.leaveView()
      return
    }
    if (event.key === 'Enter' && this.tools.finish()) {
      event.preventDefault()
      event.stopImmediatePropagation()
      return
    }
    if (!selection || this.tools.active || event.ctrlKey || event.metaKey || event.altKey) return
    const step = event.shiftKey ? NUDGE_FAR : NUDGE
    const move: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] }
    const delta = move[event.key]
    if (!delta) return
    event.preventDefault()
    event.stopImmediatePropagation()
    this.nudge(selection, delta)
  }

  private nudge(selection: ObjectRecord, delta: Point) {
    if (selection.kind === ObjectKind.Room) return
    if (isGroundLine(selection)) {
      const plan = chainsOf(this.plan(), selection)
      const moves = this.collectMoves(plan, [...pathEndsAt(plan, selection.a), ...pathEndsAt(plan, selection.b)])
      this.engine.begin()
      this.moveWalls(moves, delta)
      this.engine.commit()
    } else if (selection.kind === ObjectKind.Wall) {
      const plan = this.plan()
      const moves = this.collectMoves(plan, [...endsAt(plan, selection.level, selection.a), ...endsAt(plan, selection.level, selection.b)])
      this.engine.begin()
      this.moveWalls(moves, delta)
      this.engine.commit()
    } else if (onWall(selection)) {
      const host = this.plan().walls.find((wall) => wall.id === selection.host)
      if (!host) return
      const along = delta[0] !== 0 ? delta[0] : -delta[1]
      this.engine.update({ ...copyRecord(selection), position: [this.fitOnWall(host, selection, selection.position[0] + along), selection.position[1], selection.position[2]] })
    } else {
      this.engine.update({ ...copyRecord(selection), position: [round(selection.position[0] + delta[0]), selection.position[1], round(selection.position[2] + delta[1])] })
    }
    this.engine.flush()
  }

  private onGlobalKey = (event: KeyboardEvent) => {
    this.tools.clearGhost()
    if (event.key === 'Escape' && this.placer.active) {
      // Placement may start from a catalog button, which keeps the focus; Escape stops it wherever the focus is.
      event.preventDefault()
      this.stopPlacing()
      return
    }
    if (this.lot.stroking) return
    const target = event.target as HTMLElement | null
    const typing = target && (target.tagName === 'INPUT' || target.tagName === 'SELECT' || target.tagName === 'TEXTAREA')
    if (typing) return
    const mod = event.ctrlKey || event.metaKey
    const key = event.key.toLowerCase()
    const tools: Record<string, ToolName> = { v: 'select', w: 'wall', m: 'room', d: 'door', g: 'garage', n: 'window', o: 'dormer', k: 'deck', p: 'path', q: 'pool', e: 'fence' }
    if (key === 'r' && !mod && !event.altKey && this.placer.active) {
      event.preventDefault()
      this.placer.turn(event.shiftKey ? -ROTATE_STEP : ROTATE_STEP)
      return
    }
    if (mod && key === 'z') {
      event.preventDefault()
      if (event.shiftKey) this.redo()
      else this.undo()
    } else if (mod && key === 'y') {
      event.preventDefault()
      this.redo()
    } else if (mod && key === 'd') {
      event.preventDefault()
      this.duplicate()
    } else if (mod || event.altKey) {
      return
    } else if ((event.key === 'Delete' || event.key === 'Backspace') && this.doc.selected !== 0) {
      event.preventDefault()
      this.deleteSelection()
    } else if (key === 'b') {
      event.preventDefault()
      this.addBlock()
    } else if (key === 'f' || key === 't') {
      event.preventDefault()
      this.settle()
      if (this.tools.active) this.setTool('select')
      this.lot.show(false)
      this.library.open(key === 'f' ? 'living' : 'stairs')
    } else if (key === '/') {
      event.preventDefault()
      this.library.focusSearch()
    } else if (key === 'l') {
      event.preventDefault()
      this.lot.show(!this.lot.open)
    } else if (key === 'c' && this.tools.tool === 'path') {
      event.preventDefault()
      this.tools.toggleCurve()
    } else if (key === 'r' && this.selection) {
      event.preventDefault()
      this.rotate(event.shiftKey ? -ROTATE_STEP : ROTATE_STEP)
    } else if (key in tools) {
      event.preventDefault()
      this.setTool(tools[key])
      if (tools[key] !== 'select') this.library.open(tools[key], false)
      this.hooks.announce(`${tools[key] === 'garage' ? 'Garage door' : tools[key].replace(/^./, (letter) => letter.toUpperCase())} tool.`)
    } else if (event.key === 'PageUp' || event.key === 'PageDown') {
      event.preventDefault()
      this.setLevel(this.level + (event.key === 'PageUp' ? 1 : -1))
    }
  }

  /** Stops item placement for Undo or Redo: the preview was never kept, so dropping it is the whole step. */
  private stopPlacing(): boolean {
    if (!this.placer.cancel()) return false
    this.refreshHistory()
    this.markLibrary()
    this.canvas.style.cursor = this.tools.active ? 'crosshair' : ''
    this.hooks.announce('Placement stopped.')
    return true
  }

  undo() {
    if (this.stopPlacing()) return
    if (this.drag || this.tools.drawing || this.lot.busy) this.settle()
    this.engine.undo()
    this.engine.flush()
    this.hooks.announce('Undone.')
  }

  redo() {
    if (this.stopPlacing()) return
    if (this.drag || this.tools.drawing || this.lot.busy) this.settle()
    this.engine.redo()
    this.engine.flush()
    this.hooks.announce('Redone.')
  }

  addBlock() {
    this.settle()
    const centre = this.engine.pick(0, 0, PickFlags.GroundOnly)
    const start: Point = centre.kind === PickKind.None ? [0, 0] : [snapTo(centre.point[0], GRID), snapTo(centre.point[2], GRID)]
    const spot = this.freeSpot(start, 2, 2)
    if (!spot) {
      this.hooks.announce('There is no free spot for a block near the middle of the view.')
      return
    }
    const [x, z] = spot
    const tag = this.engine.create({ ...emptyRecord(ObjectKind.Block), position: [round(x), 0, round(z)], size: [2, 1, 2] })
    this.pendingSelect.set(tag, 'Block added.')
    this.engine.flush()
  }

  /**
   * Roofs this floor: the engine splits its outline into rectangles whose roofs merge in valleys. The floor's roofs are replaced
   * (dormers stay) in one undo step.
   */
  addRoof() {
    this.settle()
    const style = this.roofStyle
    const roofs = this.engine.autoRoof(this.level, style)
    if (!roofs.length) {
      this.hooks.announce('Draw walls on this floor first: the roof covers them.')
      return
    }
    const replaced = this.plan().records.filter((record) => record.kind === ObjectKind.Roof && record.level === this.level && !(record.flags & RoofFlag.Dormer))
    this.engine.begin()
    for (const record of replaced) this.engine.remove(record.id)
    const tags = roofs.map((roof) => this.engine.create(roof))
    this.engine.commit()
    const what = roofs.length === 1 ? 'Roof added' : `${roofs.length} roofs added, joined in valleys`
    this.pendingSelect.set(tags[0], `${what}${replaced.length ? `, replacing ${replaced.length === 1 ? 'the old roof' : `${replaced.length} old roofs`}` : ''}.`)
    this.engine.flush()
    // Roofs show only with the walls up.
    if (this.view !== 'Full') this.setView('Full')
  }

  /**
   * Nearest spot to `start`, on a 0.5 m ring search, whose footprint misses every block's bounding circle and, given a `span`
   * (level and height range above its floor), every free item on that level whose height range overlaps it.
   */
  freeSpot(start: Point, width: number, depth: number, span?: { level: number; range: (point: Point) => [number, number] }): Point | null {
    const plan = this.plan()
    // Only consider spots where the whole footprint is on the lot (the engine would clamp anything else back).
    const limitX = Math.max(0, plan.lot.width / 2 - width / 2)
    const limitZ = Math.max(0, plan.lot.depth / 2 - depth / 2)
    const legal = (x: number, z: number) => Math.abs(x) <= limitX && Math.abs(z) <= limitZ
    start = [Math.max(-limitX, Math.min(limitX, start[0])), Math.max(-limitZ, Math.min(limitZ, start[1]))]
    const radius = Math.hypot(width, depth) / 2
    const items = span ? plan.items.filter((item) => item.host === 0 && item.level === span.level) : []
    const clear = (other: ObjectRecord, x: number, z: number) => Math.hypot(other.position[0] - x, other.position[2] - z) >= radius + Math.hypot(other.size[0], other.size[2]) / 2
    const free = (x: number, z: number) => {
      if (!plan.blocks.every((block) => clear(block, x, z))) return false
      if (!span) return true
      const [bottom, top] = span.range([x, z])
      return items.every((item) => item.position[1] >= top || item.position[1] + item.size[1] <= bottom || clear(item, x, z))
    }
    if (free(start[0], start[1])) return start
    for (let ring = 1; ring <= 40; ring++) {
      const r = ring * 0.5
      const steps = 8 * ring
      for (let i = 0; i < steps; i++) {
        const a = (i / steps) * Math.PI * 2
        const x = snapTo(start[0] + Math.cos(a) * r, GRID)
        const z = snapTo(start[1] + Math.sin(a) * r, GRID)
        if (legal(x, z) && free(x, z)) return [x, z]
      }
    }
    return null
  }

  /** Applies an inspector change. What a path or fence is made of applies to every one joined to it, as one step. */
  private applyInspector(record: ObjectRecord) {
    this.tools.clearGhost()
    const before = this.selection
    if (!isGroundLine(record) || !before || before.id !== record.id) {
      this.engine.update(record)
      this.engine.flush()
      return
    }
    const shared = before.thickness !== record.thickness || before.finish !== record.finish || before.finish2 !== record.finish2 || before.style !== record.style || (isFence(record) && before.size[1] !== record.size[1])
    const chain = shared ? pathChain(chainsOf(this.plan(), record), record.id).filter((other) => other.id !== record.id) : []
    if (!chain.length) {
      this.engine.update(record)
      this.engine.flush()
      return
    }
    this.engine.begin()
    this.engine.update(record)
    for (const other of chain) this.engine.update({ ...copyRecord(other), thickness: record.thickness, finish: record.finish, finish2: record.finish2, style: record.style, size: isFence(other) ? [other.size[0], record.size[1], other.size[2]] : other.size })
    this.engine.commit()
    this.engine.flush()
    this.hooks.announce(`Changed the whole ${isFence(record) ? 'fence' : 'path'}, ${chain.length + 1} segments.`)
  }

  /** Gives every wall on the selected wall's floor its outside finish and brick or stone below, as one undo step. */
  applyOutsideToFloor() {
    const selection = this.selection
    if (!selection || selection.kind !== ObjectKind.Wall) return
    this.settle()
    const walls = this.plan().walls.filter((wall) => wall.level === selection.level && wall.id !== selection.id)
    if (!walls.length) {
      this.hooks.announce('This is the only wall on this floor.')
      return
    }
    this.engine.begin()
    for (const wall of walls) {
      this.engine.update({ ...copyRecord(wall), finish: selection.finish, style: selection.style, overhang: Math.min(selection.overhang, wall.size[1]) })
    }
    this.engine.commit()
    this.engine.flush()
    this.hooks.announce(`The outside look went on ${walls.length + 1} walls on this floor.`)
  }

  duplicate() {
    const selection = this.selection
    if (!selection) return
    if (selection.kind === ObjectKind.Room) {
      this.hooks.announce('A room has one set of surfaces. Choose a finish in Surfaces and click another room.')
      return
    }
    this.settle()
    const copy = copyRecord(selection)
    copy.id = 0
    if (selection.kind === ObjectKind.Wall || isGroundLine(selection)) {
      copy.a = [round(selection.a[0] + 1), round(selection.a[1] + 1)]
      copy.b = [round(selection.b[0] + 1), round(selection.b[1] + 1)]
    } else if (onWall(selection)) {
      const host = this.plan().walls.find((wall) => wall.id === selection.host)
      if (!host) return
      copy.position[0] = this.fitOnWall(host, selection, selection.position[0] + selection.size[0] + 0.3)
    } else {
      copy.position = [round(selection.position[0] + 1), selection.position[1], round(selection.position[2] + 1)]
    }
    const tag = this.engine.create(copy)
    this.pendingSelect.set(tag, `${recordName(selection)} duplicated.`)
    this.engine.flush()
  }

  deleteSelection() {
    const selection = this.selection
    const id = this.doc.selected
    if (!id) return
    this.settle()
    const plan = selection?.kind === ObjectKind.Wall ? this.plan() : null
    const openings = plan ? plan.openings.filter((opening) => opening.host === id).length : 0
    const items = plan ? plan.items.filter((item) => item.host === id).length : 0
    const decks = plan ? plan.decks.filter((deck) => deck.host === id).length : 0
    this.engine.remove(id)
    this.engine.flush()
    const parts = [openings ? `${openings} ${openings === 1 ? 'opening' : 'openings'}` : '', items ? `${items} ${items === 1 ? 'thing' : 'things'} hung on it` : ''].filter(Boolean)
    const kept = decks ? ` ${decks === 1 ? 'Its deck stays' : `Its ${decks} decks stay`} standing on posts.` : ''
    this.hooks.announce((parts.length ? `Deleted, with ${parts.join(' and ')}.` : 'Deleted.') + kept)
  }

  rotate(degrees: number) {
    const selection = this.selection
    if (!selection) return
    if (!turns(selection)) {
      this.hooks.announce(isOpening(selection) ? 'Doors and windows turn with their wall.' : selection.kind === ObjectKind.Room ? 'A room turns with its walls.' : `Turn ${isPath(selection) ? 'paths' : isFence(selection) ? 'fences' : 'walls'} by dragging their ends.`)
      return
    }
    if (onWall(selection)) {
      this.engine.update({ ...copyRecord(selection), position: [selection.position[0], selection.position[1], selection.position[2] < 0 ? 1 : -1] })
      this.engine.flush()
      this.hooks.announce('Moved to the other side of the wall.')
      return
    }
    this.engine.update({ ...copyRecord(selection), yaw: (((selection.yaw + degrees) % 360) + 360) % 360 })
    this.engine.flush()
  }
}
