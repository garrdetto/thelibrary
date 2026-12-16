import manifest from './homebuilder-assets-manifest.json'
import type { Env } from './env'

const PATH_PREFIX = '/modules/homebuilder/assets/'
const files = manifest.files as Record<string, { sha: string; size: number }>

const contentTypes: Record<string, string> = { avif: 'image/avif', json: 'application/json' }

export function isHomeBuilderAsset(pathname: string) {
  return pathname.startsWith(PATH_PREFIX)
}

/**
 * Home Builder's photographic textures and skies (scripts/homebuilder-assets.mjs), kept in the FILES KV namespace by content
 * hash because they are too large for the static-asset upload. The page asks for each file with ?v=<hash prefix>, so a
 * matching request can be cached for good.
 */
export async function serveHomeBuilderAsset(request: Request, env: Env, ctx: ExecutionContext): Promise<Response | null> {
  if (request.method !== 'GET' && request.method !== 'HEAD') return null
  const url = new URL(request.url)
  const path = decodeURIComponent(url.pathname.slice(PATH_PREFIX.length))
  const file = files[path]
  if (!file) return null
  const etag = `"${file.sha}"`
  const pinned = url.searchParams.get('v') === file.sha.slice(0, 16)
  const cacheControl = pinned ? 'public, max-age=31536000, immutable' : 'public, max-age=86400, stale-while-revalidate=604800'
  if (request.headers.get('If-None-Match') === etag) return new Response(null, { status: 304, headers: { ETag: etag, 'Cache-Control': cacheControl } })
  const cache = caches.default
  const cacheKey = new Request(`${url.origin}${url.pathname}?v=${file.sha}`)
  const cached = await cache.match(cacheKey)
  if (cached) {
    const headers = new Headers(cached.headers)
    headers.set('Cache-Control', cacheControl)
    return new Response(request.method === 'HEAD' ? null : cached.body, { status: cached.status, headers })
  }
  const body = await env.FILES.get(`${manifest.prefix}${file.sha}`, 'arrayBuffer')
  if (!body) return null
  const extension = path.slice(path.lastIndexOf('.') + 1)
  const response = new Response(body, {
    headers: {
      'Content-Type': contentTypes[extension] ?? 'application/octet-stream',
      'Content-Length': String(body.byteLength),
      'Cache-Control': cacheControl,
      'X-Content-Type-Options': 'nosniff',
      ETag: etag,
    },
  })
  ctx.waitUntil(cache.put(cacheKey, response.clone()))
  return request.method === 'HEAD' ? new Response(null, response) : response
}
