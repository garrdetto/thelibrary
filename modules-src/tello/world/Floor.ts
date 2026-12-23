/**
 * What people stand on and wheels roll on in town: the tops of the pavement, sidewalks, curbs and curbside lawns, which
 * are drawn a few centimetres to a curb's height over the ground they are laid on. The builders hand in each piece as they
 * draw it; `finish` puts it in the physics world and lets `TelloLand.outside` answer with it. Renderer-free.
 */
import type { TelloLand } from '../region'
import type { StaticSink } from './Sink'

/** Triangles are looked up in squares this wide, and go into the physics world in squares of `SOLID`. */
const CELL = 4
const SOLID = 192
const STRIDE = 1 << 16

interface Piece { points: number[]; indices: number[] }

export class Floor {
  /** Nine numbers a triangle: map x, height, map z of each corner. */
  private readonly tris: number[] = []
  private readonly cells = new Map<number, number[]>()
  private readonly solids = new Map<string, Piece>()

  constructor(private readonly land: TelloLand) {}

  get triangles(): number {
    return this.tris.length / 9
  }

  /** A four-cornered piece (map x, z) with the height over the ground at each corner. */
  readonly quad = (c: readonly (readonly [number, number])[], over: readonly number[]): void => {
    this.raised(c, c.map(([x, z], k) => this.land.heightAt(x, z) + over[k]))
  }

  /** A four-cornered piece (map x, z) with the height of each corner. */
  raised(c: readonly (readonly [number, number])[], y: readonly number[]): void {
    const key = `${Math.floor(c[0][0] / SOLID)},${Math.floor(c[0][1] / SOLID)}`
    let solid = this.solids.get(key)
    if (!solid) this.solids.set(key, (solid = { points: [], indices: [] }))
    const v = solid.points.length / 3
    c.forEach(([x, z], k) => solid!.points.push(x, y[k], -z))
    for (const [i, j, k] of [[0, 1, 2], [0, 2, 3]]) {
      const area = (c[j][0] - c[i][0]) * (c[k][1] - c[i][1]) - (c[k][0] - c[i][0]) * (c[j][1] - c[i][1])
      if (Math.abs(area) < 1e-3) continue
      if (area > 0) solid.indices.push(v + i, v + j, v + k)
      else solid.indices.push(v + i, v + k, v + j)
      this.index(c[i], y[i], c[j], y[j], c[k], y[k])
    }
  }

  private index(a: readonly [number, number], ya: number, b: readonly [number, number], yb: number, c: readonly [number, number], yc: number): void {
    const at = this.tris.length
    this.tris.push(a[0], ya, a[1], b[0], yb, b[1], c[0], yc, c[1])
    const x1 = Math.floor(Math.max(a[0], b[0], c[0]) / CELL), z1 = Math.floor(Math.max(a[1], b[1], c[1]) / CELL)
    for (let i = Math.floor(Math.min(a[0], b[0], c[0]) / CELL); i <= x1; i++) {
      for (let j = Math.floor(Math.min(a[1], b[1], c[1]) / CELL); j <= z1; j++) {
        const key = (i + STRIDE / 2) * STRIDE + j + STRIDE / 2
        const list = this.cells.get(key)
        if (list) list.push(at)
        else this.cells.set(key, [at])
      }
    }
  }

  /** The highest piece at a map point, or null where there is none. */
  at(x: number, z: number): number | null {
    const list = this.cells.get((Math.floor(x / CELL) + STRIDE / 2) * STRIDE + Math.floor(z / CELL) + STRIDE / 2)
    if (!list) return null
    const t = this.tris
    let top: number | null = null
    for (const k of list) {
      const ax = t[k], az = t[k + 2], ux = t[k + 3] - ax, uz = t[k + 5] - az, vx = t[k + 6] - ax, vz = t[k + 8] - az
      const det = ux * vz - uz * vx, px = x - ax, pz = z - az
      const u = (px * vz - pz * vx) / det, v = (ux * pz - uz * px) / det
      if (u < -1e-4 || v < -1e-4 || u + v > 1.0001) continue
      const y = t[k + 1] + (t[k + 4] - t[k + 1]) * u + (t[k + 7] - t[k + 1]) * v
      if (top === null || y > top) top = y
    }
    return top
  }

  /** Makes the pieces solid and stands people on them. */
  async finish(sink: StaticSink, pace?: () => Promise<void>): Promise<void> {
    for (const { points, indices } of this.solids.values()) {
      if (indices.length) sink.addGroundMesh(Float32Array.from(points), Uint32Array.from(indices))
      if (pace) await pace()
    }
    this.solids.clear()
    this.land.floor = this
  }
}
