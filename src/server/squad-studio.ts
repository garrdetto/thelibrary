import { currentUser } from './auth.js'
import type { Env } from './env.js'

export const SQUAD_PREFIX = 'squad-studio/'
const PAGE = '/squad-studio/'
const MANIFEST_MEMORY_MS = 15_000

/** One file of the studio: its content hash (the KV key), type and size. `gzip` files are stored compressed. */
export type SquadFile = { sha: string; type: string; size: number; gzip?: boolean }
export type SquadManifest = { version: number; builtAt: string; files: Record<string, SquadFile> }

const manifests = new WeakMap<object, { at: number; manifest: SquadManifest }>()

export function isSquadStudio(pathname: string) {
  return pathname === '/squad-studio' || pathname.startsWith(PAGE)
}

async function readManifest(env: Env) {
  const known = manifests.get(env.FILES)
  if (known && Date.now() - known.at < MANIFEST_MEMORY_MS) return known.manifest
  const { value } = await env.FILES.getWithMetadata(`${SQUAD_PREFIX}manifest`, 'arrayBuffer')
  if (!value) return null
  const manifest = JSON.parse(new TextDecoder().decode(value)) as SquadManifest
  manifests.set(env.FILES, { at: Date.now(), manifest })
  return manifest
}

const privateHeaders = { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'X-Robots-Tag': 'noindex, nofollow' }
const missing = () => new Response('Not found.', { status: 404, headers: privateHeaders })

/**
 * Silly Squad Studio, a full-page app of its own at /squad-studio/. Every file (page, code, models, voices) lives in the FILES KV
 * namespace, uploaded by scripts/squad-studio/publish.mjs, so nothing of the show is in this repository. Only the owner can read any of it.
 */
export async function serveSquadStudio(request: Request, env: Env): Promise<Response> {
  const { pathname } = new URL(request.url)
  const page = pathname === '/squad-studio' || pathname === PAGE
  const viewer = await currentUser(request, env)
  if (!viewer) return page ? new Response(null, { status: 302, headers: { ...privateHeaders, Location: '/#admin/squad-studio' } }) : new Response('Sign in to continue.', { status: 401, headers: privateHeaders })
  if (!viewer.isOwner) return missing()
  if (request.method !== 'GET' && request.method !== 'HEAD') return new Response('Not allowed.', { status: 405, headers: { ...privateHeaders, Allow: 'GET, HEAD' } })
  if (pathname === '/squad-studio') return new Response(null, { status: 302, headers: { ...privateHeaders, Location: PAGE } })

  let name: string
  try { name = decodeURIComponent(pathname.slice(PAGE.length)) || 'index.html' } catch { return missing() }
  const manifest = await readManifest(env)
  const file = manifest && Object.hasOwn(manifest.files, name) ? manifest.files[name] : undefined
  if (!file) return missing()

  const etag = `"${file.sha}"`
  const headers: Record<string, string> = {
    'Content-Type': file.type, 'Cache-Control': 'private, no-cache', ETag: etag, 'X-Content-Type-Options': 'nosniff',
    'X-Robots-Tag': 'noindex, nofollow', 'X-Frame-Options': 'SAMEORIGIN', 'Referrer-Policy': 'same-origin',
  }
  const known = (request.headers.get('if-none-match') ?? '').split(',').map(value => value.trim().replace(/^W\//, ''))
  if (known.includes(etag)) return new Response(null, { status: 304, headers })
  if (file.gzip) headers['Content-Encoding'] = 'gzip'
  const coded = { headers, ...(file.gzip ? { encodeBody: 'manual' } : {}) } as ResponseInit
  if (request.method === 'HEAD') return new Response(null, coded)
  const { value } = await env.FILES.getWithMetadata(`${SQUAD_PREFIX}file/${file.sha}`, 'arrayBuffer')
  return value ? new Response(value, coded) : missing()
}
