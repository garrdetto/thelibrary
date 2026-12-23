import type { Engine } from '../wasm/Engine'
import { ObjectKind, PickKind, copyRecord, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord, PickHit } from '../wasm/Protocol'
import { catalogModel } from './catalog'
import type { Mount } from './catalog'
import { placedRecord, stylesOf } from './placed'
import { GRID, STOREY_HEIGHT, levelElevation, nearestWall, projectOnWall, round, snapTo, wallLength } from './plan'
import type { Plan, Point } from './plan'

/** Where a wall item's centre goes when it is placed without pointing (eye height for pictures, higher for sconces). */
const WALL_CENTRE = 1.5
const SCONCE_CENTRE = 1.75
const UPRIGHT = 0.7

/**
 * Something the placer can put down: a catalog item, or stairs, a rug, a garden bed or a structure. `ground` things stand on the
 * lot wherever it is graded to; `level` things lie on the floor of the level being edited, whatever is on it.
 */
export type Placeable = { label: string; key: string; mount: Mount | 'ground' | 'level'; size: [number, number, number]; record: ObjectRecord }

export function itemPlaceable(index: number): Placeable {
  const model = catalogModel(index)
  return { label: model.label, key: model.key, mount: model.mount, size: model.size, record: { ...emptyRecord(ObjectKind.Item), model: index } }
}

export function placedPlaceable(kind: number, style: number, planting?: number): Placeable {
  const record = placedRecord(kind, style, planting)
  const made = stylesOf(kind)[style]
  return { label: made.label, key: made.key, mount: kind === ObjectKind.Stairs || kind === ObjectKind.Rug ? 'level' : 'ground', size: record.size, record }
}

export type PlacerHost = {
  engine: Engine
  plan: () => Plan
  level: () => number
  createNow: (record: ObjectRecord) => number
  select: (id: number) => void
  announce: (text: string) => void
  status: (text: string) => void
  freeSpot: (start: Point, width: number, depth: number, span?: { level: number; range: (point: Point) => [number, number] }) => Point | null
}

/** What the pointer is over: the nearest object or floor (the preview left out), and the cursor on any level plane. */
export type PlacerInput = { hit: PickHit; plane: (height: number) => Point | null; free: boolean }

/**
 * The ceiling over a point of a level, as the engine measures it (the underside of the floor above, or the lowest wall of the room
 * there); where there is none, as high as the level's tallest wall, or a storey where there are no walls yet.
 */
export function ceilingHeight(plan: Plan, level: number, measured: number | null = null): number {
  if (measured !== null) return measured
  const heights = plan.walls.filter((wall) => wall.level === level).map((wall) => wall.size[1])
  return heights.length ? Math.max(...heights) : STOREY_HEIGHT
}

/** A wall item's record on `wall` with its centre at `point` (x, y, z), on the side of the wall `facing` points to. */
export function onWall(wall: ObjectRecord, model: Placeable, size: [number, number, number], point: [number, number, number], facing: Point): ObjectRecord {
  const length = Math.max(wallLength(wall), 1e-6)
  const dx = (wall.b[0] - wall.a[0]) / length
  const dz = (wall.b[1] - wall.a[1]) / length
  const side = -dz * facing[0] + dx * facing[1] < 0 ? -1 : 1
  const half = Math.min(size[0] / 2, length / 2)
  const offset = Math.max(half, Math.min(length - half, projectOnWall(wall, [point[0], point[2]]).offset))
  const elevation = Math.max(0, Math.min(wall.size[1] - size[1], point[1] - levelElevation(wall.level) - size[1] / 2))
  return { ...copyRecord(model.record), size: [...size], host: wall.id, level: wall.level, position: [round(offset), round(elevation), side] }
}

/**
 * Puts catalog items into the house. Pointing previews the item where it would go (on the floor or on top of furniture, on
 * the wall under the cursor, or hanging from the ceiling) in an open transaction; a click keeps it as one undo step and
 * selects it, Escape drops it. Started from the keyboard, the item goes straight to a free spot near the middle of the view.
 */
export class ItemPlacer {
  private model: Placeable | null = null
  private preview: ObjectRecord | null = null
  private yaw = 0

  constructor(private readonly host: PlacerHost) {}

  get active() {
    return this.model !== null
  }

  get previewId() {
    return this.preview?.id ?? 0
  }

  start(model: Placeable, yaw = 0) {
    this.cancel()
    this.model = model
    this.yaw = yaw
    const where = { wall: 'a wall', ceiling: 'a ceiling', floor: 'the floor or a table', level: 'the floor', ground: 'the ground' }[model.mount]
    this.host.status(`Point at ${where} and click to place the ${this.model.label.toLowerCase()} · R turns it · Shift-click places more · Escape stops.`)
  }

  /** Ends placement, dropping the preview. Returns whether placement was on. */
  cancel(): boolean {
    const was = this.active
    if (this.preview) {
      this.preview = null
      this.host.engine.cancel()
      this.host.engine.flush()
    }
    this.model = null
    if (was) this.host.status('')
    return was
  }

  turn(degrees: number) {
    if (!this.model || this.model.mount === 'wall') return
    this.yaw = (((this.yaw + degrees) % 360) + 360) % 360
    if (this.preview && !this.show({ ...copyRecord(this.preview), yaw: this.yaw }, true)) this.hide()
  }

  hover(input: PlacerInput) {
    if (!this.model) return
    const record = this.recordAt(input)
    if (!record || !this.show(record, true)) this.hide()
  }

  /** Keeps the preview; with `again` another of the same follows the pointer. */
  click(input: PlacerInput, again = false) {
    const model = this.model
    if (!model) return
    const record = this.recordAt(input)
    const refused = this.host.engine.rejections
    const shown = record !== null && this.show(record, false)
    if (!shown) this.hide()
    if (!shown && this.host.engine.rejections !== refused) {
      this.host.announce(`The ${model.label.toLowerCase()} could not be placed there.`)
      return
    }
    if (!shown || !this.preview) {
      this.host.announce(model.mount === 'wall' ? 'Wall items go on a wall. Click on a wall.' : model.mount === 'ground' ? 'Click on the ground.' : 'Click on the floor of this level.')
      return
    }
    const id = this.preview.id
    this.preview = null
    this.model = null
    this.host.engine.commit()
    this.host.engine.flush()
    if (again) {
      this.start(model, this.yaw)
      this.host.announce(`${model.label} placed. Click to place another.`)
      return
    }
    this.host.status('')
    this.host.select(id)
    this.host.announce(`${model.label} placed.`)
  }

  /** Places an item without pointing, for keyboard users: near the middle of the view, on this level. */
  placeNow(model: Placeable, centre: Point) {
    this.cancel()
    const plan = this.host.plan()
    const level = model.mount === 'ground' ? 0 : this.host.level()
    let record: ObjectRecord
    if (model.mount === 'wall') {
      const near = nearestWall(plan, level, centre, Infinity)
      if (!near) {
        this.host.announce('Draw walls on this floor first: this goes on a wall.')
        return
      }
      const height = levelElevation(level) + (model.key === 'wall-sconce' ? SCONCE_CENTRE : WALL_CENTRE)
      record = onWall(near.wall, model, [...model.size], [near.point[0], height, near.point[1]], [centre[0] - near.point[0], centre[1] - near.point[1]])
    } else {
      // Ceiling items hang from the ceiling over each spot tried, so the height is worked out per spot.
      const heightAt = (point: Point) =>
        model.mount === 'ceiling' ? Math.max(0, ceilingHeight(plan, level, this.host.engine.ceiling(level, point[0], point[1])) - model.size[1]) : 0
      const spot = this.host.freeSpot(centre, model.size[0], model.size[2], {
        level,
        range: (point) => {
          const y = heightAt(point)
          return [y, y + model.size[1]]
        },
      })
      if (!spot) {
        this.host.announce(`There is no free spot for the ${model.label.toLowerCase()} near the middle of the view. Make room, or place it with the pointer.`)
        return
      }
      const [x, z] = spot
      const y = heightAt(spot)
      record = { ...copyRecord(model.record), size: [...model.size], level, position: [round(x), round(y), round(z)] }
    }
    const id = this.host.createNow(record)
    if (!id) {
      this.host.announce(`The ${model.label.toLowerCase()} could not be placed here.`)
      return
    }
    this.host.select(id)
    this.host.announce(`${model.label} placed. Drag it, or use the arrow keys, to move it.`)
  }

  private recordAt(input: PlacerInput): ObjectRecord | null {
    const model = this.model
    if (!model) return null
    const plan = this.host.plan()
    const level = this.host.level()
    const size: [number, number, number] = this.preview ? [...this.preview.size] : [...model.size]
    const { hit } = input
    if (model.mount === 'wall') {
      const wall = hit.kind === PickKind.Object && Math.abs(hit.normal[1]) < 0.5 ? plan.walls.find((candidate) => candidate.id === hit.id) : undefined
      if (!wall) return null
      return onWall(wall, model, size, hit.point, [hit.normal[0], hit.normal[2]])
    }
    if (model.mount === 'ground' || model.mount === 'level') {
      const on = model.mount === 'ground' && hit.kind === PickKind.Ground ? ([hit.point[0], hit.point[2]] as Point) : input.plane(model.mount === 'ground' ? 0 : levelElevation(level))
      if (!on) return null
      const [x, z] = input.free ? on : [snapTo(on[0], GRID), snapTo(on[1], GRID)]
      return { ...copyRecord(model.record), size, level: model.mount === 'ground' ? 0 : level, yaw: this.yaw, position: [round(x), 0, round(z)] }
    }
    const floor = levelElevation(level)
    let point: Point | null = null
    let y = 0
    if (model.mount === 'floor' && hit.kind !== PickKind.None && hit.normal[1] > UPRIGHT && hit.point[1] > floor - 0.05) {
      point = [hit.point[0], hit.point[2]]
      y = Math.max(0, hit.point[1] - floor)
      // The floor itself is a few centimetres thick on the ground floor; anything that low stands on the level.
      if (hit.kind !== PickKind.Object && y < 0.1) y = 0
    } else {
      point = input.plane(floor)
    }
    if (!point) return null
    const x = input.free ? point[0] : snapTo(point[0], GRID)
    const z = input.free ? point[1] : snapTo(point[1], GRID)
    if (model.mount === 'ceiling') y = Math.max(0, ceilingHeight(plan, level, this.host.engine.ceiling(level, x, z)) - size[1])
    return { ...copyRecord(model.record), size, level, yaw: this.yaw, position: [round(x), round(y), round(z)] }
  }

  /** Takes the preview away while the pointer is somewhere the item cannot go; placement stays on. */
  private hide() {
    if (!this.preview) return
    this.preview = null
    this.host.engine.cancel()
    this.host.engine.flush()
  }

  /** Moves the preview to `record` (starting it if needed). False when the engine refuses it there (say, a wall too small for it). */
  private show(record: ObjectRecord, quiet: boolean): boolean {
    const engine = this.host.engine
    const attempt = <T>(work: () => T): T => (quiet ? engine.quietly(work) : work())
    if (this.preview) {
      const next = { ...copyRecord(record), id: this.preview.id }
      const refused = engine.rejections
      attempt(() => {
        engine.update(next)
        engine.flush()
      })
      if (engine.rejections !== refused) return false
      this.preview = next
      return true
    }
    engine.begin()
    const id = attempt(() => this.host.createNow(record))
    if (!id) {
      engine.cancel()
      engine.flush()
      return false
    }
    this.preview = { ...copyRecord(record), id }
    return true
  }
}
