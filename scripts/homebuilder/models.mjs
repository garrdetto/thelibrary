// Furniture and decor for Home Builder: CC0 Poly Haven models conditioned for the engine. Each model becomes one mesh file
// (every primitive baked into the model's frame in metres, grouped into one part per material, pivot placed by how the item
// mounts) and, per texture tier, one albedo/detail AVIF pair per part in the same layout the material sets use:
// albedo.avif is sRGB colour with opacity in alpha, detail.avif is DirectX normal X/Y, roughness and ambient occlusion.
//
// Mesh file (little-endian): u32 magic 'HBM1', u32 part count, f32 bounds min[3], f32 bounds max[3], then a u32 vertex count
// and u32 index count per part, then per part its vertices (position 3, normal 3, uv 2 as f32) followed by its u32 indices.
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { NodeIO } from '@gltf-transform/core'
import { MeshoptSimplifier } from 'meshoptimizer'
import sharp from 'sharp'

export const MESH_MAGIC = 0x314d4248
const DEFAULT_MAX_TRIANGLES = 60000
const TIER_NAMES = { 1024: '1k', 2048: '2k', 4096: '4k' }
const SOLID_SIZE = 64

function tierName(size) {
  const name = TIER_NAMES[size]
  if (!name) throw new Error(`no Poly Haven model tier for ${size}`)
  return name
}

async function downloadModel(model, size, helpers) {
  const files = await helpers.fetchJson(`https://api.polyhaven.com/files/${model.id}`)
  const entry = files.gltf?.[tierName(size)]?.gltf
  if (!entry) helpers.fail(`${model.id} has no ${tierName(size)} glTF`)
  const folder = `polyhaven/models/${model.id}/${tierName(size)}`
  const gltfPath = await helpers.download(entry.url, `${folder}/${entry.url.split('/').pop()}`, entry.md5)
  for (const [path, include] of Object.entries(entry.include ?? {})) {
    await helpers.download(include.url, `${folder}/${path}`, include.md5)
  }
  return gltfPath
}

function multiply(m, x, y, z, w) {
  return [m[0] * x + m[4] * y + m[8] * z + m[12] * w, m[1] * x + m[5] * y + m[9] * z + m[13] * w, m[2] * x + m[6] * y + m[10] * z + m[14] * w]
}

/** The inverse transpose of a matrix's upper 3×3, column-major, for normals. */
function normalMatrix(m) {
  const [a, b, c, d, e, f, g, h, i] = [m[0], m[1], m[2], m[4], m[5], m[6], m[8], m[9], m[10]]
  const det = a * (e * i - f * h) - d * (b * i - c * h) + g * (b * f - c * e)
  const k = 1 / (det || 1)
  return [
    (e * i - f * h) * k, (g * f - d * i) * k, (d * h - g * e) * k, 0,
    (h * c - b * i) * k, (a * i - g * c) * k, (g * b - a * h) * k, 0,
    (b * f - e * c) * k, (d * c - a * f) * k, (a * e - d * b) * k, 0,
    0, 0, 0, 1,
  ]
}

function materialInfo(material, json, index) {
  const raw = json.materials?.[index] ?? {}
  const pbr = raw.pbrMetallicRoughness ?? {}
  const image = (texture) => (texture ? json.images?.[json.textures?.[texture.index]?.source]?.uri : undefined)
  return {
    name: material?.getName() ?? `material ${index}`,
    alphaMode: raw.alphaMode ?? 'OPAQUE',
    alphaCutoff: raw.alphaCutoff ?? 0.5,
    baseColorFactor: pbr.baseColorFactor ?? [1, 1, 1, 1],
    metallicFactor: pbr.metallicFactor ?? 1,
    roughnessFactor: pbr.roughnessFactor ?? 1,
    baseColor: image(pbr.baseColorTexture),
    metallicRoughness: image(pbr.metallicRoughnessTexture),
    normal: image(raw.normalTexture),
    occlusion: image(raw.occlusionTexture),
  }
}

/** How a material's colour texture is laid on the UVs (KHR_texture_transform). */
function uvTransform(material) {
  const texture = material?.pbrMetallicRoughness?.baseColorTexture ?? material?.normalTexture
  const transform = texture?.extensions?.KHR_texture_transform
  if (!transform) return (u, v) => [u, v]
  const [ox, oy] = transform.offset ?? [0, 0]
  const [sx, sy] = transform.scale ?? [1, 1]
  const [c, s] = [Math.cos(transform.rotation ?? 0), Math.sin(transform.rotation ?? 0)]
  return (u, v) => [c * u * sx + s * v * sy + ox, -s * u * sx + c * v * sy + oy]
}

/** A small repeatable stream of numbers from 0 to 1. */
function randomStream(seed) {
  let state = seed >>> 0
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0
    return state / 4294967296
  }
}

/**
 * Where each picked node stands: as authored, or (for a `patch` of small plants) many turned copies of the file's variants
 * spread evenly over a disc, each standing on the ground at its own spot.
 */
function placeNodes(nodes, patch) {
  if (!patch) return nodes.map((node) => ({ node, world: node.getWorldMatrix() }))
  const random = randomStream(patch.seed)
  const golden = Math.PI * (3 - Math.sqrt(5))
  return Array.from({ length: patch.count }, (_, i) => {
    const node = nodes[i % nodes.length]
    const world = [...node.getWorldMatrix()]
    const reach = patch.radius * Math.sqrt((i + 0.5) / patch.count)
    const angle = i * golden + random() * 0.5
    const turn = random() * Math.PI * 2
    const scale = 0.85 + random() * 0.35
    const [c, s] = [Math.cos(turn) * scale, Math.sin(turn) * scale]
    for (let column = 0; column < 3; column += 1) {
      const [x, y, z] = [world[column * 4], world[column * 4 + 1], world[column * 4 + 2]]
      world[column * 4] = c * x + s * z
      world[column * 4 + 1] = scale * y
      world[column * 4 + 2] = -s * x + c * z
    }
    world[12] = Math.cos(angle) * reach
    world[14] = Math.sin(angle) * reach
    return { node, world }
  })
}

/**
 * Thins a plant's foliage to a share of its triangles: whole leaves (islands of connected triangles) are dropped and the rest
 * grow about their own middles, so the crown keeps its cover and outline.
 */
function thinLeaves(part, ratio) {
  const count = part.vertices.length / 8
  const parent = new Uint32Array(count).map((_, i) => i)
  const find = (i) => {
    let at = i
    while (parent[at] !== at) {
      parent[at] = parent[parent[at]]
      at = parent[at]
    }
    return at
  }
  const byPosition = new Map()
  for (let i = 0; i < count; i += 1) {
    const key = `${part.vertices[i * 8]},${part.vertices[i * 8 + 1]},${part.vertices[i * 8 + 2]}`
    const first = byPosition.get(key)
    if (first === undefined) byPosition.set(key, i)
    else parent[find(i)] = find(first)
  }
  for (let i = 0; i < part.indices.length; i += 3) {
    const a = find(part.indices[i])
    parent[find(part.indices[i + 1])] = a
    parent[find(part.indices[i + 2])] = a
  }
  const islands = new Map()
  for (let i = 0; i < part.indices.length; i += 3) {
    const id = find(part.indices[i])
    if (!islands.has(id)) islands.set(id, [])
    islands.get(id).push(i)
  }
  const list = [...islands.values()]
  if (list.length < 40) return null
  const random = randomStream(17)
  const grow = Math.min(Math.sqrt(1 / ratio), 2.4)
  const vertices = []
  const indices = []
  for (const triangles of list) {
    if (random() > ratio) continue
    const mapped = new Map()
    const centre = [0, 0, 0]
    for (const t of triangles) for (let k = 0; k < 3; k += 1) {
      const v = part.indices[t + k]
      if (!mapped.has(v)) {
        mapped.set(v, mapped.size)
        for (let c = 0; c < 3; c += 1) centre[c] += part.vertices[v * 8 + c]
      }
    }
    const base = vertices.length / 8
    for (const v of mapped.keys()) {
      for (let c = 0; c < 3; c += 1) {
        const middle = centre[c] / mapped.size
        vertices.push(middle + (part.vertices[v * 8 + c] - middle) * grow)
      }
      for (let c = 3; c < 8; c += 1) vertices.push(part.vertices[v * 8 + c])
    }
    for (const t of triangles) for (let k = 0; k < 3; k += 1) indices.push(base + mapped.get(part.indices[t + k]))
  }
  return { ...part, vertices, indices }
}

/** Shares a plant's triangle budget: wood keeps up to a third of it, and the leaves are thinned into what is left. */
async function thinPlant(parts, limit) {
  const size = (list) => list.reduce((sum, part) => sum + part.indices.length / 3, 0)
  const leafy = (part) => /lea[fv]|twig|needle/i.test(part.info.name)
  const wood = parts.filter((part) => !leafy(part))
  const woodRatio = Math.min(1, (limit * 0.33) / Math.max(size(wood), 1))
  const slim = new Map()
  for (const part of wood) slim.set(part, woodRatio < 1 ? compact(await simplify(part, woodRatio, 0.2)) : part)
  const leaves = parts.filter(leafy)
  const leafRatio = Math.min(1, (limit - size([...slim.values()])) / Math.max(size(leaves), 1))
  for (const part of leaves) slim.set(part, leafRatio < 1 ? thinLeaves(part, leafRatio) ?? compact(await simplify(part, leafRatio, 0.2)) : part)
  return parts.map((part) => slim.get(part))
}

/** Drops the vertices no triangle uses. */
function compact(part) {
  const mapped = new Map()
  const vertices = []
  const indices = []
  for (const v of part.indices) {
    if (!mapped.has(v)) {
      mapped.set(v, mapped.size)
      for (let k = 0; k < 8; k += 1) vertices.push(part.vertices[v * 8 + k])
    }
    indices.push(mapped.get(v))
  }
  return { ...part, vertices, indices }
}

/** Resizes a model so its height is `height` metres. */
function resizeParts(parts, height) {
  if (!height) return
  let lo = Infinity
  let hi = -Infinity
  for (const part of parts) for (let i = 1; i < part.vertices.length; i += 8) {
    lo = Math.min(lo, part.vertices[i])
    hi = Math.max(hi, part.vertices[i])
  }
  const scale = height / Math.max(hi - lo, 1e-6)
  for (const part of parts) for (let i = 0; i < part.vertices.length; i += 8) for (let k = 0; k < 3; k += 1) part.vertices[i + k] *= scale
}

/** Every triangle of the model in the glTF scene's frame, grouped by material. */
async function readGeometry(path, model) {
  const json = JSON.parse(readFileSync(path, 'utf8'))
  // Texture transforms are applied to the UVs below, so the reader need not know the extension.
  const plain = { ...json, extensionsRequired: (json.extensionsRequired ?? []).filter((name) => name !== 'KHR_texture_transform'), images: undefined, textures: undefined, materials: (json.materials ?? []).map(({ name }) => ({ name })) }
  const resources = Object.fromEntries((json.buffers ?? []).map((buffer) => [buffer.uri, new Uint8Array(readFileSync(join(dirname(path), decodeURIComponent(buffer.uri))))]))
  const document = await new NodeIO().readJSON({ json: plain, resources })
  const root = document.getRoot()
  const materials = root.listMaterials()
  const groups = new Map()
  const placements = placeNodes(root.listNodes().filter((node) => node.getMesh() && (!model.pick || model.pick.includes(node.getName()))), model.patch)
  if (model.pick && placements.length !== model.pick.length) throw new Error(`${model.id} lacks one of ${model.pick.join(', ')}`)
  for (const { node, world } of placements) {
    const mesh = node.getMesh()
    const normals = normalMatrix(world)
    for (const primitive of mesh.listPrimitives()) {
      if (primitive.getMode() !== 4) continue
      const position = primitive.getAttribute('POSITION')
      const normal = primitive.getAttribute('NORMAL')
      const uv = primitive.getAttribute('TEXCOORD_0')
      if (!position) continue
      const material = primitive.getMaterial()
      const index = material ? materials.indexOf(material) : -1
      if (!groups.has(index)) groups.set(index, { material: index, vertices: [], indices: [] })
      const group = groups.get(index)
      const uvOf = uvTransform(json.materials?.[index])
      const base = group.vertices.length / 8
      const count = position.getCount()
      const p = [0, 0, 0]
      const n = [0, 0, 1]
      const t = [0, 0]
      for (let i = 0; i < count; i += 1) {
        position.getElement(i, p)
        if (normal) normal.getElement(i, n)
        if (uv) uv.getElement(i, t)
        const wp = multiply(world, p[0], p[1], p[2], 1)
        const wn = multiply(normals, n[0], n[1], n[2], 0)
        const length = Math.hypot(...wn) || 1
        group.vertices.push(wp[0], wp[1], wp[2], wn[0] / length, wn[1] / length, wn[2] / length, ...uvOf(t[0], t[1]))
      }
      const indices = primitive.getIndices()
      const flip = (world[0] * (world[5] * world[10] - world[6] * world[9]) - world[4] * (world[1] * world[10] - world[2] * world[9]) +
        world[8] * (world[1] * world[6] - world[2] * world[5])) < 0
      const list = indices ? Array.from(indices.getArray()) : Array.from({ length: count }, (_, i) => i)
      for (let i = 0; i + 2 < list.length; i += 3) {
        if (flip) group.indices.push(base + list[i], base + list[i + 2], base + list[i + 1])
        else group.indices.push(base + list[i], base + list[i + 1], base + list[i + 2])
      }
    }
  }
  return { json, materials: [...groups.values()].sort((a, b) => a.material - b.material).map((group) => ({ ...group, info: materialInfo(materials[group.material], json, group.material) })) }
}

async function simplify(part, ratio, error = 0.02) {
  await MeshoptSimplifier.ready
  const positions = new Float32Array(part.vertices.length / 8 * 3)
  for (let i = 0; i < positions.length / 3; i += 1) {
    positions[i * 3] = part.vertices[i * 8]
    positions[i * 3 + 1] = part.vertices[i * 8 + 1]
    positions[i * 3 + 2] = part.vertices[i * 8 + 2]
  }
  const target = Math.max(3, Math.floor((part.indices.length * ratio) / 3) * 3)
  const [indices] = MeshoptSimplifier.simplify(new Uint32Array(part.indices), positions, 3, target, error, error > 0.02 ? [] : ['LockBorder'])
  return { ...part, indices: Array.from(indices) }
}

/** Turns a model about the vertical axis by a multiple of 90° (sources' `turn`, degrees counter-clockwise from above), so its front faces +z. */
function turnParts(parts, degrees) {
  const steps = ((Math.round((degrees ?? 0) / 90) % 4) + 4) % 4
  if (!steps) return
  const c = [1, 0, -1, 0][steps]
  const s = [0, 1, 0, -1][steps]
  for (const part of parts) {
    for (let i = 0; i < part.vertices.length; i += 8) {
      for (const at of [i, i + 3]) {
        const x = part.vertices[at]
        const z = part.vertices[at + 2]
        part.vertices[at] = c * x + s * z
        part.vertices[at + 2] = -s * x + c * z
      }
    }
  }
}

/** Moves the pivot to where the item meets its mount: floor items stand on y = 0 centred in x and z; wall items hang with their back
 * on z = 0 (front toward +z) centred in x; ceiling items hang centred in x and z with their top at their height. */
function placePivot(parts, mount) {
  const lo = [Infinity, Infinity, Infinity]
  const hi = [-Infinity, -Infinity, -Infinity]
  for (const part of parts) {
    for (let i = 0; i < part.vertices.length; i += 8) {
      for (let k = 0; k < 3; k += 1) {
        lo[k] = Math.min(lo[k], part.vertices[i + k])
        hi[k] = Math.max(hi[k], part.vertices[i + k])
      }
    }
  }
  const shift = [-(lo[0] + hi[0]) / 2, -lo[1], mount === 'wall' ? -lo[2] : -(lo[2] + hi[2]) / 2]
  for (const part of parts) {
    for (let i = 0; i < part.vertices.length; i += 8) for (let k = 0; k < 3; k += 1) part.vertices[i + k] += shift[k]
  }
  return { min: lo.map((v, k) => v + shift[k]), max: hi.map((v, k) => v + shift[k]) }
}

function packMesh(parts, bounds) {
  const header = 8 + 24 + parts.length * 8
  const bytes = parts.reduce((sum, part) => sum + part.vertices.length * 4 + part.indices.length * 4, header)
  const buffer = Buffer.alloc(bytes)
  buffer.writeUInt32LE(MESH_MAGIC, 0)
  buffer.writeUInt32LE(parts.length, 4)
  ;[...bounds.min, ...bounds.max].forEach((value, i) => buffer.writeFloatLE(value, 8 + i * 4))
  let offset = 32
  for (const part of parts) {
    buffer.writeUInt32LE(part.vertices.length / 8, offset)
    buffer.writeUInt32LE(part.indices.length, offset + 4)
    offset += 8
  }
  for (const part of parts) {
    for (const value of part.vertices) {
      buffer.writeFloatLE(value, offset)
      offset += 4
    }
    for (const value of part.indices) {
      buffer.writeUInt32LE(value, offset)
      offset += 4
    }
  }
  return buffer
}

async function readImage(path, size) {
  const { data } = await sharp(path).resize(size, size, { fit: 'fill', kernel: 'lanczos3' }).ensureAlpha().toColourspace('srgb').raw()
    .toBuffer({ resolveWithObject: true })
  return data
}

async function packTextures(info, folder, size, cutout) {
  const pixels = size * size
  const albedo = Buffer.alloc(pixels * 4)
  const detail = Buffer.alloc(pixels * 4)
  const factor = info.baseColorFactor
  const base = info.baseColor ? await readImage(join(folder, info.baseColor), size) : null
  const normal = info.normal ? await readImage(join(folder, info.normal), size) : null
  const mr = info.metallicRoughness ? await readImage(join(folder, info.metallicRoughness), size) : null
  const occlusion = info.occlusion ? (info.occlusion === info.metallicRoughness ? mr : await readImage(join(folder, info.occlusion), size)) : null
  let metal = 0
  for (let i = 0; i < pixels; i += 1) {
    const o = i * 4
    for (let c = 0; c < 3; c += 1) albedo[o + c] = Math.round((base ? base[o + c] : 255) * factor[c])
    const alpha = (base ? base[o + 3] / 255 : 1) * factor[3]
    albedo[o + 3] = cutout ? Math.round(alpha * 255) : 255
    detail[o] = normal ? normal[o] : 128
    detail[o + 1] = normal ? 255 - normal[o + 1] : 128
    detail[o + 2] = Math.round(Math.min(255, (mr ? mr[o + 1] : 255) * info.roughnessFactor))
    detail[o + 3] = occlusion ? occlusion[o] : 255
    metal += (mr ? mr[o + 2] / 255 : 1) * info.metallicFactor
  }
  return { albedo, detail, metallic: metal / pixels }
}

/** Builds one model: downloads every tier, writes the mesh and the textures, and returns its manifest entry. */
export async function buildModel(model, tiers, outDir, helpers) {
  console.log(`model ${model.key} (polyhaven ${model.id})`)
  const paths = {}
  for (const size of tiers) paths[size] = await downloadModel(model, model.download ?? size, helpers)
  const geometry = await readGeometry(paths[tiers[0]], model)
  const kept = geometry.materials.filter((part) => {
    const drop = part.info.alphaMode === 'BLEND' && /glass/i.test(part.info.name)
    if (drop) console.log(`  dropped ${part.info.name} (blended glass)`)
    return !drop
  })
  let parts = kept
  const triangles = parts.reduce((sum, part) => sum + part.indices.length / 3, 0)
  const limit = model.maxTriangles ?? DEFAULT_MAX_TRIANGLES
  if (triangles > limit) parts = model.thin ? await thinPlant(parts, limit) : (await Promise.all(parts.map((part) => simplify(part, limit / triangles, model.patch ? 0.2 : 0.02)))).map(compact)
  resizeParts(parts, model.size)
  turnParts(parts, model.turn)
  const bounds = placePivot(parts, model.mount)
  const meshPath = join(outDir, 'models', model.key, 'mesh.bin')
  mkdirSync(dirname(meshPath), { recursive: true })
  writeFileSync(meshPath, packMesh(parts, bounds))
  const finalTriangles = parts.reduce((sum, part) => sum + part.indices.length / 3, 0)
  const info = await helpers.fetchJson(`https://api.polyhaven.com/info/${model.id}`)
  const entry = {
    key: model.key,
    label: model.label,
    category: model.category,
    mount: model.mount,
    source: model.id,
    authors: Object.keys(info.authors ?? {}),
    size: bounds.max.map((v, k) => Number((v - bounds.min[k]).toFixed(4))),
    triangles: finalTriangles,
    mesh: relative(outDir, meshPath).split(sep).join('/'),
    parts: [],
  }
  for (const [index, part] of parts.entries()) {
    const cutout = part.info.alphaMode !== 'OPAQUE'
    const out = { name: part.info.name, cutout, surface: 'matte', metallic: 0, tiers: {} }
    for (const size of tiers) {
      const folder = dirname(paths[size])
      const tierInfo = materialInfo(null, JSON.parse(readFileSync(paths[size], 'utf8')), part.material)
      const solid = !tierInfo.baseColor && !tierInfo.normal && !tierInfo.metallicRoughness
      const textureSize = solid ? SOLID_SIZE : size
      const packed = await packTextures({ ...tierInfo, name: part.info.name }, folder, textureSize, cutout)
      if (size === tiers[0]) {
        out.metallic = Number(packed.metallic.toFixed(3))
        out.surface = packed.metallic > 0.5 ? 'glossy' : 'matte'
      }
      const albedoPath = join(outDir, 'models', model.key, String(size), `${index}-albedo.avif`)
      const detailPath = join(outDir, 'models', model.key, String(size), `${index}-detail.avif`)
      await helpers.writeAvif(packed.albedo, textureSize, textureSize, albedoPath, 74)
      await helpers.writeAvif(packed.detail, textureSize, textureSize, detailPath, 80)
      out.tiers[size] = { albedo: relative(outDir, albedoPath).split(sep).join('/'), detail: relative(outDir, detailPath).split(sep).join('/') }
    }
    entry.parts.push(out)
  }
  console.log(`  ${entry.size.join(' × ')} m, ${finalTriangles} triangles${finalTriangles < triangles ? ` (from ${triangles})` : ''}, ${parts.length} parts`)
  return entry
}

const MOUNTS = { floor: 'Floor', wall: 'Wall', ceiling: 'Ceiling' }
const SURFACES = { matte: 'Matte', glossy: 'Glossy', clear: 'Clear' }

/** The engine's catalog table, generated from the client manifest so the C++ and the page agree on every model and part. */
export function catalogSource(models) {
  const f = (v) => {
    const text = String(Number(v.toFixed(4)))
    return `${text.includes('.') ? text : `${text}.0`}f`
  }
  const lines = [
    '// Generated by scripts/homebuilder-assets.mjs from modules-src/homebuilder/shared/assets.json; do not edit.',
    '// clang-format off',
    'constexpr ModelInfo kModels[] = {',
  ]
  let first = 0
  for (const model of models) {
    lines.push(`  {"${model.key}", ModelMount::${MOUNTS[model.mount]}, {${model.size.map(f).join(', ')}}, ${first}, ${model.parts.length}},`)
    first += model.parts.length
  }
  lines.push('};', 'constexpr ModelPart kModelParts[] = {')
  for (const model of models) {
    model.parts.forEach((part, index) => {
      lines.push(`  {"${model.key}/${index}", SurfaceClass::${SURFACES[part.surface]}, ${f(part.metallic)}, ${part.cutout}},`)
    })
  }
  lines.push('};', '// clang-format on', '')
  return lines.join('\n')
}

export function modelFiles(models) {
  return models.flatMap((model) => [model.mesh, ...model.parts.flatMap((part) => Object.values(part.tiers).flatMap((tier) => [tier.albedo, tier.detail]))])
}

