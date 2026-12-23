/**
 * Small repeating pictures for the vehicles and gear (`world/SurfaceMaterials.ts`), into `public/modules/rackreel/textures/surfaces/`:
 *
 *   node scripts/rackreel/surfaces.mjs
 *
 * Each covers a few centimetres to half a metre, so moulded plastic, rubber, vinyl, carpet and metal hold up with the camera against them.
 * `-normal` is the relief, `-color` a brightness around 0.75 that multiplies the model's own colours. Walnut is a CC0 scan from Poly Haven
 * (`scans.mjs`); the rest is drawn here, and wraps.
 */
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { SCANS } from './scans.mjs'

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'modules', 'rackreel', 'textures', 'surfaces')
mkdirSync(OUT, { recursive: true })
const S = 1024

const hash = (x, y, seed) => {
  let h = (x * 374761393 + y * 668265263 + seed * 1442695041) | 0
  h = Math.imul(h ^ (h >>> 13), 1274126177)
  return ((h ^ (h >>> 16)) >>> 0) / 4294967295
}
const wrap = (v, n) => ((v % n) + n) % n
const smooth = (t) => t * t * (3 - 2 * t)
const step = (a, b, x) => smooth(Math.max(0, Math.min(1, (x - a) / (b - a))))

/** Value noise with `nx` by `ny` cells over the picture. */
function noise(x, y, nx, ny, seed) {
  const u = (x / S) * nx, v = (y / S) * ny
  const i = Math.floor(u), j = Math.floor(v), fx = smooth(u - i), fy = smooth(v - j)
  const at = (a, b) => hash(wrap(i + a, nx), wrap(j + b, ny), seed)
  return (at(0, 0) * (1 - fx) + at(1, 0) * fx) * (1 - fy) + (at(0, 1) * (1 - fx) + at(1, 1) * fx) * fy
}
/** Distance to the nearest and second nearest scattered point, in cells, and the nearest one's own random number. */
function cells(x, y, n, seed) {
  const u = (x / S) * n, v = (y / S) * n
  const i = Math.floor(u), j = Math.floor(v)
  let a = 9, b = 9, id = 0
  for (let dj = -1; dj <= 1; dj++) for (let di = -1; di <= 1; di++) {
    const ci = wrap(i + di, n), cj = wrap(j + dj, n)
    const d = Math.hypot(i + di + hash(ci, cj, seed) - u, j + dj + hash(ci, cj, seed + 1) - v)
    if (d < a) { b = a; a = d; id = hash(ci, cj, seed + 2) } else if (d < b) b = d
  }
  return [a, b, id]
}

const field = (f) => { const out = new Float32Array(S * S); for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) out[y * S + x] = f(x, y); return out }

async function normal(name, height, strength) {
  const out = Buffer.alloc(S * S * 3)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const dx = (height[y * S + wrap(x + 1, S)] - height[y * S + wrap(x - 1, S)]) * strength
    const dy = (height[wrap(y + 1, S) * S + x] - height[wrap(y - 1, S) * S + x]) * strength
    const l = Math.hypot(dx, dy, 1), i = (y * S + x) * 3
    out[i] = 127.5 - (dx / l) * 127.5
    out[i + 1] = 127.5 + (dy / l) * 127.5
    out[i + 2] = 127.5 + 127.5 / l
  }
  await sharp(out, { raw: { width: S, height: S, channels: 3 } }).avif({ quality: 62, effort: 4, chromaSubsampling: '4:4:4' }).toFile(join(OUT, `${name}-normal.avif`))
  console.log(name, 'normal')
}
async function color(name, f) {
  const out = Buffer.alloc(S * S * 3)
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const c = f(x, y), i = (y * S + x) * 3
    for (let k = 0; k < 3; k++) out[i + k] = Math.max(0, Math.min(255, (Array.isArray(c) ? c[k] : c) * 255))
  }
  await sharp(out, { raw: { width: S, height: S, channels: 3 } }).avif({ quality: 60, effort: 4 }).toFile(join(OUT, `${name}-color.avif`))
  console.log(name, 'color')
}

const pebble = field((x, y) => { const [a, b] = cells(x, y, 44, 3); return step(0, 0.42, b - a) * 0.8 + noise(x, y, 160, 160, 9) * 0.2 })
await normal('plastic', pebble, 1.5)

const rubber = field((x, y) => noise(x, y, 200, 200, 21) * 0.5 + noise(x, y, 70, 70, 22) * 0.5)
await normal('rubber', rubber, 1.3)
await color('rubber', (x, y) => 0.66 + 0.16 * noise(x, y, 9, 9, 24) + 0.1 * noise(x, y, 46, 46, 25) + 0.08 * noise(x, y, 260, 260, 26))

const vinyl = field((x, y) => { const [a, b] = cells(x + 5 * noise(x, y, 40, 40, 72), y + 5 * noise(x, y, 40, 40, 73), 62, 71); return step(0, 0.5, b - a) * 0.75 + 0.5 * noise(x, y, 12, 12, 74) + 0.1 * noise(x, y, 240, 240, 75) })
await normal('vinyl', vinyl, 1.7)

const loops = field((x, y) => { const [a, , id] = cells(x, y, 96, 31); return (1 - Math.min(1, a * 1.25)) * (0.6 + 0.4 * id) + 0.25 * noise(x, y, 14, 14, 33) })
await normal('carpet', loops, 3.2)
await color('carpet', (x, y) => { const [a, , id] = cells(x, y, 96, 31); return 0.4 + 0.34 * (1 - Math.min(1, a * 1.1)) + 0.22 * id + 0.1 * noise(x, y, 14, 14, 33) })

const brushed = field((x, y) => 0.55 * noise(x, y, 6, 512, 41) + 0.3 * noise(x, y, 18, 900, 42) + 0.15 * noise(x, y, 90, 90, 43))
await normal('metal', brushed, 0.9)
await color('metal', (x, y) => 0.7 + 0.12 * brushed[y * S + x] + 0.1 * noise(x, y, 7, 7, 44) - (cells(x, y, 17, 45)[0] < 0.045 ? 0.12 : 0))

const cork = field((x, y) => { const [a, b, id] = cells(x, y, 34, 51); const pit = noise(x, y, 40, 40, 52) * 0.6 + noise(x, y, 110, 110, 53) * 0.4; return 0.6 + 0.2 * id - 0.18 * (1 - step(0, 0.09, b - a)) - (pit > 0.7 ? (pit - 0.7) * 3 : 0) })
await normal('cork', cork, 2.2)
await color('cork', (x, y) => { const h = cork[y * S + x]; const k = 0.5 + 0.5 * h; return [k, k * (0.93 + 0.07 * h), k * (0.82 + 0.16 * h)] })

await color('flake', (x, y) => { const [a, , id] = cells(x, y, 210, 61); const lit = id > 0.72 && a < 0.55 ? (id - 0.72) / 0.28 : 0; return 0.66 + 0.06 * noise(x, y, 60, 60, 62) + 0.34 * lit })

const scan = (file) => sharp(join(SCANS, file)).resize(S, S)
const { data, info } = await scan('black_walnut_veneer_02/Diffuse.jpg').removeAlpha().raw().toBuffer({ resolveWithObject: true })
const mean = [0, 1, 2].map((k) => { let sum = 0; for (let i = k; i < data.length; i += info.channels) sum += data[i]; return sum / (data.length / info.channels) })
await color('walnut', (x, y) => [0, 1, 2].map((k) => (data[(y * S + x) * info.channels + k] / mean[k]) * 0.62))
await scan('black_walnut_veneer_02/nor_gl.jpg').avif({ quality: 60, effort: 4, chromaSubsampling: '4:4:4' }).toFile(join(OUT, 'walnut-normal.avif'))
