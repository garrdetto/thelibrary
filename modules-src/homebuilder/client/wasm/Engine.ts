import createHomeBuilder from '../../wasm/homebuilder.mjs'
import type { HomeBuilderWasm } from '../../wasm/homebuilder.mjs'
import wasmUrl from '../../wasm/homebuilder.wasm?url'
import { CommandType, OBJECT_RECORD_BYTES, PROTOCOL_VERSION, RecordWriter, drainEvents, encode, readObjectRecord, readPick, writeInput } from './Protocol'
import type { EngineEvent, GradeStroke, InputDeltas, LawnSettings, ObjectRecord, PickHit } from './Protocol'

export type Quality = 'low' | 'high' | 'ultra'

export type RoomLabel = { level: number; area: number; x: number; z: number }

/** Someone walking the property: where they stand, how fast they go (m/s), and the index in rooms() of the room they are in. */
export type WalkState = { position: [number, number, number]; heading: number; speed: number; person: number; ready: boolean; room: number | null; doorsOpen: number }

const MAX_WIDTH = 3840
const MAX_HEIGHT = 2160
const qualityLevels: Record<Quality, number> = { low: 0, high: 1, ultra: 2 }
const textEncoder = new TextEncoder()
const textDecoder = new TextDecoder()

export class Engine {
  private nextTag = 1
  private nextBitmap = 1
  private handler: (event: EngineEvent) => void = () => {}
  private queue: EngineEvent[] = []
  private dispatching = false
  private quiet = 0
  /** How many edits the engine has refused so far; a caller compares it before and after its own edit. */
  rejections = 0

  private constructor(
    private readonly wasm: HomeBuilderWasm,
    private readonly commands: RecordWriter,
    private readonly eventBase: number,
    private readonly inputBase: number,
    private readonly queryBase: number,
  ) {}

  static async load(): Promise<Engine> {
    const wasm = await createHomeBuilder({
      locateFile: (path) => (path.endsWith('.wasm') ? wasmUrl : path),
      printErr: (text) => console.warn(`[homebuilder] ${text}`),
    })
    if (wasm._hb_protocol_version() !== PROTOCOL_VERSION) throw new Error('Home Builder engine and page are out of step. Reload the page.')
    const heap = () => wasm.HEAPU8
    return new Engine(wasm, new RecordWriter(heap, wasm._hb_command_ring()), wasm._hb_event_ring(), wasm._hb_input_block(), wasm._hb_query_block())
  }

  start(width: number, height: number): boolean {
    return this.wasm._hb_init(width, height) === 1
  }

  restart(): boolean {
    return this.wasm._hb_restart() === 1
  }

  resize(width: number, height: number) {
    this.wasm._hb_resize(width, height)
  }

  onEvent(handler: (event: EngineEvent) => void) {
    this.handler = handler
  }

  frame(timeMs: number) {
    this.wasm._hb_frame(timeMs)
    this.dispatch()
  }

  flush() {
    this.wasm._hb_flush()
    this.dispatch()
  }

  dispatch() {
    this.queue.push(...drainEvents(this.wasm.HEAPU8, this.eventBase))
    if (this.dispatching) return
    this.dispatching = true
    try {
      for (let event = this.queue.shift(); event; event = this.queue.shift()) {
        if (event.type === 'rejected') {
          this.rejections++
          if (this.quiet > 0) continue
        }
        this.handler(event)
      }
    } finally {
      this.dispatching = false
    }
  }

  /** Runs `work` (which should flush) with refused edits counted but not reported, for previews that try places out. */
  quietly<T>(work: () => T): T {
    this.quiet++
    try {
      return work()
    } finally {
      this.quiet--
    }
  }

  input(deltas: InputDeltas) {
    writeInput(this.wasm.HEAPU8, this.inputBase, deltas)
  }

  private push(type: number, payload: ArrayBuffer) {
    if (this.commands.push(type, payload)) return
    this.wasm._hb_flush()
    if (!this.commands.push(type, payload)) throw new Error('The engine command buffer is full.')
  }

  setQuality(quality: Quality) {
    this.push(CommandType.SetQuality, encode.quality(qualityLevels[quality]))
  }

  setExposure(ev: number) {
    this.push(CommandType.SetExposure, encode.exposure(ev))
  }

  setSun(azimuthDegrees: number, elevationDegrees: number) {
    this.push(CommandType.SetSun, encode.sun((azimuthDegrees * Math.PI) / 180, (elevationDegrees * Math.PI) / 180))
  }

  create(object: ObjectRecord): number {
    const tag = this.nextTag++
    this.push(CommandType.CreateObject, encode.create(tag, object))
    return tag
  }

  update(object: ObjectRecord) {
    this.push(CommandType.UpdateObject, encode.update(object))
  }

  remove(id: number) {
    this.push(CommandType.DeleteObject, encode.id(id))
  }

  begin() {
    this.push(CommandType.BeginEdit, encode.empty())
  }

  commit() {
    this.push(CommandType.CommitEdit, encode.empty())
  }

  cancel() {
    this.push(CommandType.CancelEdit, encode.empty())
  }

  undo() {
    this.push(CommandType.Undo, encode.empty())
  }

  redo() {
    this.push(CommandType.Redo, encode.empty())
  }

  select(id: number) {
    this.push(CommandType.Select, encode.id(id))
  }

  /** Draws one object (a preview) half see-through, without shadows; 0 for none. */
  setGhost(id: number) {
    this.push(CommandType.SetGhost, encode.id(id))
  }

  setView(mode: number, level: number) {
    this.push(CommandType.SetView, encode.view(mode, level))
  }

  /** One dab of the grading brush; wrap a stroke's dabs in beginEdit/commitEdit so it undoes as one step. */
  grade(stroke: GradeStroke) {
    this.push(CommandType.Grade, encode.grade(stroke))
  }

  setLawn(lawn: LawnSettings) {
    this.push(CommandType.SetLawn, encode.lawn(lawn))
  }

  /** Contour lines on the ground and the grading brush's ring (radius 0 hides the ring). */
  setGroundOverlay(contours: boolean, x = 0, z = 0, radius = 0) {
    this.push(CommandType.SetGroundOverlay, encode.groundOverlay(contours, x, z, radius))
  }

  showLab(on: boolean) {
    this.push(CommandType.ShowLab, encode.id(on ? 1 : 0))
  }

  requestCapture(width: number, height: number) {
    this.push(CommandType.Capture, encode.capture(width, height))
  }

  pick(ndcX: number, ndcY: number, flags = 0, exclude = 0): PickHit {
    const kind = this.wasm._hb_pick(ndcX, ndcY, flags, exclude)
    const hit = readPick(this.wasm.HEAPU8, this.queryBase, kind)
    this.dispatch()
    return hit
  }

  /** Where the cursor ray meets the horizontal plane at `height`. */
  pickPlane(ndcX: number, ndcY: number, height: number): PickHit {
    const kind = this.wasm._hb_pick_plane(ndcX, ndcY, height)
    const hit = readPick(this.wasm.HEAPU8, this.queryBase, kind)
    this.dispatch()
    return hit
  }

  /** The camera's view-projection matrix, column-major. */
  viewProjection(): Float32Array {
    this.wasm._hb_view_proj()
    const heap = this.wasm.HEAPU8
    const matrix = new Float32Array(heap.buffer.slice(heap.byteOffset + this.queryBase, heap.byteOffset + this.queryBase + 64))
    this.dispatch()
    return matrix
  }

  /** The ceiling's height above the floor of `level` at (x, z), or null where there is none (see arch::ceilingAt). */
  ceiling(level: number, x: number, z: number): number | null {
    const height = this.wasm._hb_ceiling(level, x, z)
    this.dispatch()
    return height > 0 ? height : null
  }

  /** The graded ground's height at (x, z) on the lot. */
  ground(x: number, z: number): number {
    const height = this.wasm._hb_ground(x, z)
    this.dispatch()
    return height
  }

  /** Which of `rooms()` the point lies in, or null outside every room of the level. */
  roomAt(level: number, x: number, z: number): number | null {
    const index = this.wasm._hb_room_at(level, x, z)
    this.dispatch()
    return index < 0 ? null : index
  }

  /** Roofs that would cover `level`'s floor in `style`, split into rectangles that merge (nothing is added to the project). */
  autoRoof(level: number, style: number): ObjectRecord[] {
    const count = this.wasm._hb_auto_roof(level, style)
    const pointer = this.wasm._hb_auto_roof_data()
    const heap = this.wasm.HEAPU8
    const data = new DataView(heap.buffer.slice(heap.byteOffset + pointer, heap.byteOffset + pointer + count * OBJECT_RECORD_BYTES))
    const roofs: ObjectRecord[] = []
    for (let i = 0; i < count; i++) roofs.push({ ...readObjectRecord(data, i * OBJECT_RECORD_BYTES), id: 0 })
    this.dispatch()
    return roofs
  }

  rooms(): RoomLabel[] {
    const count = this.wasm._hb_rooms()
    const pointer = this.wasm._hb_room_data()
    const heap = this.wasm.HEAPU8
    const data = new Float32Array(heap.buffer.slice(heap.byteOffset + pointer, heap.byteOffset + pointer + count * 16))
    const rooms: RoomLabel[] = []
    for (let i = 0; i < count; i++) rooms.push({ level: data[i * 4], area: data[i * 4 + 1], x: data[i * 4 + 2], z: data[i * 4 + 3] })
    this.dispatch()
    return rooms
  }

  serialize(): string {
    const length = this.wasm._hb_doc_serialize()
    const pointer = this.wasm._hb_doc_text()
    const text = textDecoder.decode(this.wasm.HEAPU8.slice(pointer, pointer + length))
    this.dispatch()
    return text
  }

  load(text: string): { ok: boolean; message: string } {
    const bytes = textEncoder.encode(text)
    const pointer = this.wasm._hb_alloc(bytes.length)
    try {
      this.wasm.HEAPU8.set(bytes, pointer)
      const ok = this.wasm._hb_doc_load(pointer, bytes.length) === 1
      return { ok, message: this.message() }
    } finally {
      this.wasm._hb_free(pointer)
      this.dispatch()
    }
  }

  newDocument(width: number, depth: number) {
    this.wasm._hb_doc_new(width, depth)
    this.dispatch()
  }

  setName(name: string) {
    const bytes = textEncoder.encode(name)
    const pointer = this.wasm._hb_alloc(bytes.length)
    try {
      this.wasm.HEAPU8.set(bytes, pointer)
      this.wasm._hb_doc_set_name(pointer, bytes.length)
    } finally {
      this.wasm._hb_free(pointer)
      this.dispatch()
    }
  }

  message(): string {
    const pointer = this.wasm._hb_message()
    const heap = this.wasm.HEAPU8
    let end = pointer
    while (heap[end] !== 0) end++
    return textDecoder.decode(heap.slice(pointer, end))
  }

  /** The newest undo steps in words ("Add wall", "Move door"), newest first. */
  history(count: number): string[] {
    const pointer = this.wasm._hb_history(count)
    const heap = this.wasm.HEAPU8
    let end = pointer
    while (heap[end] !== 0) end++
    const text = textDecoder.decode(heap.slice(pointer, end))
    return text ? text.split('\n') : []
  }

  copyPixels(pointer: number, bytes: number): Uint8Array {
    return this.wasm.HEAPU8.slice(pointer, pointer + bytes)
  }

  releaseCapture() {
    this.wasm._hb_capture_release()
  }

  /** Names texture set `index`; see shared/assets.json. */
  defineTexture(index: number, key: string, metres: number, paint: boolean, height: number, average: readonly number[]): boolean {
    const bytes = textEncoder.encode(key)
    const pointer = this.wasm._hb_alloc(bytes.length)
    try {
      this.wasm.HEAPU8.set(bytes, pointer)
      return this.wasm._hb_texture_define(index, pointer, bytes.length, metres, paint ? 1 : 0, height, average[0], average[1], average[2]) === 1
    } finally {
      this.wasm._hb_free(pointer)
    }
  }

  /** Copies a decoded image into texture set `index` (kind 0 albedo, 1 detail). */
  uploadTexture(index: number, kind: 0 | 1, bitmap: ImageBitmap): boolean {
    return this.withBitmap(bitmap, (id) => this.wasm._hb_texture_upload(index, kind, id, bitmap.width, bitmap.height) === 1)
  }

  /** Texture sets the scene needs and does not have yet, by index. */
  wantedTextures(count: number): number[] {
    return this.wantedBits(count, (word) => this.wasm._hb_texture_wanted(word))
  }

  /** Catalog models the document uses whose meshes the engine does not have yet, by index. */
  wantedModels(count: number): number[] {
    return this.wantedBits(count, (word) => this.wasm._hb_model_wanted(word))
  }

  /** Hands the engine a model's mesh file (scripts/homebuilder/models.mjs). False when it does not match the engine's catalog. */
  uploadModel(index: number, bytes: Uint8Array): boolean {
    const pointer = this.wasm._hb_alloc(bytes.length)
    if (!pointer) return false
    try {
      this.wasm.HEAPU8.set(bytes, pointer)
      return this.wasm._hb_model_upload(index, pointer, bytes.length) === 1
    } finally {
      this.wasm._hb_free(pointer)
    }
  }

  private wantedBits(count: number, read: (word: number) => number): number[] {
    const wanted: number[] = []
    for (let word = 0; word * 32 < count; word++) {
      const bits = read(word) >>> 0
      if (!bits) continue
      for (let bit = 0; bit < 32 && word * 32 + bit < count; bit++) {
        if (bits & (1 << bit)) wanted.push(word * 32 + bit)
      }
    }
    return wanted
  }

  /** sun direction, sun irradiance, ground radiance, log low, log high (three each), lowest elevation in degrees. */
  defineSky(values: readonly number[]) {
    const pointer = this.wasm._hb_alloc(17 * 4)
    try {
      new Float32Array(this.wasm.HEAPU8.buffer, pointer, 17).set(values.slice(0, 17))
      this.wasm._hb_sky_define(pointer)
    } finally {
      this.wasm._hb_free(pointer)
    }
  }

  uploadSky(bitmap: ImageBitmap): boolean {
    return this.withBitmap(bitmap, (id) => this.wasm._hb_sky_upload(id, bitmap.width, bitmap.height) === 1)
  }

  clearSky() {
    this.wasm._hb_sky_clear()
  }

  /** Places the orbit camera: yaw and pitch in radians, distance in metres from the target point. */
  setCamera(camera: { yaw: number; pitch: number; distance: number; target: readonly [number, number, number] }) {
    this.wasm._hb_set_camera(camera.yaw, camera.pitch, camera.distance, camera.target[0], camera.target[1], camera.target[2])
  }

  /** Sends a person out to walk the property, or changes who walks. False while an edit is open. */
  walkStart(person: number): boolean {
    const started = this.wasm._hb_walk_start(person) === 1
    this.dispatch()
    return started
  }

  walkStop() {
    this.wasm._hb_walk_stop()
  }

  /** This frame's steering: `move` right and ahead (at most 1), `look` in radians right and up, `zoom` in or out. */
  walkInput(move: { x: number; y: number }, look: { x: number; y: number }, zoom: number, how: { jog: boolean; eyes: boolean; steady: boolean }) {
    this.wasm._hb_walk_input(move.x, move.y, look.x, look.y, zoom, (how.jog ? 1 : 0) | (how.eyes ? 2 : 0) | (how.steady ? 4 : 0))
  }

  /** Puts the walker down at a spot on a floor, facing `yaw` (0 is +z, a quarter turn is +x). */
  walkPlace(x: number, y: number, z: number, yaw: number) {
    this.wasm._hb_walk_place(x, y, z, yaw)
  }

  walkState(): WalkState | null {
    if (this.wasm._hb_walk_state() !== 1) return null
    const heap = this.wasm.HEAPU8
    const data = new DataView(heap.buffer, heap.byteOffset + this.queryBase, 36)
    const float = (at: number) => data.getFloat32(at, true)
    const room = data.getInt32(28, true)
    return {
      position: [float(0), float(4), float(8)], heading: float(12), speed: float(16), person: data.getUint32(20, true),
      ready: data.getUint32(24, true) === 1, room: room < 0 ? null : room, doorsOpen: data.getUint32(32, true),
    }
  }

  /** The person whose file the walk needs and does not have, by index in assets.json. */
  wantedPerson(): number | null {
    const index = this.wasm._hb_person_wanted()
    return index < 0 ? null : index
  }

  uploadPerson(index: number, bytes: Uint8Array): boolean {
    const pointer = this.wasm._hb_alloc(bytes.length)
    if (!pointer) return false
    try {
      this.wasm.HEAPU8.set(bytes, pointer)
      return this.wasm._hb_person_upload(index, pointer, bytes.length) === 1
    } finally {
      this.wasm._hb_free(pointer)
    }
  }

  private withBitmap<T>(bitmap: ImageBitmap, run: (id: number) => T): T {
    const bitmaps = (this.wasm.hbBitmaps ??= new Map())
    const id = this.nextBitmap++
    bitmaps.set(id, bitmap)
    try {
      return run(id)
    } finally {
      bitmaps.delete(id)
    }
  }

  simulateDeviceLoss() {
    this.wasm._hb_debug_lose_device()
  }

  shutdown() {
    this.wasm._hb_shutdown()
  }
}

export function canvasPixels(canvas: HTMLCanvasElement, quality: Quality): { width: number; height: number } {
  const cssWidth = Math.max(1, canvas.clientWidth)
  const cssHeight = Math.max(1, canvas.clientHeight)
  const dpr = window.devicePixelRatio || 1
  const scale = quality === 'low' ? 1 : quality === 'high' ? Math.min(dpr, 2) : dpr
  const width = cssWidth * scale
  const height = cssHeight * scale
  const fit = Math.min(1, MAX_WIDTH / width, MAX_HEIGHT / height)
  return { width: Math.max(1, Math.round(width * fit)), height: Math.max(1, Math.round(height * fit)) }
}
