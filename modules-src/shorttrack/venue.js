import * as THREE from 'three'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js'

// The trackside models and the spectators made in Blender (scripts/blender/shorttrack/venue.py) and the wooded horizon
// (treeline.py). Colour slots go by material name: `tint` (and a spectator's shirt, skin, legs and cap) takes the
// instance's colour, `glass` and `lamp` take the page's own materials, which follow day and night.

const KIT_URL = '/models/shorttrack/venue_kit.glb'
const FANS_URL = '/models/shorttrack/fans_kit.glb'
const SKY_URL = '/modules/shorttrack/sky/'
const HORIZON = { radius: 780, low: -1, high: 10.25, eye: 3 }

export const FAN_POSES = ['sit', 'lean', 'cheer', 'stand']
export const FAN_SLOTS = ['shirt', 'skin', 'legs', 'cap']
/** Spectators within this many metres of the camera are drawn in full, the rest as a light stand-in. */
const FAN_NEAR = { low: 0, med: 34, high: 55 }
/** How many sections the stands are split into: only those in view are drawn. */
const SECTORS = { low: 8, med: 12, high: 16 }
/** Stand-ins need two poses, seated and arms up: the rest can't be told apart at that distance. */
const FAR_POSE = { sit: 'sit', lean: 'sit', cheer: 'cheer', stand: 'cheer' }

function plain(mesh, root) {
  const source = mesh.geometry, geometry = new THREE.BufferGeometry()
  for (const [name, size] of [['position', 3], ['normal', 3], ['uv', 2], ['color', 4]]) {
    const a = source.attributes[name]
    if (!a) continue
    const out = new Float32Array(a.count * size)
    for (let i = 0; i < a.count; i++) for (let k = 0; k < size; k++) out[i * size + k] = k < a.itemSize ? a.getComponent(i, k) : 1
    geometry.setAttribute(name, new THREE.BufferAttribute(out, size))
  }
  geometry.setIndex(Array.from(source.index.array))
  return geometry.applyMatrix4(new THREE.Matrix4().copy(root.matrixWorld).invert().multiply(mesh.matrixWorld))
}

function parts(root) {
  const out = []
  root.updateWorldMatrix(true, true)
  root.traverse((o) => { if (o.isMesh) out.push({ name: o.name, geometry: plain(o, root), slot: o.material.name.replace(/\.\d+$/, ''), material: o.material }) })
  return out
}

/** Both kits, or null when they can't be loaded (the page then keeps its simple shapes). */
export async function loadVenue() {
  const loader = new GLTFLoader().setMeshoptDecoder(MeshoptDecoder)
  try {
    const [kit, fans] = await Promise.all([loader.loadAsync(KIT_URL), loader.loadAsync(FANS_URL)])
    const pieces = new Map(), people = new Map()
    kit.scene.traverse((o) => { if (o.name.startsWith('Prop_') && !pieces.has(o.name.slice(5))) pieces.set(o.name.slice(5), parts(o)) })
    for (const pose of FAN_POSES) for (const lod of [0, 1]) {
      const root = fans.scene.getObjectByName(`Fan_${pose}_${lod}`), slots = parts(root)
      people.set(`${pose}${lod}`, FAN_SLOTS.map((slot) => slots.find((p) => p.name.startsWith(`${slot}_`)).geometry))
    }
    return { pieces, people }
  } catch (error) {
    console.warn('Trackside models unavailable, using simple shapes', error)
    return null
  }
}

/** Places kit pieces as instanced meshes. `spots`: { x, y, z, turn, scale?, stretch?, colour? }. */
export function createPlacer(scene, venue, shared) {
  const materials = new Map(), matrix = new THREE.Matrix4(), turn = new THREE.Quaternion(), up = new THREE.Vector3(0, 1, 0), at = new THREE.Vector3(), size = new THREE.Vector3(), colour = new THREE.Color()
  const materialOf = (part) => {
    if (shared[part.slot]) return shared[part.slot]
    let m = materials.get(part.slot)
    if (!m) {
      const from = part.material
      m = new THREE.MeshStandardMaterial({ color: from.color, roughness: from.roughness, metalness: from.metalness, vertexColors: true, side: THREE.DoubleSide })
      m.name = `venue-${part.slot}`
      materials.set(part.slot, m)
    }
    return m
  }
  return (name, spots, { cast = true } = {}) => {
    const meshes = []
    for (const part of venue.pieces.get(name) ?? []) {
      const mesh = new THREE.InstancedMesh(part.geometry, materialOf(part), spots.length)
      spots.forEach((s, i) => {
        at.set(s.x, s.y, s.z)
        size.setScalar(s.scale ?? 1)
        if (s.stretch) size.multiply(at.clone().set(...s.stretch))
        mesh.setMatrixAt(i, matrix.compose(at, turn.setFromAxisAngle(up, s.turn), size))
        if (part.slot === 'tint') mesh.setColorAt(i, colour.set(s.colour ?? '#8a9099'))
      })
      mesh.castShadow = cast && part.slot !== 'glass' && part.slot !== 'lamp'
      mesh.receiveShadow = true
      mesh.frustumCulled = false
      mesh.name = `venue-${name}-${part.slot}`
      scene.add(mesh)
      meshes.push(mesh)
    }
    return meshes
  }
}

/**
 * The spectators. Seats go into sectors round the track; each sector holds its people twice, in full and as light
 * stand-ins, and `update(camera)` shows the one that suits its distance. `people`: { matrix, pose, colours (one per
 * slot), s (0–1 round the lap) }.
 */
export function createStands(scene, venue, people, material, quality) {
  const near = FAN_NEAR[quality], split = SECTORS[quality]
  const sectors = Array.from({ length: split }, () => ({ poses: new Map(), centre: new THREE.Vector3(), count: 0, full: [], light: [] })), at = new THREE.Vector3(), meshes = []
  for (const person of people) {
    const sector = sectors[Math.min(split - 1, Math.floor(person.s * split))]
    for (const key of near > 0 ? [`${person.pose}0`, `${FAR_POSE[person.pose]}1`] : [`${FAR_POSE[person.pose]}1`]) {
      let list = sector.poses.get(key)
      if (!list) sector.poses.set(key, (list = []))
      list.push(person)
    }
    sector.centre.add(at.setFromMatrixPosition(person.matrix))
    sector.count++
  }
  const live = sectors.filter((s) => s.count)
  for (const sector of live) {
    sector.centre.divideScalar(sector.count)
    sector.reach = 0
    for (const [key, list] of sector.poses) {
      const full = key.endsWith('0')
      for (const p of list) sector.reach = Math.max(sector.reach, at.setFromMatrixPosition(p.matrix).distanceTo(sector.centre))
      venue.people.get(key).forEach((geometry, slot) => {
        const mesh = new THREE.InstancedMesh(geometry, material, list.length)
        list.forEach((p, i) => { mesh.setMatrixAt(i, p.matrix); mesh.setColorAt(i, p.colours[slot]) })
        mesh.computeBoundingSphere()
        mesh.receiveShadow = full
        mesh.userData.cull = true
        mesh.visible = !full
        mesh.name = `fans-${key}-${FAN_SLOTS[slot]}`
        scene.add(mesh)
        meshes.push(mesh)
        sector[full ? 'full' : 'light'].push(mesh)
      })
    }
  }
  return {
    meshes,
    update(eye) {
      if (near <= 0) return
      for (const sector of live) {
        const full = sector.centre.distanceTo(eye) - sector.reach < near
        if (sector.shown === full) continue
        sector.shown = full
        for (const m of sector.full) m.visible = full
        for (const m of sector.light) m.visible = !full
      }
    },
  }
}

/** The wooded horizon: one strip of far woods and hills round the whole scene. */
export function createHorizon(scene, quality) {
  const { radius, low, high, eye } = HORIZON, height = (degrees) => Math.tan((degrees * Math.PI) / 180) * radius
  const columns = 96, position = [], uv = [], index = []
  for (let i = 0; i <= columns; i++) {
    const u = i / columns, a = u * Math.PI * 2, x = Math.cos(a) * radius, z = Math.sin(a) * radius
    position.push(x, eye + height(low), z, x, eye + height(high), z)
    uv.push(u, 0, u, 1)
    if (i < columns) { const k = i * 2; index.push(k, k + 2, k + 1, k + 1, k + 2, k + 3) }
  }
  const geometry = new THREE.BufferGeometry()
  geometry.setAttribute('position', new THREE.Float32BufferAttribute(position, 3))
  geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2))
  geometry.setIndex(index)
  geometry.computeVertexNormals()
  const map = new THREE.TextureLoader().load(`${SKY_URL}treeline${quality === 'low' ? '-low' : ''}.webp`, () => { mesh.visible = true })
  map.colorSpace = THREE.SRGBColorSpace
  map.wrapS = THREE.RepeatWrapping
  map.anisotropy = 4
  const material = new THREE.MeshBasicMaterial({ map, alphaTest: 0.45, fog: false, side: THREE.DoubleSide })
  const mesh = new THREE.Mesh(geometry, material)
  mesh.name = 'horizon'
  mesh.visible = false
  scene.add(mesh)
  return { mesh, setNight(night) { material.color.setRGB(...(night ? [0.012, 0.016, 0.028] : [1.5, 1.45, 1.35])) } }
}
