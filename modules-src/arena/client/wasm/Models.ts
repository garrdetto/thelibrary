import { MeshoptDecoder } from 'meshoptimizer/decoder'
import type { ArenaExports, GlBridge } from './Bridge'

interface GltfAccessor { bufferView?: number; byteOffset?: number; componentType: number; count: number; type: string; normalized?: boolean }
interface GltfBufferView { buffer: number; byteOffset?: number; byteLength: number; byteStride?: number; extensions?: { EXT_meshopt_compression?: { buffer: number; byteOffset?: number; byteLength: number; byteStride: number; count: number; mode: 'ATTRIBUTES' | 'TRIANGLES' | 'INDICES'; filter?: 'NONE' | 'OCTAHEDRAL' | 'QUATERNION' | 'EXPONENTIAL' } } }
interface GltfTextureRef { index: number }
interface GltfMaterial {
  doubleSided?: boolean
  pbrMetallicRoughness?: { baseColorFactor?: number[]; baseColorTexture?: GltfTextureRef; metallicRoughnessTexture?: GltfTextureRef; metallicFactor?: number; roughnessFactor?: number }
  normalTexture?: GltfTextureRef
  emissiveFactor?: number[]
}
interface GltfPrimitive { attributes: Record<string, number>; indices?: number; material?: number; mode?: number }
interface GltfNode { name?: string; mesh?: number; children?: number[]; translation?: number[]; rotation?: number[]; scale?: number[]; matrix?: number[] }
interface Gltf {
  accessors: GltfAccessor[]
  bufferViews: GltfBufferView[]
  materials?: GltfMaterial[]
  meshes: { primitives: GltfPrimitive[] }[]
  nodes: GltfNode[]
  scenes: { nodes: number[] }[]
  scene?: number
  textures?: { sampler?: number; source?: number; extensions?: { EXT_texture_webp?: { source: number } } }[]
  images?: { bufferView?: number; mimeType?: string }[]
  samplers?: { magFilter?: number; minFilter?: number; wrapS?: number; wrapT?: number }[]
}

const COMPONENTS: Record<string, number> = { SCALAR: 1, VEC2: 2, VEC3: 3, VEC4: 4, MAT4: 16 }
const BYTES: Record<number, number> = { 5120: 1, 5121: 1, 5122: 2, 5123: 2, 5125: 4, 5126: 4 }

function parseGlb(buffer: ArrayBuffer): { json: Gltf; bin: Uint8Array } {
  const view = new DataView(buffer)
  if (view.getUint32(0, true) !== 0x46546c67) throw new Error('Not a GLB file')
  let offset = 12
  let json: Gltf | null = null
  let bin = new Uint8Array(0)
  while (offset < buffer.byteLength) {
    const length = view.getUint32(offset, true)
    const type = view.getUint32(offset + 4, true)
    const data = new Uint8Array(buffer, offset + 8, length)
    if (type === 0x4e4f534a) json = JSON.parse(new TextDecoder().decode(data)) as Gltf
    else if (type === 0x004e4942) bin = data
    offset += 8 + length
  }
  if (!json) throw new Error('GLB has no JSON chunk')
  return { json, bin }
}

async function decodeViews(json: Gltf, bin: Uint8Array): Promise<Uint8Array[]> {
  await MeshoptDecoder.ready
  return json.bufferViews.map(view => {
    const meshopt = view.extensions?.EXT_meshopt_compression
    if (meshopt) {
      const target = new Uint8Array(meshopt.count * meshopt.byteStride)
      const source = bin.subarray(meshopt.byteOffset ?? 0, (meshopt.byteOffset ?? 0) + meshopt.byteLength)
      MeshoptDecoder.decodeGltfBuffer(target, meshopt.count, meshopt.byteStride, source, meshopt.mode, meshopt.filter ?? 'NONE')
      return target
    }
    const start = view.byteOffset ?? 0
    return bin.subarray(start, start + view.byteLength)
  })
}

function readAccessor(json: Gltf, views: Uint8Array[], index: number): Float32Array {
  const accessor = json.accessors[index]
  const components = COMPONENTS[accessor.type]
  const out = new Float32Array(accessor.count * components)
  if (accessor.bufferView === undefined) return out
  const viewInfo = json.bufferViews[accessor.bufferView]
  const bytes = views[accessor.bufferView]
  const size = BYTES[accessor.componentType]
  const stride = viewInfo.extensions?.EXT_meshopt_compression?.byteStride ?? viewInfo.byteStride ?? size * components
  const data = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  const base = accessor.byteOffset ?? 0
  const normalized = accessor.normalized === true
  for (let i = 0; i < accessor.count; i++) {
    for (let c = 0; c < components; c++) {
      const at = base + i * stride + c * size
      let value: number
      switch (accessor.componentType) {
        case 5120: value = data.getInt8(at); if (normalized) value = Math.max(value / 127, -1); break
        case 5121: value = data.getUint8(at); if (normalized) value /= 255; break
        case 5122: value = data.getInt16(at, true); if (normalized) value = Math.max(value / 32767, -1); break
        case 5123: value = data.getUint16(at, true); if (normalized) value /= 65535; break
        case 5125: value = data.getUint32(at, true); break
        default: value = data.getFloat32(at, true)
      }
      out[i * components + c] = value
    }
  }
  return out
}

export class ModelLoader {
  private readonly textureCache = new Map<string, number>()

  constructor(private readonly exports: ArenaExports, private readonly bridge: GlBridge) {}

  private copyIn(data: ArrayBufferView): number {
    const bytes = new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
    const pointer = this.exports.arena_alloc(bytes.byteLength)
    this.bridge.view().bytes.set(bytes, pointer)
    return pointer
  }

  private async texture(json: Gltf, views: Uint8Array[], textureIndex: number, srgb: boolean, key: string): Promise<number> {
    const cacheKey = `${key}:${textureIndex}:${srgb ? 's' : 'l'}`
    const cached = this.textureCache.get(cacheKey)
    if (cached !== undefined) return cached
    const texture = json.textures?.[textureIndex]
    const source = texture?.extensions?.EXT_texture_webp?.source ?? texture?.source
    const image = source === undefined ? undefined : json.images?.[source]
    if (!image || image.bufferView === undefined) return 0
    const blob = new Blob([views[image.bufferView].slice()], { type: image.mimeType ?? 'image/png' })
    const bitmap = await createImageBitmap(blob, { imageOrientation: 'none', premultiplyAlpha: 'none', colorSpaceConversion: 'none' })
    const gl = this.bridge.gl
    const sampler = texture?.sampler === undefined ? undefined : json.samplers?.[texture.sampler]
    const nearest = sampler?.magFilter === gl.NEAREST && (sampler?.minFilter === gl.NEAREST || sampler?.minFilter === undefined)
    const levels = nearest ? 1 : Math.floor(Math.log2(Math.max(bitmap.width, bitmap.height))) + 1
    const handle = gl.createTexture()
    gl.bindTexture(gl.TEXTURE_2D, handle)
    gl.texStorage2D(gl.TEXTURE_2D, levels, srgb ? gl.SRGB8_ALPHA8 : gl.RGBA8, bitmap.width, bitmap.height)
    gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false)
    gl.pixelStorei(gl.UNPACK_COLORSPACE_CONVERSION_WEBGL, gl.NONE)
    gl.texSubImage2D(gl.TEXTURE_2D, 0, 0, 0, gl.RGBA, gl.UNSIGNED_BYTE, bitmap)
    bitmap.close()
    if (levels > 1) gl.generateMipmap(gl.TEXTURE_2D)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, nearest ? gl.NEAREST : gl.LINEAR_MIPMAP_LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, nearest ? gl.NEAREST : gl.LINEAR)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, sampler?.wrapS ?? gl.REPEAT)
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, sampler?.wrapT ?? gl.REPEAT)
    const anisotropy = gl.getExtension('EXT_texture_filter_anisotropic')
    if (anisotropy && !nearest) gl.texParameterf(gl.TEXTURE_2D, anisotropy.TEXTURE_MAX_ANISOTROPY_EXT, 8)
    gl.bindTexture(gl.TEXTURE_2D, null)
    const id = this.bridge.register(handle)
    this.textureCache.set(cacheKey, id)
    return id
  }

  async load(slot: number, url: string): Promise<void> {
    const response = await fetch(url)
    if (!response.ok) throw new Error(`Could not load ${url} (${response.status})`)
    const { json, bin } = parseGlb(await response.arrayBuffer())
    const views = await decodeViews(json, bin)
    const exports = this.exports

    const materials: number[] = []
    for (const material of json.materials ?? []) {
      const pbr = material.pbrMetallicRoughness ?? {}
      const albedo = pbr.baseColorTexture ? await this.texture(json, views, pbr.baseColorTexture.index, true, url) : 0
      const normal = material.normalTexture ? await this.texture(json, views, material.normalTexture.index, false, url) : 0
      const orm = pbr.metallicRoughnessTexture ? await this.texture(json, views, pbr.metallicRoughnessTexture.index, false, url) : 0
      const color = pbr.baseColorFactor ?? [1, 1, 1, 1]
      materials.push(exports.material_model(albedo, normal, orm, color[0], color[1], color[2], pbr.roughnessFactor ?? 1, pbr.metallicFactor ?? 1, material.doubleSided ? 1 : 0, 0))
    }
    if (!materials.length) materials.push(exports.material_model(0, 0, 0, 0.6, 0.6, 0.6, 0.6, 0, 1, 0))

    const meshCache = new Map<number, { mesh: number; material: number }[]>()
    const uploadMesh = (index: number) => {
      const hit = meshCache.get(index)
      if (hit) return hit
      const list: { mesh: number; material: number }[] = []
      for (const primitive of json.meshes[index].primitives) {
        if ((primitive.mode ?? 4) !== 4 || primitive.attributes.POSITION === undefined) continue
        const positions = readAccessor(json, views, primitive.attributes.POSITION)
        const normals = primitive.attributes.NORMAL !== undefined ? readAccessor(json, views, primitive.attributes.NORMAL) : null
        const uvs = primitive.attributes.TEXCOORD_0 !== undefined ? readAccessor(json, views, primitive.attributes.TEXCOORD_0) : null
        const count = positions.length / 3
        const vertices = new Float32Array(count * 12)
        for (let i = 0; i < count; i++) {
          const o = i * 12
          vertices[o] = positions[i * 3]
          vertices[o + 1] = positions[i * 3 + 1]
          vertices[o + 2] = positions[i * 3 + 2]
          if (normals) {
            const nx = normals[i * 3], ny = normals[i * 3 + 1], nz = normals[i * 3 + 2]
            const length = Math.hypot(nx, ny, nz) || 1
            vertices[o + 3] = nx / length
            vertices[o + 4] = ny / length
            vertices[o + 5] = nz / length
          } else {
            vertices[o + 4] = 1
          }
          if (uvs) {
            vertices[o + 6] = uvs[i * 2]
            vertices[o + 7] = uvs[i * 2 + 1]
          }
        }
        const indices = primitive.indices !== undefined ? Uint32Array.from(readAccessor(json, views, primitive.indices)) : Uint32Array.from({ length: count }, (_, i) => i)
        const vertexPointer = this.copyIn(vertices)
        const indexPointer = this.copyIn(indices)
        const mesh = exports.mesh_upload(vertexPointer, count, indexPointer, indices.length, 1)
        exports.arena_free(vertexPointer)
        exports.arena_free(indexPointer)
        list.push({ mesh, material: materials[primitive.material ?? 0] ?? materials[0] })
      }
      meshCache.set(index, list)
      return list
    }

    exports.model_reset(slot)
    const trsPointer = exports.arena_alloc(40)
    const namePointer = exports.arena_alloc(128)
    const encoder = new TextEncoder()
    const visit = (nodeIndex: number, parent: number) => {
      const node = json.nodes[nodeIndex]
      const trs = new Float32Array([...(node.translation ?? [0, 0, 0]), ...(node.rotation ?? [0, 0, 0, 1]), ...(node.scale ?? [1, 1, 1])])
      const memory = this.bridge.view()
      new Float32Array(memory.buffer, trsPointer, 10).set(trs)
      const name = encoder.encode((node.name ?? '').slice(0, 120))
      memory.bytes.set(name, namePointer)
      const index = exports.model_node(slot, parent, trsPointer, namePointer, name.length)
      if (node.mesh !== undefined) for (const part of uploadMesh(node.mesh)) exports.model_prim(slot, index, part.mesh, part.material)
      for (const child of node.children ?? []) visit(child, index)
    }
    for (const root of json.scenes[json.scene ?? 0].nodes) visit(root, -1)
    exports.arena_free(trsPointer)
    exports.arena_free(namePointer)
    exports.model_finish(slot)
  }
}
