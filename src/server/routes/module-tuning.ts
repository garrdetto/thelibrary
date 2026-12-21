import { z } from 'zod'
import type { Env } from '../env.js'
import { json, readJson, requireSameOrigin } from '../http.js'
import { currentUser, requireUser } from '../auth.js'
import { learningModules } from '../../lib/modules'
import { accessSummary, liveValues, readTuningStore, saveModuleTuning } from '../module-tuning.js'

const knownIds = new Set<string>(learningModules.map(item => item.id))
const moduleId = z.string().refine(id => knownIds.has(id), 'Unknown module.')
const value = z.union([z.number().finite(), z.boolean(), z.string().max(400)])
const note = z.string().max(160).optional()

const input = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), module: moduleId, values: z.record(z.string().max(48), value), note }).strict(),
  z.object({ action: z.literal('reset'), module: moduleId, note }).strict(),
  z.object({ action: z.literal('restore'), module: moduleId, savedAt: z.number().int() }).strict(),
])

/**
 * GET `?module=<id>` (public): that module's live tuning, every field filled in, with `updatedAt` and `admin` for an administrator.
 * GET `?access=1` (public): access settings of every closed or administrator-only module, for the hub.
 * GET `?admin=1` (administrators): every saved profile with its version history.
 * POST (administrators, same-origin) `{action:'save', module, values, note?}` publishes a profile, `{action:'reset', module}` goes back to the module as built,
 * and `{action:'restore', module, savedAt}` republishes a version from the history.
 */
export async function moduleTuning(request: Request, env: Env) {
  const url = new URL(request.url)
  if (request.method === 'GET') {
    const store = await readTuningStore(env)
    if (url.searchParams.has('access')) return json({ access: accessSummary(store) }, 200, { 'Cache-Control': 'no-store' })
    if (url.searchParams.has('admin')) {
      const user = await requireUser(request, env, 'Sign in as an administrator to see module tuning.')
      if (!user.isAdmin) return json({ error: 'Only administrators can see module tuning.' }, 403)
      return json({ modules: store }, 200, { 'Cache-Control': 'no-store' })
    }
    const id = moduleId.safeParse(url.searchParams.get('module'))
    if (!id.success) return json({ error: 'Unknown module.' }, 400)
    const user = await currentUser(request, env)
    return json({ module: id.data, values: liveValues(store, id.data), updatedAt: store[id.data]?.updatedAt ?? null, admin: user?.isAdmin === true }, 200, { 'Cache-Control': 'no-store' })
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  requireSameOrigin(request)
  const user = await requireUser(request, env, 'Sign in as an administrator to change module tuning.')
  if (!user.isAdmin) return json({ error: 'Only administrators can change module tuning.' }, 403)
  const parsed = input.safeParse(await readJson(request, 24000))
  if (!parsed.success) return json({ error: 'Those settings could not be read.' }, 400)
  const action = parsed.data
  if (action.action === 'restore') {
    const store = await readTuningStore(env)
    const version = store[action.module]?.history.find(item => item.savedAt === action.savedAt)
    if (!version) return json({ error: 'That version is no longer in the history.' }, 404)
    const { record } = await saveModuleTuning(env, action.module, version.values, user.username, `Restored the version from ${new Date(version.savedAt).toISOString()}`)
    return json({ module: action.module, record })
  }
  const { record } = await saveModuleTuning(env, action.module, action.action === 'save' ? action.values : {}, user.username, action.note ?? (action.action === 'reset' ? 'Back to the module as built' : ''))
  return json({ module: action.module, record })
}
