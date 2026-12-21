import * as THREE from 'three';

const LEVELS = { med: [34, 10, 0.53], medium: [34, 10, 0.53], high: [55, 18, 1], ultra: [55, 18, 1] };
const TAU = Math.PI * 2;

function rng(seed) {
  return () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
}

export function dellsGrassSurface(field, HW, s, lat, apron) {
  if (!field) return null;
  const inset = -HW - lat;
  if (inset < Math.max(0.7, apron + 0.25) || (field.road && inset > field.outerInset(s) - 0.75)) return null;
  const c = field.checker, t = THREE.MathUtils.clamp((lat - c.lat0) / (c.lat1 - c.lat0), 0, 1);
  if (lat >= Math.min(c.lat0, c.lat1) - 0.25 &&
      s >= THREE.MathUtils.lerp(c.s0, c.t0, t) - 0.25 && s <= THREE.MathUtils.lerp(c.s1, c.t1, t) + 0.25) return null;
  const back = field.backLane, mid = (back.s0 + back.s1) / 2;
  if (s >= back.s0 - 0.25 && s <= back.s1 + 0.25 && inset >= back.from - 0.25 && inset <= back.to + 0.25) return null;
  if (Math.abs(s - mid) <= 2.45 && inset >= back.to - 0.25) return null;
  if (field.road && field.lanes.some(l => s >= l.s0 - 0.25 && s <= l.s1 + 0.25 &&
      Math.abs(inset - l.inset(s)) <= l.width(s) / 2 + 0.3)) return null;
  return -0.012;
}

export function makeDellsGrass({ P, HW, center, sample }) {
  const root = new THREE.Group();
  root.name = 'Dells grass blades';
  const material = new THREE.MeshStandardMaterial({ vertexColors: true, side: THREE.DoubleSide, roughness: 1, metalness: 0, emissive: 0x314521, emissiveIntensity: 0.52 });
  const dark = new THREE.Color(0x37462a), dry = new THREE.Color(0x857e52), green = new THREE.Color(0x617944);
  const patches = [];
  const n = Math.ceil(P / 14);
  for (const [a, b] of [[HW + 3.35, HW + 32], [-HW - 12, -HW - 0.7]]) {
    const m = Math.ceil((b - a) / 7);
    for (let k = 0; k < m; k++) for (let j = 0; j < n; j++) {
      const s0 = j * P / n, s1 = (j + 1) * P / n;
      const l0 = a + k * (b - a) / m, l1 = a + (k + 1) * (b - a) / m;
      const c = center((s0 + s1) / 2), l = (l0 + l1) / 2;
      patches.push({ s0, s1, l0, l1, x: c.x + c.nx * l, z: c.z + c.nz * l, seed: 1939 + patches.length * 7919, seen: -1 });
    }
  }
  let quality = [0, 0, 0], pending = [], lastX = Infinity, lastZ = Infinity, tick = 0;

  function makePatch(p) {
    const positions = [], colors = [], normals = [];
    const tint = new THREE.Color(), r = rng(p.seed);
    const count = Math.min(560, Math.ceil((p.s1 - p.s0) * (p.l1 - p.l0) * 6.1));
    for (let i = 0; i < count; i++) {
      const s = p.s0 + (p.s1 - p.s0) * r(), lat = p.l0 + (p.l1 - p.l0) * r();
      const y = sample(s, lat);
      if (!Number.isFinite(y)) continue;
      const c = center(s), wx = c.x + c.nx * lat, wz = c.z + c.nz * lat;
      const x = wx - p.x, z = wz - p.z;
      const macro = (Math.sin(wx * 0.37 + Math.sin(wz * 0.25)) + Math.cos(wz * 0.49)) * 0.25 + 0.5;
      const stripe = 0.87 + 0.13 * (1 + Math.cos((wx * 0.2 + wz * 0.8) * 1.4)) * 0.5;
      for (let j = 0; j < 4; j++) {
        const a = r() * TAU, dx = Math.cos(a), dz = Math.sin(a);
        const rx = (r() - 0.5) * 0.16, rz = (r() - 0.5) * 0.16;
        const h = 0.028 + r() ** 1.6 * 0.093, w = 0.006 + r() * 0.010, lean = h * (0.22 + r() * 0.45);
        positions.push(x + rx - dz * w, y - 0.012, z + rz + dx * w, x + rx + dz * w, y - 0.012, z + rz - dx * w, x + rx + dx * lean, y + h, z + rz + dz * lean);
        tint.copy(dark).multiplyScalar(stripe * (0.83 + r() * 0.28));
        colors.push(tint.r, tint.g, tint.b, tint.r, tint.g, tint.b);
        tint.copy(green).lerp(dry, Math.max(0, macro + r() * 0.4 - 0.61)).multiplyScalar(stripe * (0.78 + r() * 0.5));
        colors.push(tint.r, tint.g, tint.b);
        for (let k = 0; k < 3; k++) normals.push(dx * 0.2, 0.98, dz * 0.2);
      }
    }
    if (!positions.length) { p.empty = true; return; }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setDrawRange(0, Math.floor(g.attributes.position.count * quality[2] / 3) * 3);
    g.computeBoundingSphere();
    p.mesh = new THREE.Mesh(g, material);
    p.mesh.position.set(p.x, 0, p.z);
    p.mesh.receiveShadow = true;
    root.add(p.mesh);
  }

  function dispose(p) {
    if (!p.mesh) return;
    root.remove(p.mesh);
    p.mesh.geometry.dispose();
    p.mesh = null;
  }

  function setQuality(q) {
    const next = LEVELS[q] || [0, 0, 0];
    if (next === quality) return;
    if (next[2] !== quality[2]) for (const p of patches) dispose(p);
    quality = next;
    root.visible = quality[0] > 0;
    pending = [];
    lastX = lastZ = Infinity;
  }

  function update(x, z) {
    if (!root.visible || !Number.isFinite(x) || !Number.isFinite(z)) return;
    if ((x - lastX) ** 2 + (z - lastZ) ** 2 > 1.8 ** 2) {
      lastX = x; lastZ = z; tick++;
      const limit = quality[0] ** 2;
      const close = patches.map(p => [(x - p.x) ** 2 + (z - p.z) ** 2, p]).filter(([d, p]) => d <= limit && !p.empty);
      close.sort((a, b) => a[0] - b[0]);
      const active = new Set(close.slice(0, quality[1]).map(([, p]) => p));
      pending = [...active].filter(p => !p.mesh);
      for (const p of patches) {
        if (active.has(p)) p.seen = tick;
        if (p.mesh) p.mesh.visible = active.has(p);
      }
      const inactive = patches.filter(p => p.mesh && !active.has(p)).sort((a, b) => b.seen - a.seen);
      for (const p of inactive.slice(12)) dispose(p);
    }
    for (let n = 0; n < 2 && pending.length; n++) makePatch(pending.shift());
  }

  root.visible = false;
  return { root, setQuality, update };
}
