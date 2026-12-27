/**
 * Parking lots are graded like real ones (renderer-free, made at load before the roads are graded, which then meet them):
 * the ground under each lot is one even slope, the plane that best fits the survey there, no steeper than cars park on,
 * and eases back into the survey's ground around it. The asphalt then lies on the ground everywhere, instead of a level
 * slab that floats at one end and is buried at the other.
 */
import type { MapDoc, MapGrids } from './MapData'
import { pointInRing } from '../world/Poly'

/** The steepest a lot lies, rise over run. */
export const LOT_SLOPE = 0.06
/** The ground is the lot's this far past its edge (a grid cell's reach), then eases back over `EASE`, metres. */
const MARGIN = 3
const EASE = 7
/** The most a grid node is raised or lowered. */
const MAX_CHANGE = 2.5

function edgeDistance(ring: readonly number[], x: number, z: number): number {
  let best = Infinity
  for (let k = 0, n = ring.length; k < n; k += 2) {
    const ax = ring[k], az = ring[k + 1], dx = ring[(k + 2) % n] - ax, dz = ring[(k + 3) % n] - az
    const t = Math.max(0, Math.min(1, ((x - ax) * dx + (z - az) * dz) / (dx * dx + dz * dz || 1)))
    best = Math.min(best, Math.hypot(x - ax - dx * t, z - az - dz * t))
  }
  return best
}

/** The plane y = c + a·x + b·z nearest to `points` (x, z, y), as steep as `LOT_SLOPE` at most. */
export function lotPlane(points: readonly (readonly [number, number, number])[]): (x: number, z: number) => number {
  const n = points.length
  const mean = [0, 1, 2].map((k) => points.reduce((s, p) => s + p[k], 0) / n)
  let xx = 0, zz = 0, xz = 0, xy = 0, zy = 0
  for (const p of points) {
    const x = p[0] - mean[0], z = p[1] - mean[1], y = p[2] - mean[2]
    xx += x * x
    zz += z * z
    xz += x * z
    xy += x * y
    zy += z * y
  }
  const det = xx * zz - xz * xz
  let a = 0, b = 0
  if (det > 1e-3 * xx * zz) {
    a = (xy * zz - zy * xz) / det
    b = (zy * xx - xy * xz) / det
    const k = Math.min(1, LOT_SLOPE / (Math.hypot(a, b) || 1))
    a *= k
    b *= k
  }
  return (x, z) => mean[2] + a * (x - mean[0]) + b * (z - mean[1])
}

export function gradeLots(doc: MapDoc, grids: MapGrids): number {
  const f = doc.frame, side = grids.side, ground = grids.ground
  let moved = 0
  for (const lot of doc.lots) {
    const ring = lot.p
    let x0 = Infinity, z0 = Infinity, x1 = -Infinity, z1 = -Infinity
    for (let k = 0; k < ring.length; k += 2) {
      x0 = Math.min(x0, ring[k])
      x1 = Math.max(x1, ring[k])
      z0 = Math.min(z0, ring[k + 1])
      z1 = Math.max(z1, ring[k + 1])
    }
    const reach = MARGIN + EASE
    const i0 = Math.max(0, Math.floor((x0 - reach - f.x0) / f.cell)), i1 = Math.min(side - 1, Math.ceil((x1 + reach - f.x0) / f.cell))
    const j0 = Math.max(0, Math.floor((z0 - reach - f.z0) / f.cell)), j1 = Math.min(side - 1, Math.ceil((z1 + reach - f.z0) / f.cell))
    const nodes: { k: number; x: number; z: number; out: number }[] = []
    for (let j = j0; j <= j1; j++) {
      for (let i = i0; i <= i1; i++) {
        const x = f.x0 + i * f.cell, z = f.z0 + j * f.cell, k = j * side + i
        if (grids.water[k] > ground[k]) continue
        const out = pointInRing(ring, x, z) ? 0 : edgeDistance(ring, x, z)
        if (out <= reach) nodes.push({ k, x, z, out })
      }
    }
    const under = nodes.filter((v) => v.out < f.cell / 2)
    if (under.length < 3) continue
    const plane = lotPlane(under.map((v) => [v.x, v.z, ground[v.k] / 100] as const))
    for (const { k, x, z, out } of nodes) {
      const t = Math.min(1, Math.max(0, (out - MARGIN) / EASE)), w = 1 - t * t * (3 - 2 * t)
      const old = ground[k] / 100
      const change = Math.max(-MAX_CHANGE, Math.min(MAX_CHANGE, plane(x, z) - old)) * w
      const next = Math.max(0, Math.round((old + change) * 100))
      if (next === ground[k]) continue
      ground[k] = next
      moved++
    }
  }
  return moved
}
