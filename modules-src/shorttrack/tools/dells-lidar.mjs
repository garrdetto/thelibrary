#!/usr/bin/env node
/**
 * Builds the lidar ground around Dells Raceway Park for the Setup Lab test track.
 *
 * Downloads the USGS 3DEP 1 m bare-earth elevation (lidar) around the real track, measures it out from the real outside
 * wall at every share of the lap, and writes `shared/dellsLidar.ts`: heights in decimetres above the real racing
 * surface on a grid of lap quarter (`Q_STEP`) by metres outside the wall (`D_STEP`). The model lays the same grid out
 * from its own wall, so the hills keep their shape for any corner radius the Lab sends.
 *
 * The real outside wall is a stadium fitted to the wall in an aerial photo (Esri World Imagery, zoom 19, tiles
 * x 131294+, y 191292+): `WALL` below, in that photo's pixels. Front stretch is the west straight, run southward.
 *
 * Usage: node modules-src/shorttrack/tools/dells-lidar.mjs [--dem <file.tif>]
 */
import { writeFileSync, readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const here = dirname(fileURLToPath(import.meta.url));
const OUT = join(here, '..', 'shared', 'dellsLidar.ts');

const Z = 19, TX0 = 131294, TY0 = 191292;
/** Outside wall fitted in the aerial photo: centre (px), long-axis angle (rad, image axes), half straight and radius (px). */
const WALL = { cx: 764.62, cy: 891.66, th: 1.10156, a: 194.79, r: 281.75 };
const Q_STEP = 0.02, D_STEP = 2, D_MAX = 200, IN_MAX = 40;

const pxToLonLat = (px, py) => {
  const n = 2 ** Z, x = TX0 + px / 256, y = TY0 + py / 256;
  return [(x / n) * 360 - 180, (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI];
};
const lat0 = pxToLonLat(WALL.cx, WALL.cy)[1];
const MPP = (156543.03392 * Math.cos((lat0 * Math.PI) / 180)) / 2 ** Z;

/** Image pixel of the point `d` px outside the fitted wall at lap share `q` (0–4, the model's quarters). */
function wallPx(q, d) {
  const { a, r, th, cx, cy } = WALL, R = r + d, k = ((q % 4) + 4) % 4, leg = Math.floor(k), f = k - leg;
  let x, y;
  if (leg === 0) { x = -a + 2 * a * f; y = R }
  else if (leg === 1) { const an = f * Math.PI; x = a + R * Math.sin(an); y = R * Math.cos(an) }
  else if (leg === 2) { x = a - 2 * a * f; y = -R }
  else { const an = f * Math.PI; x = -a - R * Math.sin(an); y = -R * Math.cos(an) }
  const c = Math.cos(th), s = Math.sin(th);
  return [cx + x * c - y * s, cy + x * s + y * c];
}

function parseTiff(buf) {
  const le = buf.toString('ascii', 0, 2) === 'II', u16 = o => (le ? buf.readUInt16LE(o) : buf.readUInt16BE(o)), u32 = o => (le ? buf.readUInt32LE(o) : buf.readUInt32BE(o));
  const ifd = u32(4), n = u16(ifd), tags = {};
  for (let i = 0; i < n; i++) {
    const e = ifd + 2 + i * 12, tag = u16(e), type = u16(e + 2), count = u32(e + 4), size = type === 3 ? 2 : 4;
    const at = count * size > 4 ? u32(e + 8) : e + 8, vals = [];
    for (let k = 0; k < count; k++) vals.push(type === 3 ? u16(at + k * 2) : u32(at + k * 4));
    tags[tag] = vals;
  }
  const w = tags[256][0], h = tags[257][0];
  if ((tags[259]?.[0] ?? 1) !== 1 || tags[258][0] !== 32) throw new Error('expected an uncompressed float32 TIFF');
  const out = new Float32Array(w * h), f32 = o => (le ? buf.readFloatLE(o) : buf.readFloatBE(o));
  if (tags[324]) {
    const tw = tags[322][0], th = tags[323][0], across = Math.ceil(w / tw);
    tags[324].forEach((o, i) => {
      const x0 = (i % across) * tw, y0 = Math.floor(i / across) * th;
      for (let y = 0; y < th && y0 + y < h; y++) for (let x = 0; x < tw && x0 + x < w; x++) out[(y0 + y) * w + x0 + x] = f32(o + (y * tw + x) * 4);
    });
  } else {
    let p = 0;
    tags[273].forEach((o, i) => { for (let k = 0; k < tags[279][i]; k += 4) out[p++] = f32(o + k) });
  }
  return { w, h, data: out };
}

const [wLon, nLat] = pxToLonLat(WALL.cx - 1600, WALL.cy - 1600), [eLon, sLat] = pxToLonLat(WALL.cx + 1600, WALL.cy + 1600);
const SIZE = Math.round(3200 * MPP), SIZE_Y = Math.round((SIZE * (nLat - sLat)) / (eLon - wLon));
const demArg = process.argv.indexOf('--dem');
let tif;
if (demArg > 0) tif = readFileSync(process.argv[demArg + 1]);
else {
  const url = `https://elevation.nationalmap.gov/arcgis/rest/services/3DEPElevation/ImageServer/exportImage?bbox=${wLon},${sLat},${eLon},${nLat}&bboxSR=4326&imageSR=4326&size=${SIZE},${SIZE_Y}&format=tiff&pixelType=F32&interpolation=RSP_BilinearInterpolation&f=image`;
  const res = await fetch(url, { headers: { 'User-Agent': 'track-terrain-tool' } });
  if (!res.ok) throw new Error(`3DEP request failed: ${res.status}`);
  tif = Buffer.from(await res.arrayBuffer());
}
const dem = parseTiff(tif);
const elev = (px, py) => {
  const [lon, lat] = pxToLonLat(px, py);
  const fx = ((lon - wLon) / (eLon - wLon)) * dem.w - 0.5, fy = ((nLat - lat) / (nLat - sLat)) * dem.h - 0.5;
  const x0 = Math.max(0, Math.min(dem.w - 2, Math.floor(fx))), y0 = Math.max(0, Math.min(dem.h - 2, Math.floor(fy))), tx = fx - x0, ty = fy - y0;
  const g = (x, y) => dem.data[y * dem.w + x];
  return (g(x0, y0) * (1 - tx) + g(x0 + 1, y0) * tx) * (1 - ty) + (g(x0, y0 + 1) * (1 - tx) + g(x0 + 1, y0 + 1) * tx) * ty;
};

const surface = [];
for (let q = 0; q < 4; q += 0.01) for (let dm = -12; dm <= -2; dm += 2) surface.push(elev(...wallPx(q, dm / MPP)));
surface.sort((x, y) => x - y);
const REF = surface[surface.length >> 1];

const nq = Math.round(4 / Q_STEP), nd = Math.round(D_MAX / D_STEP) + 1, ni = Math.round(IN_MAX / D_STEP) + 1;
const grid = new Int16Array(nq * nd), inner = new Int16Array(nq * ni);
for (let i = 0; i < nq; i++) {
  for (let j = 0; j < nd; j++) grid[i * nd + j] = Math.round((elev(...wallPx(i * Q_STEP, (j * D_STEP) / MPP)) - REF) * 10);
  for (let j = 0; j < ni; j++) inner[i * ni + j] = Math.round((elev(...wallPx(i * Q_STEP, -(j * D_STEP) / MPP)) - REF) * 10);
}
const b64 = a => Buffer.from(a.buffer).toString('base64');
const stats = a => { let lo = 1e9, hi = -1e9; for (const v of a) { lo = Math.min(lo, v); hi = Math.max(hi, v) } return `${lo / 10} to ${hi / 10} m` };

writeFileSync(OUT, `/**
 * Lidar ground around Dells Raceway Park (USGS 3DEP 1 m bare earth), written by \`tools/dells-lidar.mjs\`; do not edit.
 * \`OUT\`: heights in decimetres above the real racing surface (${(REF).toFixed(1)} m above sea level), Int16 little-endian,
 * ${nq} lap steps of ${Q_STEP} quarter (rows) by ${nd} steps of ${D_STEP} m out from the outside wall (${stats(grid)}).
 * \`IN\`: the same inward from the outside wall across the track and infield, ${ni} steps (${stats(inner)}).
 * Real outside wall: ${(2 * WALL.a * MPP).toFixed(1)} m straights, ${(WALL.r * MPP).toFixed(1)} m radius.
 */
export const DELLS_LIDAR = {
  qStep: ${Q_STEP}, dStep: ${D_STEP}, nq: ${nq}, nd: ${nd}, ni: ${ni},
  out: '${b64(grid)}',
  in: '${b64(inner)}',
} as const
`);
console.log(`wrote ${OUT}: ref ${REF.toFixed(2)} m, outside ${stats(grid)}, inside ${stats(inner)}, ${(2 * WALL.a * MPP).toFixed(1)} m straights, ${(WALL.r * MPP).toFixed(1)} m wall radius`);
if (process.argv.includes('--shade')) {
  const { default: sharp } = await import('sharp');
  const W = 1000, H = 1150, X0 = 300, Y0 = 300, px = new Uint8Array(W * H * 3);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const e = elev(X0 + x, Y0 + y), ex = elev(X0 + x + 2, Y0 + y) - elev(X0 + x - 2, Y0 + y), ey = elev(X0 + x, Y0 + y + 2) - elev(X0 + x, Y0 + y - 2);
    const shade = Math.max(0, Math.min(1, 0.6 - (ex - ey) * 1.5)), hue = Math.max(0, Math.min(1, (e - REF + 6) / 20));
    const i = (y * W + x) * 3; px[i] = 255 * shade * (0.4 + 0.6 * hue); px[i + 1] = 255 * shade * 0.8; px[i + 2] = 255 * shade * (1 - 0.6 * hue);
  }
  let d = '';
  for (let k = 0; k <= 400; k++) { const [x, y] = wallPx(k / 100, 0); d += `${k ? 'L' : 'M'}${(x - X0).toFixed(1)},${(y - Y0).toFixed(1)}` }
  await sharp(px, { raw: { width: W, height: H, channels: 3 } }).composite([{ input: Buffer.from(`<svg width="${W}" height="${H}" xmlns="http://www.w3.org/2000/svg"><path d="${d}" fill="none" stroke="#f0f" stroke-width="2"/></svg>`) }]).jpeg().toFile(process.argv[process.argv.indexOf('--shade') + 1]);
}
