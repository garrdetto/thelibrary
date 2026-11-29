// AI paint sheets (shared/SkinLayout.ts): a livery whose pattern is 'skin' wears a picture painted for the driver
// on the paint layout of its vehicle. Each sheet is fetched once from /api/shorttrack-paint?skin=<id>; the livery
// painters ask for it with skinSheet(lv) and draw its panels with the helpers below.
import { SKIN_LAYOUTS, SKIN_SHEET, crossLayout, topPixels } from './shared/SkinLayout';

const sheets = new Map();
let ready = () => {};
const INSET = 3;

export const skinUrl = id => `/api/shorttrack-paint?skin=${id}`;
/** `fn(id)` runs when a sheet has arrived, so the cars wearing it can be repainted. */
export function onSkinReady(fn) { ready = fn; }
export const wearsSkin = lv => !!(lv && lv.pattern === 'skin' && lv.skin);

/** The loaded sheet for a livery that wears an AI paint, or null while it is still on its way (the fetch starts here). */
export function skinSheet(lv) {
  if (!wearsSkin(lv)) return null;
  const id = lv.skin.id;
  let entry = sheets.get(id);
  if (!entry) {
    entry = { state: 'loading', img: null };
    sheets.set(id, entry);
    const img = new Image();
    img.decoding = 'async';
    img.onload = () => { entry.img = img; entry.state = 'ready'; ready(id); };
    img.onerror = () => { entry.state = 'failed'; };
    img.src = skinUrl(id);
  }
  return entry.state === 'ready' ? { img: entry.img, layout: lv.skin.layout, kx: entry.img.naturalWidth / SKIN_SHEET.width, ky: entry.img.naturalHeight / SKIN_SHEET.height } : null;
}
export const skinState = lv => (wearsSkin(lv) ? (sheets.get(lv.skin.id) || { state: 'idle' }).state : 'none');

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
/**
 * The nose or tail of the car, which the sheet has no panel for: the end of each side panel is drawn across its half
 * of the rectangle, so the stripes and colours of the sides carry around the corner.
 * `end` is 'F' (seen from the front: the driver's right is on the left) or 'B' (seen from behind).
 */
export function drawSkinEnd(g, sheet, end, dx, dy, dw, dh) {
  const L = whole(sheet, 'L'), R = whole(sheet, 'R'), k = 0.02, at = 0.015;
  const strip = (p, nearLeft) => src(sheet, [p[0] + (nearLeft ? at : 1 - at - k) * p[2], p[1], k * p[2], p[3]]);
  const left = end === 'F' ? strip(R, false) : strip(L, false), right = end === 'F' ? strip(L, true) : strip(R, true);
  g.drawImage(sheet.img, ...left, dx, dy, dw / 2 + 1, dh);
  g.drawImage(sheet.img, ...right, dx + dw / 2, dy, dw / 2, dh);
}
