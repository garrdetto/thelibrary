import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const engineDir = join(root, 'modules-src/arena/engine')
const outDir = join(root, 'modules-src/arena/wasm')
const wasmPath = join(outDir, 'arena.wasm')
const stampPath = join(outDir, 'arena.wasm.json')

const COMPILE = ['--target=wasm32', '-O3', '-nostdlib', '-ffreestanding', '-fno-exceptions', '-fno-rtti', '-mbulk-memory', '-msimd128', '-std=c++20', '-Wall', '-Wextra', '-Wno-unused-parameter', '-Werror']
const LINK = ['--no-entry', '--export-dynamic', '--allow-undefined', '--export=__wasm_call_ctors', '--strip-debug', '-O2']

const sources = readdirSync(engineDir).filter(name => /\.(cpp|h)$/.test(name)).sort()

function sourceHash() {
  const hash = createHash('sha256')
  hash.update(JSON.stringify({ COMPILE, LINK }))
  for (const name of sources) {
    hash.update(name)
    hash.update(readFileSync(join(engineDir, name)))
  }
  return hash.digest('hex')
}

function tool(names) {
  for (const name of names) {
    try {
      execFileSync(name, ['--version'], { stdio: 'ignore' })
      return name
    } catch {}
  }
  throw new Error(`None of ${names.join(', ')} is installed`)
}

if (process.argv.includes('--check')) {
  const stamp = JSON.parse(readFileSync(stampPath, 'utf8'))
  const wasmHash = createHash('sha256').update(readFileSync(wasmPath)).digest('hex')
  if (stamp.source !== sourceHash()) {
    console.error('modules-src/arena/wasm/arena.wasm is out of date with modules-src/arena/engine. Run pnpm arena:wasm and commit the result.')
    process.exit(1)
  }
  if (stamp.wasm !== wasmHash) {
    console.error('modules-src/arena/wasm/arena.wasm does not match its stamp. Run pnpm arena:wasm and commit the result.')
    process.exit(1)
  }
  console.log('arena.wasm is current')
  process.exit(0)
}

const clang = tool(['clang++', 'clang++-18', 'clang++-19', 'clang++-17'])
const linker = tool(['wasm-ld', 'wasm-ld-18', 'wasm-ld-19', 'wasm-ld-17'])
const work = mkdtempSync(join(tmpdir(), 'arena-wasm-'))
try {
  const objects = []
  for (const name of sources.filter(file => file.endsWith('.cpp'))) {
    const object = join(work, name.replace(/\.cpp$/, '.o'))
    execFileSync(clang, [...COMPILE, '-c', join(engineDir, name), '-o', object], { stdio: 'inherit' })
    objects.push(object)
  }
  mkdirSync(outDir, { recursive: true })
  execFileSync(linker, [...LINK, '-o', wasmPath, ...objects], { stdio: 'inherit' })
} finally {
  rmSync(work, { recursive: true, force: true })
}
const bytes = readFileSync(wasmPath)
writeFileSync(stampPath, `${JSON.stringify({ source: sourceHash(), wasm: createHash('sha256').update(bytes).digest('hex'), bytes: bytes.length }, null, 2)}\n`)
console.log(`arena.wasm ${(bytes.length / 1024).toFixed(1)} KB`)
