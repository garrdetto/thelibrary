import * as THREE from 'three'
import { itemBaseY, itemPose, shownItems } from './shared/DellsScenery'
import type { Bends, DellsLayout, SceneryItem } from './shared/DellsScenery'

/** A sign board's canvas texture: red letters on a light board. */
function signTexture(text: string): THREE.Texture {
  const c = document.createElement('canvas'); c.width = 512; c.height = 96
  const g = c.getContext('2d')!
  g.fillStyle = '#f4efe2'; g.fillRect(0, 0, 512, 96)
  g.strokeStyle = '#b3261e'; g.lineWidth = 8; g.strokeRect(4, 4, 504, 88)
  g.fillStyle = '#b3261e'; g.font = 'bold 58px Arial, Helvetica, sans-serif'; g.textAlign = 'center'; g.textBaseline = 'middle'
  g.fillText(text, 256, 52)
  const t = new THREE.CanvasTexture(c); t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4
  return t
}

const matte = (color: THREE.ColorRepresentation) => new THREE.MeshStandardMaterial({ color, roughness: 1, metalness: 0 })

type Ctx = { glassMat: THREE.Material; mats: Map<string, THREE.Material> }
function mat(ctx: Ctx, key: string, make: () => THREE.Material) {
  let m = ctx.mats.get(key)
  if (!m) ctx.mats.set(key, (m = make()))
  return m
}

function part(group: THREE.Group, geo: THREE.BufferGeometry, m: THREE.Material | THREE.Material[], x: number, y: number, z: number) {
  const mesh = new THREE.Mesh(geo, m); mesh.position.set(x, y, z); mesh.castShadow = true; mesh.receiveShadow = true; group.add(mesh); return mesh
}

/** Repeat rounded timber courses in metres, so logs line up between wall sections and don't stretch at windows. */
function logSiding() {
  const W = 256, H = 128, pixels = new Uint8Array(W * H * 4)
  const variation = [0, 7, -4, 3]
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const row = y >> 5, t = (y % 32) / 31, u = x / W * Math.PI * 2
    const rounded = 0.74 + 0.30 * Math.sin(Math.PI * t) + 0.13 * Math.sin(Math.PI * 2 * t)
    const knotX = [52, 187, 104, 220][row]
    const knot = Math.hypot((x - knotX) / 4.4, (y % 32 - 14) * 1.7)
    const grain = 3.5 * Math.sin(t * 91 + Math.sin(u * 3 + row) * 2)
      + 2.8 * Math.sin(t * 143 + Math.sin(u * 5 + row * 2)) - (knot < 10 ? (1 - knot / 10) * (10 + 7 * Math.cos(knot * 2)) : 0)
    const seam = t < 0.055 || t > 0.945 ? -29 : 0
    const v = variation[row] + grain + seam
    const i = (y * W + x) * 4
    pixels[i] = Math.max(0, 129 * rounded + v)
    pixels[i + 1] = Math.max(0, 84 * rounded + v * 0.72)
    pixels[i + 2] = Math.max(0, 52 * rounded + v * 0.56)
    pixels[i + 3] = 255
  }
  const map = new THREE.DataTexture(pixels, W, H)
  map.colorSpace = THREE.SRGBColorSpace; map.wrapS = map.wrapT = THREE.RepeatWrapping
  map.magFilter = THREE.LinearFilter; map.minFilter = THREE.LinearMipmapLinearFilter
  map.generateMipmaps = true; map.anisotropy = 4; map.needsUpdate = true
  return new THREE.MeshStandardMaterial({ name: 'Brown rounded log siding', map, roughness: 0.94, metalness: 0 })
}

function wallBox(g: THREE.Group, it: SceneryItem, ctx: Ctx, fallback: THREE.Material,
                 w: number, h: number, d: number, x: number, y: number, z: number) {
  const geo = new THREE.BoxGeometry(w, h, d)
  if (!it.frontstretchLog) return part(g, geo, fallback, x, y, z)
  const uv = geo.attributes.uv, pos = geo.attributes.position, normal = geo.attributes.normal
  for (let i = 0; i < uv.count; i++) {
    const along = Math.abs(normal.getX(i)) > 0.5 ? pos.getZ(i) + z : pos.getX(i) + x
    uv.setXY(i, along / 3.4, (pos.getY(i) + y) / 1.12)
  }
  return part(g, geo, mat(ctx, 'frontstretchLogSiding', logSiding), x, y, z)
}

/** Short, round log ends break the corner silhouette, while the roof still overhangs them. */
function logCorners(g: THREE.Group, it: SceneryItem, ctx: Ctx, clear?: [number, number]) {
  if (!it.frontstretchLog) return
  const courses = Array.from({ length: Math.floor(it.h / 0.28) }, (_, i) => 0.14 + i * 0.28)
    .filter(y => !clear || y + 0.13 <= clear[0] || y - 0.13 >= clear[1])
  if (!courses.length) return
  const bark = mat(ctx, 'dellsLogBark', () => matte(0x6e4327))
  const grain = mat(ctx, 'dellsLogEndGrain', () => matte(0x9a6843))
  const ends = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.125, 0.125, 0.32, 12), [bark, grain, grain], courses.length * 4)
  const dummy = new THREE.Object3D()
  let i = 0
  for (const y of courses) for (const x of [-1, 1]) for (const z of [-1, 1]) {
    const across = (Math.floor(y / 0.28) % 2) === 0
    dummy.rotation.set(across ? 0 : Math.PI / 2, 0, across ? Math.PI / 2 : 0)
    dummy.position.set(x * (it.w / 2 - (across ? 0.025 : 0.19)), y, z * (it.d / 2 - (across ? 0.19 : z < 0 ? 0.16 : 0.025)))
    dummy.updateMatrix(); ends.setMatrixAt(i++, dummy.matrix)
  }
  ends.castShadow = true; ends.receiveShadow = true; g.add(ends)
}

function surfacePad(g: THREE.Group, it: SceneryItem, ctx: Ctx) {
  const pad = part(g, new THREE.BoxGeometry(it.w, 0.12, it.d), mat(ctx, `pad${it.color}`, () => matte(it.color)), 0, 0.0, 0)
  pad.castShadow = false
  if (it.kind !== 'parking' || it.surface === 'grass' || it.surface === 'dirt') return
  const line = mat(ctx, 'line', () => matte(0xf0f0ea)), stall = 2.7, deep = 5.5, rows: number[] = []
  for (let z = -it.d / 2 + deep / 2; z + deep / 2 <= it.d / 2 + 0.01; z += deep * 2 + 7) { rows.push(z); if (z + deep <= it.d / 2) rows.push(z + deep) }
  const n = Math.max(0, Math.floor(it.w / stall))
  const spots: Array<[number, number]> = []
  for (const z of rows) for (let i = 0; i <= n; i++) spots.push([-n * stall / 2 + i * stall, z])
  if (!spots.length) return
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.12, 0.02, deep - 0.4), line, spots.length), o = new THREE.Object3D()
  spots.forEach(([x, z], i) => { o.position.set(x, 0.07, z); o.updateMatrix(); inst.setMatrixAt(i, o.matrix) })
  inst.receiveShadow = true; g.add(inst)
}

function building(g: THREE.Group, it: SceneryItem, ctx: Ctx) {
  const wall = mat(ctx, `wall${it.color}`, () => matte(it.color)), roof = mat(ctx, 'roof', () => matte(0x4a4f55)), dark = mat(ctx, 'dark', () => matte(0x2a2622))
  wallBox(g, it, ctx, wall, it.w, it.h, it.d, 0, it.h / 2, 0)
  part(g, new THREE.BoxGeometry(it.w + 0.6, 0.3, it.d + 0.6), roof, 0, it.h + 0.15, 0)
  const trimB = mat(ctx, 'bTrim', () => matte(0xe8e6df))
  part(g, new THREE.BoxGeometry(it.w + 0.7, 0.18, 0.1), trimB, 0, it.h + 0.05, -it.d / 2 - 0.32)
  for (const x of [-it.w / 2 - 0.03, it.w / 2 + 0.03]) for (const z of [-it.d / 2 - 0.03, it.d / 2 + 0.03]) part(g, new THREE.BoxGeometry(0.16, it.h, 0.16), trimB, x, it.h / 2, z).castShadow = false
  part(g, new THREE.BoxGeometry(it.w + 0.1, 0.3, it.d + 0.1), mat(ctx, 'base', () => matte(0x8f8b83)), 0, 0.15, 0)
  const doorH = Math.min(2.2, it.h * 0.8), doorW = Math.min(1.2, it.w / 3)
  part(g, new THREE.BoxGeometry(doorW + 0.3, doorH + 0.15, 0.06), trimB, 0, (doorH + 0.15) / 2, -it.d / 2 - 0.02).castShadow = false
  part(g, new THREE.BoxGeometry(doorW + 0.8, 0.12, 1), roof, 0, doorH + 0.45, -it.d / 2 - 0.5)
  part(g, new THREE.BoxGeometry(Math.min(1.2, it.w / 3), Math.min(2.2, it.h * 0.8), 0.08), dark, 0, Math.min(2.2, it.h * 0.8) / 2, -it.d / 2 - 0.04)
  const win = Math.floor((it.w - 3) / 3.5)
  for (let i = 0; i < win; i++) {
    const x = -it.w / 2 + 2 + i * 3.5 + (i >= win / 2 ? 2 : 0)
    if (Math.abs(x) < 1.2 || x > it.w / 2 - 1) continue
    for (let y = 1.6; y + 1 < it.h; y += 3.2) part(g, new THREE.BoxGeometry(1.4, 1, 0.08), ctx.glassMat, x, y, -it.d / 2 - 0.04)
  }
}

function spotter(g: THREE.Group, it: SceneryItem, ctx: Ctx) {
  const steel = mat(ctx, 'steel', () => new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: 0.8, metalness: 0.35 }))
  const wall = mat(ctx, `wall${it.color}`, () => matte(it.color)), roof = mat(ctx, 'roof', () => matte(0x4a4f55))
  const deck = it.h, hw = it.w / 2, hd = it.d / 2, booth = 2.6
  for (const [x, z] of [[-hw + 0.2, -hd + 0.2], [hw - 0.2, -hd + 0.2], [-hw + 0.2, hd - 0.2], [hw - 0.2, hd - 0.2]]) part(g, new THREE.BoxGeometry(0.25, deck, 0.25), steel, x, deck / 2, z)
  for (let y = 2.5; y < deck - 0.5; y += 2.5) for (const z of [-hd + 0.2, hd - 0.2]) part(g, new THREE.BoxGeometry(it.w - 0.4, 0.12, 0.12), steel, 0, y, z)
  part(g, new THREE.BoxGeometry(it.w + 1.2, 0.25, it.d + 1.2), steel, 0, deck, 0)
  part(g, new THREE.BoxGeometry(it.w, 1.1, it.d), wall, 0, deck + 0.68, 0)
  part(g, new THREE.BoxGeometry(it.w - 0.1, booth - 1.1, it.d - 0.1), ctx.glassMat, 0, deck + 1.23 + (booth - 1.1) / 2, 0)
  for (const [x, z] of [[-hw, -hd], [hw, -hd], [-hw, hd], [hw, hd]]) part(g, new THREE.BoxGeometry(0.15, booth, 0.15), wall, x, deck + booth / 2 + 0.12, z)
  part(g, new THREE.BoxGeometry(it.w + 1, 0.25, it.d + 1), roof, 0, deck + booth + 0.25, 0)
  for (const x of [-it.w / 2 - 0.6, it.w / 2 + 0.6]) part(g, new THREE.BoxGeometry(0.06, 1, it.d + 1.2), steel, x, deck + 0.6, 0)
  const rungs = Math.floor(deck / 0.35)
  for (const x of [-0.25, 0.25]) part(g, new THREE.BoxGeometry(0.06, deck, 0.06), steel, x, deck / 2, hd + 0.5)
  for (let i = 1; i < rungs; i++) part(g, new THREE.BoxGeometry(0.5, 0.04, 0.04), steel, 0, i * 0.35, hd + 0.5).castShadow = false
}

function concession(g: THREE.Group, it: SceneryItem, ctx: Ctx) {
  const inner = new THREE.Group(); inner.scale.set(it.w / 12, it.h / 3.4, it.d / 5); g.add(inner)
  const siding = mat(ctx, `wall${it.color}`, () => matte(it.color)), trim = mat(ctx, 'trim', () => new THREE.MeshStandardMaterial({ color: 0xb3261e, roughness: 0.9, metalness: 0 }))
  const dark = mat(ctx, 'dark', () => matte(0x2a2622)), roofMat = mat(ctx, 'roof', () => matte(0x4a4f55))
  const counter = mat(ctx, 'counter', () => new THREE.MeshStandardMaterial({ color: 0xa8acaf, roughness: 0.8, metalness: 0.2 }))
  const W = 12, D = 5, Ht = 3.4
  part(inner, new THREE.BoxGeometry(W, 0.4, D + 1), mat(ctx, 'slab', () => matte(0x9a978f)), 0, 0.2, 0)
  wallBox(inner, it, ctx, siding, W, Ht, D, 0, 0.4 + Ht / 2, 0)
  for (const x of [-3.6, 0, 3.6]) {
    part(inner, new THREE.BoxGeometry(3, 1.3, 0.1), dark, x, 2.35, -D / 2 - 0.01)
    part(inner, new THREE.BoxGeometry(3.2, 0.12, 0.6), counter, x, 1.65, -D / 2 - 0.3)
  }
  part(inner, new THREE.BoxGeometry(W + 0.8, 0.3, D + 1.6), roofMat, 0, 0.4 + Ht + 0.15, 0.2)
  const awning = new THREE.Group(); awning.position.set(0, 0.4 + Ht - 0.35, -D / 2); awning.rotation.x = -0.35; inner.add(awning)
  for (let i = 0; i < 8; i++) { const m = new THREE.Mesh(new THREE.BoxGeometry(W / 8, 0.06, 1.6), i % 2 ? siding : trim); m.position.set(-W / 2 + W / 16 + (i * W) / 8, 0, -0.8); m.castShadow = true; awning.add(m) }
  const sign = mat(ctx, 'sign', () => new THREE.MeshStandardMaterial({ map: signTexture('CONCESSIONS'), roughness: 0.9, metalness: 0 }))
  part(inner, new THREE.BoxGeometry(7, 1.2, 0.15), [trim, trim, trim, trim, trim, sign], 0, 0.4 + Ht + 0.95, -D / 2 - 0.2)
  for (const x of [-5.4, 5.4]) part(inner, new THREE.BoxGeometry(0.4, 0.2, 0.4), counter, x, 0.4 + Ht + 0.5, 0.8)
  const menu = mat(ctx, 'menu', () => matte(0x1f3b2c)), menuText = mat(ctx, 'menuText', () => matte(0xe8e2c8))
  for (const x of [-3.6, 0, 3.6]) {
    part(inner, new THREE.BoxGeometry(2.6, 0.55, 0.05), menu, x, 3.35, -D / 2 - 0.03)
    for (let r = 0; r < 3; r++) part(inner, new THREE.BoxGeometry(1.6 - r * 0.3, 0.05, 0.02), menuText, x - 0.3, 3.5 - r * 0.15, -D / 2 - 0.06).castShadow = false
  }
  const bin = mat(ctx, 'bin', () => matte(0x24527a))
  for (const x of [-6.6, 6.6]) part(inner, new THREE.CylinderGeometry(0.32, 0.28, 0.95, 10), bin, x, 0.875, it.frontstretchLog ? D / 2 - 0.45 : -D / 2 - 0.8)
  part(inner, new THREE.BoxGeometry(0.9, 2.1, 0.06), dark, W / 2 - 1.2, 1.45, D / 2 + 0.03)
  const table = mat(ctx, 'table', () => matte(0x8a6a46))
  for (const [x, offset] of [[-4, -6.5], [0, -7.5], [4, -6.5]]) {
    const z = it.frontstretchLog ? -offset : offset
    part(inner, new THREE.BoxGeometry(1.8, 0.08, 0.8), table, x, 0.75, z)
    for (const dz of [-0.65, 0.65]) part(inner, new THREE.BoxGeometry(1.8, 0.06, 0.3), table, x, 0.45, z + dz)
    for (const dx of [-0.7, 0.7]) part(inner, new THREE.BoxGeometry(0.08, 0.75, 1.5), table, x + dx, 0.375, z)
  }
}

function lapSiding(color: string) {
  const canvas = document.createElement('canvas'); canvas.width = 256; canvas.height = 128
  const g = canvas.getContext('2d')!
  for (let y = 0; y < 128; y += 16) {
    g.fillStyle = y % 32 ? '#e2ddd8' : '#eee9e3'; g.fillRect(0, y, 256, 16)
    g.fillStyle = '#7f7772'; g.fillRect(0, y, 256, 2)
    g.fillStyle = '#f8f3ed'; g.fillRect(0, y + 2, 256, 1)
    for (let i = 0; i < 18; i++) {
      const x = (i * 97 + y * 13) % 256, grain = y + 4 + (i * 7) % 11
      g.fillStyle = i % 2 ? '#d8d2cb' : '#ece6e0'; g.fillRect(x, grain, 10 + (i * 19) % 37, 1)
    }
  }
  const map = new THREE.CanvasTexture(canvas); map.colorSpace = THREE.SRGBColorSpace; map.anisotropy = 4
  return new THREE.MeshStandardMaterial({ color, map, roughness: 1, metalness: 0 })
}

function frontstretchScorers(g: THREE.Group, it: SceneryItem, ctx: Ctx) {
  const W = it.w, D = it.d, H = it.h, front = -D / 2, sill = H * 0.44, winH = H * 0.36
  const wood = mat(ctx, 'dellsScorersWood', () => matte(0x65472e))
  const roof = mat(ctx, it.frontstretchLog ? 'dellsScorersLogRoof' : 'dellsScorersRoof', () => matte(it.frontstretchLog ? 0x635042 : 0xc2c1b5))
  const trim = mat(ctx, 'dellsScorersTrim', () => matte(0x89816d))
  const dark = mat(ctx, 'dellsScorersDark', () => matte(0x393a30))
  const window = mat(ctx, 'dellsScorersGlass', () => ctx.glassMat)
  part(g, new THREE.BoxGeometry(W - 0.2, 0.85, D - 0.15), dark, 0, -0.38, 0)
  wallBox(g, it, ctx, wood, W, sill, D, 0, sill / 2, 0)
  wallBox(g, it, ctx, wood, W, H - sill - winH, D, 0, (H + sill + winH) / 2, 0)
  wallBox(g, it, ctx, wood, W, winH, 0.16, 0, sill + winH / 2, D / 2 - 0.08)
  for (const x of [-W / 2 + 0.075, W / 2 - 0.075]) wallBox(g, it, ctx, wood, 0.15, winH, D, x, sill + winH / 2, 0)
  const bays = [0.23, 0.18, 0.15, 0.21, 0.23]
  let x = -W / 2
  for (const [i, share] of bays.entries()) {
    const span = W * share, solid = i === 0 ? 0.24 : 0.13, jamb = span * solid
    wallBox(g, it, ctx, wood, jamb, winH, 0.17, x + jamb / 2, sill + winH / 2, front + 0.085)
    part(g, new THREE.BoxGeometry(span - jamb, winH, 0.065), window, x + (span + jamb) / 2, sill + winH / 2, front + 0.105)
    for (const frac of [solid, (1 + solid) / 2, 1]) part(g, new THREE.BoxGeometry(0.085, winH, 0.08), trim, x + frac * span, sill + winH / 2, front + 0.053)
    x += span
  }
  for (const y of [sill, sill + winH]) part(g, new THREE.BoxGeometry(W + 0.05, 0.095, 0.21), trim, 0, y, front - 0.015)
  logCorners(g, it, ctx, [sill, sill + winH])
  const cap = part(g, new THREE.BoxGeometry(W + 1.25, 0.17, D + 1.45), roof, 0, H + 0.07, -0.25)
  cap.rotation.x = -0.035
  part(g, new THREE.BoxGeometry(W + 1.25, 0.2, 0.1), dark, 0, H - 0.035, front - 0.93)
}

function frontstretchPavilion(g: THREE.Group, it: SceneryItem, ctx: Ctx) {
  const W = it.w, D = it.d, H = it.h, rise = 1.38
  const walls = mat(ctx, 'frontstretchGreenWall', () => matte(0x405044))
  const roof = mat(ctx, it.frontstretchLog ? 'frontstretchLogRoof' : 'frontstretchGreenRoof', () => matte(it.frontstretchLog ? 0x473329 : 0x28392f))
  const dark = mat(ctx, 'frontstretchDoor', () => matte(0x28332c))
  wallBox(g, it, ctx, walls, W, H, D, 0, H / 2, 0)
  logCorners(g, it, ctx)
  for (const z of [-D / 2, D / 2]) {
    const gable = new THREE.BufferGeometry()
    gable.setAttribute('position', new THREE.Float32BufferAttribute([-W / 2, H, z, W / 2, H, z, 0, H + rise, z], 3))
    gable.computeVertexNormals()
    gable.setAttribute('uv', new THREE.Float32BufferAttribute([-W/6.8,H/1.12,W/6.8,H/1.12,0,(H+rise)/1.12], 2))
    const m = it.frontstretchLog ? mat(ctx, 'frontstretchLogGable', () => {
      const material = logSiding(); material.side = THREE.DoubleSide; return material
    }) : mat(ctx, 'frontstretchGableEnd', () => new THREE.MeshStandardMaterial({color:0x34463b,side:THREE.DoubleSide,roughness:1}))
    part(g, gable, m, 0, 0, 0)
  }
  for (const side of [-1, 1]) {
    const sheet = part(g, new THREE.BoxGeometry(Math.hypot(W / 2, rise) + 0.4, 0.11, D + 0.74), roof, side * W / 4, H + rise / 2 + 0.04, 0)
    sheet.rotation.z = -side * Math.atan2(rise, W / 2)
  }
  part(g, new THREE.BoxGeometry(1.25, 2.15, 0.08), dark, -W * 0.29, 1.075, -D / 2 - 0.04)
  part(g, new THREE.BoxGeometry(W * 0.41, 0.92, 0.08), ctx.glassMat, W * 0.17, 1.57, -D / 2 - 0.045)
}

function pressbox(g: THREE.Group, it: SceneryItem, ctx: Ctx) {
  const wall = mat(ctx, `lapSiding${it.frontstretchLog ? 'Log' : ''}${it.color}`, () => it.frontstretchLog ? matte(it.color) : lapSiding(it.color)), roof = mat(ctx, 'roofBrown', () => matte(0x5b3a2a))
  const trim = mat(ctx, 'pbTrim', () => matte(0xf2f2ee)), dark = mat(ctx, 'dark', () => matte(0x2a2622))
  const steel = mat(ctx, 'steel', () => new THREE.MeshStandardMaterial({ color: 0x8a9096, roughness: 0.8, metalness: 0.35 }))
  const hw = it.w / 2, hd = it.d / 2, glassH = Math.min(1.8, it.h * 0.46), sill = it.h - glassH - Math.min(0.5, it.h * 0.15)
  part(g, new THREE.BoxGeometry(it.w - 0.18, 0.75, it.d - 0.18), mat(ctx, 'scorersFooting', () => matte(0x5a5148)), 0, -0.36, 0)
  wallBox(g, it, ctx, wall, it.w, sill, it.d, 0, sill / 2, 0)
  wallBox(g, it, ctx, wall, it.w, it.h - sill - glassH, it.d, 0, it.h - (it.h - sill - glassH) / 2, 0)
  wallBox(g, it, ctx, wall, it.w, glassH, 0.12, 0, sill + glassH / 2, hd - 0.06)
  for (const x of [-hw + 0.06, hw - 0.06]) wallBox(g, it, ctx, wall, 0.12, glassH, it.d, x, sill + glassH / 2, 0)
  part(g, new THREE.BoxGeometry(it.w - 0.2, glassH, 0.06), ctx.glassMat, 0, sill + glassH / 2, -hd + 0.1)
  const panes = Math.max(2, Math.round(it.w / 1.6))
  for (let i = 0; i <= panes; i++) part(g, new THREE.BoxGeometry(0.1, glassH, 0.14), trim, -hw + (i * it.w) / panes, sill + glassH / 2, -hd + 0.06)
  part(g, new THREE.BoxGeometry(it.w + 0.1, 0.1, 0.3), trim, 0, sill, -hd + 0.05)
  part(g, new THREE.BoxGeometry(it.w + 1.2, 0.22, it.d + 1.4), roof, 0, it.h + 0.11, -0.3)
  part(g, new THREE.BoxGeometry(it.w + 1.2, 0.3, 0.08), trim, 0, it.h + 0.05, -hd - 1)
  part(g, new THREE.BoxGeometry(0.9, Math.min(2, it.h * 0.7), 0.06), dark, hw * 0.5, Math.min(2, it.h * 0.7) / 2, hd + 0.03)
  for (const x of [-hw + 0.8, hw - 0.8]) part(g, new THREE.CylinderGeometry(0.03, 0.03, 1.4, 6), steel, x, it.h + 0.9, 0)
  part(g, new THREE.BoxGeometry(it.w * 0.45, 0.06, 0.06), steel, 0, it.h + 1.55, 0)
  const sign = mat(ctx, 'pbSign', () => new THREE.MeshStandardMaterial({ map: signTexture('SCORERS'), roughness: 0.9, metalness: 0 }))
  part(g, new THREE.BoxGeometry(Math.min(3.2, it.w * 0.5), 0.6, 0.1), [trim, trim, trim, trim, trim, sign], 0, it.h + 0.55, -hd - 0.95)
}

const BUILDERS = { building, spotter, concession, pressbox, parking: surfacePad, infield: surfacePad }

/** One placed item as a group at its spot, standing on the levelled ground (`base` is the wall-top walkway height). */
export function buildItem(it: SceneryItem, layout: DellsLayout, b: Bends, base: (s: number) => number, ctx: Ctx): THREE.Group {
  const g = new THREE.Group(), pose = itemPose(it, b)
  if (it.id === 'frontstretch-entry') frontstretchPavilion(g, it, ctx)
  else if (it.kind === 'pressbox' && it.name === 'Scorers’ booth') frontstretchScorers(g, it, ctx)
  else BUILDERS[it.kind](g, it, ctx)
  if (it.frontstretchLog) g.scale.y = it.raceHeightScale ?? 1.2
  const y = it.kind === 'infield' || it.kind === 'parking' ? 0.05 : 0
  g.position.set(pose.x, itemBaseY(it, base(it.q), layout, b) + y, pose.z); g.rotation.y = pose.yaw
  g.userData.itemId = it.id
  return g
}

/** Every placed item of a layout, added to `parent`. Returns the groups by item id. */
export function buildDellsItems(parent: THREE.Object3D, layout: DellsLayout, b: Bends, wallTopAtQ: (q: number) => number, glassMat: THREE.Material): Map<string, THREE.Group> {
  const ctx: Ctx = { glassMat, mats: new Map() }, out = new Map<string, THREE.Group>()
  for (const it of shownItems(layout, b)) { const g = buildItem(it, layout, b, wallTopAtQ, ctx); parent.add(g); out.set(it.id, g) }
  return out
}
