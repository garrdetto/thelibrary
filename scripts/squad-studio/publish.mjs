// Puts Silly Squad Studio (the browser studio on the owner's PC) on the site, in the private FILES KV namespace.
//   node scripts/squad-studio/publish.mjs "<Studio WebGPU folder>"            prepare the web copy and list what is new
//   node scripts/squad-studio/publish.mjs "<Studio WebGPU folder>" --upload   ...and upload it (wrangler signed in with KV write)
//   --preview   use the preview namespace
//   --prune     afterwards, delete stored studio files this version no longer uses
// The studio folder is only read. Models get lighter textures in a copy under <folder>/out/web; nothing else is changed.
// Each file is stored by its content hash, so an upload sends only what changed; the manifest goes last and switches the page over.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.glb': 'model/gltf-binary', '.wav': 'audio/wav', '.mp3': 'audio/mpeg', '.mp4': 'video/mp4', '.png': 'image/png', '.jpg': 'image/jpeg', '.svg': 'image/svg+xml' }
const LIMIT = 25 * 1024 * 1024, BATCH = 24 * 1024 * 1024, RECIPE = 'webp-1'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const sha = data => createHash('sha256').update(data).digest('hex')
const walk = folder => existsSync(folder) ? readdirSync(folder, { withFileTypes: true }).flatMap(entry => entry.isDirectory() ? walk(join(folder, entry.name)) : [join(folder, entry.name)]) : []

/**
 * The files the page needs: its code, the models named in the library, and the episodes listed in the studio's web.json
 * ({"episodes": ["catch-me"], "files": []}) with the recordings they use. Unfinished episodes, tests, films and spare models stay home.
 */
export function studioFiles(studio) {
  const library = JSON.parse(readFileSync(join(studio, 'assets/library.json'), 'utf8'))
  const models = [...Object.values(library.characters), ...Object.values(library.environments)].map(item => item.url).filter(Boolean)
  const chosen = JSON.parse(readFileSync(join(studio, 'web.json'), 'utf8')), episodes = chosen.episodes.map(name => `episodes/${name}.json`)
  const recordings = episodes.flatMap(name => readFileSync(join(studio, name), 'utf8').match(/assets\/audio\/[^"\\]+/g) ?? [])
  const all = [join(studio, 'index.html'), join(studio, 'assets/library.json'), ...['src', 'vendor'].flatMap(folder => walk(join(studio, folder))), ...[...episodes, ...recordings, ...(chosen.files ?? []), ...models].map(name => join(studio, name))]
  return [...new Set(all.map(file => relative(studio, file).replaceAll('\\', '/')))].filter(name => TYPES[extname(name).toLowerCase()]).sort()
}

/** The same model with WebP textures: colours at high quality, normal maps nearly lossless. Shapes, bones and face shapes are kept as they are. */
async function lighter(data) {
  const [{ NodeIO }, { ALL_EXTENSIONS, EXTTextureWebP }, { default: sharp }] = await Promise.all([import('@gltf-transform/core'), import('@gltf-transform/extensions'), import('sharp')])
  const io = new NodeIO().registerExtensions(ALL_EXTENSIONS), document = await io.readBinary(new Uint8Array(data))
  await Promise.all(document.getRoot().listTextures().map(async texture => {
    const image = texture.getImage(); if (!image) return
    const uses = document.getGraph().listParentEdges(texture).filter(edge => edge.getParent().propertyType !== 'Root').map(edge => edge.getName()), colour = uses.length > 0 && uses.every(use => /color|emissive|diffuse/i.test(use))
    const small = await sharp(image).webp(colour ? { quality: 93, alphaQuality: 100, smartSubsample: true, effort: 5 } : { nearLossless: true, quality: 70, effort: 5 }).toBuffer()
    if (small.length < image.length) texture.setImage(new Uint8Array(small)).setMimeType('image/webp')
  }))
  if (document.getRoot().listTextures().some(texture => texture.getMimeType() === 'image/webp')) document.createExtension(EXTTextureWebP).setRequired(true)
  return Buffer.from(await io.writeBinary(document))
}

function wrangler(args) {
  const run = spawnSync(process.execPath, [join(root, 'node_modules/wrangler/bin/wrangler.js'), ...args], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 })
  if (run.status !== 0) throw new Error(`wrangler ${args.slice(0, 3).join(' ')} failed: ${(run.stderr || run.stdout).slice(-600)}`)
  return run.stdout
}

async function main() {
  const [folder, ...flags] = process.argv.slice(2)
  if (!folder || !existsSync(join(folder, 'assets/library.json'))) throw new Error('Give the studio folder (the one with index.html and assets/library.json).')
  const studio = resolve(folder), web = join(studio, 'out/web'), manifest = { version: 1, builtAt: new Date().toISOString(), files: {} }, blobs = new Map()
  const prepared = await Promise.all(studioFiles(studio).map(async name => {
    const source = readFileSync(join(studio, name)); if (extname(name) !== '.glb') return [name, source]
    const copy = join(web, name), stamp = `${copy}.from`, mark = `${RECIPE} ${sha(source)}`
    if (!(existsSync(copy) && existsSync(stamp) && readFileSync(stamp, 'utf8') === mark)) { mkdirSync(dirname(copy), { recursive: true }); writeFileSync(copy, await lighter(source)); writeFileSync(stamp, mark) }
    return [name, readFileSync(copy)]
  }))
  let before = 0, after = 0
  for (const [name, data] of prepared) {
    const packed = gzipSync(data, { level: 9 }), gzip = packed.length < data.length * .95, stored = gzip ? packed : data
    if (stored.length > LIMIT) throw new Error(`${name} is ${(stored.length / 1e6).toFixed(1)} MB; the storage takes up to 25 MiB a file.`)
    const id = sha(stored); manifest.files[name] = { sha: id, type: TYPES[extname(name).toLowerCase()], size: data.length, ...(gzip ? { gzip: true } : {}) }; blobs.set(id, stored)
    before += statSync(join(studio, name)).size; after += stored.length
    if (stored.length > 1e6) console.log(`${(statSync(join(studio, name)).size / 1e6).toFixed(1).padStart(6)} MB -> ${(stored.length / 1e6).toFixed(1).padStart(5)} MB  ${name}`)
  }
  console.log(`${prepared.length} files, ${(before / 1e6).toFixed(0)} MB here, ${(after / 1e6).toFixed(0)} MB to load on the site`)
  if (!flags.includes('--upload')) return

  const config = readFileSync(join(root, 'wrangler.jsonc'), 'utf8'), ids = [...config.matchAll(/"binding": "FILES", "id": "([0-9a-f]{32})"/g)].map(match => match[1])
  const target = [`--namespace-id=${ids[flags.includes('--preview') ? 1 : 0]}`, '--remote'], have = new Set(JSON.parse(wrangler(['kv', 'key', 'list', ...target, '--prefix=squad-studio/file/'])).map(item => item.name))
  const wanted = [...blobs].filter(([id]) => !have.has(`squad-studio/file/${id}`)), batches = []
  for (const item of wanted) { const last = batches.at(-1); if (last && last.size + item[1].length < BATCH) { last.items.push(item); last.size += item[1].length } else batches.push({ items: [item], size: item[1].length }) }
  const send = (items, label) => { const file = join(web, `upload-${process.pid}.json`); mkdirSync(web, { recursive: true }); writeFileSync(file, JSON.stringify(items)); try { wrangler(['kv', 'bulk', 'put', file, ...target]) } finally { rmSync(file, { force: true }) } console.log(label) }
  batches.forEach((batch, index) => send(batch.items.map(([id, data]) => ({ key: `squad-studio/file/${id}`, value: data.toString('base64'), base64: true })), `Uploaded part ${index + 1} of ${batches.length} (${(batch.size / 1e6).toFixed(1)} MB)`))
  send([{ key: 'squad-studio/manifest', value: JSON.stringify(manifest) }], `The site now has this version: ${wanted.length} new files, ${blobs.size - wanted.length} already there`)
  const old = flags.includes('--prune') ? [...have].filter(name => name.startsWith('squad-studio/file/') && !blobs.has(name.slice('squad-studio/file/'.length))) : []
  if (old.length) { const file = join(web, `delete-${process.pid}.json`); writeFileSync(file, JSON.stringify(old)); try { wrangler(['kv', 'bulk', 'delete', file, ...target, '--force']) } finally { rmSync(file, { force: true }) } console.log(`Removed ${old.length} files no longer used`) }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main()
