/**
 * One person in the lake country: a shaped body, everything they wear and the skeleton that moves it, behind the same rig the older hunter
 * gives `Avatar`. A change of look or clothes is put together out of sight and swapped in whole once its pictures are in, so nobody is
 * ever seen half dressed.
 */
import { Bone } from '@babylonjs/core/Bones/bone'
import { Skeleton } from '@babylonjs/core/Bones/skeleton'
import { BoundingInfo } from '@babylonjs/core/Culling/boundingInfo'
import type { Material } from '@babylonjs/core/Materials/material'
import { Matrix, Quaternion, Vector3 } from '@babylonjs/core/Maths/math.vector'
import type { AbstractMesh } from '@babylonjs/core/Meshes/abstractMesh'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { AvatarRig, SkinRig } from '../core/SkinnedModel'
import { DEFAULT_PERSON, samePerson, shapeWeights, skinOf } from '../shared/PersonLook'
import type { PersonLook } from '../shared/PersonLook'
import type { ArmChain } from '../systems/ArmReach'
import { hairMap } from './Face'
import type { HairMap } from './Face'
import type { PieceData } from './PeopleData'
import { bakeBody, fitPiece, frameBody, isHidden, measureJoints, sharedNormals, tuck, uncovered, withoutScraps } from './Shape'
import type { Frame } from './Shape'
import type { MaterialSpec, PeopleStudio } from './Studio'
import { PERSON_KIND } from './Surface'
import { FABRIC_SPAN, HUE_RGB, PRINT_SPAN, outfitOf, rgbOf } from './Wardrobe'
import type { Garment, Hat } from './Wardrobe'

/** What `Avatar` needs to know after a change of body or shoes. */
export interface PersonFit {
  /** Standing height of the hip joint, metres. */
  hip: number
  /** Toe and ankle joints' height over the sole. */
  soles: { toe: number; ankle: number }
  arms: Record<'L' | 'R', ArmChain>
  /** How much further the shoulders sit above the hips than the old hunter's. */
  rise: number
}

export interface PersonRig {
  setLook(look: PersonLook): void
  onFit: ((fit: PersonFit) => void) | null
  visible: boolean
  /** Fingers, eyes and lids for this frame: how tightly each hand (by joint side) is closed, 0..1. */
  animate(dt: number, grip: Record<'L' | 'R', number>): void
  readonly head: PersonLook
}

interface Part {
  /** Same key, same triangles and material: only the shape can differ. */
  key: string
  material: MaterialSpec | Material
  positions: Float32Array
  normals: Float32Array
  uv: Float32Array
  /** Beard and scalp, or layer and growth, per vertex. */
  extra?: Float32Array
  skin: Uint8Array
  tris: Uint16Array | Uint32Array
  shadow: boolean
  /** Triangles run the way Babylon wants already (the older model's parts). */
  wound?: boolean
}

const BOUNDS_MIN = new Vector3(-1.4, -0.4, -1.4)
const BOUNDS_MAX = new Vector3(1.4, 2.5, 1.4)
/** The old hunter's shoulder over its hip, and its skull where a hat sits (`hunter.rrs`). */
const HUNTER_RISE = 0.48
const HUNTER_BAND = { y: 1.73, top: 1.8278 }
const HAT_REACH = 0.0075
/** Cuts whose sides still show under a hat. */
const SHORT = /^(short|messy|afro)/
const PUFF = [0, 0, 0.001, 0.004, 0.006, 0.007, 0.013] as const
let count = 0
const maps = new WeakMap<object, HairMap>()

const isSpec = (m: MaterialSpec | Material): m is MaterialSpec => !('getClassName' in m)

/** Shells of short hair over the vertices where `grow` is more than nothing. */
function fuzz(tris: Uint16Array, at: Uint16Array, points: Float32Array, normals: Float32Array, uv: Float32Array, skin: Uint8Array, grow: Float32Array, length: number, layers: number, hang: number): Omit<Part, 'key' | 'material' | 'shadow'> {
  const used = new Map<number, number>()
  const face: number[] = []
  for (let t = 0; t < tris.length; t += 3) {
    if (Math.max(grow[at[tris[t]]], grow[at[tris[t + 1]]], grow[at[tris[t + 2]]]) < 0.08) continue
    for (let k = 0; k < 3; k++) { const v = tris[t + k]; if (!used.has(v)) used.set(v, used.size); face.push(used.get(v)!) }
  }
  const n = used.size
  const out = { positions: new Float32Array(n * layers * 3), normals: new Float32Array(n * layers * 3), uv: new Float32Array(n * layers * 2), extra: new Float32Array(n * layers * 2), skin: new Uint8Array(n * layers * 8), tris: new Uint32Array(face.length * layers), }
  for (let l = 0; l < layers; l++) {
    const h = (l + 0.35) / layers
    for (const [v, i] of used) {
      const b = at[v] * 3, o = l * n + i
      const reach = length * h * Math.min(1, grow[at[v]] * 1.4)
      for (let k = 0; k < 3; k++) {
        out.positions[o * 3 + k] = points[b + k] + normals[b + k] * reach * (1 - hang * 0.35 * h) - (k === 1 ? reach * hang * h : 0)
        out.normals[o * 3 + k] = normals[b + k]
      }
      out.uv[o * 2] = uv[v * 2]; out.uv[o * 2 + 1] = uv[v * 2 + 1]
      out.extra[o * 2] = h; out.extra[o * 2 + 1] = grow[at[v]]
      out.skin.set(skin.subarray(at[v] * 8, at[v] * 8 + 8), o * 8)
    }
    for (let i = 0; i < face.length; i++) out.tris[l * face.length + i] = l * n + face[i]
  }
  return out
}

export function createPerson(studio: PeopleStudio, register?: (mesh: AbstractMesh) => void, unregister?: (mesh: AbstractMesh) => void): AvatarRig {
  const { scene, library, template } = studio
  const { body } = library
  let hair = maps.get(body)
  if (!hair) maps.set(body, (hair = hairMap(body)))
  const growth = hair
  const id = count++
  const root = new TransformNode(`person-${id}`, scene)
  const nodes: TransformNode[] = []
  const joints = new Map<string, TransformNode>()
  body.joints.forEach((j) => {
    const node = new TransformNode(`person-${j.name}`, scene)
    node.parent = j.parent < 0 ? root : nodes[j.parent]
    node.rotationQuaternion = Quaternion.Identity()
    const rest = template.joints.find((t) => t.name === j.name)?.rest
    if (rest) node.position.set(rest[0], rest[1], rest[2])
    nodes.push(node)
    joints.set(j.name, node)
  })
  const jointAt = (name: string) => body.joints.findIndex((j) => j.name === name)
  const order = template.joints.map((j) => joints.get(j.name)!)
  /** The old model's joint numbers, for its hats and pack. */
  const oldJoint = Uint8Array.from(template.joints.map((j) => jointAt(j.name)))

  const meshes: AbstractMesh[] = []
  const partMeshes = new Map<string, AbstractMesh>()
  let shown = new Map<string, { mesh: Mesh; held: string | null }>()
  let skeleton = new Skeleton('person', `person-${id}`, scene)
  let frame: Frame | null = null
  let look: PersonLook = { ...DEFAULT_PERSON }
  let items: string[] = []
  let turn = 0
  let gone = false
  let queued = false

  const buildSkeleton = (f: Frame): Skeleton => {
    const made = new Skeleton('person', `person-${id}`, scene)
    const absolute: Matrix[] = []
    const bones: Bone[] = []
    body.joints.forEach((j, i) => {
      const q = f.ref[i]
      const abs = Matrix.Compose(Vector3.One(), new Quaternion(-q[0], -q[1], -q[2], q[3]), new Vector3(...f.bind[i]))
      absolute.push(abs)
      const bone = new Bone(j.name, made, j.parent < 0 ? null : bones[j.parent], j.parent < 0 ? abs.clone() : abs.multiply(Matrix.Invert(absolute[j.parent])))
      bone._updateAbsoluteBindMatrices(undefined, false)
      bone.linkTransformNode(nodes[i])
      bones.push(bone)
    })
    return made
  }

  const clothSpec = (g: Garment, piece: PieceData): MaterialSpec => {
    if (g.fabric === 'painted') return { key: `painted-${piece.name}`, name: `rr-cloth-${piece.name}`, picture: `color-${piece.name}`, twoSided: true }
    const folded = FOLDED.has(piece.name)
    return {
      key: `cloth-${piece.name}-${g.fabric}-${g.dye}-${g.print ?? ''}`, name: `rr-cloth-${piece.name}`, twoSided: true,
      map: folded ? `fold-${piece.name}` : undefined, weave: `fabric-${g.fabric}`, print: g.print ? `print-${g.print}` : undefined,
      look: { kind: 'cloth', tint: rgbOf(g.dye), weaveRepeat: piece.span / (FABRIC_SPAN[g.fabric] ?? 0.35), printRepeat: g.print ? piece.span / PRINT_SPAN(g.print) : 1, depth: 0.75 },
    }
  }

  const compose = async (): Promise<void> => {
    const mine = ++turn
    const person = { ...look }
    const outfit = outfitOf(items)
    const size = skin.clothSize >= 2048 ? '2k' : '1k'
    const names = outfit.garments.map((g) => (typeof g.piece === 'string' ? g.piece : g.piece[person.body as 'm' | 'f']))
    const cut = person.cut
    const wanted = [...names, 'eyes', 'teeth', `brows-${person.brows}`, person.body === 'f' ? 'lashes-3' : 'lashes-1']
    if (cut !== 'buzz') wanted.push(`hair-${cut}`)
    if (person.glasses !== 'none') wanted.push(`glasses-${person.glasses}`)
    if (person.whiskers === 'long') wanted.push('beard-long')
    if (person.whiskers === 'moustache' || person.whiskers === 'goatee') wanted.push('moustache')
    if (outfit.hat?.from === 'piece') wanted.push(outfit.hat.piece)
    const pieces = new Map(await Promise.all(wanted.map(async (name) => [name, await library.piece(name)] as const)))
    if (mine !== turn || gone) return

    const points = bakeBody(body, person.body as 'm' | 'f', shapeWeights(person))
    // Stand it on its soles.
    let floor = Infinity
    for (const i of body.at) floor = Math.min(floor, points[i * 3 + 1])
    outfit.garments.forEach((_, i) => { if (/boots|shoes/.test(names[i])) { const f = fitPiece(pieces.get(names[i])!, points).positions; for (let k = 1; k < f.length; k += 3) floor = Math.min(floor, f[k]) } })
    for (let i = 1; i < points.length; i += 3) points[i] -= floor
    const bind = measureJoints(body, points)
    const next = frameBody(body, bind)
    const smooth = sharedNormals(points, body.at, body.tris)
    const parts: Part[] = []
    const hue = HUE_RGB[person.hue]
    // Strand pictures are half bright on average; fair hair already catches plenty of light.
    const lift = 1.75 - 0.75 * Math.max(...hue)
    const strand = hue.map((c) => c * lift) as [number, number, number]

    const covers = (over: number): Uint8Array | null => {
      let all: Uint8Array | null = null
      outfit.garments.forEach((g, i) => {
        const h = pieces.get(names[i])!.hides
        if (!h || g.layer <= over) return
        all ??= new Uint8Array(h.length)
        for (let b = 0; b < h.length; b++) all[b] |= h[b]
      })
      return all
    }
    const under = covers(-1)!
    const seen: number[] = []
    for (let t = 0; t < body.tris.length; t += 3) if (![0, 1, 2].every((k) => isHidden(under, body.at[body.tris[t + k]]))) seen.push(body.tris[t], body.tris[t + 1], body.tris[t + 2])
    const drawn = body.at.length
    const own = { positions: new Float32Array(drawn * 3), normals: new Float32Array(drawn * 3), extra: new Float32Array(drawn * 2), skin: new Uint8Array(drawn * 8) }
    for (let i = 0; i < drawn; i++) {
      const b = body.at[i]
      for (let k = 0; k < 3; k++) { own.positions[i * 3 + k] = points[b * 3 + k]; own.normals[i * 3 + k] = smooth[b * 3 + k] }
      own.extra[i * 2] = growth.beard[b]
      own.extra[i * 2 + 1] = growth.scalp[b]
      own.skin.set(body.skin.subarray(b * 8, b * 8 + 8), i * 8)
    }
    const shade = { none: 0, stubble: 0.62, moustache: 0.16, goatee: 0.2, short: 0.55, full: 0.6, long: 0.6 }[person.whiskers] ?? 0
    const skinName = skinOf(person)
    parts.push({
      key: `body-${names.join()}`, shadow: true, uv: body.uv, tris: Uint16Array.from(withoutScraps(seen, body.at, 150)), ...own,
      material: { key: `skin-${skinName}-${person.hue}-${shade}-${cut === 'buzz'}`, name: `rr-head-${skinName}`, map: `skin-${skinName}`, look: { kind: 'skin', tint: hue, weaveRepeat: 2300, depth: 0.55, shadow: [shade, cut === 'buzz' ? 0.8 : 0.72] } },
    })

    const fits = outfit.garments.map((g, i) => fitPiece(pieces.get(names[i])!, points, PUFF[g.layer]))
    // A vest sits on the shoulders instead of standing out past them.
    const shoulder = Math.abs(bind[jointAt('upperArmL')][0]) - 0.012
    fits.forEach((fit, i) => {
      if (outfit.garments[i].layer !== 6) return
      const p = fit.positions, from = bind[jointAt('upperArmL')][1] - 0.16
      for (let k = 0; k < p.length; k += 3) {
        const past = Math.abs(p[k]) - shoulder
        if (past > 0 && p[k + 1] > from) p[k] -= Math.sign(p[k]) * past * 0.65 * Math.min(1, (p[k + 1] - from) / 0.08)
      }
    })
    outfit.garments.forEach((outer, o) => {
      if (outer.layer >= 4) for (let i = 0; i < o; i++) if (outfit.garments[i].layer === 3 && names[i] !== 'jacket-inner') tuck(fits[i], fits[o], outer.layer === 6 ? 0.009 : 0.004)
    })
    outfit.garments.forEach((g, i) => {
      const piece = pieces.get(names[i])!
      const tris = uncovered(piece, covers(g.layer))
      parts.push({ key: `${piece.name}-${g.layer}-${tris.length}`, material: clothSpec(g, piece), ...fits[i], uv: piece.uv, tris, shadow: true })
    })

    const plain = (name: string, spec: MaterialSpec, shadow = false, keep?: (fitted: { positions: Float32Array }, tris: Uint16Array) => Uint16Array) => {
      const piece = pieces.get(name)!
      const fitted = fitPiece(piece, points)
      const tris = keep ? keep(fitted, piece.tris) : piece.tris
      if (tris.length) parts.push({ key: `${name}-${tris.length}`, material: spec, ...fitted, uv: piece.uv, tris, shadow })
    }
    const strands = (name: string, tint = strand): MaterialSpec => ({ key: `strands-${name}-${tint.join()}`, name: `rr-hair-${name}`, picture: `strands-${name}`, tint, hair: true })
    plain('eyes', { key: `eye-${person.eyes}`, name: 'rr-eye-ball', picture: `eye-${person.eyes}` })
    plain('teeth', { key: 'teeth', name: 'rr-teeth', picture: 'color-teeth' })
    const dark = hue.map((c) => c * 1.1) as [number, number, number]
    plain(`brows-${person.brows}`, strands(`brows-${person.brows}`, dark))
    const lash = person.body === 'f' ? 'lashes-3' : 'lashes-1'
    plain(lash, strands(lash, [0.14, 0.11, 0.1]))
    if (person.glasses !== 'none') plain(`glasses-${person.glasses}`, { key: `glasses-${person.glasses}`, name: `rr-glasses-${person.glasses}`, picture: `color-glasses-${person.glasses}`, twoSided: true })
    if (person.whiskers === 'long') plain('beard-long', strands('beard-long'), true)
    if (person.whiskers === 'moustache' || person.whiskers === 'goatee') plain('moustache', strands('moustache'))

    const grown = (name: string, map: Float32Array, length: number, layers: number, hang: number, density: number) => {
      const made = fuzz(body.tris, body.at, points, smooth, body.uv, body.skin, map, length, layers, hang)
      if (made.tris.length) parts.push({ key: `fuzz-${name}`, ...made, shadow: false, material: { key: `fuzz-${person.hue}-${density}`, name: 'rr-hair-fuzz', twoSided: true, look: { kind: 'fuzz', tint: hue, weaveRepeat: density, depth: 0 } } })
    }
    if (person.whiskers === 'goatee') grown('goatee', growth.goatee, 0.008, 12, 0.5, 2100)
    if (person.whiskers === 'short') grown('short', growth.beard, 0.0055, 10, 0.4, 2300)
    if (person.whiskers === 'full') grown('full', growth.beard, 0.016, 22, 0.95, 1900)
    if (person.whiskers === 'long') grown('long', growth.beard, 0.009, 12, 0.7, 2000)
    if (cut === 'buzz') grown('buzz', growth.scalp, 0.0045, 7, 0.2, 2300)
    else if (outfit.hat && SHORT.test(cut)) grown('sides', growth.scalp, 0.006, 9, 0.5, 2300)

    const cover = outfit.hat ? wearHat(outfit.hat, points, smooth, pieces, parts, clothSpec) : null
    if (cut !== 'buzz' && !(outfit.hat && SHORT.test(cut))) {
      plain(`hair-${cut}`, strands(`hair-${cut}`), true, cover ? (fitted, tris) => {
        // Hair under the hat goes flat against the skull, so locks still hang from its edge.
        const p = fitted.positions
        const flat = new Uint8Array(p.length / 3)
        for (let i = 0; i < flat.length; i++) flat[i] = cover(p, i * 3) ? 1 : 0
        const kept: number[] = []
        for (let t = 0; t < tris.length; t += 3) if (!(flat[tris[t]] && flat[tris[t + 1]] && flat[tris[t + 2]])) kept.push(tris[t], tris[t + 1], tris[t + 2])
        return Uint16Array.from(kept)
      } : undefined)
    }
    if (outfit.pack) parts.push(oldPart('pack:pack-hunting', (x, y, z, out) => {
      const chest = bind[jointAt('spine2')]
      let back = 0
      for (const i of body.at) if (Math.abs(points[i * 3 + 1] - chest[1]) < 0.05 && Math.abs(points[i * 3]) < 0.12) back = Math.min(back, points[i * 3 + 2])
      out[0] = x; out[1] = y - 1.394 + chest[1]; out[2] = z + 0.135 + back - 0.02
    }))

    const dressed = await Promise.all(parts.map(async (part) => {
      if (!isSpec(part.material)) return { held: null, material: part.material }
      const { key, ready } = studio.material(part.material, size)
      return ready.then((material) => ({ held: key, material: material as Material }), (error) => { console.warn('Rack & Reel: part of an outfit could not be loaded', error); studio.release(key); return null })
    }))
    if (mine !== turn || gone) {
      for (const d of dressed) if (d?.held) studio.release(d.held)
      return
    }
    swap(next, parts, dressed)
  }

  const oldPart = (name: string, place: (x: number, y: number, z: number, out: number[]) => void): Part => {
    const part = template.parts.find((p) => p.name === name)!
    const from = part.mesh.getVerticesData('position')!
    const n = from.length / 3
    const positions = new Float32Array(n * 3)
    const at = [0, 0, 0]
    for (let i = 0; i < n; i++) {
      place(from[i * 3], from[i * 3 + 1], from[i * 3 + 2], at)
      positions.set(at, i * 3)
    }
    const index = part.mesh.getVerticesData('matricesIndices')!, weight = part.mesh.getVerticesData('matricesWeights')!
    const skinned = new Uint8Array(n * 8)
    for (let i = 0; i < n; i++) for (let k = 0; k < 4; k++) { skinned[i * 8 + k] = oldJoint[index[i * 4 + k]]; skinned[i * 8 + 4 + k] = Math.round(weight[i * 4 + k] * 255) }
    return { key: name, material: template.material(part.material), positions, normals: Float32Array.from(part.mesh.getVerticesData('normal')!), uv: Float32Array.from(part.mesh.getVerticesData('uv')!), skin: skinned, tris: Uint32Array.from(part.mesh.getIndices()!), shadow: true, wound: true }
  }

  /** Puts a hat on; the result presses a point under it against the skull and says whether it was. */
  const wearHat = (hat: Hat, points: Float32Array, smooth: Float32Array, pieces: Map<string, PieceData>, parts: Part[], spec: typeof clothSpec): ((p: Float32Array, at: number) => boolean) => {
    let top = 0
    for (const i of body.at) top = Math.max(top, points[i * 3 + 1])
    const skullAt = (y: number) => {
      let x = 0, front = -9, back = 9
      for (const i of body.at) if (Math.abs(points[i * 3 + 1] - y) < 0.009 && !growth.ears[i]) { x = Math.max(x, Math.abs(points[i * 3])); front = Math.max(front, points[i * 3 + 2]); back = Math.min(back, points[i * 3 + 2]) }
      return { x, front, back, z: (front + back) / 2, deep: (front - back) / 2 }
    }
    const inside = (band: number, grow: number) => {
      const skull = skullAt(band)
      return (p: Float32Array, at: number) => {
        if (p[at + 1] < band) return false
        const x = p[at] / skull.x, z = (p[at + 2] - skull.z) / skull.deep
        const reach = Math.hypot(x, z)
        if (reach > 1.45 + grow * 10) return false
        const most = Math.sqrt(Math.max(0.05, 1 - ((p[at + 1] - band) / (top + 0.03 - band)) ** 2)) * 0.985
        if (reach > most) { p[at] *= most / reach; p[at + 2] = skull.z + (p[at + 2] - skull.z) * (most / reach) }
        p[at + 1] = Math.min(p[at + 1], top - 0.004)
        return true
      }
    }
    if (hat.from === 'knit') {
      const lifted = points.slice()
      for (const i of body.at) lifted[i * 3 + 1] += growth.capLift[i]
      const made = fuzz(body.tris, body.at, lifted, smooth, body.uv, body.skin, growth.cap, 0, 1, 0)
      const band = Math.min(...Array.from({ length: made.positions.length / 3 }, (_, i) => made.positions[i * 3 + 1]))
      const centre = skullAt((top + band) / 2)
      for (let i = 0; i < made.positions.length / 3; i++) {
        const p = made.positions, n = made.normals
        const h = (p[i * 3 + 1] - band) / (top - band)
        const cuff = h < 0.3 ? 0.0035 : 0
        for (let k = 0; k < 3; k++) p[i * 3 + k] += n[i * 3 + k] * (0.0085 + cuff)
        p[i * 3 + 1] += Math.max(0, h - 0.55) * 0.045
        made.uv[i * 2] = Math.atan2(p[i * 3], p[i * 3 + 2] - centre.z) / (Math.PI * 2)
        made.uv[i * 2 + 1] = (top - p[i * 3 + 1]) / 0.6
      }
      const g: Garment = { piece: 'beanie', fabric: hat.fabric, dye: hat.dye, print: hat.print, layer: 1 }
      parts.push({ key: 'beanie', ...made, extra: undefined, material: spec(g, { name: 'beanie', span: 0.6 } as PieceData), shadow: true })
      return inside(band + 0.004, 0.012)
    }
    if (hat.from === 'piece') {
      const piece = pieces.get(hat.piece)!
      const fitted = fitPiece(piece, points, 0.003)
      parts.push({ key: hat.piece, material: spec({ piece: hat.piece, fabric: hat.fabric, dye: hat.dye, layer: 1 }, piece), ...fitted, uv: piece.uv, tris: piece.tris, shadow: true })
      return inside(top - 0.104, 0.02)
    }
    const band = top - (HUNTER_BAND.top - HUNTER_BAND.y)
    const mine = skullAt(band)
    const theirs = hunterBand()
    const tip = hat.part === 'hat:cap-backwards' ? -0.04 : 0.13
    const tipC = Math.cos(tip), tipS = Math.sin(tip)
    const sx = (mine.x + HAT_REACH) / theirs.x, sz = (mine.deep + HAT_REACH) / theirs.deep
    parts.push(oldPart(hat.part, (x, y, z, out) => {
      const up = y - HUNTER_BAND.y, ahead = (z - theirs.z) * sz
      out[0] = x * sx
      out[1] = band + 0.012 + up * tipC + ahead * tipS
      out[2] = mine.z + ahead * tipC - up * tipS
    }))
    if (hat.part === 'hat:cap-visor') return () => false
    return inside(band - (hat.part === 'hat:cap-bucket' ? 0.02 : 0.004), 0.016)
  }

  /** Half width and depth of the old hunter's head where its hats sit. */
  const hunterBand = () => {
    const p = template.faceBase
    let x = 0, front = -9, back = 9
    for (let i = 0; i < p.length; i += 3) if (Math.abs(p[i + 1] - HUNTER_BAND.y) < 0.008) { x = Math.max(x, Math.abs(p[i])); front = Math.max(front, p[i + 2]); back = Math.min(back, p[i + 2]) }
    return { x: Math.min(x, 0.085), z: (front + back) / 2, deep: (front - back) / 2 }
  }

  const swap = (next: Frame, parts: Part[], dressed: ({ held: string | null; material: Material } | null)[]): void => {
    frame = next
    const old = skeleton
    skeleton = buildSkeleton(next)
    skin.skeleton = skeleton
    const after: typeof shown = new Map()
    parts.forEach((part, i) => {
      const got = dressed[i]
      if (!got) return
      const kept = shown.get(part.key)
      let mesh: Mesh
      if (kept) {
        shown.delete(part.key)
        mesh = kept.mesh
        mesh.updateVerticesData('position', part.positions)
        mesh.updateVerticesData('normal', part.normals)
        if (part.extra) mesh.updateVerticesData(PERSON_KIND, personAt(part))
      } else mesh = build(part)
      mesh.material = got.material
      mesh.skeleton = skeleton
      if (kept?.held) studio.release(kept.held)
      after.set(part.key, { mesh, held: got.held })
    })
    for (const { mesh, held } of shown.values()) {
      unregister?.(mesh)
      mesh.dispose()
      if (held) studio.release(held)
    }
    shown = after
    meshes.length = 0
    for (const { mesh } of after.values()) {
      mesh.isVisible = control.visible
      meshes.push(mesh)
    }
    old.dispose()
    body.joints.forEach((_, i) => { const r = next.rest[i]; if (body.joints[i].parent >= 0) nodes[i].position.set(r[0], r[1], r[2]) })
    const hip = next.bind[0][1]
    const high = (name: string) => next.bind[jointAt(name)][1]
    skin.meta.arms = next.arms
    control.onFit?.({ hip, arms: next.arms, soles: { toe: high('toeL'), ankle: high('footL') }, rise: high('upperArmL') - hip - HUNTER_RISE })
    studio.onChange?.()
  }

  const personAt = (part: Part): Float32Array => {
    const n = part.uv.length / 2
    const out = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      out[i * 4] = part.uv[i * 2]; out[i * 4 + 1] = part.uv[i * 2 + 1]
      if (part.extra) { out[i * 4 + 2] = part.extra[i * 2]; out[i * 4 + 3] = part.extra[i * 2 + 1] }
    }
    return out
  }

  const build = (part: Part): Mesh => {
    const mesh = new Mesh(`person-${id}-${part.key}`, scene)
    mesh.parent = root
    const data = new VertexData()
    data.positions = part.positions
    data.normals = part.normals
    data.uvs = part.uv
    data.indices = part.wound ? part.tris : part.tris.slice().reverse()
    const n = part.uv.length / 2
    const index = new Float32Array(n * 4), weight = new Float32Array(n * 4)
    for (let i = 0; i < n; i++) {
      let sum = 0
      for (let k = 0; k < 4; k++) sum += part.skin[i * 8 + 4 + k]
      for (let k = 0; k < 4; k++) { index[i * 4 + k] = part.skin[i * 8 + k]; weight[i * 4 + k] = part.skin[i * 8 + 4 + k] / (sum || 1) }
    }
    data.matricesIndices = index
    data.matricesWeights = weight
    data.applyToMesh(mesh, true)
    mesh.setVerticesData(PERSON_KIND, personAt(part), true, 4)
    mesh.numBoneInfluencers = 4
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.metadata = { castsShadow: part.shadow }
    mesh.setBoundingInfo(new BoundingInfo(BOUNDS_MIN, BOUNDS_MAX))
    register?.(mesh)
    return mesh
  }

  /** One rebuild a frame at most, however many sliders and clothes change in it. */
  const refit = () => {
    if (queued || gone) return
    queued = true
    queueMicrotask(() => {
      queued = false
      if (!gone) void compose().catch((error) => console.warn('Rack & Reel: a character could not be dressed', error))
    })
  }

  const curl: Record<'L' | 'R', number> = { L: 0.2, R: 0.2 }
  const face = { blink: 2 + Math.random() * 3, shut: 0, glance: 1, yaw: 0, pitch: 0, toYaw: 0, toPitch: 0 }
  const axis = new Vector3()
  const animate = (dt: number, grip: Record<'L' | 'R', number>) => {
    if (!frame) return
    for (const side of ['L', 'R'] as const) {
      curl[side] += (grip[side] - curl[side]) * Math.min(1, dt * 10)
      for (let f = 1; f <= 5; f++) for (let k = 1; k <= 3; k++) {
        const i = fingers[side][(f - 1) * 3 + k - 1]
        const a = frame.curl[i]
        if (!a) continue
        const reach = f === 1 ? [0.15, 0.45, 0.55][k - 1] : [1.05, 1.3, 0.75][k - 1] * (0.92 + f * 0.03)
        Quaternion.RotationAxisToRef(axis.set(a[0], a[1], a[2]), reach * curl[side], nodes[i].rotationQuaternion!)
      }
    }
    face.blink -= dt
    if (face.blink < 0) { face.blink = 1.8 + Math.random() * 4.5; face.shut = 1 }
    face.shut = Math.max(0, face.shut - dt * 5.5)
    face.glance -= dt
    if (face.glance < 0) { face.glance = 0.7 + Math.random() * 2.6; face.toYaw = (Math.random() - 0.5) * 0.4; face.toPitch = (Math.random() - 0.5) * 0.16 }
    const quick = Math.min(1, dt * 26)
    face.yaw += (face.toYaw - face.yaw) * quick
    face.pitch += (face.toPitch - face.pitch) * quick
    const lid = Math.sin(Math.min(1, face.shut) * Math.PI) * 0.62
    for (const side of ['L', 'R']) {
      Quaternion.FromEulerAnglesToRef(face.pitch, face.yaw, 0, joints.get(`eye${side}`)!.rotationQuaternion!)
      Quaternion.FromEulerAnglesToRef(lid + face.pitch * 0.5, 0, 0, joints.get(`lidUp${side}`)!.rotationQuaternion!)
      Quaternion.FromEulerAnglesToRef(-lid * 0.2, 0, 0, joints.get(`lidLow${side}`)!.rotationQuaternion!)
    }
  }
  const fingers = { L: [] as number[], R: [] as number[] }
  for (const side of ['L', 'R'] as const) for (let f = 1; f <= 5; f++) for (let k = 1; k <= 3; k++) fingers[side].push(jointAt(`finger${f}${k}${side}`))

  const control: PersonRig = {
    setLook(next) {
      if (samePerson(next, look) && meshes.length) return
      look = { ...next }
      refit()
    },
    onFit: null,
    visible: true,
    animate,
    get head() { return look },
  }
  const skin: SkinRig = {
    skeleton, order, clips: template.clips, meta: { ...template.meta }, faceBase: template.faceBase, tucks: new Map(), clothSize: 1024, register, person: control,
    wear(next) { items = [...next]; refit() },
    shapeFace: () => undefined,
    paintHead: () => undefined,
    undress() {
      gone = true
      turn++
      for (const { held } of shown.values()) if (held) studio.release(held)
      shown.clear()
    },
  }
  return { root, joints, meshes, partMeshes, skin }
}

/** Pieces that come with sewn folds. */
const FOLDED = new Set(['bibs', 'boots', 'boots-tall', 'fedora', 'gloves', 'jacket', 'jeans', 'jeans-fitted', 'leggings', 'longsleeve', 'polo', 'shirt', 'shirt-fitted', 'shorts-short', 'suit-jacket', 'sweater', 'tank-fitted', 'tee', 'tee-fitted', 'trousers'])
