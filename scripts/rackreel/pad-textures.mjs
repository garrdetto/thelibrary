/**
 * Fills the space between a model texture's islands with their own edge colors, so smaller mipmaps don't pull the background in as dark specks
 * and seams. Islands come from the model's UVs. Run after `build-models.py` writes a texture:
 *   node scripts/rackreel/pad-textures.mjs deer bear fish-perch
 */
import { readFileSync, existsSync, writeFileSync } from 'node:fs'
import { gunzipSync } from 'node:zlib'
import sharp from 'sharp'

const dir = 'public/modules/rackreel/models'
const align = (n) => Math.ceil(n / 4) * 4

/** [uvs, indices] of every part in `model` that wears `tex:<name>`. */
export function islands(model, name) {
  const raw = readFileSync(model), file = raw[0] === 0x1f && raw[1] === 0x8b ? gunzipSync(raw) : raw
  const skinned = model.endsWith('.rrs')
  const length = file.readUInt32LE(4)
  const { parts } = JSON.parse(file.subarray(8, 8 + length).toString('utf8'))
  const out = []
  for (const part of parts) {
    if (part.material !== `tex:${name}`) continue
    const v = part.vertices
    let at = 8 + length + part.offset
    at += skinned ? v * 12 + align(v * 3) : align(v * 15) + v * 4
    const uv = Float32Array.from({ length: v * 2 }, (_, i) => file.readFloatLE(at + i * 4))
    at += v * 8 + (skinned ? v * 8 : 0)
    const index = Uint32Array.from({ length: part.indices }, (_, i) => (part.wide ? file.readUInt32LE(at + i * 4) : file.readUInt16LE(at + i * 2)))
    out.push([uv, index])
  }
  return out
}

function cover(list, size) {
  const mask = new Uint8Array(size * size)
  for (const [uv, index] of list) for (let t = 0; t < index.length; t += 3) {
    const [a, b, c] = [0, 1, 2].map((k) => [uv[index[t + k] * 2] * size, (1 - uv[index[t + k] * 2 + 1]) * size])
    const area = (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0])
    if (Math.abs(area) < 1e-9) continue
    const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(size - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
    const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(size - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
    for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
      const px = x + 0.5, py = y + 0.5
      const u = ((b[0] - px) * (c[1] - py) - (b[1] - py) * (c[0] - px)) / area, w = ((c[0] - px) * (a[1] - py) - (c[1] - py) * (a[0] - px)) / area
      if (u >= 0 && w >= 0 && u + w <= 1) mask[y * size + x] = 1
    }
  }
  return mask
}

/** Averages covered pixels down a pyramid, then fills each uncovered one from the first level that has color. */
export function pad(rgb, mask, size) {
  const levels = [{ size, color: Float32Array.from(rgb), weight: Float32Array.from(mask) }]
  while (levels.at(-1).size > 1) {
    const { size: s, color, weight } = levels.at(-1), h = s >> 1
    const next = { size: h, color: new Float32Array(h * h * 3), weight: new Float32Array(h * h) }
    for (let y = 0; y < h; y++) for (let x = 0; x < h; x++) {
      let w = 0
      const sum = [0, 0, 0]
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
        const i = (y * 2 + dy) * s + x * 2 + dx
        w += weight[i]
        for (let k = 0; k < 3; k++) sum[k] += color[i * 3 + k] * weight[i]
      }
      const i = y * h + x
      if (w > 0) for (let k = 0; k < 3; k++) next.color[i * 3 + k] = sum[k] / w
      next.weight[i] = w > 0 ? 1 : 0
    }
    levels.push(next)
  }
  for (let l = levels.length - 2; l >= 0; l--) {
    const { size: s, color, weight } = levels[l], up = levels[l + 1]
    for (let y = 0; y < s; y++) for (let x = 0; x < s; x++) {
      const i = y * s + x
      if (weight[i] > 0) continue
      const j = Math.min(up.size - 1, y >> 1) * up.size + Math.min(up.size - 1, x >> 1)
      for (let k = 0; k < 3; k++) color[i * 3 + k] = up.color[j * 3 + k]
    }
  }
  return Buffer.from(levels[0].color.map((v) => Math.max(0, Math.min(255, Math.round(v)))))
}

if (process.argv[1]?.endsWith('pad-textures.mjs')) {
  await Promise.all(process.argv.slice(2).map(async (name) => {
    const picture = `${dir}/${name}.webp`
    const list = [`${dir}/${name}.rrs`, `${dir}/${name}.rrm`].filter((f) => existsSync(f)).flatMap((f) => islands(f, name))
    if (!list.length) throw new Error(`no model wears ${name}`)
    const { data, info } = await sharp(readFileSync(picture)).removeAlpha().raw().toBuffer({ resolveWithObject: true })
    if (info.width !== info.height || info.width & (info.width - 1)) throw new Error(`${name} is ${info.width} x ${info.height}`)
    const mask = cover(list, info.width)
    const share = mask.reduce((a, b) => a + b, 0) / mask.length
    writeFileSync(picture, await sharp(pad(data, mask, info.width), { raw: { width: info.width, height: info.height, channels: 3 } }).webp({ quality: 90, smartSubsample: true }).toBuffer())
    console.log(`${name}: ${info.width}, ${(share * 100).toFixed(0)}% covered`)
  }))
}
