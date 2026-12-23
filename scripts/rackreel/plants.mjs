/**
 * Packs the leaf cards rendered by `plant_cards.py` into 2 x 2 atlases (`plants/<kind>-color-*`, `-normal-*`) and makes the bark
 * textures (`bark/<kind>-color-*`, `-normal-*`) from scans; paper birch, which has none, is painted here.
 *
 *   node scripts/rackreel/plants.mjs <cards dir> [name,name]
 */
import { mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const root = join(dirname(fileURLToPath(import.meta.url)), '../..')
const scans = process.env.RACKREEL_SCANS ?? join(root, '.rackreel-assets/scans')
const out = join(root, 'public/modules/rackreel/textures')
const [cards, names] = process.argv.slice(2)
const only = names?.split(',')
const SIZES = { '1k': 1024, '2k': 2048, '4k': 4096 }
const LEAVES = { fir: '4k', maple: '4k', oak: '4k', birch: '4k', frond: '2k' }
const BARK = { fir: ['pine_bark', [104, 90, 78]], maple: ['bark_brown_02', [118, 106, 94]], oak: ['jolcham_oak_bark_01', [98, 86, 74]] }

/** Fills the clear parts of a picture with the colour of the nearest leaves, so mipmaps never pull a dark rim into them. */
async function bleed(raw, size) {
  const input = { raw: { width: size, height: size, channels: 4 }, limitInputPixels: false }
  const layers = []
  for (const small of [8, 32, 128, 512]) {
    const shrunk = await sharp(raw, input).resize(small, small, { kernel: 'cubic' }).raw().toBuffer()
    for (let i = 3; i < shrunk.length; i += 4) shrunk[i] = small === 8 ? 255 : Math.min(255, shrunk[i] * 6)
    layers.push({ input: await sharp(shrunk, { raw: { width: small, height: small, channels: 4 } }).resize(size, size, { kernel: 'cubic' }).png({ compressionLevel: 1 }).toBuffer() })
  }
  layers.push({ input: raw, raw: input.raw })
  return sharp({ create: { width: size, height: size, channels: 3, background: '#808080' }, limitInputPixels: false }).composite(layers).removeAlpha().raw().toBuffer()
}

async function atlas(kind, pass) {
  const tiles = await Promise.all([0, 1, 2, 3].map(async (k) => ({ input: await sharp(join(cards, `${kind}-${k}-${pass}.png`)).resize(2048, 2048).png({ compressionLevel: 1 }).toBuffer(), left: (k % 2) * 2048, top: Math.floor(k / 2) * 2048 })))
  return sharp({ create: { width: 4096, height: 4096, channels: 4, background: { r: 0, g: 0, b: 0, alpha: 0 } }, limitInputPixels: false }).composite(tiles).raw().toBuffer()
}

async function leaves(kind) {
  const top = LEAVES[kind]
  const raw = await atlas(kind, 'color')
  const rgb = await bleed(raw, 4096)
  const alpha = await sharp(raw, { raw: { width: 4096, height: 4096, channels: 4 } }).extractChannel(3).raw().toBuffer()
  const normal = await bleed(await atlas(kind, 'normal'), 4096)
  const sizes = Object.keys(SIZES).filter((s) => SIZES[s] <= SIZES[top])
  for (const size of sizes) {
    const n = SIZES[size]
    const small = await sharp(rgb, { raw: { width: 4096, height: 4096, channels: 3 } }).resize(n, n).raw().toBuffer()
    const cut = await sharp(alpha, { raw: { width: 4096, height: 4096, channels: 1 } }).resize(n, n).toColourspace('b-w').raw().toBuffer()
    await sharp(small, { raw: { width: n, height: n, channels: 3 } }).joinChannel(cut, { raw: { width: n, height: n, channels: 1 } }).webp({ quality: 82, alphaQuality: 80, exact: true, effort: 5 }).toFile(join(out, `plants/${kind}-color-${size}.webp`))
    if (size !== '4k') await sharp(normal, { raw: { width: 4096, height: 4096, channels: 3 } }).resize(n, n).webp({ quality: 78, effort: 5 }).toFile(join(out, `plants/${kind}-normal-${size}.webp`))
  }
  console.log('leaves', kind)
}

async function save(name, color, normal) {
  for (const size of ['1k', '2k', '4k']) await color.clone().resize(SIZES[size], SIZES[size]).avif({ quality: 58, effort: 4 }).toFile(join(out, `bark/${name}-color-${size}.avif`))
  for (const size of ['1k', '2k']) await normal.clone().resize(SIZES[size], SIZES[size]).avif({ quality: 60, effort: 4, chromaSubsampling: '4:4:4' }).toFile(join(out, `bark/${name}-normal-${size}.avif`))
  console.log('bark', name)
}

async function bark(name) {
  const [scan, mean] = BARK[name]
  const stats = await sharp(join(scans, scan, 'Diffuse.jpg')).resize(256, 256).stats()
  const gain = mean.map((m, k) => m / stats.channels[k].mean)
  await save(name, sharp(join(scans, scan, 'Diffuse.jpg')).removeAlpha().linear(gain, [0, 0, 0]), sharp(join(scans, scan, 'nor_gl.jpg')).removeAlpha())
}

/** Paper birch: chalk-white sheets with dark lenticels lying across the trunk, curled edges showing the tan underbark, and black scars. */
async function birch() {
  const n = 2048
  const hash = (x, y, s) => { let h = Math.imul(x ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(y + s * 7919, 0xc2b2ae35); h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d); h ^= h >>> 12; return (h >>> 0) / 4294967296 }
  const noise = (u, v, fx, fy, s) => {
    const x = u * fx, y = v * fy, i = Math.floor(x), j = Math.floor(y), a = x - i, b = y - j
    const p = a * a * (3 - 2 * a), q = b * b * (3 - 2 * b)
    const at = (c, d) => hash((c + fx) % fx, (d + fy) % fy, s)
    return (at(i, j) * (1 - p) + at(i + 1, j) * p) * (1 - q) + (at(i, j + 1) * (1 - p) + at(i + 1, j + 1) * p) * q
  }
  const height = new Float32Array(n * n)
  const rgb = Buffer.alloc(n * n * 3)
  const marks = Array.from({ length: 210 }, (_, k) => ({ x: hash(k, 1, 5), y: hash(k, 2, 5), w: 0.012 + hash(k, 3, 5) ** 2 * 0.085, h: 0.0011 + hash(k, 4, 5) * 0.0019 }))
  const scars = Array.from({ length: 5 }, (_, k) => ({ x: hash(k, 1, 9), y: hash(k, 2, 9), w: 0.045 + hash(k, 3, 9) * 0.05, h: 0.014 + hash(k, 4, 9) * 0.02 }))
  const wrap = (d) => Math.abs(d - Math.round(d))
  for (let y = 0; y < n; y++) {
    const v = y / n
    const near = marks.filter((m) => wrap(v - m.y) < m.h * 2.5)
    const close = scars.filter((m) => wrap(v - m.y) < m.h * 2.6)
    for (let x = 0; x < n; x++) {
      const u = x / n
      const broad = noise(u, v, 4, 7, 1) * 0.6 + noise(u, v, 9, 31, 2) * 0.4
      const sheet = noise(u, v, 5, 90, 3) * 0.55 + noise(u, v, 16, 260, 4) * 0.45
      const grain = noise(u, v, 220, 700, 6)
      const edge = noise(u, v, 6, 14, 7) + 0.2 * noise(u, v, 40, 60, 8)
      const peel = Math.max(0, 1 - Math.abs(edge - 0.78) / 0.012)
      const under = edge > 0.79 ? 1 : 0
      let dark = 0
      for (const m of near) dark = Math.max(dark, Math.min(1, 2.4 * (1 - (wrap(u - m.x) / m.w) ** 2 - (wrap(v - m.y) / m.h) ** 2)))
      for (const m of close) { const d = (wrap(u - m.x) / m.w) ** 2 + ((wrap(v - m.y) + wrap(u - m.x) * 0.32) / m.h) ** 2; dark = Math.max(dark, Math.min(1, 1.5 * (1.15 - d) + 0.3 * (grain - 0.5))) }
      dark = Math.max(0, dark)
      const k = 0.84 + 0.1 * broad + 0.07 * sheet + 0.05 * (grain - 0.5)
      let c = under ? [214 * k, 178 * k, 146 * k] : [236 * k, 230 * k, 219 * k]
      c = c.map((q, i) => (q * (1 - 0.45 * peel)) * (1 - dark) + [46, 40, 37][i] * (0.8 + 0.4 * grain) * dark)
      rgb.set(c.map((q) => Math.max(0, Math.min(255, q))), (y * n + x) * 3)
      height[y * n + x] = 0.25 * sheet + 0.12 * grain + 0.35 * broad - 0.5 * under - 0.55 * dark + 0.4 * peel
    }
  }
  const normal = Buffer.alloc(n * n * 3)
  for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
    const h = (i, j) => height[((y + j + n) % n) * n + ((x + i + n) % n)]
    const d = [(h(-1, 0) - h(1, 0)) * 2.6, (h(0, 1) - h(0, -1)) * 2.6, 1]
    const l = Math.hypot(...d)
    normal.set(d.map((q) => Math.round((q / l) * 127.5 + 127.5)), (y * n + x) * 3)
  }
  const raw = { raw: { width: n, height: n, channels: 3 } }
  await save('birch', sharp(rgb, raw), sharp(normal, raw))
}

/** The rocks', log's and stump's own scans. */
async function prop(name, scan, mean, top = '4k') {
  const stats = await sharp(join(scans, scan, 'textures', `${scan}_diff_${top}.jpg`)).resize(256, 256).stats()
  const gain = mean.map((m, k) => m / stats.channels[k].mean)
  const picture = (kind) => sharp(join(scans, scan, 'textures', `${scan}_${kind}_${top}.jpg`)).removeAlpha()
  for (const size of Object.keys(SIZES).filter((s) => SIZES[s] <= SIZES[top])) await picture('diff').linear(gain, [0, 0, 0]).resize(SIZES[size], SIZES[size]).avif({ quality: 56, effort: 4 }).toFile(join(out, `props/${name}-color-${size}.avif`))
  for (const size of ['1k', '2k']) await picture('nor_gl').resize(SIZES[size], SIZES[size]).avif({ quality: 58, effort: 4, chromaSubsampling: '4:4:4' }).toFile(join(out, `props/${name}-normal-${size}.avif`))
  console.log('prop', name)
}

for (const dir of ['plants', 'bark', 'props']) mkdirSync(join(out, dir), { recursive: true })
const jobs = [...Object.keys(LEAVES).map((k) => [`${k}`, () => leaves(k)]), ...Object.keys(BARK).map((k) => [`bark-${k}`, () => bark(k)]), ['bark-birch', birch], ['rock', () => prop('rock', 'rock_moss_set_01', [98, 95, 87])], ['log', () => prop('log', 'dead_tree_trunk_02', [116, 104, 90], '2k')], ['stump', () => prop('stump', 'tree_stump_01', [108, 96, 80], '2k')]]
for (const [name, run] of jobs) if (!only || only.includes(name)) await run()
