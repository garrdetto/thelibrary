import { z } from 'zod'
import type { Env } from '../env.js'
import { HttpError, json, parseStored, readJson, requireSameOrigin } from '../http.js'
import { currentUser, requireUser } from '../auth.js'
import type { SessionUser } from '../auth.js'
import { MODULE_PREFIX } from '../../lib/access'
import { readLayout } from './module-layout.js'
import {
  MAX_PROJECTS,
  MAX_PROJECT_BYTES,
  PROJECT_ENVELOPE_BYTES,
  PROJECT_SCHEMA_VERSION,
  projectDocumentSchema,
  projectIdSchema,
  utf8Bytes,
} from '../../../modules-src/homebuilder/shared/project'
import type { ProjectSummary } from '../../../modules-src/homebuilder/shared/project'

const MODULE_GRANT = `${MODULE_PREFIX}homebuilder`

const accountKeySchema = z.string().regex(/^[0-9a-f]{32}$/)

const actions = z.discriminatedUnion('action', [
  z.object({ action: z.literal('save'), id: projectIdSchema.optional(), accountKey: accountKeySchema, document: projectDocumentSchema }),
  z.object({ action: z.literal('delete'), id: projectIdSchema, accountKey: accountKeySchema }),
])

let tableReady: Promise<unknown> | null = null

function ensureTable(env: Env) {
  tableReady ??= env.DB.prepare(`CREATE TABLE IF NOT EXISTS homebuilder_projects (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL,
      name TEXT NOT NULL,
      schema INTEGER NOT NULL,
      object_count INTEGER NOT NULL,
      scene_json TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    )`).run().then(() => env.DB.prepare('CREATE INDEX IF NOT EXISTS homebuilder_projects_user ON homebuilder_projects (user_id, updated_at)').run())
    .catch(error => {
      tableReady = null
      throw error
    })
  return tableReady
}

async function canUse(env: Env, user: SessionUser) {
  if (user.isAdmin || user.grants.includes(MODULE_GRANT)) return true
  const layout = await readLayout(env).catch(() => null)
  return Boolean(layout?.released.includes('homebuilder'))
}

async function requireAccess(env: Env, user: SessionUser) {
  if (!(await canUse(env, user))) throw new HttpError(403, 'Home Builder is not open to your account yet.')
}

function newId() {
  const bytes = crypto.getRandomValues(new Uint8Array(16))
  return [...bytes].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

/**
 * Opaque per-account tag. The page keys its local recovery draft by it, so a draft written under one account is
 * never offered under another, and sends it with every save, so a page opened under one account cannot save into
 * another after someone signs in as a different account in another tab. One-way and domain-separated; it is not the user id and cannot be turned back into it.
 */
async function accountKey(userId: string) {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(`thelibrary:homebuilder-recovery:${userId}`))
  return [...new Uint8Array(digest).slice(0, 16)].map(byte => byte.toString(16).padStart(2, '0')).join('')
}

/** Every request that reads or changes projects names the account the page opened under. */
function requireSameAccount(expected: string, actual: string) {
  if (expected !== actual) throw new HttpError(409, 'You are signed in as a different account than when this page opened. Reload the page to continue.')
}

async function list(env: Env, userId: string): Promise<ProjectSummary[]> {
  const rows = await env.DB.prepare('SELECT id, name, updated_at, object_count FROM homebuilder_projects WHERE user_id = ? ORDER BY updated_at DESC')
    .bind(userId).all<{ id: string; name: string; updated_at: number; object_count: number }>()
  return rows.results.map(row => ({ id: row.id, name: row.name, updatedAt: row.updated_at, objectCount: row.object_count }))
}

export async function homebuilderProjects(request: Request, env: Env) {
  if (request.method === 'GET') {
    const user = await currentUser(request, env)
    if (!user) return json({ signedIn: false, allowed: false, projects: [] })
    const key = await accountKey(user.id)
    if (!(await canUse(env, user))) return json({ signedIn: true, allowed: false, accountKey: key, projects: [] })
    const params = new URL(request.url).searchParams
    const expected = params.get('account')
    // Without the page's account key this is only the status check that hands the page its key.
    if (expected === null) return json({ signedIn: true, allowed: true, accountKey: key, projects: [] })
    requireSameAccount(expected, key)
    await ensureTable(env)
    const id = params.get('id')
    if (id !== null) {
      const parsed = projectIdSchema.safeParse(id)
      if (!parsed.success) throw new HttpError(400, 'That project link is not valid.')
      const row = await env.DB.prepare('SELECT id, name, updated_at, scene_json FROM homebuilder_projects WHERE id = ? AND user_id = ?')
        .bind(parsed.data, user.id).first<{ id: string; name: string; updated_at: number; scene_json: string }>()
      if (!row) throw new HttpError(404, 'That project was not found in your account.')
      return json({ signedIn: true, allowed: true, project: { id: row.id, name: row.name, updatedAt: row.updated_at, document: parseStored<unknown>(row.scene_json, null) } })
    }
    return json({ signedIn: true, allowed: true, accountKey: key, projects: await list(env, user.id) })
  }
  if (request.method !== 'POST') return json({ error: 'Method not allowed.' }, 405)
  requireSameOrigin(request)
  const user = await requireUser(request, env, 'Sign in to save projects to your account.')
  await requireAccess(env, user)
  await ensureTable(env)
  const input = actions.parse(await readJson(request, MAX_PROJECT_BYTES + PROJECT_ENVELOPE_BYTES))
  const now = Date.now()
  requireSameAccount(input.accountKey, await accountKey(user.id))

  if (input.action === 'delete') {
    await env.DB.prepare('DELETE FROM homebuilder_projects WHERE id = ? AND user_id = ?').bind(input.id, user.id).run()
    return json({ ok: true, projects: await list(env, user.id) })
  }

  const document = input.document
  if (document.schema > PROJECT_SCHEMA_VERSION) throw new HttpError(400, 'This project was saved by a newer Home Builder.')
  const sceneJson = JSON.stringify(document)
  if (utf8Bytes(sceneJson) > MAX_PROJECT_BYTES) throw new HttpError(413, 'This project is too large to save to your account. Export it as a file instead.')
  const name = document.name.trim() || 'Untitled project'

  if (input.id) {
    const result = await env.DB.prepare(`UPDATE homebuilder_projects SET name = ?, schema = ?, object_count = ?, scene_json = ?, updated_at = ?
      WHERE id = ? AND user_id = ?`).bind(name, document.schema, document.objects.length, sceneJson, now, input.id, user.id).run()
    if ((result.meta?.changes ?? 0) > 0) return json({ ok: true, id: input.id, updatedAt: now })
    // Never turn an update of a project that is gone (deleted, or not this account's) into a new one silently.
    throw new HttpError(404, 'That project is no longer in your account.')
  }
  const count = await env.DB.prepare('SELECT COUNT(*) AS n FROM homebuilder_projects WHERE user_id = ?').bind(user.id).first<{ n: number }>()
  if ((count?.n ?? 0) >= MAX_PROJECTS) throw new HttpError(400, `You can keep up to ${MAX_PROJECTS} projects. Delete one first.`)
  const id = newId()
  await env.DB.prepare(`INSERT INTO homebuilder_projects (id, user_id, name, schema, object_count, scene_json, created_at, updated_at)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).bind(id, user.id, name, document.schema, document.objects.length, sceneJson, now, now).run()
  return json({ ok: true, id, updatedAt: now })
}
