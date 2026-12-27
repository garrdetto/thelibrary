/**
 * Draws the picture at more lines than the screen has (Life Sim's 4K level) and lets the browser shrink it, which sharpens
 * leaves, wires and lettering on any screen and is true 4K on a 4K one. Rack & Reel's own `Resolution` never goes over the
 * screen's size; while this is on it sets the size instead, easing it down when the frame rate can't keep up.
 */
import type { AbstractEngine } from '@babylonjs/core/Engines/abstractEngine'

const SAMPLE_MS = 500
const SETTLE_MS = 3000
const LOW_FPS = 28
const HIGH_FPS = 40
/** Slow samples in a row before the picture shrinks: a hitch while the town streams in is not a slow graphics card. */
export const SLOW_SAMPLES = 6
const STEP = 1.12
export const LEAST_LINES = 1080

/** The lines to draw after a frame-rate sample; `slow` counts the slow samples in a row up to this one. */
export function nextLines(lines: number, target: number, fps: number, slow = SLOW_SAMPLES): number {
  if (fps < LOW_FPS) return slow < SLOW_SAMPLES ? lines : Math.max(Math.min(LEAST_LINES, target), lines / STEP)
  if (fps > HIGH_FPS) return Math.min(target, lines * STEP)
  return lines
}

export class Supersample {
  private target = 0
  private lines = 0
  private sampled = 0
  private changed = 0
  private slow = 0

  constructor(private readonly engine: AbstractEngine, private readonly canvas: HTMLCanvasElement, private readonly pinned: boolean, private readonly ready: () => boolean = () => true) {
    // A new size waits for the start of a frame: changed in the middle of one, WebGPU drops that frame's work.
    engine.onBeginFrameObservable.add(() => this.apply())
  }

  /** Lines being drawn, 0 while it is off. */
  get drawing(): number {
    return Math.round(this.lines)
  }

  /** Draws at `lines` from now on; 0 hands the size back. */
  set(lines: number): void {
    if (this.pinned) return
    this.target = this.lines = lines
    this.changed = performance.now()
  }

  private apply(): void {
    if (!this.target) return
    const now = performance.now()
    if (now - this.sampled > SAMPLE_MS) {
      this.sampled = now
      // While the town is being built the frame rate says nothing about the graphics card.
      if (!this.ready()) this.changed = now
      else if (now - this.changed > SETTLE_MS && document.visibilityState === 'visible') {
        const fps = this.engine.getFps()
        this.slow = fps < LOW_FPS ? this.slow + 1 : 0
        const next = nextLines(this.lines, this.target, fps, this.slow)
        if (next !== this.lines) {
          this.slow = 0
          this.lines = next
          this.changed = now
        }
      }
    }
    const level = (this.canvas.clientHeight || window.innerHeight || 720) / this.lines
    if (Math.abs(level - this.engine.getHardwareScalingLevel()) > 1e-4) this.engine.setHardwareScalingLevel(level)
  }
}
