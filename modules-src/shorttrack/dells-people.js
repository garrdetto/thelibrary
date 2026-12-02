import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import { seeded } from './dells-geo.js';

const SHIRTS = [0xe63946, 0xf1faee, 0xa8dadc, 0x457b9d, 0x1d3557, 0xffb703, 0xfb8500, 0x2a9d8f, 0x222222, 0x6a4c93, 0xffffff, 0xd62828, 0x3a86ff, 0x3d3d3d, 0x7a7a7a];
const SKINS = [0xf1c27d, 0xe0ac69, 0xc68642, 0x8d5524, 0xffdbac, 0xa1665e];
const PANTS = [0x1f2a44, 0x2b2b2b, 0x3d405b, 0x4a4e69, 0x5e503f, 0x2f3e46, 0x6b705c, 0x284b63];

/** People standing: each spot is [x, y, z, yaw] (feet on the ground, facing `yaw`). Four instanced meshes for all of
 * them (legs, shirt with arms, head, cap), coloured per person. */
export function standingPeople(scene, spots, seed = 1) {
  const n = spots.length;
  if (!n) return [];
  const legs = mergeGeometries([new THREE.BoxGeometry(0.15, 0.86, 0.17).translate(0.095, 0.43, 0), new THREE.BoxGeometry(0.15, 0.86, 0.17).translate(-0.095, 0.43, 0)]);
  const shirt = mergeGeometries([new THREE.CylinderGeometry(0.17, 0.2, 0.62, 10).translate(0, 1.17, 0), new THREE.BoxGeometry(0.09, 0.56, 0.1).translate(0.25, 1.16, 0.02), new THREE.BoxGeometry(0.09, 0.56, 0.1).translate(-0.25, 1.16, 0.02)]);
  const head = mergeGeometries([new THREE.SphereGeometry(0.11, 12, 10).translate(0, 1.62, 0), new THREE.CylinderGeometry(0.05, 0.06, 0.08, 8).translate(0, 1.51, 0)]);
  const cap = mergeGeometries([new THREE.SphereGeometry(0.118, 12, 6, 0, Math.PI * 2, 0, Math.PI / 2).translate(0, 1.64, 0), new THREE.CylinderGeometry(0.09, 0.09, 0.015, 10).scale(1, 1, 1.3).translate(0, 1.64, 0.1)]);
  const mk = g => { const m = new THREE.InstancedMesh(g, new THREE.MeshStandardMaterial({ roughness: 0.9, metalness: 0 }), n); m.castShadow = true; m.receiveShadow = true; m.frustumCulled = false; scene.add(m); return m; };
  const L = mk(legs), S = mk(shirt), H = mk(head), C = mk(cap), r = seeded(seed), o = new THREE.Object3D(), col = new THREE.Color();
  spots.forEach(([x, y, z, yaw], i) => {
    const k = 0.92 + r() * 0.16;
    o.position.set(x, y, z); o.rotation.set(0, yaw, 0); o.scale.set(k * (0.92 + r() * 0.2), k, k); o.updateMatrix();
    for (const m of [L, S, H]) m.setMatrixAt(i, o.matrix);
    if (r() < 0.45) C.setMatrixAt(i, o.matrix); else { o.scale.set(0.001, 0.001, 0.001); o.updateMatrix(); C.setMatrixAt(i, o.matrix); }
    L.setColorAt(i, col.setHex(PANTS[Math.floor(r() * PANTS.length)])); S.setColorAt(i, col.setHex(SHIRTS[Math.floor(r() * SHIRTS.length)]));
    H.setColorAt(i, col.setHex(SKINS[Math.floor(r() * SKINS.length)])); C.setColorAt(i, col.setHex(SHIRTS[Math.floor(r() * SHIRTS.length)]));
  });
  return [L, S, H, C];
}
