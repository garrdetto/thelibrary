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
}

export type HomeBuilderOptions = {
  locateFile?: (path: string, prefix: string) => string
  print?: (text: string) => void
  printErr?: (text: string) => void
}

export default function createHomeBuilder(options?: HomeBuilderOptions): Promise<HomeBuilderWasm>
