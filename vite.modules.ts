import { existsSync, readdirSync, rmSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import tailwindcss from '@tailwindcss/vite'
import { build, type InlineConfig, type Plugin } from 'vite'
import { bakeFoxLakeMap } from './modules-src/foxlake/tools/bake-map'
import { railsetupOriginal } from './modules-src/railsetup/tools/original-page'

const repoRoot = dirname(fileURLToPath(import.meta.url))
const modulesSrc = join(repoRoot, 'modules-src')
const modulesOut = join(repoRoot, 'public/modules')
const chunkDir = 'chunks'

const webgpuBuild = /\/three\/build\/three\.(webgpu|tsl)\.js$/
const threeAddon = /\/three\/examples\/jsm\//

const vendorChunks: { name: string; match: RegExp }[] = [
  { name: 'vendor-rapier', match: /\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?@dimforge\/rapier3d-compat\// },
  { name: 'vendor-playcanvas', match: /\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?playcanvas\// },
  { name: 'vendor-webgpu', match: webgpuBuild },
  { name: 'vendor', match: /\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?(three|postprocessing)\// },
  { name: 'vendor-net', match: /\/node_modules\/(\.pnpm\/[^/]+\/node_modules\/)?(peerjs|peerjs-js-binarypack|webrtc-adapter|sdp|eventemitter3|@msgpack\/msgpack)\// },
]

export function learningModuleIds(): string[] {
  return readdirSync(modulesSrc, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith('_'))
    .map((entry) => entry.name)
    .filter((id) => existsSync(join(modulesSrc, id, 'index.ts')) && existsSync(join(modulesSrc, id, 'index.html')))
    .sort()
}

function renameModulePages(): Plugin {
  return {
    name: 'thelibrary:module-pages',
    enforce: 'post',
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle)) {
        const page = /^([^/]+)\/index\.html$/.exec(file.fileName)
        if (page) file.fileName = `${page[1]}.html`
      }
    },
  }
}

function foxDollar(): Plugin {
  return {
    name: 'thelibrary:fox-dollar',
    transformIndexHtml: () => [{ tag: 'script', attrs: { src: '/fox-dollar.js' }, injectTo: 'head-prepend' }],
  }
}

function cleanPreviousOutput(ids: string[]): Plugin {
  return {
    name: 'thelibrary:module-clean',
    buildStart() {
      rmSync(join(modulesOut, chunkDir), { recursive: true, force: true })
      for (const id of ids) rmSync(join(modulesOut, `${id}.html`), { force: true })
    },
  }
}

/** Bakes Fox Lake's packed Montello map (`modules-src/foxlake/tools/bake-map.ts`) whenever Fox Lake is built; unchanged inputs are skipped. */
function foxLakeMap(): Plugin {
  return {
    name: 'thelibrary:foxlake-map',
    buildStart(options) {
      const input = options.input
      const ids = typeof input === 'string' ? [input] : Array.isArray(input) ? input : Object.keys(input)
      if (ids.includes('foxlake')) bakeFoxLakeMap(repoRoot, (text) => this.info(text))
    },
  }
}

export function learningModulesConfig(watch = false): InlineConfig {
  const ids = learningModuleIds()
  return {
    configFile: false,
    root: modulesSrc,
    base: '/modules/',
    publicDir: false,
    logLevel: 'warn',
    plugins: [cleanPreviousOutput(ids), foxDollar(), renameModulePages(), railsetupOriginal(), foxLakeMap(), tailwindcss()],
    build: {
      outDir: modulesOut,
      emptyOutDir: false,
      target: 'es2022',
      assetsDir: chunkDir,
      chunkSizeWarningLimit: 4096,
      reportCompressedSize: false,
      watch: watch ? {} : null,
      rollupOptions: {
        input: Object.fromEntries(ids.map((id) => [id, join(modulesSrc, id, 'index.html')])),
        maxParallelFileOps: 128,
        output: {
          entryFileNames: `${chunkDir}/[name]-[hash].js`,
          chunkFileNames: `${chunkDir}/[name]-[hash].js`,
          assetFileNames: `${chunkDir}/[name]-[hash][extname]`,
          manualChunks(id, { getModuleInfo }) {
            const path = id.replace(/\\/g, '/')
            // Vite's dynamic-import helper is used by most entries. Left to Rollup it was folded into the PlayCanvas
            // chunk, so every page with a dynamic import downloaded and ran all of PlayCanvas (2.2 MB) to get it.
            if (path.includes('vite/preload-helper')) return 'preload-helper'
            const usesNodeRenderer = getModuleInfo(id)?.importedIds.some((dep) => webgpuBuild.test(dep.replace(/\\/g, '/')))
            if (threeAddon.test(path) && usesNodeRenderer) return 'vendor-webgpu'
            return vendorChunks.find((chunk) => chunk.match.test(path))?.name
          },
        },
      },
    },
  }
}

/**
 * Builds the learning modules once per process. Vite resolves the site config several times during `pnpm build` (once per
 * environment and again for the Cloudflare and TanStack Start steps), and each resolve creates a new plugin instance, so the
 * promise lives on `globalThis` rather than in this closure; otherwise every module was rebuilt three times per deploy.
 */
export function learningModules(): Plugin {
  const shared = globalThis as { __thelibraryLearningModules?: Promise<unknown> }
  const run = (watch: boolean) => (shared.__thelibraryLearningModules ??= build(learningModulesConfig(watch)))
  return {
    name: 'thelibrary:learning-modules',
    async config(_, env) {
      if (env.command === 'build' && !env.isPreview) await run(false)
    },
    configureServer() {
      void run(true)
    },
  }
}
