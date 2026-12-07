import createHomeBuilder from '../../wasm/homebuilder.mjs'
import type { HomeBuilderWasm } from '../../wasm/homebuilder.mjs'
import wasmUrl from '../../wasm/homebuilder.wasm?url'
import { CommandType, RecordWriter, drainEvents, setBackground, setSpin } from './Protocol'
import type { EngineEvent } from './Protocol'

export type Quality = 'low' | 'high' | 'ultra'

const MAX_WIDTH = 3840
const MAX_HEIGHT = 2160

export class Engine {
  private constructor(
    private readonly wasm: HomeBuilderWasm,
    private readonly commands: RecordWriter,
    private readonly eventBase: number,
  ) {}

  static async load(): Promise<Engine> {
    const wasm = await createHomeBuilder({
      locateFile: (path) => (path.endsWith('.wasm') ? wasmUrl : path),
      printErr: (text) => console.warn(`[homebuilder] ${text}`),
    })
    const heap = () => wasm.HEAPU8
    return new Engine(wasm, new RecordWriter(heap, wasm._hb_command_ring()), wasm._hb_event_ring())
  }

  start(width: number, height: number): boolean {
    return this.wasm._hb_init(width, height) === 1
  }

  resize(width: number, height: number) {
    this.wasm._hb_resize(width, height)
  }

  frame(timeMs: number): EngineEvent[] {
    this.wasm._hb_frame(timeMs)
    return this.events()
  }

  events(): EngineEvent[] {
    return drainEvents(this.wasm.HEAPU8, this.eventBase)
  }

  setBackground(r: number, g: number, b: number) {
    this.commands.push(CommandType.SetBackground, setBackground(r, g, b))
  }

  setSpin(on: boolean) {
    this.commands.push(CommandType.SetSpin, setSpin(on))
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
