import * as THREE from 'three';
import { DELLS_LAYOUT, quarterS, groundY, hillFoot, hillSpan, inPits, landReach, pitRamp } from './shared/DellsScenery';

const mod = (a, n) => ((a % n) + n) % n;

/** Length of each painted section of Dells' outside wall: about 20 yards, black and white in turn. */
export const DELLS_WALL_STRIPE = 18.288;

/** Dells Raceway Park's outside wall, painted in alternating black and white sections about 20 yards long (an even
 * number round the lap, so the colours always alternate). */
export function dellsWallPaint({ addMesh, ribbon, ptY, wallTop, P, HW }) {
  const n = 2 * Math.max(1, Math.round(P / (2 * DELLS_WALL_STRIPE))), len = P / n;
  const paint = [0x151515, 0xf2f2f0].map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, side: THREE.DoubleSide }));
  for (let i = 0; i < n; i++) addMesh(ribbon(ptY(HW + 0.15, () => 0), ptY(HW + 0.15, wallTop), i * len, (i + 1) * len, Math.max(2, Math.ceil(len / 1.5)), 24, 'along'), paint[i % 2]);
}

/** A sign board's canvas texture: dark letters on a light board. */
function signTexture(text) {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96;
  const g = c.getContext('2d');
  g.fillStyle = '#f4efe2'; g.fillRect(0, 0, 512, 96);
  g.strokeStyle = '#b3261e'; g.lineWidth = 8; g.strokeRect(4, 4, 504, 88);
  g.fillStyle = '#b3261e'; g.font = 'bold 58px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText(text, 256, 52);
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4; return t;
}

/**
 * Dells Raceway Park's setting for the Setup Lab test track: the 30° grass hillside from turn 4 round to turn 2,
 * wooden plank bleachers pegged into it from the start of the front stretch to the middle of turns 1–2, the big metal
 * grandstand on top of the hill in turn 1, a small press box over the start line, and the pit lot behind the back
 * stretch with its entrance chute off turn 2 and its exit onto the back stretch.
 * Returns the seats for the crowd, the ground height and the pit test.
 */
export function buildDellsRaceway({ scene, center, ribbon, wallTop, P, L, TURN, HW, S_LINE, TEX, glassMat, layout = DELLS_LAYOUT }) {
  const b = { L, TURN, P, HW };
  const ground = (s, lat) => groundY(s, lat, wallTop(s), layout, b);
  const at = (s, lat, y) => { const c = center(s); return [c.x + c.nx * lat, y, c.z + c.nz * lat]; };
  const add = (geo, mat, shadow = false) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.castShadow = shadow; scene.add(m); return m; };
  const DS = THREE.DoubleSide;
  const foot = hillFoot(b);
  const H = layout.hill, reach = H.climb + H.top + H.back;
  const tile = 2800 / (TEX.grass.repeat?.x || 90);

  // ---- hillside ----
  {
    const shaped = !!layout.areas?.length, far = shaped ? landReach(layout, b) - foot : reach;
    const { s0, span } = shaped ? { s0: 0, span: P } : hillSpan(layout, b), ns = Math.ceil(span / (shaped ? 1.5 : 2)), lats = [];
    for (let d = 0; d <= far + 0.01; d += shaped ? 1.5 : d < H.climb ? 1 : d < H.climb + H.top ? 4 : 6) lats.push(foot + d);
    const nl = lats.length, pos = new Float32Array((ns + 1) * nl * 3), uv = new Float32Array((ns + 1) * nl * 2), idx = [];
    for (let i = 0; i <= ns; i++) {
      const s = s0 + (span * i) / ns;
      for (let j = 0; j < nl; j++) {
        const p = at(s, lats[j], ground(s, lats[j]) - 0.02), k = i * nl + j;
        pos.set(p, k * 3); uv[k * 2] = p[0] / tile; uv[k * 2 + 1] = p[2] / tile;
        if (i < ns && j < nl - 1) idx.push(k, k + nl, k + 1, k + 1, k + nl, k + nl + 1);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const grass = new THREE.MeshStandardMaterial({ map: TEX.grass, normalMap: TEX.grassNormal, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 1, metalness: 0, side: DS });
    add(g, grass);
  }

  const seats = [];
  // ---- wooden plank bleachers pegged into the grass ----
  {
    const B = layout.boards, s0 = quarterS(B.from, b), s1 = quarterS(B.to, b);
    const wood = new THREE.MeshStandardMaterial({ color: 0x9c7a52, roughness: 1, metalness: 0, side: DS });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x6e5236, roughness: 1, metalness: 0, side: DS });
    const segs = Math.ceil((s1 - s0) / 1.5), pegs = [];
    for (let k = 0; k < B.rows; k++) {
      const lat = foot + B.firstRow + k * B.pitch, w = 0.3;
      const top = s => ground(s, lat) + B.seat;
      add(ribbon(s => at(s, lat - w / 2, top(s)), s => at(s, lat + w / 2, top(s)), s0, s1, segs, 2.4, 'across'), wood);
      add(ribbon(s => at(s, lat - w / 2, top(s) - 0.05), s => at(s, lat - w / 2, top(s)), s0, s1, segs, 2.4, 'across'), woodDark);
      for (let s = s0 + 0.5; s < s1; s += B.pegEvery) pegs.push([s, lat, top(s)]);
      for (let s = s0 + 0.4; s < s1 - 0.4; s += 0.62) seats.push([s, lat + 0.12, top(s) - 0.4]);
    }
    const peg = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 1, 0.09).translate(0, -0.5, 0), woodDark, pegs.length), o = new THREE.Object3D();
    pegs.forEach(([s, lat, y], i) => { const p = at(s, lat, y - 0.04); o.position.set(...p); o.scale.set(1, B.seat + 0.25, 1); o.updateMatrix(); peg.setMatrixAt(i, o.matrix); });
    peg.frustumCulled = false; scene.add(peg);
  }

  // ---- metal grandstand on top of the hill in turn 1 ----
  {
    const M = layout.metal, sMid = quarterS(M.at, b), front = foot + H.climb + M.setBack;
    const radius = TURN / Math.PI;
    const ds = (M.width * radius) / (radius + front) / 2, s0 = sMid - ds, s1 = sMid + ds;
    const rise = M.height / M.rows, base = s => ground(s, front - 0.5);
    const alu = new THREE.MeshStandardMaterial({ color: 0xc3c8cd, metalness: 0.35, roughness: 0.75, side: DS });
    const steel = new THREE.MeshStandardMaterial({ color: 0x8a9096, metalness: 0.35, roughness: 0.8, side: DS });
    const deck = new THREE.MeshStandardMaterial({ color: 0x9aa1a8, metalness: 0.3, roughness: 0.85, side: DS });
    const segs = 24;
    for (let k = 0; k < M.rows; k++) {
      const la = front + k * M.depth, lb = la + M.depth, y = s => base(s) + 1.2 + (k + 1) * rise;
      add(ribbon(s => at(s, la, y(s)), s => at(s, lb, y(s)), s0, s1, segs, 4, 'across'), k % 2 ? alu : deck);
      add(ribbon(s => at(s, la, y(s) - rise), s => at(s, la, y(s)), s0, s1, segs, 4, 'across'), steel);
      for (let s = s0 + 0.4; s < s1 - 0.4; s += 0.6) seats.push([s, la + 0.42, y(s)]);
    }
    const back = front + M.rows * M.depth, topY = s => base(s) + 1.2 + M.height;
    add(ribbon(s => at(s, back, base(s)), s => at(s, back, topY(s) + 1.1), s0, s1, segs, 4, 'across'), steel);
    for (const s of [s0, s1]) {
      const pts = [[front, base(s)], [front, base(s) + 1.2 + rise]];
      for (let k = 0; k < M.rows; k++) pts.push([front + (k + 1) * M.depth, base(s) + 1.2 + (k + 1) * rise]);
      pts.push([back, topY(s) + 1.1], [back, base(s)]);
      const pos = [];
      for (let i = 1; i < pts.length - 1; i++) for (const [lat, y] of [pts[0], pts[i], pts[i + 1]]) pos.push(...at(s, lat, y));
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.computeVertexNormals();
      add(g, steel, true);
    }
    const cols = [];
    for (let k = 0; k <= M.rows; k += 4) for (let s = s0 + 0.3; s <= s1; s += 4) cols.push([s, front + k * M.depth, base(s) + 1.2 + k * rise]);
    const colMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.2, 1, 0.2).translate(0, 0.5, 0), steel, cols.length), o = new THREE.Object3D();
    cols.forEach(([s, lat, y], i) => { const g0 = ground(s, lat) - 0.3; o.position.set(...at(s, lat, g0)); o.scale.set(1, Math.max(0.1, y - g0), 1); o.updateMatrix(); colMesh.setMatrixAt(i, o.matrix); });
    colMesh.castShadow = true; colMesh.frustumCulled = false; scene.add(colMesh);
    for (const dy of [0.5, 1.05]) add(ribbon(s => at(s, back - 0.1, topY(s) + dy), s => at(s, back - 0.1, topY(s) + dy + 0.06), s0, s1, segs, 4, 'across'), alu);
  }

  // ---- press box over the start line ----
  {
    const lat = foot + H.climb + 6, y = ground(S_LINE, lat), c = center(S_LINE);
    const wall = new THREE.MeshStandardMaterial({ color: 0xd9d4c8, roughness: 1, metalness: 0 });
    const roof = new THREE.MeshStandardMaterial({ color: 0x5b3a2a, roughness: 1, metalness: 0 });
    const box = new THREE.Mesh(new THREE.BoxGeometry(18, 7, 6), [wall, wall, roof, wall, wall, glassMat]);
    box.position.set(c.x + c.nx * lat, y + 3.5, c.z + c.nz * lat); box.castShadow = true; scene.add(box);
  }

  // ---- concession stand on top of the hill behind the plank bleachers, facing the track ----
  {
    const q = Math.min(layout.boards.to, Math.max(layout.boards.from, 0.3)), s = quarterS(q, b), lat = foot + H.climb + 7, c = center(s);
    const yaw = Math.atan2(c.nx, c.nz), y = Math.min(ground(s, lat - 3), ground(s, lat + 3), ground(s - 6, lat), ground(s + 6, lat));
    const stand = new THREE.Group();
    stand.position.set(...at(s, lat, y)); stand.rotation.y = yaw;
    const siding = new THREE.MeshStandardMaterial({ color: 0xe9e4d6, roughness: 1, metalness: 0 });
    const trim = new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.9, metalness: 0 });
    const dark = new THREE.MeshStandardMaterial({ color: 0x2a2622, roughness: 1, metalness: 0 });
    const roofMat = new THREE.MeshStandardMaterial({ color: 0x4a4f55, roughness: 1, metalness: 0 });
    const counter = new THREE.MeshStandardMaterial({ color: 0xa8acaf, roughness: 0.8, metalness: 0.2 });
    const W = 12, D = 5, Ht = 3.4, part = (geo, mat, x, yy, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, yy, z); m.castShadow = true; m.receiveShadow = true; stand.add(m); return m; };
    part(new THREE.BoxGeometry(W, 0.4, D + 1), new THREE.MeshStandardMaterial({ color: 0x9a978f, roughness: 1, metalness: 0 }), 0, 0.2, 0);
    part(new THREE.BoxGeometry(W, Ht, D), siding, 0, 0.4 + Ht / 2, 0);
    for (const x of [-3.6, 0, 3.6]) {
      part(new THREE.BoxGeometry(3, 1.3, 0.1), dark, x, 2.35, -D / 2 - 0.01);
      part(new THREE.BoxGeometry(3.2, 0.12, 0.6), counter, x, 1.65, -D / 2 - 0.3);
    }
    part(new THREE.BoxGeometry(W + 0.8, 0.3, D + 1.6), roofMat, 0, 0.4 + Ht + 0.15, 0.2);
    const awning = new THREE.Group(); awning.position.set(0, 0.4 + Ht - 0.35, -D / 2); awning.rotation.x = -0.35; stand.add(awning);
    for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(W / 8, 0.06, 1.6), i % 2 ? siding : trim); m.position.set(-W / 2 + W / 16 + (i * W) / 8, 0, -0.8); m.castShadow = true; awning.add(m); }
    part(new THREE.BoxGeometry(7, 1.2, 0.15), [trim, trim, trim, trim, trim, new THREE.MeshStandardMaterial({ map: signTexture('CONCESSIONS'), roughness: 0.9, metalness: 0 })], 0, 0.4 + Ht + 0.95, -D / 2 - 0.2);
    const table = new THREE.MeshStandardMaterial({ color: 0x8a6a46, roughness: 1, metalness: 0 });
    for (const [x, z] of [[-4, -6.5], [0, -7.5], [4, -6.5]]) {
      part(new THREE.BoxGeometry(1.8, 0.08, 0.8), table, x, 0.75, z);
      for (const dz of [-0.65, 0.65]) part(new THREE.BoxGeometry(1.8, 0.06, 0.3), table, x, 0.45, z + dz);
      for (const dx of [-0.7, 0.7]) part(new THREE.BoxGeometry(0.08, 0.75, 1.5), table, x + dx, 0.375, z);
    }
    scene.add(stand);
  }

  // ---- pits: entrance ramp off turn 2 climbing to the top of the hill's slope, lot behind the back stretch, exit onto the back stretch ----
  {
    const Pt = layout.pits, plain = new THREE.MeshStandardMaterial({ map: TEX.asphaltPlain || TEX.asphalt, roughness: 1, metalness: 0, side: DS });
    const gate = new THREE.MeshStandardMaterial({ color: 0xe8c21a, roughness: 0.9, metalness: 0, side: DS });
    const l0 = quarterS(Pt.lot[0], b), l1 = quarterS(Pt.lot[1], b);
    const x0 = quarterS(Pt.exit[0], b), x1 = quarterS(Pt.exit[1], b);
    const ramp = pitRamp(layout, b, wallTop(quarterS(1.5, b))), e0 = ramp.s0, hw = ramp.width / 2 - 0.3;
    const laneLat = s => s <= ramp.s1 ? ramp.lane(s) : ramp.top + (HW + Pt.inner + 6 - ramp.top) * ((s - ramp.s1) / Math.max(1, l0 + 6 - ramp.s1));
    const onLane = d => s => at(s, laneLat(s) + d, ground(s, laneLat(s) + d) + 0.05);
    add(ribbon(s => at(s, HW + 3, wallTop(s) + 0.03), s => at(s, foot + 1.5, wallTop(s) + 0.03), e0 - 1, e0 + 7, 6, 10, 'across'), plain);
    add(ribbon(onLane(-hw), onLane(hw), e0, l0 + 6, Math.ceil((l0 + 6 - e0) / 1.5), 10, 'across'), plain);
    add(ribbon(s => at(s, HW + Pt.inner, 0.03), s => at(s, HW + Pt.outer, 0.03), l0, l1, 60, 10, 'across'), plain);
    add(ribbon(s => at(s, HW + 3, 0.045), s => at(s, HW + Pt.inner + 1, 0.045), x0, x1, 20, 10, 'across'), plain);
    for (const [s0, s1] of [[e0, e0 + 9], [x1 - 9, x1]]) {
      add(ribbon(s => at(s, HW + 0.1, heightAtWall(s) + 0.05), s => at(s, HW + 0.1, wallTop(s) - 0.05), s0, s1, 6, 3, 'along'), gate);
    }
    function heightAtWall(s) { return wallTop(s) - 1.25; }
    const pal = [0xd7263d, 0x1b998b, 0x2e86de, 0xf9c80e, 0xf86624, 0x662e9b, 0x141414, 0xf4f4f4, 0x0b6e4f, 0x1d3557];
    const spots = [];
    for (let row = 0; row < 3; row++) for (let s = l0 + 8; s < l1 - 8; s += 9) spots.push([s, HW + Pt.inner + 8 + row * 14]);
    const n = spots.length, trl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 3.4, 9).translate(0, 2.1, 0), new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.15 }), n);
    const car = new THREE.InstancedMesh(new THREE.BoxGeometry(1.9, 1.1, 4.6).translate(0, 0.55, 0), new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 }), n);
    const o = new THREE.Object3D(), col = new THREE.Color();
    spots.forEach(([s, lat], i) => {
      const c = center(s), yaw = Math.atan2(c.nx, c.nz);
      o.position.set(...at(s, lat, 0)); o.rotation.set(0, yaw, 0); o.updateMatrix(); trl.setMatrixAt(i, o.matrix);
      o.position.set(...at(s, lat - 6.5, 0)); o.updateMatrix(); car.setMatrixAt(i, o.matrix);
      col.setHex(pal[i % pal.length]); trl.setColorAt(i, col); car.setColorAt(i, col.setHex(pal[(i * 7 + 3) % pal.length]));
    });
    for (const m of [trl, car]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); }
  }

  return { seats, ground, reach: landReach(layout, b), inPits: (s, lat) => inPits(mod(s, P), lat, layout, b), topLat: foot + H.climb };
}
