import { parseProjectFile, projectFile } from '../../shared/project'
import type { ProjectDocument, ProjectSummary } from '../../shared/project'

const RECOVERY_KEY = 'tl-homebuilder-recovery'
const ENDPOINT = '/api/homebuilder-projects'

export type AccountState = { reachable: boolean; signedIn: boolean; allowed: boolean }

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
    const body = await request<{ signedIn: boolean; allowed: boolean }>()
    return { reachable: true, signedIn: body.signedIn, allowed: body.allowed }
  } catch {
    return { reachable: false, signedIn: false, allowed: false }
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
  return `${JSON.stringify(projectFile(document), null, 2)}\n`
}

export function importText(text: string) {
  return parseProjectFile(text)
}

export function writeRecovery(draft: RecoveryDraft) {
  try {
    localStorage.setItem(RECOVERY_KEY, JSON.stringify(draft))
    return true
  } catch {
    return false
  }
}

export function readRecovery(): RecoveryDraft | null {
  try {
    const raw = localStorage.getItem(RECOVERY_KEY)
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

export function clearRecovery() {
  try {
    localStorage.removeItem(RECOVERY_KEY)
  } catch {}
}
