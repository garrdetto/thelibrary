/**
 * Bakes the weathered-timber scan into `public/modules/rackreel/textures/props/timber-*.avif`. The color is evened out and set bright, so
 * the cabin's, dock's and stands' own paint and stain (their vertex colors) decide the shade and the scan brings the grain and cracks.
 *
 *   node scripts/rackreel/timber.mjs
 */
import { join } from 'node:path'
import sharp from 'sharp'
import { SCANS } from './scans.mjs'

const OUT = 'public/modules/rackreel/textures/props'
const S = 4096
const dir = join(SCANS, 'rough_wood')
const [color, small] = await Promise.all([
  sharp(join(dir, 'Diffuse.jpg')).resize(S, S).removeAlpha().raw().toBuffer(),
  sharp(join(dir, 'Diffuse.jpg')).resize(32, 32).greyscale().extractChannel(0).raw().toBuffer(),
])
const mean = [0, 0, 0]
for (let i = 0; i < color.length; i += 33) for (let k = 0; k < 3; k++) mean[k] += color[Math.floor(i / 3) * 3 + k]
const n = Math.ceil(color.length / 33)
for (let k = 0; k < 3; k++) mean[k] /= n
let level = 0
for (const v of small) level += v / small.length
const patch = (x, y) => {
  const fx = (x / S) * 32 - 0.5, fy = (y / S) * 32 - 0.5, ix = Math.floor(fx), iy = Math.floor(fy), tx = fx - ix, ty = fy - iy
  const at = (a, b) => small[((b + 32) % 32) * 32 + ((a + 32) % 32)]
  return (at(ix, iy) * (1 - tx) + at(ix + 1, iy) * tx) * (1 - ty) + (at(ix, iy + 1) * (1 - tx) + at(ix + 1, iy + 1) * tx) * ty
}
const out = Buffer.allocUnsafe(color.length)
for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
  const i = (y * S + x) * 3
  const even = level / (level + (patch(x, y) - level) * 0.6)
  const grey = ((color[i] / mean[0] + color[i + 1] / mean[1] + color[i + 2] / mean[2]) / 3) * even
  for (let k = 0; k < 3; k++) out[i + k] = Math.max(0, Math.min(255, 205 * (grey + (color[i + k] / mean[k] - grey / even) * 0.5) ** 1.05))
}
const sizes = { '1k': 1024, '2k': 2048, '4k': 4096 }
await Promise.all([
  ...Object.entries(sizes).map(([name, size]) => sharp(out, { raw: { width: S, height: S, channels: 3 } }).resize(size, size).avif({ quality: 56, effort: 4 }).toFile(join(OUT, `timber-color-${name}.avif`))),
  ...['1k', '2k'].map((name) => sharp(join(dir, 'nor_gl.jpg')).resize(sizes[name], sizes[name]).removeAlpha().avif({ quality: 58, effort: 4, chromaSubsampling: '4:4:4' }).toFile(join(OUT, `timber-normal-${name}.avif`))),
])
console.log('timber')
