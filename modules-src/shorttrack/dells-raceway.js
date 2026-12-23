import * as THREE from 'three';
import { DELLS_LAYOUT, quarterS, groundY, hillFoot, hillSpan, inPits, landReach, pitRamp, shapesLand, shownItems, itemPose, trackPoint, dellsRaceSceneLayout, dellsBoardBackLat, dellsFrontstretchWalkway } from './shared/DellsScenery';
import { buildDellsItems, buildItem } from './dells-items';
import { buildDellsInfield } from './dells-infield.js';
import { canvasTexture, faceUp, planar, seeded, sheetGeometry, bothSides } from './dells-geo.js';
import { standingPeople } from './dells-people.js';

const mod = (a, n) => ((a % n) + n) % n;

/** Length of each painted section of Dells' outside wall: about 20 yards, black and white in turn. */
export const DELLS_WALL_STRIPE = 18.288;

/** The two openings in the outside wall to the pit lot behind the back stretch (the owner, 2026-12-02: no wall, two
 * cones across each, the car is still held by the invisible wall): the chute off turn 2 (`entry`, from a metre before
 * the ramp leaves the track for `PIT_ENTRY_GAP` metres) and the lane back onto the back stretch (`exit`,
 * `PIT_EXIT_GAP` metres of lap ending at the lane's end). */
export const PIT_ENTRY_GAP = 11;
export const PIT_EXIT_GAP = 14;
export function dellsPitGaps(layout, b) {
  const e0 = quarterS(1.5, b) + (layout.pits.ramp?.after ?? 13.7) - 1, x1 = quarterS(layout.pits.exit[1], b);
  return { entry: [e0, e0 + PIT_ENTRY_GAP], exit: [x1 - PIT_EXIT_GAP, x1 + 1] };
}
export function dellsWallGaps(layout, b) {
  const g = dellsPitGaps(layout, b);
  return [g.entry, g.exit];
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

/** Worn wall paint: scuffs, tyre rubs and chips, as a light map multiplied over the black and white sections. */
function wallWearTexture() {
  return canvasTexture(512, 64, (g, w, h) => {
    g.fillStyle = '#ffffff'; g.fillRect(0, 0, w, h);
    const r = seeded(21);
    for (let i = 0; i < 90; i++) { g.fillStyle = `rgba(40,40,40,${0.05 + r() * 0.16})`; g.fillRect(r() * w, h * (0.25 + r() * 0.6), 20 + r() * 110, 1 + r() * 4); }
    for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(${r() < 0.5 ? '70,70,70' : '150,150,150'},${0.1 + r() * 0.25})`; g.fillRect(r() * w, r() * h, 1 + r() * 5, 1 + r() * 3); }
    const gr = g.createLinearGradient(0, 0, 0, h); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(0.82, 'rgba(0,0,0,0)'); gr.addColorStop(1, 'rgba(30,30,30,0.35)');
    g.fillStyle = gr; g.fillRect(0, 0, w, h);
  });
}

/** Dells Raceway Park's outside wall, painted in alternating black and white sections about 20 yards long (an even
 * number round the lap, so the colours always alternate), with a checkered section under the flag stand at the finish
 * line, and no wall where `gaps` open it. */
export function dellsWallPaint({ addMesh, ribbon, ptY, wallTop, P, HW, S_LINE = 0, gaps = [] }) {
  const n = 2 * Math.max(1, Math.round(P / (2 * DELLS_WALL_STRIPE))), len = P / n, wear = wallWearTexture();
  const paint = [0x1a1a1a, 0xeeeeea].map(color => new THREE.MeshStandardMaterial({ color, map: wear, roughness: 0.9, metalness: 0, side: THREE.DoubleSide }));
  for (let i = 0; i < n; i++) for (const [a, b] of gapRuns(i * len, (i + 1) * len, gaps)) addMesh(ribbon(ptY(HW + 0.15, () => 0), ptY(HW + 0.15, wallTop), a, b, Math.max(2, Math.ceil((b - a) / 1.5)), 9, 'along'), paint[i % 2]);
  const tex = checkerWallTexture(), half = DELLS_FLAG_CHECKER / 2;
  addMesh(ribbon(ptY(HW + 0.13, s => wallTop(s) - 1.25), ptY(HW + 0.13, wallTop), S_LINE - half, S_LINE + half, 8, 2.5, 'along'),
    new THREE.MeshStandardMaterial({ map: tex, roughness: 0.85, metalness: 0, side: THREE.DoubleSide, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
}

/** The white block building in the pit area behind the start of the back stretch (from the straight-down aerial: about
 * 10 by 12 m, a few metres behind the wall, just past turn 2); `lat` is metres out from the wall line. */
export const DELLS_PIT_BUILDING = { id: 'pit-building', kind: 'building', name: 'Pit building', q: 2.15, lat: 15.5, yaw: 0, w: 10, d: 12, h: 4.2, rise: 0, color: '#eeeeea', surface: 'concrete' };

/** Length of the checkered wall section under the flag stand. */
export const DELLS_FLAG_CHECKER = 10;

/** Dells' turns, from the owner's photo of the corner: the bottom 5 feet of the banking is grey concrete (lighter than
 * the asphalt); below the racing surface runs a low ribbed rumble strip, a solid yellow band on the track side
 * (`band`) and then ribs across it painted yellow with bare grey concrete between them (one yellow rib and one grey
 * gap every `rib` metres); past it a strip of worn dirt (`dirt`) fades into the infield grass. */
export const DELLS_TURN_EDGE = { concrete: 1.524, strip: 1.35, band: 0.35, reach: 6, taper: 12, rib: 0.34, dirt: 2.4, concreteTint: 0xb8b8b4 };

/** The rumble strip's paint and its ribs (a normal map). Across the strip `u` runs from the infield side (0) to the
 * racing surface (1); along it one texture repeat is four ribs. */
function stripTextures() {
  const E = DELLS_TURN_EDGE, W = 128, H = 256, ribs = 4, per = H / ribs, on = 0.42, solid = Math.round(W * (1 - E.band / E.strip));
  const rib = y => { const f = (((y % per) + per) % per) / per; return f < on ? Math.sin((f / on) * Math.PI) : 0; };
  const r = seeded(31);
  const map = canvasTexture(W, H, (g) => {
    for (let y = 0; y < H; y++) {
      const f = (y % per) / per, onRib = f < on;
      g.fillStyle = onRib ? '#e6b914' : '#a3a29c'; g.fillRect(0, y, solid, 1);
      g.fillStyle = onRib ? '#edc01a' : '#e2b513'; g.fillRect(solid, y, W - solid, 1);
    }
    g.fillStyle = '#9c9b95'; g.fillRect(0, 0, 4, H);
    for (let i = 0; i < 900; i++) { const dark = r() < 0.7; g.fillStyle = dark ? `rgba(70,62,40,${0.05 + r() * 0.14})` : `rgba(190,186,170,${0.08 + r() * 0.2})`; g.fillRect(r() * W, r() * H, 1 + r() * 3, 1 + r() * 2); }
    for (let i = 0; i < 14; i++) { g.fillStyle = `rgba(30,30,30,${0.06 + r() * 0.1})`; g.fillRect(solid + r() * (W - solid - 10), r() * H, 4 + r() * 10, 6 + r() * 30); }
  });
  const normal = canvasTexture(W, H, (g) => {
    for (let y = 0; y < H; y++) {
      const d = (rib(y + 1) - rib(y - 1)) * 1.8, inv = 1 / Math.hypot(d, 1);
      g.fillStyle = `rgb(128,${Math.round((d * inv * 0.5 + 0.5) * 255)},${Math.round((inv * 0.5 + 0.5) * 255)})`; g.fillRect(0, y, solid, 1);
      g.fillStyle = 'rgb(128,128,255)'; g.fillRect(solid, y, W - solid, 1);
    }
  }, { srgb: false });
  return { map, normal, rep: E.rib * ribs };
}

/** Worn dirt beside the rumble strip: solid against the strip (`u` 1), breaking up into the grass (`u` 0). */
function infieldDirtTexture() {
  return canvasTexture(128, 256, (g, w, h) => {
    const img = g.createImageData(w, h), d = img.data, r = seeded(7);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const u = x / (w - 1), n = r(), i = (y * w + x) * 4;
      const a = Math.min(1, Math.max(0, (u - 0.18) * 1.7 + (n - 0.5) * 0.85 + 0.22 * Math.sin(y * 0.098 + x * 0.05) + 0.12 * Math.sin(y * 0.31)));
      d[i] = 132 + n * 30; d[i + 1] = 108 + n * 24; d[i + 2] = 82 + n * 16; d[i + 3] = 255 * a * a * (3 - 2 * a);
    }
    g.putImageData(img, 0, 0);
  });
}

/** Advertising boards for the back stretch fence: made-up local sponsors, one material each. */
function adBoards() {
  const ads = [['NORTHWOODS', 'AUTO PARTS', '#b3261e', '#ffffff', '#1d1d1d'], ['RIVER CITY', 'TIRE & BRAKE', '#ffffff', '#12336b', '#d62828'], ['LAKESIDE', 'COLA', '#12439b', '#ffffff', '#e8eef7'],
    ['PINE STATE', 'SAVINGS BANK', '#ffffff', '#1d5b34', '#1d1d1d'], ['BADGER', 'TOWING 24 HR', '#f2c200', '#141414', '#141414'], ['FAST LANE', 'FUEL STOP', '#ffffff', '#d2451e', '#1d1d1d']];
  return ads.map(([top, sub, bg, ink, ink2]) => {
    const tex = canvasTexture(512, 128, (g, w, h) => {
      g.fillStyle = bg; g.fillRect(0, 0, w, h);
      g.strokeStyle = ink; g.lineWidth = 6; g.strokeRect(5, 5, w - 10, h - 10);
      g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillStyle = ink; g.font = '900 60px Arial Black, Impact, sans-serif'; g.fillText(top, w / 2, 48, w - 40);
      g.fillStyle = ink2; g.font = '700 30px Arial, Helvetica, sans-serif'; g.fillText(sub, w / 2, 98, w - 60);
      const r = seeded(top.length * 7);
      for (let i = 0; i < 120; i++) { g.fillStyle = `rgba(60,60,60,${0.03 + r() * 0.07})`; g.fillRect(r() * w, r() * h, 2 + r() * 40, 1 + r() * 2); }
    }, { repeat: false });
    return new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, side: THREE.DoubleSide });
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

/** Dells Raceway Park's inside edge of the racing surface, from the owner's photos. Nothing walls the inside of the
 * track: on the straights a yellow line is painted along the edge of the asphalt and the infield grass (or, down the
 * back stretch, a paved lane) starts beside it; through the turns the bottom 5 feet of the banking is concrete, a
 * yellow ribbed rumble strip runs below it, and worn dirt beside the strip fades into the grass. Visual only: the
 * apron drives as before. Returns the stretches of lap that are straight edge (`line`), none that keep an inside wall
 * (`straights`), and `k`. */
export function dellsApron({ addMesh, ribbon, center, heightAt, P, L, TURN, HW, TEX }) {
  const E = DELLS_TURN_EDGE, { spans, straights, k } = dellsTurnEdge({ P, L, TURN });
  const at = (latF, yo) => s => { const c = center(mod(s, P)), lat = latF(s); return [c.x + c.nx * lat, heightAt(mod(s, P), lat) + yo, c.z + c.nz * lat]; };
  const off = n => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
  const band = TEX?.concrete
    ? new THREE.MeshStandardMaterial({ map: TEX.concrete, normalMap: TEX.concreteNormal || null, normalScale: new THREE.Vector2(0.5, 0.5), color: E.concreteTint, roughness: 0.92, metalness: 0, ...off(1) })
    : new THREE.MeshStandardMaterial({ color: 0x9a9892, roughness: 1, metalness: 0, ...off(1) });
  const strip = stripTextures();
  const stripMat = new THREE.MeshStandardMaterial({ map: strip.map, normalMap: strip.normal, normalScale: new THREE.Vector2(1.2, 1.2), roughness: 0.92, metalness: 0, ...off(2) });
  const dirt = new THREE.MeshStandardMaterial({ map: infieldDirtTexture(), transparent: true, depthWrite: false, roughness: 1, metalness: 0, ...off(1) });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xd9b01f, roughness: 0.95, metalness: 0, ...off(3) });
  const up = (fa, fb, a, b, segs, rep, mat) => addMesh(faceUp(ribbon(fa, fb, a, b, segs, rep, 'across')), mat);
  for (const [a, b] of spans) {
    const segs = Math.ceil((b - a) / 0.5);
    up(at(() => -HW, 0.012), at(s => -HW + E.concrete * k(s), 0.012), a, b, segs, 6, band);
    up(at(s => -HW - E.strip * k(s), 0.02), at(() => -HW, 0.02), a, b, segs, strip.rep, stripMat);
    up(at(s => -HW - (E.strip + E.dirt) * k(s), 0.006), at(s => -HW - E.strip * k(s), 0.006), a, b, segs, 7, dirt);
  }
  const line = [[-E.reach - E.taper, L + E.reach + E.taper], [L + TURN - E.reach - E.taper, 2 * L + TURN + E.reach + E.taper]];
  for (const [a, b] of line) up(at(() => -HW - 0.06, 0.016), at(s => -HW - 0.06 + 0.3 * (1 - k(s)), 0.016), a, b, Math.ceil((b - a) / 1.5), 10, yellow);
  return { straights: [], line: straights, k };
}

/**
 * Dells Raceway Park's setting for the Setup Lab test track: the real land around the track from lidar (or the drawn
 * grass hillside from turn 4 round to turn 2 when the layout turns lidar off),
 * wooden plank bleachers pegged into it from the start of the front stretch to the middle of turns 1–2, the big metal
 * grandstand on top of the hill in turn 1, a small press box over the start line, and the pit lot behind the back
 * stretch with its entrance chute off turn 2 and its exit onto the back stretch.
 * Returns the seats for the crowd, the ground height and the pit test.
 */
export function buildDellsRaceway({ scene: host, center, ribbon, wallTop, P, L, TURN, HW, S_LINE = 0, TEX, glassMat, layout = DELLS_LAYOUT, models, builder = false }) {
  const b = { L, TURN, P, HW }, scene = new THREE.Group();
  if (!builder) layout = dellsRaceSceneLayout(layout, b);
  const ground = (s, lat) => groundY(s, lat, wallTop(s), layout, b);
  const at = (s, lat, y) => { const c = center(s); return [c.x + c.nx * lat, y, c.z + c.nz * lat]; };
  const add = (geo, mat, shadow = false) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.castShadow = shadow; scene.add(m); return m; };
  const DS = THREE.DoubleSide;
  const foot = hillFoot(b), walkway = builder ? null : dellsFrontstretchWalkway(layout, b);
  const H = layout.hill, reach = H.climb + H.top + H.back;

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
        pos.set(p, k * 3); uv[k * 2] = p[0] / 2800 + 0.5; uv[k * 2 + 1] = 0.5 - p[2] / 2800;
        if (i < ns && j < nl - 1) idx.push(k, k + 1, k + nl, k + 1, k + nl + 1, k + nl);
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('uv', new THREE.BufferAttribute(uv, 2)); g.setIndex(idx); g.computeVertexNormals();
    const grass = new THREE.MeshStandardMaterial({ map: TEX.grass, normalMap: TEX.grassNormal, normalScale: new THREE.Vector2(0.6, 0.6), roughness: 1, metalness: 0 });
    grass.userData.surface = { kind: 'grass', u: 2800, v: 2800 };
    add(faceUp(g), grass);
  }

  const seats = [];
  // ---- wooden plank bleachers pegged into the grass ----
  {
    const B = layout.boards, s0 = quarterS(B.from, b), s1 = quarterS(B.to, b);
    const wood = new THREE.MeshStandardMaterial({ color: 0x3d6a52, roughness: 1, metalness: 0, side: DS });
    const woodDark = new THREE.MeshStandardMaterial({ color: 0x2b4a3a, roughness: 1, metalness: 0, side: DS });
    const segs = Math.ceil((s1 - s0) / 1.5), pegs = [], aisles = [];
    for (let s = s0 + 18; s < s1 - 6; s += 24) aisles.push(s);
    for (let k = 0; k < B.rows; k++) {
      const lat = foot + B.firstRow + k * B.pitch, w = 0.3;
      const top = s => ground(s, lat) + B.seat;
      if (models) models.row('terrace', s0, s1, aisles, s => at(s, lat, top(s)));
      else {
        add(ribbon(s => at(s, lat - w / 2, top(s)), s => at(s, lat + w / 2, top(s)), s0, s1, segs, 2.4, 'across'), wood);
        add(ribbon(s => at(s, lat - w / 2, top(s) - 0.05), s => at(s, lat - w / 2, top(s)), s0, s1, segs, 2.4, 'across'), woodDark);
      }
      for (let s = s0 + 0.5; s < s1; s += B.pegEvery) if (!models || !aisles.some(a => Math.abs(a-s)<0.74)) pegs.push([s, lat, top(s)]);
      for (let s = s0 + 0.4; s < s1 - 0.4; s += 0.62) if (!models || !aisles.some(a => Math.abs(a-s)<1)) seats.push([s, lat + 0.12, top(s) - 0.4]);
    }
    const peg = new THREE.InstancedMesh(new THREE.BoxGeometry(0.09, 1, 0.09).translate(0, -0.5, 0), woodDark, pegs.length), o = new THREE.Object3D();
    pegs.forEach(([s, lat, y], i) => { const p = at(s, lat, y - 0.04); o.position.set(...p); o.scale.set(1, B.seat + 0.25, 1); o.updateMatrix(); peg.setMatrixAt(i, o.matrix); });
    peg.frustumCulled = false; scene.add(peg);
    const rail = new THREE.MeshStandardMaterial({ color: 0x7d8288, roughness: 0.8, metalness: 0.3, side: DS });
    for (let k = 0; k < B.rows; k++) {
      const lat = foot + B.firstRow + k * B.pitch - 0.42, y = s => ground(s, lat) + B.seat * 0.45;
      if (models) models.row('terrace', s0, s1, aisles, s => at(s, lat, y(s)));
      else add(ribbon(s => at(s, lat - 0.11, y(s)), s => at(s, lat + 0.11, y(s)), s0, s1, segs, 2.4, 'across'), woodDark);
    }
    const backLat = dellsBoardBackLat(layout, b), lastTop = s => ground(s, backLat) + B.seat;
    const openings = walkway ? aisles.filter(s => s > 1 && s < L - 1) : [], runs = [];
    let start = s0;
    for (const s of openings) { runs.push([start, s - 0.75]); start = s + 0.75; }
    runs.push([start, s1]);
    const posts = [];
    for (const [a, z] of runs) {
      for (const dy of [0.55, 1.05]) add(ribbon(s => at(s, backLat, lastTop(s) + dy), s => at(s, backLat, lastTop(s) + dy + 0.05), a, z, Math.max(1, Math.ceil((z - a) / 1.5)), 3, 'along'), rail);
      for (let s = a; s < z; s += 3) posts.push([s, backLat, lastTop(s), 1.1]);
      posts.push([z, backLat, lastTop(z), 1.1]);
    }
    for (const s of aisles) for (let k = 0; k < B.rows; k++) {
      const lat = foot + B.firstRow + k * B.pitch;
      posts.push([s - 0.7, lat, ground(s - 0.7, lat) + B.seat, 0.95], [s + 0.7, lat, ground(s + 0.7, lat) + B.seat, 0.95]);
    }
    const stepMat = new THREE.MeshStandardMaterial({ color: 0x8c8a84, roughness: 1, metalness: 0, side: DS });
    for (const s of aisles) for (let k = 0; k <= B.rows; k++) {
      const lat = foot + B.firstRow + (k - 0.5) * B.pitch, y = ground(s, lat) + 0.12;
      if (models) { const c = center(s); models.place('stair', at(s, lat, y+0.12), Math.atan2(c.nx,c.nz), [1,1,B.pitch]); continue; }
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

  // Concrete walkway between the back row and the building fronts, independent of the inside-wall walkway.
  if (walkway) {
    const { inner, outer } = walkway, n = Math.ceil(L / 0.75), across = 4, pos = [], idx = [], uv = [];
    for (let i = 0; i <= n; i++) for (let j = 0; j <= across; j++) {
      const s = L * i / n, lat = inner + (outer - inner) * j / across, k = i * (across + 1) + j;
      pos.push(...at(s, lat, ground(s, lat) + 0.09)); uv.push(s / 5, j / across);
      if (i < n && j < across) idx.push(k, k + 1, k + across + 1, k + 1, k + across + 2, k + across + 1);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setIndex(idx); geo.computeVertexNormals();
    const mat = new THREE.MeshStandardMaterial({ color: 0xbbbab4, map: TEX.concrete || null, roughness: 0.95, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    add(faceUp(geo), mat).name = 'Dells 10 ft front-stretch walkway';
  }

  // ---- metal grandstand on top of the hill in turn 1 ----
  {
    const M = layout.metal, sMid = quarterS(M.at, b), front = foot + H.climb + M.setBack;
    const radius = TURN / Math.PI;
    const ds = (M.width * radius) / (radius + front) / 2, s0 = sMid - ds, s1 = sMid + ds;
    const rise = M.height / M.rows, base = s => ground(s, front - 0.5);
    const alu = new THREE.MeshStandardMaterial({ color: 0xdbe0e3, metalness: 0.22, roughness: 0.76, side: DS });
    const steel = new THREE.MeshStandardMaterial({ color: 0xaab3b9, metalness: 0.2, roughness: 0.8, side: DS });
    const deck = new THREE.MeshStandardMaterial({ color: 0xb7c1c7, metalness: 0.16, roughness: 0.87, side: DS });
    const segs = 24, aisleS = [];
    for (let s = s0 + 10; s < s1 - 5; s += 13) aisleS.push(s);
    for (let k = 0; k < M.rows; k++) {
      const la = front + k * M.depth, lb = la + M.depth, y = s => base(s) + 1.2 + (k + 1) * rise;
      add(ribbon(s => at(s, la, y(s)), s => at(s, lb, y(s)), s0, s1, segs, 4, 'across'), k % 2 ? alu : deck);
      add(ribbon(s => at(s, la, y(s) - Math.min(0.14, rise)), s => at(s, la, y(s)), s0, s1, segs, 4, 'across'), steel);
      const bl = la + M.depth * 0.62, by = s => y(s) + 0.43;
      if (models) {
        models.row('bleacher', s0, s1, aisleS, s => at(s, bl, by(s)));
        for (const s of aisleS) {
          const c = center(s);
          for (let j = 0; j < 3; j++) models.place('stair', at(s, la + (j+0.5)*M.depth/3, y(s) + j*rise/3), Math.atan2(c.nx,c.nz), [1.35,rise/0.72,M.depth/3]);
        }
      } else {
        add(ribbon(s => at(s, bl - 0.14, by(s)), s => at(s, bl + 0.14, by(s)), s0, s1, segs, 4, 'across'), alu);
        add(ribbon(s => at(s, bl - 0.14, by(s) - 0.12), s => at(s, bl - 0.14, by(s)), s0, s1, segs, 4, 'across'), steel);
      }
      for (let s = s0 + 0.4, j = 0; s < s1 - 0.4; s += 0.6, j++) {
        if ((j + k * 7) % 5 < 2 && (!models || !aisleS.some(a => Math.abs(a-s)<1))) seats.push([s, bl + 0.12, y(s) + 0.03]);
      }
    }
    {
      const benchLegs = [], braces = [];
      for (let k = 0; k < M.rows; k++) for (let s = s0 + 1; s < s1; s += 3) if (!models || !aisleS.some(a => Math.abs(a-s)<0.74)) benchLegs.push([s, front + k * M.depth + M.depth * 0.62, base(s) + 1.2 + (k + 1) * rise]);
      const legMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(0.06, 0.43, 0.06).translate(0, 0.215, 0), steel, benchLegs.length), lo = new THREE.Object3D();
      benchLegs.forEach(([s, lat, y], i) => { lo.position.set(...at(s, lat, y)); lo.updateMatrix(); legMesh.setMatrixAt(i, lo.matrix); });
      legMesh.frustumCulled = false; scene.add(legMesh);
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
    const sideRails = [], perimeterPosts = [];
    for (const s of [s0, s1]) for (let k = 0; k < M.rows; k++) {
      const y = base(s) + 1.2 + (k + 1) * rise;
      const lat = front + k * M.depth;
      if (k % 2 === 0) perimeterPosts.push(at(s, lat, y + 0.54));
      for (const h of [0.55, 1.06]) {
        const p = new THREE.Vector3(...at(s, lat, y + h));
        const q = new THREE.Vector3(...at(s, lat + M.depth, y + h + (k === M.rows - 1 ? 0 : rise)));
        sideRails.push([p, q]);
      }
    }
    for (let s = s0; s < s1; s += 1.4) perimeterPosts.push(at(s, back - 0.1, topY(s) + 0.54));
    const edgePosts = new THREE.InstancedMesh(new THREE.BoxGeometry(0.055, 1.08, 0.055), steel, perimeterPosts.length);
    const edgeRails = new THREE.InstancedMesh(new THREE.BoxGeometry(0.045, 1, 0.045), steel, sideRails.length);
    const edge = new THREE.Object3D(), axis = new THREE.Vector3(0, 1, 0);
    perimeterPosts.forEach((p, i) => { edge.position.set(...p); edge.updateMatrix(); edgePosts.setMatrixAt(i, edge.matrix); });
    sideRails.forEach(([p, q], i) => {
      const d = q.clone().sub(p);
      edge.position.copy(p).lerp(q, 0.5); edge.scale.y = d.length();
      edge.quaternion.setFromUnitVectors(axis, d.normalize()); edge.updateMatrix(); edgeRails.setMatrixAt(i, edge.matrix);
    });
    edgeRails.name = 'Dells Turn 1 open grandstand rails';
    scene.add(edgePosts, edgeRails);
    const cols = [];
    const supports = [...Array.from({ length: Math.ceil(M.rows / 4) }, (_, i) => i * 4), M.rows];
    const supportS = [s0 + 0.04, s1 - 0.04];
    for (let s = s0 + 4; s < s1 - 2; s += 4) supportS.push(s);
    for (const k of supports) for (const s of supportS) cols.push([s, front + k * M.depth, base(s) + 1.2 + k * rise]);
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
  const infield = TEX ? buildDellsInfield({ scene, center, ribbon, P, L, TURN, HW, S_LINE, TEX, models }) : null;

  // ---- placed items: the concession stand, press box and whatever the owner added in the Track builder ----
  const items = buildDellsItems(scene, layout, b, q => wallTop(quarterS(q, b)), glassMat);
  if (models) for (const item of shownItems(layout,b)) {
    const g = items.get(item.id);
    if (!g || item.id === 'frontstretch-entry' || !['concession','pressbox','building'].includes(item.kind)) continue;
    const y = item.kind === 'concession' ? item.h * 4.1 / 3.4 : item.h + (item.kind === 'pressbox' ? 0.22 : 0.3);
    models.place('vent', [g.position.x,g.position.y+y*g.scale.y,g.position.z], g.rotation.y);
  }
  const pitBuilding = { ...DELLS_PIT_BUILDING, lat: HW + DELLS_PIT_BUILDING.lat };

  // ---- pits: exit ramp off turn 2, lot behind the back stretch, haulers well back, lane onto the back stretch, second fence ----
  {
    const Pt = layout.pits, plain = new THREE.MeshStandardMaterial({ map: TEX.asphaltPlain || TEX.asphalt, color: 0xd0d0d0, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    const gravel = new THREE.MeshStandardMaterial({ map: TEX.concrete || null, color: TEX.concrete ? 0xc9b99a : 0xa39678, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -1, polygonOffsetUnits: -1 });
    plain.userData.surface = { kind: 'asphalt', u: 10, v: 10 };
    gravel.userData.surface = { kind: 'dirt', u: 10, v: 10 };
    const l0 = quarterS(Pt.lot[0], b), l1 = quarterS(Pt.lot[1], b);
    const x0 = quarterS(Pt.exit[0], b), x1 = quarterS(Pt.exit[1], b);
    const ramp = pitRamp(layout, b, wallTop(quarterS(1.5, b))), e0 = ramp.s0, hw = ramp.width / 2 - 0.3;
    const laneLat = s => s <= ramp.s1 ? ramp.lane(s) : ramp.top + (HW + Pt.inner + 6 - ramp.top) * ((s - ramp.s1) / Math.max(1, l0 + 6 - ramp.s1));
    const onLane = d => s => at(s, laneLat(s) + d, ground(s, laneLat(s) + d) + 0.05);
    const flat = (fa, fb, a, z, segs, mat) => add(planar(faceUp(ribbon(fa, fb, a, z, segs, 10, 'across')), 10), mat);
    flat(s => at(s, HW + 3, wallTop(s) + 0.03), s => at(s, foot + 1.5, wallTop(s) + 0.03), e0 - 1, e0 + 7, 6, plain);
    flat(onLane(-hw), onLane(hw), e0, l0 + 6, Math.ceil((l0 + 6 - e0) / 1.5), plain);
    flat(s => at(s, HW + 3, Math.max(0.045, ground(s, HW + 3) + 0.045)), s => at(s, HW + Pt.inner + 1, ground(s, HW + Pt.inner + 1) + 0.045), x0, x1, 20, plain);
    function heightAtWall(s) { return wallTop(s) - 1.25; }

    const paved = Pt.paved ?? 44, lotGrid = (lat0, lat1, mat) => {
      const ns = Math.ceil((l1 - l0) / 3), nl = Math.max(1, Math.ceil((lat1 - lat0) / 3)), pos = [], idx = [];
      for (let i = 0; i <= ns; i++) for (let j = 0; j <= nl; j++) { const s = l0 + ((l1 - l0) * i) / ns, lat = lat0 + ((lat1 - lat0) * j) / nl; pos.push(...at(s, lat, ground(s, lat) + 0.03)); }
      for (let i = 0; i < ns; i++) for (let j = 0; j < nl; j++) { const k = i * (nl + 1) + j; idx.push(k, k + nl + 1, k + 1, k + 1, k + nl + 1, k + nl + 2); }
      const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex(idx);
      add(planar(faceUp(g), 10), mat);
    };
    const lotMat = plain.clone(); lotMat.polygonOffset = false; gravel.polygonOffset = false;
    lotGrid(HW + Pt.inner, HW + paved, lotMat);
    lotGrid(HW + paved, HW + Pt.outer, gravel);

    // the chute off turn 2 and the exit onto the back stretch: no wall, yellow wall ends, two cones across each opening
    {
      const gaps = dellsPitGaps(layout, b), yellow = new THREE.MeshStandardMaterial({ color: 0xe8c21a, roughness: 0.9, metalness: 0, side: DS }), cones = [];
      const [n0, n1] = gaps.entry;
      flat(s => at(s, HW - 0.2, heightAtWall(s) + 0.01), s => at(s, HW + 3.2, wallTop(s) + 0.035), n0, n1, 10, plain);
      const [g0, g1] = gaps.exit;
      flat(s => at(s, HW - 0.2, heightAtWall(s) + 0.01), s => at(s, HW + 3.2, Math.max(heightAtWall(s), ground(s, HW + 3.2)) + 0.04), g0, g1, 12, plain);
      for (const [a, z] of [gaps.entry, gaps.exit]) {
        for (const s of [a, z]) {
          const pos = [...at(s, HW + 0.15, 0), ...at(s, HW + 3, 0), ...at(s, HW + 3, wallTop(s)), ...at(s, HW + 0.15, wallTop(s))];
          const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); g.setIndex([0, 1, 2, 0, 2, 3]); g.computeVertexNormals();
          add(g, yellow);
        }
        cones.push(a + (z - a) / 3, a + (2 * (z - a)) / 3);
      }
      const cone = new THREE.ConeGeometry(0.17, 0.7, 12).translate(0, 0.38, 0), base = new THREE.BoxGeometry(0.42, 0.03, 0.42).translate(0, 0.015, 0);
      const band = new THREE.CylinderGeometry(0.105, 0.125, 0.1, 12).translate(0, 0.48, 0);
      const orange = new THREE.MeshStandardMaterial({ color: 0xff5a14, roughness: 0.8, metalness: 0 }), whiteBand = new THREE.MeshStandardMaterial({ color: 0xf2f2f0, roughness: 0.8, metalness: 0 });
      for (const [geo, m] of [[cone, orange], [base, orange], [band, whiteBand]]) {
        const im = new THREE.InstancedMesh(geo, m, cones.length), o = new THREE.Object3D();
        cones.forEach((s, i) => { o.position.set(...at(s, HW + 0.15, heightAtWall(s) + 0.02)); o.updateMatrix(); im.setMatrixAt(i, o.matrix); });
        im.castShadow = true; im.receiveShadow = true; im.frustumCulled = false; scene.add(im);
      }
    }

    const garage = buildItem(pitBuilding, layout, b, q => wallTop(quarterS(q, b)), { glassMat, mats: new Map() });
    scene.add(garage);
    models?.place('vent', [garage.position.x,garage.position.y+pitBuilding.h+0.3,garage.position.z], garage.rotation.y);
    const pb = itemPose(pitBuilding, b), clearOf = (s, lat, r = 5) => { const p = trackPoint(s, lat, b); return Math.hypot(p.x - pb.x, p.z - pb.z) > Math.hypot(pitBuilding.w, pitBuilding.d) / 2 + r; };
    const onExit = (s, lat) => s > x0 - 4 && s < x1 + 4 && lat < HW + Pt.inner + 14;

    const pal = [0xd7263d, 0x1b998b, 0x2e86de, 0xf9c80e, 0xf86624, 0x662e9b, 0x141414, 0xf4f4f4, 0x0b6e4f, 0x1d3557];
    const rnd = seeded(77), o = new THREE.Object3D(), col = new THREE.Color();
    {
      const H0 = Pt.haulers ?? 58, spots = [];
      for (let row = 0; H0 + row * 15 + 9 < Pt.outer; row++) for (let s = l0 + 6; s < l1 - 6; s += 4.6) { const lat = HW + H0 + row * 15; if (clearOf(s, lat, 9) && rnd() > 0.14) spots.push([s, lat, row]); }
      const n = spots.length, white = new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 });
      const box = new THREE.InstancedMesh(new THREE.BoxGeometry(2.55, 3.1, 11).translate(0, 2.55, -0.8), white, n);
      const cab = new THREE.InstancedMesh(new THREE.BoxGeometry(2.4, 2.5, 2.6).translate(0, 1.85, 6.4), new THREE.MeshStandardMaterial({ roughness: 0.7, metalness: 0.15 }), n);
      const under = new THREE.InstancedMesh(new THREE.BoxGeometry(2.5, 1.0, 12.4).translate(0, 0.5, 0.9), new THREE.MeshStandardMaterial({ color: 0x18181a, roughness: 1, metalness: 0 }), n);
      const stripe = new THREE.InstancedMesh(new THREE.BoxGeometry(2.58, 0.7, 11.02).translate(0, 2.3, -0.8), new THREE.MeshStandardMaterial({ roughness: 0.75, metalness: 0.1 }), n);
      spots.forEach(([s, lat, row], i) => {
        const c = center(s), yaw = Math.atan2(c.nx, c.nz) + (row % 2 ? Math.PI : 0) + (rnd() - 0.5) * 0.05, len = 0.82 + rnd() * 0.3;
        o.position.set(...at(s, lat + (rnd() - 0.5) * 1.2, ground(s, lat))); o.rotation.set(0, yaw, 0); o.scale.set(1, 1, len); o.updateMatrix();
        models?.copy('hauler', o.matrix);
        for (const m of [box, cab, under, stripe]) m.setMatrixAt(i, o.matrix);
        const pale = rnd() < 0.7; box.setColorAt(i, col.setHex(pale ? [0xf1f1ee, 0xe6e6e2, 0xdcdcd8, 0xf7f4ea][i % 4] : pal[i % pal.length]));
        cab.setColorAt(i, col.setHex(pal[(i * 3 + 1) % pal.length])); stripe.setColorAt(i, col.setHex(pal[(i * 7 + 3) % pal.length]));
      });
      for (const m of [box, cab, under, stripe]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); }
    }
    const crew = [];
    {
      const spots = [];
      for (let row = 0; row < 3; row++) for (let s = l0 + 10; s < l1 - 8; s += 7.5) { const lat = HW + Pt.inner + 9 + row * 11 + (rnd() - 0.5) * 2; if (clearOf(s, lat, 7) && !onExit(s, lat) && rnd() > 0.3) spots.push([s + (rnd() - 0.5) * 2, lat]); }
      const n = spots.length, paintMat = () => new THREE.MeshStandardMaterial({ roughness: 0.8, metalness: 0.1 });
      const body = new THREE.InstancedMesh(new THREE.BoxGeometry(1.9, 0.62, 4.7).translate(0, 0.62, 0), paintMat(), n);
      const roof = new THREE.InstancedMesh(new THREE.BoxGeometry(1.5, 0.5, 2.0).translate(0, 1.16, -0.25), paintMat(), n);
      const tyres = new THREE.InstancedMesh(new THREE.BoxGeometry(2.0, 0.62, 3.6).translate(0, 0.31, 0), new THREE.MeshStandardMaterial({ color: 0x161616, roughness: 1, metalness: 0 }), n);
      spots.forEach(([s, lat], i) => {
        const c = center(s), yaw = Math.atan2(c.nx, c.nz) + (rnd() < 0.5 ? 0 : Math.PI) + (rnd() - 0.5) * 0.5, truck = rnd() < 0.4;
        o.position.set(...at(s, lat, ground(s, lat) + 0.03)); o.rotation.set(0, yaw, 0); o.scale.set(1, truck ? 1.25 : 1, truck ? 1.15 : 1); o.updateMatrix();
        models?.copy('parked', o.matrix);
        for (const m of [body, roof, tyres]) m.setMatrixAt(i, o.matrix);
        body.setColorAt(i, col.setHex(pal[(i * 7 + 3) % pal.length])); roof.setColorAt(i, col.setHex(truck ? pal[(i * 7 + 3) % pal.length] : 0x22262b));
        if (rnd() < 0.7) for (let k = 0, m = 1 + Math.floor(rnd() * 3); k < m; k++) crew.push([s + (rnd() - 0.5) * 5, lat + (rnd() < 0.5 ? -2.2 : 2.2) + (rnd() - 0.5), rnd() * Math.PI * 2]);
      });
      for (const m of [body, roof, tyres]) { m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); }
    }

    {
      const f0 = e0 + 10, f1 = quarterS(pitBuilding.q, b) - pitBuilding.w / 2 - 1, lat = foot + 1.1, path = [];
      for (let s = f0; s <= f1 + 0.01; s += 1.5) { const p = at(s, lat, 0); path.push([p[0], p[2], s]); }
      if (path.length > 2) {
        const yAt = p => ground(p[2], lat), high = 1.9;
        const mesh = canvasTexture(64, 64, (g) => { g.clearRect(0, 0, 64, 64); g.strokeStyle = 'rgba(196,200,204,1)'; g.lineWidth = 2.4; g.beginPath(); g.moveTo(0, 0); g.lineTo(64, 64); g.moveTo(64, 0); g.lineTo(0, 64); g.stroke(); });
        const link = new THREE.MeshStandardMaterial({ map: mesh, transparent: false, alphaTest: 0.3, roughness: 0.6, metalness: 0.3, side: DS });
        const sheet = sheetGeometry(path, yAt, high, 0.42, true), uv = sheet.attributes.uv;
        for (let i = 0; i < uv.count; i++) uv.setY(i, uv.getY(i) * (high / 0.42));
        add(sheet, link);
        const steel = new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.6, metalness: 0.4 });
        const posts = path.filter((_p, i) => i % 2 === 0), pm = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.035, 0.035, high + 0.05, 6).translate(0, (high + 0.05) / 2, 0), steel, posts.length);
        posts.forEach((p, i) => { o.position.set(p[0], yAt(p), p[1]); o.rotation.set(0, 0, 0); o.scale.set(1, 1, 1); o.updateMatrix(); pm.setMatrixAt(i, o.matrix); });
        pm.castShadow = true; pm.frustumCulled = false; scene.add(pm);
        add(sheetGeometry(path, p => yAt(p) + high - 0.03, 0.05, 1, true), new THREE.MeshStandardMaterial({ color: 0x9aa0a6, roughness: 0.6, metalness: 0.4, side: DS }));
        for (let s = f0 + 14; s < f1 - 1; s += 0.75 + rnd() * 1.5) if (laneLat(s) - hw > lat + 2.2 || s > l0 + 6) crew.push([s, lat + 0.75 + rnd() * 0.5, null]);
      }
    }
    {
      const [g0] = dellsPitGaps(layout, b).exit, a0 = l0 + 3, long = 5.6, gap = 0.5, boards = adBoards();
      for (let i = 0, s = a0; s + long < g0 - 2; i++, s += long + gap) {
        const geo = ribbon(q => at(q, HW + 0.42, wallTop(q) + 0.2), q => at(q, HW + 0.42, wallTop(q) + 1.5), s + long, s, 4, -long, 'along');
        add(geo, boards[i % boards.length]);
      }
    }
    standingPeople(scene, crew.map(([s, lat, yaw]) => { const c = center(s), p = at(s, lat, ground(s, lat) + 0.03); return [p[0], p[1], p[2], yaw ?? Math.atan2(-c.nx, -c.nz) + (rnd() - 0.5) * 0.5]; }), 78);
  }

  const placed = [...shownItems(layout, b), pitBuilding].map(it => ({ ...itemPose(it, b), r: Math.hypot(it.w, it.d) / 2 + 3 }));
  function nearItem(s, lat) { const p = trackPoint(s, lat, b); return placed.some(it => Math.hypot(p.x - it.x, p.z - it.z) < it.r); }
  bothSides(scene);
  host.add(scene);
  return { seats, ground, items, infield, walkway, reach: landReach(layout, b), inPits: (s, lat) => (walkway && mod(s, P) <= L && lat >= walkway.inner && lat <= walkway.outer) || inPits(mod(s, P), lat, layout, b) || nearItem(s, lat), topLat: foot + H.climb };
}
