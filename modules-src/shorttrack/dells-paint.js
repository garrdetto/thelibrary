import * as THREE from 'three';
import { faceUp, seeded } from './dells-geo.js';

const mod = (a, n) => ((a % n) + n) % n;
const smooth = (t) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x); };

/** Dells Raceway Park's painted lines, from the owner's photos (2026-11-30). All faded white unless said otherwise.
 * `finish`: the line across the track at the flag stand. `restart`: two more lines across the track, this many metres
 * before the start of the front stretch (in the exit of turn 4). `dash`: the broken lines round the lap, each given by
 * how far it runs from the outside wall at points along the lap (lap quarters); `inner` runs through the turns only,
 * `pit` is the yellow one close to the wall round turns 1–2, toward the pit exit. */
export const DELLS_LINES = {
  finish: 0.36,
  restart: [9, 30],
  restartWidth: 0.3,
  dash: { len: 1.6, gap: 1.9, width: 0.15 },
  outer: [[0, 5.6], [1, 5.6], [1.15, 5], [1.85, 5], [2, 2.8], [2.6, 6.4], [3, 6.4], [3.12, 3.2], [3.88, 3.2], [4, 5.6]],
  inner: { from: 0.32, turns: [[1.04, 1.96], [3.04, 3.96]] },
  pit: { wall: 1.7, span: [1.06, 1.94] },
};

/** Distance of the outer broken line from the outside wall at lap quarter `q`. */
export function dellsOuterDash(q) {
  const K = DELLS_LINES.outer, u = mod(q, 4);
  for (let i = 0; i + 1 < K.length; i++) if (u >= K[i][0] && u <= K[i + 1][0]) return K[i][1] + (K[i + 1][1] - K[i][1]) * smooth((u - K[i][0]) / (K[i + 1][0] - K[i][0]));
  return K[0][1];
}

/**
 * The look of Dells' racing surface, painted on four strips of canvas laid over the asphalt (one per quarter of the
 * lap): weathered grey with darker lanes where the cars run, black tar over the seams and cracks, tyre marks, and the
 * faded painted lines. Returns the meshes' material so the caller can adjust it for night.
 */
export function dellsTrackPaint({ addMesh, ribbon, center, heightAt, quarterOf, P, L, TURN, HW, S_LINE, detail = 1 }) {
  const D = DELLS_LINES, parts = 4, len = P / parts, W = detail >= 2 ? 1024 : detail >= 1 ? 512 : 256, H = W * 4, wide = 2 * HW;
  const sx = W / wide, sy = H / len;
  const material = (tex) => new THREE.MeshStandardMaterial({ map: tex, transparent: true, depthWrite: false, roughness: 1, metalness: 0, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
  const turnAt = (s) => { const q = quarterOf(mod(s, P)); return (q > 1 && q < 2) || q > 3 ? 1 : 0; };
  /** Where the cars run: low through the turns, out by the wall down the straights. */
  const groove = (s) => {
    const q = quarterOf(mod(s, P)), leg = Math.floor(q) % 2, f = q - Math.floor(q);
    if (leg === 1) return -HW + 2.6 + 1.8 * Math.pow(Math.abs(f - 0.5) * 2, 2.2);
    const out = Math.sin(Math.PI * f); return -HW + 4.4 + (wide - 9.4) * out * out;
  };
  const mats = [];
  for (let part = 0; part < parts; part++) {
    const s0 = part * len, r = seeded(101 + part * 17);
    const mk = () => { const c = document.createElement('canvas'); c.width = W; c.height = H; const g = c.getContext('2d'); g.setTransform(sx, 0, 0, -sy, W / 2, H + s0 * sy); return [c, g]; };
    const [base, g] = mk(), [paintC, p] = mk();
    const spans = [0, -P, P];

    {
      const nw = 64, nh = 256, n = document.createElement('canvas'); n.width = nw; n.height = nh;
      const ng = n.getContext('2d'), img = ng.createImageData(nw, nh), d = img.data, rr = seeded(7 + part);
      const coarse = new Float32Array(17 * 65); for (let i = 0; i < coarse.length; i++) coarse[i] = rr();
      for (let y = 0; y < nh; y++) for (let x = 0; x < nw; x++) {
        const fx = (x / nw) * 16, fy = (y / nh) * 64, x0 = fx | 0, y0 = fy | 0, tx = fx - x0, ty = fy - y0, at = (a, b2) => coarse[b2 * 17 + a];
        const c = (at(x0, y0) * (1 - tx) + at(x0 + 1, y0) * tx) * (1 - ty) + (at(x0, y0 + 1) * (1 - tx) + at(x0 + 1, y0 + 1) * tx) * ty;
        const u = x / nw, a = 0.2 + 0.2 * c + 0.12 * u + (rr() - 0.5) * 0.06, i = (y * nw + x) * 4;
        d[i] = 168; d[i + 1] = 167; d[i + 2] = 162; d[i + 3] = 255 * Math.min(0.6, Math.max(0, a));
      }
      ng.putImageData(img, 0, 0);
      g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.imageSmoothingEnabled = true; g.drawImage(n, 0, 0, W, H); g.restore();
    }
    for (const o of spans) {
      for (const [dw, a] of [[7, 0.016], [6.2, 0.016], [5.4, 0.018], [4.6, 0.02], [3.8, 0.022], [3, 0.024], [2.3, 0.024], [1.6, 0.024], [1, 0.02]]) {
        g.strokeStyle = `rgba(22,22,24,${a})`; g.lineWidth = dw; g.lineCap = 'butt'; g.beginPath();
        for (let s = s0 - 6; s <= s0 + len + 6; s += 2) { const x = groove(s + o); if (s === s0 - 6) g.moveTo(x, s); else g.lineTo(x, s); }
        g.stroke();
      }
    }
    for (let i = 0; i < 22; i++) {
      const s = s0 + r() * len, t = turnAt(s), lat = groove(s) + (r() - 0.5) * (t ? 3 : 6), n = 6 + r() * 16, bend = (r() - 0.5) * 0.05;
      g.strokeStyle = `rgba(12,12,13,${0.06 + r() * 0.12})`; g.lineWidth = 0.16 + r() * 0.18; g.beginPath();
      for (let k = 0; k <= 10; k++) { const ss = s + (n * k) / 10, x = lat + (groove(ss) - groove(s)) + bend * (ss - s) * (ss - s) * 0.05; if (!k) g.moveTo(x, ss); else g.lineTo(x, ss); }
      g.stroke();
    }
    for (let i = 0; i < 3; i++) {
      const s = s0 + r() * len, lat = -HW + r() * (wide - 5), w = 2.5 + r() * 4, h = 5 + r() * 16;
      g.fillStyle = `rgba(30,30,32,${0.1 + r() * 0.12})`; g.fillRect(lat, s, w, h);
      g.strokeStyle = 'rgba(14,14,15,0.55)'; g.lineWidth = 0.06; g.strokeRect(lat, s, w, h);
    }
    const tar = (a) => `rgba(13,13,14,${a})`;
    for (const frac of [0.24, 0.5, 0.76]) {
      g.strokeStyle = tar(0.78); g.lineWidth = 0.075; g.beginPath();
      let lat = -HW + wide * frac, pen = false;
      for (let s = s0 - 2; s <= s0 + len + 2; s += 1) {
        lat += (r() - 0.5) * 0.07; lat += (-HW + wide * frac - lat) * 0.05;
        if (r() < 0.012) pen = false;
        if (!pen) { g.moveTo(lat, s); pen = true; } else g.lineTo(lat, s);
      }
      g.stroke();
    }
    for (let s = s0 + r() * 9; s < s0 + len; s += 7 + r() * 11) {
      const a = -HW + (r() < 0.6 ? 0 : r() * wide * 0.4), z = r() < 0.6 ? HW : a + wide * (0.3 + r() * 0.5), lean = (r() - 0.5) * 1.6;
      g.strokeStyle = tar(0.62 + r() * 0.2); g.lineWidth = 0.07 + r() * 0.06; g.lineJoin = 'round'; g.beginPath();
      let wob = 0;
      for (let k = 0; k <= 24; k++) { wob += (r() - 0.5) * 0.09; wob *= 0.9; const x = a + ((z - a) * k) / 24, y = s + lean * (k / 24) + wob; if (!k) g.moveTo(x, y); else g.lineTo(x, y); }
      g.stroke();
    }
    for (let i = 0; i < 9; i++) {
      let x = -HW + r() * wide, y = s0 + r() * len;
      g.strokeStyle = tar(0.5); g.lineWidth = 0.055; g.lineJoin = 'round'; g.beginPath(); g.moveTo(x, y);
      let dx = (r() - 0.5) * 0.5, dy = 0.4 + r() * 0.5;
      for (let k = 0; k < 14; k++) { dx += (r() - 0.5) * 0.3; x += dx; y += dy; g.lineTo(x, y); }
      g.stroke();
    }

    const white = 'rgba(232,232,226,0.92)', yellow = 'rgba(214,176,40,0.9)';
    const across = (s, w) => { for (const o of spans) { p.fillStyle = white; p.fillRect(-HW + 0.05, s + o - w / 2, wide - 0.25, w); } };
    across(S_LINE, D.finish);
    for (const d of D.restart) across(-d, D.restartWidth);
    const dashes = (latAt, on, color, shift = 0) => {
      const step = D.dash.len + D.dash.gap;
      p.strokeStyle = color; p.lineWidth = D.dash.width; p.lineCap = 'butt';
      for (let k = Math.floor((s0 - 4) / step); k * step < s0 + len + 4; k++) {
        const a = k * step + shift, z = a + D.dash.len;
        if (!on(mod(a, P)) || !on(mod(z, P))) continue;
        p.beginPath(); p.moveTo(latAt(a), a); p.lineTo(latAt((a + z) / 2), (a + z) / 2); p.lineTo(latAt(z), z); p.stroke();
      }
    };
    const qOf = (s) => quarterOf(mod(s, P)), inSpan = (list) => (s) => { const q = qOf(s); return list.some(([a, z]) => q >= a && q <= z); };
    dashes((s) => HW - dellsOuterDash(qOf(s)), () => true, white);
    dashes(() => -HW + wide * D.inner.from, inSpan(D.inner.turns), white, 0.9);
    dashes(() => HW - D.pit.wall, inSpan([D.pit.span]), yellow, 0.4);

    p.globalCompositeOperation = 'destination-out';
    for (let i = 0; i < 5200; i++) { p.fillStyle = `rgba(0,0,0,${0.25 + r() * 0.6})`; p.fillRect(-HW + r() * wide, s0 + r() * len, 0.04 + r() * 0.22, 0.05 + r() * 0.5); }
    for (const o of spans) {
      p.strokeStyle = 'rgba(0,0,0,0.42)'; p.lineWidth = 3.6; p.beginPath();
      for (let s = s0 - 6; s <= s0 + len + 6; s += 2) { const x = groove(s + o); if (s === s0 - 6) p.moveTo(x, s); else p.lineTo(x, s); }
      p.stroke();
    }
    p.globalCompositeOperation = 'source-over';
    g.save(); g.setTransform(1, 0, 0, 1, 0, 0); g.drawImage(paintC, 0, 0); g.restore();

    const tex = new THREE.CanvasTexture(base); tex.colorSpace = THREE.SRGBColorSpace; tex.anisotropy = 16;
    tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
    const mat = material(tex), at = (lat) => (s) => { const c = center(mod(s, P)); return [c.x + c.nx * lat, heightAt(mod(s, P), lat) + 0.009, c.z + c.nz * lat]; };
    addMesh(faceUp(ribbon(at(-HW), at(HW), s0, s0 + len, Math.ceil(len / 0.75), len, 'across')), mat);
    mats.push(mat);
  }
  return mats;
}
