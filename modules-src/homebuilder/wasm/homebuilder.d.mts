export type HomeBuilderWasm = {
  HEAPU8: Uint8Array
  HEAPU32: Uint32Array
  HEAPF32: Float32Array
  _hb_init(width: number, height: number): number
  _hb_resize(width: number, height: number): void
  _hb_frame(timeMs: number): void
  _hb_shutdown(): void
  _hb_command_ring(): number
  _hb_event_ring(): number
  _hb_input_block(): number
  _hb_query_block(): number
  _hb_protocol_version(): number
  _hb_flush(): void
  _hb_restart(): number
  _hb_pick(ndcX: number, ndcY: number, flags: number, exclude: number): number
  _hb_pick_plane(ndcX: number, ndcY: number, height: number): number
  _hb_view_proj(): number
  _hb_rooms(): number
  _hb_auto_roof(level: number, style: number): number
  _hb_auto_roof_data(): number
  _hb_ceiling(level: number, x: number, z: number): number
  _hb_ground(x: number, z: number): number
  _hb_room_data(): number
  _hb_room_at(level: number, x: number, z: number): number
  _hb_doc_serialize(): number
  _hb_doc_text(): number
  _hb_doc_load(text: number, length: number): number
  _hb_doc_new(width: number, depth: number): void
  _hb_doc_set_name(text: number, length: number): void
  _hb_message(): number
  _hb_history(count: number): number
  _hb_capture_release(): void
  _hb_debug_lose_device(): void
  _hb_alloc(bytes: number): number
  _hb_free(pointer: number): void
  _hb_texture_define(index: number, key: number, keyLength: number, metres: number, paint: number, height: number, r: number, g: number, b: number): number
  _hb_texture_upload(index: number, kind: number, bitmap: number, width: number, height: number): number
  _hb_texture_wanted(word: number): number
  _hb_model_wanted(word: number): number
  _hb_model_upload(model: number, bytes: number, size: number): number
  _hb_sky_define(values: number): void
  _hb_sky_upload(bitmap: number, width: number, height: number): number
  _hb_sky_clear(): void
  _hb_set_camera(yaw: number, pitch: number, distance: number, x: number, y: number, z: number): void
  _hb_walk_start(person: number): number
  _hb_walk_stop(): void
  _hb_walk_input(moveX: number, moveY: number, lookX: number, lookY: number, zoom: number, flags: number): void
  _hb_walk_place(x: number, y: number, z: number, yaw: number): void
  _hb_walk_state(): number
  _hb_person_wanted(): number
  _hb_person_upload(person: number, bytes: number, size: number): number
  hbBitmaps?: Map<number, ImageBitmap>
}

export type HomeBuilderOptions = {
  locateFile?: (path: string, prefix: string) => string
  print?: (text: string) => void
  printErr?: (text: string) => void
}

export default function createHomeBuilder(options?: HomeBuilderOptions): Promise<HomeBuilderWasm>
