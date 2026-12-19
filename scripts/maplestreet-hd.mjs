#!/usr/bin/env node
/**
 * Builds Fox Plains HD, the C++20 / WebGPU renderer in modules-src/maplestreet/native, and its texture sets.
 * The wasm build and the baked KTX2 textures are committed; a stamp records source and output hashes.
 *
 *   pnpm maplestreet:hd              build the wasm into modules-src/maplestreet/wasm/ (needs emsdk EMSCRIPTEN_VERSION, CMake, Ninja)
 *   pnpm maplestreet:hd --debug      unoptimised build with assertions (not for committing)
 *   pnpm maplestreet:hd --textures   bake the tiling texture sets into public/modules/maplestreet/hd/textures/ (host C++ compiler)
 *   pnpm maplestreet:hd --test       build the engine unit tests with Emscripten and run them in Node
 *   node scripts/maplestreet-hd.mjs --check   fail when the committed wasm or texture sets are stale or missing (CI, pnpm test)
 *
 * EMSDK points at the emsdk folder; without it the script looks for an emsdk folder beside the repository.
 * The C++ dependencies (cgltf, meshoptimizer, Draco, Basis Universal) are fetched by CMake at pinned tags; set
 * FOXPLAINS_DEPS to a folder holding cgltf/, meshoptimizer/, draco/ and basis_universal/ checkouts to build offline.
 */
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const EMSCRIPTEN_VERSION = '7.0.1'
const MAX_WASM_BYTES = 6 * 1024 * 1024
const MAX_TEXTURE_BYTES = 3 * 1024 * 1024

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const moduleDir = join(root, 'modules-src/maplestreet')
const nativeDir = join(moduleDir, 'native')
const outDir = join(moduleDir, 'wasm')
const stampPath = join(outDir, 'foxplains.wasm.json')
const outputs = ['foxplains.mjs', 'foxplains.wasm']
const buildRoot = join(root, '.foxplains-build')
const textureDir = join(root, 'public/modules/maplestreet/hd/textures')
/** Texture layers, in the order of Materials.h TexLayer. */
const LAYERS = ['asphalt', 'concrete', 'grass', 'dirt', 'rock', 'brick', 'siding', 'shingle', 'stucco', 'wood', 'bark', 'leaves']
const textureNames = LAYERS.flatMap((name) => [`${name}-albedo.ktx2`, `${name}-detail.ktx2`])

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? listFiles(path) : [path]
  })
}

function normalizedText(path) {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
}

/** Hash of everything that goes into the wasm (the tests and the texture tools don't). */
function sourceHash() {
  const hash = createHash('sha256')
  hash.update(`emscripten ${EMSCRIPTEN_VERSION}\n`)
  const skipped = new Set(['tests', 'tools'])
  for (const path of listFiles(nativeDir).filter((path) => !relative(nativeDir, path).split(sep).some((part) => skipped.has(part))).sort()) {
    hash.update(relative(nativeDir, path).split(sep).join('/'))
    hash.update('\0')
    hash.update(/\.(png|ktx2|fpw|bin)$/.test(path) ? readFileSync(path) : normalizedText(path))
    hash.update('\0')
  }
  return hash.digest('hex')
}

function outputHash(name) {
  const path = join(outDir, name)
  const hash = createHash('sha256')
  hash.update(name.endsWith('.wasm') ? readFileSync(path) : normalizedText(path))
  return hash.digest('hex')
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

function check() {
  const rerun = 'Run pnpm maplestreet:hd and commit the result.'
  if (!existsSync(stampPath)) fail(`modules-src/maplestreet/wasm/foxplains.wasm.json is missing. ${rerun}`)
  const stamp = JSON.parse(readFileSync(stampPath, 'utf8'))
  if (stamp.debug) fail(`The committed Fox Plains HD wasm is a --debug build. ${rerun}`)
  if (stamp.source !== sourceHash()) fail(`modules-src/maplestreet/wasm is out of date with modules-src/maplestreet/native. ${rerun}`)
  for (const name of outputs) {
    if (!existsSync(join(outDir, name))) fail(`modules-src/maplestreet/wasm/${name} is missing. ${rerun}`)
    if (stamp.outputs?.[name] !== outputHash(name)) fail(`modules-src/maplestreet/wasm/${name} does not match its stamp. ${rerun}`)
  }
  const bytes = statSync(join(outDir, 'foxplains.wasm')).size
  if (bytes > MAX_WASM_BYTES) fail(`foxplains.wasm is ${bytes} bytes, over the ${MAX_WASM_BYTES}-byte limit.`)
  let textureBytes = 0
  for (const name of textureNames) {
    const path = join(textureDir, name)
    if (!existsSync(path)) fail(`public/modules/maplestreet/hd/textures/${name} is missing. Run pnpm maplestreet:hd --textures and commit the result.`)
    const head = readFileSync(path).subarray(0, 12)
    if (head.toString('latin1') !== '\u00abKTX 20\u00bb\r\n\u001a\n') fail(`public/modules/maplestreet/hd/textures/${name} is not a KTX2 file.`)
    textureBytes += statSync(path).size
  }
  if (textureBytes > MAX_TEXTURE_BYTES) fail(`The Fox Plains HD texture sets total ${textureBytes} bytes, over the ${MAX_TEXTURE_BYTES}-byte limit.`)
  console.log(`foxplains.wasm is current (${(bytes / 1024).toFixed(0)} KB); ${textureNames.length} texture files (${(textureBytes / 1024).toFixed(0)} KB)`)
}

function findEmsdk() {
  const candidates = [process.env.EMSDK, join(root, '..', 'emsdk')].filter(Boolean)
  const found = candidates.find((dir) => existsSync(join(dir, 'upstream', 'emscripten', 'emscripten-version.txt')))
  if (!found) fail(`Emscripten SDK not found. Install emsdk, run "emsdk install ${EMSCRIPTEN_VERSION}" and "emsdk activate ${EMSCRIPTEN_VERSION}", and set EMSDK.`)
  const version = readFileSync(join(found, 'upstream', 'emscripten', 'emscripten-version.txt'), 'utf8').trim().replace(/"/g, '')
  if (version !== EMSCRIPTEN_VERSION) fail(`emsdk at ${found} has Emscripten ${version}; Fox Plains HD is pinned to ${EMSCRIPTEN_VERSION}. Run "emsdk install ${EMSCRIPTEN_VERSION}" and "emsdk activate ${EMSCRIPTEN_VERSION}".`)
  return found
}

function userScriptsDir() {
  try {
    return execFileSync('python', ['-c', "import sysconfig,os;print(sysconfig.get_path('scripts', os.name + '_user'))"], { encoding: 'utf8' }).trim()
  } catch {
    return null
  }
}

function findTool(name, envName) {
  if (process.env[envName]) return process.env[envName]
  const exe = process.platform === 'win32' ? `${name}.exe` : name
  const probe = spawnSync(exe, ['--version'], { stdio: 'ignore' })
  if (probe.status === 0) return exe
  const scripts = userScriptsDir()
  if (scripts && existsSync(join(scripts, exe))) return join(scripts, exe)
  fail(`${name} not found. Install it (pip install --user cmake ninja) or set ${envName}.`)
}

function run(command, args, env, cwd = nativeDir) {
  const result = spawnSync(command, args, { cwd, env, stdio: 'inherit' })
  if (result.status !== 0) fail(`${[command, ...args].join(' ')} failed.`)
}

/** -D flags that point FetchContent at local checkouts when FOXPLAINS_DEPS is set. */
function depsArgs() {
  const deps = process.env.FOXPLAINS_DEPS
  if (!deps) return []
  return [['CGLTF', 'cgltf'], ['MESHOPTIMIZER', 'meshoptimizer'], ['DRACO', 'draco'], ['BASISU', 'basis_universal']].map(([key, dir]) => `-DFETCHCONTENT_SOURCE_DIR_${key}=${join(deps, dir)}`)
}

function toolchainEnv(withEmscripten) {
  const cmake = findTool('cmake', 'CMAKE')
  const ninja = findTool('ninja', 'NINJA')
  const env = { ...process.env, PATH: [dirname(ninja), process.env.PATH].join(process.platform === 'win32' ? ';' : ':') }
  if (withEmscripten) {
    const emsdk = findEmsdk()
    env.EMSDK = emsdk
    env.EM_CONFIG = join(emsdk, '.emscripten')
    env.PATH = [join(emsdk, 'upstream', 'emscripten'), env.PATH].join(process.platform === 'win32' ? ';' : ':')
  }
  return { cmake, ninja, env }
}

function test() {
  const { cmake, ninja, env } = toolchainEnv(true)
  run(cmake, ['--preset', 'web-tests', `-DCMAKE_MAKE_PROGRAM=${ninja}`, ...depsArgs()], env)
  run(cmake, ['--build', '--preset', 'web-tests'], env)
  const result = spawnSync(process.execPath, [join(buildRoot, 'web-tests', 'foxplains_tests.cjs')], { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) fail('Fox Plains HD engine tests failed.')
}

function build(debug) {
  const { cmake, ninja, env } = toolchainEnv(true)
  const preset = debug ? 'web-debug' : 'web-release'
  run(cmake, ['--preset', preset, `-DCMAKE_MAKE_PROGRAM=${ninja}`, ...depsArgs()], env)
  run(cmake, ['--build', '--preset', preset], env)
  mkdirSync(outDir, { recursive: true })
  for (const name of outputs) copyFileSync(join(buildRoot, preset, name), join(outDir, name))
  const bytes = statSync(join(outDir, 'foxplains.wasm')).size
  if (bytes > MAX_WASM_BYTES) fail(`foxplains.wasm is ${bytes} bytes, over the ${MAX_WASM_BYTES}-byte limit.`)
  const stamp = {
    emscripten: EMSCRIPTEN_VERSION,
    source: sourceHash(),
    outputs: Object.fromEntries(outputs.map((name) => [name, outputHash(name)])),
    wasmBytes: bytes,
    ...(debug ? { debug: true } : {}),
  }
  writeFileSync(stampPath, `${JSON.stringify(stamp, null, 2)}\n`)
  console.log(`Built foxplains.wasm (${(bytes / 1024).toFixed(0)} KB)${debug ? ' [debug]' : ''}`)
}

/**
 * Bakes the tiling texture sets: fp_texgen draws each layer as PNGs, basisu encodes albedo as ETC1S (sRGB, small) and
 * detail (normal, roughness, occlusion) as UASTC at 256 px (linear; ETC1S would smear the normals), both with mips.
 */
function textures() {
  const { cmake, ninja, env } = toolchainEnv(false)
  run(cmake, ['--preset', 'native-tools', `-DCMAKE_MAKE_PROGRAM=${ninja}`, ...depsArgs()], env)
  run(cmake, ['--build', '--preset', 'native-tools'], env)
  const toolsDir = join(buildRoot, 'native-tools')
  const exe = process.platform === 'win32' ? '.exe' : ''
  const basisu = [join(toolsDir, 'basisu', `basisu${exe}`), ...listFiles(toolsDir).filter((path) => path.endsWith(`${sep}basisu${exe}`))]
    .concat(process.env.FOXPLAINS_DEPS ? [join(process.env.FOXPLAINS_DEPS, 'basis_universal', 'bin', `basisu${exe}`)] : [])
    .find((path) => existsSync(path))
    ?? fail('The basisu tool was not built.')
  const work = mkdtempSync(join(tmpdir(), 'foxplains-tex-'))
  try {
    run(join(toolsDir, `fp_texgen${exe}`), [work], env, root)
    mkdirSync(textureDir, { recursive: true })
    for (const name of LAYERS) {
      run(basisu, ['-ktx2', '-mipmap', '-etc1s', '-q', '160', '-output_path', textureDir, join(work, `${name}-albedo.png`)], env, root)
      run(basisu, ['-ktx2', '-mipmap', '-uastc', '-linear', '-mip_linear', '-resample', '256', '256', '-output_path', textureDir, join(work, `${name}-detail.png`)], env, root)
    }
  } finally {
    rmSync(work, { recursive: true, force: true })
  }
  console.log(`Baked ${textureNames.length} texture files into public/modules/maplestreet/hd/textures/`)
}

if (process.argv.includes('--check')) check()
else if (process.argv.includes('--test')) test()
else if (process.argv.includes('--textures')) textures()
else build(process.argv.includes('--debug'))
