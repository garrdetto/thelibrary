export type D1Result<T> = { results: T[] }

export interface D1PreparedStatement {
  bind(...values: unknown[]): D1PreparedStatement
  first<T = Record<string, unknown>>(): Promise<T | null>
  all<T = Record<string, unknown>>(): Promise<D1Result<T>>
  run(): Promise<{ meta: { changes: number } }>
}

export interface D1Database {
  prepare(query: string): D1PreparedStatement
  batch(statements: D1PreparedStatement[]): Promise<unknown[]>
}

export interface KVNamespace {
  getWithMetadata<M>(key: string, type: 'arrayBuffer'): Promise<{ value: ArrayBuffer | null; metadata: M | null }>
  put(key: string, value: ArrayBuffer | Uint8Array, options?: { metadata?: unknown; expirationTtl?: number }): Promise<void>
  delete(key: string): Promise<void>
  list(options: { prefix: string; cursor?: string }): Promise<{ keys: { name: string }[]; list_complete: boolean; cursor?: string }>
}

export interface DurableObjectNamespace {
  idFromName(name: string): unknown
  get(id: unknown): { fetch(request: Request): Promise<Response> }
}

export interface WorkersAi {
  run(model: string, inputs: unknown): Promise<unknown>
}

export type Env = {
  DB: D1Database
  FILES: KVNamespace
  /** Cloudflare Workers AI binding (free daily allowance), used by the clipart generator. */
  AI?: WorkersAi
  MAPLE_WORLD?: DurableObjectNamespace
  FOX_LAKE_WORLD?: DurableObjectNamespace
  ANGLER_LAKE?: DurableObjectNamespace
  HOOD_LOT?: DurableObjectNamespace
  DARTS_ROOM?: DurableObjectNamespace
  QUARRY_WORLD?: DurableObjectNamespace
  /** Genealogy research loop, one instance per tree. */
  GENEALOGY_RESEARCH?: DurableObjectNamespace
  /** Optional GeoNames account name; without it genealogy places stay unmapped. */
  GEONAMES_USERNAME?: string
  ADMIN_PASSWORD?: string
  GEMINI_API_KEY?: string
  /** Optional Brave Search API key for the genealogy server search fallback (header X-Subscription-Token). */
  BRAVE_SEARCH_API_KEY?: string
  /** `vertex` (Vertex AI express mode) or `studio` (Google AI Studio); unset picks Vertex for keys starting with AQ. */
  GEMINI_BACKEND?: string
  /** OpenAI key the studios use when no Gemini key is set (an sk- key saved as GEMINI_API_KEY works too). */
  OPENAI_API_KEY?: string
  OPENAI_TEXT_MODEL?: string
  OPENAI_IMAGE_MODEL?: string
  ANTHROPIC_API_KEY?: string
  SITE_CHANGES_GITHUB_TOKEN?: string
  SITE_CHANGES_SECRET?: string
  SITE_CHANGES_REPO?: string
  /** Label of the self-hosted GitHub Actions runner on the admin's laptop (default msi-laptop). */
  SITE_CHANGES_RUNNER_LABEL?: string
  ANTHROPIC_ADMIN_KEY?: string
  ELEVENLABS_API_KEY?: string
  MESHY_API_KEY?: string
  /** Shared secret the self-hosted Axiom Radar tracker sends to /api/admin/axiom/ingest (same value as its AXIOM_RADAR_TOKEN). */
  AXIOM_RADAR_TOKEN?: string
  /** Development only: point the Meshy client at a local stand-in. */
  MESHY_API_BASE?: string
}
