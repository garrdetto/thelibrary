import type { Tree, TreeSnapshot } from '../../lib/genealogy/types'

export class GenealogyApiError extends Error {
  constructor(public status: number, message: string) {
    super(message)
  }
}

async function call<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(path, { ...init, headers: { Accept: 'application/json', ...(init?.body ? { 'Content-Type': 'application/json' } : {}), ...init?.headers } })
  const body = await response.json().catch(() => ({})) as { error?: string } & T
  if (!response.ok) throw new GenealogyApiError(response.status, body.error ?? 'Something went wrong. Please try again.')
  return body
}

export const getAccess = () => call<{ ok: true; username: string; isOwner: boolean }>('/api/genealogy/access')
export const getTrees = () => call<{ trees: Tree[] }>('/api/genealogy/trees').then(result => result.trees)
export const getTree = (id: string) => call<{ snapshot: TreeSnapshot }>(`/api/genealogy/tree?id=${encodeURIComponent(id)}`).then(result => result.snapshot)

export function postAction<T = { snapshot: TreeSnapshot }>(body: Record<string, unknown>) {
  return call<T>('/api/genealogy/action', { method: 'POST', body: JSON.stringify(body) })
}

export function postTo<T>(path: string, body: Record<string, unknown>) {
  return call<T>(path, { method: 'POST', body: JSON.stringify(body) })
}

export function getFrom<T>(path: string) {
  return call<T>(path)
}
