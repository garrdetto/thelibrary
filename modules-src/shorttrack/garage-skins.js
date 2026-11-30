// Paint sheets (shared/SkinLayout.ts). A livery whose pattern is 'skin' wears a picture painted for the driver on the
// paint layout of its vehicle, fetched once from /api/shorttrack-paint?skin=<id>. An AI field car wears its real
// iconic scheme the same way, from the sheets published with the module (shared/FieldSheets.ts). The livery painters
// ask for a livery's sheet with skinSheet(lv) and draw its panels with the helpers below.
import { SKIN_LAYOUTS, SKIN_SHEET, crossLayout, skinLayoutFor, topPixels } from './shared/SkinLayout';
import { FIELD_SHEETS, fieldSheetFor, fieldSheetPath } from './shared/FieldSheets';

const sheets = new Map();
let ready = () => {};
const INSET = 3;

export const skinUrl = id => `/api/shorttrack-paint?skin=${id}`;
/** `fn(key)` runs when a sheet has arrived, so the cars wearing it (skinKey(lv) === key) can be repainted. */
export function onSkinReady(fn) { ready = fn; }
export const wearsSkin = lv => !!(lv && lv.pattern === 'skin' && lv.skin);

const fieldUrl = (scheme, layout) => new URL(fieldSheetPath(scheme, layout), document.baseURI).href;
/**
 * Which sheet a livery wears and where it is: the driver's own AI paint, or, for an AI field car (a livery with a
 * `scheme` and no paint of its own), the car's painted scheme for the paint layout of the vehicle it is on.
 */
export function skinSource(lv) {
  if (!lv || lv.pace) return null;
  if (wearsSkin(lv)) return { key: lv.skin.id, url: skinUrl(lv.skin.id), layout: lv.skin.layout };
  if (lv.pattern === 'custom' || lv.pattern === 'skin' || typeof lv.scheme !== 'string') return null;
  const field = fieldSheetFor(lv.scheme, skinLayoutFor(String(lv.veh || 'truck')));
  return field ? { key: `field:${lv.scheme}:${field.layout}`, url: fieldUrl(lv.scheme, field.layout), layout: field.layout } : null;
}
export const skinKey = lv => { const src = skinSource(lv); return src ? src.key : null; };

function load(src) {
  let entry = sheets.get(src.key);
  if (!entry) {
    entry = { state: 'loading', img: null };
    sheets.set(src.key, entry);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { entry.img = img; entry.state = 'ready'; ready(src.key); };
    img.onerror = () => { entry.state = 'failed'; };
    img.src = src.url;
  }
  return entry;
}
/** The loaded sheet for a livery, or null when it has none or it is still on its way (the fetch starts here). */
export function skinSheet(lv) {
  const src = skinSource(lv);
  if (!src) return null;
  const entry = load(src);
  return entry.state === 'ready' ? { img: entry.img, layout: src.layout, kx: entry.img.naturalWidth / SKIN_SHEET.width, ky: entry.img.naturalHeight / SKIN_SHEET.height } : null;
}
/** Starts fetching every AI field sheet for a paint layout, ahead of a race on that kind of vehicle. */
export function preloadFieldSheets(layout) {
  for (const scheme of Object.keys(FIELD_SHEETS)) {
    const field = fieldSheetFor(scheme, layout);
    if (field) load({ key: `field:${scheme}:${field.layout}`, url: fieldUrl(scheme, field.layout), layout: field.layout });
  }
}

const src = (sheet, r) => [r[0] * sheet.kx, r[1] * sheet.ky, r[2] * sheet.kx, r[3] * sheet.ky];
const whole = (sheet, panel) => { const p = SKIN_LAYOUTS[sheet.layout].panels[panel]; return [p.x + INSET, p.y + INSET, p.w - 2 * INSET, p.h - 2 * INSET]; };

/** A whole side panel ('L' nose left, 'R' nose right) into a canvas rectangle, in canvas pixels. */
export function drawSkinSide(g, sheet, panel, dx, dy, dw, dh) {
  g.drawImage(sheet.img, ...src(sheet, whole(sheet, panel)), dx, dy, dw, dh);
}
/** The whole top panel (nose right, the driver's left at the top) into a canvas rectangle. */
export function drawSkinTop(g, sheet, dx, dy, dw, dh) {
  g.drawImage(sheet.img, ...src(sheet, whole(sheet, 'T')), dx, dy, dw, dh);
}
/**
 * A stretch of the top panel (metres on the vehicle being painted, layout `to`) turned so the nose is up and the
 * driver's left is on the left, filling a w×h canvas: the truck's hood and roof decals.
 */
export function drawSkinTopUp(g, sheet, to, xa, xb, za, zb, w, h) {
  const [sx, sy, sw, sh] = src(sheet, crossLayout(sheet.layout, to, topPixels(to, xa, xb, za, zb), 'T'));
  g.save();
  g.setTransform(0, -h / sw, w / sh, 0, 0, h);
  g.drawImage(sheet.img, sx, sy, sw, sh, 0, 0, sw, sh);
  g.restore();
}
/** How much of a side panel's length counts as its end, and how finely its rows are read, for the nose and tail. */
const END_SHARE = 0.12, END_COLS = 48, END_ROWS = 128;
const bandCache = new WeakMap();

/**
 * The paint at one end of a side panel, row by row, as a 1 × END_ROWS canvas: at each height the colour most of that
 * end is painted. A stripe or a two-tone split shows in it; a logo or lettering near the end of the side, which only
 * covers part of a row, does not.
 */
export function endBands(sheet, panel, nearLeft) {
  let cache = bandCache.get(sheet.img);
  if (!cache) { cache = new Map(); bandCache.set(sheet.img, cache); }
  const key = panel + (nearLeft ? '<' : '>');
  if (cache.has(key)) return cache.get(key);
  const p = whole(sheet, panel), part = src(sheet, [p[0] + (nearLeft ? 0 : 1 - END_SHARE) * p[2], p[1], END_SHARE * p[2], p[3]]);
  const read = document.createElement('canvas'); read.width = END_COLS; read.height = END_ROWS;
  const rg = read.getContext('2d', { willReadFrequently: true });
  rg.drawImage(sheet.img, ...part, 0, 0, END_COLS, END_ROWS);
  const px = rg.getImageData(0, 0, END_COLS, END_ROWS).data;
  const out = document.createElement('canvas'); out.width = 1; out.height = END_ROWS;
  const og = out.getContext('2d'), col = og.createImageData(1, END_ROWS);
  for (let y = 0; y < END_ROWS; y++) {
    const bins = new Map();
    for (let x = 0; x < END_COLS; x++) {
      const i = (y * END_COLS + x) * 4, k = (px[i] >> 4) << 8 | (px[i + 1] >> 4) << 4 | px[i + 2] >> 4;
      let b = bins.get(k); if (!b) { b = [0, 0, 0, 0]; bins.set(k, b); }
      b[0]++; b[1] += px[i]; b[2] += px[i + 1]; b[3] += px[i + 2];
    }
    let best = null; for (const b of bins.values()) if (!best || b[0] > best[0]) best = b;
    col.data[y * 4] = best[1] / best[0]; col.data[y * 4 + 1] = best[2] / best[0]; col.data[y * 4 + 2] = best[3] / best[0]; col.data[y * 4 + 3] = 255;
  }
  og.putImageData(col, 0, 0);
  cache.set(key, out);
  return out;
}

/**
 * The nose or tail of the car, which the sheet has no panel for: each half takes the paint of the end of the side
 * panel next to it, row by row (endBands), so the stripes and colours of the sides carry around the corner in plain
 * paint. (Stretching the end of the side itself smeared any logo near it across the bumper, split down the middle.)
 * `end` is 'F' (seen from the front: the driver's right is on the left) or 'B' (seen from behind).
 */
export function drawSkinEnd(g, sheet, end, dx, dy, dw, dh) {
  const left = end === 'F' ? endBands(sheet, 'R', false) : endBands(sheet, 'L', false), right = end === 'F' ? endBands(sheet, 'L', true) : endBands(sheet, 'R', true);
  g.drawImage(left, 0, 0, 1, END_ROWS, dx, dy, dw / 2 + 1, dh);
  g.drawImage(right, 0, 0, 1, END_ROWS, dx + dw / 2, dy, dw / 2, dh);
}
