import type { Env } from '../env.js'
import { currentUser, type SessionUser } from '../auth.js'
import { json } from '../http.js'

export const GENEALOGY_FLAG_KEY = 'genealogy.enabled'

const settingsTable = 'CREATE TABLE IF NOT EXISTS library_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)'

/** On only when library_settings holds exactly "1" for genealogy.enabled; a missing key, missing table or any other value is off. */
export async function genealogyEnabled(env: Pick<Env, 'DB'>) {
  try {
    const row = await env.DB.prepare('SELECT value FROM library_settings WHERE key = ?').bind(GENEALOGY_FLAG_KEY).first<{ value: string }>()
    return row?.value === '1'
  } catch {
    return false
  }
}

export async function setGenealogyEnabled(env: Pick<Env, 'DB'>, enabled: boolean) {
  await env.DB.prepare(settingsTable).run()
  if (!enabled) {
    await env.DB.prepare('DELETE FROM library_settings WHERE key = ?').bind(GENEALOGY_FLAG_KEY).run()
    return
  }
  await env.DB.prepare('INSERT INTO library_settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at')
    .bind(GENEALOGY_FLAG_KEY, '1', Date.now()).run()
}

/** The same body and status the API gives an unknown route, so nothing reveals that the module exists. */
export function notFound() {
  return json({ error: 'Not found.' }, 404)
}

/** The signed-in administrator when the module is switched on; null (answer with a plain 404) otherwise. */
export async function genealogyViewer(request: Request, env: Env): Promise<SessionUser | null> {
  if (!(await genealogyEnabled(env))) return null
  const user = await currentUser(request, env).catch(() => null)
  return user?.isAdmin ? user : null
}

export function isGenealogyPage(pathname: string) {
  return pathname === '/genealogy' || pathname === '/genealogy/' || pathname.startsWith('/genealogy/')
}
