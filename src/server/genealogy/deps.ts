import type { Env } from '../env.js'
import type { Provider, TokenBucket } from './limiter.js'
import { geminiJson } from './model.js'
import type { ResearchDeps } from './research.js'
import { braveEngine, groundedEngine, type WebEngine } from './web-research.js'

/**
 * The research dependencies shared by the page-driven loop and the `GenealogyResearch` Durable Object, so both queue
 * person research on the PC bridge and fall back to the same server search engines when the PC cannot research.
 */
export function researchDeps(env: Env, limiters: Record<Provider, TokenBucket>): ResearchDeps {
  const context = { fetch: (url: RequestInfo | URL, init?: RequestInit) => fetch(url, init), limiters, kv: env.FILES }
  const model = env.GEMINI_API_KEY ? geminiJson(env) : null
  const web = [groundedEngine(env), braveEngine(env, context, model)].filter((engine): engine is WebEngine => !!engine)
  return { context, model, geonamesUser: env.GEONAMES_USERNAME, bridge: true, web }
}
