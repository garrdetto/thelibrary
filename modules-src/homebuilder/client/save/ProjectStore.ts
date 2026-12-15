import { parseProjectFile, projectFile } from '../../shared/project'
import type { ProjectDocument, ProjectSummary } from '../../shared/project'

const RECOVERY_PREFIX = 'tl-homebuilder-recovery:'
const LEGACY_RECOVERY_KEY = 'tl-homebuilder-recovery'
/** Drafts written signed out, or where the account API cannot be reached, never mix with an account's drafts. */
export const ANONYMOUS_RECOVERY = 'anonymous'
const ENDPOINT = '/api/homebuilder-projects'

export type AccountState = { reachable: boolean; signedIn: boolean; allowed: boolean; recoveryKey: string }

export type RecoveryDraft = { savedAt: number; projectId: string | null; document: ProjectDocument }

async function request<T>(init?: RequestInit, query = ''): Promise<T> {
  const response = await fetch(`${ENDPOINT}${query}`, { credentials: 'same-origin', ...init })
  const type = response.headers.get('content-type') ?? ''
  if (!type.includes('application/json')) throw new Error('Account saving is not available here. Export the project as a file instead.')
  const body = (await response.json()) as T & { error?: string }
  if (!response.ok) throw new Error(body.error ?? 'The server could not complete that request.')
  return body
}

export async function accountState(): Promise<AccountState> {
  try {
    const body = await request<{ signedIn: boolean; allowed: boolean; recoveryKey?: string }>()
    const key = body.signedIn && typeof body.recoveryKey === 'string' && /^[0-9a-f]{32}$/.test(body.recoveryKey) ? body.recoveryKey : ANONYMOUS_RECOVERY
    return { reachable: true, signedIn: body.signedIn, allowed: body.allowed, recoveryKey: key }
  } catch {
    return { reachable: false, signedIn: false, allowed: false, recoveryKey: ANONYMOUS_RECOVERY }
  }
}

export async function listProjects(): Promise<ProjectSummary[]> {
  const body = await request<{ projects: ProjectSummary[] }>()
  return body.projects
}

export async function openProject(id: string): Promise<{ id: string; document: unknown }> {
  const body = await request<{ project: { id: string; document: unknown } }>(undefined, `?id=${encodeURIComponent(id)}`)
  return body.project
}

export async function saveProject(id: string | null, document: ProjectDocument): Promise<{ id: string; updatedAt: number }> {
  return request<{ id: string; updatedAt: number }>({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(id ? { action: 'save', id, document } : { action: 'save', document }),
  })
}

export async function deleteProject(id: string): Promise<ProjectSummary[]> {
  const body = await request<{ projects: ProjectSummary[] }>({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action: 'delete', id }),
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
// draft lives under its own opaque key (see recoveryKey in src/server/routes/homebuilder.ts).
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
