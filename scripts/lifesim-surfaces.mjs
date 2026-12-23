#!/usr/bin/env node
/**
 * Packs the surfaces Blender bakes for Life Sim (scripts/lifesim-surfaces/*.py) the way Home Builder's scans are packed:
 * `albedo.avif` holds sRGB colour with height in alpha, `detail.avif` the DirectX normal's X and Y, roughness and ambient
 * occlusion, at 1024, 2048 and 4096 pixels. Writes public/textures/lifesim/<key>/<tier>/ and
 * modules-src/foxlake/surfaces/baked.json (sizes, average colours and a hash of each file for its address).
 *
 *   node scripts/lifesim-surfaces.mjs <folder with <key>/{colour,normal,height,ao}.png> [key ...]
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import sharp from 'sharp'

const root = resolve(import.meta.dirname, '..')
/** `scan` names a scan already in the repo (modules-src/quarry/assets-src/polyhaven, Poly Haven, CC0) to pack in place of a baked one. */
const SURFACES = { 'forest-floor': { metres: 2 }, 'broomed-concrete': { metres: 2, quality: 48 }, granite: { metres: 4, scan: 'rock_face' }, 'bark-oak': { metres: 1.6 }, 'bark-pine': { metres: 1.6 }, 'bark-birch': { metres: 1.6 } }
const TIERS = [1024, 2048, 4096]
const [from, ...only] = process.argv.slice(2)
if (!from) throw new Error('usage: lifesim-surfaces.mjs <baked folder> [key ...]')
const listPath = join(root, 'modules-src/foxlake/surfaces/baked.json')
const list = existsSync(listPath) ? JSON.parse(readFileSync(listPath, 'utf8')) : {}
sharp.cache(false)

/** A baked 16-bit linear picture at one size, as numbers 0..1. */
async function read(path, size) {
  const { data, info } = await sharp(path, { limitInputPixels: false }).toColourspace('rgb16').resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).removeAlpha().raw({ depth: 'ushort' }).toBuffer({ resolveWithObject: true })
  const wide = new Uint16Array(data.buffer, data.byteOffset, data.byteLength / 2)
  return { at: (i, c) => wide[i * info.channels + Math.min(c, info.channels - 1)] / 65535 }
}

const srgb = (v) => (v <= 0.0031308 ? v * 12.92 : 1.055 * v ** (1 / 2.4) - 0.055)
const byte = (v) => Math.max(0, Math.min(255, Math.round(v * 255)))

for (const [key, { metres, scan, quality: detailQuality = 62 }] of Object.entries(SURFACES)) {
  const folder = join(from, key)
  if ((only.length && !only.includes(key)) || (!scan && !existsSync(folder))) continue
  const path = (n) => (scan ? join(root, 'modules-src/quarry/assets-src/polyhaven', `${scan}_${{ colour: 'diff', normal: 'nor', height: 'disp', ao: 'arm' }[n]}.jpg`) : join(folder, `${n}.png`))
  const entry = { metres, average: [0, 0, 0], tiers: {} }
  for (const size of TIERS) {
    const [colour, normal, height, ao] = await Promise.all(['colour', 'normal', 'height', 'ao'].map((n) => read(path(n), size)))
    const pixels = size * size
    const albedo = Buffer.alloc(pixels * 4), detail = Buffer.alloc(pixels * 4)
    const sum = [0, 0, 0]
    for (let i = 0; i < pixels; i++) {
      for (let c = 0; c < 3; c++) {
        const v = scan ? colour.at(i, c) ** 2.2 : colour.at(i, c)
        sum[c] += v
        albedo[i * 4 + c] = byte(srgb(v))
      }
      albedo[i * 4 + 3] = byte(height.at(i, 0))
      detail[i * 4] = byte(normal.at(i, 0))
      detail[i * 4 + 1] = byte(1 - normal.at(i, 1))
      detail[i * 4 + 2] = 242
      detail[i * 4 + 3] = byte(ao.at(i, 0))
    }
    if (size === TIERS[0]) entry.average = sum.map((v) => Number((v / pixels).toFixed(5)))
    const dir = join(root, 'public/textures/lifesim', key, String(size))
    mkdirSync(dir, { recursive: true })
    const files = {}
    for (const [name, raw, quality] of [['albedo', albedo, 72], ['detail', detail, detailQuality]]) {
      const out = await sharp(raw, { raw: { width: size, height: size, channels: 4 } }).avif({ quality, chromaSubsampling: '4:4:4', effort: 5 }).toBuffer()
      writeFileSync(join(dir, `${name}.avif`), out)
      files[name] = `/textures/lifesim/${key}/${size}/${name}.avif?v=${createHash('sha256').update(out).digest('hex').slice(0, 12)}`
      console.log(key, size, name, `${(out.length / 1048576).toFixed(2)} MB`)
    }
    entry.tiers[size] = files
  }
  list[key] = entry
}
writeFileSync(listPath, `${JSON.stringify(list, null, 1)}\n`)
