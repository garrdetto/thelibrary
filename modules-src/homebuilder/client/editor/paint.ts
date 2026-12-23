import { ObjectKind, PickKind, RoomFlag, copyRecord, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord, PickHit } from '../wasm/Protocol'
import { pathChain } from './path'
import { STOREY_HEIGHT, round } from './plan'
import type { Plan, Point } from './plan'

/** What a swatch goes on: a room's floor, walls or ceiling, or the outside of a wall, a roof, a deck or paving. */
export type PaintSurface = 'floor' | 'walls' | 'ceiling' | 'exterior' | 'roof' | 'deck' | 'paving'

export type PaintHost = {
  plan: () => Plan
  /** Which room of the level a point lies in, or null. */
  roomAt: (level: number, point: Point) => number | null
  /** Every room: its level and a point inside it. */
  rooms: () => { level: number; x: number; z: number }[]
}

/** Records to change (those with an id) and to add, or why the swatch does not go there. */
export type PaintResult = { changes: ObjectRecord[]; label: string } | { message: string }

const roomSlots = {
  floor: { bit: RoomFlag.Floor, slot: 'finish', name: 'floor' },
  ceiling: { bit: RoomFlag.Ceiling, slot: 'finish2', name: 'ceiling' },
  walls: { bit: RoomFlag.Walls, slot: 'finish3', name: 'inside walls' },
} as const

const isRoomSurface = (surface: PaintSurface): surface is keyof typeof roomSlots => surface in roomSlots

/** The room a pick points at: under a floor or a thing standing in it, or on the picked side of a wall. */
function roomUnder(host: PaintHost, plan: Plan, hit: PickHit): { level: number; index: number } | null {
  const object = hit.kind === PickKind.Object ? plan.records.find((record) => record.id === hit.id) : undefined
  const wall = object?.kind === ObjectKind.Wall ? object : object?.host ? plan.walls.find((record) => record.id === object.host) : undefined
  const level = wall ? wall.level : Math.max(0, Math.min(3, Math.floor((hit.point[1] + 0.3) / STOREY_HEIGHT)))
  const reach = wall ? wall.thickness + 0.1 : 0
  for (const side of wall ? [1, -1] : [0]) {
    const index = host.roomAt(level, [hit.point[0] + hit.normal[0] * reach * side, hit.point[2] + hit.normal[2] * reach * side])
    if (index !== null) return { level, index }
  }
  return null
}

/** The record that dresses this room now (the last whose point lies in it), or a new one at the room's middle. */
function roomRecord(host: PaintHost, plan: Plan, index: number): ObjectRecord {
  const room = host.rooms()[index]
  const found = [...plan.rooms].reverse().find((record) => record.level === room.level && host.roomAt(room.level, [record.position[0], record.position[2]]) === index)
  return found ? copyRecord(found) : { ...emptyRecord(ObjectKind.Room), level: room.level, position: [round(room.x), 0, round(room.z)], size: [0, 0, 0] }
}

function paintRooms(host: PaintHost, plan: Plan, surface: keyof typeof roomSlots, finish: number, hit: PickHit, all: boolean): PaintResult {
  const under = roomUnder(host, plan, hit)
  if (!under) return { message: 'Click inside a room: walls that close a loop make one.' }
  const { bit, slot, name } = roomSlots[surface]
  const wanted = all ? host.rooms().flatMap((room, index) => (room.level === under.level ? [index] : [])) : [under.index]
  const changes = wanted.map((index) => {
    const record = roomRecord(host, plan, index)
    record.flags |= bit
    record[slot] = finish
    return record
  })
  return { changes, label: all && changes.length > 1 ? `${name} of ${changes.length} rooms` : `room's ${name}` }
}

/** What putting `finish` on the thing picked changes. With `all` (Shift) it goes on everything like it on that floor. */
export function paint(host: PaintHost, surface: PaintSurface, finish: number, hit: PickHit | null, all = false): PaintResult {
  if (!hit || hit.kind === PickKind.None) return { message: 'Click something in the view to give it this finish.' }
  const plan = host.plan()
  if (isRoomSurface(surface)) return paintRooms(host, plan, surface, finish, hit, all)
  const object = hit.kind === PickKind.Object ? plan.records.find((record) => record.id === hit.id) : undefined
  const with1 = (record: ObjectRecord): ObjectRecord => ({ ...copyRecord(record), finish })
  if (surface === 'exterior') {
    const wall = object?.kind === ObjectKind.Wall ? object : object?.host ? plan.walls.find((record) => record.id === object.host) : undefined
    if (object?.kind === ObjectKind.Roof) return { changes: [{ ...copyRecord(object), finish2: finish }], label: 'gable ends' }
    if (!wall) return { message: 'Click a wall to give its outside this finish.' }
    const walls = all ? plan.walls.filter((record) => record.level === wall.level) : [wall]
    return { changes: walls.map(with1), label: walls.length > 1 ? `outside of ${walls.length} walls` : "wall's outside" }
  }
  if (surface === 'roof') {
    if (object?.kind !== ObjectKind.Roof) return { message: 'Click a roof. Roofs show with the walls set to Full.' }
    const roofs = all ? plan.records.filter((record) => record.kind === ObjectKind.Roof) : [object]
    return { changes: roofs.map(with1), label: roofs.length > 1 ? `${roofs.length} roofs` : 'roof' }
  }
  if (surface === 'deck') {
    if (object?.kind !== ObjectKind.Deck && object?.kind !== ObjectKind.Stairs) return { message: 'Click a deck, a porch or stairs.' }
    const decks = all && object.kind === ObjectKind.Deck ? plan.decks : [object]
    return { changes: decks.map(with1), label: decks.length > 1 ? `${decks.length} decks` : object.kind === ObjectKind.Deck ? 'deck' : 'stairs' }
  }
  if (object?.kind === ObjectKind.Pool) return { changes: [{ ...copyRecord(object), finish2: finish }], label: "pool's coping" }
  if (object?.kind !== ObjectKind.Path) return { message: 'Click a path, a drive, a patio or the edge of a pool.' }
  const paths = all ? plan.paths : pathChain(plan, object.id)
  return { changes: paths.map(with1), label: paths.length > 1 ? `whole path, ${paths.length} segments` : 'path' }
}
