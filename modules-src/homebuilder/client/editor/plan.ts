import { DoorStyle, ObjectKind, RoofFlag, RoofStyle, RoomFlag, WindowStyle, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { catalogIndex, catalogModel } from './catalog'
import { finishes } from './finishes'
import { placedFromJson } from './placed'
import { DOOR_STYLES, WINDOW_STYLES } from '../../shared/project'

export type Point = [number, number]

export const STOREY_HEIGHT = 3
export const MAX_LEVEL = 3
export const GRID = 0.05
export const JOIN_TOLERANCE = 0.02
const ANGLE_STEP = Math.PI / 12
const OPENING_MARGIN = 0.05

export type Plan = {
  lot: { width: number; depth: number }
  records: ObjectRecord[]
  walls: ObjectRecord[]
  openings: ObjectRecord[]
  blocks: ObjectRecord[]
  items: ObjectRecord[]
  decks: ObjectRecord[]
  paths: ObjectRecord[]
  pools: ObjectRecord[]
  fences: ObjectRecord[]
  /** Records that dress a room (floor, ceiling and walls), found by the point they hold. */
  rooms: ObjectRecord[]
}

export type SnapKind = 'free' | 'grid' | 'end' | 'wall' | 'angle' | 'align' | 'length'
/** A snapped point; `guides` are the corners it lines up with, `match` the length of an existing wall it matches. */
export type Snap = { point: Point; kind: SnapKind; wall?: number; guides?: Point[]; match?: number }
const ALIGN_REACH = 0.35
/** How near a wall end (or a wall) a point must come to snap to it while drawing: wide, so walls join easily. */
export const END_REACH = 0.8
const WALL_REACH = 0.55
const LENGTH_REACH = 0.2
export type WallEnd = { id: number; end: 'a' | 'b' }

const roofStyles = ['gable', 'hip', 'shed', 'flat', 'gambrel', 'mansard', 'saltbox', 'dutch-gable', 'butterfly'] as const
const roofFeatures = ['ridge-caps', 'gutters', 'dormer', 'dormer-window'] as const

export const levelElevation = (level: number) => level * STOREY_HEIGHT
export const snapTo = (value: number, step: number) => Math.round(value / step) * step
export const round = (value: number) => Math.round(value * 1000) / 1000
export const distance = (p: Point, q: Point) => Math.hypot(p[0] - q[0], p[1] - q[1])
export const wallLength = (wall: ObjectRecord) => distance(wall.a, wall.b)

function finishIndex(key: unknown, fallback: string): number {
  const found = finishes.findIndex((finish) => finish.key === key)
  return found >= 0 ? found : Math.max(0, finishes.findIndex((finish) => finish.key === fallback))
}

const num = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
const pair = (value: unknown): Point => (Array.isArray(value) ? [num(value[0]), num(value[1])] : [0, 0])
const triple = (value: unknown): [number, number, number] => (Array.isArray(value) ? [num(value[0]), num(value[1]), num(value[2])] : [0, 0, 0])

/** Rebuilds engine records from the document JSON the engine serialises, so tools can edit any object. */
export function recordFromJson(raw: Record<string, unknown>): ObjectRecord | null {
  const id = num(raw.id)
  switch (raw.kind) {
    case 'block': {
      const record = emptyRecord(ObjectKind.Block)
      return { ...record, id, position: triple(raw.position), yaw: num(raw.yaw), size: triple(raw.size), finish: finishIndex(raw.finish, 'drywall-white') }
    }
    case 'wall': {
      const record = emptyRecord(ObjectKind.Wall)
      const wainscot = raw.wainscot && typeof raw.wainscot === 'object' ? (raw.wainscot as Record<string, unknown>) : null
      return {
        ...record,
        style: wainscot ? finishIndex(wainscot.finish, 'brick-red') : 0,
        overhang: wainscot ? num(wainscot.height) : 0,
        id,
        level: num(raw.level),
        a: pair(raw.a),
        b: pair(raw.b),
        size: [0, num(raw.height, STOREY_HEIGHT), 0],
        thickness: num(raw.thickness, 0.2),
        finish: finishIndex(raw.finish, 'siding-grey'),
        finish2: finishIndex(raw.inside, 'drywall-white'),
      }
    }
    case 'door':
    case 'window': {
      const record = emptyRecord(raw.kind === 'door' ? ObjectKind.Door : ObjectKind.Window)
      return {
        ...record,
        id,
        host: num(raw.host),
        position: [num(raw.offset), num(raw.sill), 0],
        size: [num(raw.width, 0.9), num(raw.height, 2.1), 0],
        finish: finishIndex(raw.finish, 'trim-white'),
        flags: num(raw.options),
        finish2: finishIndex(raw.accent, 'paint-black'),
        style: Math.max(0, (raw.kind === 'door' ? (DOOR_STYLES as readonly string[]) : (WINDOW_STYLES as readonly string[])).indexOf(raw.style as string)),
      }
    }
    case 'roof': {
      const record = emptyRecord(ObjectKind.Roof)
      return {
        ...record,
        id,
        level: num(raw.level),
        position: triple(raw.position),
        yaw: num(raw.yaw),
        size: [num(raw.length, 8), 0, num(raw.span, 6)],
        style: Math.max(0, roofStyles.indexOf(raw.style as (typeof roofStyles)[number])),
        pitch: num(raw.pitch, 30),
        overhang: num(raw.overhang, 0.4),
        finish: finishIndex(raw.finish, 'roof-charcoal'),
        finish2: finishIndex(raw.gable, 'siding-grey'),
        finish3: finishIndex(raw.trim, 'trim-white'),
        flags: Array.isArray(raw.features)
          ? raw.features.reduce((flags: number, key: unknown) => {
              const bit = roofFeatures.indexOf(key as (typeof roofFeatures)[number])
              return bit >= 0 ? flags | (1 << bit) : flags
            }, 0)
          : RoofFlag.RidgeCaps,
      }
    }
    case 'item': {
      const model = catalogIndex(raw.model)
      if (model === null) return null
      const record = emptyRecord(ObjectKind.Item)
      const size = Array.isArray(raw.size) ? triple(raw.size) : [...catalogModel(model).size]
      if (raw.host !== undefined) {
        return { ...record, id, model, size: size as [number, number, number], host: num(raw.host), position: [num(raw.offset), num(raw.elevation), num(raw.side, 1) < 0 ? -1 : 1] }
      }
      return { ...record, id, model, size: size as [number, number, number], level: num(raw.level), position: triple(raw.position), yaw: num(raw.yaw) }
    }
    case 'deck': {
      const record = emptyRecord(ObjectKind.Deck)
      const sides = ['front', 'left', 'right', 'back']
      const railings = Array.isArray(raw.railings) ? raw.railings : []
      const lights = Array.isArray(raw.lights) ? raw.lights : []
      let style = 0
      for (const side of railings) if (sides.includes(side as string)) style |= 1 << sides.indexOf(side as string)
      if (railings.includes('open')) style |= 1
      if (lights.includes('posts')) style |= 1 << 4
      if (lights.includes('stairs')) style |= 1 << 5
      const stairs = raw.stairs && typeof raw.stairs === 'object' ? (raw.stairs as Record<string, unknown>) : null
      const stairSide = stairs ? (typeof stairs.edge === 'number' ? stairs.edge : sides.indexOf(stairs.side as string)) : -1
      const common = {
        ...record,
        id,
        size: [num(raw.width, 4), 0, num(raw.depth, 3)] as [number, number, number],
        pitch: num(raw.boards),
        style,
        model: stairSide >= 0 ? stairSide + 1 : 0,
        a: stairs && stairSide >= 0 ? pair([stairs.offset, stairs.width]) : ([0, 0] as Point),
        finish: finishIndex(raw.finish, 'deck-cedar'),
        finish2: finishIndex(raw.railing, 'trim-white'),
      }
      if (raw.host !== undefined) {
        return { ...common, host: num(raw.host), position: [num(raw.offset), num(raw.elevation, 0.45), num(raw.side, 1) < 0 ? -1 : 1] }
      }
      const centre = pair(raw.position)
      const free: ObjectRecord = { ...common, position: [centre[0], num(raw.elevation, 0.45), centre[1]], yaw: num(raw.yaw) }
      if (Array.isArray(raw.outline) && raw.outline.length >= 3) {
        free.outline = raw.outline.map((point) => pair(point))
        for (const edge of Array.isArray(raw.house) ? raw.house : []) if (typeof edge === 'number' && edge >= 0 && edge < 32) free.flags = (free.flags | (1 << edge)) >>> 0
      }
      return free
    }
    case 'path': {
      const record = emptyRecord(ObjectKind.Path)
      const edgings = ['none', 'border', 'curb']
      return {
        ...record,
        id,
        a: pair(raw.a),
        b: pair(raw.b),
        thickness: num(raw.width, 1.2),
        pitch: num(raw.bend),
        style: Math.max(0, edgings.indexOf(raw.edging as string)),
        finish: finishIndex(raw.finish, 'concrete-light'),
        finish2: finishIndex(raw.edge, 'pavers-brick'),
      }
    }
    case 'pool': {
      const record = emptyRecord(ObjectKind.Pool)
      const shapes = ['rectangle', 'rounded', 'oval', 'kidney']
      const features = Array.isArray(raw.features) ? raw.features : []
      let flags = 0
      for (const [bit, key] of ['steps', 'lights', 'ladder'].entries()) if (features.includes(key)) flags |= 1 << bit
      const centre = pair(raw.position)
      return {
        ...record,
        id,
        position: [centre[0], num(raw.elevation, 0.05), centre[1]],
        yaw: num(raw.yaw),
        style: Math.max(0, shapes.indexOf(raw.shape as string)),
        size: [num(raw.length, 8), 0, num(raw.width, 4)],
        a: [num(raw.corner, 0), num(raw.steps, 0)],
        thickness: num(raw.shallow, 1.1),
        pitch: num(raw.deep, 1.8),
        overhang: num(raw.coping, 0.3),
        flags,
        finish: finishIndex(raw.finish, 'plaster-white'),
        finish2: finishIndex(raw.edge, 'travertine'),
        finish3: finishIndex(raw.tile, 'tile-blue'),
      }
    }
    case 'room': {
      const at = pair(raw.at)
      return {
        ...emptyRecord(ObjectKind.Room),
        id,
        level: num(raw.level),
        position: [at[0], 0, at[1]],
        size: [0, 0, 0],
        flags: (raw.floor ? RoomFlag.Floor : 0) | (raw.ceiling ? RoomFlag.Ceiling : 0) | (raw.walls ? RoomFlag.Walls : 0) | (raw.vaulted ? RoomFlag.Vaulted : 0),
        finish: finishIndex(raw.floor, 'floor-maple'),
        finish2: finishIndex(raw.ceiling, 'drywall-white'),
        finish3: finishIndex(raw.walls, 'drywall-white'),
      }
    }
    default:
      return placedFromJson(raw, finishIndex)
  }
}

export function parsePlan(json: string): Plan | null {
  let parsed: { lot?: { width?: unknown; depth?: unknown }; objects?: unknown }
  try {
    parsed = JSON.parse(json)
  } catch {
    return null
  }
  const records = (Array.isArray(parsed.objects) ? parsed.objects : [])
    .map((raw) => (raw && typeof raw === 'object' ? recordFromJson(raw as Record<string, unknown>) : null))
    .filter((record): record is ObjectRecord => record !== null)
  return {
    lot: { width: num(parsed.lot?.width, 30), depth: num(parsed.lot?.depth, 24) },
    records,
    walls: records.filter((record) => record.kind === ObjectKind.Wall),
    openings: records.filter((record) => record.kind === ObjectKind.Door || record.kind === ObjectKind.Window),
    blocks: records.filter((record) => record.kind === ObjectKind.Block),
    items: records.filter((record) => record.kind === ObjectKind.Item),
    decks: records.filter((record) => record.kind === ObjectKind.Deck),
    paths: records.filter((record) => record.kind === ObjectKind.Path),
    pools: records.filter((record) => record.kind === ObjectKind.Pool),
    fences: records.filter((record) => record.kind === ObjectKind.Fence),
    rooms: records.filter((record) => record.kind === ObjectKind.Room),
  }
}

export function clampToLot(plan: Plan, point: Point): Point {
  const x = plan.lot.width / 2
  const z = plan.lot.depth / 2
  return [Math.max(-x, Math.min(x, point[0])), Math.max(-z, Math.min(z, point[1]))]
}

/** Nearest point on a wall's centreline, with its distance along the wall from `a`. */
export function projectOnWall(wall: ObjectRecord, point: Point): { point: Point; offset: number; distance: number } {
  const length = wallLength(wall)
  if (length < 1e-6) return { point: [...wall.a], offset: 0, distance: distance(point, wall.a) }
  const dx = (wall.b[0] - wall.a[0]) / length
  const dz = (wall.b[1] - wall.a[1]) / length
  const offset = Math.max(0, Math.min(length, (point[0] - wall.a[0]) * dx + (point[1] - wall.a[1]) * dz))
  const on: Point = [wall.a[0] + dx * offset, wall.a[1] + dz * offset]
  return { point: on, offset, distance: distance(point, on) }
}

export function nearestWall(plan: Plan, level: number, point: Point, reach: number, exclude: number[] = []) {
  let best: { wall: ObjectRecord; point: Point; offset: number; distance: number } | null = null
  for (const wall of plan.walls) {
    if (wall.level !== level || exclude.includes(wall.id)) continue
    const projected = projectOnWall(wall, point)
    if (projected.distance > reach) continue
    if (!best || projected.distance < best.distance) best = { wall, ...projected }
  }
  return best
}

/**
 * Snaps a plan point for drawing walls: to wall ends first, then onto walls, then (when drawing from a point)
 * to 15° steps with a length on the 5 cm grid, and otherwise to the grid. `free` (Alt) turns snapping off.
 */
export function snapPoint(plan: Plan, level: number, raw: Point, options: { from?: Point; free?: boolean; reach?: number; exclude?: number[] } = {}): Snap {
  const reach = options.reach ?? END_REACH
  const wallReach = options.reach ?? WALL_REACH
  const exclude = options.exclude ?? []
  if (options.free) return { point: clampToLot(plan, [round(raw[0]), round(raw[1])]), kind: 'free' }
  let bestEnd: Point | null = null
  for (const wall of plan.walls) {
    if (wall.level !== level || exclude.includes(wall.id)) continue
    for (const end of [wall.a, wall.b]) {
      // The corner being drawn from never pulls the pointer back to itself, so short walls stay easy to draw.
      if (options.from && distance(end, options.from) < JOIN_TOLERANCE) continue
      if (distance(end, raw) <= reach && (!bestEnd || distance(end, raw) < distance(bestEnd, raw))) bestEnd = end
    }
  }
  if (bestEnd) return { point: [...bestEnd], kind: 'end' }
  const from = options.from
  const corners: Point[] = []
  const lengths: number[] = []
  for (const wall of plan.walls) {
    if (wall.level !== level || exclude.includes(wall.id)) continue
    lengths.push(round(wallLength(wall)))
    for (const end of [wall.a, wall.b]) {
      if (from && distance(end, from) < JOIN_TOLERANCE) continue
      if (!corners.some((corner) => distance(corner, end) < JOIN_TOLERANCE)) corners.push(end)
    }
  }
  if (from) {
    const length = distance(from, raw)
    if (length > 1e-3) {
      const angle = snapTo(Math.atan2(raw[1] - from[1], raw[0] - from[0]), ANGLE_STEP)
      const dir: Point = [Math.cos(angle), Math.sin(angle)]
      const along = (t: number): Point => [round(from[0] + dir[0] * t), round(from[1] + dir[1] * t)]
      const tolerance = Math.max(wallReach, length * Math.sin(ANGLE_STEP / 2) + GRID)
      // Along the locked angle: line the corner up with another wall's corner, or match another wall's length, before the grid.
      let pick: { t: number; kind: SnapKind; guides?: Point[]; match?: number } | null = null
      for (const corner of corners) {
        for (const axis of [0, 1] as const) {
          if (Math.abs(dir[axis]) < 0.2) continue
          const t = (corner[axis] - from[axis]) / dir[axis]
          if (t < GRID || Math.abs(t - length) > ALIGN_REACH) continue
          if (!pick || Math.abs(t - length) < Math.abs(pick.t - length)) pick = { t, kind: 'align', guides: [[...corner]] }
        }
      }
      if (!pick) {
        for (const other of lengths) {
          if (Math.abs(other - length) > LENGTH_REACH) continue
          if (!pick || Math.abs(other - length) < Math.abs(pick.t - length)) pick = { t: other, kind: 'length', match: other }
        }
      }
      if (pick) {
        const point = along(pick.t)
        if (distance(point, raw) <= tolerance) {
          const onWall = nearestWall(plan, level, point, JOIN_TOLERANCE * 2, exclude)
          return { point: clampToLot(plan, point), kind: pick.kind, wall: onWall?.wall.id, guides: pick.guides, match: pick.match }
        }
      }
      const snappedLength = Math.max(GRID, snapTo(length, GRID))
      const point = along(snappedLength)
      if (distance(point, raw) <= tolerance) {
        const onWall = nearestWall(plan, level, point, JOIN_TOLERANCE * 2, exclude)
        return { point: clampToLot(plan, point), kind: 'angle', wall: onWall?.wall.id }
      }
    }
  }
  const onWall = nearestWall(plan, level, raw, wallReach, exclude)
  if (onWall) {
    const length = wallLength(onWall.wall)
    const offset = Math.max(0, Math.min(length, snapTo(onWall.offset, GRID)))
    const t = length > 1e-6 ? offset / length : 0
    const point: Point = [round(onWall.wall.a[0] + (onWall.wall.b[0] - onWall.wall.a[0]) * t), round(onWall.wall.a[1] + (onWall.wall.b[1] - onWall.wall.a[1]) * t)]
    return { point, kind: 'wall', wall: onWall.wall.id }
  }
  // Off the angle steps: line up with other corners across or along the lot, then the grid.
  const point: Point = [round(snapTo(raw[0], GRID)), round(snapTo(raw[1], GRID))]
  const guides: Point[] = []
  for (const axis of [0, 1] as const) {
    let best: Point | null = null
    for (const corner of corners) {
      if (Math.abs(corner[axis] - raw[axis]) <= ALIGN_REACH && (!best || Math.abs(corner[axis] - raw[axis]) < Math.abs(best[axis] - raw[axis]))) best = corner
    }
    if (best) {
      point[axis] = best[axis]
      guides.push([...best])
    }
  }
  if (guides.length) return { point: clampToLot(plan, point), kind: 'align', guides }
  return { point: clampToLot(plan, point), kind: 'grid' }
}

/**
 * The angle a new wall from `start` to `end` turns from the wall it continues (`previous` is that wall's far end), in degrees:
 * 0 runs straight on, 90 is a square corner, 45 a half turn. Null when there is no wall to measure from.
 */
export function turnFrom(previous: Point | null, start: Point, end: Point): number | null {
  if (!previous) return null
  const a = Math.atan2(start[1] - previous[1], start[0] - previous[0])
  const b = Math.atan2(end[1] - start[1], end[0] - start[0])
  let turn = Math.abs(((b - a) * 180) / Math.PI) % 360
  if (turn > 180) turn = 360 - turn
  return Math.round(turn * 10) / 10
}

/** The far end of a wall on `level` that ends at `point` (the wall a new one drawn from there continues), if any. */
export function wallEndingAt(plan: Plan, level: number, point: Point, exclude: number[] = []): Point | null {
  for (const wall of plan.walls) {
    if (wall.level !== level || exclude.includes(wall.id)) continue
    if (distance(wall.b, point) <= JOIN_TOLERANCE) return [...wall.a]
    if (distance(wall.a, point) <= JOIN_TOLERANCE) return [...wall.b]
  }
  return null
}

/** Every wall end on `level` that sits on `point` (the corner a node drag moves together). */
export function endsAt(plan: Plan, level: number, point: Point): WallEnd[] {
  const ends: WallEnd[] = []
  for (const wall of plan.walls) {
    if (wall.level !== level) continue
    if (distance(wall.a, point) <= JOIN_TOLERANCE) ends.push({ id: wall.id, end: 'a' })
    if (distance(wall.b, point) <= JOIN_TOLERANCE) ends.push({ id: wall.id, end: 'b' })
  }
  return ends
}

/** Centre offset of an opening of `width`, kept inside the wall with the engine's margin. */
export function fitOpeningOffset(wall: ObjectRecord, offset: number, width: number): number {
  const length = wallLength(wall)
  const low = width / 2 + OPENING_MARGIN
  const high = length - width / 2 - OPENING_MARGIN
  if (high < low) return round(length / 2)
  return round(Math.max(low, Math.min(high, snapTo(offset, GRID))))
}

export const DORMER_SPAN = 1.6
/** How far a new dormer's eaves stand above the roof slope at its front wall. */
const DORMER_RISE = 1.1
const HIPPED = new Set<number>([RoofStyle.Hip, RoofStyle.Mansard, RoofStyle.DutchGable])

/**
 * A gable dormer on `roof` with its front wall where the slope was clicked (`point`, the slope's `normal`): its ridge runs up the
 * slope, long enough that its back is buried in the roof, at the roof's own pitch. Null on a slope too flat or too near the ridge.
 */
export function dormerOn(roof: ObjectRecord, point: [number, number, number], normal: [number, number, number]): ObjectRecord | null {
  const across = Math.hypot(normal[0], normal[2])
  if (normal[1] <= 0.05 || across < 0.15 * normal[1]) return null
  const slope = across / normal[1]
  const down: Point = [normal[0] / across, normal[2] / across]
  const pitch = Math.min(50, Math.max(20, roof.pitch || 30))
  const ridge = (DORMER_SPAN / 2) * Math.tan((pitch * Math.PI) / 180)
  const length = Math.min(8, Math.max(1.5, (DORMER_RISE + ridge) / slope + 0.4))
  const span = HIPPED.has(roof.style) ? Math.min(roof.size[0], roof.size[2]) : roof.size[2]
  const top = roof.position[1] + (span / 2) * Math.tan((roof.pitch * Math.PI) / 180)
  if (point[1] + DORMER_RISE + ridge + 0.1 > top) return null
  const yaw = ((Math.atan2(-down[1], down[0]) * 180) / Math.PI + 360) % 360
  return {
    ...emptyRecord(ObjectKind.Roof),
    level: roof.level,
    position: [round(point[0] - (down[0] * length) / 2), round(point[1] + DORMER_RISE), round(point[2] - (down[1] * length) / 2)],
    yaw: round(yaw),
    size: [round(length), 0, DORMER_SPAN],
    style: RoofStyle.Gable,
    pitch,
    overhang: 0.15,
    finish: roof.finish,
    finish2: roof.finish2,
    finish3: roof.finish3,
    flags: RoofFlag.RidgeCaps | RoofFlag.Dormer | RoofFlag.DormerWindow | (roof.flags & RoofFlag.Gutters),
  }
}

/** Screen position (CSS pixels) of a world point, or null when it is behind the camera. */
export function projectToScreen(matrix: ArrayLike<number>, x: number, y: number, z: number, width: number, height: number): [number, number] | null {
  const cx = matrix[0] * x + matrix[4] * y + matrix[8] * z + matrix[12]
  const cy = matrix[1] * x + matrix[5] * y + matrix[9] * z + matrix[13]
  const cw = matrix[3] * x + matrix[7] * y + matrix[11] * z + matrix[15]
  if (cw <= 1e-4) return null
  return [((cx / cw + 1) / 2) * width, ((1 - cy / cw) / 2) * height]
}

export const defaultWall = (level: number, a: Point, b: Point): ObjectRecord => ({
  ...emptyRecord(ObjectKind.Wall),
  level,
  a,
  b,
  size: [0, STOREY_HEIGHT, 0],
  thickness: 0.2,
  finish: finishIndex('siding-grey', 'siding-grey'),
  finish2: finishIndex('drywall-white', 'drywall-white'),
})

/** The usual width of an entry door of this style: pairs, patio doors, sidelights and bi-folds are wider. */
export function doorWidth(style: number): number {
  return doorWidths[style] ?? 0.9
}

const doorWidths: Record<number, number> = {
  [DoorStyle.French]: 1.8,
  [DoorStyle.Sliding]: 1.8,
  [DoorStyle.Sidelights]: 1.7,
  [DoorStyle.Bifold]: 1.5,
  [DoorStyle.DoublePanel]: 1.8,
  [DoorStyle.Pivot]: 1.2,
  [DoorStyle.SidelightsTransom]: 1.8,
  [DoorStyle.SteelGlass]: 1.6,
  [DoorStyle.SliderWide]: 3,
  [DoorStyle.FoldingWall]: 3.6,
}

/** The usual height of a new door: styles with glass over them stand taller, garage doors as high as their opening. */
export function doorHeight(style: number): number {
  if (style === DoorStyle.TransomEntry || style === DoorStyle.SidelightsTransom || style === DoorStyle.Pivot) return 2.5
  return style === DoorStyle.SteelGlass || style === DoorStyle.SliderWide || style === DoorStyle.FoldingWall ? 2.3 : 2.1
}

const windowSizes: Record<number, [number, number, number]> = {
  [WindowStyle.Arched]: [1.1, 1.6, 0.7],
  [WindowStyle.Gothic]: [0.8, 1.7, 0.7],
  [WindowStyle.Round]: [0.8, 0.8, 1.3],
  [WindowStyle.Octagon]: [0.7, 0.7, 1.4],
  [WindowStyle.Diamond]: [0.9, 1.3, 0.8],
  [WindowStyle.Bay]: [2.4, 1.5, 0.6],
  [WindowStyle.Bow]: [2.8, 1.5, 0.6],
  [WindowStyle.Greenhouse]: [1.4, 1.1, 1],
  [WindowStyle.SteelGrid]: [1.8, 1.9, 0.4],
}

/** The usual width, height and sill of a new window of this style. */
export const windowSize = (style: number): [number, number, number] => windowSizes[style] ?? [1.2, 1.2, 0.9]

export const defaultOpening = (kind: number, host: number, offset: number, style = 0): ObjectRecord =>
  kind === ObjectKind.Door
    ? style >= DoorStyle.GarageRaised
      ? { ...emptyRecord(ObjectKind.Door), host, style, position: [offset, 0, 0], size: [style === DoorStyle.GarageLong ? 4.9 : 2.75, 2.15, 0], finish: finishIndex('trim-white', 'trim-white') }
      : { ...emptyRecord(ObjectKind.Door), host, style, position: [offset, 0, 0], size: [doorWidth(style), doorHeight(style), 0], finish: finishIndex('wood-oak', 'wood-oak') }
    : { ...emptyRecord(ObjectKind.Window), host, style, position: [offset, windowSize(style)[2], 0], size: [windowSize(style)[0], windowSize(style)[1], 0], finish: finishIndex('trim-white', 'trim-white') }

/** Walls further apart than this across their line, or turned more than about a degree, never merge. */
const MERGE_ACROSS = 0.06
const MERGE_TURN = 0.02
const MERGE_OVERLAP = 0.05

/** Whether two walls lie on one line and share more than a few centimetres of it. */
export function wallsOverlap(first: ObjectRecord, second: ObjectRecord): boolean {
  if (first.level !== second.level) return false
  const length = wallLength(first)
  const other = wallLength(second)
  if (length < 1e-6 || other < 1e-6) return false
  const dx = (first.b[0] - first.a[0]) / length
  const dz = (first.b[1] - first.a[1]) / length
  const ox = (second.b[0] - second.a[0]) / other
  const oz = (second.b[1] - second.a[1]) / other
  if (Math.abs(dx * oz - dz * ox) > MERGE_TURN) return false
  const across = Math.max(MERGE_ACROSS, Math.min(first.thickness, second.thickness) / 2)
  const along: number[] = []
  for (const end of [second.a, second.b]) {
    const rx = end[0] - first.a[0]
    const rz = end[1] - first.a[1]
    if (Math.abs(rx * dz - rz * dx) > across) return false
    along.push(rx * dx + rz * dz)
  }
  return Math.min(length, Math.max(...along)) - Math.max(0, Math.min(...along)) > MERGE_OVERLAP
}

/** What merging overlapping walls changes: the wall kept (stretched over all of them), the walls removed, and what they held, moved onto it. */
export type WallMerge = { keep: ObjectRecord; remove: number[]; moved: ObjectRecord[] }

/**
 * Walls drawn over one another on the same line become one wall: the oldest of them is stretched to cover them all, and the
 * doors, windows, wall items and decks on the others move onto it where they stood. Null when `wallId` overlaps no other wall.
 */
export function mergeOverlaps(plan: Plan, wallId: number): WallMerge | null {
  const start = plan.walls.find((wall) => wall.id === wallId)
  if (!start) return null
  const group = [start]
  for (let grew = true; grew; ) {
    grew = false
    for (const wall of plan.walls) {
      if (group.includes(wall) || !group.some((member) => wallsOverlap(member, wall))) continue
      group.push(wall)
      grew = true
    }
  }
  if (group.length < 2) return null
  const keep = group.reduce((oldest, wall) => (wall.id < oldest.id ? wall : oldest))
  const length = wallLength(keep)
  const d: Point = [(keep.b[0] - keep.a[0]) / length, (keep.b[1] - keep.a[1]) / length]
  const along = (point: Point) => (point[0] - keep.a[0]) * d[0] + (point[1] - keep.a[1]) * d[1]
  let low = 0
  let high = length
  for (const wall of group) for (const end of [wall.a, wall.b]) {
    low = Math.min(low, along(end))
    high = Math.max(high, along(end))
  }
  const a: Point = [round(keep.a[0] + d[0] * low), round(keep.a[1] + d[1] * low)]
  const b: Point = [round(keep.a[0] + d[0] * high), round(keep.a[1] + d[1] * high)]
  const ids = new Set(group.map((wall) => wall.id))
  const moved: ObjectRecord[] = []
  for (const record of plan.records) {
    if (!record.host || !ids.has(record.host)) continue
    if (record.kind !== ObjectKind.Door && record.kind !== ObjectKind.Window && record.kind !== ObjectKind.Item && record.kind !== ObjectKind.Deck) continue
    const host = group.find((wall) => wall.id === record.host)!
    const hostLength = wallLength(host) || 1
    const hd: Point = [(host.b[0] - host.a[0]) / hostLength, (host.b[1] - host.a[1]) / hostLength]
    const point: Point = [host.a[0] + hd[0] * record.position[0], host.a[1] + hd[1] * record.position[0]]
    const reversed = hd[0] * d[0] + hd[1] * d[1] < 0
    const side = record.kind === ObjectKind.Item || record.kind === ObjectKind.Deck ? (reversed ? -record.position[2] : record.position[2]) : record.position[2]
    moved.push({ ...record, size: [...record.size], a: [...record.a], b: [...record.b], host: keep.id, position: [round(along(point) - low), record.position[1], side] })
  }
  return { keep: { ...keep, size: [...keep.size], a, b }, remove: group.filter((wall) => wall !== keep).map((wall) => wall.id), moved }
}
