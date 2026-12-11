import type { Env } from '../env.js'
import { ensureGenealogyTables } from './schema.js'
import { genealogyEnabled } from './flag.js'
import { makeLimiters, type Provider, type TokenBucket } from './limiter.js'
import { geminiJson } from './model.js'
import { JOBS_PER_ALARM, runDueJobs } from './research.js'

type AlarmStorage = { getAlarm(): Promise<number | null>; setAlarm(time: number): Promise<void>; get<T>(key: string): Promise<T | undefined>; put(key: string, value: unknown): Promise<void> }
type DurableState = { storage: AlarmStorage }

const IDLE_CHECK_MS = 1000

/**
 * One instance per tree (`idFromName(treeId)`). `POST /kick` with `{treeId}` sets an alarm; each alarm drains up to 20
 * due jobs, then reschedules 1 s later while jobs are queued and due, at the next due time when they are backing off,
 * and not at all when idle or while the owner switch is off. The limiters live here, so a tree never exceeds a source's rate.
 */
export class GenealogyResearch {
  private limiters: Record<Provider, TokenBucket> = makeLimiters()

  constructor(private readonly state: DurableState, private readonly env: Env) {}

  async fetch(request: Request) {
    const url = new URL(request.url)
    if (request.method !== 'POST' || url.pathname !== '/kick') return new Response('Not found', { status: 404 })
    const body = await request.json().catch(() => ({})) as { treeId?: unknown }
    if (typeof body.treeId !== 'string' || !/^[\w-]{1,64}$/.test(body.treeId)) return new Response('Bad request', { status: 400 })
    await this.state.storage.put('treeId', body.treeId)
    const current = await this.state.storage.getAlarm()
    if (current == null || current > Date.now() + IDLE_CHECK_MS) await this.state.storage.setAlarm(Date.now() + 50)
    return new Response(null, { status: 204 })
  }

  async alarm() {
    const treeId = await this.state.storage.get<string>('treeId')
    if (!treeId) return
    if (!(await genealogyEnabled(this.env))) return
    await ensureGenealogyTables(this.env)
    const model = this.env.GEMINI_API_KEY ? geminiJson(this.env) : null
    const { ran, nextAt } = await runDueJobs(this.env, { context: { fetch: (input, init) => fetch(input, init), limiters: this.limiters, kv: this.env.FILES }, model, geonamesUser: this.env.GEONAMES_USERNAME }, treeId, JOBS_PER_ALARM)
    if (nextAt == null) return
    const now = Date.now()
    await this.state.storage.setAlarm(ran > 0 || nextAt <= now ? now + IDLE_CHECK_MS : nextAt)
  }
}

/** Wakes a tree's research loop; quietly does nothing where the binding is missing (local tests, previews). */
export async function kickResearch(env: Pick<Env, 'GENEALOGY_RESEARCH'>, treeId: string) {
  const namespace = env.GENEALOGY_RESEARCH
  if (!namespace) return false
  try {
    const stub = namespace.get(namespace.idFromName(treeId))
    const response = await stub.fetch(new Request('https://genealogy-research/kick', { method: 'POST', body: JSON.stringify({ treeId }), headers: { 'Content-Type': 'application/json' } }))
    return response.ok
  } catch {
    return false
  }
}
