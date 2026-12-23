/**
 * Turns the 8K sky scan into Rack & Reel's daytime sky: `public/modules/rackreel/textures/sky-<2k|4k|8k>.avif`, the upper half of the
 * sphere only (top row = straight up, bottom row = horizon), turned so the sun is in the middle column and lowered from the scan's 48
 * degrees to the lake's early-October afternoon. The sun's own disc is taken out: the sky shader draws it where the clock says it is.
 * Stored as (radiance / RANGE) ^ (1 / 2.2), read back by `SCAN_SKY` in `world/ScanSky.ts`.
 *
 *   node scripts/rackreel/sky.mjs
 */
import { mkdirSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { SCANS } from './scans.mjs'

const RANGE = 3
const SUN_ELEVATION = 36
const OUT = 'public/modules/rackreel/textures'

/** Reads a run-length encoded Radiance file into linear floats. */
function readHdr(path) {
  const file = readFileSync(path)
  let at = 0
  const line = () => { const end = file.indexOf(10, at); const text = file.toString('latin1', at, end); at = end + 1; return text }
  while (line() !== '') { /* header */ }
  const [, height, , width] = line().split(' ').map((v) => (Number.isFinite(Number(v)) ? Number(v) : v))
  const out = new Float32Array(width * height * 3)
  const row = new Uint8Array(width * 4)
  for (let y = 0; y < height; y++) {
    at += 4
    for (let c = 0; c < 4; c++) {
      for (let x = 0; x < width; ) {
        const n = file[at++]
        if (n > 128) { row.fill(file[at++], c * width + x, c * width + x + n - 128); x += n - 128 } else { row.set(file.subarray(at, at + n), c * width + x); at += n; x += n }
      }
    }
    for (let x = 0; x < width; x++) {
      const scale = 2 ** (row[3 * width + x] - 136)
      const i = (y * width + x) * 3
      out[i] = row[x] * scale; out[i + 1] = row[width + x] * scale; out[i + 2] = row[2 * width + x] * scale
    }
  }
  return { out, width, height }
}

const { out: sky, width, height } = readHdr(join(SCANS, 'sky', 'puresky_8k.hdr'))
let best = 0, sunX = 0, sunY = 0
for (let y = 0; y < height / 2; y += 2) for (let x = 0; x < width; x += 2) {
  const i = (y * width + x) * 3
  const l = sky[i] + sky[i + 1] + sky[i + 2]
  if (l > best) { best = l; sunX = x; sunY = y }
}
const sunElevation = 90 - (sunY / height) * 180
const bend = (sunElevation - SUN_ELEVATION) / (SUN_ELEVATION * (90 - SUN_ELEVATION))
const W = 8192, H = 2048
const picture = Buffer.allocUnsafe(W * H * 3)
const mean = [0, 0, 0]
let weight = 0
for (let y = 0; y < H; y++) {
  const elevation = 90 * (1 - (y + 0.5) / H)
  const from = Math.min(90, elevation + bend * elevation * (90 - elevation))
  const sy = Math.max(0, Math.min(height - 2, ((90 - from) / 180) * height - 0.5))
  const y0 = Math.floor(sy), ty = sy - y0
  for (let x = 0; x < W; x++) {
    const sx = (((x - W / 2 + sunX) % width) + width) % width
    for (let k = 0; k < 3; k++) {
      const v = sky[(y0 * width + sx) * 3 + k] * (1 - ty) + sky[((y0 + 1) * width + sx) * 3 + k] * ty
      mean[k] += v * Math.cos((elevation * Math.PI) / 180) * (v < 20 ? 1 : 0)
      const grain = (Math.random() - 0.5) * 0.9
      picture[(y * W + x) * 3 + k] = Math.max(0, Math.min(255, Math.min(1, v / RANGE) ** (1 / 2.2) * 255 + grain))
    }
    weight += Math.cos((elevation * Math.PI) / 180)
  }
}
console.log('sun', { x: sunX / width, elevation: sunElevation }, 'mean radiance', mean.map((v) => (v / weight).toFixed(3)))
mkdirSync(OUT, { recursive: true })
await Promise.all(Object.entries({ '2k': 2048, '4k': 4096, '8k': 8192 }).map(async ([tag, w]) => {
  const file = join(OUT, `sky-${tag}.avif`)
  await sharp(picture, { raw: { width: W, height: H, channels: 3 } }).resize(w, w / 4).avif({ quality: 90, effort: 4 }).toFile(file)
  console.log(file, (statSync(file).size / 1e6).toFixed(2), 'MB')
}))

/** What a surface facing each way gets from the sky and the lit ground (irradiance / pi, scan units), printed for `world/LakeShading.ts`. */
const GROUND = [0.11, 0.095, 0.05], SUN = [2.35, 2.05, 1.7], SUNLIT = 0.5
const facing = { up: [0, 1, 0], down: [0, -1, 0], sun: [1, 0, 0], away: [-1, 0, 0], side: [0, 0, 1] }
const light = Object.fromEntries(Object.keys(facing).map((n) => [n, [0, 0, 0]]))
const gather = (dir, radiance, solid) => { for (const [n, d] of Object.entries(facing)) { const c = Math.max(0, dir[0] * d[0] + dir[1] * d[1] + dir[2] * d[2]); for (let k = 0; k < 3; k++) light[n][k] += (radiance[k] * c * solid) / Math.PI } }
const step = 16
const each = (visit) => { for (let y = step / 2; y < H; y += step) for (let x = step / 2; x < W; x += step) { const e = (Math.PI / 2) * (1 - y / H), a = ((x - W / 2) / W) * 2 * Math.PI; visit(y, x, [Math.cos(e) * Math.cos(a), Math.sin(e), Math.cos(e) * Math.sin(a)], Math.cos(e) * ((Math.PI / 2 / H) * step) * ((2 * Math.PI) / W) * step) } }
each((y, x, dir, solid) => gather(dir, [0, 1, 2].map((k) => (picture[(y * W + x) * 3 + k] / 255) ** 2.2 * RANGE), solid))
const bounce = GROUND.map((g, k) => g * (light.up[k] + SUN[k] * Math.sin((SUN_ELEVATION * Math.PI) / 180) * SUNLIT))
each((y, x, dir, solid) => gather([dir[0], -dir[1], dir[2]], bounce, solid))
console.log(Object.entries(light).map(([n, c]) => `${n}: [${c.map((v) => v.toFixed(3)).join(', ')}]`).join('\n'))
