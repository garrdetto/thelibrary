export const pcImageAspects = ['1:1', '3:4', '4:3', '9:16', '16:9', '21:9'] as const
export type PcImageAspect = (typeof pcImageAspects)[number]

export const pcImageEngines = ['claude', 'chatgpt', 'gemini'] as const
export type PcImageEngine = (typeof pcImageEngines)[number]

export const pcImageEngineLabels: Record<PcImageEngine, { label: string; hint: string }> = {
  claude: { label: 'Claude draws it', hint: 'Claude Code draws it as vector art and your PC turns it into a PNG. Clean illustrations, icons and diagrams, on your Claude plan.' },
  chatgpt: { label: 'ChatGPT makes it', hint: 'Codex on your PC makes it with ChatGPT image generation, on your ChatGPT plan. Photos, paintings and edits.' },
  gemini: { label: 'Gemini makes it', hint: 'The Antigravity agent on your PC makes it with Gemini image generation, on your Google plan. Antigravity opens on the PC if it is closed.' },
}

/** What a PC worker can report it can do: the picture engines plus `genealogy` (ChatGPT web research through Codex, worker 1.3.0 and later). */
export const pcWorkerEngines = [...pcImageEngines, 'genealogy', 'excel'] as const
export type PcWorkerEngine = (typeof pcWorkerEngines)[number]

export function pcWorkerEngineLabel(engine: string) {
  if (engine === 'genealogy') return 'Genealogy research'
  if (engine === 'excel') return 'Excel workbench'
  return engine in pcImageEngineLabels ? pcImageEngineLabels[engine as PcImageEngine].label : engine
}

/** How the Image Studio makes a picture: on the site, or on the owner's PC with one of their own subscriptions. */
export const studioRenderers = ['site', 'pc-chatgpt', 'pc-gemini', 'pc-claude'] as const
export type StudioRenderer = (typeof studioRenderers)[number]
export const studioRendererLabels: Record<StudioRenderer, string> = {
  site: 'This site',
  'pc-chatgpt': 'My PC · ChatGPT',
  'pc-gemini': 'My PC · Gemini',
  'pc-claude': 'My PC · Claude draws',
}
export const rendererEngine: Record<Exclude<StudioRenderer, 'site'>, PcImageEngine> = { 'pc-chatgpt': 'chatgpt', 'pc-gemini': 'gemini', 'pc-claude': 'claude' }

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
  fromStudio: boolean
  /** A Short Track Showdown paint job: Claude Code writes the art direction, ChatGPT paints the vehicle's layout sheet. */
  paint?: boolean
  createdAt: number
  startedAt: number | null
  finishedAt: number | null
}

export type PcHostReport = { host: string; version: string; claude: string | null; engines: PcWorkerEngine[]; busy: string | null }

export type PcImagesView = {
  now: number
  online: boolean
  checkedInAt: number | null
  report: PcHostReport | null
  jobs: PcImageJob[]
}

export const pcImageStatusLabels: Record<PcImageStatus, string> = {
  queued: 'Waiting for your PC',
  running: 'Your PC is making it',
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
