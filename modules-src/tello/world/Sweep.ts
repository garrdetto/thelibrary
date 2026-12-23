/**
 * One cross-section carried along a line: curbs, gutters and guardrail beams as single smooth pieces instead of rows of
 * boxes. Coordinates are the town frame's (map x, height, -map z).
 */
import type { MeshBuilder } from '../../foxlake/fp/core/Geo'

/** A point the section passes through: `lx`, `lz` is the unit direction the section's `out` runs in there; `k` scales its height. */
export interface SweepStation { x: number; y: number; z: number; lx: number; lz: number; k?: number }
/** A corner of the section: metres out and up from the line, with its normal in the same axes. */
export interface SectionPoint { out: number; up: number; no: number; nu: number }

/** A section from corners alone: each side is lit flat, and corners listed in `soft` share one normal. */
export function sectionOf(points: readonly (readonly [number, number])[], soft: ReadonlySet<number> = new Set()): SectionPoint[] {
  const sides = points.slice(1).map((p, i) => {
    const dx = p[0] - points[i][0], dy = p[1] - points[i][1], len = Math.hypot(dx, dy) || 1
    return [-dy / len, dx / len]
  })
  const out: SectionPoint[] = []
  points.forEach(([o, u], i) => {
    const before = sides[i - 1], after = sides[i]
    if (before && after && soft.has(i)) {
      const no = before[0] + after[0], nu = before[1] + after[1], len = Math.hypot(no, nu) || 1
      out.push({ out: o, up: u, no: no / len, nu: nu / len })
      return
    }
    if (before) out.push({ out: o, up: u, no: before[0], nu: before[1] })
    if (after) out.push({ out: o, up: u, no: after[0], nu: after[1] })
  })
  return out
}

/** Sweeps `section` along `path`; texture coordinates are metres along and round it times `uv`. */
export function sweep(b: MeshBuilder, path: readonly SweepStation[], section: readonly SectionPoint[], uv = 1): void {
  if (path.length < 2) return
  const n = section.length
  const base = b.vertexCount
  let along = 0
  path.forEach((p, i) => {
    if (i > 0) along += Math.hypot(p.x - path[i - 1].x, p.y - path[i - 1].y, p.z - path[i - 1].z)
    const k = p.k ?? 1
    let round = 0
    section.forEach((s, j) => {
      if (j > 0) round += Math.hypot(s.out - section[j - 1].out, s.up - section[j - 1].up)
      b.vertex(p.x + p.lx * s.out, p.y + s.up * k, p.z + p.lz * s.out, p.lx * s.no, s.nu, p.lz * s.no, along * uv, round * uv)
    })
  })
  for (let i = 0; i + 1 < path.length; i++) {
    const a = path[i], c = path[i + 1]
    const tx = c.x - a.x, tz = c.z - a.z
    // `out` lies to the left or the right of travel, and a section may run either way round: wind each quad to face its normal.
    const right = tx * a.lz - tz * a.lx > 0
    for (let j = 0; j + 1 < n; j++) {
      const dOut = section[j + 1].out - section[j].out, dUp = section[j + 1].up - section[j].up
      if (Math.hypot(dOut, dUp) < 1e-6) continue
      const flip = right === (dOut * (section[j].nu + section[j + 1].nu) - dUp * (section[j].no + section[j + 1].no) > 0)
      const p = base + i * n + j, q = p + 1, r = p + n + 1, s = p + n
      if (flip) b.idx.push(p, q, r, p, r, s)
      else b.idx.push(p, s, r, p, r, q)
    }
  }
}
