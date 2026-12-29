import type { MapRoute, Project } from '@/lib/tiktok/project'

export type TracerState = { ready: boolean; time: number; total: number; running: boolean; stops: number; found: number; miles: number; first: string; counties: string[]; status: string }
export type ExportResult = { video: Blob; watch: Blob | null; cover: Blob | null; info: { seconds: number; width: number; height: number; fps: number; bytes: number; mbps: number; audio: string | null; stops: number } }
export type Tracer = {
  apply: (project: Project, route?: MapRoute | null) => Promise<boolean>
  exportVideo: (options?: { trackBytes?: ArrayBuffer | null; watch?: boolean }) => Promise<ExportResult>
  sound: (trackBytes?: ArrayBuffer | null) => Promise<AudioBuffer | null>
  state: () => TracerState; stop: () => void; play: () => void; pause: () => void; seek: (time: number) => void
  route: () => MapRoute | null; builtIn: (search: string) => boolean; parse: (search: string) => { title: string; place: string; known: boolean }
  watch: (listener: (kind: 'status' | 'time' | 'ready' | 'progress', detail: Record<string, unknown>) => void) => () => void
}

export async function studio<T>(query = '', body?: unknown): Promise<T> {
  const response = await fetch(`/api/tiktok${query}`, body === undefined ? { headers: { Accept: 'application/json' } } : { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  const result = await response.json().catch(() => ({ error: 'The studio did not answer. Try again.' })) as T & { error?: string }
  if (!response.ok) throw new Error(result.error ?? 'That did not go through.')
  return result
}

export const problem = (failure: unknown) => failure instanceof Error ? failure.message : 'That did not go through.'

export function ago(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`
}
export function clock(seconds: number) {
  const whole = Math.floor(seconds + 0.05)
  return `${Math.floor(whole / 60)}:${String(whole % 60).padStart(2, '0')}`
}
export const megabytes = (bytes: number) => `${Math.max(1, Math.round(bytes / 1_048_576)).toLocaleString('en-US')} MB`
