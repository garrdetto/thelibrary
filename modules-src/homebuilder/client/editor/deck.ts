import { DeckSide, DeckStyle, ObjectKind, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { finishes } from './finishes'
import { levelElevation, projectOnWall, round, wallLength } from './plan'
import type { Point } from './plan'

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

const deckRecord = (): ObjectRecord => ({
  ...emptyRecord(ObjectKind.Deck),
  finish: finishIndex('deck-cedar'),
  finish2: finishIndex('trim-white'),
})

/** A free deck spanning two corners on the ground, square to the lot. */
export function freeDeck(a: Point, b: Point, elevation = DEFAULT_DECK_HEIGHT): ObjectRecord {
  const width = Math.max(DECK_LIMITS.minSide, Math.abs(b[0] - a[0]))
  const depth = Math.max(DECK_LIMITS.minSide, Math.abs(b[1] - a[1]))
  const cx = a[0] + Math.sign(b[0] - a[0] || 1) * width * 0.5
  const cz = a[1] + Math.sign(b[1] - a[1] || 1) * depth * 0.5
  return deckDefaults({ ...deckRecord(), position: [round(cx), elevation, round(cz)], size: [round(width), 0, round(depth)] })
}

/** Which side of a wall a point is on: +1 on the left looking from its start (the side its normal points to), else −1. */
export function wallSide(wall: ObjectRecord, point: Point): 1 | -1 {
  const dx = wall.b[0] - wall.a[0]
  const dz = wall.b[1] - wall.a[1]
  return dx * (point[1] - wall.a[1]) - dz * (point[0] - wall.a[0]) >= 0 ? 1 : -1
}

/** A deck on a wall's ledger from `start` (offset along the wall) to the cursor: its width along the wall, depth out from the face. */
export function ledgerDeck(wall: ObjectRecord, start: number, side: 1 | -1, cursor: Point): ObjectRecord {
  const length = wallLength(wall)
  const projected = projectOnWall(wall, cursor)
  const end = Math.max(0, Math.min(length, projected.offset))
  const width = Math.max(DECK_LIMITS.minSide, Math.abs(end - start))
  const middle = Math.max(0, Math.min(length, (start + end) * 0.5))
  // Depth is measured square to the wall, so a cursor past the wall's end does not stretch the deck.
  const dx = wall.b[0] - wall.a[0]
  const dz = wall.b[1] - wall.a[1]
  const across = ((cursor[1] - wall.a[1]) * dx - (cursor[0] - wall.a[0]) * dz) / Math.max(length, 1e-6)
  const out = across * side - wall.thickness * 0.5
  const depth = Math.max(DECK_LIMITS.minSide, Math.min(DECK_LIMITS.maxDepth, out))
  return deckDefaults({
    ...deckRecord(),
    host: wall.id,
    level: wall.level,
    position: [round(middle), ledgerHeight(wall.level), side],
    size: [round(Math.min(DECK_LIMITS.maxWidth, width)), 0, round(depth)],
  })
}

/** How long the deck side is that stairs leave from (front and back run along the width, left and right along the depth). */
export const stairSideLength = (record: ObjectRecord) => {
  const side = record.model - 1
  return side === DeckSide.Front || side === DeckSide.Back ? record.size[0] : record.size[2]
}
