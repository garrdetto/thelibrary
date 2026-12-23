/**
 * Fits the strips of turf beside curbs and sidewalks round the pavement that crosses them. A strip is worked out from its
 * own street alone, so at corners, crossings and driveways it can run over somebody else's sidewalk or asphalt; the part
 * that does is cut into small pieces and tucked under. Renderer-free: it reads the pavement's tops from the `Floor`.
 */
import type { TelloLand } from '../region'
import type { Floor } from './Floor'
import type { LawnQuad } from './Roads'

type Point = [number, number]

/** The size of the small pieces, and how far beside a sidewalk turf already lies below its top. */
const PIECE = 0.5
const BESIDE = 0.3
/** Turf lies this far below the pavement it meets. */
const UNDER = 0.015
/** Pavement this far over the ground is a sidewalk or a curb, not a street. */
const RAISED = 0.1

export class Turf {
  private readonly strips: { c: Point[]; ys: number[] }[] = []

  constructor(private readonly land: TelloLand) {}

  /** Keeps a strip until all the pavement is down. */
  readonly quad: LawnQuad = (c, ys) => {
    this.strips.push({ c, ys })
  }

  /** Lays every strip through `out`, trimmed to `pavement` (which must hold no turf yet). */
  async lay(pavement: Pick<Floor, 'at'>, out: LawnQuad, pace?: () => Promise<void>): Promise<number> {
    const trimmed: { c: Point[]; ys: number[] }[] = []
    let cut = 0
    for (let s = 0; s < this.strips.length; s++) {
      if (pace && s % 400 === 0) await pace()
      const strip = this.strips[s]
      if (!this.covers(strip, pavement)) {
        trimmed.push(strip)
        continue
      }
      cut++
      this.cut(strip, pavement, trimmed)
    }
    this.strips.length = 0
    for (const { c, ys } of trimmed) out(c, ys)
    return cut
  }

  private covers({ c, ys }: { c: Point[]; ys: number[] }, pavement: Pick<Floor, 'at'>): boolean {
    for (const u of [0.05, 0.35, 0.65, 0.95]) {
      for (const v of [0.05, 0.5, 0.95]) {
        const [x, z, y] = blend(c, ys, u, v)
        const top = pavement.at(x, z)
        if (top !== null && this.land.heightAt(x, z) + y > top - UNDER + 0.004) return true
      }
    }
    return false
  }

  private cut({ c, ys }: { c: Point[]; ys: number[] }, pavement: Pick<Floor, 'at'>, out: { c: Point[]; ys: number[] }[]): void {
    const span = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1])
    const nu = Math.max(1, Math.ceil(Math.max(span(c[0], c[1]), span(c[3], c[2])) / PIECE))
    const nv = Math.max(1, Math.ceil(Math.max(span(c[0], c[3]), span(c[1], c[2])) / PIECE))
    const grid: [number, number, number][] = []
    for (let i = 0; i <= nu; i++) for (let j = 0; j <= nv; j++) {
      const [x, z, y] = blend(c, ys, i / nu, j / nv)
      grid.push([x, z, this.under(x, z, y, pavement)])
    }
    for (let i = 0; i < nu; i++) for (let j = 0; j < nv; j++) {
      const at = [i * (nv + 1) + j, (i + 1) * (nv + 1) + j, (i + 1) * (nv + 1) + j + 1, i * (nv + 1) + j + 1].map((k) => grid[k])
      out.push({ c: at.map((p): Point => [p[0], p[1]]), ys: at.map((p) => p[2]) })
    }
  }

  private under(x: number, z: number, over: number, pavement: Pick<Floor, 'at'>): number {
    const ground = this.land.heightAt(x, z)
    let y = ground + over
    const here = pavement.at(x, z)
    if (here !== null) y = Math.min(y, here - UNDER)
    for (const [dx, dz] of [[BESIDE, 0], [-BESIDE, 0], [0, BESIDE], [0, -BESIDE]]) {
      const top = pavement.at(x + dx, z + dz)
      if (top !== null && top - this.land.heightAt(x + dx, z + dz) > RAISED) y = Math.min(y, top - UNDER)
    }
    return y - ground
  }
}

/** The point at (u, v) of a four-cornered piece, with its height. */
function blend(c: readonly Point[], ys: readonly number[], u: number, v: number): [number, number, number] {
  const w = [(1 - u) * (1 - v), u * (1 - v), u * v, (1 - u) * v]
  let x = 0, z = 0, y = 0
  for (let k = 0; k < 4; k++) {
    x += c[k][0] * w[k]
    z += c[k][1] * w[k]
    y += ys[k] * w[k]
  }
  return [x, z, y]
}
