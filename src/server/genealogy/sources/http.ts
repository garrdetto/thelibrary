import type { KVNamespace } from '../../env.js'
import { looksLikeStreetAddress } from '../../../lib/genealogy/living.js'
import { redactJson } from '../../../lib/genealogy/redact.js'
import { LOC_BLOCK_MS, RateLimited, type Provider, type TokenBucket } from '../limiter.js'

export const USER_AGENT = 'thelibrary-genealogy/1.1 (private family research)'
export const RAW_TTL_SECONDS = 90 * 24 * 3600

export type Fetcher = (url: string, init?: RequestInit) => Promise<Response>

/** What every connector needs: a fetch (a fixture server in tests), the limiters and KV for raw responses. */
export type SourceContext = {
  fetch: Fetcher
  limiters: Record<Provider, TokenBucket>
  kv: KVNamespace
  clock?: () => number
}

export async function sha256(text: string) {
  return [...new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text)))].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

export const rawKey = (hash: string) => `genealogy/raw/${hash}`

/** Reads a cached raw response saved by fetchJson. */
export async function readRaw(kv: KVNamespace, key: string) {
  const stored = await kv.getWithMetadata<unknown>(key, 'arrayBuffer')
  return stored.value ? new TextDecoder().decode(stored.value) : null
}

/**
 * GET a JSON document through the provider's limiter. A cached copy (KV `genealogy/raw/<sha256 of url>`, 90 days) is
 * used when present so repeat research costs no requests. A 429 or an HTML page (loc.gov's CAPTCHA) pauses the
 * provider; loc.gov blocks for an hour, so it pauses that long. Every string loses contact details (addresses, phone
 * numbers, emails) before it is cached or returned, and an answer `cacheable` refuses (a source's refusal) is not kept.
 */
export async function fetchJson<T>(context: SourceContext, provider: Provider, url: string, cacheable: (data: T) => boolean = () => true): Promise<{ data: T; rawKey: string }> {
  const key = rawKey(await sha256(url))
  const cached = await readRaw(context.kv, key)
  if (cached) return { data: JSON.parse(cached) as T, rawKey: key }
  const limiter = context.limiters[provider]
  const wait = limiter.take()
  if (wait > 0) throw new RateLimited(provider, wait)
  const response = await context.fetch(url, { headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } })
  const type = response.headers.get('content-type') ?? ''
  const now = (context.clock ?? Date.now)()
  if (response.status === 429 || (response.ok && type.includes('text/html'))) {
    const pause = provider === 'locgov' || provider === 'loctext' ? LOC_BLOCK_MS : Number(response.headers.get('retry-after') ?? 60) * 1000
    limiter.pause(now + pause)
    throw new RateLimited(provider, pause)
  }
  if (!response.ok) throw new Error(`${provider} answered ${response.status}`)
  const data = redactJson(JSON.parse(await response.text()) as T)
  if (cacheable(data)) await context.kv.put(key, new TextEncoder().encode(JSON.stringify(data)), { expirationTtl: RAW_TTL_SECONDS })
  return { data, rawKey: key }
}

const US_STATES = new Set(['alabama', 'alaska', 'arizona', 'arkansas', 'california', 'colorado', 'connecticut', 'delaware', 'florida', 'georgia', 'hawaii', 'idaho', 'illinois', 'indiana', 'iowa', 'kansas', 'kentucky', 'louisiana', 'maine', 'maryland', 'massachusetts', 'michigan', 'minnesota', 'mississippi', 'missouri', 'montana', 'nebraska', 'nevada', 'new hampshire', 'new jersey', 'new mexico', 'new york', 'north carolina', 'north dakota', 'ohio', 'oklahoma', 'oregon', 'pennsylvania', 'rhode island', 'south carolina', 'south dakota', 'tennessee', 'texas', 'utah', 'vermont', 'virginia', 'washington', 'west virginia', 'wisconsin', 'wyoming', 'district of columbia'])
const US_NAMES = /^(usa|u\.s\.a\.?|us|united states( of america)?)$/i

/**
 * Splits "City, County, State, Country" style text into city-level fields. Parts that look like street addresses are
 * dropped first; a bare US state at the end implies the United States.
 */
export function splitLocation(text: string | null | undefined) {
  let parts = (text ?? '').split(',').map(part => part.trim()).filter(part => part && !looksLikeStreetAddress(part))
  if (!parts.length) return null
  let country: string | null = null
  const last = parts[parts.length - 1]
  if (US_NAMES.test(last)) { country = 'United States'; parts = parts.slice(0, -1) }
  else if (US_STATES.has(last.toLowerCase())) country = 'United States'
  else { country = last; parts = parts.slice(0, -1) }
  const state = parts.length >= 2 || (country === 'United States' && parts.length === 1 && US_STATES.has(parts[0].toLowerCase())) ? parts[parts.length - 1] : null
  if (state) parts = parts.slice(0, -1)
  const city = parts[0] ?? null
  const county = parts.length >= 2 ? parts[parts.length - 1].replace(/\s+(County|Co\.?)$/i, '') : null
  return { city, county, state, country }
}

/** Year from "1865-03-15", "1610-00-00" or "abt 1702"; 0000 counts as unknown. */
export function yearOf(date: string | null | undefined) {
  const match = /(\d{4})/.exec(date ?? '')
  const year = match ? Number(match[1]) : NaN
  return Number.isFinite(year) && year > 0 ? year : null
}
