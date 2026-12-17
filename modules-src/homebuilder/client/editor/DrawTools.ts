import type { Engine } from '../wasm/Engine'
import { ObjectKind, PickKind, copyRecord } from '../wasm/Protocol'
import type { ObjectRecord, PickHit } from '../wasm/Protocol'
import { freeDeck, ledgerDeck, wallSide } from './deck'
import { defaultPath, defaultPathSettings, smoothBends, snapPathPoint } from './path'
import type { PathSettings, PathSnap } from './path'
import { JOIN_TOLERANCE, defaultOpening, defaultWall, distance, fitOpeningOffset, nearestWall, projectOnWall, round, snapPoint } from './plan'
import type { Plan, Point, Snap } from './plan'

export type ToolName = 'select' | 'wall' | 'room' | 'door' | 'window' | 'deck' | 'path'

type DeckStart = { kind: 'free'; corner: Point } | { kind: 'ledger'; wall: ObjectRecord; offset: number; side: 1 | -1 }

export type ToolHost = {
  engine: Engine
  plan: () => Plan
  level: () => number
  /** Creates an object now and returns its id (0 when the engine refused it). */
  createNow: (record: ObjectRecord) => number
  announce: (text: string) => void
  status: (text: string) => void
  select: (id: number) => void
}

const MIN_WALL = 0.1

const snapNames: Record<Snap['kind'], string> = {
  free: 'no snap',
  grid: 'grid',
  end: 'wall end',
  wall: 'on a wall',
  angle: 'angle',
}

const toolHints: Record<ToolName, string> = {
  select: '',
  wall: 'Wall: click to start, click again for each corner. Enter or double-click finishes, Escape stops. Alt turns off snapping.',
  room: 'Room: click one corner, then the opposite corner. Escape stops.',
  door: 'Door: click a wall to put a door in it.',
  window: 'Window: click a wall to put a window in it.',
  deck: 'Deck: click the face of a wall to start a deck on a ledger there, or open ground for a free-standing one; click again for the far corner. Escape stops.',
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
  private segmentStart: Point | null = null
  private corner: Point | null = null
  private deckStart: DeckStart | null = null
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
    return this.busy || this.segmentStart !== null || this.corner !== null || this.deckStart !== null || this.pathPoints.length > 0
  }

  setTool(tool: ToolName) {
    this.cancel()
    this.tool = tool
    this.host.status(toolHints[tool])
  }

  /** Drops the preview and any half-drawn chain. Returns whether there was one. */
  cancel(): boolean {
    const had = this.busy || this.segmentStart !== null || this.corner !== null || this.deckStart !== null || this.pathPoints.length > 0
    this.dropPreview()
    this.pathPoints = []
    this.pathPlaced = []
    this.chainStart = null
    this.segmentStart = null
    this.corner = null
    this.deckStart = null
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
    else if (this.tool === 'door' || this.tool === 'window') this.hoverOpening(ground, hit)
    else if (this.tool === 'deck') this.hoverDeck(ground, free, hit)
    else if (this.tool === 'path') this.hoverPath(ground, free)
  }

  click(ground: Point | null, free: boolean, hit: PickHit | null) {
    if (this.tool === 'wall') this.clickWall(ground, free)
    else if (this.tool === 'room') this.clickRoom(ground, free)
    else if (this.tool === 'door' || this.tool === 'window') this.clickOpening(ground, hit)
    else if (this.tool === 'deck') this.clickDeck(ground, free, hit)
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
      return
    }
    const length = distance(start, snap.point)
    if (length < MIN_WALL) return
    this.showPreview([defaultWall(this.host.level(), [...start], snap.point)])
    this.host.status(`Wall ${length.toFixed(2)} m (${snapNames[snap.kind]}). Click to place, Enter to finish, Escape to stop.`)
  }

  private clickWall(ground: Point | null, free: boolean) {
    if (!ground) return
    const snap = this.wallSnap(ground, free)
    const start = this.segmentStart
    if (!start) {
      this.chainStart = snap.point
      this.segmentStart = snap.point
      this.host.status('Click the end of this wall. Enter or double-click finishes, Escape stops.')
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
    this.host.status(`Room ${width.toFixed(2)} × ${depth.toFixed(2)} m. Click to place, Escape to stop.`)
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
    const name = this.tool === 'door' ? 'door' : 'window'
    this.host.status(found ? `Click to put a ${name} in wall #${found.wall.id}.` : toolHints[this.tool])
  }

  private clickOpening(ground: Point | null, hit: PickHit | null) {
    const found = this.hostWall(ground, hit)
    const kind = this.tool === 'door' ? ObjectKind.Door : ObjectKind.Window
    const name = this.tool === 'door' ? 'Door' : 'Window'
    if (!found) {
      this.host.announce(`${name}s go in a wall. Click on a wall.`)
      return
    }
    const record = defaultOpening(kind, found.wall.id, 0)
    record.position[0] = fitOpeningOffset(found.wall, found.offset, record.size[0])
    const id = this.host.createNow(record)
    if (!id) return
    this.host.select(id)
    this.host.announce(`${name} added, ${round(record.size[0])} m wide.`)
  }

  private deckFor(start: DeckStart, ground: Point, free: boolean): ObjectRecord {
    if (start.kind === 'ledger') return ledgerDeck(start.wall, start.offset, start.side, ground)
    const snap = snapPoint(this.host.plan(), this.host.level(), ground, { free, exclude: this.excluded() })
    return freeDeck(start.corner, snap.point)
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
    const record = this.deckFor(start, ground, free)
    if (!this.showPreview([record])) return
    const where = start.kind === 'ledger' ? ` on wall #${start.wall.id}` : ''
    this.host.status(`Deck ${this.describeDeck(record)}${where}. Click to place, Escape to stop.`)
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
      const snap = snapPoint(this.host.plan(), this.host.level(), ground, { free, exclude: this.excluded() })
      this.deckStart = { kind: 'free', corner: snap.point }
      this.host.status('Click the opposite corner of the deck.')
      return
    }
    if (!ground) return
    this.hoverDeck(ground, free)
    const placed = this.commitPreview()
    if (!placed.length) return
    this.deckStart = null
    this.host.status(toolHints.deck)
    this.host.select(placed[0].id)
    this.host.announce(`Deck added, ${this.describeDeck(placed[0])}${start.kind === 'ledger' ? `, on a ledger on wall #${start.wall.id}` : ''}.`)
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
