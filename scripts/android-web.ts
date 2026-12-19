// Builds the web files the Android app (Capacitor, `capacitor.config.json`) serves: Short Track Showdown alone, laid
// out as the site serves it (`/modules/shorttrack.html` and its chunks, the models and sounds it loads at runtime),
// with an `index.html` that opens it. Output: `android-web/` (git-ignored). Then `npx cap sync android`.
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { build, type PluginOption } from 'vite'
import { learningModulesConfig } from '../vite.modules'

const root = join(dirname(fileURLToPath(import.meta.url)), '..')
const out = join(root, 'android-web')
const pub = join(root, 'public')

const keepPlugins = new Set(['thelibrary:fox-dollar', 'thelibrary:module-pages'])
const flat = (list: PluginOption[]): PluginOption[] => list.flatMap((p) => (Array.isArray(p) ? flat(p) : [p]))

rmSync(out, { recursive: true, force: true })
mkdirSync(join(out, 'modules'), { recursive: true })

const config = learningModulesConfig(false)
config.plugins = flat(config.plugins ?? []).filter((p) => {
  const name = p && typeof p === 'object' && 'name' in p ? String(p.name) : ''
  return keepPlugins.has(name) || name.startsWith('@tailwindcss')
})
config.logLevel = 'info'
config.build = { ...config.build, outDir: join(out, 'modules'), emptyOutDir: false }
config.build.rollupOptions = { ...config.build.rollupOptions, input: { shorttrack: join(root, 'modules-src', 'shorttrack', 'index.html') } }
await build(config)

const copies: [string, string][] = [
  ['fox-dollar.js', 'fox-dollar.js'],
  ['module-theme.js', 'module-theme.js'],
  ['favicon.svg', 'favicon.svg'],
  ['fonts', 'fonts'],
  ['modules/module-fit.js', 'modules/module-fit.js'],
  ['modules/shorttrack-car.bin', 'modules/shorttrack-car.bin'],
  ['modules/shorttrack-engine.mp3', 'modules/shorttrack-engine.mp3'],
  ['modules/shorttrack', 'modules/shorttrack'],
  ['models/shorttrack', 'models/shorttrack'],
  ['models/railsetup/chassis.glb', 'models/railsetup/chassis.glb'],
]
for (const [from, to] of copies) {
  const src = join(pub, from)
  if (!existsSync(src)) continue
  mkdirSync(dirname(join(out, to)), { recursive: true })
  cpSync(src, join(out, to), { recursive: true })
}

writeFileSync(
  join(out, 'index.html'),
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<title>Short Track Showdown</title><style>html,body{margin:0;height:100%;background:#0b0e14}</style>
<script>location.replace('/modules/shorttrack.html')</script></head><body></body></html>
`,
)
console.log('android-web ready:', out)
