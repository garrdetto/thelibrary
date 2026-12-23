/**
 * The grass island between Main Street's two legs at the light: one swept curb all round it, painted yellow, and turf brought
 * up level with the curb's top. The turf is laid in small pieces that follow the ground, in the ground's own material.
 */
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { ChunkedBuilders } from '../../foxlake/fp/core/Geo'
import type { Mats } from '../../foxlake/fp/core/Tex'
import { CURB, mainIsland } from '../data/Streets'
import type { TelloLand } from '../region'
import { CURB_SECTION, CURB_TOP } from './Curbs'
import type { Floor } from './Floor'
import { triangulate } from './Poly'
import type { LawnQuad } from './Roads'
import { layerPull } from './Surfaces'
import { sweep, type SweepStation } from './Sweep'

type Point = [number, number]
/** The asphalt's top over the ground, as for every other curb. */
const ROAD = 0.066
/** Turf pieces and curb stations are no longer than this. */
const PIECE = 1.5

/** The ring as evenly spaced stations, closed, each with the direction into the island. */
export function islandStations(ring: readonly number[]): { x: number; z: number; nx: number; nz: number }[] {
  const pts: Point[] = []
  const n = ring.length / 2
  let area = 0
  for (let k = 0; k < n; k++) {
    const j = (k + 1) % n
    const ax = ring[k * 2], az = ring[k * 2 + 1], bx = ring[j * 2], bz = ring[j * 2 + 1]
    area += ax * bz - bx * az
    const len = Math.hypot(bx - ax, bz - az)
    if (len < 0.05) continue
    const steps = Math.ceil(len / PIECE)
    for (let s = 0; s < steps; s++) pts.push([ax + ((bx - ax) * s) / steps, az + ((bz - az) * s) / steps])
  }
  const inward = area > 0 ? 1 : -1
  const out = pts.map(([x, z], i) => {
    const a = pts[(i + pts.length - 1) % pts.length], b = pts[(i + 1) % pts.length]
    const dx = b[0] - a[0], dz = b[1] - a[1], len = Math.hypot(dx, dz) || 1
    return { x, z, nx: (-dz / len) * inward, nz: (dx / len) * inward }
  })
  return [...out, out[0]]
}

export function buildIsland(root: TransformNode, mats: Mats, land: TelloLand, lawn: LawnQuad, floor: Floor): void {
  const around = islandStations(mainIsland())
  if (around.length < 4) return
  const chunks = new ChunkedBuilders(128)
  const paint = mats.textured('tello-island-curb', 'curb', { color: 0xd8b23a, tile: 2.4 })
  paint.zOffset = layerPull(root.getScene(), -8)
  const at = (x: number, z: number, nx: number, nz: number): SweepStation => ({ x, y: land.heightAt(x, z) + ROAD, z: -z, lx: nx, lz: -nz })
  sweep(chunks.get(around[0].x, -around[0].z, paint, { cast: false }), around.map((s) => at(s.x, s.z, s.nx, s.nz)), CURB_SECTION, 1)
  const top = ROAD + CURB
  const inner = around.map((s): Point => [s.x + s.nx * (CURB_TOP - 0.03), s.z + s.nz * (CURB_TOP - 0.03)])
  for (let i = 0; i + 1 < around.length; i++) {
    floor.quad([[around[i].x, around[i].z], [around[i + 1].x, around[i + 1].z], inner[i + 1], inner[i]], [top, top, top, top])
  }
  const turf = (a: Point, b: Point, c: Point): void => {
    const sides = [Math.hypot(a[0] - b[0], a[1] - b[1]), Math.hypot(b[0] - c[0], b[1] - c[1]), Math.hypot(c[0] - a[0], c[1] - a[1])]
    const longest = sides.indexOf(Math.max(...sides))
    if (sides[longest] <= PIECE) {
      lawn([a, b, c, c], [top - 0.012, top - 0.012, top - 0.012, top - 0.012])
      return
    }
    const [p, q, r] = longest === 0 ? [a, b, c] : longest === 1 ? [b, c, a] : [c, a, b]
    const mid: Point = [(p[0] + q[0]) / 2, (p[1] + q[1]) / 2]
    turf(p, mid, r)
    turf(mid, q, r)
  }
  const flat = inner.slice(0, -1).flat()
  const idx = triangulate(flat)
  const point = (i: number): Point => [flat[i * 2], flat[i * 2 + 1]]
  for (let k = 0; k < idx.length; k += 3) turf(point(idx[k]), point(idx[k + 1]), point(idx[k + 2]))
  chunks.flush(root, 'tello-island')
}
