#!/usr/bin/env node
/**
 * Builds Home Builder's C++ engine (modules-src/homebuilder/native) to WebAssembly with Emscripten and writes the
 * committed output in modules-src/homebuilder/wasm/ with a stamp of source and output hashes.
 *
 *   pnpm homebuilder:wasm            build (needs emsdk with EMSCRIPTEN_VERSION active, CMake and Ninja)
 *   pnpm homebuilder:wasm --debug    unoptimised build with assertions (not for committing)
 *   node scripts/homebuilder-wasm.mjs --check   fail when the committed wasm is stale or altered (CI, pnpm test)
 *   pnpm homebuilder:test            build the engine unit tests (native/tests, doctest) with Emscripten and run them in Node
 *
 * EMSDK points at the emsdk folder; without it the script looks for an emsdk folder beside the repository.
 * CMake and Ninja come from PATH, CMAKE / NINJA, or Python's user scripts folder (pip install --user cmake ninja).
 */
import { createHash } from 'node:crypto'
import { execFileSync, spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync, readdirSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

const EMSCRIPTEN_VERSION = '7.0.1'
const MAX_WASM_BYTES = 12 * 1024 * 1024

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const moduleDir = join(root, 'modules-src/homebuilder')
const nativeDir = join(moduleDir, 'native')
const outDir = join(moduleDir, 'wasm')
const stampPath = join(outDir, 'homebuilder.wasm.json')
const outputs = ['homebuilder.mjs', 'homebuilder.wasm']

function listFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? listFiles(path) : [path]
  })
}

function normalizedText(path) {
  return readFileSync(path, 'utf8').replace(/\r\n/g, '\n')
}

function sourceHash() {
  const hash = createHash('sha256')
  hash.update(`emscripten ${EMSCRIPTEN_VERSION}\n`)
  for (const path of listFiles(nativeDir).filter((path) => !relative(nativeDir, path).split(sep).includes('tests')).sort()) {
    hash.update(relative(nativeDir, path).split(sep).join('/'))
    hash.update('\0')
    hash.update(normalizedText(path))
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

function check() {
  if (!existsSync(stampPath)) fail('modules-src/homebuilder/wasm/homebuilder.wasm.json is missing. Run pnpm homebuilder:wasm and commit the result.')
  const stamp = JSON.parse(readFileSync(stampPath, 'utf8'))
  if (stamp.debug) fail('The committed Home Builder wasm is a --debug build. Run pnpm homebuilder:wasm and commit the result.')
  if (stamp.source !== sourceHash()) fail('modules-src/homebuilder/wasm is out of date with modules-src/homebuilder/native. Run pnpm homebuilder:wasm and commit the result.')
  for (const name of outputs) {
    if (!existsSync(join(outDir, name))) fail(`modules-src/homebuilder/wasm/${name} is missing. Run pnpm homebuilder:wasm and commit the result.`)
    if (stamp.outputs?.[name] !== outputHash(name)) fail(`modules-src/homebuilder/wasm/${name} does not match its stamp. Run pnpm homebuilder:wasm and commit the result.`)
  }
  const bytes = statSync(join(outDir, 'homebuilder.wasm')).size
  if (bytes > MAX_WASM_BYTES) fail(`homebuilder.wasm is ${bytes} bytes, over the ${MAX_WASM_BYTES}-byte limit.`)
  console.log(`homebuilder.wasm is current (${(bytes / 1024).toFixed(0)} KB)`)
}

function fail(message) {
  console.error(message)
  process.exit(1)
}

function findEmsdk() {
  const candidates = [process.env.EMSDK, join(root, '..', 'emsdk')].filter(Boolean)
  const found = candidates.find((dir) => existsSync(join(dir, 'upstream', 'emscripten', 'emscripten-version.txt')))
  if (!found) fail(`Emscripten SDK not found. Install emsdk, run "emsdk install ${EMSCRIPTEN_VERSION}" and "emsdk activate ${EMSCRIPTEN_VERSION}", and set EMSDK.`)
  const version = readFileSync(join(found, 'upstream', 'emscripten', 'emscripten-version.txt'), 'utf8').trim().replace(/"/g, '')
  if (version !== EMSCRIPTEN_VERSION) fail(`emsdk at ${found} has Emscripten ${version}; Home Builder is pinned to ${EMSCRIPTEN_VERSION}. Run "emsdk install ${EMSCRIPTEN_VERSION}" and "emsdk activate ${EMSCRIPTEN_VERSION}".`)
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

function run(command, args, env) {
  const result = spawnSync(command, args, { cwd: nativeDir, env, stdio: 'inherit' })
  if (result.status !== 0) fail(`${[command, ...args].join(' ')} failed.`)
}

function toolchainEnv() {
  const emsdk = findEmsdk()
  const cmake = findTool('cmake', 'CMAKE')
  const ninja = findTool('ninja', 'NINJA')
  const emscriptenDir = join(emsdk, 'upstream', 'emscripten')
  const env = {
    ...process.env,
    EMSDK: emsdk,
    EM_CONFIG: join(emsdk, '.emscripten'),
    PATH: [emscriptenDir, dirname(ninja), process.env.PATH].join(process.platform === 'win32' ? ';' : ':'),
  }
  return { cmake, ninja, env }
}

function test() {
  const { cmake, ninja, env } = toolchainEnv()
  run(cmake, ['--preset', 'web-tests', `-DCMAKE_MAKE_PROGRAM=${ninja}`], env)
  run(cmake, ['--build', '--preset', 'web-tests'], env)
  const result = spawnSync(process.execPath, [join(root, '.homebuilder-build', 'web-tests', 'homebuilder_tests.cjs')], { cwd: root, stdio: 'inherit' })
  if (result.status !== 0) fail('Home Builder engine tests failed.')
}

function build(debug) {
  const emsdk = findEmsdk()
  const cmake = findTool('cmake', 'CMAKE')
  const ninja = findTool('ninja', 'NINJA')
  const emscriptenDir = join(emsdk, 'upstream', 'emscripten')
  const env = {
    ...process.env,
    EMSDK: emsdk,
    EM_CONFIG: join(emsdk, '.emscripten'),
    PATH: [emscriptenDir, dirname(ninja), process.env.PATH].join(process.platform === 'win32' ? ';' : ':'),
  }
  const preset = debug ? 'web-debug' : 'web-release'
  run(cmake, ['--preset', preset, `-DCMAKE_MAKE_PROGRAM=${ninja}`], env)
  run(cmake, ['--build', '--preset', preset], env)
  const buildDir = join(root, '.homebuilder-build', preset)
  for (const name of outputs) copyFileSync(join(buildDir, name), join(outDir, name))
  const bytes = statSync(join(outDir, 'homebuilder.wasm')).size
  if (!debug && bytes > MAX_WASM_BYTES) fail(`homebuilder.wasm is ${bytes} bytes, over the ${MAX_WASM_BYTES}-byte limit.`)
  const stamp = {
    emscripten: EMSCRIPTEN_VERSION,
    source: sourceHash(),
    outputs: Object.fromEntries(outputs.map((name) => [name, outputHash(name)])),
    wasmBytes: bytes,
    ...(debug ? { debug: true } : {}),
  }
  writeFileSync(stampPath, `${JSON.stringify(stamp, null, 2)}\n`)
  console.log(`Built homebuilder.wasm (${(bytes / 1024).toFixed(0)} KB)${debug ? ' [debug]' : ''}`)
}

if (process.argv.includes('--check')) check()
else if (process.argv.includes('--test')) test()
else build(process.argv.includes('--debug'))
