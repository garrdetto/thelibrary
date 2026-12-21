/**
 * Draws one place from `shared/Towns.ts` with the shared `TownKit`: every building is a thin-instanced unit box whose facade,
 * windows, doors and roof are drawn by `BuildingSurface.ts` from its style (house, shop, office, tower, warehouse), seed and floor
 * height; skyscrapers add a set-back crown and some a mast; houses get shingled gable roofs and chimneys; flat roofs carry
 * plant rooms and air-handling boxes. Streets are textured ribbons with sidewalks, kerbs and lane lines; residential blocks and
 * streets are planted with trees; street lamps glow at night. Houses, shops, roofs, rooftop plant, trees, streets and lamps are
 * only drawn within `DETAIL_RANGE`; offices, towers and warehouses stay as the skyline. Parented to the world root (floating
 * origin). Only the buildings are obstacles in the simulation; trees, lamps and rooftop plant are scenery and stay low.
 */
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import { Mesh } from '@babylonjs/core/Meshes/mesh'
import { VertexData } from '@babylonjs/core/Meshes/mesh.vertexData'
import '@babylonjs/core/Meshes/thinInstanceMesh'
import { TransformNode } from '@babylonjs/core/Meshes/transformNode'
import type { Scene } from '@babylonjs/core/scene'
import type { Building, BuildingKind, Place } from '../shared/Towns'
import { obstacleTop } from '../shared/Towns'
import { AIRPORTS } from '../shared/Airports'
import { WATER_LEVEL, terrainHeight } from '../shared/Terrain'
import { hash2 } from '../sim/SimMath'
import { BUILDING_ATTRIBUTE, STREET_ATTRIBUTE, STYLE } from './BuildingSurface'
import type { TownKit } from './TownKit'

const DETAIL_RANGE = 7000
const STREET_STEP = 12
const STREET_LIFT = 0.55
const BLOCK = 110
/** Skyscrapers: the shaft takes this share of the height, then a set-back crown at `CROWN_SCALE` of the footprint. */
const SHAFT_SHARE = 0.8
const CROWN_SCALE = 0.72

const PALETTE: Record<BuildingKind, [number, number, number][]> = {
  house: [[0.78, 0.74, 0.66], [0.62, 0.36, 0.28], [0.85, 0.83, 0.78], [0.55, 0.58, 0.56], [0.72, 0.62, 0.48], [0.6, 0.66, 0.72], [0.82, 0.76, 0.56]],
  shop: [[0.7, 0.66, 0.58], [0.5, 0.32, 0.26], [0.62, 0.64, 0.66], [0.78, 0.72, 0.6]],
  office: [[0.58, 0.6, 0.62], [0.68, 0.66, 0.6], [0.45, 0.48, 0.52], [0.62, 0.58, 0.5]],
  tower: [[0.32, 0.4, 0.48], [0.42, 0.48, 0.52], [0.26, 0.3, 0.34], [0.5, 0.54, 0.56]],
  skyscraper: [[0.24, 0.34, 0.44], [0.36, 0.44, 0.5], [0.2, 0.24, 0.28], [0.46, 0.52, 0.58], [0.3, 0.38, 0.36]],
  warehouse: [[0.6, 0.62, 0.62], [0.46, 0.5, 0.54], [0.66, 0.6, 0.5], [0.4, 0.44, 0.42], [0.55, 0.32, 0.26]],
}
const PLAZA: [number, number, number] = [0.74, 0.72, 0.68]
const APRON = 4
const ROOF_COLOURS: [number, number, number][] = [[0.3, 0.2, 0.16], [0.34, 0.35, 0.37], [0.22, 0.22, 0.24], [0.4, 0.24, 0.18], [0.28, 0.3, 0.26]]

const STYLES: Record<BuildingKind, number> = { house: STYLE.house, shop: STYLE.shop, office: STYLE.office, tower: STYLE.tower, skyscraper: STYLE.tower, warehouse: STYLE.warehouse }
const FLOORS: Record<BuildingKind, number> = { house: 2.8, shop: 3.8, office: 3.5, tower: 3.6, skyscraper: 3.9, warehouse: 0 }

/** Collects thin instances of one template: matrices, colours and facade data. */
export class InstanceBatch {
  readonly matrices: number[] = []
  readonly colours: number[] = []
  readonly data: number[] = []

  get count(): number {
    return this.matrices.length / 16
  }

  /** A box of size (sx, sy, sz) centred at (x, y, z), turned by `yaw` degrees like the street grid. */
  add(x: number, y: number, z: number, yaw: number, sx: number, sy: number, sz: number, colour: readonly number[], style: number, seed: number, floor: number, gable = 0): void {
    const h = (yaw * Math.PI) / 180
    const ux = Math.sin(h)
    const uz = -Math.cos(h)
    this.matrices.push(ux * sx, 0, uz * sx, 0, 0, sy, 0, 0, -uz * sz, 0, ux * sz, 0, x, y, z, 1)
    this.colours.push(colour[0], colour[1], colour[2], 1)
    this.data.push(style, seed, floor > 0 ? floor : 100, gable)
  }

  /** Builds the thin-instanced mesh from a template (consumed), or disposes the template when empty. */
  build(template: Mesh, parent: TransformNode): Mesh | null {
    if (this.count === 0) {
      template.dispose()
      return null
    }
    template.parent = parent
    template.isPickable = false
    template.receiveShadows = true
    template.thinInstanceSetBuffer('matrix', new Float32Array(this.matrices), 16, true)
    template.thinInstanceSetBuffer('color', new Float32Array(this.colours), 4, true)
    template.thinInstanceSetBuffer(BUILDING_ATTRIBUTE, new Float32Array(this.data), 4, true)
    template.thinInstanceRefreshBoundingInfo(false)
    template.freezeWorldMatrix()
    return template
  }
}

/** A gable roof prism over the unit footprint: eaves at y = 0, ridge along x at y = 1. */
export function gableRoof(scene: Scene, name: string): Mesh {
  const positions = [-0.5, 0, -0.5, 0.5, 0, -0.5, 0.5, 1, 0, -0.5, 1, 0, -0.5, 0, 0.5, 0.5, 0, 0.5, 0.5, 1, 0, -0.5, 1, 0, -0.5, 0, -0.5, -0.5, 1, 0, -0.5, 0, 0.5, 0.5, 0, -0.5, 0.5, 0, 0.5, 0.5, 1, 0]
  const indices = [0, 1, 2, 0, 2, 3, 4, 6, 5, 4, 7, 6, 8, 9, 10, 11, 12, 13]
  const mesh = new Mesh(name, scene)
  const data = new VertexData()
  data.positions = positions
  data.indices = indices
  const normals: number[] = []
  VertexData.ComputeNormals(positions, indices, normals)
  data.normals = normals
  data.applyToMesh(mesh, false)
  return mesh
}

export class TownRenderer {
  readonly root: TransformNode
  private readonly meshes: Mesh[] = []
  private readonly detail: Mesh[] = []
  private lamps: Mesh | null = null
  private detailShown = true
  private lampsShown = true

  constructor(private readonly scene: Scene, readonly place: Place, parent: TransformNode, private readonly kit: TownKit) {
    this.root = new TransformNode(`takeflight-town-${place.spec.id}`, scene)
    this.root.parent = parent
    const id = place.spec.id
    const near = new InstanceBatch()
    const skyline = new InstanceBatch()
    const roofs = new InstanceBatch()
    const plant = new InstanceBatch()
    const masts = new InstanceBatch()
    for (const b of place.buildings) this.addBuilding(b, near, skyline, roofs, plant, masts)
    this.keep(near.build(this.box(`takeflight-houses-${id}`), this.root), true)
    this.keep(skyline.build(this.box(`takeflight-skyline-${id}`), this.root), false)
    const roof = gableRoof(scene, `takeflight-roofs-${id}`)
    roof.material = kit.building
    this.keep(roofs.build(roof, this.root), true)
    this.keep(plant.build(this.box(`takeflight-rooftop-${id}`), this.root), true)
    const mast = CreateCylinder(`takeflight-masts-${id}`, { height: 1, diameterTop: 0.15, diameterBottom: 1, tessellation: 6 }, scene)
    mast.material = kit.building
    this.keep(masts.build(mast, this.root), false)
    this.buildStreets()
  }

  private box(name: string): Mesh {
    const box = CreateBox(name, { size: 1 }, this.scene)
    box.material = this.kit.building
    return box
  }

  private keep(mesh: Mesh | null, detail: boolean): void {
    if (!mesh) return
    this.meshes.push(mesh)
    if (detail) this.detail.push(mesh)
  }

  private addBuilding(b: Building, near: InstanceBatch, skyline: InstanceBatch, roofs: InstanceBatch, plant: InstanceBatch, masts: InstanceBatch): void {
    const palette = PALETTE[b.kind]
    const c = palette[Math.floor(b.shade * palette.length) % palette.length]
    const tint = 0.9 + b.shade * 0.2
    const colour = [c[0] * tint, c[1] * tint, c[2] * tint]
    const r = (n: number) => hash2(Math.round(b.x), Math.round(b.z), n) / 4294967296
    const masonry = (b.kind === 'tower' && r(7) < 0.4) || (b.kind === 'skyscraper' && r(7) < 0.25)
    const style = masonry ? STYLE.office : STYLES[b.kind]
    if (masonry) {
      const stone = PALETTE.office[Math.floor(r(8) * PALETTE.office.length)]
      colour[0] = stone[0] * tint
      colour[1] = stone[1] * tint
      colour[2] = stone[2] * tint
    }
    const floor = b.kind === 'warehouse' ? b.height : FLOORS[b.kind]
    const h = (b.yaw * Math.PI) / 180
    const ux = Math.sin(h)
    const uz = -Math.cos(h)
    const at = (along: number, across: number): [number, number] => [b.x + ux * along - uz * across, b.z + uz * along + ux * across]
    const top = b.base + (b.kind === 'skyscraper' ? b.height * SHAFT_SHARE : b.height)
    if (b.kind === 'office' || b.kind === 'tower' || b.kind === 'skyscraper') {
      const lw = b.width + APRON * 2
      const ld = b.depth + APRON * 2
      let high = -Infinity
      for (const [sa, sc] of [[1, 1], [1, -1], [-1, 1], [-1, -1], [0, 0]]) {
        const [cx, cz] = at(sa * lw * 0.5, sc * ld * 0.5)
        high = Math.max(high, terrainHeight(cx, cz))
      }
      const lotTop = high + 0.18
      const lotBottom = b.base - 1.5
      if (lotTop - b.base < 4) skyline.add(b.x, (lotTop + lotBottom) / 2, b.z, b.yaw, lw, lotTop - lotBottom, ld, PLAZA, STYLE.plaza, b.shade, 100)
    }
    if (b.kind === 'skyscraper') {
      const shaft = b.height * SHAFT_SHARE
      skyline.add(b.x, b.base + shaft / 2, b.z, b.yaw, b.width, shaft, b.depth, colour, style, b.shade, floor)
      const crown = b.height - shaft
      skyline.add(b.x, b.base + shaft + crown / 2, b.z, b.yaw, b.width * CROWN_SCALE, crown, b.depth * CROWN_SCALE, colour, style, (b.shade + 0.37) % 1, floor)
      if (r(5) < 0.45) masts.add(b.x, b.base + b.height + 9, b.z, b.yaw, 1.2, 18, 1.2, [0.5, 0.5, 0.52], STYLE.office, b.shade, 0)
      else plant.add(b.x, b.base + b.height + 2.5, b.z, b.yaw, b.width * 0.4, 5, b.depth * 0.4, [0.55, 0.56, 0.56], STYLE.office, b.shade, 0)
      return
    }
    const target = b.kind === 'house' || b.kind === 'shop' ? near : skyline
    target.add(b.x, b.base + b.height / 2, b.z, b.yaw, b.width, b.height, b.depth, colour, style, b.shade, floor)
    if (b.kind === 'house') {
      const pitch = Math.min(4.5, Math.min(b.width, b.depth) * 0.42)
      const along = b.width >= b.depth
      const roofColour = ROOF_COLOURS[Math.floor(r(1) * ROOF_COLOURS.length)]
      roofs.add(b.x, b.base + b.height, b.z, along ? b.yaw : b.yaw + 90, (along ? b.width : b.depth) + 0.7, pitch, (along ? b.depth : b.width) + 0.7, roofColour, STYLE.house, b.shade, 0, 1)
      if (r(2) < 0.7) {
        const [cx, cz] = at((r(3) - 0.5) * b.width * 0.6, (r(4) - 0.5) * b.depth * 0.4)
        plant.add(cx, b.base + b.height + pitch * 0.7, cz, b.yaw, 0.8, pitch * 1.1, 0.8, [0.5, 0.3, 0.24], STYLE.house, b.shade, 0)
      }
      return
    }
    const units = b.kind === 'shop' ? 1 : b.kind === 'warehouse' ? 2 : b.kind === 'office' ? 3 : 4
    for (let k = 0; k < units; k++) {
      const sx = 2 + r(10 + k) * (b.kind === 'tower' ? 6 : 3.5)
      const sz = 2 + r(20 + k) * 3
      const sy = 1.6 + r(30 + k) * (b.kind === 'tower' ? 3.5 : 1.6)
      const [px, pz] = at((r(40 + k) - 0.5) * Math.max(0, b.width - sx - 2), (r(50 + k) - 0.5) * Math.max(0, b.depth - sz - 2))
      plant.add(px, top + sy / 2, pz, b.yaw, sx, sy, sz, [0.62, 0.63, 0.62], STYLE.office, r(60 + k), 0)
    }
  }

  private buildStreets(): void {
    const positions: number[] = []
    const indices: number[] = []
    const street: number[] = []
    const onAirport = (x: number, z: number) => AIRPORTS.some((a) => Math.abs(x - a.x) < a.halfX + 60 && Math.abs(z - a.z) < a.halfZ + 60)
    const spec = this.place.spec
    const r = spec.radius
    const trees: InstanceBatch[] = [new InstanceBatch(), new InstanceBatch()]
    const lamps = new InstanceBatch()
    const downtown = spec.kind === 'metro' ? 0.6 : spec.kind === 'city' ? 0.5 : 0.15
    for (const s of this.place.streets) {
      const length = Math.hypot(s.bx - s.ax, s.bz - s.az)
      const dx = (s.bx - s.ax) / length
      const dz = (s.bz - s.az) / length
      const half = s.width / 2
      let previous: number | null = null
      let walked = 0
      for (let a = 0; a <= length; a += STREET_STEP) {
        const x = s.ax + dx * a
        const z = s.az + dz * a
        const fromCentre = Math.hypot(x - spec.x, z - spec.z) / r
        const ground = terrainHeight(x, z)
        if (fromCentre > 0.95 || ground < WATER_LEVEL + 1 || onAirport(x, z)) {
          previous = null
          continue
        }
        const base = positions.length / 3
        const y = ground + STREET_LIFT
        positions.push(x + dz * half, y, z - dx * half, x - dz * half, y, z + dx * half)
        street.push(half, half, a, -half, half, a)
        if (previous !== null) indices.push(previous, previous + 1, base, previous + 1, base + 1, base)
        previous = base
        walked += STREET_STEP
        const seed = hash2(Math.round(x), Math.round(z), spec.seed)
        if (walked % 36 === 0) {
          const side = (walked / 36) % 2 === 0 ? 1 : -1
          const lx = x + dz * (half - 0.9) * side
          const lz = z - dx * (half - 0.9) * side
          lamps.add(lx, terrainHeight(lx, lz) + 7, lz, 0, 0.7, 0.35, 0.7, [1, 1, 1], 0, 0, 0)
        }
        if (fromCentre > downtown && fromCentre < 0.9 && !s.main && seed % 100 < 55) {
          for (const side of [-1, 1]) {
            const tx = x + dz * (half + 2.5) * side
            const tz = z - dx * (half + 2.5) * side
            this.plant(trees, tx, tz, seed + side, 0.75)
          }
        }
      }
    }
    this.plantYards(trees)
    trees.forEach((batch, kind) => {
      const template = this.kit.treeTemplates[kind].clone(`${this.kit.treeTemplates[kind].name}s-${spec.id}`, null, true, false) as Mesh
      template.makeGeometryUnique()
      template.setEnabled(true)
      if (batch.count === 0) {
        template.dispose()
        return
      }
      template.parent = this.root
      template.isPickable = false
      template.thinInstanceSetBuffer('matrix', new Float32Array(batch.matrices), 16, true)
      template.thinInstanceSetBuffer('color', new Float32Array(batch.colours), 4, true)
      template.thinInstanceRefreshBoundingInfo(false)
      template.freezeWorldMatrix()
      this.keep(template, true)
    })
    const lampBox = CreateBox(`takeflight-lamps-${spec.id}`, { size: 1 }, this.scene)
    lampBox.material = this.kit.lamp
    if (lamps.count > 0) {
      lampBox.parent = this.root
      lampBox.isPickable = false
      lampBox.thinInstanceSetBuffer('matrix', new Float32Array(lamps.matrices), 16, true)
      lampBox.thinInstanceRefreshBoundingInfo(false)
      lampBox.freezeWorldMatrix()
      this.meshes.push(lampBox)
      this.lamps = lampBox
    } else lampBox.dispose()
    if (indices.length === 0) return
    const mesh = new Mesh(`takeflight-streets-${spec.id}`, this.scene)
    const data = new VertexData()
    data.positions = positions
    data.indices = indices
    const normals: number[] = []
    VertexData.ComputeNormals(positions, indices, normals)
    data.normals = normals
    data.applyToMesh(mesh, false)
    mesh.setVerticesData(STREET_ATTRIBUTE, new Float32Array(street), false, 3)
    mesh.material = this.kit.street
    mesh.parent = this.root
    mesh.isPickable = false
    mesh.receiveShadows = true
    mesh.freezeWorldMatrix()
    this.keep(mesh, true)
  }

  /** Trees in the gaps of house blocks: the block centre and the midpoints between its four lots, where nothing is built. */
  private plantYards(trees: InstanceBatch[]): void {
    const spec = this.place.spec
    const h = (spec.heading * Math.PI) / 180
    const ux = Math.sin(h)
    const uz = -Math.cos(h)
    const blocks = new Set<number>()
    for (const b of this.place.buildings) {
      if (b.kind !== 'house') continue
      const du = (b.x - spec.x) * ux + (b.z - spec.z) * uz
      const dv = (b.x - spec.x) * -uz + (b.z - spec.z) * ux
      blocks.add((Math.floor(du / BLOCK) + 500) * 1000 + Math.floor(dv / BLOCK) + 500)
    }
    const spots: [number, number][] = [[0, 0], [0, 22], [0, -22], [22, 0], [-22, 0], [12, 12], [-12, -12]]
    for (const key of blocks) {
      const bu = (Math.floor(key / 1000) - 500 + 0.5) * BLOCK
      const bv = ((key % 1000) - 500 + 0.5) * BLOCK
      spots.forEach(([su, sv], k) => {
        const jitter = hash2(key, k, spec.seed + 7) / 4294967296
        if (jitter < 0.3) return
        const u = bu + su + (jitter - 0.5) * 6
        const v = bv + sv + (hash2(key, k, spec.seed + 8) / 4294967296 - 0.5) * 6
        this.plant(trees, spec.x + ux * u - uz * v, spec.z + uz * u + ux * v, key * 7 + k, 0.9)
      })
    }
  }

  private plant(trees: InstanceBatch[], x: number, z: number, seed: number, scale: number): void {
    if (obstacleTop(x, z) > -Infinity || obstacleTop(x + 3, z) > -Infinity || obstacleTop(x - 3, z) > -Infinity || obstacleTop(x, z + 3) > -Infinity || obstacleTop(x, z - 3) > -Infinity) return
    const ground = terrainHeight(x, z)
    if (ground < WATER_LEVEL + 1) return
    const r1 = hash2(seed, 1, 991) / 4294967296
    const r2 = hash2(seed, 2, 991) / 4294967296
    const conifer = r1 < 0.22 ? 0 : 1
    const height = (conifer === 0 ? 9 + r2 * 8 : 7 + r2 * 8) * scale
    const width = height * (conifer === 0 ? 0.95 : 1.2)
    const tone = 0.85 + r2 * 0.4
    trees[conifer].add(x, ground - 0.3, z, r1 * 360, width, height, width, [tone, tone, tone * 0.95], 0, 0, 0)
  }

  get buildingMeshes(): readonly Mesh[] {
    return this.meshes
  }

  /** Per frame: hides small detail far away and shows the lamps after dusk. */
  update(eyeX: number, eyeZ: number, night: number): void {
    const dx = eyeX - this.place.spec.x
    const dz = eyeZ - this.place.spec.z
    const near = Math.sqrt(dx * dx + dz * dz) < DETAIL_RANGE + this.place.spec.radius
    if (near !== this.detailShown) {
      this.detailShown = near
      for (const mesh of this.detail) mesh.setEnabled(near)
    }
    const lamps = night > 0.3
    if (this.lamps && lamps !== this.lampsShown) {
      this.lampsShown = lamps
      this.lamps.setEnabled(lamps)
    }
  }

  dispose(): void {
    this.root.dispose(false, false)
  }
}
