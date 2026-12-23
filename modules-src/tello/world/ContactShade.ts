/**
 * The soft darkness where things meet: along the foot of every building on the ground and up its wall, and under the
 * eaves of houses. Sky light can't reach into those corners; without it a building looks set down on the lawn instead of
 * standing in it. Thin see-through strips, so it costs a few draws and works at every detail level.
 *
 * The same strips, adding light instead of taking it, are the pools under downtown's lamps after dark.
 */
import { Constants } from '@babylonjs/core/Engines/constants'
import { Material } from '@babylonjs/core/Materials/material'
import { Color3 } from '@babylonjs/core/Maths/math.color'
import { StandardMaterial } from '@babylonjs/core/Materials/standardMaterial'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import type { Scene } from '@babylonjs/core/scene'
import type { Mats } from '../../foxlake/fp/core/Tex'
import type { TelloLand } from '../region'
import { edgesOf, roofBehind, roofsOf } from './Buildings'
import { blockedBuildings } from './Clearance'
import { ROOF } from '../data/MapData'
import type { Floor } from './Floor'
import { groundSink } from './Ground'
import { releaseVertices } from './Roads'
import { lampSpots } from './StreetDressing'
import { layerPull } from './Surfaces'

const CELL = 384
const STEP = 1.5
/** Metres out from the wall and how dark it is there. */
const FOOT: readonly [number, number][] = [[-0.05, 0.55], [0.22, 0.36], [0.6, 0.15], [1.25, 0]]
const WALL: readonly [number, number][] = [[-0.05, 0.4], [0.18, 0.2], [0.7, 0]]
const EAVE: readonly [number, number][] = [[0, 0.42], [-0.2, 0.24], [-0.7, 0]]
const HOUSES = new Set(['house', 'garage', 'shed'])

interface Strip { positions: number[]; colors: number[]; indices: number[] }

export class ContactStrips {
  readonly cells = new Map<string, Strip>()

  /** One ribbon of rows (each a list of x, y, z along the wall) with a darkness for each row. */
  ribbon(rows: readonly (readonly [number, number, number])[][], dark: readonly number[]): void {
    const [x, , z] = rows[0][0]
    const key = `${Math.floor(x / CELL)},${Math.floor(z / CELL)}`
    let cell = this.cells.get(key)
    if (!cell) this.cells.set(key, (cell = { positions: [], colors: [], indices: [] }))
    const base = cell.positions.length / 3, n = rows[0].length
    rows.forEach((row, r) => row.forEach((p) => {
      cell!.positions.push(p[0], p[1], p[2])
      cell!.colors.push(0, 0, 0, dark[r])
    }))
    for (let r = 0; r + 1 < rows.length; r++) for (let i = 0; i + 1 < n; i++) {
      const a = base + r * n + i, b = a + n
      cell.indices.push(a, a + 1, b, a + 1, b + 1, b)
    }
  }
}

/** The height of what is drawn at a map point: pavement or turf where there is any, else the ground. */
export function drawnHeight(land: TelloLand, floor: Pick<Floor, 'at'>, x: number, z: number): number {
  return floor.at(x, z) ?? land.groundAt(x, z) - groundSink(land.clearAt(x, z))
}

/** Lays the strips for every building (map coordinates). */
export async function contactStrips(land: TelloLand, floor: Pick<Floor, 'at'>, pace?: () => Promise<void>): Promise<ContactStrips> {
  const out = new ContactStrips()
  const blocked = blockedBuildings(land)
  for (const [index, b] of land.doc.buildings.entries()) {
    if (blocked.has(index) || b.k === 'canopy') continue
    if (pace) await pace()
    const edges = edgesOf(b.p)
    if (edges.length < 3) continue
    const roofs = HOUSES.has(b.k) ? roofsOf(b) : null
    for (const e of edges) {
      if (e.len < 0.3) continue
      const n = Math.max(1, Math.ceil(e.len / STEP))
      const ux = (e.bx - e.ax) / e.len, uz = (e.bz - e.az) / e.len
      // Strips run a little past each corner, so the dark wraps round it.
      const line = (off: number, y: (x: number, z: number) => number) => Array.from({ length: n + 1 }, (_v, i): [number, number, number] => {
        const t = -Math.max(0, off) * 0.7 + ((e.len + Math.max(0, off) * 1.4) * i) / n
        const x = e.ax + ux * t + e.nx * off, z = -(e.az + uz * t + e.nz * off)
        return [x, y(x, z), z]
      })
      const foot = line(0.12, (x, z) => drawnHeight(land, floor, x, z))
      out.ribbon(FOOT.map(([off]) => line(off, (x, z) => drawnHeight(land, floor, x, z) + 0.022)), FOOT.map(([, dark]) => dark))
      out.ribbon(WALL.map(([up]) => line(0.014, () => 0).map(([x, , z], i): [number, number, number] => [x, foot[i][1] + up, z])), WALL.map(([, dark]) => dark))
      if (!roofs) continue
      const roof = roofBehind(roofs, e)
      // Only where the roof overhangs level: every side of a hip roof, and the two long sides of a gable.
      const endOn = Math.abs(e.nx * roof.ux + e.nz * roof.uz) > 0.7
      const level = roof.type === ROOF.hip || (roof.type === ROOF.gableFirst && !endOn) || (roof.type === ROOF.gableSecond && endOn)
      if (!level) continue
      out.ribbon(EAVE.map(([up]) => line(0.014, () => b.f + roof.eave + up)), EAVE.map(([, dark]) => dark))
    }
  }
  return out
}

export async function buildContactShade(scene: Scene, land: TelloLand, floor: Pick<Floor, 'at'>, mats: Mats, pace?: () => Promise<void>): Promise<Mesh[]> {
  const strips = await contactStrips(land, floor, pace)
  const mat = new StandardMaterial('tello-contact', scene)
  mat.diffuseColor = mat.specularColor = mat.ambientColor = Color3.Black()
  mat.backFaceCulling = false
  mat.disableDepthWrite = true
  mat.zOffset = layerPull(scene, -8)
  const shade = await meshStrips(scene, land, strips, 'tello-contact', mat, pace)
  return [...shade, ...(await meshStrips(scene, land, lampPools(land, floor), 'tello-lamp-pool', poolMaterial(scene, mats), pace))]
}

const POOL: readonly [number, number][] = [[0.1, 1], [1.2, 0.85], [2.6, 0.5], [4.4, 0.2], [7, 0]]
const POOL_SIDES = 20

/** A round of light on the ground under each downtown lamp. */
export function lampPools(land: TelloLand, floor: Pick<Floor, 'at'>): ContactStrips {
  const out = new ContactStrips()
  for (const lamp of lampSpots(land)) {
    out.ribbon(POOL.map(([r]) => Array.from({ length: POOL_SIDES + 1 }, (_v, i): [number, number, number] => {
      const a = (i / POOL_SIDES) * Math.PI * 2, x = lamp.x + Math.cos(a) * r, z = -lamp.z + Math.sin(a) * r
      return [x, drawnHeight(land, floor, x, z) + 0.026, z]
    })), POOL.map(([, light]) => light))
  }
  return out
}

function poolMaterial(scene: Scene, mats: Mats): Material {
  const mat = mats.plain('tello-lamp-pool', { color: 0x000000, gloss: 0, emissive: 0xffc98a, emissiveIntensity: 0, twoSided: true })
  mat.alphaMode = Constants.ALPHA_ADD
  mat.transparencyMode = Material.MATERIAL_ALPHABLEND
  mat.disableDepthWrite = true
  mat.zOffset = layerPull(scene, -9)
  if (!mats.nightGlow.some((g) => g.m === mat)) mats.nightGlow.push({ m: mat, k: 0.08 })
  return mat
}

async function meshStrips(scene: Scene, land: TelloLand, strips: ContactStrips, name: string, mat: Material, pace?: () => Promise<void>): Promise<Mesh[]> {
  const meshes: Mesh[] = []
  for (const [key, { positions, colors, indices }] of strips.cells) {
    const data = new VertexData()
    data.positions = new Float32Array(positions.length)
    for (let i = 0; i < positions.length; i += 3) {
      data.positions[i] = land.toSceneX(positions[i])
      data.positions[i + 1] = positions[i + 1]
      data.positions[i + 2] = land.toSceneZ(positions[i + 2])
    }
    data.normals = Float32Array.from(positions, (_v, i) => (i % 3 === 1 ? 1 : 0))
    data.colors = Float32Array.from(colors)
    data.indices = Uint32Array.from(indices)
    const mesh = new Mesh(`${name}:${key}`, scene)
    data.applyToMesh(mesh, false)
    mesh.hasVertexAlpha = true
    mesh.material = mat
    mesh.isPickable = false
    mesh.freezeWorldMatrix()
    mesh.doNotSyncBoundingInfo = true
    releaseVertices(mesh)
    meshes.push(mesh)
    if (pace) await pace()
  }
  return meshes
}
