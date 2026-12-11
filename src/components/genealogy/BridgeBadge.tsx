import { Cpu } from 'lucide-react'
import type { BridgeStatus, JobSummary } from '../../lib/genealogy/types'

const time = (at: number) => new Date(at).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })

/** The PC bridge in the tree header: online (checked in within 45 s) or offline, paused after a usage limit, and its queue. */
export function BridgeBadge({ bridge, jobs }: { bridge: BridgeStatus | null | undefined; jobs: JobSummary }) {
  if (!bridge) return null
  const paused = bridge.pausedUntil != null && bridge.pausedUntil > Date.now()
  const online = bridge.online && bridge.researches
  const state = !bridge.online ? 'PC offline' : !bridge.researches ? `PC online (worker ${bridge.version ?? 'unknown'} cannot research; update to 1.3.0)` : paused ? `PC paused until ${time(bridge.pausedUntil!)} (ChatGPT usage limit)` : 'PC online'
  const queue = [bridge.running ? `${bridge.running} researching` : '', bridge.queued ? `${bridge.queued} queued` : '', jobs.waiting ? `${jobs.waiting} waiting for PC` : ''].filter(Boolean).join(' · ')
  return <span className={`gn-bridge${online && !paused ? ' is-online' : ''}${paused ? ' is-paused' : ''}`} role="status" aria-live="polite" title={bridge.checkedInAt ? `Last check-in ${time(bridge.checkedInAt)}` : 'Your PC has not checked in yet'}>
    <span className="gn-bridge-dot" aria-hidden/><Cpu size={13} aria-hidden/>{state}{queue ? ` · ${queue}` : ''}
  </span>
}
