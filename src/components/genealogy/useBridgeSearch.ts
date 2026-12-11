import { useEffect, useRef, useState } from 'react'
import { mergeCandidates, type SearchCandidate } from '../../lib/genealogy/candidates'
import { getFrom } from './api'

export const BRIDGE_POLL_MS = 3_000
export const BRIDGE_POLL_LIMIT_MS = 10 * 60_000

export type BridgePollState = 'idle' | 'waiting' | 'running' | 'done' | 'failed' | 'gave-up' | 'paused-hidden'

type BridgeView = { status: string; candidates: SearchCandidate[]; online: boolean; researches: boolean; pausedUntil: number | null; error: string | null }

/**
 * Polls a PC search job every 3 s for up to 10 minutes and merges its candidates into the list as they arrive.
 * Polling pauses while the page is hidden and picks up again when it is shown.
 */
export function useBridgeSearch(jobId: string | null, initial: SearchCandidate[], initialOnline: boolean) {
  const [candidates, setCandidates] = useState<SearchCandidate[]>(initial)
  const [state, setState] = useState<BridgePollState>(jobId ? 'waiting' : 'idle')
  const [online, setOnline] = useState(initialOnline)
  const [pausedUntil, setPausedUntil] = useState<number | null>(null)
  const [error, setError] = useState<string | null>(null)
  const started = useRef(Date.now())

  useEffect(() => { setCandidates(initial); setOnline(initialOnline) }, [initial, initialOnline])

  useEffect(() => {
    if (!jobId) { setState('idle'); return }
    started.current = Date.now()
    setState('waiting')
    setError(null)
    let stopped = false
    let hidden = false
    let timer: number | undefined
    const schedule = () => { if (!stopped) timer = window.setTimeout(step, BRIDGE_POLL_MS) }
    const step = async () => {
      if (stopped) return
      if (Date.now() - started.current > BRIDGE_POLL_LIMIT_MS) { setState('gave-up'); return }
      if (document.visibilityState !== 'visible') { hidden = true; setState('paused-hidden'); return }
      try {
        const view = await getFrom<BridgeView>(`/api/genealogy/bridge?job=${encodeURIComponent(jobId)}`)
        if (stopped) return
        setOnline(view.online && view.researches)
        setPausedUntil(view.pausedUntil)
        if (view.status === 'done') { setCandidates(current => mergeCandidates(current, view.candidates)); setState('done'); return }
        if (view.status === 'failed' || view.status === 'cancelled') { setError(view.error); setState('failed'); return }
        setState(view.status === 'running' ? 'running' : 'waiting')
      } catch {
        if (stopped) return
      }
      schedule()
    }
    const onVisible = () => {
      if (document.visibilityState !== 'visible' || stopped || !hidden) return
      hidden = false
      setState('waiting')
      window.clearTimeout(timer)
      timer = window.setTimeout(step, 0)
    }
    document.addEventListener('visibilitychange', onVisible)
    timer = window.setTimeout(step, BRIDGE_POLL_MS)
    return () => { stopped = true; window.clearTimeout(timer); document.removeEventListener('visibilitychange', onVisible) }
  }, [jobId])

  return { candidates, state, online, pausedUntil, error }
}
