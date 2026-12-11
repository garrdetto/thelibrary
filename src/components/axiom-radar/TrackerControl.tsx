import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { ChevronDown, LoaderCircle, Play, Power, RotateCcw, SquareArrowOutUpRight } from 'lucide-react'
import { agoText, hostActionLabels, hostCommandStatus, hostHealth, type HostAction, type HostView } from '@/lib/axiom-host'

const POLL_MS = 5_000

/**
 * The tracker PC's controls on the Radar itself (owner only; hidden for everyone else by the 403): its state, and Restart,
 * Turn on and Open Pulse, which the PC's watchdog picks up within about 5 seconds. Restart also repairs a hung PM2.
 */
export function TrackerControl() {
  const [view, setView] = useState<HostView | null>(null)
  const [hidden, setHidden] = useState(false)
  const [open, setOpen] = useState(false)
  const [error, setError] = useState('')
  const [sending, setSending] = useState<HostAction | null>(null)
  const wrapRef = useRef<HTMLDivElement>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/axiom/host', { headers: { Accept: 'application/json' } })
      if (response.status === 403 || response.status === 401) { setHidden(true); return }
      const result = await response.json().catch(() => ({ error: 'The tracker status could not be read.' }))
      if (!response.ok) throw new Error((result as { error?: string }).error ?? 'The tracker status is unavailable.')
      setView(result as HostView)
      setError('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The tracker status is unavailable.') }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  useEffect(() => {
    if (!open) return
    const onDown = (event: MouseEvent) => { if (wrapRef.current && !wrapRef.current.contains(event.target as Node)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') setOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('mousedown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])

  const send = async (action: HostAction) => {
    setSending(action)
    try {
      const response = await fetch('/api/admin/axiom/host/command', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action }) })
      const result = await response.json().catch(() => ({ error: 'The command could not be sent.' }))
      if (!response.ok) throw new Error((result as { error?: string }).error ?? 'The command could not be sent.')
      setView(result as HostView)
      setError('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The command could not be sent.') }
    finally { setSending(null) }
  }

  if (hidden) return null
  const state = view ? hostHealth(view) : null
  const command = view?.command ?? null
  const busy = sending !== null || command?.status === 'pending' || command?.status === 'running'
  const button = (action: HostAction, icon: ReactNode) => <button type="button" onClick={() => void send(action)} disabled={busy || !view}>
    {sending === action ? <LoaderCircle className="spin" size={14} aria-hidden="true"/> : icon} {hostActionLabels[action]}
  </button>
  return <div className="radar-tracker-control" ref={wrapRef}>
    <button type="button" className={`radar-tracker-toggle is-${state?.tone ?? 'warn'}`} aria-expanded={open} aria-controls="radar-tracker-panel" onClick={() => setOpen(value => !value)} title="Tracker on this PC">
      {busy ? <LoaderCircle className="spin" size={13} aria-hidden="true"/> : <Power size={13} aria-hidden="true"/>}
      <span>{busy ? 'Working…' : state ? `Tracker: ${state.label}` : 'Tracker'}</span>
      <ChevronDown size={13} aria-hidden="true" className={open ? 'open' : ''}/>
    </button>
    <button type="button" className="radar-tracker-quick" onClick={() => void send('restart')} disabled={busy || !view} title="Restart the tracker on the PC (also repairs a stuck PM2)">
      {sending === 'restart' ? <LoaderCircle className="spin" size={13} aria-hidden="true"/> : <RotateCcw size={13} aria-hidden="true"/>} Restart
    </button>
    {open && <div id="radar-tracker-panel" className="radar-tracker-panel" role="region" aria-label="Tracker on the PC">
      {state && <p className={`radar-tracker-state is-${state.tone}`}><strong>{state.label}</strong> {state.hint}</p>}
      <div className="radar-tracker-actions">
        {button('restart', <RotateCcw size={14} aria-hidden="true"/>)}
        {button('start', <Play size={14} aria-hidden="true"/>)}
        {button('open-pulse', <SquareArrowOutUpRight size={14} aria-hidden="true"/>)}
      </div>
      {view && <p className="radar-tracker-meta">{view.report?.host ?? 'PC never checked in'}{view.reportedAt !== null ? ` · checked in ${agoText(view.now - view.reportedAt)}` : ''} · {view.feed.coins} coins{view.feed.at !== null ? `, sent ${agoText(view.now - view.feed.at)}` : ''}</p>}
      {command && <p className={`radar-tracker-command is-${command.status}`} role="status">{hostActionLabels[command.action]}, asked {agoText(view!.now - command.requestedAt)}: {hostCommandStatus[command.status]}{command.output ? ` — ${command.output}` : ''}</p>}
      {error && <p role="alert" className="radar-inline-error">{error}</p>}
    </div>}
  </div>
}
