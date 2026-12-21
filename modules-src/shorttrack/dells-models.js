import * as THREE from 'three';
import kit from './dells-details.json';

export function pavement(track) {
  const [v, faces] = kit.parts.pavement;
  const positions = [], uv = [], indices = [], vertices = new Map();
  const segments = 90;
  for (let i = 0; i < segments; i++) {
    const local = [];
    for (let j = 0; j < v.length; j += 3) {
      const key = (i * 1000 + v[j]) * 1001 + v[j + 2];
      if (!vertices.has(key)) {
        const s = (i + v[j] / 1000) * track.P / segments, u = v[j + 2] / 1000;
        const lat = (2 * u - 1) * track.HW, c = track.center(s);
        vertices.set(key, positions.length / 3);
        positions.push(c.x + c.nx * lat, track.heightAt(s, lat), c.z + c.nz * lat);
        uv.push(u, s / track.P * Math.round(track.P / 10));
      }
      local.push(vertices.get(key));
    }
    for (let j = 0; j < faces.length; j += 4) indices.push(local[faces[j]], local[faces[j+1]], local[faces[j+2]]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(indices);
  g.computeVertexNormals();
  return g;
}

export function dellsModels(scene) {
  const batches = new Map(), pose = new THREE.Object3D();
  const colors = kit.colors.map(hex => new THREE.Color('#' + hex));
  function place(name, position, yaw = 0, scale = [1,1,1], slope = 0) {
    pose.position.fromArray(position);
    pose.rotation.set(0, yaw, slope, 'YXZ');
    pose.scale.fromArray(scale);
    pose.updateMatrix();
    copy(name, pose.matrix);
  }
  function copy(name, matrix) {
    if (!batches.has(name)) batches.set(name, []);
    batches.get(name).push(matrix.clone());
  }
  function row(name, a, b, aisles, point) {
    let start = a;
    for (const end of [...aisles.map(s => s - 0.72), b]) {
      const n = Math.ceil((end - start) / 2.4);
      for (let i = 0; i < n; i++) {
        const p = new THREE.Vector3(...point(start + i * (end-start) / n));
        const q = new THREE.Vector3(...point(start + (i+1) * (end-start) / n));
        const d = q.clone().sub(p);
        place(name, p.lerp(q, 0.5).toArray(), Math.atan2(-d.z,d.x), [d.length()-0.012,1,1], Math.atan2(d.y,Math.hypot(d.x,d.z)));
      }
      start = end + 1.44;
    }
  }
  function finish() {
    for (const [name, matrices] of batches) {
      const [v, faces] = kit.parts[name], pos = [], rgb = [];
      for (let i = 0; i < faces.length; i += 4) {
        for (let j = i; j < i + 3; j++) {
          const k = faces[j] * 3;
          pos.push(v[k]/1000, v[k+1]/1000, v[k+2]/1000);
          rgb.push(...colors[faces[i+3]].toArray());
        }
      }
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(pos,3));
      geo.setAttribute('color', new THREE.Float32BufferAttribute(rgb,3));
      geo.computeVertexNormals();
      const mat = new THREE.MeshStandardMaterial({vertexColors:true, roughness:1, metalness:0});
      const mesh = new THREE.InstancedMesh(geo,mat,matrices.length);
      mesh.name = 'Dells ' + name;
      matrices.forEach((matrix,i) => mesh.setMatrixAt(i,matrix));
      mesh.castShadow = !['terrace','catch','parked','hauler'].includes(name);
      mesh.receiveShadow = true;
      scene.add(mesh);
    }
    batches.clear();
  }
  return { place, copy, row, finish };
}
