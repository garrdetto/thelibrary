import manifest from './quarry-data-manifest.json'
import type { Env } from './env'

const PATH_PREFIX = '/modules/quarry/data/'
const files = manifest.files as Record<string, { sha: string; size: number }>

const VERSIONS_PATH = 'versions.json'
let versionsBody: string | null = null

/** Path -> content hash for every data file, so the page can keep files in the browser and fetch only what changed. */
function versionsJson() {
  versionsBody ??= JSON.stringify({ files: Object.fromEntries(Object.entries(files).map(([path, file]) => [path, file.sha.slice(0, 20)])) })
  return versionsBody
}

export function isQuarryData(pathname: string) {
  return pathname.startsWith(PATH_PREFIX)
}

export async function serveQuarryData(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const url = new URL(request.url)
  if (url.pathname === PATH_PREFIX + VERSIONS_PATH) {
    return new Response(request.method === 'HEAD' ? null : versionsJson(), {
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-cache' },
    })
  }
  const file = files[decodeURIComponent(url.pathname.slice(PATH_PREFIX.length))]
  if (!file) return null
  const etag = `"${file.sha}"`
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: { ETag: etag } })
  const cache = caches.default
  const cacheKey = new Request(`${url.origin}${url.pathname}?v=${file.sha}`)
  const cached = await cache.match(cacheKey)
  if (cached) return request.method === 'HEAD' ? new Response(null, cached) : cached
  const body = await env.FILES.get(`${manifest.prefix}${file.sha}`, 'arrayBuffer')
  if (!body) return null
  const response = new Response(body, {
    headers: {
      'Content-Type': 'application/octet-stream',
      'Content-Length': String(body.byteLength),
      'Cache-Control': 'public, max-age=86400, stale-while-revalidate=604800',
      ETag: etag,
    },
  })
  ctx.waitUntil(cache.put(cacheKey, response.clone()))
  return request.method === 'HEAD' ? new Response(null, response) : response
}
