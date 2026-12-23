/**
 * Rack & Reel's `Resolution` shrinks the picture when frames are slow and grows it back only above 57 frames a second. While
 * the town is built and its surfaces load, frames are slow whatever the graphics card, so the picture was left at 720 lines
 * for minutes. This says once when that work has been over for a moment, so the picture can start again at full size; a card
 * that is slow after that steps down as before.
 */
export const CALM_SECONDS = 2

export class FullSize {
  private calm = 0
  private waiting = true

  /** Waits for the next quiet moment (a new detail level loads its own surfaces). */
  rearm(): void {
    this.calm = 0
    this.waiting = true
  }

  /** True once, when `busy` has been false for `CALM_SECONDS`. */
  due(dt: number, busy: boolean): boolean {
    if (!this.waiting) return false
    this.calm = busy ? 0 : this.calm + dt
    if (this.calm < CALM_SECONDS) return false
    this.waiting = false
    return true
  }
}
