import { useCallback, useEffect, useState } from 'react'
import { Activity, ExternalLink, LoaderCircle, Play, RotateCcw, SquareArrowOutUpRight } from 'lucide-react'
import { agoText as ago, hostActionLabels, hostCommandStatus as commandStatus, hostHealth as health, type HostAction, type HostView } from '@/lib/axiom-host'

const POLL_MS = 5000

function span(ms: number) {
  const minutes = Math.floor(ms / 60_000)
  if (minutes < 1) return 'under a minute'
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  return hours < 48 ? `${hours} h ${minutes % 60} min` : `${Math.floor(hours / 24)} days`
}

export function TrackerHostCard() {
  const [view, setView] = useState<HostView | null>(null)
  const [hidden, setHidden] = useState(false)
  const [error, setError] = useState('')
  const [sending, setSending] = useState<HostAction | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/admin/axiom/host', { headers: { Accept: 'application/json' } })
      if (response.status === 403) { setHidden(true); return }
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
  if (!view) return <section className="change-credits tracker-host" aria-label="Axiom tracker">
    {error ? <p role="alert" className="change-error">{error}</p> : <p role="status">Checking the Axiom tracker…</p>}
  </section>

  const state = health(view)
  const tracker = view.report?.apps.find(app => app.name === 'axiom-worker')
  const command = view.command
  const busy = sending !== null || command?.status === 'pending' || command?.status === 'running'
  return <section className="change-credits tracker-host" aria-label="Axiom tracker">
    <div className="change-credits-main">
      <Activity size={18} aria-hidden="true"/>
      <div>
        <span className="change-credits-label">Axiom tracker</span>
        <strong className={`tracker-host-state is-${state.tone}`}>{state.label}</strong>
      </div>
      <div className="tracker-host-actions">
        <button type="button" onClick={() => void send('start')} disabled={busy}>{sending === 'start' ? <LoaderCircle className="spin" size={14}/> : <Play size={14}/>} {hostActionLabels.start}</button>
        <button type="button" onClick={() => void send('restart')} disabled={busy}>{sending === 'restart' ? <LoaderCircle className="spin" size={14}/> : <RotateCcw size={14}/>} {hostActionLabels.restart}</button>
        <button type="button" onClick={() => void send('open-pulse')} disabled={busy}>{sending === 'open-pulse' ? <LoaderCircle className="spin" size={14}/> : <SquareArrowOutUpRight size={14}/>} {hostActionLabels['open-pulse']}</button>
      </div>
    </div>
    <p className="change-credits-note">{state.hint}</p>
    {error && <p role="alert" className="change-error">{error}</p>}
    <dl className="change-credits-stats">
      <div><dt>Tracker PC</dt><dd>{view.report?.host ?? 'Never checked in'}{view.reportedAt !== null && ` · checked in ${ago(view.now - view.reportedAt)}`}</dd></div>
      <div><dt>Tracker</dt><dd>{tracker ? `${tracker.status}${tracker.status === 'online' ? `, up ${span(tracker.uptimeMs)}` : ''} · ${tracker.restarts} restarts${tracker.memoryMb !== null ? ` · ${tracker.memoryMb} MB` : ''}` : 'not in PM2'}</dd></div>
      <div><dt>Coins on the Radar</dt><dd>{view.feed.coins}{view.feed.at !== null && ` · sent ${ago(view.now - view.feed.at)}`}</dd></div>
      {view.report?.lastAction && <div><dt>Last fix</dt><dd>{view.report.lastAction.reason}: {view.report.lastAction.outcome} · {ago(view.now - view.report.lastAction.at)}</dd></div>}
    </dl>
    {command && <p className={`tracker-host-command is-${command.status}`} role="status">
      {busy && <LoaderCircle className="spin" size={14} aria-hidden="true"/>} {hostActionLabels[command.action]}, asked {ago(view.now - command.requestedAt)}: {commandStatus[command.status]}{command.output ? ` — ${command.output}` : ''}
    </p>}
    <a className="tracker-host-link" href="/axiom-radar">Open the Axiom Radar <ExternalLink size={12}/></a>
  </section>
}
