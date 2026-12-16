/**
 * Builds only the Home Builder module page into public/modules/ and serves public/ for local checks.
 *
 *   pnpm homebuilder:page              build, then serve http://localhost:4178/modules/homebuilder.html
 *   pnpm homebuilder:page --build-only build and exit
 *   pnpm homebuilder:page --serve-only serve the last build
 *
 * The static server has no /api routes, so account saving reports itself unavailable; use `pnpm dev` for that.
 */
import { createReadStream, existsSync, statSync } from 'node:fs'
import { createServer } from 'node:http'
import { extname, join, normalize, resolve } from 'node:path'
import { build } from 'vite'
import { learningModulesConfig } from '../vite.modules'

const root = resolve(import.meta.dirname, '..')
const publicDir = join(root, 'public')
const port = Number(process.env.HB_PORT ?? 4178)

if (!process.argv.includes('--serve-only')) {
  const config = learningModulesConfig(false)
  const rollup = config.build?.rollupOptions ?? {}
  const inputs = rollup.input as Record<string, string>
  await build({ ...config, logLevel: 'warn', build: { ...config.build, rollupOptions: { ...rollup, input: { homebuilder: inputs.homebuilder } } } })
  console.log('Built public/modules/homebuilder.html')
}

if (process.argv.includes('--build-only')) process.exit(0)

const types: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.wasm': 'application/wasm',
  '.json': 'application/json',
  '.png': 'image/png',
  '.webp': 'image/webp',
  '.avif': 'image/avif',
  '.svg': 'image/svg+xml',
  '.woff2': 'font/woff2',
}

createServer((request, response) => {
  const url = new URL(request.url ?? '/', `http://localhost:${port}`)
  const path = normalize(join(publicDir, decodeURIComponent(url.pathname)))
  if (!path.startsWith(publicDir) || !existsSync(path) || !statSync(path).isFile()) {
    response.writeHead(404, { 'Content-Type': 'text/plain' })
    response.end('Not found')
    return
  }
  response.writeHead(200, { 'Content-Type': types[extname(path)] ?? 'application/octet-stream', 'Cache-Control': 'no-store' })
  createReadStream(path).pipe(response)
}).listen(port, () => console.log(`Serving public/ on http://localhost:${port}/modules/homebuilder.html`))
