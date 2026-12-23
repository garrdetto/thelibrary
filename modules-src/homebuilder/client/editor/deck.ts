import { DeckSide, DeckStyle, ObjectKind, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { finishes } from './finishes'
import { levelElevation, projectOnWall, round, wallLength } from './plan'
import type { Plan, Point } from './plan'

/** Mirror native doc::kMinDeckSide, kMaxDeckWidth, kMaxDeckDepth, kMinDeckElevation, kMaxDeckElevation, kMin/MaxStairWidth. */
export const DECK_LIMITS = { minSide: 0.6, maxWidth: 30, maxDepth: 20, minElevation: 0.05, maxElevation: 6, minStair: 0.6, maxStair: 4 } as const
/** Mirror deck::kGuardHeight: decks this high need a guard on every open side. */
export const GUARD_HEIGHT = 0.76
/** A ground-floor deck stands this high, a couple of steps up, unless the ground says otherwise. */
export const DEFAULT_DECK_HEIGHT = 0.45
const UPPER_STEP_DOWN = 0.05
const GROUND_FLOOR_HEIGHT = 0.02

const finishIndex = (key: string) => Math.max(0, finishes.findIndex((finish) => finish.key === key))

export const isDeck = (record: ObjectRecord) => record.kind === ObjectKind.Deck
export const deckOnWall = (record: ObjectRecord) => isDeck(record) && record.host !== 0

/** The deck's own height for a ledger on a wall of this level: just below that floor, or a couple of steps up on the ground floor. */
export const ledgerHeight = (level: number) => (level === 0 ? DEFAULT_DECK_HEIGHT : round(levelElevation(level) + GROUND_FLOOR_HEIGHT - UPPER_STEP_DOWN))

/** Railings on every open side once the deck is high enough to need them, stairs at the front, and lamps with them. */
export function deckDefaults(record: ObjectRecord): ObjectRecord {
  const high = record.position[1] >= GUARD_HEIGHT
  const open = record.host ? (1 << DeckSide.Front) | (1 << DeckSide.Left) | (1 << DeckSide.Right) : DeckStyle.Railings
  const stairs = record.position[1] > 0.25
  const style = (high ? open | DeckStyle.PostLights : 0) | (stairs ? DeckStyle.StairLights : 0)
  return {
    ...record,
    style,
    model: stairs ? DeckSide.Front + 1 : 0,
    a: [0, round(Math.min(1.2, record.size[0]))],
  }
}

/** What a new deck is made of: its decking, its railings and fascia, and the boards' angle. */
export type DeckSettings = { finish: number; finish2: number; pitch: number }

export type DeckPreset = { label: string; finish: string; railing: string; boards: number }

export const deckPresets: readonly DeckPreset[] = [
  { label: 'Cedar, white railings', finish: 'deck-cedar', railing: 'trim-white', boards: 0 },
  { label: 'Cedar, diagonal boards', finish: 'deck-cedar', railing: 'trim-white', boards: 45 },
  { label: 'Cedar, boards out from the house', finish: 'deck-cedar', railing: 'wood-cedar', boards: 90 },
  { label: 'Teak oil, black metal railings', finish: 'deck-teak', railing: 'metal-black', boards: 0 },
  { label: 'Ipe hardwood, bronze railings', finish: 'deck-ipe', railing: 'metal-bronze', boards: 0 },
  { label: 'Weathered grey, white railings', finish: 'deck-grey', railing: 'trim-white', boards: 0 },
  { label: 'Composite brown, black railings', finish: 'deck-composite', railing: 'metal-black', boards: 0 },
  { label: 'Walnut stain, cedar railings', finish: 'wood-walnut', railing: 'wood-cedar', boards: 0 },
  { label: 'Redwood, black railings', finish: 'deck-redwood', railing: 'metal-black', boards: 0 },
  { label: 'Sand composite, white railings', finish: 'deck-sand', railing: 'trim-white', boards: 0 },
  { label: 'Charcoal composite, black railings', finish: 'deck-charcoal', railing: 'metal-black', boards: 90 },
  { label: 'Treated lumber', finish: 'lumber-treated', railing: 'lumber-treated', boards: 0 },
  { label: 'Painted porch, grey', finish: 'porch-grey', railing: 'trim-white', boards: 90 },
  { label: 'Painted porch, green', finish: 'porch-green', railing: 'trim-white', boards: 90 },
  { label: 'Painted porch, blue', finish: 'porch-blue', railing: 'trim-white', boards: 90 },
  { label: 'Porch, painted checkerboard', finish: 'porch-checker', railing: 'trim-white', boards: 0 },
  { label: 'Terrace, bluestone', finish: 'bluestone', railing: 'metal-black', boards: 0 },
  { label: 'Terrace, slate tile', finish: 'slate-tile', railing: 'metal-black', boards: 0 },
  { label: 'Terrace, terracotta tile', finish: 'terracotta', railing: 'metal-bronze', boards: 0 },
  { label: 'Stoop, concrete', finish: 'concrete', railing: 'metal-black', boards: 0 },
]

export const deckPresetSettings = (preset: DeckPreset): DeckSettings => ({ finish: finishIndex(preset.finish), finish2: finishIndex(preset.railing), pitch: preset.boards })
export const defaultDeckSettings = (): DeckSettings => deckPresetSettings(deckPresets[0])
export const deckSettingsOf = (record: ObjectRecord): DeckSettings => ({ finish: record.finish, finish2: record.finish2, pitch: record.pitch })

/** The preset a deck (or the settings for the next one) matches, or -1. */
export const deckPresetOf = (settings: DeckSettings) =>
  deckPresets.findIndex((preset) => {
    const wanted = deckPresetSettings(preset)
    return wanted.finish === settings.finish && wanted.finish2 === settings.finish2 && Math.abs(wanted.pitch - settings.pitch) < 0.5
  })

export const deckRecord = (settings: DeckSettings = defaultDeckSettings()): ObjectRecord => ({
  ...emptyRecord(ObjectKind.Deck),
  finish: settings.finish,
  finish2: settings.finish2,
  pitch: settings.pitch,
})

/**
 * A free deck spanning two corners on the ground. With `yaw` (degrees, as the engine turns free decks) its sides run along
 * that direction instead of square to the lot, so a deck beside an angled wall lines up with it.
 */
export function freeDeck(a: Point, b: Point, elevation = DEFAULT_DECK_HEIGHT, yaw = 0, settings: DeckSettings = defaultDeckSettings()): ObjectRecord {
  const radians = (yaw * Math.PI) / 180
  const x: Point = [Math.cos(radians), -Math.sin(radians)]
  const z: Point = [Math.sin(radians), Math.cos(radians)]
  const du = (b[0] - a[0]) * x[0] + (b[1] - a[1]) * x[1]
  const dw = (b[0] - a[0]) * z[0] + (b[1] - a[1]) * z[1]
  const width = Math.max(DECK_LIMITS.minSide, Math.min(DECK_LIMITS.maxWidth, Math.abs(du)))
  const depth = Math.max(DECK_LIMITS.minSide, Math.min(DECK_LIMITS.maxDepth, Math.abs(dw)))
  const su = Math.sign(du || 1) * width * 0.5
  const sw = Math.sign(dw || 1) * depth * 0.5
  const cx = a[0] + x[0] * su + z[0] * sw
  const cz = a[1] + x[1] * su + z[1] * sw
  return deckDefaults({ ...deckRecord(settings), position: [round(cx), elevation, round(cz)], yaw: round(((yaw % 360) + 360) % 360), size: [round(width), 0, round(depth)] })
}

/** The yaw that runs a free deck's sides along a wall (its x axis along the wall), between 0 and 180. */
export function yawAlong(wall: ObjectRecord): number {
  const degrees = (Math.atan2(-(wall.b[1] - wall.a[1]), wall.b[0] - wall.a[0]) * 180) / Math.PI
  return round(((degrees % 180) + 180) % 180)
}

/** The footprint corners of a deck in plan, for a free deck or one on a wall of `plan` (null when its wall is missing). */
export function deckCorners(record: ObjectRecord, plan: Plan): Point[] | null {
  let centre: Point
  let x: Point
  let z: Point
  if (record.host) {
    const wall = plan.walls.find((candidate) => candidate.id === record.host)
    if (!wall) return null
    const length = wallLength(wall) || 1
    const d: Point = [(wall.b[0] - wall.a[0]) / length, (wall.b[1] - wall.a[1]) / length]
    const side = record.position[2] < 0 ? -1 : 1
    z = [-d[1] * side, d[0] * side]
    x = [z[1], -z[0]]
    const ledger: Point = [wall.a[0] + d[0] * record.position[0] + z[0] * wall.thickness * 0.5, wall.a[1] + d[1] * record.position[0] + z[1] * wall.thickness * 0.5]
    centre = [ledger[0] + z[0] * record.size[2] * 0.5, ledger[1] + z[1] * record.size[2] * 0.5]
  } else {
    const radians = (record.yaw * Math.PI) / 180
    x = [Math.cos(radians), -Math.sin(radians)]
    z = [Math.sin(radians), Math.cos(radians)]
    centre = [record.position[0], record.position[2]]
  }
  const hw = record.size[0] * 0.5
  const hd = record.size[2] * 0.5
  const at = (u: number, w: number): Point => [centre[0] + x[0] * u + z[0] * w, centre[1] + x[1] * u + z[1] * w]
  if (record.outline?.length) return record.outline.map((point) => at(point[0], point[1]))
  return [at(-hw, -hd), at(hw, -hd), at(hw, hd), at(-hw, hd)]
}

const cross = (o: Point, a: Point, b: Point) => (a[0] - o[0]) * (b[1] - o[1]) - (a[1] - o[1]) * (b[0] - o[0])

function insideConvex(polygon: Point[], point: Point): boolean {
  let sign = 0
  for (let i = 0; i < polygon.length; i++) {
    const value = cross(polygon[i], polygon[(i + 1) % polygon.length], point)
    if (Math.abs(value) < 1e-9) continue
    if (sign === 0) sign = Math.sign(value)
    else if (Math.sign(value) !== sign) return false
  }
  return true
}

function segmentsCross(p: Point, q: Point, r: Point, s: Point): boolean {
  const d1 = cross(r, s, p)
  const d2 = cross(r, s, q)
  const d3 = cross(p, q, r)
  const d4 = cross(p, q, s)
  return ((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))
}

/** The rectangle grown by `margin` on every side (corners in order). */
function grow(corners: Point[], margin: number): Point[] {
  const centre: Point = [corners.reduce((sum, p) => sum + p[0], 0) / 4, corners.reduce((sum, p) => sum + p[1], 0) / 4]
  const ux: Point = [corners[1][0] - corners[0][0], corners[1][1] - corners[0][1]]
  const uz: Point = [corners[3][0] - corners[0][0], corners[3][1] - corners[0][1]]
  const lx = Math.hypot(ux[0], ux[1]) || 1
  const lz = Math.hypot(uz[0], uz[1]) || 1
  const hx = lx / 2 + margin
  const hz = lz / 2 + margin
  const ax: Point = [ux[0] / lx, ux[1] / lx]
  const az: Point = [uz[0] / lz, uz[1] / lz]
  const at = (u: number, w: number): Point => [centre[0] + ax[0] * u + az[0] * w, centre[1] + ax[1] * u + az[1] * w]
  return [at(-hx, -hz), at(hx, -hz), at(hx, hz), at(-hx, hz)]
}

/**
 * Whether a deck footprint runs into the house: through a wall on `level` (other than the one it hangs on) or onto a room's floor.
 * `inRoom` says whether a plan point is inside a room on that level.
 */
export function deckHitsHouse(corners: Point[], plan: Plan, level: number, skipWall: number, inRoom: (point: Point) => boolean): boolean {
  for (const wall of plan.walls) {
    if (wall.level !== level || wall.id === skipWall) continue
    // Shrink the footprint slightly so a deck that only touches a wall's face is allowed.
    const outline = grow(corners, wall.thickness * 0.5 - 0.01)
    if (insideConvex(outline, wall.a) || insideConvex(outline, wall.b)) return true
    for (let i = 0; i < 4; i++) if (segmentsCross(wall.a, wall.b, outline[i], outline[(i + 1) % 4])) return true
  }
  const inset = grow(corners, -0.05)
  const centre: Point = [(corners[0][0] + corners[2][0]) / 2, (corners[0][1] + corners[2][1]) / 2]
  return [centre, ...inset].some((point) => inRoom(point))
}

/**
 * Trims a deck being drawn so it stays out of the house: of the decks `build(fu, fw)` makes (fu and fw the shares of the drawn
 * width and depth kept, from its start corner), the largest that does not run into a wall or a room. The drawn deck when it is
 * clear already, or when no smaller one is either.
 */
export function fitDeck(build: (fu: number, fw: number) => ObjectRecord, fits: (record: ObjectRecord) => boolean): { record: ObjectRecord; trimmed: boolean } {
  const whole = build(1, 1)
  if (fits(whole)) return { record: whole, trimmed: false }
  let best: ObjectRecord | null = null
  let bestArea = 0
  const steps = 20
  for (let i = steps; i >= 1; i--) {
    for (let j = steps; j >= 1; j--) {
      const fu = i / steps
      const fw = j / steps
      if (fu * fw * whole.size[0] * whole.size[2] <= bestArea) continue
      const record = build(fu, fw)
      const area = record.size[0] * record.size[2]
      if (area <= bestArea || !fits(record)) continue
      best = record
      bestArea = area
    }
  }
  return best ? { record: best, trimmed: true } : { record: whole, trimmed: false }
}

/** Which side of a wall a point is on: +1 on the left looking from its start (the side its normal points to), else −1. */
export function wallSide(wall: ObjectRecord, point: Point): 1 | -1 {
  const dx = wall.b[0] - wall.a[0]
  const dz = wall.b[1] - wall.a[1]
  return dx * (point[1] - wall.a[1]) - dz * (point[0] - wall.a[0]) >= 0 ? 1 : -1
}

/** A deck on a wall's ledger from `start` (offset along the wall) to the cursor: its width along the wall, depth out from the face. */
export function ledgerDeck(wall: ObjectRecord, start: number, side: 1 | -1, cursor: Point, keepWidth = 1, keepDepth = 1, settings: DeckSettings = defaultDeckSettings()): ObjectRecord {
  const length = wallLength(wall)
  const projected = projectOnWall(wall, cursor)
  const reached = Math.max(0, Math.min(length, projected.offset))
  const end = start + (reached - start) * keepWidth
  const width = Math.max(DECK_LIMITS.minSide, Math.abs(end - start))
  const middle = Math.max(0, Math.min(length, (start + end) * 0.5))
  // Depth is measured square to the wall, so a cursor past the wall's end does not stretch the deck.
  const dx = wall.b[0] - wall.a[0]
  const dz = wall.b[1] - wall.a[1]
  const across = ((cursor[1] - wall.a[1]) * dx - (cursor[0] - wall.a[0]) * dz) / Math.max(length, 1e-6)
  const out = (across * side - wall.thickness * 0.5) * keepDepth
  const depth = Math.max(DECK_LIMITS.minSide, Math.min(DECK_LIMITS.maxDepth, out))
  return deckDefaults({
    ...deckRecord(settings),
    host: wall.id,
    level: wall.level,
    position: [round(middle), ledgerHeight(wall.level), side],
    size: [round(Math.min(DECK_LIMITS.maxWidth, width)), 0, round(depth)],
  })
}

export const isTraced = (record: ObjectRecord) => isDeck(record) && !!record.outline?.length

/** How long the deck side (or traced edge) is that stairs leave from (front and back run along the width, left and right along the depth). */
export const stairSideLength = (record: ObjectRecord) => {
  if (record.outline?.length) {
    const a = record.outline[record.model - 1]
    const b = record.outline[record.model % record.outline.length]
    return a && b ? Math.hypot(b[0] - a[0], b[1] - a[1]) : 0
  }
  const side = record.model - 1
  return side === DeckSide.Front || side === DeckSide.Back ? record.size[0] : record.size[2]
}
