/**
 * Farmsteads scattered over open farmland: a farmhouse with a shingled gable roof and chimney, a barn with a metal roof, often a
 * machinery shed and one or two silos. One candidate per `FARM_CELL` square, placed from the world seed, so a farm is the same at
 * every tile size and after every rebase; a farm belongs to the tile that holds its origin. Farms stay off woodland, towns,
 * airports, water, mountains and slopes. Each has a gravel yard where the ground is flat enough and shade trees round the house. Scenery only: the simulation never sees them, like trees. Drawn with the town kit's
 * building material (`BuildingSurface.ts`), so walls, doors, windows and roofs are textured like the towns.
 */
import { CreateBox } from '@babylonjs/core/Meshes/Builders/boxBuilder'
import { CreateCylinder } from '@babylonjs/core/Meshes/Builders/cylinderBuilder'
import type { Mesh } from '@babylonjs/core/Meshes/mesh'
import type { Scene } from '@babylonjs/core/scene'
import { AIRPORTS } from '../shared/Airports'
import { WATER_LEVEL, WORLD_SEED, fieldShade, forestDensity, terrainHeight } from '../shared/Terrain'
import { townWeight } from '../shared/Towns'
import { hash2 } from '../sim/SimMath'
import { STYLE } from './BuildingSurface'
import type { TownKit } from './TownKit'
import { InstanceBatch, gableRoof } from './TownRenderer'

export const FARM_CELL = 520
const FARM_CHANCE = 0.42
const HOUSE_WALLS: [number, number, number][] = [[0.86, 0.84, 0.78], [0.78, 0.72, 0.6], [0.62, 0.36, 0.28], [0.84, 0.8, 0.66], [0.66, 0.68, 0.66]]
const HOUSE_ROOFS: [number, number, number][] = [[0.3, 0.2, 0.16], [0.24, 0.24, 0.26], [0.4, 0.24, 0.18]]
const BARN_WALLS: [number, number, number][] = [[0.56, 0.2, 0.15], [0.42, 0.36, 0.28], [0.75, 0.75, 0.72], [0.36, 0.4, 0.34]]
const BARN_ROOFS: [number, number, number][] = [[0.5, 0.51, 0.52], [0.42, 0.2, 0.15], [0.3, 0.33, 0.3]]
const SHED_WALLS: [number, number, number][] = [[0.6, 0.62, 0.62], [0.36, 0.44, 0.36], [0.46, 0.5, 0.56]]

export interface Farm {
  x: number
  z: number
  yaw: number
  seed: number
}

const unit = (gx: number, gz: number, n: number) => hash2(gx, gz, WORLD_SEED + 3100 + n) / 4294967296

function onAirport(x: number, z: number): boolean {
  for (const a of AIRPORTS) if (Math.abs(x - a.x) < a.halfX + 450 && Math.abs(z - a.z) < a.halfZ + 450) return true
  return false
}

/** The farms whose origin lies in the square tile (x0, z0, size). */
export function farmsIn(x0: number, z0: number, size: number): Farm[] {
  const farms: Farm[] = []
  const g0x = Math.floor(x0 / FARM_CELL)
  const g0z = Math.floor(z0 / FARM_CELL)
  const g1x = Math.floor((x0 + size) / FARM_CELL)
  const g1z = Math.floor((z0 + size) / FARM_CELL)
  for (let gz = g0z; gz <= g1z; gz++) {
    for (let gx = g0x; gx <= g1x; gx++) {
      if (unit(gx, gz, 0) > FARM_CHANCE) continue
      const x = (gx + 0.15 + unit(gx, gz, 1) * 0.7) * FARM_CELL
      const z = (gz + 0.15 + unit(gx, gz, 2) * 0.7) * FARM_CELL
      if (x < x0 || x >= x0 + size || z < z0 || z >= z0 + size) continue
      if (forestDensity(x, z) > 0.3 || townWeight(x, z) > 0.02 || onAirport(x, z)) continue
      if (fieldShade(x, z) > 0.94) continue
      let low = Infinity
      let high = -Infinity
      for (let j = -1; j <= 1; j++) {
        for (let i = -1; i <= 1; i++) {
          const h = terrainHeight(x + i * 35, z + j * 35)
          if (h < low) low = h
          if (h > high) high = h
        }
      }
      if (low < WATER_LEVEL + 3 || high > 900 || high - low > 6) continue
      farms.push({ x, z, yaw: Math.floor(unit(gx, gz, 3) * 4) * 90 + (unit(gx, gz, 4) - 0.5) * 30, seed: unit(gx, gz, 5) })
    }
  }
  return farms
}

/** Builds a tile's farms as thin instances under `parent` (the tile mesh at x0, z0); returns the meshes. */
export function buildFarms(scene: Scene, kit: TownKit, farms: readonly Farm[], x0: number, z0: number, parent: Mesh, key: number): Mesh[] {
  if (farms.length === 0) return []
  const walls = new InstanceBatch()
  const roofs = new InstanceBatch()
  const silos = new InstanceBatch()
  const trees = [new InstanceBatch(), new InstanceBatch()]
  for (const farm of farms) {
    const r = (n: number) => hash2(Math.round(farm.x), Math.round(farm.z), WORLD_SEED + 3200 + n) / 4294967296
    const h = (farm.yaw * Math.PI) / 180
    const ux = Math.sin(h)
    const uz = -Math.cos(h)
    const at = (along: number, across: number): [number, number] => [farm.x + ux * along - uz * across, farm.z + uz * along + ux * across]
    const footing = (cx: number, cz: number, w: number, d: number): [number, number] => {
      let low = Infinity
      let high = -Infinity
      for (const [a, c] of [[0.5, 0.5], [0.5, -0.5], [-0.5, 0.5], [-0.5, -0.5]]) {
        const px = cx + ux * a * w - uz * c * d
        const pz = cz + uz * a * w + ux * c * d
        const y = terrainHeight(px, pz)
        low = Math.min(low, y)
        high = Math.max(high, y)
      }
      return [low - 0.4, high - low + 0.4]
    }
    const building = (along: number, across: number, w: number, d: number, height: number, wall: readonly number[], style: number, floor: number, roof: readonly number[] | null, pitch: number, seed: number, yawOffset = 0) => {
      const [cx, cz] = at(along, across)
      const [base, extra] = footing(cx, cz, w, d)
      const yaw = farm.yaw + yawOffset
      const sx = yawOffset === 0 ? w : d
      const sz = yawOffset === 0 ? d : w
      walls.add(cx - x0, base + (height + extra) / 2, cz - z0, yaw, sx, height + extra, sz, wall, style, seed, floor)
      if (roof) {
        const ridgeAlong = sx >= sz
        roofs.add(cx - x0, base + height + extra, cz - z0, ridgeAlong ? yaw : yaw + 90, (ridgeAlong ? sx : sz) + 0.8, pitch, (ridgeAlong ? sz : sx) + 0.8, roof, style, seed, 0, 1)
      }
      return base + height + extra
    }
    const houseW = 9 + r(1) * 4
    const houseD = 7.5 + r(2) * 2
    const top = building(0, 0, houseW, houseD, 5.8, HOUSE_WALLS[Math.floor(r(3) * HOUSE_WALLS.length)], STYLE.house, 2.8, HOUSE_ROOFS[Math.floor(r(4) * HOUSE_ROOFS.length)], 3.6, farm.seed)
    const [chx, chz] = at(houseW * 0.3, 0)
    walls.add(chx - x0, top + 2, chz - z0, farm.yaw, 0.9, 4.2, 0.9, [0.5, 0.3, 0.24], STYLE.house, farm.seed, 0)
    const barnW = 22 + r(5) * 14
    const barnD = 13 + r(6) * 5
    const barnAcross = houseD / 2 + barnD / 2 + 16 + r(7) * 12
    const barnAlong = (r(8) - 0.5) * 20
    building(barnAlong, barnAcross, barnW, barnD, 6.5 + r(9) * 2, BARN_WALLS[Math.floor(r(10) * BARN_WALLS.length)], STYLE.farm, 100, BARN_ROOFS[Math.floor(r(11) * BARN_ROOFS.length)], 4.5 + r(12) * 2, r(13))
    if (r(14) < 0.65) {
      const shedW = 14 + r(15) * 12
      const shedD = 10 + r(16) * 4
      building(barnAlong + barnW / 2 + shedW / 2 + 8, barnAcross + (r(17) - 0.5) * 8, shedW, shedD, 5 + r(18) * 1.5, SHED_WALLS[Math.floor(r(19) * SHED_WALLS.length)], STYLE.warehouse, 5.5, null, 0, r(20))
    }
    const yardAlong = barnAlong
    const yardAcross = (houseD / 2 + barnAcross - barnD / 2) / 2
    const yardW = barnW + 10
    const yardD = barnAcross - houseD / 2 - barnD / 2 + 8
    const [yx, yz] = at(yardAlong, yardAcross)
    const [yardBase, yardRise] = footing(yx, yz, yardW, yardD)
    if (yardRise < 2.6) walls.add(yx - x0, yardBase + 0.4 + yardRise / 2 - 0.43, yz - z0, farm.yaw, yardW, yardRise + 0.3, yardD, [1.05, 0.95, 0.8], STYLE.plaza, r(40), 50)
    const treeCount = 3 + Math.floor(r(41) * 4)
    for (let k = 0; k < treeCount; k++) {
      const angle = r(42 + k) * Math.PI * 2
      const reach = Math.max(houseW, houseD) * 0.5 + 11 + r(52 + k) * 16
      const [tx, tz] = at(Math.cos(angle) * reach - houseW * 0.4, -Math.abs(Math.sin(angle)) * reach - 2)
      const height = 8 + r(62 + k) * 8
      const width = height * (0.6 + r(72 + k) * 0.25)
      const tone = 0.8 + r(82 + k) * 0.35
      const conifer = r(92 + k) < 0.3 ? 0 : 1
      trees[conifer].add(tx - x0, terrainHeight(tx, tz) - 0.3, tz - z0, r(102 + k) * 360, width, height, width, [tone, tone, tone * 0.95], 0, 0, 0)
    }
    const siloCount = r(21) < 0.6 ? 1 + Math.floor(r(22) * 2) : 0
    for (let k = 0; k < siloCount; k++) {
      const diameter = 5 + r(23) * 2
      const height = 13 + r(24 + k) * 8
      const [sx, sz] = at(barnAlong - barnW / 2 - diameter / 2 - 3 - k * (diameter + 1.5), barnAcross - barnD / 2 + diameter / 2)
      const base = terrainHeight(sx, sz) - 0.6
      silos.add(sx - x0, base + height / 2, sz - z0, 0, diameter, height, diameter, r(26) < 0.5 ? [0.72, 0.73, 0.72] : [0.62, 0.62, 0.58], STYLE.plaza, r(27 + k), 0)
    }
  }
  const meshes: Mesh[] = []
  const box = CreateBox(`takeflight-farm-${key}`, { size: 1 }, scene)
  box.material = kit.building
  const roof = gableRoof(scene, `takeflight-farm-roofs-${key}`)
  roof.material = kit.building
  const silo = CreateCylinder(`takeflight-farm-silos-${key}`, { height: 1, diameter: 1, tessellation: 12 }, scene)
  silo.material = kit.building
  for (const mesh of [walls.build(box, parent), roofs.build(roof, parent), silos.build(silo, parent)]) {
    if (mesh) meshes.push(mesh)
  }
  trees.forEach((batch, kind) => {
    if (batch.count === 0) return
    const template = kit.treeTemplates[kind].clone(`${kit.treeTemplates[kind].name}s-farm-${key}`, null, true, false) as Mesh
    template.makeGeometryUnique()
    template.setEnabled(true)
    template.parent = parent
    template.isPickable = false
    template.thinInstanceSetBuffer('matrix', new Float32Array(batch.matrices), 16, true)
    template.thinInstanceSetBuffer('color', new Float32Array(batch.colours), 4, true)
    template.thinInstanceRefreshBoundingInfo(false)
    template.freezeWorldMatrix()
    meshes.push(template)
  })
  return meshes
}
