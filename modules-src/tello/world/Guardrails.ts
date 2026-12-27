/**
 * Steel W-beam guardrails where a road runs right beside deep water or a steep drop (`guardrailRuns`), and along the top
 * of Main Street's river wall. The beam is one continuous pressed-steel ribbon per run, riding a level line eased over
 * the road's own grade, so it never steps from post to post: galvanised posts every twelve and a half feet, a block-out
 * between each post and the beam, bolted laps at every other post, amber reflectors, and ends that curl back away from
 * traffic. Solid boxes follow the same line so cars and walkers are held back.
 */
import type { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import { ChunkedBuilders } from '../../foxlake/fp/core/Geo'
import type { Mats } from '../../foxlake/fp/core/Tex'
import { smoothAlong } from '../data/GradeRoads'
import { guardrailRuns, type RailRun } from '../data/RoadFixes'
import type { TelloLand } from '../region'
import { resample } from './Poly'
import { sweep, type SectionPoint, type SweepStation } from './Sweep'
import type { StaticSink } from './Sink'

/** Post spacing, 12 ft 6 in. */
export const POST_SPACING = 3.81
const POST_TOP = 0.735
const POST_FOOT = 0.45
/** The beam's middle over the ground, its height, and how deep its two ribs stand out. */
export const BEAM_CENTRE = 0.55
const BEAM_HEIGHT = 0.312
const BEAM_DEPTH = 0.083
/** The steel's middle stands this far to the road's side of the posts' line. */
const BEAM_OUT = 0.2
const STEP = 0.75
/** The rail's height is eased over this many metres of ground. */
const EASE = 9
const END_CURL = 0.55

/** Points along a run's line every `spacing` metres (flat x, z pairs), including both ends. */
export function postsAlong(pts: number[], spacing: number): number[] {
  const out = [pts[0], pts[1]]
  let carry = 0
  for (let k = 0; k + 3 < pts.length; k += 2) {
    const ax = pts[k], az = pts[k + 1], dx = pts[k + 2] - ax, dz = pts[k + 3] - az
    const len = Math.hypot(dx, dz)
    if (len < 1e-6) continue
    let at = spacing - carry
    while (at <= len) {
      out.push(ax + (dx / len) * at, az + (dz / len) * at)
      at += spacing
    }
    carry = len - (at - spacing)
  }
  const lx = pts[pts.length - 2], lz = pts[pts.length - 1]
  if (Math.hypot(out[out.length - 2] - lx, out[out.length - 1] - lz) > 0.3) out.push(lx, lz)
  return out
}

export interface RailPoint { x: number; z: number; y: number; along: number; nx: number; nz: number }

/** A run's line every `STEP` metres: curved through its points, with the ground's height eased along it and the normal toward the road. */
export function railLine(run: RailRun, heightAt: (x: number, z: number) => number): RailPoint[] {
  const dense = resample(run.pts, STEP)
  const n = dense.length / 2
  const along = [0]
  for (let i = 1; i < n; i++) along.push(along[i - 1] + Math.hypot(dense[i * 2] - dense[i * 2 - 2], dense[i * 2 + 1] - dense[i * 2 - 1]))
  const x = smoothAlong(dense.filter((_v, k) => k % 2 === 0), along, 2)
  const z = smoothAlong(dense.filter((_v, k) => k % 2 === 1), along, 2)
  const raw = x.map((v, i) => heightAt(v, z[i]))
  const y = smoothAlong(smoothAlong(raw, along, EASE), along, EASE / 2)
  return x.map((px, i) => {
    const a = Math.max(0, i - 1), c = Math.min(n - 1, i + 1)
    const dx = x[c] - x[a], dz = z[c] - z[a], len = Math.hypot(dx, dz) || 1
    // The run stands `side` of its road, so the road lies the other way.
    return { x: px, z: z[i], y: y[i], along: along[i], nx: (dz / len) * run.side, nz: (-dx / len) * run.side }
  })
}

function railAt(line: readonly RailPoint[], along: number): RailPoint {
  let i = 0
  while (i + 2 < line.length && line[i + 1].along < along) i++
  const a = line[i], b = line[Math.min(line.length - 1, i + 1)]
  const t = Math.max(0, Math.min(1, (along - a.along) / (b.along - a.along || 1)))
  const mix = (p: number, q: number) => p + (q - p) * t
  return { x: mix(a.x, b.x), z: mix(a.z, b.z), y: mix(a.y, b.y), along, nx: mix(a.nx, b.nx), nz: mix(a.nz, b.nz) }
}

/** The pressed W: two rounded ribs toward the road with a trough between, front and back faces `skin` apart. */
function beamSection(skin: number): SectionPoint[] {
  const half = BEAM_HEIGHT / 2
  const at = (u: number) => (BEAM_DEPTH / 2) * (1 - Math.cos((2 * Math.PI * u) / half))
  const steps = 22
  const face = (offset: number, sign: number) => Array.from({ length: steps + 1 }, (_v, i): SectionPoint => {
    const u = (sign > 0 ? -half + (BEAM_HEIGHT * i) / steps : half - (BEAM_HEIGHT * i) / steps)
    const slope = (BEAM_DEPTH / 2) * Math.sin((2 * Math.PI * u) / half) * ((2 * Math.PI) / half)
    const len = Math.hypot(1, slope)
    return { out: at(u) + offset, up: u, no: sign / len, nu: (-sign * slope) / len }
  })
  return [...face(skin, 1), ...face(0, -1)]
}

export function buildGuardrails(root: TransformNode, mats: Mats, sink: StaticSink, land: TelloLand, runs: readonly RailRun[] = guardrailRuns(land.doc, land)): number {
  const chunks = new ChunkedBuilders(256)
  const steel = mats.textured('tello-guardrail-beam', 'metal', { color: 0xb4babc, gloss: 0.4, metal: 0.55, tile: 1.6, bump: 0.35 })
  const post = mats.textured('tello-guardrail-post', 'metal', { color: 0x969c9e, gloss: 0.3, metal: 0.45, tile: 1.2, bump: 0.35 })
  const block = mats.textured('tello-guardrail-block', 'planks', { color: 0x8c7a62, gloss: 0, tile: 1.4 })
  const bolt = mats.plain('tello-guardrail-bolt', { color: 0x7d8385, gloss: 0.4, metal: 0.5 })
  const amber = mats.plain('tello-guardrail-reflector', { color: 0xf0a020, gloss: 0.5, emissive: 0xf0a020, emissiveIntensity: 0.12 })
  const beam = beamSection(0.004), lap = beamSection(0.011)
  let spans = 0
  for (const run of runs) {
    const line = railLine(run, (x, z) => land.heightAt(x, z))
    const total = line[line.length - 1].along
    if (total < 2) continue
    const first = line[0]
    const steelIn = chunks.get(first.x, -first.z, steel)
    const station = (p: RailPoint): SweepStation => ({ x: p.x + p.nx * BEAM_OUT, y: p.y + BEAM_CENTRE, z: -(p.z + p.nz * BEAM_OUT), lx: p.nx, lz: -p.nz })
    sweep(steelIn, [...curl(line[0], line[1], station).reverse(), ...line.map(station), ...curl(line[line.length - 1], line[line.length - 2], station)], beam, 1)
    const spansHere = Math.max(1, Math.round(total / POST_SPACING))
    const gap = total / spansHere
    for (let i = 0; i <= spansHere; i++) {
      const p = railAt(line, i * gap)
      const yaw = Math.atan2(p.nx, -p.nz)
      const ground = Math.min(p.y, land.heightAt(p.x, p.z))
      // An I-section post: two flanges and the web between them, then the block that holds the beam clear of it.
      const steelPost = chunks.get(p.x, -p.z, post)
      const top = p.y + POST_TOP, foot = ground - POST_FOOT, hy = (top - foot) / 2, cy = (top + foot) / 2
      const put = (b: typeof steelPost, out: number, y: number, hx: number, h: number, hz: number) => b.orientedBox(p.x + p.nx * out, y, -(p.z + p.nz * out), hx, h, hz, yaw)
      for (const s of [-1, 1]) put(steelPost, s * 0.072 - 0.075, cy, 0.05, hy, 0.004)
      put(steelPost, -0.075, cy, 0.003, hy, 0.07)
      put(chunks.get(p.x, -p.z, block), (BEAM_OUT + 0.001) / 2, p.y + BEAM_CENTRE, 0.075, 0.178, (BEAM_OUT - 0.001) / 2)
      if (i % 2 === 0 && i > 0 && i < spansHere) {
        const near: SweepStation[] = [-0.16, 0, 0.16].map((d) => station(railAt(line, i * gap + d)))
        sweep(chunks.get(p.x, -p.z, steel), near, lap, 1)
        const bolts = chunks.get(p.x, -p.z, bolt)
        for (const d of [-0.11, 0.11]) {
          const q = railAt(line, i * gap + d)
          for (const u of [-0.118, -0.04, 0.04, 0.118]) {
            const out = BEAM_OUT + 0.012 + (BEAM_DEPTH / 2) * (1 - Math.cos((2 * Math.PI * u) / (BEAM_HEIGHT / 2)))
            bolts.orientedBox(q.x + q.nx * out, q.y + BEAM_CENTRE + u, -(q.z + q.nz * out), 0.013, 0.013, 0.009, yaw)
          }
        }
      }
      if (i % 4 === 1) put(chunks.get(p.x, -p.z, amber), 0.05, p.y + POST_TOP + 0.045, 0.04, 0.045, 0.006)
      if (i === spansHere) break
      const q = railAt(line, (i + 1) * gap)
      const len = Math.hypot(q.x - p.x, q.z - p.z)
      const y = (p.y + q.y) / 2
      sink.addStaticBox({ cx: (p.x + q.x) / 2 + p.nx * 0.12, cy: y + BEAM_CENTRE - 0.1, cz: -((p.z + q.z) / 2 + p.nz * 0.12), hx: len / 2 + 0.05, hy: 0.45, hz: 0.16, rotY: Math.atan2(q.z - p.z, q.x - p.x) })
      spans++
    }
  }
  chunks.flush(root, 'tello-guardrails')
  return spans
}

/** The beam's end, curled back away from the road so no edge faces traffic. */
function curl(end: RailPoint, before: RailPoint, station: (p: RailPoint) => SweepStation): SweepStation[] {
  const dx = end.x - before.x, dz = end.z - before.z, len = Math.hypot(dx, dz) || 1
  const tx = dx / len, tz = dz / len
  const r = END_CURL / 2
  const out: SweepStation[] = []
  const base = station(end)
  const cx = base.x - end.nx * r, cz = -base.z - end.nz * r
  for (let i = 1; i <= 12; i++) {
    const a = (i / 12) * Math.PI
    const nx = end.nx * Math.cos(a) + tx * Math.sin(a), nz = end.nz * Math.cos(a) + tz * Math.sin(a)
    out.push({ x: cx + nx * r, y: base.y, z: -(cz + nz * r), lx: nx, lz: -nz })
  }
  return out
}
