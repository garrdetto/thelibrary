export const pcImageAspects = ['1:1', '3:4', '4:3', '9:16', '16:9', '21:9'] as const
export type PcImageAspect = (typeof pcImageAspects)[number]

export const pcImageEngines = ['claude', 'gemini'] as const
export type PcImageEngine = (typeof pcImageEngines)[number]

export const pcImageEngineLabels: Record<PcImageEngine, { label: string; hint: string }> = {
  claude: { label: 'Claude draws it', hint: 'Claude draws the picture itself as vector art and your PC turns it into a PNG. Clean illustrations, icons, logos-style art and diagrams. Needs nothing but Claude Code.' },
  gemini: { label: 'Gemini paints it', hint: 'Claude writes a detailed prompt and Gemini paints it through ai-bridges with your own key. Photo-real and painted pictures.' },
}

export const pcImageStatuses = ['queued', 'running', 'done', 'failed', 'cancelled'] as const
export type PcImageStatus = (typeof pcImageStatuses)[number]

export const pcImageMaxCount = 4
export const pcImagePromptMax = 2_000
export const pcHostOnlineWindowMs = 45_000
export const pcJobSilentMs = 3 * 60_000

export type PcImageFile = { key: string; type: string; bytes: number }

export type PcImageJob = {
  id: string
  prompt: string
  aspect: PcImageAspect
  engine: PcImageEngine
  count: number
  status: PcImageStatus
  note: string | null
  error: string | null
  images: Array<{ url: string; type: string; bytes: number }>
  costUsd: number | null
  host: string | null
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

export type PcHostReport = { host: string; version: string; claude: string | null; engines: PcImageEngine[]; busy: string | null }

export type PcImagesView = {
  now: number
  online: boolean
  checkedInAt: number | null
  report: PcHostReport | null
  jobs: PcImageJob[]
}

export const pcImageStatusLabels: Record<PcImageStatus, string> = {
  queued: 'Waiting for your PC',
  running: 'Claude is making it on your PC',
  done: 'Done',
  failed: 'Failed',
  cancelled: 'Cancelled',
}

/** True when a running job has gone quiet for long enough that the PC must have lost it (closed, asleep or restarted). */
export function pcJobLost(job: { status: string; heartbeat_at: number | null; started_at: number | null }, now: number) {
  if (job.status !== 'running') return false
  const last = job.heartbeat_at ?? job.started_at ?? 0
  return now - last > pcJobSilentMs
}
