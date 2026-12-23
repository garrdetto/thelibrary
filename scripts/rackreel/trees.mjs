/**
 * Grows the lake country's trees and ground plants and writes them as `.rrm` models: a balsam fir in three shapes, sugar maple and red oak
 * in two each, paper birch in two, bracken and meadow grass. Hardwood limbs grow toward points of light scattered through the crown's
 * outline (space colonization), so they fork and reach the way real ones do, and every limb is as thick as the twigs it feeds. Leaves are
 * the cards rendered by `plant_cards.py` (atlas layout in `plants.mjs`); their normals follow the crown so it shades as one volume.
 * Each tree has a close, a middle (`-mid`) and a far (`-lo`) model grown from the same skeleton.
 *
 *   node scripts/rackreel/trees.mjs
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Part, writeRrm } from './rrm.mjs'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '../../public/modules/rackreel/models')
const TAU = Math.PI * 2

function rng(seed) {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = Math.imul(a ^ (a >>> 15), a | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}
const add = (a, b, k = 1) => [a[0] + b[0] * k, a[1] + b[1] * k, a[2] + b[2] * k]
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]]
const len = (a) => Math.hypot(...a)
const unit = (a) => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l] }
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]]
const lerp = (a, b, t) => a + (b - a) * t
const mix3 = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const turnAbout = (v, axis, angle) => {
  const c = Math.cos(angle), s = Math.sin(angle), d = (1 - c) * (v[0] * axis[0] + v[1] * axis[1] + v[2] * axis[2]), x = cross(axis, v)
  return [v[0] * c + x[0] * s + axis[0] * d, v[1] * c + x[1] * s + axis[1] * d, v[2] * c + x[2] * s + axis[2] * d]
}

/** A bark-wrapped tube through `points`; the bark repeats a whole number of times round it and by the metre along it. */
function tube(part, points, radii, sides, { span = 1.1, flare = 0, start = 0, shade = () => 1 } = {}) {
  let ref = Math.abs(unit(sub(points[1], points[0]))[1]) > 0.9 ? [1, 0, 0] : [0, 1, 0]
  const around = Math.max(1, Math.round((radii[0] * TAU) / span))
  let along = start
  let last = -1
  for (let k = 0; k < points.length; k++) {
    const d = unit(sub(points[Math.min(k + 1, points.length - 1)], points[Math.max(k - 1, 0)]))
    const x = unit(cross(ref, d))
    ref = cross(d, x)
    if (k) along += len(sub(points[k], points[k - 1])) / span
    const first = part.vertices
    for (let j = 0; j <= sides; j++) {
      const a = (j / sides) * TAU
      const out = add(mix3([0, 0, 0], x, Math.cos(a)), ref, Math.sin(a))
      const buttress = flare && k < 3 ? 1 + flare * [1, 0.42, 0.12][k] * (0.75 + 0.5 * Math.max(0, Math.cos(a * 4 + 0.7))) : 1
      part.vertex(add(points[k], out, radii[k] * buttress), out, shade(points[k], k), [(j / sides) * around, -along])
    }
    if (last >= 0) for (let j = 0; j < sides; j++) {
      part.tri(last + j, first + j, last + j + 1)
      part.tri(last + j + 1, first + j, first + j + 1)
    }
    last = first
  }
}

/** A leaf card whose stem starts at `at` and runs along `dir`, bent downward by `droop`, facing `face`. `cell` 0..3 picks the view. */
function card(part, at, dir, face, length, cell, { droop = 0, segments = 2, wide = 1, normal, shade, flip = false }) {
  const along = unit(dir)
  const side = unit(cross(along, face))
  const u0 = (cell % 2) * 0.5, v0 = Math.floor(cell / 2) * 0.5
  let last = -1
  for (let s = 0; s <= segments; s++) {
    const t = s / segments
    const mid = add(add(at, along, length * t), [0, -1, 0], droop * length * t * t)
    const first = part.vertices
    for (const j of [-1, 1]) {
      const p = add(mid, side, (j * length * wide) / 2)
      part.vertex(p, normal(p, face), shade(p, t), [u0 + 0.5 * ((flip ? -j : j) * 0.5 + 0.5), v0 + 0.5 * (1 - t)])
    }
    if (last >= 0) { part.tri(last, first, last + 1); part.tri(last + 1, first, first + 1) }
    last = first
  }
}

const DETAIL = ['', '-mid', '-lo']
const report = []
function save(name, parts) {
  const bytes = writeRrm(join(OUT, `${name}.rrm`), parts)
  report.push(`${name.padEnd(18)} ${parts.map((p) => `${p.name} ${p.i.length / 3}`).join(', ')} triangles, ${(bytes / 1024).toFixed(0)} KB`)
}

function fir(name, seed, { height, spread, bare }) {
  for (let level = 0; level < 3; level++) {
    const r = rng(seed)
    const trunk = new Part('trunk', { material: 'bark' })
    const crown = new Part('crown', { material: 'leaves' })
    const lean = [r() * 0.5 - 0.25, r() * 0.5 - 0.25]
    const stem = (y) => { const t = y / height; return [lean[0] * t * t + 0.05 * Math.sin(y * 0.9 + seed), y, lean[1] * t * t + 0.05 * Math.cos(y * 0.7 + seed)] }
    const thick = height * 0.0165
    const girth = (y) => Math.max(0.012, thick * (1 - y / height) ** 0.85)
    const rings = [16, 8, 4][level]
    const heights = [-0.4, 0, 0.35, ...Array.from({ length: rings }, (_, k) => 0.35 + ((height - 0.35) * (k + 1)) / rings)]
    tube(trunk, heights.map((y) => stem(y)), heights.map((y) => girth(Math.max(0, y))), [12, 8, 5][level], { flare: 0.32, shade: (p) => lerp(0.62, 1, Math.min(1, Math.max(0, p[1]) / 1.2)) * lerp(1, 0.6, Math.min(1, p[1] / (height * 0.4))) })
    const reachAt = (y) => { const t = (y - bare) / (height - bare); return spread * (1 - t) ** 0.82 * Math.min(1, 0.72 + t * 2.2) + 0.16 }
    const normal = (p, face) => { const s = stem(p[1]); return mix3(unit([p[0] - s[0], 0.42 * spread * 0.5, p[2] - s[2]]), face, 0.22) }
    const shade = (p) => { const s = stem(p[1]); const k = Math.hypot(p[0] - s[0], p[2] - s[2]) / reachAt(Math.max(bare, Math.min(height, p[1] + 0.2))); return lerp(0.42, 1.0, Math.min(1, k) ** 0.8) * lerp(0.82, 1, p[1] / height) }
    let y = bare, w = 0
    const gap = [0.4, 0.56, 1.05][level]
    while (y < height - 0.35) {
      const reach = reachAt(y)
      const t = (y - bare) / (height - bare)
      const count = level === 2 ? 4 : t > 0.88 ? 4 : 5
      for (let k = 0; k < count; k++) {
        const a = ((k + (w % 2) * 0.5) / count) * TAU + (r() - 0.5) * 0.6 + w * 0.37
        const L = reach * (0.62 + r() ** 1.4 * 0.62)
        const rise = lerp(-0.2, 0.66, t ** 1.4) + (r() - 0.5) * 0.24
        const dir = unit([Math.cos(a), rise, Math.sin(a)])
        const base = add(stem(y + (r() - 0.5) * gap * 0.8), dir, girth(y) * 0.5)
        const flat = unit(cross(cross(dir, [0, 1, 0]), dir))
        const roll = (r() - 0.5) * 0.7
        const face = turnAbout(flat, dir, roll)
        const o = { droop: lerp(0.16, 0.02, t), normal, shade, flip: r() > 0.5 }
        const cell = Math.floor(r() * 4)
        card(crown, base, dir, face, L * 1.08, cell, { ...o, segments: level === 0 ? 3 : level === 1 ? 2 : 1, wide: level === 2 ? 1.35 : 1.02 })
        if (level === 0 || (level === 1 && k % 2 === 0) || level === 2) card(crown, base, dir, turnAbout(face, dir, 1.15 + r() * 0.6), L, (cell + 1) % 4, { ...o, segments: level === 0 ? 2 : 1, wide: 0.8 })
        if (level === 0 && L > 1.15) for (const s of [-1, 1]) {
          const out = turnAbout(dir, face, s * (0.55 + r() * 0.3))
          card(crown, add(add(base, dir, L * (0.3 + r() * 0.14)), [0, -1, 0], o.droop * L * 0.12), out, turnAbout(face, out, (r() - 0.5) * 0.8), L * 0.6, Math.floor(r() * 4), { ...o, segments: 1, wide: 1 })
        }
      }
      y += gap * (0.6 + r() * 0.8) * lerp(1.15, 0.66, t)
      w++
    }
    for (let k = 0; k < (level === 2 ? 2 : 3); k++) {
      const a = (k / 3) * Math.PI + 0.3
      card(crown, stem(height - 1.15), [0, 1, 0], [Math.cos(a), 0, Math.sin(a)], 1.35, k, { normal, shade: () => 1, segments: 1, wide: 0.62 })
    }
    if (bare > 1.3 && level < 2) for (let k = 0; k < 9; k++) {
      const a = r() * TAU, at = 0.9 + r() * (bare - 0.8), L = 0.35 + r() * 0.8
      const dir = [Math.cos(a), -0.12 + r() * 0.2, Math.sin(a)]
      tube(trunk, [stem(at), add(stem(at), dir, L * 0.55), add(add(stem(at), dir, L), [0, -0.1, 0])], [0.018, 0.011, 0.004], 4, { shade: () => 0.6 })
    }
    save(name + DETAIL[level], [trunk, crown])
  }
}

/** Grows a skeleton of nodes `{p, parent}` toward `lights`. */
function grow(r, { fork, lean, crown, points, step }) {
  const nodes = []
  let at = [0, -0.4, 0]
  for (let y = -0.4; y < fork; y += step) {
    const t = Math.max(0, y) / fork
    nodes.push({ p: [lean[0] * t * t + 0.05 * Math.sin(y * 1.3), y, lean[1] * t * t + 0.05 * Math.cos(y * 1.1)], parent: nodes.length - 1 })
    at = nodes.at(-1).p
  }
  const lights = []
  while (lights.length < points) {
    const v = [r() * 2 - 1, r() * 2 - 1, r() * 2 - 1]
    const l = len(v)
    if (l > 1 || l < 0.34 + r() * 0.3) continue
    const low = v[1] < 0 ? 0.82 : 1
    lights.push([crown.at[0] + v[0] * crown.r[0] * low, crown.at[1] + v[1] * crown.r[1], crown.at[2] + v[2] * crown.r[2] * low])
  }
  const alive = new Set(lights.keys())
  for (let round = 0; round < 90 && alive.size; round++) {
    const pull = new Map()
    for (const k of alive) {
      let best = -1, near = 5.5
      for (let n = 0; n < nodes.length; n++) { const d = len(sub(lights[k], nodes[n].p)); if (d < near) { near = d; best = n } }
      if (best < 0) continue
      const d = unit(sub(lights[k], nodes[best].p))
      pull.set(best, add(pull.get(best) ?? [0, 0, 0], d))
    }
    if (!pull.size) break
    for (const [n, d] of pull) {
      const from = nodes[n].p
      const was = nodes[n].parent >= 0 ? unit(sub(from, nodes[nodes[n].parent].p)) : [0, 1, 0]
      const dir = unit(add(add(add(unit(d), was, 0.55), [0, 0.1, 0]), [r() - 0.5, r() - 0.5, r() - 0.5], 0.35))
      const p = add(from, dir, step)
      if (nodes.some((o) => len(sub(o.p, p)) < step * 0.45)) { if (pull.size === 1) alive.clear(); continue }
      nodes.push({ p, parent: n })
    }
    for (const k of alive) if (nodes.some((o) => len(sub(o.p, lights[k])) < step * 1.5)) alive.delete(k)
  }
  return nodes
}

function hardwood(name, seed, spec) {
  const skeleton = grow(rng(seed), { step: 0.42, points: 430, ...spec })
  const kids = skeleton.map(() => [])
  skeleton.forEach((n, k) => { if (n.parent >= 0) kids[n.parent].push(k) })
  const area = new Float64Array(skeleton.length)
  for (let k = skeleton.length - 1; k >= 0; k--) {
    if (!kids[k].length) area[k] = spec.twig ** 2.35
    if (skeleton[k].parent >= 0) area[skeleton[k].parent] += area[k]
  }
  const radius = (k) => { const g = area[k] ** (1 / 2.35); const y = Math.max(0, skeleton[k].p[1]); return y < spec.fork ? Math.max(g, spec.girth * lerp(1.12, 0.9, y / spec.fork)) : Math.min(g, spec.girth * 0.8) }
  const mid = spec.crown.at
  const outness = (p) => len([(p[0] - mid[0]) / spec.crown.r[0], (p[1] - mid[1]) / spec.crown.r[1], (p[2] - mid[2]) / spec.crown.r[2]])
  for (let level = 0; level < 3; level++) {
    const r = rng(seed + 99)
    const trunk = new Part('trunk', { material: 'bark' })
    const crown = new Part('crown', { material: 'leaves' })
    const thinnest = [0.011, 0.03, 0.075][level]
    const chain = (first, from) => {
      const run = from >= 0 ? [from, first] : [first]
      let at = first
      for (;;) {
        const next = kids[at].slice().sort((a, b) => area[b] - area[a])
        for (const other of next.slice(1)) if (radius(other) > thinnest) chain(other, at)
        if (!next.length || radius(next[0]) < thinnest) break
        at = next[0]
        run.push(at)
      }
      if (run.length < 2) return
      const big = radius(run[Math.min(1, run.length - 1)])
      const skip = [big > 0.08 ? 1 : 2, big > 0.1 ? 2 : 3, 4][level]
      const kept = run.filter((_, k) => k === 0 || k === run.length - 1 || k % skip === 0 || (from < 0 && k < 3))
      const sides = big > 0.15 ? [12, 8, 5][level] : big > 0.06 ? [7, 5, 3][level] : big > 0.025 ? 4 : 3
      const own = radius(run[from >= 0 ? 1 : 0])
      tube(trunk, kept.map((k) => skeleton[k].p), kept.map((k, i) => (i === 0 && from >= 0 ? own : radius(k))), sides, { flare: from < 0 ? 0.42 : 0, span: spec.span ?? 1.1, shade: (p) => lerp(0.66, 1, Math.min(1, Math.max(0, p[1]) / 1.1)) * lerp(1, 0.68, Math.min(1, Math.max(0, p[1] - spec.fork) / 3)) })
    }
    chain(0, -1)
    const normal = (p, face) => mix3(unit([(p[0] - mid[0]) / spec.crown.r[0], (p[1] - mid[1]) / spec.crown.r[1] + 0.25, (p[2] - mid[2]) / spec.crown.r[2]]), face, 0.2)
    const shade = (p) => lerp(0.4, 1.02, Math.min(1, Math.max(0, outness(p) - 0.22) / 0.75)) * lerp(0.84, 1, Math.min(1, Math.max(0, (p[1] - mid[1]) / spec.crown.r[1] + 1) / 1.4))
    const spots = []
    skeleton.forEach((n, k) => { if (n.p[1] > spec.fork * 0.8 && radius(k) < spec.twig * 2.4) spots.push(k) })
    const every = [0.62, 1.5, 5][level]
    const scale = [1, 1.36, 2.35][level] * spec.leaf
    let owed = r() * every
    for (const k of spots) {
      owed += (kids[k].length ? 0.7 : 1.7)
      while (owed >= every) {
        owed -= every
        const p = skeleton[k].p
        const was = unit(sub(p, skeleton[Math.max(0, skeleton[k].parent)].p))
        const out = unit([p[0] - mid[0], (p[1] - mid[1]) * 0.6, p[2] - mid[2]])
        const dir = unit(add(add(add(was, out, 0.8), [r() - 0.5, r() - 0.5, r() - 0.5], 1.3), [0, spec.hang ?? 0, 0]))
        const face = unit(add(add(cross(dir, [r() - 0.5, r() - 0.5, r() - 0.5]), [0, 0.35, 0]), out, 0.3))
        const flat = unit(sub(face, mix3([0, 0, 0], dir, face[0] * dir[0] + face[1] * dir[1] + face[2] * dir[2])))
        const L = scale * (0.8 + r() * 0.45)
        card(crown, add(p, dir, -0.12 * L), dir, flat, L, Math.floor(r() * 4), { droop: spec.droop ?? 0.12, segments: level === 0 ? 2 : 1, normal, shade, flip: r() > 0.5 })
      }
    }
    save(name + DETAIL[level], [trunk, crown])
  }
}

function bracken() {
  const r = rng(77)
  const part = new Part('fronds', { material: 'leaves' })
  for (let k = 0; k < 7; k++) {
    const a = (k / 7) * TAU + r() * 0.6
    const L = 0.62 + r() * 0.34
    const dir = unit([Math.cos(a), 1.25 + r() * 0.7, Math.sin(a)])
    const face = unit(cross(cross(dir, [0, 1, 0]), dir))
    card(part, [Math.cos(a) * 0.04, -0.03, Math.sin(a) * 0.04], dir, face, L, Math.floor(r() * 4), { droop: 0.46, segments: 4, wide: 1, flip: r() > 0.5, normal: (p) => unit([p[0] * 0.8, 0.8, p[2] * 0.8]), shade: (_, t) => lerp(0.5, 1, t) })
  }
  save('bracken', [part])
}

/**
 * One meadow clump: arching blades a few millimetres wide, straw at the foot and tips, and two thin seed stalks. Tallest first when drawn
 * (`orderBlades`), so far chunks draw only the blades that show. Real geometry, not cards: a card field is dozens of clear layers deep.
 */
function turf() {
  const r = rng(31)
  const part = new Part('blades', { uv: false })
  const green = [0.36, 0.41, 0.2], straw = [0.66, 0.58, 0.36], foot = [0.24, 0.22, 0.13]
  const blade = (base, yaw, height, lean, width, dry, twist) => {
    const out = [Math.cos(yaw), 0, Math.sin(yaw)], side = [-Math.sin(yaw + twist), 0, Math.cos(yaw + twist)]
    const steps = [0, 0.42, 0.78, 1]
    const ids = steps.map((s) => {
      const p = [base[0] + out[0] * lean * s * s, height * (s - 0.22 * lean * s * s), base[2] + out[2] * lean * s * s]
      const c = mix3(foot, mix3(green, straw, Math.min(1, dry + s * s * 0.45)), Math.min(1, s * 2.1 + 0.1))
      const n = [out[0] * -0.35, 1, out[2] * -0.35]
      const w = width * (1 - s ** 2.4)
      return s === 1 ? [part.vertex(p, n, c)] : [part.vertex(add(p, side, -w), n, c), part.vertex(add(p, side, w), n, mix3(c, [0, 0, 0], 0.1))]
    })
    for (let k = 0; k < 2; k++) { part.tri(ids[k][0], ids[k + 1][0], ids[k][1]); part.tri(ids[k][1], ids[k + 1][0], ids[k + 1][1]) }
    part.tri(ids[2][0], ids[3][0], ids[2][1])
  }
  for (let b = 0; b < 30; b++) {
    const a = b * 2.39996, d = Math.sqrt(r()) * 0.15
    blade([Math.cos(a) * d, 0, Math.sin(a) * d], a + r() - 0.5, 0.17 + r() ** 1.5 * 0.37, 0.05 + r() * 0.24, 0.0026 + r() * 0.0022, r() ** 1.6 * 0.95, (r() - 0.5) * 1.2)
  }
  for (let b = 0; b < 2; b++) {
    const a = r() * TAU
    blade([Math.cos(a) * 0.05, 0, Math.sin(a) * 0.05], a, 0.56 + r() * 0.1, 0.12, 0.0018, 1, 0)
  }
  save('turf', [part])
}

const only = new Set(process.argv.slice(2))
const wants = (name) => !only.size || only.has(name)
if (wants('fir')) {
  fir('fir-a', 11, { height: 17, spread: 3.3, bare: 1.3 })
  fir('fir-b', 23, { height: 14, spread: 3.35, bare: 0.7 })
  fir('fir-c', 37, { height: 18.5, spread: 2.9, bare: 3.1 })
}
if (wants('maple')) {
  hardwood('maple-a', 5, { fork: 3.1, lean: [0.25, 0.1], girth: 0.25, twig: 0.014, leaf: 1.18, crown: { at: [0.2, 8.4, 0.1], r: [4.2, 5.0, 4.2] } })
  hardwood('maple-b', 8, { fork: 4.2, lean: [-0.3, 0.2], girth: 0.22, twig: 0.013, leaf: 1.18, crown: { at: [-0.3, 9.6, 0.2], r: [3.5, 5.3, 3.6] } })
}
if (wants('oak')) {
  hardwood('oak-a', 14, { fork: 3.4, lean: [0.2, -0.3], girth: 0.33, twig: 0.016, leaf: 1.3, crown: { at: [0.1, 8.3, -0.2], r: [5.0, 4.7, 4.8] } })
  hardwood('oak-b', 19, { fork: 4.6, lean: [-0.2, -0.2], girth: 0.29, twig: 0.015, leaf: 1.3, crown: { at: [-0.2, 9.7, -0.2], r: [4.2, 5.2, 4.4] } })
}
if (wants('birch')) {
  hardwood('birch-a', 3, { fork: 4.0, lean: [0.5, 0.3], girth: 0.145, twig: 0.01, leaf: 1.0, hang: -0.35, droop: 0.24, points: 330, crown: { at: [0.5, 8.9, 0.3], r: [2.5, 4.8, 2.6] } })
  hardwood('birch-b', 27, { fork: 3.3, lean: [-0.4, 0.4], girth: 0.13, twig: 0.01, leaf: 1.0, hang: -0.35, droop: 0.24, points: 300, crown: { at: [-0.4, 7.9, 0.4], r: [2.4, 4.4, 2.3] } })
}
if (wants('plants')) { bracken(); turf() }
console.log(report.join('\n'))
