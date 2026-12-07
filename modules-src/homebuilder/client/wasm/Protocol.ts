export const CommandType = {
  SetQuality: 1,
  SetExposure: 2,
  SetSun: 3,
} as const

export const EventType = {
  Ready: 1,
  Error: 2,
  FrameStats: 3,
  DeviceLost: 4,
} as const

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
    }
    cursor = payload + padded(size)
  }
  view.setUint32(0, 0, true)
  return events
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
  quality: (level: number) => u32Payload(level),
  exposure: (ev: number) => f32Payload(ev),
  sun: (azimuthRadians: number, elevationRadians: number) => f32Payload(azimuthRadians, elevationRadians),
}
