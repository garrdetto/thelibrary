import * as THREE from 'three';

/** Geometry helpers for the Dells scenery. Surfaces are built single-sided and facing the viewer (level ones up,
 * walls outward): the WebGPU renderer lights a face by its own normal, so a face built the wrong way round is black. */

/** A small repeatable random stream (same numbers on every load). */
export function seeded(seed) {
  let s = seed % 2147483647;
  if (s <= 0) s += 2147483646;
  return () => ((s = (s * 16807) % 2147483647) - 1) / 2147483646;
}

export function canvasTexture(w, h, draw, { srgb = true, repeat = true, anisotropy = 8 } = {}) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  if (repeat) t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = anisotropy;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Turns a mostly level surface to face up (flips its triangles when they point down) and renews its normals. */
export function faceUp(geo) {
  const pos = geo.attributes.position, idx = geo.index, n = idx ? idx.count : pos.count;
  const at = i => (idx ? idx.getX(i) : i);
  let sum = 0;
  for (let i = 0; i + 2 < n; i += 3) {
    const a = at(i), b = at(i + 1), c = at(i + 2);
    const ux = pos.getX(b) - pos.getX(a), uz = pos.getZ(b) - pos.getZ(a), vx = pos.getX(c) - pos.getX(a), vz = pos.getZ(c) - pos.getZ(a);
    sum += uz * vx - ux * vz;
  }
  if (sum < 0) {
    if (idx) for (let i = 0; i + 2 < n; i += 3) { const b = idx.getX(i + 1); idx.setX(i + 1, idx.getX(i + 2)); idx.setX(i + 2, b); }
    else {
      for (const name of Object.keys(geo.attributes)) {
        const a = geo.attributes[name], k = a.itemSize, arr = a.array;
        for (let i = 0; i + 2 < n; i += 3) for (let j = 0; j < k; j++) { const t = arr[(i + 1) * k + j]; arr[(i + 1) * k + j] = arr[(i + 2) * k + j]; arr[(i + 2) * k + j] = t; }
      }
    }
  }
  geo.computeVertexNormals();
  return geo;
}

/** Texture coordinates from the ground position, one repeat every `tile` metres, so neighbouring pieces line up. */
export function planar(geo, tile) {
  const p = geo.attributes.position, uv = new Float32Array(p.count * 2);
  for (let i = 0; i < p.count; i++) { uv[i * 2] = p.getX(i) / tile + 0.5; uv[i * 2 + 1] = 0.5 - p.getZ(i) / tile; }
  geo.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  return geo;
}

/** A level surface filling an outline of [x, z] points at height `y`. */
export function planGeometry(points, y) {
  const contour = [];
  for (const [x, z] of points) { const last = contour[contour.length - 1]; if (!last || Math.hypot(last.x - x, last.y - z) > 0.02) contour.push(new THREE.Vector2(x, z)); }
  if (contour.length > 2 && contour[0].distanceTo(contour[contour.length - 1]) < 0.02) contour.pop();
  const faces = THREE.ShapeUtils.triangulateShape(contour, []), pos = new Float32Array(contour.length * 3), idx = [];
  contour.forEach((p, i) => { pos[i * 3] = p.x; pos[i * 3 + 1] = y; pos[i * 3 + 2] = p.y; });
  for (const f of faces) idx.push(f[0], f[1], f[2]);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setIndex(idx);
  return faceUp(g);
}

function quad(out, a, b, c, d, n) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const flip = (uy * vz - uz * vy) * n[0] + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * n[2] < 0;
  for (const p of flip ? [a, c, b, a, d, c] : [a, b, c, a, c, d]) { out.pos.push(p[0], p[1], p[2]); out.nor.push(n[0], n[1], n[2]); }
}

function finish(out) {
  if (!out.pos.length) return null;
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(out.pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(out.nor, 3));
  return g;
}

/** A wall `thick` wide and `height` tall along a path of [x, z] points, standing on `base` (a height, or a function of
 * the point): both faces, the top and the ends, each facing outward. The first and last `tip` metres come back
 * separately as `ends` (Dells paints its wall ends yellow). */
export function wallGeometry(path, thick, height, tip = 0, base = 0) {
  const n = path.length, body = { pos: [], nor: [] }, ends = { pos: [], nor: [] }, len = [0], y0 = typeof base === 'function' ? base : () => base;
  for (let i = 1; i < n; i++) len.push(len[i - 1] + Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]));
  const total = len[n - 1], dir = i => { const a = path[Math.max(0, i - 1)], b = path[Math.min(n - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1; return [(b[0] - a[0]) / d, (b[1] - a[1]) / d]; };
  const side = (i, k) => { const d = dir(i), p = path[i]; return [p[0] - d[1] * k * thick / 2, p[1] + d[0] * k * thick / 2]; };
  const P3 = (p, y) => [p[0], y, p[1]];
  for (let i = 0; i + 1 < n; i++) {
    const mid = (len[i] + len[i + 1]) / 2, out = tip > 0 && (mid < tip || mid > total - tip) ? ends : body;
    const l0 = side(i, 1), l1 = side(i + 1, 1), r0 = side(i, -1), r1 = side(i + 1, -1), d = [path[i + 1][0] - path[i][0], path[i + 1][1] - path[i][1]], dl = Math.hypot(d[0], d[1]) || 1;
    const nl = [-d[1] / dl, 0, d[0] / dl], a = y0(path[i]), z = y0(path[i + 1]);
    quad(out, P3(l0, a), P3(l1, z), P3(l1, z + height), P3(l0, a + height), nl);
    quad(out, P3(r0, a), P3(r1, z), P3(r1, z + height), P3(r0, a + height), [-nl[0], 0, -nl[2]]);
    quad(out, P3(l0, a + height), P3(l1, z + height), P3(r1, z + height), P3(r0, a + height), [0, 1, 0]);
  }
  for (const [i, sign] of [[0, -1], [n - 1, 1]]) {
    const d = dir(i), l = side(i, 1), r = side(i, -1), a = y0(path[i]);
    quad(tip > 0 ? ends : body, P3(l, a), P3(r, a), P3(r, a + height), P3(l, a + height), [d[0] * sign, 0, d[1] * sign]);
  }
  return { body: finish(body), ends: finish(ends) };
}

/** Painted lines: each segment of [x, z] points becomes a level strip `width` wide at height `y`. */
export function stripeGeometry(segments, width, y) {
  const out = { pos: [], nor: [] }, up = [0, 1, 0];
  for (const [a, b] of segments) {
    const dx = b[0] - a[0], dz = b[1] - a[1], d = Math.hypot(dx, dz);
    if (d < 1e-4) continue;
    const nx = (-dz / d) * width / 2, nz = (dx / d) * width / 2;
    quad(out, [a[0] + nx, y, a[1] + nz], [b[0] + nx, y, b[1] + nz], [b[0] - nx, y, b[1] - nz], [a[0] - nx, y, a[1] - nz], up);
  }
  return finish(out) || new THREE.BufferGeometry();
}

/** An upright sheet along a path of [x, z] points from `y0(p)` up by `height`, facing the side the path's left hand
 * points to when `left` is true. Texture runs along the path (one repeat every `rep` metres) and up the sheet. */
export function sheetGeometry(path, y0, height, rep, left = true) {
  const pos = [], nor = [], uv = [], idx = [];
  let run = 0;
  for (let i = 0; i < path.length; i++) {
    const a = path[Math.max(0, i - 1)], b = path[Math.min(path.length - 1, i + 1)], d = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1, k = left ? 1 : -1;
    if (i > 0) run += Math.hypot(path[i][0] - path[i - 1][0], path[i][1] - path[i - 1][1]);
    const nx = (-(b[1] - a[1]) / d) * k, nz = ((b[0] - a[0]) / d) * k, y = y0(path[i]);
    pos.push(path[i][0], y, path[i][1], path[i][0], y + height, path[i][1]); nor.push(nx, 0, nz, nx, 0, nz); uv.push(run / rep, 0, run / rep, 1);
    if (i + 1 < path.length) { const q = i * 2; if (left) idx.push(q, q + 2, q + 1, q + 1, q + 2, q + 3); else idx.push(q, q + 1, q + 2, q + 1, q + 3, q + 2); }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx);
  return g;
}

/** Gives every two-sided mesh under `root` a second set of faces turned the other way and makes its material
 * single-sided, so each side is lit by its own normal in both renderers. Instanced meshes are left alone. */
export function bothSides(root) {
  const fronts = new Map();
  root.traverse((o) => {
    if (!o.isMesh || o.isInstancedMesh || Array.isArray(o.material) || !o.material || o.material.side !== THREE.DoubleSide) return;
    const g = o.geometry, pos = g.attributes.position;
    if (!pos) return;
    if (!g.attributes.normal) g.computeVertexNormals();
    const n = pos.count, idx = g.index ? Array.from(g.index.array) : Array.from({ length: n }, (_x, i) => i), out = new THREE.BufferGeometry();
    for (const name of Object.keys(g.attributes)) {
      const a = g.attributes[name], k = a.itemSize, arr = new Float32Array(n * 2 * k);
      arr.set(a.array.subarray(0, n * k)); arr.set(a.array.subarray(0, n * k), n * k);
      if (name === 'normal') for (let i = n * k; i < arr.length; i++) arr[i] = -arr[i];
      out.setAttribute(name, new THREE.BufferAttribute(arr, k));
    }
    const all = idx.slice();
    for (let i = 0; i + 2 < idx.length; i += 3) all.push(idx[i] + n, idx[i + 2] + n, idx[i + 1] + n);
    out.setIndex(all);
    g.dispose(); o.geometry = out;
    let m = fronts.get(o.material);
    if (!m) { m = o.material.clone(); m.side = THREE.FrontSide; fronts.set(o.material, m); }
    o.material = m;
  });
}

/** Dells' grass: the olive green of mown northern turf with faint mowing stripes, in place of the module's brighter
 * lawn (same tiling and repeat as the texture it replaces). */
export function dellsGrassTexture(like) {
  const N = 512, r = seeded(53), coarse = new Float32Array(33 * 33);
  for (let i = 0; i < coarse.length; i++) coarse[i] = r();
  const t = canvasTexture(N, N, (g) => {
    const img = g.createImageData(N, N), d = img.data;
    for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
      const fx = (x / N) * 32, fy = (y / N) * 32, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, at = (a, b) => coarse[(b % 32) * 33 + (a % 32)];
      const c = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
      const blade = r(), stripe = Math.floor(x / (N / 8)) % 2 ? 1.035 : 0.965, v = (0.82 + c * 0.3 + (blade - 0.5) * 0.22) * stripe, dry = Math.max(0, c - 0.62) * 0.9, i = (y * N + x) * 4;
      d[i] = (66 + dry * 60) * v; d[i + 1] = (97 + dry * 24) * v; d[i + 2] = (33 + dry * 14) * v; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  }, { anisotropy: 16 });
  if (like?.repeat) t.repeat.copy(like.repeat);
  return t;
}
