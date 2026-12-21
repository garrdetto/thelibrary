import type { Engine } from '../wasm/Engine'
import { DoorStyle, ObjectKind, PickKind, PoolShape, RoofFlag, copyRecord } from '../wasm/Protocol'
import type { ObjectRecord, PickHit } from '../wasm/Protocol'
import { deckCorners, deckHitsHouse, fitDeck, freeDeck, ledgerDeck, wallSide, yawAlong } from './deck'
import { defaultPath, defaultPathSettings, smoothBends, snapPathPoint } from './path'
import type { PathSettings, PathSnap } from './path'
import { copingHeight, describePool, poolBetween, poolCorners } from './pool'
import { JOIN_TOLERANCE, defaultOpening, defaultWall, distance, dormerOn, fitOpeningOffset, nearestWall, projectOnWall, round, snapPoint, turnFrom, wallEndingAt } from './plan'
import type { Plan, Point, Snap } from './plan'

export type ToolName = 'select' | 'wall' | 'room' | 'door' | 'garage' | 'window' | 'dormer' | 'deck' | 'path' | 'pool'

type DeckStart = { kind: 'free'; corner: Point; yaw: number } | { kind: 'ledger'; wall: ObjectRecord; offset: number; side: 1 | -1 }

/** A measurement shown beside the cursor while drawing: its text, where it sits in plan, and the corners a point lines up with. */
export type Measure = { text: string; at: Point; from?: Point; guides?: Point[] }

export type ToolHost = {
  engine: Engine
  plan: () => Plan
  level: () => number
  /** Creates an object now and returns its id (0 when the engine refused it). */
  createNow: (record: ObjectRecord) => number
  announce: (text: string) => void
  status: (text: string) => void
  select: (id: number) => void
  /** Shows (or with null hides) the live measurement while drawing. */
  measure: (measure: Measure | null) => void
  /** Whether a plan point is inside a room on a level (the house a deck must stay out of). */
  inRoom: (level: number, point: Point) => boolean
}

/** How far a free deck's first corner may be from a wall for the deck to line up with that wall. */
const DECK_ALIGN_REACH = 2

const MIN_WALL = 0.1

const snapNames: Record<Snap['kind'], string> = {
  free: 'no snap',
  grid: 'grid',
  end: 'wall end',
  wall: 'on a wall',
  angle: 'angle',
  align: 'lined up with a corner',
  length: 'same length as another wall',
}

const toolHints: Record<ToolName, string> = {
  select: '',
  wall: 'Wall: press and drag to draw one wall, or click corner by corner. Enter or double-click finishes, Escape stops. Alt turns off snapping.',
  room: 'Room: drag from one corner to the opposite one, or click both corners. Escape stops.',
  door: 'Door: click a wall to put a door in it. Choose its style in the panel.',
  garage: 'Garage door: click a wall to put a garage door in it. Choose its style in the panel.',
  window: 'Window: click a wall to put a window in it. Choose its style in the panel.',
  dormer: 'Dormer: click a roof slope where the dormer\'s front wall should stand. It gets a window; size and pitch are in the panel.',
  deck: 'Deck: drag out from the face of a wall for a deck on a ledger there, or across open ground for a free-standing one (clicking both corners works too). Decks stop at the house and line up with angled walls. Escape stops.',
  pool: 'Pool: drag across open ground from the shallow end to the far corner of the water, or click both corners. Pools stay clear of the house; shape, depths and features are in the panel. Escape stops.',
  path: 'Path: click to start, click again at each turn. Enter or double-click finishes, Escape stops, C switches curves on or off, Alt turns off snapping.',
}

const pathSnapNames: Record<PathSnap['kind'], string> = { free: 'no snap', grid: 'grid', end: 'path end', edge: 'edge of a path', angle: 'angle' }

/**
 * Drawing tools. Each wall segment or room is one edit: the preview is an open engine transaction that the
 * click commits (one undo step) and Escape cancels.
 */
export class DrawTools {
  tool: ToolName = 'select'
  private chainStart: Point | null = null
  /** The far end of the wall the current segment continues, to measure the turn from. */
  private previous: Point | null = null
  /** True while a press-and-drag is drawing: its release places the piece and ends the chain. */
  private dragging = false
  private segmentStart: Point | null = null
  private corner: Point | null = null
  private deckStart: DeckStart | null = null
  private poolStart: { corner: Point; yaw: number } | null = null
  /** New pools take this shape (the last one chosen in the panel). */
  poolShape: number = PoolShape.Rectangle
  private preview: ObjectRecord[] = []
  /** The path being drawn: its corners so far and the segments already placed (as committed). */
  private pathPoints: Point[] = []
  private pathPlaced: ObjectRecord[] = []
  /** New paths are made of this (the last path chosen or a preset), and run as smooth curves when `curved`. */
  pathSettings: PathSettings = defaultPathSettings()
  curved = false

  constructor(private readonly host: ToolHost) {}

  get active() {
    return this.tool !== 'select'
  }

  /** True while a preview transaction is open. */
  get busy() {
    return this.preview.length > 0
  }

  /** True from the first click of a wall or room until it is finished or stopped, previewing or not. */
  get drawing() {
    return this.busy || this.segmentStart !== null || this.corner !== null || this.deckStart !== null || this.poolStart !== null || this.pathPoints.length > 0
  }

  /** Tools that draw by pressing and dragging. */
  get draggable() {
    return this.tool === 'wall' || this.tool === 'room' || this.tool === 'deck' || this.tool === 'pool'
  }

  /** A press-and-drag began at this point: it starts the piece there unless a click already did. */
  dragStart(ground: Point | null, free: boolean, hit: PickHit | null) {
    this.dragging = true
    if (this.tool === 'wall' && !this.segmentStart) this.clickWall(ground, free)
    else if (this.tool === 'room' && !this.corner) this.clickRoom(ground, free)
    else if (this.tool === 'deck' && !this.deckStart) this.clickDeck(ground, free, hit)
    else if (this.tool === 'pool' && !this.poolStart) this.clickPool(ground, free)
  }

  /** The drag was released here: places the piece, and a dragged wall ends its chain (the next drag snaps to its end). */
  dragEnd(ground: Point | null, free: boolean, hit: PickHit | null) {
    this.click(ground, free, hit)
    this.dragging = false
    if (this.tool === 'wall' && this.segmentStart && !this.busy) {
      this.segmentStart = null
      this.chainStart = null
      this.previous = null
      this.host.measure(null)
      this.host.status(toolHints.wall)
    }
  }

  setTool(tool: ToolName) {
    this.cancel()
    this.tool = tool
    this.host.status(toolHints[tool])
  }

  /** Drops the preview and any half-drawn chain. Returns whether there was one. */
  cancel(): boolean {
    const had = this.busy || this.segmentStart !== null || this.corner !== null || this.deckStart !== null || this.poolStart !== null || this.pathPoints.length > 0
    this.dropPreview()
    this.pathPoints = []
    this.pathPlaced = []
    this.chainStart = null
    this.segmentStart = null
    this.previous = null
    this.corner = null
    this.deckStart = null
    this.poolStart = null
    this.dragging = false
    this.host.measure(null)
    if (had) this.host.status(toolHints[this.tool])
    return had
  }

  /** Ends a wall chain, keeping what is already placed. */
  finish(): boolean {
    if (this.tool === 'path' && this.pathPoints.length) {
      const count = this.pathPlaced.length
      this.cancel()
      this.host.announce(count ? `Path finished, ${count} ${count === 1 ? 'segment' : 'segments'}.` : 'Path stopped.')
      return true
    }
    if (this.tool !== 'wall' || this.segmentStart === null) return false
    this.cancel()
    this.host.announce('Walls finished.')
    return true
  }

  /** Switches new path segments between straight runs and one smooth curve through the corners. */
  toggleCurve() {
    this.curved = !this.curved
    this.host.announce(this.curved ? 'Curved paths: the path bends smoothly through each corner.' : 'Straight paths: each segment runs straight between corners.')
  }

  hover(ground: Point | null, free: boolean, hit: PickHit | null) {
    if (this.tool === 'wall') this.hoverWall(ground, free)
    else if (this.tool === 'room') this.hoverRoom(ground, free)
    else if (this.tool === 'door' || this.tool === 'garage' || this.tool === 'window') this.hoverOpening(ground, hit)
    else if (this.tool === 'dormer') this.hoverDormer(hit)
    else if (this.tool === 'deck') this.hoverDeck(ground, free, hit)
    else if (this.tool === 'pool') this.hoverPool(ground, free)
    else if (this.tool === 'path') this.hoverPath(ground, free)
  }

  click(ground: Point | null, free: boolean, hit: PickHit | null) {
    if (this.tool === 'wall') this.clickWall(ground, free)
    else if (this.tool === 'room') this.clickRoom(ground, free)
    else if (this.tool === 'door' || this.tool === 'garage' || this.tool === 'window') this.clickOpening(ground, hit)
    else if (this.tool === 'dormer') this.clickDormer(hit)
    else if (this.tool === 'deck') this.clickDeck(ground, free, hit)
    else if (this.tool === 'pool') this.clickPool(ground, free)
    else if (this.tool === 'path') this.clickPath(ground, free)
  }

  private dropPreview() {
    if (!this.preview.length) return
    this.preview = []
    this.host.engine.cancel()
    this.host.engine.flush()
  }

  /** Opens the preview transaction with these objects, or updates the open one. */
  private showPreview(records: ObjectRecord[]): boolean {
    const engine = this.host.engine
    if (this.preview.length === records.length) {
      records.forEach((record, index) => {
        const next = { ...copyRecord(record), id: this.preview[index].id }
        engine.update(next)
        this.preview[index] = next
      })
      engine.flush()
      return true
    }
    this.dropPreview()
    engine.begin()
    const created: ObjectRecord[] = []
    for (const record of records) {
      const id = this.host.createNow(record)
      if (!id) {
        engine.cancel()
        engine.flush()
        return false
      }
      created.push({ ...copyRecord(record), id })
    }
    this.preview = created
    return true
  }

  private commitPreview(): ObjectRecord[] {
    const placed = this.preview
    if (!placed.length) return placed
    this.preview = []
    this.host.engine.commit()
    this.host.engine.flush()
    return placed
  }

  private excluded() {
    return this.preview.map((record) => record.id)
  }

  private wallSnap(ground: Point, free: boolean) {
    return snapPoint(this.host.plan(), this.host.level(), ground, { from: this.segmentStart ?? undefined, free, exclude: this.excluded() })
  }

  private hoverWall(ground: Point | null, free: boolean) {
    if (!ground) return
    const snap = this.wallSnap(ground, free)
    const start = this.segmentStart
    if (!start) {
      this.host.status(`${toolHints.wall} (${snapNames[snap.kind]})`)
      this.host.measure(snap.guides?.length ? { text: '', at: snap.point, guides: snap.guides } : null)
      return
    }
    const length = distance(start, snap.point)
    if (length < MIN_WALL) return
    this.showPreview([defaultWall(this.host.level(), [...start], snap.point)])
    const turn = turnFrom(this.previous, start, snap.point)
    const bearing = Math.round(((Math.atan2(-(snap.point[1] - start[1]), snap.point[0] - start[0]) * 180) / Math.PI + 360) % 360)
    const angle = turn !== null ? `${turn}° from the last wall` : `${bearing}°`
    this.host.measure({ text: `${length.toFixed(2)} m · ${angle}`, at: [(start[0] + snap.point[0]) / 2, (start[1] + snap.point[1]) / 2], from: start, guides: snap.guides })
    const action = this.dragging ? 'Release to place' : 'Click to place, Enter to finish'
    this.host.status(`Wall ${length.toFixed(2)} m, ${angle} (${snapNames[snap.kind]}${snap.match ? ` ${snap.match.toFixed(2)} m` : ''}). ${action}, Escape to stop.`)
  }

  private clickWall(ground: Point | null, free: boolean) {
    if (!ground) return
    const snap = this.wallSnap(ground, free)
    const start = this.segmentStart
    if (!start) {
      this.chainStart = snap.point
      this.segmentStart = snap.point
      // Starting on the end of a wall continues it, so the turn is measured from that wall.
      this.previous = wallEndingAt(this.host.plan(), this.host.level(), snap.point, this.excluded())
      this.host.status(this.dragging ? 'Drag to the end of this wall and release.' : 'Click the end of this wall. Enter or double-click finishes, Escape stops.')
      return
    }
    if (distance(start, snap.point) < MIN_WALL) return
    this.hoverWall(ground, free)
    const placed = this.commitPreview()
    if (!placed.length) return
    const length = distance(start, snap.point)
    const closed = this.chainStart !== null && distance(snap.point, this.chainStart) <= JOIN_TOLERANCE
    if (closed) {
      this.cancel()
      this.host.announce(`Wall added, ${length.toFixed(2)} m. The walls close a loop.`)
      return
    }
    this.previous = start
    this.segmentStart = snap.point
    this.host.announce(`Wall added, ${length.toFixed(2)} m.`)
  }

  private roomWalls(a: Point, b: Point): ObjectRecord[] {
    const level = this.host.level()
    const corners: Point[] = [a, [b[0], a[1]], b, [a[0], b[1]]]
    // Counter-clockwise in plan whichever way the rectangle was dragged, so every room is drawn the same way.
    const clockwise = (b[0] - a[0]) * (b[1] - a[1]) < 0
    const loop = clockwise ? [...corners].reverse() : corners
    return loop.map((corner, index) => defaultWall(level, [...corner], [...loop[(index + 1) % loop.length]]))
  }

  private hoverRoom(ground: Point | null, free: boolean) {
    if (!ground) return
    const snap = snapPoint(this.host.plan(), this.host.level(), ground, { free, exclude: this.excluded() })
    const corner = this.corner
    if (!corner) {
      this.host.status(`${toolHints.room} (${snapNames[snap.kind]})`)
      return
    }
    const width = Math.abs(snap.point[0] - corner[0])
    const depth = Math.abs(snap.point[1] - corner[1])
    if (width < MIN_WALL || depth < MIN_WALL) return
    this.showPreview(this.roomWalls(corner, snap.point))
    this.host.measure({ text: `${width.toFixed(2)} × ${depth.toFixed(2)} m · ${(width * depth).toFixed(1)} m²`, at: [(corner[0] + snap.point[0]) / 2, (corner[1] + snap.point[1]) / 2], guides: snap.guides })
    this.host.status(`Room ${width.toFixed(2)} × ${depth.toFixed(2)} m. ${this.dragging ? 'Release' : 'Click'} to place, Escape to stop.`)
  }

  private clickRoom(ground: Point | null, free: boolean) {
    if (!ground) return
    const snap = snapPoint(this.host.plan(), this.host.level(), ground, { free, exclude: this.excluded() })
    const corner = this.corner
    if (!corner) {
      this.corner = snap.point
      this.host.status('Click the opposite corner of the room.')
      return
    }
    const width = Math.abs(snap.point[0] - corner[0])
    const depth = Math.abs(snap.point[1] - corner[1])
    if (width < MIN_WALL || depth < MIN_WALL) return
    this.hoverRoom(ground, free)
    if (!this.commitPreview().length) return
    this.corner = null
    this.host.measure(null)
    this.host.status(toolHints.room)
    this.host.announce(`Room walls added, ${width.toFixed(2)} × ${depth.toFixed(2)} m.`)
  }

  private hostWall(ground: Point | null, hit: PickHit | null): { wall: ObjectRecord; offset: number } | null {
    const plan = this.host.plan()
    if (hit && hit.kind === PickKind.Object) {
      let record = plan.records.find((candidate) => candidate.id === hit.id)
      if (record && (record.kind === ObjectKind.Door || record.kind === ObjectKind.Window)) {
        const hostId = record.host
        record = plan.walls.find((wall) => wall.id === hostId)
      }
      if (record && record.kind === ObjectKind.Wall) return { wall: record, offset: projectOnWall(record, [hit.point[0], hit.point[2]]).offset }
    }
    if (!ground) return null
    const near = nearestWall(plan, this.host.level(), ground, 0.5)
    return near ? { wall: near.wall, offset: near.offset } : null
  }

  private hoverOpening(ground: Point | null, hit: PickHit | null) {
    const found = this.hostWall(ground, hit)
    const name = this.tool === 'door' ? 'door' : this.tool === 'garage' ? 'garage door' : 'window'
    this.host.status(found ? `Click to put a ${name} in wall #${found.wall.id}.` : toolHints[this.tool])
  }

  private clickOpening(ground: Point | null, hit: PickHit | null) {
    const found = this.hostWall(ground, hit)
    const kind = this.tool === 'window' ? ObjectKind.Window : ObjectKind.Door
    const name = this.tool === 'door' ? 'Door' : this.tool === 'garage' ? 'Garage door' : 'Window'
    if (!found) {
      this.host.announce(`${name}s go in a wall. Click on a wall.`)
      return
    }
    const record = defaultOpening(kind, found.wall.id, 0, this.tool === 'garage' ? DoorStyle.GarageRaised : 0)
    if (this.tool === 'garage') record.size[1] = Math.min(record.size[1], Math.max(0.5, found.wall.size[1] - 0.3))
    record.position[0] = fitOpeningOffset(found.wall, found.offset, record.size[0])
    const id = this.host.createNow(record)
    if (!id) return
    this.host.select(id)
    this.host.announce(`${name} added, ${round(record.size[0])} m wide.`)
  }

  /** The roof under the pointer that a dormer can stand on (not another dormer). */
  private hostRoof(hit: PickHit | null): ObjectRecord | null {
    if (!hit || hit.kind !== PickKind.Object) return null
    const record = this.host.plan().records.find((candidate) => candidate.id === hit.id)
    return record && record.kind === ObjectKind.Roof && !(record.flags & RoofFlag.Dormer) ? record : null
  }

  private hoverDormer(hit: PickHit | null) {
    const roof = this.hostRoof(hit)
    if (!roof || !hit) {
      this.host.status(toolHints.dormer)
      return
    }
    this.host.status(dormerOn(roof, hit.point, hit.normal) ? `Click to add a dormer to roof #${roof.id} here.` : 'Too flat, or too near the ridge, for a dormer here.')
  }

  private clickDormer(hit: PickHit | null) {
    const roof = this.hostRoof(hit)
    if (!roof || !hit) {
      this.host.announce('Dormers stand on a roof. Click a roof slope.')
      return
    }
    const record = dormerOn(roof, hit.point, hit.normal)
    if (!record) {
      this.host.announce('There is no room for a dormer there: pick a steeper slope, further from the ridge.')
      return
    }
    const id = this.host.createNow(record)
    if (!id) return
    this.host.select(id)
    this.host.announce(`Dormer added, ${record.size[2]} m wide with a window.`)
  }

  /** The deck from its start to the cursor, trimmed so it stays out of the house. */
  private deckFor(start: DeckStart, ground: Point, free: boolean): { record: ObjectRecord; trimmed: boolean } {
    const plan = this.host.plan()
    const level = this.host.level()
    const exclude = this.excluded()
    const walls = { ...plan, walls: plan.walls.filter((wall) => !exclude.includes(wall.id)) }
    const rooms = new Map<string, boolean>()
    const inRoom = (point: Point) => {
      const key = `${point[0].toFixed(2)},${point[1].toFixed(2)}`
      let inside = rooms.get(key)
      if (inside === undefined) rooms.set(key, (inside = this.host.inRoom(level, point)))
      return inside
    }
    const fits = (record: ObjectRecord) => {
      const corners = deckCorners(record, plan)
      return !corners || !deckHitsHouse(corners, walls, level, record.host, inRoom)
    }
    if (start.kind === 'ledger') return fitDeck((fu, fw) => ledgerDeck(start.wall, start.offset, start.side, ground, fu, fw), fits)
    const snap = snapPoint(plan, level, ground, { free, exclude })
    const end = snap.point
    const a = start.corner
    return fitDeck((fu, fw) => {
      // Shrink toward the first corner along the deck's own sides.
      const radians = (start.yaw * Math.PI) / 180
      const x: Point = [Math.cos(radians), -Math.sin(radians)]
      const z: Point = [Math.sin(radians), Math.cos(radians)]
      const du = ((end[0] - a[0]) * x[0] + (end[1] - a[1]) * x[1]) * fu
      const dw = ((end[0] - a[0]) * z[0] + (end[1] - a[1]) * z[1]) * fw
      return freeDeck(a, [a[0] + x[0] * du + z[0] * dw, a[1] + x[1] * du + z[1] * dw], undefined, start.yaw)
    }, fits)
  }

  private describeDeck(record: ObjectRecord) {
    return `${record.size[0].toFixed(2)} × ${record.size[2].toFixed(2)} m`
  }

  private hoverDeck(ground: Point | null, free: boolean, hit: PickHit | null = null) {
    const start = this.deckStart
    if (!start) {
      const found = this.hostWall(ground, hit)
      this.host.status(found ? `Click to start a deck on wall #${found.wall.id}.` : toolHints.deck)
      return
    }
    if (!ground) return
    const { record, trimmed } = this.deckFor(start, ground, free)
    if (!this.showPreview([record])) return
    const where = start.kind === 'ledger' ? ` on wall #${start.wall.id}` : start.yaw ? `, lined up with the wall at ${start.yaw}°` : ''
    const corners = deckCorners(record, this.host.plan())
    if (corners) this.host.measure({ text: `${this.describeDeck(record)}${trimmed ? ' · kept clear of the house' : ''}`, at: [(corners[0][0] + corners[2][0]) / 2, (corners[0][1] + corners[2][1]) / 2] })
    this.host.status(`Deck ${this.describeDeck(record)}${where}${trimmed ? ', trimmed to stay out of the house' : ''}. ${this.dragging ? 'Release' : 'Click'} to place, Escape to stop.`)
  }

  private clickDeck(ground: Point | null, free: boolean, hit: PickHit | null) {
    const start = this.deckStart
    if (!start) {
      const found = this.hostWall(ground, hit)
      // The face clicked says which side the deck is on; otherwise the ground point beside the wall does.
      const onFace = found && hit && hit.kind === PickKind.Object && this.host.plan().records.some((record) =>
        record.id === hit.id && (record.id === found.wall.id || record.host === found.wall.id))
      const sidePoint: Point | null = onFace && hit ? [hit.point[0], hit.point[2]] : ground
      if (found && sidePoint) {
        this.deckStart = { kind: 'ledger', wall: found.wall, offset: found.offset, side: wallSide(found.wall, sidePoint) }
        this.host.status('Click how far out and along the wall the deck reaches.')
        return
      }
      if (!ground) return
      const plan = this.host.plan()
      const snap = snapPoint(plan, this.host.level(), ground, { free, exclude: this.excluded() })
      // Near a wall that is not square to the lot, the deck's sides follow that wall.
      const near = nearestWall(plan, this.host.level(), snap.point, DECK_ALIGN_REACH)
      const yaw = near && !free ? yawAlong(near.wall) : 0
      this.deckStart = { kind: 'free', corner: snap.point, yaw: Math.abs(yaw % 90) < 0.5 || Math.abs((yaw % 90) - 90) < 0.5 ? 0 : yaw }
      this.host.status(this.dragging ? 'Drag to the opposite corner of the deck and release.' : 'Click the opposite corner of the deck.')
      return
    }
    if (!ground) return
    this.hoverDeck(ground, free)
    const placed = this.commitPreview()
    if (!placed.length) return
    this.deckStart = null
    this.host.measure(null)
    this.host.status(toolHints.deck)
    this.host.select(placed[0].id)
    this.host.announce(`Deck added, ${this.describeDeck(placed[0])}${start.kind === 'ledger' ? `, on a ledger on wall #${start.wall.id}` : ''}.`)
  }

  /** The pool from its first corner to the cursor, trimmed to stay out of the house, with its coping just above the ground. */
  private poolFor(start: { corner: Point; yaw: number }, ground: Point, free: boolean): { record: ObjectRecord; trimmed: boolean } {
    const plan = this.host.plan()
    const rooms = new Map<string, boolean>()
    const inRoom = (point: Point) => {
      const key = `${point[0].toFixed(2)},${point[1].toFixed(2)}`
      let inside = rooms.get(key)
      if (inside === undefined) rooms.set(key, (inside = this.host.inRoom(0, point)))
      return inside
    }
    const end = snapPoint(plan, 0, ground, { free, exclude: this.excluded() }).point
    const a = start.corner
    const { record, trimmed } = fitDeck((fu, fw) => poolBetween(a, [a[0] + (end[0] - a[0]) * fu, a[1] + (end[1] - a[1]) * fw], this.poolShape, start.yaw),
      (candidate) => !deckHitsHouse(poolCorners(candidate, candidate.overhang), plan, 0, 0, inRoom))
    const engine = this.host.engine
    return { record: { ...record, position: [record.position[0], copingHeight(record, (point) => engine.ground(point[0], point[1])), record.position[2]] }, trimmed }
  }

  private hoverPool(ground: Point | null, free: boolean) {
    const start = this.poolStart
    if (!start || !ground) return
    const { record, trimmed } = this.poolFor(start, ground, free)
    if (!this.showPreview([record])) return
    this.host.measure({ text: `${describePool(record)}${trimmed ? ' · kept clear of the house' : ''}`, at: [record.position[0], record.position[2]] })
    this.host.status(`Pool, ${describePool(record)}${trimmed ? ', trimmed to stay out of the house' : ''}. ${this.dragging ? 'Release' : 'Click'} to place, Escape to stop.`)
  }

  private clickPool(ground: Point | null, free: boolean) {
    if (!ground) return
    const start = this.poolStart
    if (!start) {
      const plan = this.host.plan()
      const snap = snapPoint(plan, 0, ground, { free, exclude: this.excluded() })
      // Beside a wall that is not square to the lot, the pool lines up with it.
      const near = nearestWall(plan, 0, snap.point, DECK_ALIGN_REACH * 2)
      const yaw = near && !free ? yawAlong(near.wall) : 0
      this.poolStart = { corner: snap.point, yaw: Math.abs(yaw % 90) < 0.5 || Math.abs((yaw % 90) - 90) < 0.5 ? 0 : yaw }
      this.host.status(this.dragging ? 'Drag to the far corner of the water and release.' : 'Click the far corner of the water.')
      return
    }
    this.hoverPool(ground, free)
    const placed = this.commitPreview()
    if (!placed.length) return
    this.poolStart = null
    this.host.measure(null)
    this.host.status(toolHints.pool)
    this.host.select(placed[0].id)
    this.host.announce(`Pool added, ${describePool(placed[0])}.`)
  }

  private pathSnap(ground: Point, free: boolean) {
    const from = this.pathPoints.length ? this.pathPoints[this.pathPoints.length - 1] : undefined
    return snapPathPoint(this.host.plan(), ground, { from, free, exclude: this.excluded() })
  }

  /** The chain with its next corner at `point`: the new segment, and the placed ones with the bends that make one curve. */
  private pathChainTo(point: Point): { next: ObjectRecord; placed: ObjectRecord[] } {
    const points = [...this.pathPoints, point]
    const bends = this.curved ? smoothBends(points) : points.slice(1).map(() => 0)
    const last = points.length - 2
    return {
      next: defaultPath(this.pathSettings, [...points[last]] as Point, [...point] as Point, bends[last]),
      placed: this.pathPlaced.map((record, index) => ({ ...copyRecord(record), pitch: this.curved ? bends[index] : record.pitch })),
    }
  }

  private hoverPath(ground: Point | null, free: boolean) {
    if (!ground) return
    const snap = this.pathSnap(ground, free)
    const start = this.pathPoints[this.pathPoints.length - 1]
    if (!start) {
      this.host.status(`${toolHints.path} (${pathSnapNames[snap.kind]})`)
      return
    }
    const length = distance(start, snap.point)
    if (length < MIN_WALL) return
    const chain = this.pathChainTo(snap.point)
    if (!this.showPreview([chain.next])) return
    // Earlier segments re-bend inside the same preview, so Escape puts them back too.
    for (const record of chain.placed) this.host.engine.update(record)
    this.host.engine.flush()
    this.host.status(`Path ${length.toFixed(2)} m, ${this.pathSettings.width} m wide (${pathSnapNames[snap.kind]}${this.curved ? ', curved' : ''}). Click to place, Enter to finish, Escape to stop.`)
  }

  private clickPath(ground: Point | null, free: boolean) {
    if (!ground) return
    const snap = this.pathSnap(ground, free)
    const start = this.pathPoints[this.pathPoints.length - 1]
    if (!start) {
      this.pathPoints = [snap.point]
      this.host.status('Click where the path turns or ends. Enter or double-click finishes, Escape stops.')
      return
    }
    if (distance(start, snap.point) < MIN_WALL) return
    this.hoverPath(ground, free)
    const chain = this.pathChainTo(snap.point)
    const placed = this.commitPreview()
    if (!placed.length) return
    this.pathPlaced = [...chain.placed, { ...chain.next, id: placed[0].id }]
    this.pathPoints = [...this.pathPoints, snap.point]
    const length = distance(start, snap.point)
    if (distance(snap.point, this.pathPoints[0]) <= JOIN_TOLERANCE) {
      this.cancel()
      this.host.announce(`Path added, ${length.toFixed(2)} m. The path closes a loop.`)
      return
    }
    this.host.announce(`Path added, ${length.toFixed(2)} m.`)
  }
}
