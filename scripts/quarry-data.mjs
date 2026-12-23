// Quarry Works' engine data (public/modules/quarry/data, about 1 GiB) is too large for the Workers static-asset
// upload, so it is served from the FILES KV namespace instead (src/server/quarry-data.ts) and left out of the
// upload by public/.assetsignore. Values are keyed by content hash, so an unchanged file is never uploaded twice.
//
//   node scripts/quarry-data.mjs --check     the manifest matches every file (no network; run by pnpm test)
//   node scripts/quarry-data.mjs --upload    hash the files, upload the missing ones to KV, rewrite the manifest
//   node scripts/quarry-data.mjs --local     copy the files into the local KV that `pnpm preview` uses
//
// --upload needs CLOUDFLARE_API_TOKEN (Workers KV Storage: Edit) and reads the account id from CLOUDFLARE_ACCOUNT_ID.
// Run it, then commit src/server/quarry-data-manifest.json, whenever public/modules/quarry/data changes.
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { join, relative, resolve, sep } from 'node:path'

const root = resolve(import.meta.dirname, '..')
const dataDir = join(root, 'public/modules/quarry/data')
const manifestPath = join(root, 'src/server/quarry-data-manifest.json')
export const KEY_PREFIX = 'quarry-data/'

function walk(dir) {
  return readdirSync(dir).sort().flatMap((name) => {
    const path = join(dir, name)
    return statSync(path).isDirectory() ? walk(path) : [path]
  })
}

function scan() {
  const files = {}
  for (const path of walk(dataDir)) {
    const bytes = readFileSync(path)
    files[relative(dataDir, path).split(sep).join('/')] = { sha: createHash('sha256').update(bytes).digest('hex'), size: bytes.length }
  }
  return files
}

function readManifest() {
  try { return JSON.parse(readFileSync(manifestPath, 'utf8')) } catch { return null }
}

function check() {
  const manifest = readManifest()
  if (!manifest) fail('src/server/quarry-data-manifest.json is missing; run node scripts/quarry-data.mjs --upload')
  const files = scan()
  const problems = []
  for (const [path, file] of Object.entries(files)) {
    const entry = manifest.files[path]
    if (!entry) problems.push(`${path} is not in the manifest`)
    else if (entry.sha !== file.sha || entry.size !== file.size) problems.push(`${path} changed since the last upload`)
  }
  for (const path of Object.keys(manifest.files)) if (!files[path]) problems.push(`${path} is in the manifest but not on disk`)
  if (problems.length) fail(`Quarry data is out of step with KV:\n  ${problems.join('\n  ')}\nRun node scripts/quarry-data.mjs --upload and commit the manifest.`)
  console.log(`quarry data: ${Object.keys(files).length} files match the manifest`)
}

function namespaceId() {
  const config = readFileSync(join(root, 'wrangler.jsonc'), 'utf8')
  const match = config.match(/"binding":\s*"FILES",\s*"id":\s*"([0-9a-f]{32})"/)
  if (!match) fail('no FILES KV namespace in wrangler.jsonc')
  return match[1]
}

async function upload() {
  const token = process.env.CLOUDFLARE_API_TOKEN
  const account = process.env.CLOUDFLARE_ACCOUNT_ID
  if (!token || !account) fail('--upload needs CLOUDFLARE_API_TOKEN and CLOUDFLARE_ACCOUNT_ID')
  const base = `https://api.cloudflare.com/client/v4/accounts/${account}/storage/kv/namespaces/${namespaceId()}`
  const headers = { Authorization: `Bearer ${token}` }
  const existing = new Set()
  let cursor = ''
  do {
    const res = await fetch(`${base}/keys?prefix=${KEY_PREFIX}&limit=1000${cursor ? `&cursor=${cursor}` : ''}`, { headers })
    const body = await res.json()
    if (!body.success) fail(`listing KV keys failed: ${JSON.stringify(body.errors)}`)
    for (const key of body.result) existing.add(key.name)
    cursor = body.result_info?.cursor || ''
  } while (cursor)

  const files = scan()
  const todo = [...new Map(Object.entries(files).map(([path, f]) => [f.sha, path])).entries()].filter(([sha]) => !existing.has(KEY_PREFIX + sha))
  console.log(`quarry data: ${Object.keys(files).length} files, ${todo.length} to upload`)
  let done = 0
  async function put([sha, path]) {
    for (let attempt = 1; ; attempt += 1) {
      const res = await fetch(`${base}/values/${KEY_PREFIX}${sha}`, { method: 'PUT', headers, body: readFileSync(join(dataDir, path)) })
      if (res.ok) break
      if (attempt === 5) fail(`uploading ${path} failed: ${res.status} ${await res.text()}`)
      await new Promise((resolve) => setTimeout(resolve, attempt * 2000))
    }
    done += 1
    console.log(`  ${done}/${todo.length} ${path}`)
  }
  const queue = [...todo]
  await Promise.all(Array.from({ length: 4 }, async () => { while (queue.length) await put(queue.shift()) }))
  writeFileSync(manifestPath, `${JSON.stringify({ prefix: KEY_PREFIX, files }, null, 1)}\n`)
  console.log('wrote src/server/quarry-data-manifest.json')
}

function seedLocal() {
  check()
  const manifest = readManifest()
  const seen = new Set()
  for (const [path, file] of Object.entries(manifest.files)) {
    if (seen.has(file.sha)) continue
    seen.add(file.sha)
    const run = spawnSync('npx', ['wrangler', 'kv', 'key', 'put', '--binding', 'FILES', '--local', '--preview', 'false', `${KEY_PREFIX}${file.sha}`, '--path', join(dataDir, path)], { cwd: root, stdio: ['ignore', 'ignore', 'pipe'], encoding: 'utf8' })
    if (run.status !== 0) fail(`seeding ${path} failed:\n${run.stderr}`)
  }
  console.log(`quarry data: ${seen.size} values in the local KV`)
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

if (process.argv.includes('--upload')) await upload()
else if (process.argv.includes('--local')) seedLocal()
else if (process.argv.includes('--check')) check()
else fail('usage: node scripts/quarry-data.mjs --check | --upload | --local')
