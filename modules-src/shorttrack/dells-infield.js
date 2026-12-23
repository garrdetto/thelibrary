import * as THREE from 'three';
import { DELLS_INFIELD, dellsInfield } from './shared/DellsScenery';
import { faceUp, planar, planGeometry, wallGeometry, stripeGeometry, canvasTexture, seeded } from './dells-geo.js';

const mod = (a, n) => ((a % n) + n) % n;

function checkerTexture() {
  return canvasTexture(128, 128, (g) => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) { g.fillStyle = (x + y) % 2 ? '#1d1b33' : '#ecece6'; g.fillRect(x * 64, y * 64, 64, 64); }
    const r = seeded(5);
    for (let i = 0; i < 700; i++) { g.fillStyle = `rgba(70,74,60,${0.03 + r() * 0.07})`; g.fillRect(r() * 128, r() * 128, 1 + r() * 3, 1 + r() * 2); }
  });
}

/** The centre pad: bare sandy tan concrete with darker streaks along its length, joints and stains. */
function padTexture() {
  return canvasTexture(1024, 1024, (g, w, h) => {
    const r = seeded(11), img = g.createImageData(w, h), d = img.data, streak = new Float32Array(h), blotch = new Float32Array(64 * 64);
    for (let y = 0; y < h; y++) streak[y] = r();
    for (let k = 0; k < 6; k++) for (let y = 1; y < h - 1; y++) streak[y] = (streak[y - 1] + streak[y] * 2 + streak[y + 1]) / 4;
    for (let i = 0; i < blotch.length; i++) blotch[i] = r();
    const bl = (x, y) => { const fx = (x / w) * 63, fy = (y / h) * 63, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, at = (a, b2) => blotch[Math.min(63, b2) * 64 + Math.min(63, a)]; return (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty; };
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const n = r(), s = (streak[y] - 0.5) * 2.4, m = bl(x, y) - 0.5, i = (y * w + x) * 4;
      const v = 1 + s * 0.07 + m * 0.16 + (n - 0.5) * 0.08;
      d[i] = 186 * v; d[i + 1] = 160 * v; d[i + 2] = 118 * v; d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
    for (let i = 0; i < 26; i++) { const x = r() * w, y = r() * h, rad = 20 + r() * 70, gr = g.createRadialGradient(x, y, 0, x, y, rad); gr.addColorStop(0, `rgba(104,90,66,${0.1 + r() * 0.16})`); gr.addColorStop(1, 'rgba(104,90,66,0)'); g.fillStyle = gr; g.fillRect(x - rad, y - rad, rad * 2, rad * 2); }
    for (let i = 0; i < 16; i++) { g.strokeStyle = `rgba(70,60,46,${0.25 + r() * 0.2})`; g.lineWidth = 1; g.beginPath(); let x = r() * w, y = r() * h; g.moveTo(x, y); for (let k = 0; k < 9; k++) { x += (r() - 0.5) * 70; y += (r() - 0.5) * 70; g.lineTo(x, y); } g.stroke(); }
  });
}

/**
 * Dells Raceway Park's infield (the plan is `dellsInfield` in `shared/DellsScenery.ts`): the grass ring inside the
 * racing surface, the walled pit road that is entered from the end of the back stretch and left onto its start, the
 * tan centre pad with its band of grass, the paved lane down the back stretch, the stall and lane lines, and the
 * checkered flag area painted beside the finish line. Everything faces up, so it is lit by both renderers.
 */
export function buildDellsInfield({ scene, center, ribbon, P, L, TURN, HW, S_LINE, TEX, models }) {
  const b = { L, TURN, P, HW }, I = DELLS_INFIELD, F = dellsInfield(b, S_LINE), R = TURN / Math.PI;
  const at = (latF, y) => s => { const c = center(mod(s, P)), lat = typeof latF === 'function' ? latF(s) : latF; return [c.x + c.nx * lat, y, c.z + c.nz * lat]; };
  const off = n => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
  const add = (geo, mat, shadow = false) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.castShadow = shadow; scene.add(m); return m; };
  const flat = (s0, s1, inner, outer, y, segs) => faceUp(ribbon(at(inner, y), at(outer, y), s0, s1, segs, 10, 'across'));
  const grassTile = 2800;

  const grass = new THREE.MeshStandardMaterial({ map: TEX.grass, normalMap: TEX.grassNormal || null, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 1, metalness: 0 });
  const road = new THREE.MeshStandardMaterial({ map: TEX.asphaltPlain || TEX.asphalt, color: 0xdededb, roughness: 1, metalness: 0, ...off(2) });
  grass.userData.surface = { kind: 'grass', u: 2800, v: 2800 };
  road.userData.surface = { kind: 'asphalt', u: 10, v: 10 };
  const lane = new THREE.MeshStandardMaterial({ map: TEX.concrete || null, color: TEX.concrete ? 0xb9b6b0 : 0x8f8c86, roughness: 1, metalness: 0, ...off(2) });
  const padMat = new THREE.MeshStandardMaterial({ map: padTexture(), roughness: 1, metalness: 0, ...off(3) });
  const padGrassMat = grass.clone(); Object.assign(padGrassMat, off(4));
  const white = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.95, metalness: 0 });
  const yellowWall = new THREE.MeshStandardMaterial({ color: 0xe0b317, roughness: 0.95, metalness: 0 });
  const paint = new THREE.MeshStandardMaterial({ color: 0xcfae2c, roughness: 0.95, metalness: 0, ...off(5) });

  add(planar(flat(0, P, -R, -HW - 0.3, -0.012, 360), grassTile), grass);

  const BL = F.backLane;
  add(planar(flat(BL.s0, BL.s1, -HW - BL.to, -HW - BL.from, 0.012, 80), 10), lane);
  if (F.road) for (const ln of F.lanes) {
    add(planar(flat(ln.s0, ln.s1, s => -HW - ln.inset(s) - ln.width(s) / 2, s => -HW - Math.max(0.4, ln.inset(s) - ln.width(s) / 2), 0.014, 60), 10), lane);
  }
  { const sm = (BL.s0 + BL.s1) / 2; add(planar(flat(sm - 2.2, sm + 2.2, -HW - BL.to - I.backGrass * F.k, -HW - BL.to, 0.01, 4), 10), new THREE.MeshStandardMaterial({ color: 0x8a7a5e, roughness: 1, metalness: 0, ...off(1) })); }

  if (F.road) {
    add(planar(planGeometry(F.yard, 0.02), 10), road);
    add(planar(planGeometry(F.pad, 0.032), 64), padMat);
    add(planar(planGeometry(F.padGrass, 0.044), grassTile), padGrassMat);

    const tip = 1.6;
    for (const [path, tips] of [[F.walls.outer, 'both'], [F.walls.pad, 'both'], [F.walls.back, 'both']]) {
      const { body, ends } = wallGeometry(path, I.wall, I.wallH, tips === 'both' ? tip : 0);
      add(body, white, true);
      if (ends) add(ends, yellowWall, true);
    }

    const segs = [];
    for (const q of F.stalls) { segs.push([q[0], q[3]], [q[3], q[2]], [q[1], q[2]]); }
    for (const ln of F.lines) for (let i = 0; i + 1 < ln.length; i++) segs.push([ln[i], ln[i + 1]]);
    add(stripeGeometry(segs, 0.13, 0.05), paint);

    { const c = center(mod(S_LINE - 9, P)), lat = -HW - F.outerInset(S_LINE) - I.wall - 2.2, deck = new THREE.Mesh(new THREE.BoxGeometry(6, 0.45, 3), white);
      deck.position.set(c.x + c.nx * lat, 0.245, c.z + c.nz * lat); deck.rotation.y = Math.atan2(c.nx, c.nz) + Math.PI / 2; deck.castShadow = true; deck.receiveShadow = true; scene.add(deck); }
  }

  if (F.road) {
    const mats = new Map(), m = (c) => { let x = mats.get(c); if (!x) mats.set(c, (x = new THREE.MeshStandardMaterial({ color: c, roughness: 0.85, metalness: 0.1 }))); return x; };
    const truck = (x, z, yaw, { cab, body, len = 6.2, box = 0, deck = false, trailer = 0 }) => {
      const g = new THREE.Group(); g.position.set(x, 0.035, z); g.rotation.y = yaw;
      const put = (w, h, d, c, px, py, pz) => { const b2 = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), m(c)); b2.position.set(px, py, pz); b2.castShadow = true; b2.receiveShadow = true; g.add(b2); };
      put(2.0, 0.42, len, 0x1c1c1e, 0, 0.72, 0);
      if (models) models.place('rescue', g.localToWorld(new THREE.Vector3(0,0,len/2)).toArray(), yaw);
      for (const [wx, wz] of [[-1, len / 2 - 1.1], [1, len / 2 - 1.1], [-1, -len / 2 + 1.2], [1, -len / 2 + 1.2]]) {
        if (models) models.place('wheel', g.localToWorld(new THREE.Vector3(wx*0.95,0.42,wz)).toArray(), yaw);
        else put(0.34, 0.84, 0.84, 0x141414, wx * 0.95, 0.42, wz);
      }
      put(2.05, 0.75, 1.5, cab, 0, 1.3, len / 2 - 0.85); put(1.95, 0.8, 1.7, cab, 0, 2.02, len / 2 - 1.9); put(1.8, 0.5, 0.05, 0x26303a, 0, 2.05, len / 2 - 1.03);
      const rear = len - 2.9;
      if (box) { put(2.3, box, rear, body, 0, 0.95 + box / 2, -len / 2 + rear / 2); put(2.32, 0.34, rear + 0.02, 0xd8261c, 0, 1.55, -len / 2 + rear / 2); }
      else if (deck) put(2.3, 0.16, rear, body, 0, 1.02, -len / 2 + rear / 2);
      else { put(2.05, 0.6, rear, body, 0, 1.24, -len / 2 + rear / 2); }
      if (trailer) { put(2.3, 0.16, trailer, 0x8f9499, 0, 0.72, -len / 2 - 0.9 - trailer / 2); for (const wx of [-1, 1]) put(0.3, 0.66, 0.66, 0x141414, wx * 1.05, 0.33, -len / 2 - 0.9 - trailer * 0.6); put(0.12, 0.12, 1.0, 0x55595e, 0, 0.7, -len / 2 - 0.45); }
      scene.add(g);
    };
    const Lh = L / 2, k = F.k;
    truck((Lh + 6) * 1, -19 * k, 0.5, { cab: 0xf0f0ec, body: 0xf4f4f0, box: 2.0, len: 6.8 });
    truck(Lh - 10, -12 * k, -2.4, { cab: 0x2a2f36, body: 0x3a3f45, deck: true, len: 7 });
    truck(-Lh - 2, 6 * k, 1.2, { cab: 0xf2f2ee, body: 0xe9e9e4, len: 5.6, trailer: 6 });
  }

  {
    const C = F.checker, rows = 14, cols = 30, pos = [], uv = [], idx = [], sq = C.square * 2;
    for (let j = 0; j <= rows; j++) {
      const t = j / rows, lat = C.lat0 + (C.lat1 - C.lat0) * t, a = C.s0 + (C.t0 - C.s0) * t, z = C.s1 + (C.t1 - C.s1) * t;
      for (let i = 0; i <= cols; i++) {
        const s = a + ((z - a) * i) / cols, c = center(mod(s, P));
        pos.push(c.x + c.nx * lat, 0.036, c.z + c.nz * lat); uv.push((s - S_LINE) / sq, (lat - C.lat0) / sq);
        if (i < cols && j < rows) { const k = j * (cols + 1) + i; idx.push(k, k + 1, k + cols + 1, k + 1, k + cols + 2, k + cols + 1); }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    add(faceUp(g), new THREE.MeshStandardMaterial({ map: checkerTexture(), roughness: 0.92, metalness: 0, ...off(3) }));
  }
  return F;
}
