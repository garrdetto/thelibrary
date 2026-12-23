/**
 * Turns the ground scans into Rack & Reel's terrain layers: `public/modules/rackreel/textures/ground/<layer>-<color|surface>-<1k|2k|4k>.avif`.
 * Colour is graded to an early-October lake country, flattened so a repeat doesn't show, and carries a little of the scan's own
 * occlusion. Surface holds the tangent-space normal (R, G) and the height (B) the terrain shader blends layers by.
 *
 *   node scripts/rackreel/ground.mjs [layer,layer]
 */
import { mkdirSync, statSync } from 'node:fs'
import { join } from 'node:path'
import sharp from 'sharp'
import { SCANS } from './scans.mjs'

const OUT = 'public/modules/rackreel/textures/ground'
const only = (process.argv[2] ?? '').split(',').filter(Boolean)
const SIZE = 4096
/** `mean`: the graded average colour (sRGB 0..255); `keep`: how much of the scan's own colour variation stays; `flat`: how much of its broad light and dark patches is evened out. */
const LAYERS = {
  leaves: { scan: 'forest_leaves_03', mean: [112, 84, 54], keep: 1.12, flat: 0.5 },
  grass: { scan: 'forrest_ground_01', mean: [124, 113, 62], keep: 0.95, flat: 0.75 },
  path: { scan: 'grass_path_2', mean: [128, 110, 84], keep: 0.8, flat: 0.8 },
  pebbles: { scan: 'river_small_rocks', mean: [122, 115, 104], keep: 1.35, flat: 0.6 },
  sand: { scan: 'sandy_gravel_02', mean: [170, 152, 122], keep: 0.75, flat: 0.8 },
  rock: { scan: 'rock_pitted_mossy', mean: [122, 120, 114], keep: 0.5, flat: 0.55 },
}

const raw = async (path, channels) => {
  const image = sharp(path).resize(SIZE, SIZE)
  return (channels === 1 ? image.greyscale().extractChannel(0) : image.removeAlpha().toColourspace('srgb')).raw().toBuffer()
}

/** Averages over a 24 x 24 wrap-around grid, read back smoothly: the scan's broad patches. */
function broad(data) {
  const n = 24
  const sum = new Float64Array(n * n * 3)
  const cell = SIZE / n
  const count = new Float64Array(n * n)
  for (let y = 0; y < SIZE; y += 4) for (let x = 0; x < SIZE; x += 4) {
    const c = Math.floor(y / cell) * n + Math.floor(x / cell)
    const i = (y * SIZE + x) * 3
    for (let k = 0; k < 3; k++) sum[c * 3 + k] += data[i + k]
    count[c]++
  }
  for (let c = 0; c < n * n; c++) for (let k = 0; k < 3; k++) sum[c * 3 + k] /= count[c]
  return (x, y, k) => {
    const fx = x / cell - 0.5, fy = y / cell - 0.5
    const ix = Math.floor(fx), iy = Math.floor(fy)
    const tx = fx - ix, ty = fy - iy
    const at = (a, b) => sum[(((b + n) % n) * n + ((a + n) % n)) * 3 + k]
    return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty
  }
}

async function build(name, layer) {
  const dir = join(SCANS, layer.scan)
  const [color, normal, arm, height] = await Promise.all([raw(join(dir, 'Diffuse.jpg'), 3), raw(join(dir, 'nor_gl.jpg'), 3), raw(join(dir, 'arm.jpg'), 3), raw(join(dir, 'Displacement.jpg'), 1)])
  const mean = [0, 0, 0]
  let low = 255, high = 0
  const histogram = new Uint32Array(256)
  for (let i = 0; i < SIZE * SIZE; i++) { for (let k = 0; k < 3; k++) mean[k] += color[i * 3 + k]; histogram[height[i]]++ }
  for (let k = 0; k < 3; k++) mean[k] /= SIZE * SIZE
  for (let v = 0, seen = 0; v < 256; v++) { seen += histogram[v]; if (seen < SIZE * SIZE * 0.01) low = v; if (seen < SIZE * SIZE * 0.99) high = v }
  const patch = broad(color)
  const out = Buffer.allocUnsafe(SIZE * SIZE * 3)
  const surface = Buffer.allocUnsafe(SIZE * SIZE * 3)
  const span = Math.max(1, high - low)
  const base = [0, 0, 0]
  for (let y = 0; y < SIZE; y++) for (let x = 0; x < SIZE; x++) {
    const i = (y * SIZE + x) * 3
    if (x % 8 === 0) for (let k = 0; k < 3; k++) base[k] = mean[k] / (mean[k] + (patch(x, y, k) - mean[k]) * layer.flat)
    const occlusion = 0.62 + 0.38 * (arm[i] / 255)
    const grey = (color[i] / mean[0] + color[i + 1] / mean[1] + color[i + 2] / mean[2]) / 3
    for (let k = 0; k < 3; k++) {
      const ratio = (grey + (color[i + k] / mean[k] - grey) * layer.keep) * base[k]
      out[i + k] = Math.max(0, Math.min(255, ratio * layer.mean[k] * occlusion * 1.06))
    }
    surface[i] = normal[i]
    surface[i + 1] = normal[i + 1]
    surface[i + 2] = Math.max(0, Math.min(255, ((height[i / 3] - low) / span) * 255))
  }
  const image = (data) => sharp(data, { raw: { width: SIZE, height: SIZE, channels: 3 } })
  const sizes = { '1k': 1024, '2k': 2048, '4k': 4096 }
  const written = []
  for (const [tag, size] of Object.entries(sizes)) {
    const colorFile = join(OUT, `${name}-color-${tag}.avif`)
    await image(out).resize(size, size).avif({ quality: 58, effort: 3 }).toFile(colorFile)
    written.push(colorFile)
    if (tag === '4k') continue
    const surfaceFile = join(OUT, `${name}-surface-${tag}.avif`)
    await image(surface).resize(size, size).avif({ quality: 56, effort: 3, chromaSubsampling: '4:4:4' }).toFile(surfaceFile)
    written.push(surfaceFile)
  }
  console.log(name, written.map((f) => `${f.split('-').slice(-2).join('-')} ${(statSync(f).size / 1e6).toFixed(2)}MB`).join('  '))
}

mkdirSync(OUT, { recursive: true })
const names = Object.keys(LAYERS).filter((n) => !only.length || only.includes(n))
for (const name of names) await build(name, LAYERS[name])
