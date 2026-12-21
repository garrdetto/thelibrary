/**
 * Generates Take Flight's tileable surface textures into public/modules/takeflight/textures/:
 *   terrain-albedo.webp / terrain-normal.webp  8 layers stacked vertically (pasture, crop rows, ploughed soil, forest canopy,
 *                                              rock, snow, beach sand, meadow)
 *   urban-albedo.webp / urban-normal.webp      8 layers (asphalt, concrete slabs, shingles, roof gravel, brick, siding,
 *                                              concrete panels, corrugated metal)
 *   water-normal.webp                          one layer of wind waves
 * Every layer wraps seamlessly (periodic noise). Albedo is sRGB; the normal sets hold tangent-space normal x and y in R and G
 * (0.5 = flat) and height in B. Deterministic: the same seed always gives the same pixels.
 *
 *   node modules-src/takeflight/tools/textures/generate.mjs [size]
 */
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const here = dirname(fileURLToPath(import.meta.url))
const out = join(here, '../../../../public/modules/takeflight/textures')
const S = Number(process.argv[2] ?? 1024)

function hash(x, y, s) {
  let h = Math.imul(x | 0, 0x27d4eb2d) ^ Math.imul(y | 0, 0x165667b1) ^ Math.imul(s | 0, 0x9e3779b9)
  h = Math.imul(h ^ (h >>> 15), 0x85ebca6b)
  h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296
}
const mod = (a, p) => ((a % p) + p) % p
const fade = (t) => t * t * t * (t * (t * 6 - 15) + 10)
const lerp = (a, b, t) => a + (b - a) * t
const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v)
const smooth = (a, b, v) => {
  const t = clamp((v - a) / (b - a))
  return t * t * (3 - 2 * t)
}
const frac = (v) => v - Math.floor(v)

function grad(ix, iy, p, s, fx, fy) {
  const a = hash(mod(ix, p), mod(iy, p), s) * Math.PI * 2
  return Math.cos(a) * fx + Math.sin(a) * fy
}

/** Periodic gradient noise, about -1..1, lattice period p. */
function gnoise(x, y, p, s) {
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  const fx = x - ix
  const fy = y - iy
  const u = fade(fx)
  const v = fade(fy)
  const a = grad(ix, iy, p, s, fx, fy)
  const b = grad(ix + 1, iy, p, s, fx - 1, fy)
  const c = grad(ix, iy + 1, p, s, fx, fy - 1)
  const d = grad(ix + 1, iy + 1, p, s, fx - 1, fy - 1)
  return lerp(lerp(a, b, u), lerp(c, d, u), v) * 1.5
}

/** Periodic fBm over the unit square (u, v in 0..1), `period` cells across at the first octave. */
function fbm(u, v, period, octaves, s, gain = 0.5) {
  let sum = 0
  let amp = 1
  let norm = 0
  let p = period
  for (let o = 0; o < octaves; o++) {
    sum += amp * gnoise(u * p, v * p, p, s + o * 131)
    norm += amp
    amp *= gain
    p *= 2
  }
  return sum / norm
}

function ridged(u, v, period, octaves, s) {
  let sum = 0
  let amp = 1
  let norm = 0
  let p = period
  for (let o = 0; o < octaves; o++) {
    const n = 1 - Math.abs(gnoise(u * p, v * p, p, s + o * 71))
    sum += amp * n * n
    norm += amp
    amp *= 0.5
    p *= 2
  }
  return sum / norm
}

const cell = { f1: 0, f2: 0, id: 0, cx: 0, cy: 0 }
/** Periodic Worley noise: nearest and second-nearest feature distances (in cells), the nearest cell's id and offset. */
function worley(u, v, period, s, jitter = 0.9) {
  const x = u * period
  const y = v * period
  const ix = Math.floor(x)
  const iy = Math.floor(y)
  let f1 = 9
  let f2 = 9
  let id = 0
  let cx = 0
  let cy = 0
  for (let j = -1; j <= 1; j++) {
    for (let i = -1; i <= 1; i++) {
      const gx = ix + i
      const gy = iy + j
      const wx = mod(gx, period)
      const wy = mod(gy, period)
      const px = gx + 0.5 + (hash(wx, wy, s) - 0.5) * jitter
      const py = gy + 0.5 + (hash(wx, wy, s + 1) - 0.5) * jitter
      const dx = px - x
      const dy = py - y
      const d = Math.sqrt(dx * dx + dy * dy)
      if (d < f1) {
        f2 = f1
        f1 = d
        id = wx * 7919 + wy
        cx = dx
        cy = dy
      } else if (d < f2) f2 = d
    }
  }
  cell.f1 = f1
  cell.f2 = f2
  cell.id = id
  cell.cx = cx
  cell.cy = cy
  return cell
}

const mixc = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)]
const scale = (c, k) => [c[0] * k, c[1] * k, c[2] * k]

/** Renders one layer: `shade(u, v)` returns [r, g, b, height] with colour 0..255 (sRGB) and height 0..1. */
function layer(name, shade, bump) {
  const started = Date.now()
  const albedo = new Uint8Array(S * S * 3)
  const height = new Float32Array(S * S)
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const r = shade((x + 0.5) / S, (y + 0.5) / S)
      const at = y * S + x
      albedo[at * 3] = clamp(Math.round(r[0]), 0, 255)
      albedo[at * 3 + 1] = clamp(Math.round(r[1]), 0, 255)
      albedo[at * 3 + 2] = clamp(Math.round(r[2]), 0, 255)
      height[at] = clamp(r[3])
    }
  }
  const normal = new Uint8Array(S * S * 3)
  const k = bump * (S / 1024)
  for (let y = 0; y < S; y++) {
    for (let x = 0; x < S; x++) {
      const hx = height[y * S + mod(x + 1, S)] - height[y * S + mod(x - 1, S)]
      const hy = height[mod(y + 1, S) * S + x] - height[mod(y - 1, S) * S + x]
      let nx = -hx * k
      let ny = -hy * k
      const nz = 1
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz)
      nx /= l
      ny /= l
      const at = (y * S + x) * 3
      normal[at] = Math.round((nx * 0.5 + 0.5) * 255)
      normal[at + 1] = Math.round((-ny * 0.5 + 0.5) * 255)
      normal[at + 2] = Math.round(height[y * S + x] * 255)
    }
  }
  console.log(`  ${name} ${Date.now() - started} ms`)
  return { albedo, normal }
}

async function writeStack(file, layers, key, quality) {
  const data = new Uint8Array(S * S * 3 * layers.length)
  layers.forEach((l, i) => data.set(l[key], i * S * S * 3))
  await sharp(Buffer.from(data.buffer), { raw: { width: S, height: S * layers.length, channels: 3 } }).webp({ quality, smartSubsample: true, effort: 5 }).toFile(join(out, file))
}

/* ---------------- terrain ---------------- */

function pasture(u, v) {
  const warpU = u + fbm(u, v, 3, 3, 11) * 0.03
  const warpV = v + fbm(u, v, 3, 3, 12) * 0.03
  const large = fbm(warpU, warpV, 4, 4, 13)
  let c = mixc([58, 82, 32], [100, 120, 48], 0.5 + 0.5 * large)
  const clump = worley(u, v, 28, 14)
  const tuft = 1 - smooth(0, 0.7, clump.f1)
  const tuftTone = hash(clump.id, 3, 15)
  c = scale(c, 0.86 + tuft * 0.22 + (tuftTone - 0.5) * 0.12)
  const blades = fbm(u, v, 96, 3, 16)
  const streak = gnoise(u * 256 + blades * 3, v * 64, 256, 17)
  c = scale(c, 0.9 + blades * 0.12 + streak * 0.07)
  const dry = smooth(0.25, 0.6, fbm(u, v, 12, 3, 18))
  c = mixc(c, [148, 138, 72], dry * 0.45)
  const clover = worley(u, v, 46, 19)
  if (clover.f1 < 0.22 && hash(clover.id, 1, 20) > 0.55) c = mixc(c, [44, 78, 38], (1 - clover.f1 / 0.22) * 0.7)
  const dirt = smooth(0.45, 0.62, fbm(u, v, 5, 4, 21))
  c = mixc(c, [104, 84, 58], dirt * 0.75)
  const h = 0.45 + tuft * 0.25 + blades * 0.12 + streak * 0.06 - dirt * 0.15
  return [c[0], c[1], c[2], h]
}

function crop(u, v) {
  const rows = 32
  const warp = fbm(u, v, 2, 2, 31) * 0.006
  const rp = frac((u + warp) * rows)
  const profile = Math.exp(-(((rp - 0.5) / 0.3) ** 2))
  const leaves = 0.5 + 0.5 * gnoise(u * rows * 3, v * rows * 6, rows * 3, 32)
  const gaps = smooth(0.6, 0.85, fbm(u, v, 6, 3, 33) * 0.5 + 0.5)
  const plant = clamp(profile * (0.6 + leaves * 0.55) * (1 - gaps * 0.65))
  const soilTone = 0.5 + 0.5 * fbm(u, v, 24, 3, 34)
  const soil = mixc([84, 66, 46], [118, 96, 68], soilTone)
  const leafTone = 0.5 + 0.5 * fbm(u, v, 40, 3, 35)
  let leaf = mixc([56, 96, 34], [96, 132, 50], leafTone)
  leaf = scale(leaf, 0.75 + plant * 0.35)
  const mask = smooth(0.18, 0.36, plant)
  const c = mixc(soil, leaf, mask)
  return [c[0], c[1], c[2], 0.25 + plant * 0.65 + leaves * 0.05]
}

function soil(u, v) {
  const rows = 40
  const warp = fbm(u, v, 3, 3, 41) * 0.012
  const ridge = 0.5 + 0.5 * Math.sin(Math.PI * 2 * ((u + warp) * rows))
  const clod = worley(u, v, 150, 42)
  const clump = 1 - smooth(0, 0.8, clod.f1)
  const moist = smooth(-0.2, 0.5, fbm(u, v, 4, 4, 43))
  let c = mixc([70, 52, 36], [128, 102, 72], ridge * 0.6 + clump * 0.25 + 0.15)
  c = mixc(c, scale(c, 0.72), moist * 0.6)
  c = scale(c, 0.92 + fbm(u, v, 64, 2, 44) * 0.1)
  const stone = worley(u, v, 90, 45)
  let h = 0.2 + ridge * 0.55 + clump * 0.18
  if (stone.f1 < 0.12 && hash(stone.id, 2, 46) > 0.7) {
    c = mixc(c, [138, 132, 122], 0.8)
    h += 0.15
  }
  const straw = gnoise(u * 300, v * 40, 300, 47)
  if (straw > 0.75) c = mixc(c, [170, 150, 96], (straw - 0.75) * 2)
  return [c[0], c[1], c[2], h]
}

const CROWN_COLOURS = [[52, 86, 36], [40, 70, 32], [30, 52, 30], [70, 96, 40], [58, 80, 30], [26, 46, 28], [88, 98, 44], [44, 66, 40]]

function canopy(u, v) {
  let best = 0
  let colour = [20, 32, 18]
  let shadow = 1
  const layers = [[11, 51, 0.62], [17, 52, 0.5], [7, 53, 0.66]]
  for (const [period, seed, radius] of layers) {
    const c = worley(u + fbm(u, v, 40, 2, seed + 9) * 0.004, v + fbm(u, v, 40, 2, seed + 10) * 0.004, period, seed, 1)
    const r = radius * (0.8 + hash(c.id, 5, seed) * 0.4)
    if (c.f1 < r) {
      const t = c.f1 / r
      const dome = Math.sqrt(1 - t * t) * (0.7 + hash(c.id, 6, seed) * 0.5)
      if (dome > best) {
        best = dome
        const pick = CROWN_COLOURS[Math.floor(hash(c.id, 7, seed) * CROWN_COLOURS.length)]
        colour = pick
        shadow = 0.75 + 0.35 * clamp(0.5 + (c.cx - c.cy) * 0.9)
      }
    }
  }
  const leaf = fbm(u, v, 160, 2, 54) + fbm(u, v, 48, 2, 55) * 0.6
  const ao = 0.35 + 0.65 * smooth(0, 0.6, best)
  let c = scale(colour, ao * shadow * (0.88 + leaf * 0.18))
  if (best === 0) c = [18, 26, 16]
  const h = best * 0.8 + leaf * 0.06 + 0.1
  return [c[0], c[1], c[2], h]
}

function rock(u, v) {
  const warp = fbm(u, v, 3, 4, 61) * 0.08
  const strata = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (v * 7 + warp * 6))
  const r = ridged(u, v, 6, 5, 62)
  const tone = fbm(u, v, 10, 4, 63)
  let c = mixc([92, 88, 82], [150, 144, 134], clamp(0.35 + tone * 0.4 + strata * 0.25))
  c = mixc(c, [118, 100, 82], smooth(0.2, 0.7, fbm(u, v, 4, 3, 64)) * 0.45)
  const crack = worley(u, v, 9, 65)
  const edge = crack.f2 - crack.f1
  const crackMask = (1 - smooth(0.0, 0.07, edge)) * smooth(-0.1, 0.3, fbm(u, v, 5, 3, 66))
  c = scale(c, 1 - crackMask * 0.55)
  const lichen = smooth(0.42, 0.6, fbm(u, v, 20, 3, 67))
  c = mixc(c, hash(Math.floor(u * 40), Math.floor(v * 40), 68) > 0.5 ? [150, 146, 92] : [120, 122, 100], lichen * 0.5)
  c = scale(c, 0.9 + fbm(u, v, 128, 2, 69) * 0.14)
  const h = r * 0.6 + strata * 0.15 + tone * 0.1 - crackMask * 0.3 + 0.2
  return [c[0], c[1], c[2], h]
}

function snow(u, v) {
  const warp = fbm(u, v, 3, 3, 71) * 0.05
  const ripple = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (v * 14 + u * 3 + warp * 8))
  const drift = 0.5 + 0.5 * fbm(u, v, 4, 5, 72)
  const h = drift * 0.7 + ripple * 0.12
  const shade = 0.88 + drift * 0.1
  let c = scale([236, 240, 248], shade)
  c = mixc(c, [196, 210, 232], (1 - ripple) * 0.18)
  const sparkle = hash(Math.floor(u * S), Math.floor(v * S), 73)
  if (sparkle > 0.995) c = [255, 255, 255]
  const rockPoke = smooth(0.62, 0.72, fbm(u, v, 6, 4, 74))
  c = mixc(c, [104, 100, 96], rockPoke * 0.8)
  return [c[0], c[1], c[2], h - rockPoke * 0.1]
}

function sand(u, v) {
  const warp = fbm(u, v, 3, 3, 81) * 0.04
  const ripple = 0.5 + 0.5 * Math.sin(Math.PI * 2 * (v * 36 + warp * 10 + fbm(u, v, 8, 2, 82) * 0.6))
  const tone = fbm(u, v, 6, 4, 83)
  let c = mixc([196, 176, 136], [226, 208, 166], clamp(0.5 + tone * 0.5))
  c = scale(c, 0.93 + ripple * 0.09)
  const grain = hash(Math.floor(u * S), Math.floor(v * S), 84)
  c = scale(c, 0.94 + grain * 0.1)
  const speck = worley(u, v, 120, 85)
  if (speck.f1 < 0.1 && hash(speck.id, 3, 86) > 0.8) c = mixc(c, hash(speck.id, 4, 87) > 0.5 ? [120, 110, 96] : [236, 230, 218], 0.85)
  const weed = smooth(0.55, 0.7, fbm(u, v, 5, 3, 88))
  c = mixc(c, [150, 140, 90], weed * 0.35)
  return [c[0], c[1], c[2], ripple * 0.4 + tone * 0.2 + 0.3]
}

function meadow(u, v) {
  const large = fbm(u, v, 4, 4, 91)
  let c = mixc([112, 116, 54], [168, 156, 84], clamp(0.5 + large * 0.6))
  const tuft = worley(u, v, 34, 92)
  const t = 1 - smooth(0, 0.75, tuft.f1)
  c = scale(c, 0.84 + t * 0.24)
  const blades = gnoise(u * 300, v * 90, 300, 93)
  c = scale(c, 0.93 + blades * 0.08)
  const flower = worley(u, v, 140, 94)
  if (flower.f1 < 0.12 && hash(flower.id, 5, 95) > 0.82) {
    const f = hash(flower.id, 6, 96)
    c = f < 0.4 ? [236, 232, 214] : f < 0.75 ? [228, 196, 64] : [150, 104, 168]
  }
  const green = smooth(0.1, 0.5, fbm(u, v, 10, 3, 97))
  c = mixc(c, [82, 106, 44], green * 0.4)
  return [c[0], c[1], c[2], 0.35 + t * 0.35 + blades * 0.08]
}

/* ---------------- urban ---------------- */

function asphalt(u, v) {
  const tone = fbm(u, v, 3, 4, 101)
  let c = mixc([50, 51, 53], [72, 72, 73], clamp(0.5 + tone * 0.6))
  const fine = hash(Math.floor(u * S), Math.floor(v * S), 102)
  c = scale(c, 0.88 + fine * 0.24)
  const stone = worley(u, v, 420, 103)
  const grain = 1 - smooth(0.15, 0.45, stone.f1)
  const stoneTone = hash(stone.id, 1, 104)
  c = mixc(c, stoneTone > 0.6 ? [118, 116, 110] : [38, 38, 40], grain * (stoneTone > 0.6 ? 0.45 : 0.3))
  const crack = worley(u, v, 6, 105)
  const crackMask = (1 - smooth(0, 0.025, crack.f2 - crack.f1)) * smooth(0.2, 0.45, fbm(u, v, 5, 3, 106))
  c = scale(c, 1 - crackMask * 0.55)
  const blot = smooth(0.25, 0.55, fbm(u, v, 4, 4, 107))
  c = scale(c, 1 - blot * 0.16)
  const stain = smooth(0.4, 0.7, fbm(u, v, 9, 3, 109))
  c = scale(c, 1 - stain * 0.14)
  const h = 0.5 + grain * 0.12 + fine * 0.05 - crackMask * 0.35
  return [c[0], c[1], c[2], h]
}

function concrete(u, v) {
  const slabs = 4
  const sx = Math.floor(u * slabs)
  const sy = Math.floor(v * slabs)
  const fu = frac(u * slabs)
  const fv = frac(v * slabs)
  const joint = Math.min(fu, 1 - fu, fv, 1 - fv) * (S / slabs)
  const jointMask = 1 - smooth(1.5, 3.5, joint)
  const slabTone = hash(mod(sx, slabs), mod(sy, slabs), 111)
  let c = scale([156, 154, 148], 0.9 + slabTone * 0.14)
  c = scale(c, 0.93 + fbm(u, v, 8, 4, 112) * 0.1)
  const stain = smooth(0.3, 0.65, fbm(u, v, 5, 3, 113))
  c = mixc(c, [110, 108, 100], stain * 0.35)
  const tyre = smooth(0.55, 0.75, fbm(u, v, 2, 3, 114)) * (0.5 + 0.5 * Math.sin(u * Math.PI * 2 * 3))
  c = scale(c, 1 - tyre * 0.25)
  const pore = hash(Math.floor(u * S), Math.floor(v * S), 115)
  if (pore > 0.985) c = scale(c, 0.7)
  c = mixc(c, [52, 52, 50], jointMask * 0.85)
  return [c[0], c[1], c[2], 0.6 - jointMask * 0.4 + pore * 0.03]
}

function shingles(u, v) {
  const rows = 24
  const ry = Math.floor(v * rows)
  const fv = frac(v * rows)
  const offset = (ry % 2) * 0.5 + hash(ry, 0, 121) * 0.2
  const tabs = 28
  const tx = Math.floor(u * tabs + offset)
  const fu = frac(u * tabs + offset)
  const tone = hash(mod(tx, tabs), mod(ry, rows), 122)
  let c = scale([112, 108, 104], 0.78 + tone * 0.36)
  c = scale(c, 0.9 + fbm(u, v, 64, 2, 123) * 0.14)
  const gap = 1 - smooth(0, 0.05, Math.min(fu, 1 - fu))
  const edge = smooth(0.82, 1, fv)
  c = scale(c, (1 - gap * 0.6) * (1 - edge * 0.45))
  const moss = smooth(0.45, 0.65, fbm(u, v, 6, 3, 124))
  c = mixc(c, [84, 96, 60], moss * 0.3)
  return [c[0], c[1], c[2], fv * 0.7 + 0.15 - gap * 0.2]
}

function gravel(u, v) {
  const p = worley(u, v, 180, 131)
  const pebble = 1 - smooth(0.2, 0.6, p.f1)
  const tone = hash(p.id, 1, 132)
  let c = scale([128, 126, 122], 0.7 + tone * 0.5)
  c = scale(c, 0.6 + pebble * 0.45)
  const stain = smooth(0.3, 0.65, fbm(u, v, 4, 4, 133))
  c = mixc(c, [80, 80, 78], stain * 0.35)
  return [c[0], c[1], c[2], pebble * 0.6 + 0.2]
}

function brick(u, v) {
  const rows = 40
  const cols = 12
  const ry = Math.floor(v * rows)
  const fv = frac(v * rows)
  const fuRaw = u * cols + (ry % 2) * 0.5
  const bx = Math.floor(fuRaw)
  const fu = frac(fuRaw)
  const mortarV = 1 - smooth(0.06, 0.14, Math.min(fv, 1 - fv))
  const mortarU = 1 - smooth(0.015, 0.04, Math.min(fu, 1 - fu))
  const mortar = Math.max(mortarU, mortarV)
  const tone = hash(mod(bx, cols), mod(ry, rows), 141)
  let c = mixc([132, 62, 44], [170, 96, 66], tone)
  if (hash(mod(bx, cols), mod(ry, rows), 142) > 0.9) c = scale(c, 0.72)
  c = scale(c, 0.9 + fbm(u, v, 48, 3, 143) * 0.15)
  const soot = smooth(0.2, 0.7, fbm(u, v, 3, 3, 144))
  c = scale(c, 1 - soot * 0.15)
  c = mixc(c, [170, 164, 152], mortar)
  return [c[0], c[1], c[2], 0.7 - mortar * 0.45]
}

function siding(u, v) {
  const boards = 16
  const fv = frac(v * boards)
  const lap = smooth(0.0, 0.12, fv) * (1 - smooth(0.88, 1, fv) * 0.0)
  const shadow = 1 - smooth(0, 0.12, fv)
  let c = scale([214, 210, 200], 0.92 + fbm(u, v, 12, 3, 151) * 0.08)
  c = scale(c, 1 - shadow * 0.35)
  const grime = smooth(0.35, 0.7, fbm(u, v, 3, 3, 152))
  c = mixc(c, [168, 164, 152], grime * 0.3)
  const grain = gnoise(u * 400, v * 30, 400, 153)
  c = scale(c, 0.98 + grain * 0.03)
  return [c[0], c[1], c[2], 0.3 + fv * 0.5 - shadow * 0.1 + lap * 0.05]
}

function panels(u, v) {
  const fu = frac(u * 2)
  const fv = frac(v * 2)
  const joint = 1 - smooth(0.004, 0.009, Math.min(fu, 1 - fu, fv, 1 - fv))
  const tone = hash(Math.floor(u * 2), Math.floor(v * 2), 161)
  let c = scale([176, 172, 164], 0.92 + tone * 0.1)
  c = scale(c, 0.94 + fbm(u, v, 16, 3, 162) * 0.08)
  const streak = smooth(0.1, 0.8, 0.5 + 0.5 * gnoise(u * 90, v * 3, 90, 163)) * smooth(0.3, 1, 1 - fv)
  c = scale(c, 1 - streak * 0.22)
  c = mixc(c, [92, 90, 86], joint * 0.85)
  return [c[0], c[1], c[2], 0.6 - joint * 0.4]
}

function corrugated(u, v) {
  const ribs = 48
  const wave = 0.5 + 0.5 * Math.cos(Math.PI * 2 * u * ribs)
  const seam = 1 - smooth(0.002, 0.006, Math.min(frac(v * 2), 1 - frac(v * 2)))
  let c = scale([150, 156, 160], 0.86 + wave * 0.18)
  const rust = smooth(0.4, 0.75, fbm(u, v, 5, 4, 171)) * smooth(0.2, 1, 0.5 + 0.5 * gnoise(u * 60, v * 4, 60, 172))
  c = mixc(c, [130, 88, 60], rust * 0.5)
  const dirt = smooth(0.0, 1, frac(v * 2))
  c = scale(c, 1 - dirt * 0.12)
  c = scale(c, 1 - seam * 0.5)
  return [c[0], c[1], c[2], wave * 0.6 + 0.2]
}

/* ---------------- water ---------------- */

function waves(u, v) {
  let h = 0
  const dirs = [[1, 0.2, 6, 201, 0.32], [0.7, 0.7, 9, 202, 0.24], [-0.3, 1, 13, 203, 0.18], [0.9, -0.4, 21, 204, 0.12], [0.2, 0.9, 34, 205, 0.08], [-0.8, 0.5, 55, 206, 0.06]]
  for (const [dx, dy, freq, seed, amp] of dirs) {
    const along = u * dx + v * dy
    const across = -u * dy + v * dx
    h += amp * gnoise(along * freq * 0.5 + across * 0.1, across * freq * 0.25, 512, seed)
  }
  h += fbm(u, v, 24, 3, 207) * 0.08
  return [128, 128, 128, 0.5 + h * 0.5]
}

mkdirSync(out, { recursive: true })
console.log(`Take Flight textures at ${S}²`)
const terrain = [
  layer('pasture', pasture, 5),
  layer('crop', crop, 9),
  layer('soil', soil, 10),
  layer('canopy', canopy, 12),
  layer('rock', rock, 10),
  layer('snow', snow, 4),
  layer('sand', sand, 5),
  layer('meadow', meadow, 5),
]
await writeStack('terrain-albedo.webp', terrain, 'albedo', 86)
await writeStack('terrain-normal.webp', terrain, 'normal', 82)
const urban = [
  layer('asphalt', asphalt, 4),
  layer('concrete', concrete, 5),
  layer('shingles', shingles, 10),
  layer('gravel', gravel, 6),
  layer('brick', brick, 8),
  layer('siding', siding, 8),
  layer('panels', panels, 5),
  layer('corrugated', corrugated, 12),
]
await writeStack('urban-albedo.webp', urban, 'albedo', 86)
await writeStack('urban-normal.webp', urban, 'normal', 82)
await writeStack('water-normal.webp', [layer('waves', waves, 14)], 'normal', 88)
console.log('done')
