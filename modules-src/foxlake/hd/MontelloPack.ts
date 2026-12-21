/**
 * Packs Montello as Life Sim plays it (`foxLakeLand`: the baked map, the World Editor's edits, Lake Montello at y = 0)
 * for the C++ HD renderer in `native/`. Coordinates are the town frame Life Sim's builders and the shared world use:
 * (map.x, y, -map.z), right-handed, so every road, building and tree sits exactly where the rest of Life Sim has it.
 * The reader is native/src/montello/MontelloMap.cpp; keep the two in step (MONTELLO_PACK_VERSION there is kPackVersion).
 */
import type { TelloLand } from '../../tello/region'
import { ROOF, type BuildingData, type BuildingKind } from '../../tello/data/MapData'

export const MONTELLO_PACK_MAGIC = 0x314d4c46 // 'FLM1'
export const MONTELLO_PACK_VERSION = 1
export const HEADER_WORDS = 32

/** Building kinds in the order of MontelloBuildingKind in native/src/montello/MontelloMap.h. */
export const BUILDING_KINDS: readonly BuildingKind[] = ['house', 'garage', 'shed', 'store', 'industrial', 'civic', 'church', 'canopy']

/** Floats per road header (kind, width, point count) and per point (x, y, z). */
export const ROAD_HEADER = 3
/** Road points are packed no further apart than this, each with the height Life Sim drives on (ground or bridge deck). */
export const ROAD_STEP = 4
/** Floats per roof rectangle: centre x, z, first axis x, z, half size along the first and second axes, type, eave, ridge. */
export const RECT_FLOATS = 9
/** Floats per tree: x, z, height (m), kind (0 pine, 1 hardwood, 2 birch). */
export const TREE_FLOATS = 4
/** Trees whose trunk is this close to pavement or a wall are left out, as Life Sim's forest does (`TRUNK_CLEAR`). */
const TRUNK_CLEAR = 0.6

/**
 * The packed sections. `ground` and `water` are centimetres on the 4 m grid cropped to the playable area (rows along
 * town +z), water 0 where there is none; `surface` holds the ground cover in its low three bits and the tree canopy
 * (0..31) above them.
 */
export interface MontelloPack {
  header: Uint32Array
  ground: Int16Array
  water: Int16Array
  surface: Uint8Array
  roads: Float32Array
  buildings: Float32Array
  trees: Float32Array
}

export interface PackOptions {
  /** Where the camera starts, in town coordinates, and the way it faces (0 = toward -z, the map's north). */
  spawn: { x: number; z: number; yaw: number }
  /** Writes a section where the caller wants it (the engine's own memory on the page); plain arrays by default. */
  alloc?: {
    i16(count: number): Int16Array
    u8(count: number): Uint8Array
    f32(count: number): Float32Array
  }
}

const plain = {
  i16: (n: number) => new Int16Array(n),
  u8: (n: number) => new Uint8Array(n),
  f32: (n: number) => new Float32Array(n),
}

function hexColor(hex: string | undefined, fallback: [number, number, number]): [number, number, number] {
  const m = hex ? /^#?([0-9a-f]{6})$/i.exec(hex) : null
  if (!m) return fallback
  const n = parseInt(m[1], 16)
  return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]
}

/** Each rectangle's roof as measured, or by the kind of building where the lidar has nothing (as Tello's `roofsOf`). */
export function roofRects(b: BuildingData): number[] {
  const flatKind = b.k === 'store' || b.k === 'civic' || (b.k === 'industrial' && b.r.length > 1)
  const pitchOf = () => {
    if (b.k === 'industrial') return 0.2
    if (b.k === 'shed') return 0.42
    if (b.k === 'garage') return 0.5
    if (b.k === 'church') return 1.0
    const x = Math.sin(b.s * 12.9898 + 6 * 78.233) * 43758.5453
    return 0.52 + (x - Math.floor(x)) * 0.2
  }
  const out: number[] = []
  for (const r of b.r) {
    const c = Math.cos(r[4]), s = Math.sin(r[4])
    let type = r[5] ?? ROOF.unmeasured
    let eave = r[6] ?? 0
    let ridge = r[7] ?? 0
    if (type === ROOF.unmeasured) {
      eave = b.h
      type = flatKind ? ROOF.flat : r[2] >= r[3] ? ROOF.gableFirst : ROOF.gableSecond
      ridge = flatKind ? eave : eave + Math.min(r[2], r[3]) * pitchOf()
    }
    // Town frame: z turned, so the first axis (cos, sin) becomes (cos, -sin).
    out.push(r[0], -r[1], c, -s, r[2], r[3], type, eave, ridge)
  }
  return out
}

/** The playable area (plus what is drawn past it) as grid node ranges in the map frame. */
function cropOf(land: TelloLand) {
  const f = land.frame
  const play = land.doc.limits.play
  let x0 = Infinity, x1 = -Infinity, z0 = Infinity, z1 = -Infinity
  for (let k = 0; k + 1 < play.length; k += 2) {
    x0 = Math.min(x0, play[k]); x1 = Math.max(x1, play[k])
    z0 = Math.min(z0, play[k + 1]); z1 = Math.max(z1, play[k + 1])
  }
  const pad = land.doc.limits.seen
  const side = land.grids.side
  const clampNode = (v: number) => Math.max(0, Math.min(side - 1, v))
  const i0 = clampNode(Math.floor((x0 - pad - f.x0) / f.cell))
  const i1 = clampNode(Math.ceil((x1 + pad - f.x0) / f.cell))
  const k0 = clampNode(Math.floor((z0 - pad - f.z0) / f.cell))
  const k1 = clampNode(Math.ceil((z1 + pad - f.z0) / f.cell))
  return { i0, i1, k0, k1 }
}

export function buildMontelloPack(land: TelloLand, options: PackOptions): MontelloPack {
  const alloc = options.alloc ?? plain
  const f = land.frame
  const g = land.grids
  const side = g.side
  const { i0, i1, k0, k1 } = cropOf(land)
  const width = i1 - i0 + 1
  const height = k1 - k0 + 1

  // Grids, turned so rows run along town +z (map row k1 first).
  const ground = alloc.i16(width * height)
  const water = alloc.i16(width * height)
  const surface = alloc.u8(width * height)
  const groundSrc = g.ground as unknown as ArrayLike<number>
  const waterSrc = g.water as unknown as ArrayLike<number>
  for (let r = 0; r < height; r++) {
    const k = k1 - r
    const src = k * side + i0
    const dst = r * width
    for (let i = 0; i < width; i++) {
      ground[dst + i] = groundSrc[src + i]
      water[dst + i] = waterSrc[src + i]
      surface[dst + i] = (g.cover[src + i] & 7) | ((g.canopy[src + i] >> 3) << 3)
    }
  }

  // Carry each water surface a few nodes past the grid's wet nodes wherever the bed there is still below it, so the
  // renderer's water meets the banks where the ground rises out of it instead of stopping at the grid's own edge.
  for (let pass = 0; pass < 4; pass++) {
    const grown: number[] = []
    for (let r = 1; r < height - 1; r++) {
      for (let i = 1; i < width - 1; i++) {
        const k = r * width + i
        if (water[k]) continue
        let level = 0
        for (const n of [k - 1, k + 1, k - width, k + width]) if (water[n] > level) level = water[n]
        if (level && level > ground[k]) grown.push(k, level)
      }
    }
    for (let q = 0; q < grown.length; q += 2) water[grown[q]] = grown[q + 1]
    if (!grown.length) break
  }

  // Roads, densified so each point carries the height Life Sim drives on there (bridge decks included).
  const roadData: number[] = []
  let roadCount = 0
  for (const road of land.doc.roads) {
    const p = road.p
    if (p.length < 4) continue
    const pts: number[] = []
    for (let k = 0; k + 1 < p.length; k += 2) {
      const ax = p[k], az = p[k + 1]
      if (k + 3 < p.length) {
        const bx = p[k + 2], bz = p[k + 3]
        const steps = Math.max(1, Math.ceil(Math.hypot(bx - ax, bz - az) / ROAD_STEP))
        for (let s = 0; s < steps; s++) {
          const x = ax + ((bx - ax) * s) / steps, z = az + ((bz - az) * s) / steps
          pts.push(x, land.heightAt(x, z), -z)
        }
      } else {
        pts.push(ax, land.heightAt(ax, az), -az)
      }
    }
    roadData.push(road.k, road.w, pts.length / 3, ...pts)
    roadCount++
  }
  const roads = alloc.f32(roadData.length)
  roads.set(roadData)

  // Buildings: kind, floor, lowest ground, eave, seed, roof colour, footprint ring, roof rectangles.
  const buildingData: number[] = []
  let buildingCount = 0
  for (const b of land.doc.buildings) {
    if (b.x || b.p.length < 6 || !b.r.length) continue
    const kind = Math.max(0, BUILDING_KINDS.indexOf(b.k))
    const [rr, rg, rb] = hexColor(b.rc, [0.33, 0.32, 0.31])
    buildingData.push(kind, b.f, b.l, b.h, b.s & 0xffffff, rr, rg, rb, b.p.length / 2)
    for (let k = 0; k + 1 < b.p.length; k += 2) buildingData.push(b.p[k], -b.p[k + 1])
    const rects = roofRects(b)
    buildingData.push(rects.length / RECT_FLOATS, ...rects)
    buildingCount++
  }
  const buildings = alloc.f32(buildingData.length)
  buildings.set(buildingData)

  // Trees inside the crop, off pavement, walls and water.
  const units = f.treeUnits ?? 10
  const cropX0 = f.x0 + i0 * f.cell, cropX1 = f.x0 + i1 * f.cell
  const cropZ0 = f.z0 + k0 * f.cell, cropZ1 = f.z0 + k1 * f.cell
  const keep: number[] = []
  for (let t = 0; t < g.treeX.length; t++) {
    const x = f.x0 + g.treeX[t] / units
    const z = f.z0 + g.treeZ[t] / units
    if (x < cropX0 || x > cropX1 || z < cropZ0 || z > cropZ1) continue
    if (land.clearAt(x, z) < TRUNK_CLEAR || land.depthAt(x, z) > 0) continue
    keep.push(x, -z, g.treeH[t] / 4, g.treeS[t] >> 6)
  }
  const trees = alloc.f32(keep.length)
  trees.set(keep)

  const header = new Uint32Array(HEADER_WORDS)
  const hf = new Float32Array(header.buffer)
  header[0] = MONTELLO_PACK_MAGIC
  header[1] = MONTELLO_PACK_VERSION
  header[2] = width
  header[3] = height
  hf[4] = f.x0 + i0 * f.cell // town x of grid column 0
  hf[5] = -(f.z0 + k1 * f.cell) // town z of grid row 0
  hf[6] = f.cell
  header[7] = roadCount
  header[8] = roads.length
  header[9] = buildingCount
  header[10] = buildings.length
  header[11] = trees.length / TREE_FLOATS
  hf[12] = options.spawn.x
  hf[13] = land.heightAt(options.spawn.x, -options.spawn.z)
  hf[14] = options.spawn.z
  hf[15] = options.spawn.yaw
  return { header, ground, water, surface, roads, buildings, trees }
}

/**
 * One file holding every section (native tools and tests read it with `readMontelloFile`): 'FLMC', then each section
 * in the order of `MontelloPack` as a byte length and its bytes, padded to four.
 */
export function serializePack(pack: MontelloPack): Uint8Array {
  const parts = [pack.header, pack.ground, pack.water, pack.surface, pack.roads, pack.buildings, pack.trees].map((a) => new Uint8Array(a.buffer, a.byteOffset, a.byteLength))
  const size = 4 + parts.reduce((n, p) => n + 4 + ((p.byteLength + 3) & ~3), 0)
  const out = new Uint8Array(size)
  const view = new DataView(out.buffer)
  view.setUint32(0, 0x434d4c46, true) // 'FLMC'
  let at = 4
  for (const p of parts) {
    view.setUint32(at, p.byteLength, true)
    out.set(p, at + 4)
    at += 4 + ((p.byteLength + 3) & ~3)
  }
  return out
}
