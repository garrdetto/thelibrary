import * as THREE from 'three';
import { DELLS_INFIELD, dellsInfield, quarterS } from './shared/DellsScenery';

const mod = (a, n) => ((a % n) + n) % n;

function checkerTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 128;
  const g = c.getContext('2d');
  for (let y = 0; y < 2; y++) for (let x = 0; x < 2; x++) { g.fillStyle = (x + y) % 2 ? '#141414' : '#f2f2ee'; g.fillRect(x * 64, y * 64, 64, 64); }
  for (let i = 0; i < 400; i++) { g.fillStyle = `rgba(90,110,60,${0.04 + (i % 5) / 100})`; g.fillRect((i * 37) % 128, (i * 61) % 128, 2, 2); }
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 8;
  return t;
}

function padTexture() {
  const c = document.createElement('canvas'); c.width = c.height = 256;
  const g = c.getContext('2d'), img = g.createImageData(256, 256), d = img.data;
  let seed = 11; const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647);
  for (let i = 0; i < 256 * 256; i++) { const n = rnd(), x = i % 256, y = (i / 256) | 0, w = 0.5 + 0.5 * Math.sin(x * 0.05 + y * 0.03) * Math.cos(y * 0.07);
    d[i * 4] = 150 + n * 30 - w * 22; d[i * 4 + 1] = 138 + n * 26 - w * 14; d[i * 4 + 2] = 112 + n * 20 - w * 20; d[i * 4 + 3] = 255; }
  g.putImageData(img, 0, 0);
  const t = new THREE.CanvasTexture(c); t.wrapS = t.wrapT = THREE.RepeatWrapping; t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/**
 * Dells Raceway Park's infield, from the aerial photo: a grass strip inside the racing surface (wider down the back
 * stretch), the infield pit road (asphalt between low white concrete walls: wide down the front stretch with its dark
 * stall boxes, round both ends, a narrow lane down the back stretch) entered off turn 4 and left onto turn 1, the bare
 * centre pad with a band of grass down its back-stretch side, a flagman's booth and the checkered flag area painted on
 * the grass at the finish line.
 */
export function buildDellsInfield({ scene, center, ribbon, P, L, TURN, HW, AP, S_LINE, TEX }) {
  const b = { L, TURN, P, HW }, I = DELLS_INFIELD, F = dellsInfield(b, AP, S_LINE);
  const at = (latF, y) => s => { const c = center(mod(s, P)), lat = typeof latF === 'function' ? latF(s) : latF; return [c.x + c.nx * lat, typeof y === 'function' ? y(s) : y, c.z + c.nz * lat]; };
  const DS = THREE.DoubleSide, off = n => ({ polygonOffset: true, polygonOffsetFactor: -n, polygonOffsetUnits: -n });
  const add = (geo, mat, shadow = false) => { const m = new THREE.Mesh(geo, mat); m.receiveShadow = true; m.castShadow = shadow; scene.add(m); return m; };
  const asphalt = new THREE.MeshStandardMaterial({ map: TEX.asphaltPlain || TEX.asphalt, color: 0x9a9a9a, roughness: 1, metalness: 0, side: DS, ...off(2) });
  const stallMat = new THREE.MeshStandardMaterial({ map: TEX.asphaltPlain || TEX.asphalt, color: 0x6c6c6c, roughness: 1, metalness: 0, side: DS, ...off(3) });
  const white = new THREE.MeshStandardMaterial({ color: 0xe9e9e4, roughness: 0.95, metalness: 0, side: DS });
  const paint = new THREE.MeshStandardMaterial({ color: 0xf2f2ee, roughness: 0.9, metalness: 0, side: DS, ...off(4) });
  const yellow = new THREE.MeshStandardMaterial({ color: 0xe2b414, roughness: 0.9, metalness: 0, side: DS, ...off(4) });
  const padMap = padTexture(); padMap.repeat.set(1, 1);
  const padMat = new THREE.MeshStandardMaterial({ map: padMap, roughness: 1, metalness: 0, side: DS, ...off(1) });
  const grassMat = new THREE.MeshStandardMaterial({ map: TEX.grass, normalMap: TEX.grassNormal || null, roughness: 1, metalness: 0, side: DS, ...off(2) });

  add(ribbon(at(F.pad, 0.02), at(-F.R, 0.02), 0, P, 360, 20, 'across'), padMat);
  {
    const q0 = quarterS(1.85, b), q1 = quarterS(3.15, b), inner = s => F.pad(s) - I.padGrass * F.back(s);
    add(ribbon(at(F.pad, 0.028), at(inner, 0.028), q0, q1, 120, 10, 'across'), grassMat);
  }
  add(ribbon(at(F.roadOut, 0.03), at(F.roadIn, 0.03), 0, P, 480, 10, 'across'), asphalt);
  for (const ln of F.lanes) add(ribbon(at(s => ln.lat(s) - I.laneW / 2, 0.035), at(s => ln.lat(s) + I.laneW / 2, 0.035), ln.s0, ln.s1, 40, 10, 'across'), asphalt);

  const wallRuns = (latF, gaps) => {
    const cuts = gaps.map(([a, c]) => { const a0 = mod(a, P); return [a0, a0 + (c - a)]; }).sort((x, y) => x[0] - y[0]), runs = [];
    if (!cuts.length) runs.push([0, P]);
    cuts.forEach(([, c], i) => runs.push([c, i + 1 < cuts.length ? cuts[i + 1][0] : cuts[0][0] + P]));
    for (const [s0, s1] of runs) {
      if (s1 - s0 < 0.5) continue;
      const n = Math.max(2, Math.ceil((s1 - s0) / 1.5)), inner = s => latF(s) - I.wall;
      add(ribbon(at(latF, 0), at(latF, I.wallH), s0, s1, n, 3, 'along'), white, true);
      add(ribbon(at(inner, 0), at(inner, I.wallH), s0, s1, n, 3, 'along'), white);
      add(ribbon(at(latF, I.wallH), at(inner, I.wallH), s0, s1, n, 3, 'along'), white);
    }
  };
  wallRuns(F.outerWall, F.lanes.map(ln => ln.open));
  wallRuns(F.roadIn, []);

  // pit stalls down the front stretch side of the pit road: dark boxes with white lines against the inner wall
  {
    const s0 = quarterS(I.stalls[0], b), s1 = quarterS(I.stalls[1], b), lines = [];
    for (let s = s0; s <= s1 + 0.01; s += I.stall) lines.push(s);
    const inner = s => F.roadIn(s) + 0.2, outer = s => Math.min(F.roadOut(s) - 2.5, inner(s) + I.stallDepth);
    add(ribbon(at(inner, 0.04), at(outer, 0.04), s0, s1, 80, 6, 'across'), stallMat);
    const box = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.02, 1), paint, lines.length), o = new THREE.Object3D();
    lines.forEach((s, i) => {
      const c = center(s), a = inner(s), z = outer(s), mid = (a + z) / 2;
      o.position.set(c.x + c.nx * mid, 0.045, c.z + c.nz * mid); o.rotation.set(0, Math.atan2(c.nx, c.nz), 0); o.scale.set(1, 1, Math.abs(z - a)); o.updateMatrix(); box.setMatrixAt(i, o.matrix);
    });
    box.receiveShadow = true; scene.add(box);
    add(ribbon(at(s => outer(s) - 0.06, 0.046), at(s => outer(s) + 0.06, 0.046), s0, s1, 60, 10, 'across'), paint);
    add(ribbon(at(s => F.roadOut(s) - 0.5, 0.046), at(s => F.roadOut(s) - 0.65, 0.046), 0, P, 360, 10, 'across'), yellow);
  }

  // checkered flag area on the grass at the finish line, and the flagman's booth beside it
  {
    const C = F.checker, tex = checkerTexture(), sq = I.checker.square, w = Math.abs(C.lat1 - C.lat0);
    tex.repeat.set(1, w / (2 * sq));
    add(ribbon(at(C.lat0, 0.04), at(C.lat1, 0.04), C.s0, C.s1, 12, 2 * sq, 'along'), new THREE.MeshStandardMaterial({ map: tex, roughness: 0.9, metalness: 0, side: DS, ...off(3) }));
    const c = center(C.s0 - 3), lat = (C.lat0 + C.lat1) / 2, g = new THREE.Group();
    g.position.set(c.x + c.nx * lat, 0, c.z + c.nz * lat); g.rotation.y = Math.atan2(c.nx, c.nz);
    const part = (geo, m, x, y, z) => { const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; g.add(mesh); return mesh; };
    const roof = new THREE.MeshStandardMaterial({ color: 0x3d4247, roughness: 1, metalness: 0 });
    part(new THREE.BoxGeometry(2.4, 0.2, 2.4), white, 0, 0.1, 0);
    part(new THREE.BoxGeometry(2.2, 1.1, 2.2), white, 0, 0.75, 0);
    for (const [x, z] of [[-1.05, -1.05], [1.05, -1.05], [-1.05, 1.05], [1.05, 1.05]]) part(new THREE.BoxGeometry(0.1, 1.3, 0.1), white, x, 1.95, z);
    part(new THREE.BoxGeometry(2.7, 0.15, 2.7), roof, 0, 2.65, 0);
    scene.add(g);
  }
  return F;
}
