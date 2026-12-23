// Home Builder's photographic assets: CC0 material scans (Poly Haven, ambientCG) and CC0 sky HDRIs (Poly Haven), conditioned into
// files the browser decodes natively (AVIF, 4:4:4) at 1K, 2K and 4K. They are too large for git and for the Workers static upload,
// so they are served from the FILES KV namespace like Quarry Works' data (src/server/homebuilder-assets.ts) and left out of the
// upload by public/.assetsignore. Values are keyed by content hash, so an unchanged file is never uploaded twice.
//
//   node scripts/homebuilder-assets.mjs --build    download the sources (verified, cached in .homebuilder-assets/), write
//                                                  public/modules/homebuilder/assets/ and both manifests
//   node scripts/homebuilder-assets.mjs --check    the manifests agree with each other and with the sources list (no network; pnpm test)
//   node scripts/homebuilder-assets.mjs --upload   upload the files KV does not have yet (production and preview namespaces) with wrangler
//   node scripts/homebuilder-assets.mjs --local    copy the files into the local KV that `pnpm preview` uses
//
// Material sets pack two images per tier: albedo.avif (RGB colour, A height) and detail.avif (R/G normal X/Y in DirectX
// orientation, B roughness, A ambient occlusion). Skies keep the part of the panorama from 10° below the horizon to the zenith,
// log-encoded per channel, with the sun cut out and measured so the renderer can light with it separately.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { buildModel, catalogSource, modelFiles } from './homebuilder/models.mjs'
import { buildPerson, peopleSource } from './homebuilder/people.mjs'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const sourcesPath = join(root, 'scripts/homebuilder/asset-sources.json')
const lockPath = join(root, 'scripts/homebuilder/asset-sources.lock.json')
const cacheDir = join(root, '.homebuilder-assets')
const outDir = join(root, 'public/modules/homebuilder/assets')
const clientManifestPath = join(root, 'modules-src/homebuilder/shared/assets.json')
const serverManifestPath = join(root, 'src/server/homebuilder-assets-manifest.json')
const catalogPath = join(root, 'modules-src/homebuilder/native/src/doc/Catalog.inc')
const peoplePath = join(root, 'modules-src/homebuilder/native/src/walk/People.inc')
export const KEY_PREFIX = 'homebuilder-assets/'
const PIPELINE_VERSION = 1
const USER_AGENT = 'asset-builder/1.0'
const PARALLEL_BUILDS = 4
const SKY_WIDTHS = [4096, 8192]
const SKY_LOW_ELEVATION = -10
const SUN_CORE_DEGREES = 2.2
const SUN_FILL_DEGREES = 3.4

const sources = JSON.parse(readFileSync(sourcesPath, 'utf8'))

function fail(message) {
  console.error(message)
  process.exit(1)
}

function sha256(bytes) {
  return createHash('sha256').update(bytes).digest('hex')
}

function readLock() {
  try { return JSON.parse(readFileSync(lockPath, 'utf8')) } catch { return {} }
}

async function fetchJson(url) {
  const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
  if (!res.ok) fail(`${url}: ${res.status}`)
  return res.json()
}

/** Downloads url into the cache once; the bytes must match md5 (when the source publishes one) and the lock file's sha256. */
async function download(url, name, lock, md5) {
  const path = join(cacheDir, 'src', name)
  if (!existsSync(path)) {
    mkdirSync(dirname(path), { recursive: true })
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetch(url, { headers: { 'User-Agent': USER_AGENT } })
      if (res.ok) {
        const bytes = Buffer.from(await res.arrayBuffer())
        if (md5 && createHash('md5').update(bytes).digest('hex') !== md5) fail(`${url}: md5 mismatch`)
        writeFileSync(path, bytes)
        console.log(`  downloaded ${name} (${(bytes.length / 1048576).toFixed(1)} MB)`)
        break
      }
      if (attempt === 4) fail(`${url}: ${res.status}`)
      await new Promise((resolve) => setTimeout(resolve, attempt * 3000))
    }
  }
  const hash = sha256(readFileSync(path))
  if (lock[url] && lock[url] !== hash) fail(`${name} differs from the locked download (${url}); delete it from .homebuilder-assets/src to fetch again`)
  lock[url] = hash
  return path
}

const POLYHAVEN_MAPS = { colour: 'Diffuse', normal: 'nor_dx', roughness: 'Rough', ao: 'AO', height: 'Displacement' }
const AMBIENTCG_MAPS = { colour: 'Color', normal: 'NormalDX', roughness: 'Roughness', ao: 'AmbientOcclusion', height: 'Displacement' }

async function fetchPolyHavenSet(set, lock) {
  const files = await fetchJson(`https://api.polyhaven.com/files/${set.id}`)
  const maps = {}
  for (const [role, name] of Object.entries(POLYHAVEN_MAPS)) {
    const entry = set.download === '2k-jpg' ? files[name]?.['2k']?.jpg : files[name]?.['4k']?.png
    if (!entry) continue
    maps[role] = await download(entry.url, `polyhaven/${set.id}/${entry.url.split('/').pop()}`, lock, entry.md5)
  }
  return maps
}

async function fetchAmbientCgSet(set, lock) {
  const [variant, extension] = set.download === '2k-jpg' ? ['2K-JPG', 'jpg'] : ['4K-PNG', 'png']
  const url = `https://ambientcg.com/get?file=${set.id}_${variant}.zip`
  const zip = await download(url, `ambientcg/${set.id}_${variant}.zip`, lock)
  const folder = join(cacheDir, 'src/ambientcg', set.download === '2k-jpg' ? `${set.id}-2k` : set.id)
  if (!existsSync(folder)) {
    mkdirSync(folder, { recursive: true })
    const tar = process.platform === 'win32' ? join(process.env.SystemRoot ?? 'C:\\Windows', 'System32', 'tar.exe') : 'bsdtar'
    const run = spawnSync(tar, ['-xf', zip, '-C', folder], { stdio: 'inherit' })
    if (run.status !== 0) fail(`unpacking ${zip} failed`)
  }
  const names = readdirSync(folder)
  const maps = {}
  for (const [role, suffix] of Object.entries(AMBIENTCG_MAPS)) {
    const name = names.find((file) => file.endsWith(`_${suffix}.${extension}`))
    if (name) maps[role] = join(folder, name)
  }
  return maps
}

async function greyChannel(path, size, fallback) {
  if (!path) return Buffer.alloc(size * size, fallback)
  return sharp(path).resize(size, size, { kernel: 'lanczos3' }).removeAlpha().toColourspace('b-w').extractChannel(0).raw().toBuffer()
}

async function rgbChannels(path, size) {
  return sharp(path).resize(size, size, { kernel: 'lanczos3' }).removeAlpha().toColourspace('srgb').raw().toBuffer()
}

function interleave(size, channels) {
  const out = Buffer.alloc(size * size * 4)
  for (let i = 0; i < size * size; i += 1) {
    for (let c = 0; c < 4; c += 1) {
      const [buffer, stride, offset] = channels[c]
      out[i * 4 + c] = buffer[i * stride + offset]
    }
  }
  return out
}

/** Spreads a height map over 0–255 so parallax has the whole range; returns the stretched copy. */
function normalise(buffer) {
  let lo = 255
  let hi = 0
  for (const v of buffer) {
    if (v < lo) lo = v
    if (v > hi) hi = v
  }
  if (hi - lo < 4) return Buffer.alloc(buffer.length, 128)
  const out = Buffer.alloc(buffer.length)
  for (let i = 0; i < buffer.length; i += 1) out[i] = Math.round(((buffer[i] - lo) * 255) / (hi - lo))
  return out
}

const srgbToLinear = (v) => {
  const c = v / 255
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4
}

function averageLinear(rgb, size) {
  const sum = [0, 0, 0]
  for (let i = 0; i < size * size; i += 1) for (let c = 0; c < 3; c += 1) sum[c] += srgbToLinear(rgb[i * 3 + c])
  return sum.map((v) => Number((v / (size * size)).toFixed(5)))
}

async function writeAvif(raw, width, height, path, quality) {
  mkdirSync(dirname(path), { recursive: true })
  await sharp(raw, { raw: { width, height, channels: 4 } }).avif({ quality, chromaSubsampling: '4:4:4', effort: 5 }).toFile(path)
}

async function buildSet(set, lock) {
  console.log(`set ${set.key} (${set.source} ${set.id})`)
  const maps = set.source === 'polyhaven' ? await fetchPolyHavenSet(set, lock) : await fetchAmbientCgSet(set, lock)
  if (!maps.colour || !maps.normal) fail(`${set.id} has no colour or normal map`)
  const entry = { key: set.key, label: set.label, metres: set.metres, tint: set.tint, height: set.height, average: [0, 0, 0], tiers: {} }
  for (const size of set.tiers ?? sources.tiers) {
    const albedoPath = join(outDir, 'sets', set.key, String(size), 'albedo.avif')
    const detailPath = join(outDir, 'sets', set.key, String(size), 'detail.avif')
    const colour = await rgbChannels(maps.colour, size)
    if (size === sources.tiers[0]) entry.average = averageLinear(colour, size)
    const height = normalise(await greyChannel(maps.height, size, 128))
    await writeAvif(interleave(size, [[colour, 3, 0], [colour, 3, 1], [colour, 3, 2], [height, 1, 0]]), size, size, albedoPath, 72)
    const normal = await rgbChannels(maps.normal, size)
    const roughness = await greyChannel(maps.roughness, size, 200)
    const ao = await greyChannel(maps.ao, size, 255)
    await writeAvif(interleave(size, [[normal, 3, 0], [normal, 3, 1], [roughness, 1, 0], [ao, 1, 0]]), size, size, detailPath, 78)
    entry.tiers[size] = { albedo: relative(outDir, albedoPath).split(sep).join('/'), detail: relative(outDir, detailPath).split(sep).join('/') }
    console.log(`  ${size}: ${(statSync(albedoPath).size / 1048576).toFixed(2)} + ${(statSync(detailPath).size / 1048576).toFixed(2)} MB`)
  }
  return entry
}

/** Radiance .hdr (RGBE, new-style run-length scanlines) → Float32Array RGB. */
function readHdr(path) {
  const bytes = readFileSync(path)
  let offset = 0
  const line = () => {
    const end = bytes.indexOf(10, offset)
    const text = bytes.subarray(offset, end).toString('latin1')
    offset = end + 1
    return text
  }
  if (!line().startsWith('#?')) fail(`${path} is not a Radiance file`)
  for (let text = line(); text !== ''; text = line()) {
    if (text.startsWith('FORMAT=') && text !== 'FORMAT=32-bit_rle_rgbe') fail(`${path}: unsupported ${text}`)
  }
  const size = line().match(/^-Y (\d+) \+X (\d+)$/)
  if (!size) fail(`${path}: unsupported orientation`)
  const height = Number(size[1])
  const width = Number(size[2])
  const out = new Float32Array(width * height * 3)
  const scan = new Uint8Array(width * 4)
  for (let y = 0; y < height; y += 1) {
    if (bytes[offset] !== 2 || bytes[offset + 1] !== 2 || ((bytes[offset + 2] << 8) | bytes[offset + 3]) !== width) fail(`${path}: flat scanlines are not supported`)
    offset += 4
    for (let c = 0; c < 4; c += 1) {
      for (let x = 0; x < width; ) {
        let count = bytes[offset++]
        if (count > 128) {
          count -= 128
          const value = bytes[offset++]
          for (let i = 0; i < count; i += 1) scan[(x++) * 4 + c] = value
        } else {
          for (let i = 0; i < count; i += 1) scan[(x++) * 4 + c] = bytes[offset++]
        }
      }
    }
    for (let x = 0; x < width; x += 1) {
      const e = scan[x * 4 + 3]
      const f = e ? 2 ** (e - 136) : 0
      const o = (y * width + x) * 3
      out[o] = scan[x * 4] * f
      out[o + 1] = scan[x * 4 + 1] * f
      out[o + 2] = scan[x * 4 + 2] * f
    }
  }
  return { width, height, data: out }
}

/** Direction of an equirect pixel centre in the engine's frame (Y up; u = 0.5 + atan2(x, z) / 2π, v = acos(y) / π). */
function pixelDirection(x, y, width, height) {
  const phi = ((x + 0.5) / width - 0.5) * 2 * Math.PI
  const theta = ((y + 0.5) / height) * Math.PI
  return [Math.sin(theta) * Math.sin(phi), Math.cos(theta), Math.sin(theta) * Math.cos(phi)]
}

function analyseSky(image) {
  const { width, height, data } = image
  const lum = (i) => 0.2126 * data[i * 3] + 0.7152 * data[i * 3 + 1] + 0.0722 * data[i * 3 + 2]
  let peak = 0
  for (let i = 1; i < width * (height >> 1); i += 1) if (lum(i) > lum(peak)) peak = i
  const peakDir = pixelDirection(peak % width, Math.floor(peak / width), width, height)
  const cosCore = Math.cos((SUN_CORE_DEGREES * Math.PI) / 180)
  const cosFill = Math.cos((SUN_FILL_DEGREES * Math.PI) / 180)
  const cosRing = Math.cos(((SUN_FILL_DEGREES + 1.2) * Math.PI) / 180)
  const solid = (y) => ((2 * Math.PI) / width) * (Math.PI / height) * Math.sin(((y + 0.5) / height) * Math.PI)
  const rows = Math.ceil(((SUN_FILL_DEGREES + 2) / 180) * height) + 2
  const peakRow = Math.floor(peak / width)
  const ring = [0, 0, 0]
  let ringCount = 0
  const near = []
  for (let y = Math.max(0, peakRow - rows); y < Math.min(height, peakRow + rows); y += 1) {
    for (let x = 0; x < width; x += 1) {
      const d = pixelDirection(x, y, width, height)
      const c = d[0] * peakDir[0] + d[1] * peakDir[1] + d[2] * peakDir[2]
      if (c < cosRing) continue
      const i = y * width + x
      if (c < cosFill) {
        for (let k = 0; k < 3; k += 1) ring[k] += data[i * 3 + k]
        ringCount += 1
      } else near.push([i, c, y, d])
    }
  }
  for (let k = 0; k < 3; k += 1) ring[k] /= Math.max(ringCount, 1)
  const sun = [0, 0, 0]
  const centroid = [0, 0, 0]
  for (const [i, c, y, d] of near) {
    if (c < cosCore) continue
    const w = solid(y)
    for (let k = 0; k < 3; k += 1) sun[k] += Math.max(data[i * 3 + k] - ring[k], 0) * w
    const l = Math.max(lum(i) - (0.2126 * ring[0] + 0.7152 * ring[1] + 0.0722 * ring[2]), 0) * w
    for (let k = 0; k < 3; k += 1) centroid[k] += d[k] * l
  }
  for (const [i, c] of near) {
    const t = Math.min(Math.max((Math.acos(Math.min(c, 1)) * 180) / Math.PI / SUN_FILL_DEGREES, 0), 1)
    const keep = t ** 4
    for (let k = 0; k < 3; k += 1) data[i * 3 + k] = ring[k] + (Math.min(data[i * 3 + k], ring[k] * 4) - ring[k]) * keep
  }
  const length = Math.hypot(...centroid) || 1
  const sunDir = centroid.map((v) => v / length)
  let skyIrradiance = 0
  const ground = [0, 0, 0]
  let groundWeight = 0
  for (let y = 0; y < height; y += 1) {
    const w = solid(y)
    const cosZenith = Math.cos(((y + 0.5) / height) * Math.PI)
    for (let x = 0; x < width; x += 1) {
      const i = y * width + x
      if (cosZenith > 0) skyIrradiance += lum(i) * cosZenith * w
      else if (cosZenith < -0.1) {
        for (let k = 0; k < 3; k += 1) ground[k] += data[i * 3 + k] * w
        groundWeight += w
      }
    }
  }
  const sunLum = 0.2126 * sun[0] + 0.7152 * sun[1] + 0.0722 * sun[2]
  const horizontal = skyIrradiance + sunLum * Math.max(sunDir[1], 0)
  const scale = Math.PI / horizontal
  return {
    scale,
    sunDirection: sunDir.map((v) => Number(v.toFixed(5))),
    sunIrradiance: sun.map((v) => Number((v * scale).toFixed(5))),
    groundRadiance: ground.map((v) => Number(((v / groundWeight) * scale).toFixed(5))),
    skyShare: Number((skyIrradiance / horizontal).toFixed(4)),
  }
}

function downsample(image, factor) {
  if (factor === 1) return image
  const width = image.width / factor
  const height = Math.floor(image.height / factor)
  const out = new Float32Array(width * height * 3)
  const norm = 1 / (factor * factor)
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      for (let k = 0; k < 3; k += 1) {
        let sum = 0
        for (let dy = 0; dy < factor; dy += 1) for (let dx = 0; dx < factor; dx += 1) sum += image.data[((y * factor + dy) * image.width + x * factor + dx) * 3 + k]
        out[(y * width + x) * 3 + k] = sum * norm
      }
    }
  }
  return { width, height, data: out }
}

async function buildSky(sky, lock) {
  console.log(`sky ${sky.key} (${sky.id})`)
  const files = await fetchJson(`https://api.polyhaven.com/files/${sky.id}`)
  const entry = files.hdri?.['8k']?.hdr
  if (!entry) fail(`${sky.id} has no 8k .hdr`)
  const path = await download(entry.url, `polyhaven/hdri/${entry.url.split('/').pop()}`, lock, entry.md5)
  const image = readHdr(path)
  const info = analyseSky(image)
  for (let i = 0; i < image.data.length; i += 1) image.data[i] *= info.scale
  const keepRows = Math.round(image.height * ((90 - SKY_LOW_ELEVATION) / 180))
  const logs = [[], [], []]
  for (let i = 0; i < image.width * keepRows; i += 97) for (let k = 0; k < 3; k += 1) logs[k].push(Math.log2(Math.max(image.data[i * 3 + k], 1e-6)))
  const range = logs.map((values) => {
    values.sort((a, b) => a - b)
    return [values[Math.floor(values.length * 0.0005)] - 0.25, values[Math.floor(values.length * 0.99995)] + 0.25]
  })
  const out = { key: sky.key, label: sky.label, ...info, lowElevation: SKY_LOW_ELEVATION, logRange: range.map(([lo, hi]) => [Number(lo.toFixed(4)), Number(hi.toFixed(4))]), tiers: {} }
  delete out.scale
  for (const width of SKY_WIDTHS) {
    const scaled = downsample(image, image.width / width)
    const rows = Math.round(scaled.height * ((90 - SKY_LOW_ELEVATION) / 180))
    const raw = Buffer.alloc(width * rows * 4)
    let seed = 1
    for (let i = 0; i < width * rows; i += 1) {
      for (let k = 0; k < 3; k += 1) {
        seed = (seed * 1103515245 + 12345) & 0x7fffffff
        const [lo, hi] = range[k]
        const v = (Math.log2(Math.max(scaled.data[i * 3 + k], 1e-6)) - lo) / (hi - lo)
        raw[i * 4 + k] = Math.min(255, Math.max(0, Math.floor(v * 255 + seed / 0x7fffffff)))
      }
      raw[i * 4 + 3] = 255
    }
    const file = join(outDir, 'skies', sky.key, `${width}.avif`)
    await writeAvif(raw, width, rows, file, 82)
    out.tiers[width] = { file: relative(outDir, file).split(sep).join('/'), width, height: rows }
    console.log(`  ${width}×${rows}: ${(statSync(file).size / 1048576).toFixed(2)} MB`)
  }
  return out
}

function walk(dir) {
  if (!existsSync(dir)) return []
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

function scanFiles() {
  const files = {}
  for (const path of walk(outDir)) {
    const bytes = readFileSync(path)
    files[relative(outDir, path).split(sep).join('/')] = { sha: sha256(bytes), size: bytes.length }
  }
  return files
}

/** What `build` made for a source before, when neither the source nor its files have changed; else a fresh build, remembered. */
async function remembered(source, build) {
  const path = join(cacheDir, 'entries', `${source.key}.json`)
  const id = sha256(JSON.stringify([PIPELINE_VERSION, source]))
  try {
    const saved = JSON.parse(readFileSync(path, 'utf8'))
    if (saved.id === id && saved.files.every((file) => existsSync(join(outDir, file)))) return saved.entry
  } catch {}
  const entry = await build()
  const files = entry.mesh ? modelFiles([entry]) : Object.values(entry.tiers).flatMap((tier) => [tier.albedo, tier.detail])
  mkdirSync(dirname(path), { recursive: true })
  writeFileSync(path, JSON.stringify({ id, files, entry }))
  return entry
}

/** Runs `work` over the items a few at a time, keeping the results in the items' order. */
async function inParallel(items, work, afterEach) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: PARALLEL_BUILDS }, async () => {
    while (next < items.length) {
      const index = next
      next += 1
      results[index] = await work(items[index])
      afterEach()
    }
  }))
  return results
}

/** Windows refuses a write while another program (an indexer, git) has the file open for a moment. */
function writeWithRetry(path, text) {
  for (let attempt = 0; ; attempt++) {
    try {
      return writeFileSync(path, text)
    } catch (error) {
      if (attempt >= 20) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}

async function build() {
  const lock = readLock()
  mkdirSync(cacheDir, { recursive: true })
  const only = process.argv.find((arg) => arg.startsWith('--only='))?.slice(7).split(',')
  const previous = existsSync(clientManifestPath) ? JSON.parse(readFileSync(clientManifestPath, 'utf8')) : null
  const saveLock = () => writeWithRetry(lockPath, `${JSON.stringify(Object.fromEntries(Object.entries(lock).sort(([a], [b]) => (a < b ? -1 : 1))), null, 1)}\n`)
  const wanted = (key) => !(previous?.pipeline === PIPELINE_VERSION && only && !only.includes(key))
  const sets = await inParallel(sources.sets, async (set) => (wanted(set.key) ? null : previous.sets.find((s) => s.key === set.key)) ?? remembered(set, () => buildSet(set, lock)), saveLock)
  const skies = []
  for (const sky of sources.skies) {
    skies.push((wanted(sky.key) ? null : previous.skies.find((s) => s.key === sky.key)) ?? await buildSky(sky, lock))
    saveLock()
  }
  const helpers = { fail, fetchJson, writeAvif, download: (url, name, md5) => download(url, name, lock, md5) }
  const models = await inParallel(sources.models, async (model) =>
    (wanted(model.key) ? null : previous.models?.find((m) => m.key === model.key)) ?? remembered(model, () => buildModel(model, model.tiers ?? sources.modelTiers, outDir, helpers)), saveLock)
  writeFileSync(catalogPath, catalogSource(models))
  const people = await inParallel(sources.people, async (person) =>
    (wanted(person.key) ? null : previous.people?.find((p) => p.key === person.key)) ?? remembered(person, () => buildPerson(person, sources.modelTiers, cacheDir, outDir, helpers)), saveLock)
  mkdirSync(dirname(peoplePath), { recursive: true })
  writeFileSync(peoplePath, peopleSource(people))
  const files = scanFiles()
  const versions = Object.fromEntries(Object.entries(files).map(([path, file]) => [path, file.sha.slice(0, 16)]))
  writeFileSync(clientManifestPath, `${JSON.stringify({ pipeline: PIPELINE_VERSION, tiers: sources.tiers, modelTiers: sources.modelTiers, sets, skies, models, people, versions }, null, 1)}\n`)
  writeFileSync(serverManifestPath, `${JSON.stringify({ prefix: KEY_PREFIX, files }, null, 1)}\n`)
  const total = Object.values(files).reduce((sum, file) => sum + file.size, 0)
  console.log(`wrote ${Object.keys(files).length} files (${(total / 1048576).toFixed(1)} MB) and both manifests`)
}

function check() {
  let client
  let server
  try {
    client = JSON.parse(readFileSync(clientManifestPath, 'utf8'))
    server = JSON.parse(readFileSync(serverManifestPath, 'utf8'))
  } catch {
    fail('Home Builder asset manifests are missing; run node scripts/homebuilder-assets.mjs --build')
  }
  const problems = []
  const keys = (list) => list.map((item) => item.key).join(',')
  if (client.pipeline !== PIPELINE_VERSION) problems.push(`pipeline ${client.pipeline} is not ${PIPELINE_VERSION}`)
  if (keys(client.sets) !== keys(sources.sets)) problems.push('material sets differ from scripts/homebuilder/asset-sources.json')
  if (keys(client.skies) !== keys(sources.skies)) problems.push('skies differ from scripts/homebuilder/asset-sources.json')
  if (keys(client.models ?? []) !== keys(sources.models)) problems.push('models differ from scripts/homebuilder/asset-sources.json')
  for (const model of client.models ?? []) {
    const source = sources.models.find((entry) => entry.key === model.key)
    if (source && (source.mount !== model.mount || source.id !== model.source)) problems.push(`model ${model.key} differs from its source entry`)
  }
  if (keys(client.people ?? []) !== keys(sources.people)) problems.push('people differ from scripts/homebuilder/asset-sources.json')
  let people = ''
  try { people = readFileSync(peoplePath, 'utf8') } catch {}
  if (people.replace(/\r\n/g, '\n') !== peopleSource(client.people ?? [])) problems.push('native/src/walk/People.inc does not match the client manifest')
  let catalog = ''
  try { catalog = readFileSync(catalogPath, 'utf8') } catch {}
  if (catalog.replace(/\r\n/g, '\n') !== catalogSource(client.models ?? [])) problems.push('native/src/doc/Catalog.inc does not match the client manifest')
  const referenced = [
    ...client.sets.flatMap((set) => Object.values(set.tiers).flatMap((tier) => [tier.albedo, tier.detail])),
    ...client.skies.flatMap((sky) => Object.values(sky.tiers).map((tier) => tier.file)),
    ...modelFiles(client.models ?? []),
    ...modelFiles(client.people ?? []),
  ]
  for (const path of referenced) if (!server.files[path]) problems.push(`${path} is not in the server manifest`)
  for (const [path, file] of Object.entries(server.files)) {
    if (client.versions[path] !== file.sha.slice(0, 16)) problems.push(`${path} has a different version in the client manifest`)
  }
  if (Object.keys(client.versions).length !== Object.keys(server.files).length) problems.push('the manifests list different files')
  if (existsSync(outDir)) {
    const files = scanFiles()
    for (const [path, file] of Object.entries(files)) {
      const entry = server.files[path]
      if (!entry || entry.sha !== file.sha) problems.push(`${path} changed since the manifests were written`)
    }
  }
  if (problems.length) fail(`Home Builder assets are out of step:\n  ${problems.join('\n  ')}\nRun node scripts/homebuilder-assets.mjs --build (then --upload) and commit both manifests.`)
  console.log(`homebuilder assets: ${Object.keys(server.files).length} files in step`)
}

function namespaceIds() {
  const config = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
  const ids = [...config.matchAll(/"binding":\s*"FILES",\s*"id":\s*"([0-9a-f]{32})"/g)].map((match) => match[1])
  if (!ids.length) fail('no FILES KV namespace in wrangler.jsonc')
  return [...new Set(ids)]
}

function wrangler(args, input) {
  const run = spawnSync(process.platform === 'win32' ? 'npx.cmd' : 'npx', ['wrangler', ...args], {
    cwd: root, encoding: 'utf8', input, shell: process.platform === 'win32', maxBuffer: 64 * 1048576,
  })
  if (run.status !== 0) fail(`wrangler ${args.slice(0, 3).join(' ')} failed:\n${run.stderr}`)
  return run.stdout
}

function upload() {
  check()
  const { files } = JSON.parse(readFileSync(serverManifestPath, 'utf8'))
  const unique = [...new Map(Object.entries(files).map(([path, file]) => [file.sha, path])).entries()]
  for (const namespace of namespaceIds()) {
    const listed = JSON.parse(wrangler(['kv', 'key', 'list', '--namespace-id', namespace, '--prefix', KEY_PREFIX, '--remote']))
    const existing = new Set(listed.map((key) => key.name))
    const todo = unique.filter(([sha]) => !existing.has(KEY_PREFIX + sha))
    console.log(`namespace ${namespace}: ${todo.length} of ${unique.length} values to upload`)
    for (const [index, [sha, path]] of todo.entries()) {
      wrangler(['kv', 'key', 'put', '--namespace-id', namespace, '--remote', `${KEY_PREFIX}${sha}`, '--path', join(outDir, path)])
      console.log(`  ${index + 1}/${todo.length} ${path}`)
    }
  }
}

function seedLocal() {
  check()
  const { files } = JSON.parse(readFileSync(serverManifestPath, 'utf8'))
  const seen = new Set()
  for (const [path, file] of Object.entries(files)) {
    if (seen.has(file.sha)) continue
    seen.add(file.sha)
    wrangler(['kv', 'key', 'put', '--binding', 'FILES', '--local', '--preview', 'false', `${KEY_PREFIX}${file.sha}`, '--path', join(outDir, path)])
  }
  console.log(`homebuilder assets: ${seen.size} values in the local KV`)
}

if (process.argv.includes('--build')) await build()
else if (process.argv.includes('--upload')) upload()
else if (process.argv.includes('--local')) seedLocal()
else if (process.argv.includes('--check')) check()
else if (process.argv.includes('--clean-output')) rmSync(outDir, { recursive: true, force: true })
else fail('usage: node scripts/homebuilder-assets.mjs --build [--only=key,…] | --check | --upload | --local')
