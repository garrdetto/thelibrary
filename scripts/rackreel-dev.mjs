/**
 * Serves the Rack & Reel page straight from source, without bundling, for working on its look.
 *
 *   node scripts/rackreel-dev.mjs [port]      then open http://127.0.0.1:3310/rackreel/index.html
 */
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createServer } from 'vite'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const port = Number(process.argv[2] ?? 3310)
const server = await createServer({
  configFile: false,
  root: join(root, 'modules-src'),
  publicDir: join(root, 'public'),
  cacheDir: join(root, 'node_modules/.vite-rackreel'),
  logLevel: 'warn',
  appType: 'mpa',
  optimizeDeps: { entries: ['rackreel/index.html'], holdUntilCrawlEnd: true },
  server: { port, host: '127.0.0.1', strictPort: true, hmr: false, watch: { ignored: ['**/tools/**', '**/tests/**'] }, fs: { allow: [root, join(root, '../../..')] } },
  plugins: [{
    name: 'rackreel-models',
    configureServer(s) {
      s.middlewares.use((req, _res, next) => {
        if (req.url?.startsWith('/rackreel/rackreel/')) req.url = `/modules${req.url.slice('/rackreel'.length)}`
        next()
      })
    },
  }],
})
await server.listen()
console.log(`Rack & Reel on http://127.0.0.1:${port}/rackreel/index.html`)
