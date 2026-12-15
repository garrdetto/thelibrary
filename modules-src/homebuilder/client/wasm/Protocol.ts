export const PROTOCOL_VERSION = 2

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
  Capture: 20,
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

export const PickKind = { None: 0, Ground: 1, Object: 2 } as const

export const PickFlags = { GroundOnly: 1, ExcludeObject: 2 } as const

export type ObjectRecord = {
  id: number
  kind: number
  finish: number
  position: [number, number, number]
  yaw: number
  size: [number, number, number]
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

const OBJECT_RECORD_BYTES = 40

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
    } else if (type === EventType.ObjectState && size >= OBJECT_RECORD_BYTES) {
      events.push({ type: 'object', object: readObjectRecord(data, 0), name: text(OBJECT_RECORD_BYTES) })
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
  }
}

export function writeObjectRecord(view: DataView, offset: number, object: ObjectRecord) {
  view.setUint32(offset, object.id, true)
  view.setUint32(offset + 4, object.kind, true)
  view.setUint32(offset + 8, object.finish, true)
  object.position.forEach((value, index) => view.setFloat32(offset + 12 + index * 4, value, true))
  view.setFloat32(offset + 24, object.yaw, true)
  object.size.forEach((value, index) => view.setFloat32(offset + 28 + index * 4, value, true))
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
    const payload = new ArrayBuffer(4 + OBJECT_RECORD_BYTES)
    const view = new DataView(payload)
    view.setUint32(0, tag, true)
    writeObjectRecord(view, 4, object)
    return payload
  },
  update: (object: ObjectRecord) => {
    const payload = new ArrayBuffer(OBJECT_RECORD_BYTES)
    writeObjectRecord(new DataView(payload), 0, object)
    return payload
  },
  capture: (width: number, height: number) => {
    const payload = new ArrayBuffer(8)
    const view = new DataView(payload)
    view.setUint32(0, width, true)
    view.setUint32(4, height, true)
    return payload
  },
  quality: (level: number) => u32Payload(level),
  exposure: (ev: number) => f32Payload(ev),
  sun: (azimuthRadians: number, elevationRadians: number) => f32Payload(azimuthRadians, elevationRadians),
}
