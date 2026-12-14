import type { Env } from '../env.js'
import type { Provider, TokenBucket } from './limiter.js'
import { geminiJson, openAIJson, withFallback } from './model.js'
import type { ResearchDeps } from './research.js'
import { braveEngine, groundedEngine, openAIEngine, type WebEngine } from './web-research.js'

/**
 * The research dependencies shared by the page-driven loop and the `GenealogyResearch` Durable Object, so both queue
 * person research on the PC bridge and run the same server search engines (ChatGPT, Gemini and Brave web search) alongside it.
 */
export function researchDeps(env: Env, limiters: Record<Provider, TokenBucket>): ResearchDeps {
  const context = { fetch: (url: RequestInfo | URL, init?: RequestInit) => fetch(url, init), limiters, kv: env.FILES }
  const model = withFallback(env.GEMINI_API_KEY ? geminiJson(env) : null, openAIJson(env))
  const web = [openAIEngine(env), groundedEngine(env), braveEngine(env, context, model)].filter((engine): engine is WebEngine => !!engine)
  return { context, model, geonamesUser: env.GEONAMES_USERNAME, bridge: true, web }
}
