import { parseProjectFile, projectFile } from '../../shared/project'
import type { ProjectDocument, ProjectSummary } from '../../shared/project'

const RECOVERY_PREFIX = 'tl-homebuilder-recovery:'
const LEGACY_RECOVERY_KEY = 'tl-homebuilder-recovery'
/** Drafts written signed out, or where the account API cannot be reached, never mix with an account's drafts. */
export const ANONYMOUS_RECOVERY = 'anonymous'
const ENDPOINT = '/api/homebuilder-projects'

export type AccountState = { reachable: boolean; signedIn: boolean; allowed: boolean; accountKey: string }

export type RecoveryDraft = { savedAt: number; projectId: string | null; document: ProjectDocument }

export class SaveError extends Error {
  constructor(message: string, readonly status: number) {
    super(message)
  }
}

async function request<T>(init?: RequestInit, query = ''): Promise<T> {
  const response = await fetch(`${ENDPOINT}${query}`, { credentials: 'same-origin', ...init })
  const type = response.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) throw new SaveError('Account saving is not available here. Export the project as a file instead.', response.status)
  const body = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new SaveError(body.error ?? 'The server could not complete that request.', response.status)
  return body
}

export async function accountState(): Promise<AccountState> {
  try {
    const body = await request<{ signedIn: boolean; allowed: boolean; accountKey?: string }>()
    const key = body.signedIn && typeof body.accountKey === 'string' && /^[0-9a-f]{32}$/.test(body.accountKey) ? body.accountKey : ANONYMOUS_RECOVERY
    return { reachable: true, signedIn: body.signedIn, allowed: body.allowed, accountKey: key }
  } catch {
    return { reachable: false, signedIn: false, allowed: false, accountKey: ANONYMOUS_RECOVERY }
  }
}

export async function listProjects(accountKey: string): Promise<ProjectSummary[]> {
  const body = await request<{ projects: ProjectSummary[] }>(undefined, `?account=${accountKey}`)
  return body.projects
}

export async function openProject(id: string, accountKey: string): Promise<{ id: string; document: unknown }> {
  const body = await request<{ project: { id: string; document: unknown } }>(undefined, `?account=${accountKey}&id=${encodeURIComponent(id)}`)
  return body.project
}


/** `accountKey` is the opaque tag of the account this page opened under; the server refuses a mismatch (409). */
export async function saveProject(id: string | null, accountKey: string, document: ProjectDocument): Promise<{ id: string; updatedAt: number }> {
  const response = await fetch(ENDPOINT, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(id ? { action: 'save', id, accountKey, document } : { action: 'save', accountKey, document }),
  })
  const type = response.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) throw new SaveError('Account saving is not available here. Export the project as a file instead.', response.status)
  const body = (await response.json()) as { id?: string; updatedAt?: number; error?: string }
  if (!response.ok || !body.id || typeof body.updatedAt !== 'number') throw new SaveError(body.error ?? 'The server could not complete that request.', response.status)
  return { id: body.id, updatedAt: body.updatedAt }
}

export async function deleteProject(id: string, accountKey: string): Promise<ProjectSummary[]> {
  const body = await request<{ projects: ProjectSummary[] }>({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete', id, accountKey }),
  })
  return body.projects
}

export function exportText(document: ProjectDocument) {
  return JSON.stringify(projectFile(document))
}

export function importText(text: string) {
  return parseProjectFile(text)
}

// The recovery draft is a convenience copy for crashes and reloads, never the saved project. Each account's
// draft lives under its own opaque key (see accountKey in src/server/routes/homebuilder.ts).
export function writeRecovery(owner: string, draft: RecoveryDraft) {
  try {
    localStorage.setItem(RECOVERY_PREFIX + owner, JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

export function readRecovery(owner: string): RecoveryDraft | null {
  try {
    localStorage.removeItem(LEGACY_RECOVERY_KEY)
    const raw = localStorage.getItem(RECOVERY_PREFIX + owner)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<RecoveryDraft>
    if (typeof parsed.savedAt !== 'number' || !parsed.document) return null
    const checked = parseProjectFile(JSON.stringify(parsed.document))
    if (!checked.ok) return null
    return { savedAt: parsed.savedAt, projectId: typeof parsed.projectId === 'string' ? parsed.projectId : null, document: checked.document }
  } catch {
    return null
  }
}

export function clearRecovery(owner: string) {
  try {
    localStorage.removeItem(RECOVERY_PREFIX + owner)
  } catch {}
}
