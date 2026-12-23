import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import type { Cabin } from './Cabin'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { DynamicTexture } from '@babylonjs/core/Materials/Textures/dynamicTexture'
import { Texture } from '@babylonjs/core/Materials/Textures/texture'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { ModelName, ModelTemplate } from '../core/ModelLibrary'
import type { SkinnedTemplate } from '../core/SkinnedModel'
import type { Foliage } from './Foliage'
import { hash } from './FoliagePlacement'
import { smoothstep } from './Terrain'
import { microBump } from './MicroBump'
import type { LakeFlora } from './LakeFlora'
import { timberGrain } from './TimberGrain'

/** Lays the wood scan along a merged mesh's boards and logs, splitting corners where the grain turns. */
export function grain(mesh: Mesh): void {
  const kinds = ['position', 'normal', 'color'] as const
  const old = kinds.map((kind) => mesh.getVerticesData(kind))
  const { uv, from, indices } = timberGrain({ positions: old[0]!, indices: mesh.getIndices()!, colors: old[2] })
  kinds.forEach((kind, k) => {
    const source = old[k]
    if (!source) return
    const size = kind === 'color' ? 4 : 3
    const data = new Float32Array(from.length * size)
    for (let i = 0; i < from.length; i++) for (let c = 0; c < size; c++) data[i * size + c] = source[from[i] * size + c]
    mesh.setVerticesData(kind, data)
  })
  mesh.setVerticesData('uv', uv)
  mesh.setIndices(indices, from.length)
}

/** The model files carry their own shade in the colors; in linear light that goes twice as deep, so it is lifted back. */
function lift(mesh: Mesh, power: number): void {
  const c = mesh.getVerticesData('color')!
  for (let i = 0; i < c.length; i++) if (i % 4 < 3) c[i] = Math.max(0, c[i]) ** power
  mesh.setVerticesData('color', c)
}

/** Work on the original templates once, before any instances or grass LODs are made. */
export function finishLakeModels(models: Map<ModelName, ModelTemplate>, hunter: SkinnedTemplate, flora: LakeFlora): void {
  const cabin = models.get('cabin')!
  const scene = cabin.parts.values().next().value!.mesh.getScene()
  // Keep each part's baked colour atlas, including the instruments and hull markings.
  for (const { mesh, pivot } of models.get('boat')!.parts.values()) {
    const finish = mesh.material
    if (finish instanceof StandardMaterial && finish.diffuseTexture) {
      finish.specularColor.set(0.032, 0.032, 0.031)
      finish.specularPower = 54
      finish.ambientColor.set(0.46, 0.47, 0.5)
    }
    const p = mesh.getVerticesData('position')!
    const c = mesh.getVerticesData('color')!
    for (let i = 0, j = 0; i < p.length; i += 3, j += 4) {
      const x = Math.abs(p[i] + pivot.x), y = p[i + 1] + pivot.y, z = p[i + 2] + pivot.z
      if (c[j] > c[j + 1] * 2) {
        c[j] *= 0.84 + 0.13 * smoothstep(0.26, 0.72, y)
        c[j + 1] *= 0.78
      } else if (y > 0.55 && c[j] > 0.51 && x < 0.84) {
        const edge = Math.abs(x - (z < -0.55 && z > -1.4 ? 0.55 : 0))
        const trim = smoothstep(0.105, 0.17, edge)
        c[j] *= 0.86 - trim * 0.47
        c[j + 1] *= 0.88 - trim * 0.46
        c[j + 2] *= 0.9 - trim * 0.43
      }
    }
    mesh.setVerticesData('color', c)
  }
  const timber = flora.timber()
  for (const part of [models.get('treestand')!.parts.get('stand')!, models.get('boxblind')!.parts.get('blind')!]) {
    const mesh = part.mesh
    grain(mesh)
    lift(mesh, 0.66)
    mesh.material = timber
  }
  const { mesh: trunk, pivot: foot } = models.get('treestand')!.parts.get('trunk')!
  const at = trunk.getVerticesData('position')!
  const wrap = new Float32Array(at.length / 3 * 2)
  for (let i = 0; i < wrap.length / 2; i++) {
    // Mirrored halves meet without a seam at the back.
    wrap[i * 2] = Math.abs(Math.atan2(at[i * 3] + foot.x, at[i * 3 + 2] + foot.z - 0.25)) / Math.PI
    wrap[i * 2 + 1] = (at[i * 3 + 1] + foot.y) / 1.3
  }
  trunk.setVerticesData('uv', wrap)
  trunk.setVerticesData('color', new Float32Array(at.length / 3 * 4).fill(1))
  trunk.material = flora.bark()
  const crown = models.get('treestand')!.parts.get('crown')!.mesh
  const leaves = crown.getVerticesData('color')!
  for (let i = 0; i < leaves.length; i += 4) { leaves[i] *= 1.05; leaves[i + 1] *= 0.78; leaves[i + 2] *= 0.7 }
  crown.setVerticesData('color', leaves)
  for (const { mesh, pivot } of cabin.parts.values()) {
    grain(mesh)
    lift(mesh, 0.8)
    const p = mesh.getVerticesData('position')!
    const c = mesh.getVerticesData('color')!
    for (let i = 0, j = 0; i < p.length; i += 3, j++) {
      const y = p[i + 1] + pivot.y
      const gain = 1.04 - 0.36 * (1 - smoothstep(0.05, 0.85, y))
      for (let k = 0; k < 3; k++) c[4 * j + k] *= gain
    }
    mesh.setVerticesData('color', c)
    mesh.material = timber
  }

  for (const kind of ['pine', 'hardwood', 'birch', 'pine-lo', 'hardwood-lo', 'birch-lo'] as const) {
    const { mesh, pivot } = models.get(kind)!.parts.get('crown')!
    const p = mesh.getVerticesData('position')!
    const c = mesh.getVerticesData('color')!
    const pine = kind.startsWith('pine')
    for (let i = 0, j = 0; i < p.length; i += 3, j += 4) {
      const x = p[i] + pivot.x
      const z = p[i + 2] + pivot.z
      const y = p[i + 1] + pivot.y
      const r = Math.hypot(x, z)
      // Broad, irregular branch tiers and shaded inner needles. Preserve the trunk axis.
      const lobe = Math.sin(x * 1.6 + z * 1.3 + y * 0.87) * Math.cos(z * 1.9 - y)
      const spread = (pine ? 1.19 : 1.09) + 0.13 * lobe
      p[i] += x * (spread - 1)
      p[i + 2] += z * (spread - 1)
      p[i + 1] += Math.min(1, r) * (0.23 * lobe - (pine ? 0.13 * r : 0))
      const sun = 0.76 + 0.34 * smoothstep(0.2, 2.1, r) + 0.14 * lobe + 0.16 * smoothstep(4, 14, y)
      c[j] *= sun * (pine ? 1.19 : 0.99)
      c[j + 1] *= sun * (pine ? 1.13 : 1.03)
      c[j + 2] *= sun * 1.22
    }
    mesh.setVerticesData('position', p)
    mesh.setVerticesData('color', c)
    mesh.refreshBoundingInfo()
  }

  // Soft occlusion in folds and under overhangs travels with the skinned vertices.
  for (const { mesh, name, material } of hunter.parts) {
    if (name === 'upper' || name === 'lower') {
      const fabric = hunter.material(material)
      if (fabric instanceof StandardMaterial && !fabric.bumpTexture) {
        const weave = microBump(scene, 'weave').clone()
        weave.uScale = weave.vScale = 48
        weave.level = 0.21
        fabric.bumpTexture = weave
        fabric.onDisposeObservable.addOnce(() => weave.dispose())
      }
    }
    const n = mesh.getVerticesData('normal')
    if (!n) continue
    const positions = mesh.getVerticesData('position')!
    const c = new Float32Array(n.length / 3 * 4)
    for (let i = 0, j = 0; i < n.length; i += 3, j += 4) {
      let shade = 0.72 + 0.28 * smoothstep(-0.85, 0.45, n[i + 1])
      if (name === 'upper' || name === 'lower') {
        // Sample broad fabric creases in bind space so their highlights follow the skeleton.
        const x = positions[i], y = positions[i + 1], z = positions[i + 2]
        const fold = Math.sin(y * 69 + 2.4 * Math.sin(10 * x + 7 * z) + 0.8 * Math.sin(y * 35 + 14 * z))
        shade *= 0.99 - 0.16 * smoothstep(0.22, 1, fold) * (1 - 0.65 * Math.abs(n[i + 1]))
      }
      c[j] = shade
      c[j + 1] = shade
      c[j + 2] = 0.93 * shade + 0.07
      c[j + 3] = 1
    }
    mesh.setVerticesData('color', c)
  }
}

/** A local, mipmapped ground mask. White borders keep the rest of the world untouched. */
export function bakeClearing(ground: Mesh, foliage: Foliage, home: Vector3, dock: Vector3): void {
  const size = 1024
  const span = 128
  const scale = size / span
  // Red is how much light reaches the ground, green is 1 off the footpath.
  const tex = new DynamicTexture('rr-clearing', size, ground.getScene(), true)
  const ctx = tex.getContext() as CanvasRenderingContext2D
  ctx.fillStyle = 'white'
  ctx.fillRect(0, 0, size, size)
  ctx.translate(size / 2, size / 2)
  ctx.scale(scale, scale)
  ctx.translate(-home.x, -home.z)
  ctx.globalCompositeOperation = 'multiply'
  const shade = (x: number, z: number, radius: number, color: string) => {
    const fade = ctx.createRadialGradient(x, z, 0, x, z, radius)
    fade.addColorStop(0, color)
    fade.addColorStop(1, 'rgba(255,255,255,0)')
    ctx.fillStyle = fade
    ctx.fillRect(x - radius, z - radius, radius * 2, radius * 2)
  }
  for (const t of foliage.colliders) {
    if (Math.max(Math.abs(t.x - home.x), Math.abs(t.z - home.z)) > 58) continue
    shade(t.x, t.z, Math.min(5, t.r * 6), 'rgba(60,255,255,0.8)')
  }
  shade(home.x, home.z, 8.4, 'rgba(20,255,255,0.98)')
  const dx = dock.x - home.x
  const dz = dock.z - home.z
  const length = Math.hypot(dx, dz)
  for (let i = 0; i < length * 4; i++) {
    const t = i / (length * 4)
    const bend = Math.sin(t * Math.PI * 2) * 0.72
    const x = home.x + dx * t - dz / length * bend
    const z = home.z + dz * t + dx / length * bend
    const r = 0.76 + hash(i, 3, 81) * 0.28
    if (i % 4 === 0) foliage.grassHoles.push({ x, z, r })
    shade(x, z, r * 1.4, 'rgba(255,40,255,0.5)')
  }
  ctx.setTransform(1, 0, 0, 1, 0, 0)
  tex.update(false)
  tex.wrapU = tex.wrapV = Texture.CLAMP_ADDRESSMODE
  tex.coordinatesIndex = 1
  const p = ground.getVerticesData('position')!
  const uv = new Float32Array(p.length / 3 * 2)
  for (let i = 0, j = 0; i < p.length; i += 3, j += 2) {
    uv[j] = 0.5 + (p[i] - home.x) / span
    uv[j + 1] = 0.5 + (p[i + 2] - home.z) / span
  }
  ground.setVerticesData('uv2', uv)
  const mat = ground.material as StandardMaterial
  mat.unfreeze()
  mat.ambientTexture = tex
  mat.freeze()
}

/** Follow the pitched slabs in builders_cabin.py. One static draw for both slopes and the ridge. */
export function fitStandingSeams(ground: Mesh, cabin: Cabin): void {
  const scene = ground.getScene()
  const pitch = Math.atan2(1.75, cabin.layout.halfD)
  const run = cabin.layout.halfD + 0.6
  const width = cabin.layout.halfW * 2 + 1
  const pieces: Mesh[] = []
  for (const side of [-1, 1]) {
    const panel = CreateBox('panel', { width, height: 0.023, depth: run / Math.cos(pitch) }, scene)
    panel.position.set(0, 4.089, side * run / 2)
    panel.rotation.x = side * pitch
    pieces.push(panel)
    for (let i = 1; i < 22; i++) {
      const rib = CreateBox('rib', { width: 0.035, height: 0.065, depth: run / Math.cos(pitch) }, scene)
      rib.position.set(width * (i / 22 - 0.5), 4.125, side * run / 2)
      rib.rotation.x = side * pitch
      pieces.push(rib)
    }
  }
  const porchAngle = Math.atan2(0.42, 2)
  const porch = CreateBox('porch-panel', { width: width - 0.4, height: 0.025, depth: 2.05 / Math.cos(porchAngle) }, scene)
  porch.position.set(0, 2.97, run + 1)
  porch.rotation.x = porchAngle
  pieces.push(porch)
  for (let i = 1; i < 22; i++) {
    const seam = CreateBox('porch-rib', { width: 0.034, height: 0.045, depth: 2.05 / Math.cos(porchAngle) }, scene)
    seam.position.set(width * (i / 22 - 0.5), 2.997, run + 1)
    seam.rotation.x = porchAngle
    pieces.push(seam)
  }
  const cap = CreateBox('ridge', { width: width + 0.05, height: 0.12, depth: 0.21 }, scene)
  cap.position.y = 5.13
  pieces.push(cap)
  const roof = Mesh.MergeMeshes(pieces, true)!
  roof.position.copyFrom(cabin.root)
  roof.rotation.y = cabin.heading
  roof.isPickable = false
  roof.receiveShadows = true
  const finish = new StandardMaterial('seam-finish', scene)
  finish.diffuseColor.set(0.24, 0.31, 0.28)
  finish.ambientColor.set(0.38, 0.41, 0.4)
  finish.specularColor.set(0, 0, 0)
  finish.specularPower = 32
  roof.material = finish
  roof.freezeWorldMatrix()
  roof.addLODLevel(155, null)
}
