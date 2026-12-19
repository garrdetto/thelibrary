/** Types for the Emscripten build of the Fox Plains HD renderer (native/src/platform/web/main.cpp). */
export type FoxPlainsWasm = {
  HEAPU8: Uint8Array
  HEAPU32: Uint32Array
  HEAPF32: Float32Array
  _fp_version(): number
  _fp_alloc(bytes: number): number
  _fp_free(pointer: number): void
  _fp_init(width: number, height: number): number
  _fp_resize(width: number, height: number): void
  _fp_frame(timeMs: number): void
  _fp_set_quality(quality: number): void
  _fp_set_camera(x: number, y: number, z: number, yaw: number, pitch: number, fov: number): void
  _fp_set_sun(x: number, y: number, z: number): void
  _fp_set_hour(hour: number): void
  _fp_world_load(data: number, count: number): number
  _fp_texture_upload(layer: number, detail: number, data: number, size: number): number
  _fp_model_upload(kind: number, glb: number, glbSize: number, images: number, imagesSize: number): number
  _fp_glb_images(glb: number, size: number): number
  _fp_stats(): number
  _fp_message(): number
  _fp_state(): number
}

export type FoxPlainsOptions = {
  locateFile?: (path: string, prefix: string) => string
  print?: (text: string) => void
  printErr?: (text: string) => void
}

declare function createFoxPlainsHd(options?: FoxPlainsOptions): Promise<FoxPlainsWasm>
export default createFoxPlainsHd
