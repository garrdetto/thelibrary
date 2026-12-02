// Draws the paint layout sheets the picture maker paints on (scripts/pc-bridge/paint-layouts/<layout>.png) and the
// panel list the PC worker squares its answer up with (layouts.json), from the vehicles' own geometry:
//   node_modules/.bin/tsx modules-src/shorttrack/tools/skin-layouts.mts
// Run it again after the stock car's model, the truck's shape or shared/SkinLayout.ts changes.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'
import * as THREE from 'three'
import { TM } from '../truck-model.js'
import { SKIN_LAYOUTS, SKIN_LAYOUT_IDS, SKIN_SHEET, type SkinLayout, type SkinLayoutId, type SkinPanelName } from '../shared/SkinLayout'

const here = dirname(fileURLToPath(import.meta.url))
const root = resolve(here, '..', '..', '..')
const outDir = join(root, 'scripts', 'pc-bridge', 'paint-layouts')
const SS = 2

const NONE = 0, BODY = 1, GLASS = 2, WHEEL = 3, TRIM = 4
type Part = { positions: Float32Array; index: ArrayLike<number>; cat: number }

function carParts(): Part[] {
  const file = readFileSync(join(root, 'public', 'modules', 'shorttrack-car.bin'))
  const buf = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength)
  const dv = new DataView(buf), jl = dv.getUint32(4, true)
  const meta = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 8, jl))) as { uv: boolean; parts: { v: number; i: number; i32?: boolean; center: number[] | null; lo: number[]; hi: number[]; groups: [number, number, number][] }[] }
  let o = 8 + jl
  const take = <T extends ArrayBufferView>(make: (b: ArrayBuffer, o: number, n: number) => T, bytes: number, n: number): T => { const a = make(buf, o, n); o += Math.ceil(n * bytes / 4) * 4; return a }
  const cats = [BODY, GLASS, GLASS, WHEEL, WHEEL, TRIM]
  const out: Part[] = []
  for (const p of meta.parts) {
    const q = take((b, at, n) => new Int16Array(b, at, n), 2, p.v * 3)
    take((b, at, n) => new Int8Array(b, at, n), 1, p.v * 3)
    take((b, at, n) => new Uint8Array(b, at, n), 1, p.v)
    if (meta.uv) take((b, at, n) => new Uint16Array(b, at, n), 2, p.v * 2)
    const idx = p.i32 ? take((b, at, n) => new Uint32Array(b, at, n), 4, p.i) : take((b, at, n) => new Uint16Array(b, at, n), 2, p.i)
    const positions = new Float32Array(p.v * 3), c = p.center ?? [0, 0, 0]
    for (let i = 0; i < p.v; i++) for (let k = 0; k < 3; k++) positions[i * 3 + k] = p.lo[k] + (q[i * 3 + k] + 32768) / 65535 * (p.hi[k] - p.lo[k]) + c[k]
    for (const [start, count, material] of p.groups) out.push({ positions, index: Array.prototype.slice.call(idx, start, start + count), cat: cats[material] ?? TRIM })
  }
  return out
}

function truckParts(): Part[] {
  const { group } = TM.buildTruck(THREE, {}) as { group: THREE.Group }
  group.updateMatrixWorld(true)
  const catOf = (name: string) => name === 'Paint' ? BODY : name === 'Glass' ? GLASS : name === 'Tire' || name === 'Rim' ? WHEEL : TRIM
  const out: Part[] = []
  group.traverse(object => {
    const mesh = object as THREE.Mesh
    if (!mesh.isMesh) return
    const geo = mesh.geometry, src = geo.attributes.position, positions = new Float32Array(src.count * 3), v = new THREE.Vector3()
    for (let i = 0; i < src.count; i++) { v.fromBufferAttribute(src, i).applyMatrix4(mesh.matrixWorld); positions[i * 3] = v.x; positions[i * 3 + 1] = v.y; positions[i * 3 + 2] = v.z }
    const index = geo.index ? Array.from(geo.index.array) : Array.from({ length: src.count }, (_, i) => i)
    const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material]
    const groups = geo.groups.length ? geo.groups : [{ start: 0, count: index.length, materialIndex: 0 }]
    for (const g of groups) out.push({ positions, index: index.slice(g.start, g.start + g.count), cat: catOf(materials[g.materialIndex ?? 0]?.name ?? '') })
  })
  return out
}

type Projector = (x: number, y: number, z: number) => [number, number, number]

/** Fills a w×h grid with the category of the nearest surface along the view (smaller depth is nearer). */
function raster(parts: Part[], w: number, h: number, project: Projector) {
  const cat = new Uint8Array(w * h), depth = new Float32Array(w * h).fill(Infinity)
  for (const part of parts) {
    const p = part.positions, ix = part.index
    for (let t = 0; t + 2 < ix.length; t += 3) {
      const a = project(p[ix[t] * 3], p[ix[t] * 3 + 1], p[ix[t] * 3 + 2]), b = project(p[ix[t + 1] * 3], p[ix[t + 1] * 3 + 1], p[ix[t + 1] * 3 + 2]), c = project(p[ix[t + 2] * 3], p[ix[t + 2] * 3 + 1], p[ix[t + 2] * 3 + 2])
      const area = (b[0] - a[0]) * (c[1] - a[1]) - (c[0] - a[0]) * (b[1] - a[1])
      if (Math.abs(area) < 1e-9) continue
      const x0 = Math.max(0, Math.floor(Math.min(a[0], b[0], c[0]))), x1 = Math.min(w - 1, Math.ceil(Math.max(a[0], b[0], c[0])))
      const y0 = Math.max(0, Math.floor(Math.min(a[1], b[1], c[1]))), y1 = Math.min(h - 1, Math.ceil(Math.max(a[1], b[1], c[1])))
      for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) {
        const px = x + 0.5, py = y + 0.5
        const w0 = ((b[0] - px) * (c[1] - py) - (c[0] - px) * (b[1] - py)) / area, w1 = ((c[0] - px) * (a[1] - py) - (a[0] - px) * (c[1] - py)) / area, w2 = 1 - w0 - w1
        if (w0 < -1e-4 || w1 < -1e-4 || w2 < -1e-4) continue
        const d = w0 * a[2] + w1 * b[2] + w2 * c[2], at = y * w + x
        if (d < depth[at]) { depth[at] = d; cat[at] = part.cat }
      }
    }
  }
  return cat
}

/** Smooths a decimated model's ragged edges: each cell takes the commonest category around it. */
function tidy(cat: Uint8Array, w: number, h: number, radius: number, passes: number) {
  let src = cat
  for (let pass = 0; pass < passes; pass++) {
    const out = new Uint8Array(w * h), count = new Uint16Array(8)
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      count.fill(0)
      for (let dy = -radius; dy <= radius; dy++) for (let dx = -radius; dx <= radius; dx++) {
        const nx = Math.min(w - 1, Math.max(0, x + dx)), ny = Math.min(h - 1, Math.max(0, y + dy))
        count[src[ny * w + nx]]++
      }
      let best = src[y * w + x]
      for (let k = 0; k < 8; k++) if (count[k] > count[best]) best = k
      out[y * w + x] = best
    }
    src = out
  }
  return src
}

/** Wheels as plain discs (tyre and rim), over whatever the model's own wheels left. */
function discs(cat: Uint8Array, w: number, h: number, wheels: { u: number; v: number; ru: number; rv: number }[]) {
  for (const wheel of wheels) for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const d = Math.hypot(((x + 0.5) / w - wheel.u) / wheel.ru, ((y + 0.5) / h - wheel.v) / wheel.rv)
    if (d <= 1) cat[y * w + x] = d <= 0.62 ? TRIM : WHEEL
  }
}

const FILL: Record<number, [number, number, number]> = { [NONE]: [255, 255, 255], [BODY]: [255, 255, 255], [GLASS]: [207, 216, 227], [WHEEL]: [150, 156, 165], [TRIM]: [232, 235, 239] }
const LINE: [number, number, number] = [96, 104, 116]
const ZONE: [number, number, number] = [150, 158, 170]
const SHEET: [number, number, number] = [74, 82, 94]

function drawPanel(px: Uint8Array, W: number, at: { x: number; y: number; w: number; h: number }, cat: Uint8Array, zone: { x: number; y: number; w: number; h: number } | null) {
  const { w, h } = at
  const set = (x: number, y: number, c: [number, number, number]) => { const o = ((at.y + y) * W + at.x + x) * 4; px[o] = c[0]; px[o + 1] = c[1]; px[o + 2] = c[2]; px[o + 3] = 255 }
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const here = cat[y * w + x]
    let edge = false
    for (let dy = -1; dy <= 1 && !edge; dy++) for (let dx = -1; dx <= 1; dx++) {
      const nx = x + dx, ny = y + dy
      if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue
      if (cat[ny * w + nx] !== here) { edge = true; break }
    }
    set(x, y, edge ? LINE : FILL[here])
  }
  if (zone) {
    const dash = 9 * SS, t = SS
    const x0 = Math.round(zone.x), y0 = Math.round(zone.y), x1 = Math.round(zone.x + zone.w), y1 = Math.round(zone.y + zone.h)
    for (let x = x0; x <= x1; x++) if (Math.floor((x - x0) / dash) % 2 === 0) for (let k = 0; k < t; k++) { if (y0 + k >= 0 && y0 + k < h && x >= 0 && x < w) set(x, y0 + k, ZONE); if (y1 - k >= 0 && y1 - k < h && x >= 0 && x < w) set(x, y1 - k, ZONE) }
    for (let y = y0; y <= y1; y++) if (Math.floor((y - y0) / dash) % 2 === 0) for (let k = 0; k < t; k++) { if (x0 + k >= 0 && x0 + k < w && y >= 0 && y < h) set(x0 + k, y, ZONE); if (x1 - k >= 0 && x1 - k < w && y >= 0 && y < h) set(x1 - k, y, ZONE) }
  }
}

type Wheel = { x: number; y: number; r: number }

async function sheet(id: SkinLayoutId, layout: SkinLayout, parts: Part[], wheels: Wheel[] | null) {
  const W = SKIN_SHEET.width * SS, H = SKIN_SHEET.height * SS, px = new Uint8Array(W * H * 4)
  for (let i = 0; i < W * H; i++) { px[i * 4] = SHEET[0]; px[i * 4 + 1] = SHEET[1]; px[i * 4 + 2] = SHEET[2]; px[i * 4 + 3] = 255 }
  const s = layout.side, t = layout.top
  const views: Record<SkinPanelName, Projector> = {
    L: (x, y, z) => [(s.x1 - x) / (s.x1 - s.x0), (s.y1 - y) / (s.y1 - s.y0), z],
    R: (x, y, z) => [(x - s.x0) / (s.x1 - s.x0), (s.y1 - y) / (s.y1 - s.y0), -z],
    T: (x, y, z) => [(x - t.x0) / (t.x1 - t.x0), (z - t.z0) / (t.z1 - t.z0), -y],
  }
  for (const name of ['L', 'R', 'T'] as SkinPanelName[]) {
    const p = layout.panels[name], w = p.w * SS, h = p.h * SS, view = views[name]
    let cat = raster(parts, w, h, (x, y, z) => { const [u, v, d] = view(x, y, z); return [u * w, v * h, d] })
    if (wheels) {
      cat = tidy(cat, w, h, 3, 2)
      if (name !== 'T') discs(cat, w, h, wheels.map(wheel => { const [u, v] = view(wheel.x, wheel.y, 0); return { u, v, ru: wheel.r / (s.x1 - s.x0), rv: wheel.r / (s.y1 - s.y0) } }))
    }
    let zone: { x: number; y: number; w: number; h: number } | null = null
    if (name === 'T') { const n = layout.numbers.roof, [u0, v0] = view(n.x - n.w / 2, 0, n.z - n.h / 2), [u1, v1] = view(n.x + n.w / 2, 0, n.z + n.h / 2); zone = { x: Math.min(u0, u1) * w, y: Math.min(v0, v1) * h, w: Math.abs(u1 - u0) * w, h: Math.abs(v1 - v0) * h } }
    else { const n = layout.numbers.door, [u0, v0] = view(n.x - n.w / 2, n.y + n.h / 2, 0), [u1, v1] = view(n.x + n.w / 2, n.y - n.h / 2, 0); zone = { x: Math.min(u0, u1) * w, y: Math.min(v0, v1) * h, w: Math.abs(u1 - u0) * w, h: Math.abs(v1 - v0) * h } }
    drawPanel(px, W, { x: p.x * SS, y: p.y * SS, w, h }, cat, zone)
  }
  const label = (text: string, panel: SkinPanelName) => { const p = layout.panels[panel]; return `<text x="${p.x}" y="${p.y - 13}" font-family="Arial, Helvetica, sans-serif" font-size="24" font-weight="700" fill="#ffffff">${text}</text>` }
  const frame = (panel: SkinPanelName) => { const p = layout.panels[panel]; return `<rect x="${p.x - 1.5}" y="${p.y - 1.5}" width="${p.w + 3}" height="${p.h + 3}" fill="none" stroke="#111827" stroke-width="3"/>` }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${SKIN_SHEET.width}" height="${SKIN_SHEET.height}">${label('LEFT SIDE  ·  front of the vehicle is on the left', 'L')}${label('RIGHT SIDE  ·  front of the vehicle is on the right', 'R')}${label('TOP  ·  seen from above, front on the right  ·  hood lettering faces the front', 'T')}${frame('L')}${frame('R')}${frame('T')}</svg>`
  const base = await sharp(Buffer.from(px.buffer), { raw: { width: W, height: H, channels: 4 } }).resize(SKIN_SHEET.width, SKIN_SHEET.height, { kernel: 'lanczos3' }).png().toBuffer()
  const file = join(outDir, `${id}.png`)
  await sharp(base).composite([{ input: Buffer.from(svg), top: 0, left: 0 }]).removeAlpha().png({ compressionLevel: 9 }).toFile(file)
  return file
}

mkdirSync(outDir, { recursive: true })
const parts: Record<SkinLayoutId, () => Part[]> = { car: carParts, truck: truckParts }
const CAR_WHEELS: Wheel[] = [{ x: 1.342, y: 0.359, r: 0.352 }, { x: -1.4476, y: 0.354, r: 0.35 }]
for (const id of SKIN_LAYOUT_IDS) console.log('wrote', await sheet(id, SKIN_LAYOUTS[id], parts[id](), id === 'car' ? CAR_WHEELS : null))
const manifest = { sheet: SKIN_SHEET, layouts: Object.fromEntries(SKIN_LAYOUT_IDS.map(id => [id, { panels: SKIN_LAYOUTS[id].panels }])) }
writeFileSync(join(outDir, 'layouts.json'), `${JSON.stringify(manifest, null, 2)}\n`)
console.log('wrote', join(outDir, 'layouts.json'))
