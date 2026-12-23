/**
 * Pictures for the people (`people.mjs`), into `public/modules/rackreel/people/`:
 *
 *   node scripts/rackreel/people-textures.mjs <mpfb data dir> <packs dir> [skins|folds|hair|painted|fabrics|prints]
 *
 * skin-*       MakeHuman CC0 skins. The trunk, which is never bare in the module, is painted over with the skin's own even tone.
 * fold-*       how a garment is sewn: normals (red, green) and shading (blue: baked occlusion with stitching and fading, 0.6 = plain).
 * strands-*    hair, brows, lashes and beards as brightness and alpha, coloured by the page.
 * color-*      things that keep their own painted colours (shoes, eyes, teeth, frames).
 * fabric-*     cloth scans (Poly Haven, CC0) as weave brightness (red, 0.5 = plain) and normals (green, blue), tinted by the page.
 * print-*      plaids and camouflage, drawn here so they repeat.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import { findAsset, readObj } from './makehuman.mjs'
import { bare } from './people.mjs'
import { PIECES } from './people-pieces.mjs'
import { SCANS } from './scans.mjs'

const [data, packs, only = ''] = process.argv.slice(2)
const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', '..', 'public', 'modules', 'rackreel', 'people')
mkdirSync(OUT, { recursive: true })

export const SKINS = {
  'm-fair': 'young_caucasian_male', 'm-light': 'young_caucasian_male2', 'm-freckled': 'toigo_light_skin_male_freckles', 'm-ginger': 'toigo_light_skin_male_ginger', 'm-tan': 'toigo_light_skin_male_bronze', 'm-asian': 'young_asian_male', 'm-dark': 'young_african_male',
  'm-fair-mid': 'middleage_caucasian_male', 'm-asian-mid': 'middleage_asian_male', 'm-dark-mid': 'middleage_african_male', 'm-fair-old': 'old_caucasian_male', 'm-asian-old': 'old_asian_male', 'm-dark-old': 'old_african_male',
  'f-fair': 'young_caucasian_female', 'f-light': 'young_caucasian_female2', 'f-freckled': 'toigo_light_skin_female_freckles', 'f-ginger': 'toigo_light_skin_female_ginger', 'f-tan': 'toigo_light_skin_female_bronze', 'f-asian': 'young_asian_female', 'f-dark': 'young_african_female',
  'f-fair-mid': 'middleage_caucasian_female', 'f-asian-mid': 'middleage_asian_female', 'f-dark-mid': 'middleage_african_female', 'f-fair-old': 'old_caucasian_female', 'f-asian-old': 'old_asian_female', 'f-dark-old': 'old_african_female',
}
const EYES = { brown: 'brown', hazel: 'brownlight', green: 'green', blue: 'blue', grey: 'grey', ice: 'lightblue', deep: 'deepblue', teal: 'bluegreen' }
/** Pieces sewn from tinted cloth. `detail` keeps the source's stitching and fading; prints and logos are left behind. */
const SEWN = { 'tee': 0, 'tee-fitted': 0, 'longsleeve': 0, 'shirt': 0, 'shirt-fitted': 0, 'polo': 0, 'sweater': 0.6, 'tank-fitted': 0, 'jacket': 0.8, 'suit-jacket': 0.7, 'jeans': 0.85, 'jeans-fitted': 0.85, 'trousers': 0.6, 'leggings': 0.4, 'shorts-short': 0.8, 'bibs': 0.7, 'gloves': 0.3, 'fedora': 0.5, 'boots': 0.8, 'boots-tall': 0 }
const PAINTED = ['shoes', 'trail-shoes', 'teeth', 'glasses-frames', 'glasses-slim', 'glasses-wire']
const HAIRY = Object.keys(PIECES).filter((n) => /^(hair|brows|lashes|beard|moustache)/.test(n))
const FABRICS = { jersey: 'cotton_jersey', melange: 'jogging_melange', denim: 'denim_fabric_03', fleece: 'polar_fleece', sherpa: 'knitted_fleece', cord: 'ribbed_corduroy', leather: 'brown_leather', herringbone: 'poly_wool_herringbone', poplin: 'stretch_poplin', wool: 'caban', pique: 'waffle_pique_cotton', canvas: 'rough_linen', suede: 'scuba_suede' }

const wants = (part) => !only || only.split(',').includes(part)
const image = (path) => sharp(path, { limitInputPixels: false })
async function save(name, picture, sizes, options = {}) {
  for (const [label, size] of sizes) await picture.clone().resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).webp({ quality: 86, smartSubsample: true, effort: 5, alphaQuality: 92, ...options }).toFile(join(OUT, `${name}-${label}.webp`))
  console.log(name)
}

/** The pictures a material file names. */
function pictures(dir) {
  const out = {}
  const file = readdirSync(dir).filter((f) => f.endsWith('.mhmat'))[0]
  if (!file) return out
  for (const line of readFileSync(join(dir, file), 'utf8').split('\n')) {
    const m = /^(diffuse|normalmap|bumpmap|aomap)Texture\s+(.+?)\s*$/.exec(line.trim())
    if (m && existsSync(join(dir, m[2]))) out[m[1]] = join(dir, m[2])
  }
  const named = (re) => { const f = readdirSync(dir).find((x) => re.test(x)); return f && join(dir, f) }
  out.normalmap ??= named(/norm(al)?s?(_opengl)?\.(png|jpg)$/i)
  out.aomap ??= named(/_ao\.png$/i)
  return out
}

const S = 2048
const raw = (picture, channels) => picture.resize(S, S, { fit: 'fill' }).raw().toBuffer().then((b) => { if (b.length !== S * S * channels) throw new Error('channels'); return b })

async function fold(name, detail) {
  const dir = findAsset(packs, PIECES[name].kind ?? 'clothes', PIECES[name].from)
  const maps = pictures(dir)
  const normal = maps.normalmap ? await raw(image(maps.normalmap).removeAlpha().toColourspace('srgb'), 3) : null
  const ao = maps.aomap ? await raw(image(maps.aomap).removeAlpha().greyscale().toColourspace('b-w'), 1) : null
  const light = detail && maps.diffuse ? await raw(image(maps.diffuse).removeAlpha().greyscale().toColourspace('b-w'), 1) : null
  const alpha = light && (await image(maps.diffuse).metadata()).hasAlpha ? await raw(image(maps.diffuse).ensureAlpha().extractChannel(3), 1) : null
  let mean = 0, n = 0
  if (light) for (let i = 0; i < light.length; i += 7) if (light[i] > 4 && (!alpha || alpha[i] > 200)) { mean += (light[i] / 255) ** 2.2; n++ }
  mean = n ? mean / n : 1
  const out = Buffer.alloc(S * S * 3)
  for (let i = 0; i < S * S; i++) {
    out[i * 3] = normal ? normal[i * 3] : 128
    out[i * 3 + 1] = normal ? normal[i * 3 + 1] : 128
    const stitched = light ? Math.min(1.65, ((light[i] / 255) ** 2.2 / mean) ** (detail * 0.75)) : 1
    out[i * 3 + 2] = Math.min(255, 255 * 0.6 * stitched * (ao ? 0.35 + 0.65 * (ao[i] / 255) : 1))
  }
  await save(`fold-${name}`, sharp(out, { raw: { width: S, height: S, channels: 3 } }), [['2k', 2048], ['1k', 1024]], { quality: 88 })
}

async function strands(name) {
  const dir = findAsset(packs, PIECES[name].kind ?? 'clothes', PIECES[name].from)
  const { diffuse } = pictures(dir)
  const meta = await image(diffuse).metadata()
  const size = /^(brows|lashes)/.test(name) ? 512 : Math.min(2048, meta.width)
  const { data: px } = await image(diffuse).ensureAlpha().resize(size, size, { fit: 'fill' }).raw().toBuffer({ resolveWithObject: true })
  let mean = 0, n = 0
  const lum = (i) => 0.3 * px[i] + 0.59 * px[i + 1] + 0.11 * px[i + 2]
  for (let i = 0; i < px.length; i += 4) if (px[i + 3] > 128) { mean += lum(i); n++ }
  mean /= n || 1
  const out = Buffer.alloc(size * size * 4)
  for (let i = 0; i < px.length; i += 4) {
    const v = px[i + 3] > 8 && mean > 12 ? Math.min(255, 128 * (lum(i) / Math.max(mean, 6)) ** (/^hair/.test(name) ? 0.5 : 0.8)) : 118
    out[i] = out[i + 1] = out[i + 2] = v
    out[i + 3] = px[i + 3]
  }
  await save(`strands-${name}`, sharp(out, { raw: { width: size, height: size, channels: 4 } }), size === 512 ? [['1k', 512]] : [['2k', Math.min(size, 2048)], ['1k', Math.min(size, 1024)]], { quality: 82 })
}

async function skins() {
  const base = readObj(join(data, '3dobjs', 'base.obj'))
  const M = 1024, shown = new Uint8Array(M * M)
  for (const f of base.faces) {
    if (f.group !== 'body' || !f.corners.every(([i]) => bare(i))) continue
    const c = f.corners.map(([, t]) => [base.vt[t][0] * M, (1 - base.vt[t][1]) * M])
    for (let k = 1; k < c.length - 1; k++) {
      const [a, b, d] = [c[0], c[k], c[k + 1]], area = (b[0] - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (b[1] - a[1])
      for (let y = Math.floor(Math.min(a[1], b[1], d[1])); y <= Math.max(a[1], b[1], d[1]); y++) for (let x = Math.floor(Math.min(a[0], b[0], d[0])); x <= Math.max(a[0], b[0], d[0]); x++) {
        const u = ((x + 0.5 - a[0]) * (d[1] - a[1]) - (d[0] - a[0]) * (y + 0.5 - a[1])) / area, v = ((b[0] - a[0]) * (y + 0.5 - a[1]) - (x + 0.5 - a[0]) * (b[1] - a[1])) / area
        if (u >= -0.02 && v >= -0.02 && u + v <= 1.02 && x >= 0 && y >= 0 && x < M && y < M) shown[y * M + x] = 255
      }
    }
  }
  // Everything the module never draws is painted over; a few texels past the drawn skin stay, for the mipmaps.
  const { data: mask, info } = await sharp(Buffer.from(shown), { raw: { width: M, height: M, channels: 1 } }).blur(2.2).linear(3, 0).resize(S, S).extractChannel(0).raw().toBuffer({ resolveWithObject: true })
  if (info.channels !== 1) throw new Error('mask channels')
  for (const [id, asset] of Object.entries(SKINS)) {
    const { diffuse } = pictures(findAsset(packs, 'skins', asset))
    const px = await raw(image(diffuse).removeAlpha().toColourspace('srgb'), 3)
    const tone = [0, 0, 0]
    let n = 0
    // The even tone: the shins, plain skin in every one of these layouts.
    for (const f of base.faces) if (f.group === 'body' && f.corners.every(([i]) => { const p = base.v[i]; return p[1] < -4.4 && p[1] > -6.4 && p[2] > 0 })) for (const [, t] of f.corners) { const at = (Math.min(S - 1, Math.floor((1 - base.vt[t][1]) * S)) * S + Math.min(S - 1, Math.floor(base.vt[t][0] * S))) * 3; for (let k = 0; k < 3; k++) tone[k] += px[at + k]; n++ }
    for (let k = 0; k < 3; k++) tone[k] /= n
    for (let i = 0; i < S * S; i++) { const a = 1 - mask[i] / 255; if (a > 0) for (let k = 0; k < 3; k++) px[i * 3 + k] += (tone[k] - px[i * 3 + k]) * a }
    await save(`skin-${id}`, sharp(px, { raw: { width: S, height: S, channels: 3 } }), [['2k', 2048], ['1k', 1024]], { quality: 88 })
  }
}

async function fabric(id, scan) {
  const size = 1024
  const light = await image(join(SCANS, scan, 'Diffuse.jpg')).resize(size, size).greyscale().toColourspace('b-w').raw().toBuffer()
  const normal = await image(join(SCANS, scan, 'nor_gl.jpg')).resize(size, size).removeAlpha().raw().toBuffer()
  let mean = 0
  for (const v of light) mean += v
  mean /= light.length
  const out = Buffer.alloc(size * size * 3)
  for (let i = 0; i < size * size; i++) { out[i * 3] = Math.min(255, 128 * (light[i] / mean)); out[i * 3 + 1] = normal[i * 3]; out[i * 3 + 2] = normal[i * 3 + 1] }
  await save(`fabric-${id}`, sharp(out, { raw: { width: size, height: size, channels: 3 } }), [['1k', size]], { quality: 90 })
}

const hash = (x, y, s) => { let h = Math.imul(x, 374761393) ^ Math.imul(y, 668265263) ^ Math.imul(s, 1274126177); h = Math.imul(h ^ (h >>> 13), 1103515245); return ((h ^ (h >>> 16)) >>> 0) / 4294967296 }
/** Value noise that repeats every `cells`. */
function noise(x, y, cells, seed) {
  const ix = Math.floor(x), iy = Math.floor(y), fx = x - ix, fy = y - iy, u = fx * fx * (3 - 2 * fx), v = fy * fy * (3 - 2 * fy)
  const at = (a, b) => hash(((a % cells) + cells) % cells, ((b % cells) + cells) % cells, seed)
  return (at(ix, iy) * (1 - u) + at(ix + 1, iy) * u) * (1 - v) + (at(ix, iy + 1) * (1 - u) + at(ix + 1, iy + 1) * u) * v
}
const clouds = (x, y, cells, seed) => noise(x * cells, y * cells, cells, seed) * 0.55 + noise(x * cells * 2, y * cells * 2, cells * 2, seed + 1) * 0.28 + noise(x * cells * 5, y * cells * 5, cells * 5, seed + 2) * 0.17

/** [colour, from, to] stripes across one repeat, the same both ways, woven as a twill so crossings show both yarns. */
const PLAIDS = {
  'plaid-red': [[150, 22, 26], [[24, 20, 22], 0, 0.5]],
  'plaid-lumber': [[142, 24, 28], [[22, 20, 24], 0.05, 0.38], [[216, 200, 170], 0.66, 0.69], [[22, 20, 24], 0.74, 0.8]],
  'plaid-green': [[38, 70, 48], [[18, 26, 34], 0.04, 0.34], [[196, 170, 84], 0.6, 0.63], [[18, 26, 34], 0.7, 0.78]],
  'plaid-blue': [[44, 70, 112], [[18, 24, 42], 0.06, 0.36], [[206, 210, 214], 0.58, 0.62], [[122, 34, 40], 0.76, 0.8]],
  'plaid-autumn': [[166, 98, 40], [[74, 44, 28], 0.05, 0.34], [[222, 196, 140], 0.6, 0.64], [[60, 70, 44], 0.74, 0.84]],
  'plaid-grey': [[122, 124, 128], [[42, 44, 48], 0.05, 0.35], [[210, 210, 210], 0.62, 0.65], [[70, 30, 34], 0.78, 0.81]],
  'gingham': [[232, 234, 238], [[92, 124, 170], 0, 0.5]],
}
/** Layers of blots, darkest last: colour, cells across, how much of the cloth they take. */
const CAMOS = {
  'camo-woodland': [[112, 106, 72], [[70, 82, 46], 5, 0.42], [[72, 52, 36], 6, 0.33], [[30, 30, 26], 8, 0.2]],
  'camo-timber': [[128, 114, 92], [[92, 78, 60], 7, 0.4], [[60, 50, 40], 9, 0.26], [[86, 96, 58], 11, 0.18], [[32, 28, 24], 13, 0.13]],
  'camo-marsh': [[168, 148, 104], [[128, 106, 68], 7, 0.4], [[96, 82, 52], 10, 0.26], [[60, 54, 38], 13, 0.14]],
  'camo-snow': [[222, 224, 226], [[176, 180, 186], 6, 0.36], [[122, 124, 126], 9, 0.2], [[66, 64, 62], 13, 0.09]],
  'camo-blaze': [[226, 88, 22], [[196, 68, 14], 6, 0.36], [[88, 46, 24], 9, 0.2], [[30, 24, 20], 12, 0.12]],
}
async function prints() {
  const size = 1024
  const write = (name, paint) => { const out = Buffer.alloc(size * size * 3); for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) { const c = paint(x, y); for (let k = 0; k < 3; k++) out[(y * size + x) * 3 + k] = Math.max(0, Math.min(255, c[k])) } return save(`print-${name}`, sharp(out, { raw: { width: size, height: size, channels: 3 } }), [['1k', size]], { quality: 88 }) }
  for (const [name, [ground, ...stripes]] of Object.entries(PLAIDS)) {
    const repeats = name === 'gingham' ? 16 : 2
    const yarn = (t) => { const s = (t * repeats) % 1; const hit = stripes.find(([, a, b]) => s >= a && s < b); return hit ? hit[0] : ground }
    await write(name, (x, y) => { const over = ((x + y) >> 2) & 1, warp = yarn(x / size), weft = yarn(y / size), wear = 0.93 + 0.14 * hash(x >> 1, y >> 1, 5); return [0, 1, 2].map((k) => (over ? warp[k] * 0.72 + weft[k] * 0.28 : weft[k] * 0.72 + warp[k] * 0.28) * wear) })
  }
  for (const [name, [ground, ...layers]] of Object.entries(CAMOS)) {
    const cut = layers.map(([, cells, share], n) => { const v = []; for (let i = 0; i < 4000; i++) v.push(clouds(hash(i, 1, 9), hash(i, 2, 9), cells, 20 + n * 7)); v.sort((a, b) => b - a); return v[Math.floor(share * 4000)] })
    await write(name, (x, y) => {
      const u = x / size, v = y / size
      let c = ground
      const stretch = name === 'camo-marsh' || name === 'camo-timber'
      layers.forEach(([colour, cells], n) => { const w = stretch ? noise(u * cells * 6, v * cells, cells * 6, 60 + n) * 0.5 + clouds(u, v, cells, 20 + n * 7) * 0.5 : clouds(u, v, cells, 20 + n * 7); if (w > (stretch ? cut[n] * 0.5 + 0.29 : cut[n])) c = colour })
      const wear = 0.94 + 0.12 * hash(x >> 1, y >> 1, 5)
      return c.map((k) => k * wear)
    })
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const jobs = []
  if (wants('skins')) jobs.push(skins())
  if (wants('folds')) jobs.push((async () => { for (const [n, d] of Object.entries(SEWN)) await fold(n, d) })())
  if (wants('hair')) jobs.push((async () => { for (const n of HAIRY) await strands(n) })())
  if (wants('painted')) jobs.push((async () => {
    for (const n of PAINTED) { const m = pictures(findAsset(packs, PIECES[n].kind ?? 'clothes', PIECES[n].from)); await save(`color-${n}`, image(m.diffuse).ensureAlpha(), n.startsWith('glasses') ? [['1k', 32]] : [['1k', 1024]]) }
    for (const [id, file] of Object.entries(EYES)) await save(`eye-${id}`, image(join(packs, 'makehuman_system_assets', 'eyes', 'materials', `${file}_eye.png`)).flatten({ background: '#e9e4df' }), [['1k', 1024]], { quality: 92 })
  })())
  if (wants('fabrics')) jobs.push((async () => { for (const [id, scan] of Object.entries(FABRICS)) await fabric(id, scan) })())
  if (wants('prints')) jobs.push(prints())
  await Promise.all(jobs)
}
