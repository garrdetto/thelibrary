import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import { seeded } from './dells-geo.js';
import { quarterOf, trackPos, woodsCover, woodsEdge } from './shared/DellsScenery';

/** The pines and oaks round Dells Raceway Park, modelled in Blender (`scripts/blender/shorttrack/dells_woods.py`):
 * three pines and three oaks, each a trunk-and-limb mesh with cut-out foliage, and a flat stand-in of each for trees
 * far from the track. */
export const DELLS_WOODS_URL = '/models/shorttrack/dells_woods.glb';
export const DELLS_TREES = ['Pine_A', 'Pine_B', 'Pine_C', 'Oak_A', 'Oak_B', 'Oak_C'];

/** How many trees a graphics setting plants: spacing of full trees (`cell`), how deep (metres past the first trees)
 * full trees stand before the flat stand-ins take over (`full`), the spacing of the stand-ins (`far`), and how deep the
 * trees that cast shadows stand (`shade`). Full trees stand only within `NEAR` metres of the outside wall (the woods
 * round turns 3 and 4); the woods beyond the lots are always stand-ins. */
export const NEAR = 62;
export const WOODS_DETAIL = {
  low: { cell: 6.2, full: 25, far: 12, shade: 0 },
  med: { cell: 5.8, full: 30, far: 9.5, shade: 10 },
  high: { cell: 5.2, full: 42, far: 8, shade: 14 },
};

const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder);
let loading = null;

function flatParts(root) {
  const out = [];
  root.updateMatrixWorld(true);
  const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), m = new THREE.Matrix4();
  root.traverse((o) => {
    if (!o.isMesh) return;
    const src = o.geometry, g = new THREE.BufferGeometry();
    for (const name of ['position', 'normal', 'uv']) {
      const a = src.attributes[name];
      if (!a) continue;
      const arr = new Float32Array(a.count * a.itemSize);
      for (let i = 0; i < a.count; i++) for (let k = 0; k < a.itemSize; k++) arr[i * a.itemSize + k] = a.getComponent(i, k);
      g.setAttribute(name, new THREE.BufferAttribute(arr, a.itemSize));
    }
    if (src.index) g.setIndex(Array.from(src.index.array));
    g.applyMatrix4(m.multiplyMatrices(inv, o.matrixWorld));
    out.push({ geometry: g, material: o.material });
  });
  return out;
}

function cutOut(material, cutoff) {
  if (material.alphaTest > 0 || material.transparent) { material.transparent = false; material.alphaTest = cutoff; material.side = THREE.DoubleSide; }
  material.roughness = 1; material.metalness = 0;
}

/** Loads the tree models once: for each tree its parts (trunk, foliage) and its far stand-in. */
export function loadDellsWoods(url = DELLS_WOODS_URL) {
  if (!loading) loading = loader.loadAsync(url).then((gltf) => {
    const trees = [];
    for (const name of DELLS_TREES) {
      const node = gltf.scene.getObjectByName(name), far = gltf.scene.getObjectByName(`Far_${name}`);
      if (!node) continue;
      const parts = flatParts(node), box = new THREE.Box3();
      for (const p of parts) { p.geometry.computeBoundingBox(); box.union(p.geometry.boundingBox); cutOut(p.material, 0.38); }
      const farParts = far ? flatParts(far) : [];
      for (const p of farParts) cutOut(p.material, 0.4);
      trees.push({ name, parts, far: farParts, height: box.max.y, spread: Math.max(box.max.x - box.min.x, box.max.z - box.min.z) });
    }
    if (!trees.length) throw new Error('no trees in the model');
    return trees;
  });
  return loading;
}

/** Where every tree stands for a track: [x, z, turn, size, kind, tone, band] with `band` 0 for trees close enough to
 * cast shadows, 1 for the other full trees and 2 for the far stand-ins. `kind` 0 to 2 are pines, 3 to 5 oaks. The same
 * on every load. */
export function woodsPlan({ b, clear, detail = WOODS_DETAIL.low, reach = 330 }) {
  const out = [], r = seeded(4242);
  const cell = detail.cell, half = Math.ceil(reach / cell);
  for (let i = -half; i <= half; i++) for (let j = -half; j <= half; j++) {
    const jx = r(), jz = r(), pick = r(), size = r(), turn = r(), tone = r(), keep = r(), far = r();
    const x = (i + 0.15 + jx * 0.7) * cell, z = (j + 0.15 + jz * 0.7) * cell, p = trackPos(x, z, b), d = p.lat - b.HW - 3;
    if (d < 6) continue;
    const q = quarterOf(p.s, b), cover = woodsCover(q, d);
    if (cover <= 0 || keep > cover) continue;
    const past = d - woodsEdge(q), band = d > NEAR ? 2 : past < detail.shade ? 0 : past < detail.full ? 1 : 2;
    if (band === 2 && far > (cell * cell) / (detail.far * detail.far)) continue;
    if (clear && !clear(p.s, p.lat, x, z)) continue;
    const clump = Math.sin(x * 0.045 + 1.3) * Math.cos(z * 0.052 - 0.4) + Math.sin((x + z) * 0.021), pine = pick < (clump > 0.25 ? 0.72 : 0.3);
    out.push([x, z, turn * Math.PI * 2, 0.82 + size * 0.42, (pine ? 0 : 3) + (Math.floor(pick * 977) % 3), 0.84 + tone * 0.26, band]);
    if (band < 2 && past < 16 && keep < 0.62) { const a2 = far * Math.PI * 2, d2 = 1.8 + jx * 2.2; out.push([x + Math.cos(a2) * d2, z + Math.sin(a2) * d2, jz * Math.PI * 2, 0.3 + size * 0.26, 3 + (Math.floor(tone * 977) % 3), 0.8 + jx * 0.22, 1]); }
  }
  return out;
}

/**
 * Plants the woods: full trees near the track (those nearest it cast shadows) and flat stand-ins beyond. `ground(s,
 * lat)` gives the height of the land; `clear(s, lat, x, z)` is false where no tree may stand. Returns the meshes added.
 */
export function plantDellsWoods({ scene, trees, b, ground, clear, quality = 'low' }) {
  const detail = WOODS_DETAIL[quality] || WOODS_DETAIL.low, plan = woodsPlan({ b, clear, detail }), meshes = [];
  const o = new THREE.Object3D(), col = new THREE.Color(), groups = new Map();
  for (const t of plan) { const key = `${t[4]}|${t[6]}`; let list = groups.get(key); if (!list) groups.set(key, (list = [])); list.push(t); }
  for (const [key, list] of groups) {
    const [kind, band] = key.split('|').map(Number), tree = trees[kind % trees.length], parts = band === 2 && tree.far.length ? tree.far : tree.parts;
    for (const part of parts) {
      const im = new THREE.InstancedMesh(part.geometry, part.material, list.length);
      list.forEach(([x, z, turn, size, , tone], i) => {
        const p = trackPos(x, z, b);
        o.position.set(x, ground(p.s, p.lat) - 0.15, z); o.rotation.set(0, turn, 0); o.scale.set(size, size * (0.94 + ((i * 37) % 13) / 100), size); o.updateMatrix();
        const k = band === 2 ? tone * 0.62 : tone;
        im.setMatrixAt(i, o.matrix); im.setColorAt(i, col.setRGB(k, k * (0.97 + ((i * 53) % 9) / 150), k * 0.94));
      });
      im.castShadow = band === 0; im.receiveShadow = false; im.frustumCulled = false;
      scene.add(im); meshes.push(im);
    }
  }
  return meshes;
}
