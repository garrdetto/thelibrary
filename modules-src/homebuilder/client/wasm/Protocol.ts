export const PROTOCOL_VERSION = 13

export const CommandType = {
  SetQuality: 1,
  SetExposure: 2,
  SetSun: 3,
  CreateObject: 10,
  UpdateObject: 11,
  DeleteObject: 12,
  BeginEdit: 13,
  CommitEdit: 14,
  CancelEdit: 15,
  Undo: 16,
  Redo: 17,
  Select: 18,
  SetView: 19,
  Capture: 20,
  Grade: 21,
  SetLawn: 22,
  SetGroundOverlay: 23,
  SetGhost: 24,
  ShowLab: 30,
} as const

export const EventType = {
  Ready: 1,
  Error: 2,
  FrameStats: 3,
  DeviceLost: 4,
  DocChanged: 10,
  ObjectState: 11,
  Created: 12,
  EditRejected: 13,
  CaptureDone: 20,
} as const

/** Grading brush modes, as doc::GradeMode. */
export const GradeMode = { Raise: 0, Lower: 1, Flatten: 2, Smooth: 3, Slope: 4, Level: 5 } as const

/** Lawn mowing patterns, as doc::LawnPattern, with their file keys. */
export const LAWN_PATTERNS = ['plain', 'stripes', 'diamonds', 'checker'] as const
export type LawnPatternKey = (typeof LAWN_PATTERNS)[number]

export interface GradeStroke {
  mode: number
  from: [number, number]
  to: [number, number]
  fromHeight: number
  toHeight: number
  radius: number
  strength: number
}

export interface LawnSettings {
  pattern: LawnPatternKey
  length: number
  stripe: number
  angle: number
}

export const PickKind = { None: 0, Ground: 1, Object: 2, Floor: 3 } as const

export const ObjectKind = { Block: 1, Wall: 2, Door: 3, Window: 4, Roof: 5, Item: 6, Deck: 7, Path: 8, Pool: 9, Fence: 10, Room: 11, Stairs: 12, Bed: 13, Structure: 14, Rug: 15 } as const

/** A pool's shape, its style (native doc::PoolShape), and its features, its flags (native kPoolSteps…). */
export const PoolShape = { Rectangle: 0, Rounded: 1, Oval: 2, Kidney: 3 } as const
export const PoolFlag = { Steps: 1 << 0, Lights: 1 << 1, Ladder: 1 << 2 } as const
/** Mirror doc::kMinPoolLength… and pool::kWaterDrop (metres). */
export const POOL_LIMITS = {
  length: [2, 30], kidneyLength: 4, width: [1.5, 15], kidneyWidth: 2.5, depth: [0.6, 3.5], slopeShare: 0.25,
  coping: [0.15, 0.8], corner: 0.1, elevation: [-3, 6], steps: 0.6, waterDrop: 0.15,
} as const

/** A path's edging, its style (native doc::PathEdging). */
export const PathEdging = { None: 0, Border: 1, Curb: 2 } as const

/** Deck sides and style bits (native doc::DeckSide, kDeckRailingMask, kDeckPostLights, kDeckStairLights). */
export const DeckSide = { Front: 0, Left: 1, Right: 2, Back: 3 } as const
export const DeckStyle = { Railings: 0xf, PostLights: 1 << 4, StairLights: 1 << 5 } as const

export const RoofStyle = { Gable: 0, Hip: 1, Shed: 2, Flat: 3, Gambrel: 4, Mansard: 5, Saltbox: 6, DutchGable: 7, Butterfly: 8 } as const

/** Roof flags (native kRoofRidgeCaps…): ridge and hip caps, gutters, a dormer (walls down to the roof below) and its window. */
export const RoofFlag = { RidgeCaps: 1 << 0, Gutters: 1 << 1, Dormer: 1 << 2, DormerWindow: 1 << 3 } as const

/** Door styles (native doc::DoorStyle); garage doors start at FIRST_GARAGE_STYLE. Window styles (native doc::WindowStyle). */
export const DoorStyle = {
  Flush: 0, Panel: 1, HalfGlass: 2, FullGlass: 3, French: 4, Sliding: 5, Dutch: 6, Barn: 7,
  Craftsman: 8, Shaker: 9, Sidelights: 10, Bifold: 11, ModernSlot: 12, Louvered: 13,
  Arched: 14, ArchedPanel: 15, Farmhouse: 16, DoublePanel: 17, Pivot: 18, TransomEntry: 19, SidelightsTransom: 20,
  Pocket: 21, BarnGlass: 22, SteelGlass: 23, SliderWide: 24, FoldingWall: 25, Screen: 26, Planks: 27, Porthole: 28,
  GarageRaised: 29, GarageCarriage: 30, GarageFlush: 31, GarageGlass: 32, GarageRibbed: 33,
  GarageWindows: 34, GarageBoard: 35, GaragePlank: 36, GarageLong: 37, GarageSlat: 38, GarageCrossbuck: 39,
} as const
export const FIRST_GARAGE_STYLE = 29
export const WindowStyle = {
  Standard: 0, Picture: 1, DoubleHung: 2, Colonial: 3, Casement: 4, Sliding: 5, Prairie: 6, Transom: 7, Awning: 8,
  SingleHung: 9, Hopper: 10, FrenchCasement: 11, Craftsman: 12, EndVent: 13, GlassBlock: 14,
  Arched: 15, Gothic: 16, Round: 17, Octagon: 18, Diamond: 19, Jalousie: 20, Bay: 21, Bow: 22, Greenhouse: 23, SteelGrid: 24,
} as const

/** Option flags of doors and windows (native kOpeningShutters…), rooms (kRoomFloor…) and fences (kFenceGate). */
export const OpeningFlag = { Shutters: 1 << 0, Box: 1 << 1, Cap: 1 << 2, Mirror: 1 << 3 } as const
export const RoomFlag = { Floor: 1 << 0, Ceiling: 1 << 1, Walls: 1 << 2, Vaulted: 1 << 3 } as const
export const FenceFlag = { Gate: 1 << 0 } as const

export const WallView = { Full: 0, Cutaway: 1, Low: 2, Hidden: 3 } as const

export const PickFlags = { GroundOnly: 1, ExcludeObject: 2 } as const

/**
 * One record for every kind (native/src/doc/Document.h). Blocks use position, yaw, size and finish. Walls use a, b,
 * level, size[1] (height), thickness, finish (outside), finish2 (inside), and a wainscot on the outside: overhang its
 * height (0 for none) and style its finish. Doors and windows use host, position[0] (offset of the centre from the wall
 * start), position[1] (sill), size[0] (width), size[1] (height), finish and style (DoorStyle or WindowStyle). Roofs use position (centre at eave height), yaw, size[0] (length), size[2] (span), style, pitch,
 * overhang, level, finish (roofing), finish2 (gable ends and dormer walls), finish3 (fascia, soffits, gutters, window trim) and flags
 * (RoofFlag). Items use model (catalog index), size, level and either
 * position and yaw (free: x and z on the lot, y above the level's floor) or host with position[0] (offset along the wall),
 * position[1] (height above the floor) and position[2] (±1, the wall's side). Pools use position (centre; y is the coping's top),
 * yaw, style (PoolShape), size[0] (length, shallow end at −x), size[2] (width), a[0] (corner radius, rounded only), a[1]
 * (steps width), thickness (shallow depth), pitch (deep depth), overhang (coping width), flags (PoolFlag), finish (interior),
 * finish2 (coping) and finish3 (waterline tile).
 * position[1] (height above the floor) and position[2] (±1, the wall's side). A traced deck (free) has `outline`, its corners in
 * its own frame (u along the yaw's x axis, w along z, around position), counter-clockwise; flags bit i marks edge i (corner i to
 * i + 1) as against the house; style bit 0 is railings on every other edge, and model is the stairs' edge + 1.
 */
export type ObjectRecord = {
  id: number
  kind: number
  finish: number
  position: [number, number, number]
  yaw: number
  size: [number, number, number]
  finish2: number
  level: number
  host: number
  style: number
  a: [number, number]
  b: [number, number]
  thickness: number
  pitch: number
  overhang: number
  model: number
  finish3: number
  flags: number
  outline?: [number, number][]
}

export function emptyRecord(kind: number): ObjectRecord {
  return { id: 0, kind, finish: 0, position: [0, 0, 0], yaw: 0, size: [1, 1, 1], finish2: 0, level: 0, host: 0, style: 0, a: [0, 0], b: [0, 0], thickness: 0, pitch: 0, overhang: 0, model: 0, finish3: 0, flags: 0 }
}

export function copyRecord(object: ObjectRecord): ObjectRecord {
  const copy: ObjectRecord = { ...object, position: [...object.position], size: [...object.size], a: [...object.a], b: [...object.b] }
  if (object.outline) copy.outline = object.outline.map((point) => [point[0], point[1]])
  else delete copy.outline
  return copy
}

/** Mirror doc::kMaxDeckOutline and kMaxOutlinePoints. */
export const MAX_DECK_OUTLINE = 32
export const MAX_OUTLINE_POINTS = 4000

/** The outline's bytes after a record: u32 count, then the corners as f32 pairs. */
function outlineBytes(object: ObjectRecord) {
  return 4 + (object.outline?.length ?? 0) * 8
}

function writeOutline(view: DataView, offset: number, object: ObjectRecord) {
  const outline = object.outline ?? []
  view.setUint32(offset, outline.length, true)
  outline.forEach((point, index) => {
    view.setFloat32(offset + 4 + index * 8, point[0], true)
    view.setFloat32(offset + 8 + index * 8, point[1], true)
  })
}

export type DocState = {
  revision: number
  objectCount: number
  canUndo: boolean
  canRedo: boolean
  inTransaction: boolean
  selected: number
}

export type CaptureResult = { ok: true; width: number; height: number; bytesPerRow: number; pixels: number; bgra: boolean } | { ok: false; message: string }

export type PickHit = {
  kind: number
  id: number
  distance: number
  point: [number, number, number]
  normal: [number, number, number]
}

export const OBJECT_RECORD_BYTES = 96

export const ErrorCode = {
  NoAdapter: 1,
  NoDevice: 2,
  Surface: 3,
  Validation: 4,
  OutOfMemory: 5,
  Internal: 6,
} as const

export const FeatureBits = {
  BC: 1 << 0,
  ASTC: 1 << 1,
  ETC2: 1 << 2,
  Timestamp: 1 << 3,
  Float32Filterable: 1 << 4,
  RG11B10Renderable: 1 << 5,
} as const

export type EngineEvent =
  | { type: 'ready'; features: number; maxTextureDimension2D: number }
  | { type: 'error'; code: number; message: string }
  | { type: 'frame'; frame: number; width: number; height: number; cpuMs: number; draws: number; triangles: number }
  | { type: 'lost'; message: string }
  | ({ type: 'doc' } & DocState)
  | { type: 'object'; object: ObjectRecord; name: string }
  | { type: 'created'; tag: number; id: number }
  | { type: 'rejected'; status: number; message: string }
  | ({ type: 'capture' } & CaptureResult)

export type InputDeltas = {
  orbitX: number
  orbitY: number
  panX: number
  panY: number
  zoom: number
}

const HEADER_BYTES = 16
const RECORD_HEADER_BYTES = 4
const textDecoder = new TextDecoder()

const padded = (size: number) => (size + 3) & ~3

export class RecordWriter {
  constructor(private readonly heap: () => Uint8Array, private readonly base: number) {}

  push(type: number, payload: ArrayBuffer): boolean {
    const heap = this.heap()
    const view = new DataView(heap.buffer, heap.byteOffset + this.base, HEADER_BYTES)
    const used = view.getUint32(0, true)
    const capacity = view.getUint32(4, true)
    const size = payload.byteLength
    const needed = RECORD_HEADER_BYTES + padded(size)
    if (used + needed > capacity) {
      view.setUint32(8, view.getUint32(8, true) + 1, true)
      return false
    }
    const start = this.base + HEADER_BYTES + used
    const record = new DataView(heap.buffer, heap.byteOffset + start, needed)
    record.setUint16(0, type, true)
    record.setUint16(2, size, true)
    heap.set(new Uint8Array(payload), start + RECORD_HEADER_BYTES)
    view.setUint32(0, used + needed, true)
    return true
  }
}

export function drainEvents(heap: Uint8Array, base: number): EngineEvent[] {
  const view = new DataView(heap.buffer, heap.byteOffset + base, HEADER_BYTES)
  const used = Math.min(view.getUint32(0, true), view.getUint32(4, true))
  const events: EngineEvent[] = []
  let cursor = base + HEADER_BYTES
  const end = cursor + used
  while (cursor + RECORD_HEADER_BYTES <= end) {
    const record = new DataView(heap.buffer, heap.byteOffset + cursor)
    const type = record.getUint16(0, true)
    const size = record.getUint16(2, true)
    const payload = cursor + RECORD_HEADER_BYTES
    if (payload + size > end) break
    const data = new DataView(heap.buffer, heap.byteOffset + payload, size)
    const text = (offset: number) => textDecoder.decode(heap.slice(payload + offset, payload + size))
    if (type === EventType.Ready && size >= 8) {
      events.push({ type: 'ready', features: data.getUint32(0, true), maxTextureDimension2D: data.getUint32(4, true) })
    } else if (type === EventType.Error && size >= 4) {
      events.push({ type: 'error', code: data.getUint32(0, true), message: text(4) })
    } else if (type === EventType.FrameStats && size >= 24) {
      events.push({
        type: 'frame',
        frame: data.getUint32(0, true),
        width: data.getUint32(4, true),
        height: data.getUint32(8, true),
        cpuMs: data.getFloat32(12, true),
        draws: data.getUint32(16, true),
        triangles: data.getUint32(20, true),
      })
    } else if (type === EventType.DeviceLost) {
      events.push({ type: 'lost', message: text(0) })
    } else if (type === EventType.DocChanged && size >= 28) {
      events.push({
        type: 'doc',
        revision: data.getUint32(0, true) + data.getUint32(4, true) * 2 ** 32,
        objectCount: data.getUint32(8, true),
        canUndo: data.getUint32(12, true) === 1,
        canRedo: data.getUint32(16, true) === 1,
        inTransaction: data.getUint32(20, true) === 1,
        selected: data.getUint32(24, true),
      })
    } else if (type === EventType.ObjectState && size >= OBJECT_RECORD_BYTES + 4) {
      const object = readObjectRecord(data, 0)
      const count = data.getUint32(OBJECT_RECORD_BYTES, true)
      const corners = OBJECT_RECORD_BYTES + 4 + count * 8 <= size ? count : 0
      if (corners) {
        object.outline = []
        for (let i = 0; i < corners; i++) object.outline.push([data.getFloat32(OBJECT_RECORD_BYTES + 4 + i * 8, true), data.getFloat32(OBJECT_RECORD_BYTES + 8 + i * 8, true)])
      }
      events.push({ type: 'object', object, name: text(OBJECT_RECORD_BYTES + 4 + corners * 8) })
    } else if (type === EventType.Created && size >= 8) {
      events.push({ type: 'created', tag: data.getUint32(0, true), id: data.getUint32(4, true) })
    } else if (type === EventType.EditRejected && size >= 4) {
      events.push({ type: 'rejected', status: data.getUint32(0, true), message: text(4) })
    } else if (type === EventType.CaptureDone && size >= 24) {
      if (data.getUint32(0, true) === 1) {
        events.push({
          type: 'capture',
          ok: true,
          width: data.getUint32(4, true),
          height: data.getUint32(8, true),
          bytesPerRow: data.getUint32(12, true),
          pixels: data.getUint32(16, true),
          bgra: data.getUint32(20, true) === 1,
        })
      } else {
        events.push({ type: 'capture', ok: false, message: text(24) })
      }
    }
    cursor = payload + padded(size)
  }
  view.setUint32(0, 0, true)
  return events
}

export function readObjectRecord(data: DataView, offset: number): ObjectRecord {
  const f = (at: number) => data.getFloat32(offset + at, true)
  return {
    id: data.getUint32(offset, true),
    kind: data.getUint32(offset + 4, true),
    finish: data.getUint32(offset + 8, true),
    position: [f(12), f(16), f(20)],
    yaw: f(24),
    size: [f(28), f(32), f(36)],
    finish2: data.getUint32(offset + 40, true),
    level: data.getUint32(offset + 44, true),
    host: data.getUint32(offset + 48, true),
    style: data.getUint32(offset + 52, true),
    a: [f(56), f(60)],
    b: [f(64), f(68)],
    thickness: f(72),
    pitch: f(76),
    overhang: f(80),
    model: data.getUint32(offset + 84, true),
    finish3: data.getUint32(offset + 88, true),
    flags: data.getUint32(offset + 92, true),
  }
}

export function writeObjectRecord(view: DataView, offset: number, object: ObjectRecord) {
  view.setUint32(offset, object.id, true)
  view.setUint32(offset + 4, object.kind, true)
  view.setUint32(offset + 8, object.finish, true)
  object.position.forEach((value, index) => view.setFloat32(offset + 12 + index * 4, value, true))
  view.setFloat32(offset + 24, object.yaw, true)
  object.size.forEach((value, index) => view.setFloat32(offset + 28 + index * 4, value, true))
  view.setUint32(offset + 40, object.finish2, true)
  view.setUint32(offset + 44, object.level, true)
  view.setUint32(offset + 48, object.host, true)
  view.setUint32(offset + 52, object.style, true)
  view.setFloat32(offset + 56, object.a[0], true)
  view.setFloat32(offset + 60, object.a[1], true)
  view.setFloat32(offset + 64, object.b[0], true)
  view.setFloat32(offset + 68, object.b[1], true)
  view.setFloat32(offset + 72, object.thickness, true)
  view.setFloat32(offset + 76, object.pitch, true)
  view.setFloat32(offset + 80, object.overhang, true)
  view.setUint32(offset + 84, object.model, true)
  view.setUint32(offset + 88, object.finish3, true)
  view.setUint32(offset + 92, object.flags, true)
}

export function readPick(heap: Uint8Array, base: number, kind: number): PickHit {
  const view = new DataView(heap.buffer, heap.byteOffset + base, 40)
  const f = (at: number) => view.getFloat32(at, true)
  return { kind, id: view.getUint32(4, true), distance: f(8), point: [f(12), f(16), f(20)], normal: [f(24), f(28), f(32)] }
}

export function writeInput(heap: Uint8Array, base: number, input: InputDeltas) {
  const view = new DataView(heap.buffer, heap.byteOffset + base, 20)
  view.setFloat32(0, view.getFloat32(0, true) + input.orbitX, true)
  view.setFloat32(4, view.getFloat32(4, true) + input.orbitY, true)
  view.setFloat32(8, view.getFloat32(8, true) + input.panX, true)
  view.setFloat32(12, view.getFloat32(12, true) + input.panY, true)
  view.setFloat32(16, view.getFloat32(16, true) + input.zoom, true)
}

function u32Payload(value: number): ArrayBuffer {
  const payload = new ArrayBuffer(4)
  new DataView(payload).setUint32(0, value, true)
  return payload
}

function f32Payload(...values: number[]): ArrayBuffer {
  const payload = new ArrayBuffer(values.length * 4)
  const view = new DataView(payload)
  values.forEach((value, index) => view.setFloat32(index * 4, value, true))
  return payload
}

export const encode = {
  id: (value: number) => u32Payload(value),
  empty: () => new ArrayBuffer(0),
  create: (tag: number, object: ObjectRecord) => {
    const payload = new ArrayBuffer(4 + OBJECT_RECORD_BYTES + outlineBytes(object))
    const view = new DataView(payload)
    view.setUint32(0, tag, true)
    writeObjectRecord(view, 4, object)
    writeOutline(view, 4 + OBJECT_RECORD_BYTES, object)
    return payload
  },
  update: (object: ObjectRecord) => {
    const payload = new ArrayBuffer(OBJECT_RECORD_BYTES + outlineBytes(object))
    const view = new DataView(payload)
    writeObjectRecord(view, 0, object)
    writeOutline(view, OBJECT_RECORD_BYTES, object)
    return payload
  },
  capture: (width: number, height: number) => {
    const payload = new ArrayBuffer(8)
    const view = new DataView(payload)
    view.setUint32(0, width, true)
    view.setUint32(4, height, true)
    return payload
  },
  view: (mode: number, level: number) => {
    const payload = new ArrayBuffer(8)
    const view = new DataView(payload)
    view.setUint32(0, mode, true)
    view.setUint32(4, level, true)
    return payload
  },
  grade: (stroke: GradeStroke) => {
    const payload = new ArrayBuffer(36)
    const view = new DataView(payload)
    view.setUint32(0, stroke.mode, true)
    ;[stroke.from[0], stroke.from[1], stroke.to[0], stroke.to[1], stroke.fromHeight, stroke.toHeight, stroke.radius, stroke.strength].forEach(
      (value, index) => view.setFloat32(4 + index * 4, value, true),
    )
    return payload
  },
  lawn: (lawn: LawnSettings) => {
    const payload = new ArrayBuffer(16)
    const view = new DataView(payload)
    view.setUint32(0, Math.max(0, LAWN_PATTERNS.indexOf(lawn.pattern)), true)
    view.setFloat32(4, lawn.length, true)
    view.setFloat32(8, lawn.stripe, true)
    view.setFloat32(12, lawn.angle, true)
    return payload
  },
  groundOverlay: (contours: boolean, x: number, z: number, radius: number) => {
    const payload = new ArrayBuffer(16)
    const view = new DataView(payload)
    view.setUint32(0, contours ? 1 : 0, true)
    view.setFloat32(4, x, true)
    view.setFloat32(8, z, true)
    view.setFloat32(12, radius, true)
    return payload
  },
  quality: (level: number) => u32Payload(level),
  exposure: (ev: number) => f32Payload(ev),
  sun: (azimuthRadians: number, elevationRadians: number) => f32Payload(azimuthRadians, elevationRadians),
}
