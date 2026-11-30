import * as THREE from 'three';
import { DELLS_LAYOUT, quarterS, groundY, hillFoot, hillSpan, inPits, landReach, pitRamp, shapesLand, shownItems, itemPose, trackPoint } from './shared/DellsScenery';
import { buildDellsItems, buildItem } from './dells-items';
import { buildDellsInfield } from './dells-infield.js';

const mod = (a, n) => ((a % n) + n) % n;

/** Length of each painted section of Dells' outside wall: about 20 yards, black and white in turn. */
export const DELLS_WALL_STRIPE = 18.288;

/** The pit exit opening in the outside wall (the owner, 2026-11-30: coned off, no wall): where the exit lane from the
 * pit lot meets the back stretch, `PIT_EXIT_GAP` metres of lap ending at the lane's end. */
export const PIT_EXIT_GAP = 14;
export function dellsWallGaps(layout, b) {
  const x1 = quarterS(layout.pits.exit[1], b);
  return [[x1 - PIT_EXIT_GAP, x1 + 1]];
}

/** The stretches of `a`–`b` left between the gaps. */
export function gapRuns(a, b, gaps) {
  const cuts = gaps.map(([g0, g1]) => [g0, g1]).sort((x, y) => x[0] - y[0]), out = [];
  let at = a;
  for (const [g0, g1] of cuts) { if (g1 <= at || g0 >= b) continue; if (g0 > at) out.push([at, g0]); at = Math.max(at, g1); }
  if (at < b) out.push([at, b]);
  return out;
}

function checkerWallTexture() {
  return canvasTexture(128, 64, (g) => {
    for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) { g.fillStyle = (x + y) % 2 ? '#141414' : '#f2f2ee'; g.fillRect(x * 32, y * 32, 32, 32); }
  });
}

/** Dells Raceway Park's outside wall, painted in alternating black and white sections about 20 yards long (an even
 * number round the lap, so the colours always alternate), with a checkered section under the flag stand at the finish
 * line, and no wall where `gaps` open it. */
export function dellsWallPaint({ addMesh, ribbon, ptY, wallTop, P, HW, S_LINE = 0, gaps = [] }) {
  const n = 2 * Math.max(1, Math.round(P / (2 * DELLS_WALL_STRIPE))), len = P / n;
  const paint = [0x151515, 0xf2f2f0].map(color => new THREE.MeshStandardMaterial({ color, roughness: 0.85, metalness: 0, side: THREE.DoubleSide }));
  for (let i = 0; i < n; i++) for (const [a, b] of gapRuns(i * len, (i + 1) * len, gaps)) addMesh(ribbon(ptY(HW + 0.15, () => 0), ptY(HW + 0.15, wallTop), a, b, Math.max(2, Math.ceil((b - a) / 1.5)), 24, 'along'), paint[i % 2]);
  const tex = checkerWallTexture(), half = DELLS_FLAG_CHECKER / 2;
  addMesh(ribbon(ptY(HW + 0.13, s => wallTop(s) - 1.25), ptY(HW + 0.13, wallTop), S_LINE - half, S_LINE + half, 8, 2.5, 'along'),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
}

/** The white block building in the hauler lot east of the back stretch (from the aerial photo: about 14 by 8 m, beside
 * the lot's lane, near the middle of the back stretch); `lat` is metres out from the wall line. */
export const DELLS_PIT_BUILDING = { id: 'pit-building', kind: 'building', name: 'Pit building', q: 2.6, lat: 17, yaw: 0, w: 14, d: 8, h: 4.2, rise: 0, color: '#eeeeea', surface: 'concrete' };

/** Length of the checkered wall section under the flag stand. */
export const DELLS_FLAG_CHECKER = 10;

/** Dells' turns, from the owner's photos: the bottom 5 feet of the banking is darker grey concrete (still lighter than
 * the asphalt), then, below the racing surface, a low rumble strip of ribs painted in bold yellow stripes and edged in
 * yellow, then the dirt and grass of the infield. `stripe` is the length of each yellow (and each grey) stripe. */
export const DELLS_TURN_EDGE = { concrete: 1.524, strip: 1.0, reach: 6, taper: 12, rib: 0.3, stripe: 0.9, concreteTint: 0xb8b8b4 };

function canvasTexture(w, h, draw, srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.anisotropy = 8;
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

function stripTextures() {
  const ribs = 6, W = 64, H = 384, per = H / ribs, half = H / 2;
  const rib = y => { const f = (y % per) / per; return f < 0.42 ? Math.sin((f / 0.42) * Math.PI) : 0; };
  const map = canvasTexture(W, H, (g) => {
    for (let y = 0; y < H; y++) {
      const f = (y % per) / per, onRib = f < 0.42, yellow = y < half;
      g.fillStyle = yellow ? (onRib ? '#f0c419' : '#d2a50f') : onRib ? '#c9c8c2' : '#a9a8a2'; g.fillRect(0, y, W, 1);
    }
    g.fillStyle = '#e8b912'; g.fillRect(0, 0, 5, H); g.fillRect(W - 9, 0, 9, H);
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(60,55,45,${0.05 + ((i * 37) % 10) / 100})`; g.fillRect((i * 53) % W, (i * 29) % H, 1 + (i % 2), 1); }
  });
  const normal = canvasTexture(W, H, (g) => {
    for (let y = 0; y < H; y++) {
      const d = (rib(y + 1) - rib((y - 1 + H) % H)) * 1.6, inv = 1 / Math.hypot(d, 1);
      g.fillStyle = `rgb(128,${Math.round((d * inv * 0.5 + 0.5) * 255)},${Math.round((inv * 0.5 + 0.5) * 255)})`; g.fillRect(0, y, W, 1);
    }
  }, false);
  return { map, normal, rep: DELLS_TURN_EDGE.stripe * 2 };
}

function infieldDirtTexture() {
  return canvasTexture(128, 256, (g, w, h) => {
    const img = g.createImageData(w, h), d = img.data;
    let seed = 7; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / w, n = rnd(), grass = Math.min(1, Math.max(0, (u - 0.25) * 1.6 + (n - 0.5) * 0.9 + 0.25 * Math.sin(y * 0.11 + x * 0.05)));
      const dirt = [128 + n * 26, 102 + n * 20, 78 + n * 14], turf = [62 + n * 30, 104 + n * 40, 40 + n * 14], i = (y * w + x) * 4;
      for (let k = 0; k < 3; k++) d[i + k] = dirt[k] + (turf[k] - dirt[k]) * grass;
      d[i + 3] = 255;
    }
    g.putImageData(img, 0, 0);
  });
}

/** The two turns' stretches of lap (with `reach` metres either side) and how far the turn edge is in at `s` (0 on the
 * straights, 1 through the turns, easing in and out over `taper` metres). */
export function dellsTurnEdge({ P, L, TURN }) {
  const E = DELLS_TURN_EDGE, spans = [[L - E.reach, L + TURN + E.reach], [2 * L + TURN - E.reach, P + E.reach]];
  const ease = x => { const t = Math.min(1, Math.max(0, x)); return t * t * (3 - 2 * t); };
  const k = s => {
    s = mod(s, P);
    let best = 0;
    for (const [a, b] of spans) for (const off of [-P, 0, P]) { const x = s + off; if (x >= a && x <= b) best = Math.max(best, ease((x - a) / E.taper) * ease((b - x) / E.taper)); }
    return best;
  };
  const straights = [[E.reach, L - E.reach], [L + TURN + E.reach, 2 * L + TURN - E.reach]];
  return { spans, straights, k };
}

/** Dells Raceway Park's inside edge of the racing surface. On the straights the concrete apron runs to the low inside
 * wall as at every track; through the turns the bottom 3 feet of the banking is concrete, a yellow-striped rumble strip
 * runs along the bottom of the banking, and past it lies the dirt and grass of the infield (no inside wall). Returns
 * the stretches of lap that keep the inside wall and the yellow line. */
export function dellsApron({ addMesh, ribbon, center, heightAt, P, L, TURN, HW, AP, TEX }) {
  const E = DELLS_TURN_EDGE, { spans, straights, k } = dellsTurnEdge({ P, L, TURN });
  const at = (latF, yo) => s => { const c = center(mod(s, P)), lat = latF(s); return [c.x + c.nx * lat, heightAt(mod(s, P), lat) + yo, c.z + c.nz * lat]; };
  const DS = THREE.DoubleSide, off = n => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
  const concrete = TEX?.concrete
    ? new THREE.MeshStandardMaterial({ map: TEX.concrete, normalMap: TEX.concreteNormal || null, normalScale: new THREE.Vector2(0.5, 0.5), roughness: 0.9, metalness: 0, side: DS })
    : new THREE.MeshStandardMaterial({ color: 0x8d8a84, roughness: 1, metalness: 0, side: DS });
  const edge = s => -HW - AP * (1 - k(s)) - E.strip * k(s);
  addMesh(ribbon(at(edge, 0), at(() => -HW, 0), 0, P, 720, 6, 'across'), concrete);
  const band = concrete.clone(); Object.assign(band, off(1)); band.color = new THREE.Color(E.concreteTint);
  const strip = stripTextures();
  const stripMat = new THREE.MeshStandardMaterial({ map: strip.map, normalMap: strip.normal, normalScale: new THREE.Vector2(1, 1), roughness: 0.92, metalness: 0, side: DS, ...off(2) });
  const dirt = new THREE.MeshStandardMaterial({ map: infieldDirtTexture(), roughness: 1, metalness: 0, side: DS, ...off(1) });
  for (const [a, b] of spans) {
    const segs = Math.ceil((b - a) / 0.5);
    addMesh(ribbon(at(() => -HW, 0.012), at(s => -HW + E.concrete * k(s), 0.012), a, b, segs, 6, 'across'), band);
    addMesh(ribbon(at(() => -HW, 0.02), at(s => -HW - E.strip * k(s), 0.02), a, b, segs, strip.rep, 'across'), stripMat);
    addMesh(ribbon(at(edge, 0.004), at(() => -HW - AP - 0.15, 0.004), a, b, segs, 8, 'across'), dirt);
  }
  return { straights, k };
}

/**
 * Dells Raceway Park's setting for the Setup Lab test track: the real land around the track from lidar (or the drawn
 * grass hillside from turn 4 round to turn 2 when the layout turns lidar off),
 * wooden plank bleachers pegged into it from the start of the front stretch to the middle of turns 1–2, the big metal
 * grandstand on top of the hill in turn 1, a small press box over the start line, and the pit lot behind the back
 * stretch with its entrance chute off turn 2 and its exit onto the back stretch.
 * Returns the seats for the crowd, the ground height and the pit test.
 */
export function buildDellsRaceway({ scene, center, ribbon, wallTop, P, L, TURN, HW, AP = 6, S_LINE = 0, TEX, glassMat, layout = DELLS_LAYOUT }) {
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
    const shaped = shapesLand(layout, b), far = shaped ? landReach(layout, b) - foot : reach;
    const { s0, span } = shaped ? { s0: 0, span: P } : hillSpan(layout, b), ns = Math.ceil(span / (shaped ? 1.5 : 2)), lats = [];
    for (let d = 0; d <= far + 0.01; d += shaped ? (d < 60 ? 1.5 : 3) : d < H.climb ? 1 : d < H.climb + H.top ? 4 : 6) lats.push(foot + d);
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
    const rail = new THREE.MeshStandardMaterial({ color: 0x7d8288, roughness: 0.8, metalness: 0.3, side: DS });
    for (let k = 0; k < B.rows; k++) {
      const lat = foot + B.firstRow + k * B.pitch - 0.42, y = s => ground(s, lat) + B.seat * 0.45;
      add(ribbon(s => at(s, lat - 0.11, y(s)), s => at(s, lat + 0.11, y(s)), s0, s1, segs, 2.4, 'across'), woodDark);
    }
    const backLat = foot + B.firstRow + (B.rows - 1) * B.pitch + 0.35, lastTop = s => ground(s, backLat) + B.seat;
    for (const dy of [0.55, 1.05]) add(ribbon(s => at(s, backLat, lastTop(s) + dy), s => at(s, backLat, lastTop(s) + dy + 0.05), s0, s1, segs, 3, 'along'), rail);
    const posts = [], aisles = [];
    for (let s = s0; s <= s1 + 0.01; s += 3) posts.push([s, backLat, lastTop(s), 1.1]);
    for (let s = s0 + 18; s < s1 - 6; s += 24) aisles.push(s);
    for (const s of aisles) for (let k = 0; k < B.rows; k++) {
      const lat = foot + B.firstRow + k * B.pitch;
      posts.push([s - 0.7, lat, ground(s - 0.7, lat) + B.seat, 0.95], [s + 0.7, lat, ground(s + 0.7, lat) + B.seat, 0.95]);
    }
    const stepMat = new THREE.MeshStandardMaterial({ color: 0x8c8a84, roughness: 1, metalness: 0, side: DS });
    for (const s of aisles) for (let k = 0; k <= B.rows; k++) {
      const lat = foot + B.firstRow + (k - 0.5) * B.pitch, y = ground(s, lat) + 0.12;
      const st = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.24, B.pitch * 0.98), stepMat), c = center(s);
      st.position.set(...at(s, lat, y)); st.rotation.y = Math.atan2(c.nx, c.nz); st.receiveShadow = true; scene.add(st);
    }
    for (const s of aisles) for (const off of [-0.7, 0.7]) {
      const lat0 = foot + B.firstRow, lat1 = foot + B.firstRow + (B.rows - 1) * B.pitch, n = B.rows * 2, pos = [], idx = [];
      for (let i = 0; i <= n; i++) { const lat = lat0 + ((lat1 - lat0) * i) / n, y = ground(s + off, lat) + B.seat + 0.95; pos.push(...at(s + off, lat, y), ...at(s + off, lat, y + 0.05)); if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); add(g, rail);
    }
    const postMesh = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.03, 1, 6).translate(0, 0.5, 0), rail, posts.length), po = new THREE.Object3D();
    posts.forEach(([s, lat, y, h], i) => { po.position.set(...at(s, lat, y)); po.scale.set(1, h, 1); po.updateMatrix(); postMesh.setMatrixAt(i, po.matrix); });
    postMesh.frustumCulled = false; scene.add(postMesh);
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
      const bl = la + M.depth * 0.62, by = s => y(s) + 0.43;
      add(ribbon(s => at(s, bl - 0.14, by(s)), s => at(s, bl + 0.14, by(s)), s0, s1, segs, 4, 'across'), alu);
      add(ribbon(s => at(s, bl - 0.14, by(s) - 0.12), s => at(s, bl - 0.14, by(s)), s0, s1, segs, 4, 'across'), steel);
      for (let s = s0 + 0.4; s < s1 - 0.4; s += 0.6) seats.push([s, bl + 0.12, y(s) + 0.03]);
    }
    {
      const benchLegs = [], braces = [];
      for (let k = 0; k < M.rows; k++) for (let s = s0 + 1; s < s1; s += 3) benchLegs.push([s, front + k * M.depth + M.depth * 0.62, base(s) + 1.2 + (k + 1) * rise]);
      const legMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.43, 0.06).translate(0, 0.215, 0), steel, benchLegs.length), lo = new THREE.Object3D();
      benchLegs.forEach(([s, lat, y], i) => { lo.position.set(...at(s, lat, y)); lo.updateMatrix(); legMesh.setMatrixAt(i, lo.matrix); });
      legMesh.frustumCulled = false; scene.add(legMesh);
      const aisleS = [];
      for (let s = s0 + 10; s < s1 - 5; s += 13) aisleS.push(s);
      const handrail = new THREE.MeshStandardMaterial({ color: 0xd9a21a, roughness: 0.7, metalness: 0.3, side: DS });
      for (const s of aisleS) {
        const pos = [], idx = [], n = M.rows;
        for (let i = 0; i <= n; i++) { const lat = front + i * M.depth, y = base(s) + 1.2 + Math.max(1, i) * rise + 0.95; pos.push(...at(s, lat, y), ...at(s, lat, y + 0.06)); if (i < n) idx.push(i * 2, i * 2 + 1, i * 2 + 2, i * 2 + 1, i * 2 + 3, i * 2 + 2); }
        const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx); g.computeVertexNormals(); add(g, handrail);
        for (let i = 1; i <= n; i += 2) braces.push([s, front + i * M.depth, base(s) + 1.2 + i * rise]);
      }
      const hp = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.03, 0.03, 0.95, 6).translate(0, 0.475, 0), handrail, braces.length), ho = new THREE.Object3D();
      braces.forEach(([s, lat, y], i) => { ho.position.set(...at(s, lat, y)); ho.updateMatrix(); hp.setMatrixAt(i, ho.matrix); });
      hp.frustumCulled = false; scene.add(hp);
      const fy = s => base(s) + 1.2 + rise;
      for (const dy of [0.5, 1.0]) add(ribbon(s => at(s, front + 0.05, fy(s) + dy), s => at(s, front + 0.05, fy(s) + dy + 0.06), s0, s1, segs, 4, 'along'), alu);
      add(ribbon(s => at(s, front - 0.02, base(s)), s => at(s, front - 0.02, fy(s)), s0, s1, segs, 4, 'along'), steel);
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
    {
      const xs = [];
      for (let k = 0; k < M.rows; k += 4) for (let s = s0 + 0.3; s + 4 <= s1; s += 4) xs.push([s, front + k * M.depth]);
      const xMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, 1, 0.08), steel, xs.length * 2), xo = new THREE.Object3D();
      xs.forEach(([s, lat], i) => {
        const a = at(s, lat, 0), c2 = at(s + 4, lat, 0), y0 = ground(s, lat), y1 = Math.min(base(s) + 1.2 + (lat - front) / M.depth * rise, base(s + 4) + 1.2 + (lat - front) / M.depth * rise) - 0.2;
        const len = Math.hypot(c2[0] - a[0], y1 - y0, c2[2] - a[2]), mx = (a[0] + c2[0]) / 2, mz = (a[2] + c2[2]) / 2, my = (y0 + y1) / 2;
        for (const [j, sign] of [[0, 1], [1, -1]]) {
          xo.position.set(mx, my, mz); xo.scale.set(1, len, 1);
          const dir = new THREE.Vector3(c2[0] - a[0], sign * (y1 - y0), c2[2] - a[2]).normalize();
          xo.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir); xo.updateMatrix(); xMesh.setMatrixAt(i * 2 + j, xo.matrix);
        }
      });
      xMesh.castShadow = true; xMesh.frustumCulled = false; scene.add(xMesh);
    }
    for (const dy of [0.5, 1.05]) add(ribbon(s => at(s, back - 0.1, topY(s) + dy), s => at(s, back - 0.1, topY(s) + dy + 0.06), s0, s1, segs, 4, 'across'), alu);
  }

  // ---- infield: pit road ring with stalls, centre pad, checkered flag area past the finish line ----
  const infield = TEX ? buildDellsInfield({ scene, center, ribbon, P, L, TURN, HW, AP, S_LINE, TEX }) : null;

  // ---- placed items: the concession stand, press box and whatever the owner added in the Track builder ----
  const items = buildDellsItems(scene, layout, b, q => wallTop(quarterS(q, b)), glassMat);
  const pitBuilding = { ...DELLS_PIT_BUILDING, lat: HW + DELLS_PIT_BUILDING.lat };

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
    add(ribbon(s => at(s, HW + Pt.inner, ground(s, HW + Pt.inner) + 0.03), s => at(s, HW + Pt.outer, ground(s, HW + Pt.outer) + 0.03), l0, l1, 60, 10, 'across'), plain);
    add(ribbon(s => at(s, HW + 3, Math.max(0.045, ground(s, HW + 3) + 0.045)), s => at(s, HW + Pt.inner + 1, ground(s, HW + Pt.inner + 1) + 0.045), x0, x1, 20, 10, 'across'), plain);
    add(ribbon(s => at(s, HW + 0.1, heightAtWall(s) + 0.05), s => at(s, HW + 0.1, wallTop(s) - 0.05), e0, e0 + 9, 6, 3, 'along'), gate);
    function heightAtWall(s) { return wallTop(s) - 1.25; }
    // the exit onto the back stretch: no wall, an opening coned off along the wall line
    {
      const [g0, g1] = dellsWallGaps(layout, b)[0];
      add(ribbon(s => at(s, HW - 0.2, heightAtWall(s) + 0.01), s => at(s, HW + 3.2, Math.max(heightAtWall(s), ground(s, HW + 3.2)) + 0.04), g0, g1, 12, 10, 'across'), plain);
      const cones = [];
      for (let s = g0 + 0.6; s < g1 - 0.3; s += 1.6) cones.push(s);
      const cone = new THREE.ConeGeometry(0.17, 0.7, 12).translate(0, 0.38, 0), base = new THREE.BoxGeometry(0.42, 0.03, 0.42).translate(0, 0.015, 0);
      const band = new THREE.CylinderGeometry(0.105, 0.125, 0.1, 12).translate(0, 0.48, 0);
      const orange = new THREE.MeshStandardMaterial({ color: 0xff5a14, roughness: 0.8, metalness: 0 }), whiteBand = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.8, metalness: 0 });
      for (const [geo, m] of [[cone, orange], [base, orange], [band, whiteBand]]) {
        const im = new THREE.InstancedMesh(geo, m, cones.length), o = new THREE.Object3D();
        cones.forEach((s, i) => { o.position.set(...at(s, HW + 0.15, heightAtWall(s) + 0.02)); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
        im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; scene.add(im);
      }
    }
    // the building east of the track, in the lot where the haulers park
    scene.add(buildItem(pitBuilding, layout, b, q => wallTop(quarterS(q, b)), { glassMat, mats: new Map() }));
    const pb = itemPose(pitBuilding, b), clearOf = (s, lat) => { const p = trackPoint(s, lat, b); return Math.hypot(p.x - pb.x, p.z - pb.z) > Math.hypot(pitBuilding.w, pitBuilding.d) / 2 + 5; };
    const pal = [0xd7263d, 0x1b998b, 0x2e86de, 0xf9c80e, 0xf86624, 0x662e9b, 0x141414, 0xf4f4f4, 0x0b6e4f, 0x1d3557];
    const spots = [];
    for (let row = 0; row < 3; row++) for (let s = l0 + 8; s < l1 - 8; s += 9) { const lat = HW + Pt.inner + 8 + row * 14; if (clearOf(s, lat) && clearOf(s, lat - 6.5)) spots.push([s, lat]); }
    const n = spots.length, trl = new THREE.InstancedMesh(new THREE.BoxGeometry(2.6, 3.4, 9).translate(0, 2.1, 0), new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.15 }), n);
    const car = new THREE.InstancedMesh(new THREE.BoxGeometry(1.9, 1.1, 4.6).translate(0, 0.55, 0), new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 }), n);
    const o = new THREE.Object3D(), col = new THREE.Color();
    spots.forEach(([s, lat], i) => {
      const c = center(s), yaw = Math.atan2(c.nx, c.nz);
      o.position.set(...at(s, lat, ground(s, lat))); o.rotation.set(0, yaw, 0); o.updateMatrix(); trl.setMatrixAt(i, o.matrix);
      o.position.set(...at(s, lat - 6.5, ground(s, lat - 6.5))); o.updateMatrix(); car.setMatrixAt(i, o.matrix);
      col.setHex(pal[i % pal.length]); trl.setColorAt(i, col); car.setColorAt(i, col.setHex(pal[(i * 7 + 3) % pal.length]));
    });
    for (const m of [trl, car]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); }
  }

  const placed = [...shownItems(layout, b), pitBuilding].map(it => ({ ...itemPose(it, b), r: Math.hypot(it.w, it.d) / 2 + 3 }));
  function nearItem(s, lat) { const p = trackPoint(s, lat, b); return placed.some(it => Math.hypot(p.x - it.x, p.z - it.z) < it.r); }
  return { seats, ground, items, infield, reach: landReach(layout, b), inPits: (s, lat) => inPits(mod(s, P), lat, layout, b) || nearItem(s, lat), topLat: foot + H.climb };
}
