#!/usr/bin/env node
/**
 * Finds and downloads realistic 3D models from free libraries into `assets-src/models/`, ready for `pnpm assets`.
 *
 *   pnpm models search <words>                                    search every library
 *   pnpm models get <library:id> <module>/<name> [--res 1k|2k|4k] [--force]
 *
 * Libraries: Poly Haven (`ph`, CC0), Smithsonian 3D (`si`, only items marked CC0) and Sketchfab (`sf`, CC0 and CC BY only;
 * searching is open, downloading needs SKETCHFAB_API_TOKEN). Every download is recorded with its author and license in
 * `assets-src/models/sources.json`.
 */
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'
import { NodeIO } from '@gltf-transform/core'
import { ALL_EXTENSIONS, KHRDracoMeshCompression } from '@gltf-transform/extensions'

const srcRoot = join(dirname(dirname(fileURLToPath(import.meta.url))), 'assets-src', 'models')
const sourcesFile = join(srcRoot, 'sources.json')
const HEADERS = { 'User-Agent': 'asset-fetch/1.0' }
const MAX_BYTES = 90 * 1024 * 1024
const SKETCHFAB_LICENSES = { 'CC Attribution': 'CC BY 4.0', 'CC0 Public Domain': 'CC0' }
const SMITHSONIAN = 'https://3d-api.si.edu'

async function request(url, headers = {}) {
  const response = await fetch(url, { headers: { ...HEADERS, ...headers }, signal: AbortSignal.timeout(180_000) })
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`)
  return response
}
const json = async (url, headers) => (await request(url, headers)).json()
const bytes = async (url) => new Uint8Array(await (await request(url)).arrayBuffer())

/** Keeps entries whose name, id, tags or categories contain every search word, best name matches first. */
export function matchPolyHaven(assets, query) {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const nameHits = (id, asset) => words.filter((word) => `${id} ${asset.name}`.toLowerCase().includes(word)).length
  return Object.entries(assets)
    .filter(([id, asset]) => {
      const text = [id, asset.name, ...(asset.tags ?? []), ...(asset.categories ?? [])].join(' ').toLowerCase()
      return words.every((word) => text.includes(word))
    })
    .sort(([a, assetA], [b, assetB]) => nameHits(b, assetB) - nameHits(a, assetA) || a.localeCompare(b))
}

/** True only when the Smithsonian document's own record marks the item CC0. */
export function isOpenAccess(document) {
  return (document.metas ?? []).some((meta) => {
    const entry = meta.collection?.edanEntry
    if (!entry) return false
    const record = typeof entry === 'string' ? JSON.parse(entry) : entry
    return record.content?.descriptiveNonRepeating?.metadata_usage?.access === 'CC0'
  })
}

export function parseTarget(target) {
  if (!/^[a-z0-9]+(\/[A-Za-z0-9_-]+)+$/.test(target ?? '')) throw new Error('The target must look like module/name, for example hood/bookshelf')
  return `${target}.glb`
}

const LIBRARIES = {
  ph: {
    name: 'Poly Haven',
    async search(query) {
      const assets = await json('https://api.polyhaven.com/assets?t=models')
      return matchPolyHaven(assets, query).slice(0, 12).map(([id, asset]) => ({ id, title: asset.name, triangles: asset.polycount, license: 'CC0' }))
    },
    async get(id, resolution) {
      const [info, files] = await Promise.all([json(`https://api.polyhaven.com/info/${id}`), json(`https://api.polyhaven.com/files/${id}`)])
      const gltf = files.gltf?.[resolution]?.gltf
      if (!gltf) throw new Error(`${id} has no ${resolution} glTF; it has ${Object.keys(files.gltf ?? {}).join(', ') || 'none'}`)
      checkSize(gltf.size + Object.values(gltf.include).reduce((sum, file) => sum + file.size, 0))
      const verified = async (file) => {
        const data = await bytes(file.url)
        if (createHash('md5').update(data).digest('hex') !== file.md5) throw new Error(`${file.url}: checksum mismatch`)
        return data
      }
      const resources = Object.fromEntries(await Promise.all(Object.entries(gltf.include).map(async ([path, file]) => [path, await verified(file)])))
      const parsed = JSON.parse(new TextDecoder().decode(await verified(gltf)))
      return {
        document: await (await reader()).readJSON({ json: parsed, resources }),
        credit: { title: info.name, author: Object.keys(info.authors ?? {}).join(', '), license: 'CC0', page: `https://polyhaven.com/a/${id}`, resolution },
      }
    },
  },
  si: {
    name: 'Smithsonian 3D',
    async search(query) {
      const { rows = [] } = await json(`${SMITHSONIAN}/api/v1.0/content/file/search?${new URLSearchParams({ q: query, file_type: 'glb', rows: '60' })}`)
      const titles = new Map(rows.map((row) => [row.content.model_url.replace('3d_package:', ''), row.title]))
      return [...titles].slice(0, 8).map(([id, title]) => ({ id, title, license: 'checked on download' }))
    },
    async get(id, resolution) {
      const page = `${SMITHSONIAN}/content/document/3d_package:${id}`
      const document = await json(`${page}/document.json`)
      if (!isOpenAccess(document)) throw new Error('The Smithsonian does not mark this item CC0, so it was not downloaded')
      const quality = { '1k': 'Low', '2k': 'Medium', '4k': 'High' }[resolution]
      const assets = (document.models ?? []).flatMap((model) => model.derivatives ?? [])
        .filter((derivative) => derivative.usage === 'Web3D' && derivative.quality === quality).map((derivative) => derivative.assets[0])
      if (assets.length !== 1) throw new Error(`Expected one ${quality} model file, found ${assets.length}`)
      checkSize(assets[0].byteSize ?? 0)
      const title = document.metas.map((meta) => meta.collection?.title ?? Object.values(meta.collection?.titles ?? {})[0]).find(Boolean) ?? id
      return {
        document: await (await reader()).readBinary(await bytes(`${page}/${encodeURI(assets[0].uri)}`)),
        credit: { title, author: 'Smithsonian Institution', license: 'CC0', page: `https://3d.si.edu/object/3d/3d_package:${id}`, resolution },
      }
    },
  },
  sf: {
    name: 'Sketchfab',
    async search(query) {
      const { results } = await json(`https://api.sketchfab.com/v3/search?${new URLSearchParams({ type: 'models', q: query, downloadable: 'true', count: '24' })}`)
      return results.filter((model) => SKETCHFAB_LICENSES[model.license?.label]).slice(0, 12).map((model) => ({
        id: model.uid, title: model.name, triangles: model.faceCount, license: SKETCHFAB_LICENSES[model.license.label], page: model.viewerUrl,
      }))
    },
    async get(id) {
      const token = process.env.SKETCHFAB_API_TOKEN
      if (!token) throw new Error('Sketchfab downloads need the SKETCHFAB_API_TOKEN environment variable')
      const model = await json(`https://api.sketchfab.com/v3/models/${id}`)
      const license = SKETCHFAB_LICENSES[model.license?.label]
      if (!license) throw new Error(`License "${model.license?.label ?? 'unknown'}" is not allowed; only CC0 and CC BY are`)
      const { glb } = await json(`https://api.sketchfab.com/v3/models/${id}/download`, { Authorization: `Token ${token}` })
      if (!glb) throw new Error('Sketchfab offers no GLB for this model')
      checkSize(glb.size)
      return {
        document: await (await reader()).readBinary(await bytes(glb.url)),
        credit: { title: model.name, author: model.user.displayName, license, page: model.viewerUrl },
      }
    },
  },
}

function checkSize(size) {
  if (size > MAX_BYTES) throw new Error(`That is ${(size / 1048576).toFixed(0)} MB, over the 90 MB limit; try a lower --res`)
}

async function reader() {
  const { default: draco3d } = await import('draco3d')
  return new NodeIO().registerExtensions(ALL_EXTENSIONS).registerDependencies({ 'draco3d.decoder': await draco3d.createDecoderModule() })
}

function describe(document) {
  const root = document.getRoot()
  const triangles = root.listMeshes().flatMap((mesh) => mesh.listPrimitives())
    .reduce((sum, primitive) => sum + (primitive.getIndices() ?? primitive.getAttribute('POSITION')).getCount() / 3, 0)
  const widest = Math.max(0, ...root.listTextures().map((texture) => texture.getSize()?.[0] ?? 0))
  return `${Math.round(triangles).toLocaleString('en-US')} triangles, ${root.listTextures().length} textures up to ${widest} px`
}

async function search(query) {
  if (!query) throw new Error('Say what to search for, for example: pnpm models search bookshelf')
  const results = await Promise.allSettled(Object.values(LIBRARIES).map((library) => library.search(query)))
  Object.entries(LIBRARIES).forEach(([key, library], index) => {
    const result = results[index]
    console.log(`\n${library.name}`)
    if (result.status === 'rejected') return console.log(`  unavailable: ${result.reason.message}`)
    if (!result.value.length) return console.log('  nothing found')
    for (const hit of result.value) {
      console.log(`  ${key}:${hit.id}  ${hit.title}  ${hit.triangles ? `${hit.triangles.toLocaleString('en-US')} triangles  ` : ''}${hit.license}${hit.page ? `  ${hit.page}` : ''}`)
    }
  })
  if (results.every((result) => result.status === 'rejected')) process.exitCode = 1
}

async function get(reference, target, { res, force }) {
  const [key, id] = (reference ?? '').split(':')
  if (!Object.hasOwn(LIBRARIES, key) || !/^[\w-]+$/.test(id ?? '')) throw new Error('Name the model as library:id, for example ph:wooden_bookshelf_worn')
  if (!['1k', '2k', '4k'].includes(res)) throw new Error('--res must be 1k, 2k or 4k')
  const file = parseTarget(target)
  const output = join(srcRoot, file)
  if (existsSync(output) && !force) throw new Error(`assets-src/models/${file} already exists; pass --force to replace it`)
  const { document, credit } = await LIBRARIES[key].get(id, res)
  for (const extension of document.getRoot().listExtensionsUsed()) if (extension instanceof KHRDracoMeshCompression) extension.dispose()
  const data = await (await reader()).writeBinary(document)
  checkSize(data.byteLength)
  const sources = existsSync(sourcesFile) ? JSON.parse(readFileSync(sourcesFile, 'utf8')) : {}
  sources[file] = { source: reference, ...credit }
  mkdirSync(dirname(output), { recursive: true })
  writeFileSync(output, data)
  writeFileSync(sourcesFile, `${JSON.stringify(Object.fromEntries(Object.entries(sources).sort(([a], [b]) => (a < b ? -1 : 1))), null, 2)}\n`)
  console.log(`assets-src/models/${file}: ${(data.byteLength / 1048576).toFixed(1)} MB, ${describe(document)}, ${credit.license}`)
  if (credit.license !== 'CC0') console.log(`Credit is required where the model appears: "${credit.title}" by ${credit.author} (${credit.license})`)
  console.log('Next: pnpm assets')
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const { values, positionals: [command, ...rest] } = parseArgs({ allowPositionals: true, options: { res: { type: 'string', default: '2k' }, force: { type: 'boolean', default: false } } })
    if (command === 'search') await search(rest.join(' '))
    else if (command === 'get') await get(rest[0], rest[1], values)
    else throw new Error('Use: pnpm models search <words>, or pnpm models get <library:id> <module>/<name>')
  } catch (error) {
    console.error(error.message)
    process.exitCode = 1
  }
}
