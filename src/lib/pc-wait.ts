import type { Creation } from './studio-types'
import type { PcImageJob } from './pc-images'

type JobState = { online: boolean; job: PcImageJob; item: Creation | null }

const pollMs = 3000
const giveUpMs = 15 * 60_000

/**
 * Waits for a picture the Image Studio sent to the owner's PC and returns the studio creation it became.
 * `onStatus` hears a short line about where it is (waiting for the PC, making it).
 */
export async function waitForPcPicture(jobId: string, onStatus: (line: string) => void, signal?: AbortSignal): Promise<Creation> {
  const started = Date.now()
  for (;;) {
    if (signal?.aborted) throw new Error('Stopped waiting for your PC.')
    const response = await fetch(`/api/pc-images?job=${encodeURIComponent(jobId)}`, { headers: { Accept: 'application/json' }, signal })
    const result = await response.json().catch(() => ({ error: 'Your PC picture could not be checked.' })) as JobState & { error?: string }
    if (!response.ok) throw new Error(result.error ?? 'Your PC picture could not be checked.')
    const { job, item, online } = result
    if (job.status === 'done' && item) return item
    if (job.status === 'failed') throw new Error(job.error ?? 'Your PC could not make that picture.')
    if (job.status === 'cancelled') throw new Error('That picture was cancelled.')
    onStatus(job.status === 'running' ? 'Your PC is making it now…' : online ? 'Sent to your PC. It starts in a few seconds…' : 'Waiting for your PC to come online. The picture starts as soon as it checks in.')
    if (Date.now() - started > giveUpMs) throw new Error('Your PC has not finished yet. The picture will appear in Admin → PC images when it is done.')
    await new Promise(next => setTimeout(next, pollMs))
  }
}
