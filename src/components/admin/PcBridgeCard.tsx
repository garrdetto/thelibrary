import { useState } from 'react'
import type { FormEvent } from 'react'
import { LoaderCircle, MonitorCheck } from 'lucide-react'

export type PcInfo = { connected: boolean; online: boolean; signedIn: boolean; host: string | null; checkedInAt: number | null }

export function pcState(pc: PcInfo) {
  if (!pc.connected) return { tone: 'warn', label: 'Not connected', hint: 'On your PC, open "Start Site Changes Bridge" in Projects\\thelibrary-site-changes\\scripts\\site-changes, then paste the key it shows. Each request then opens a new Claude Code chat on that PC.' }
  if (!pc.online) return { tone: 'warn', label: 'Not answering', hint: 'Check that your PC is awake and signed in to Windows. The bridge starts by itself there; to restart it, open "Start Site Changes Bridge" in Projects\\thelibrary-site-changes\\scripts\\site-changes. Until then, requests run on GitHub.' }
  if (!pc.signedIn) return { tone: 'warn', label: 'Claude Code is not signed in', hint: 'It needs its own sign-in on your PC, separate from the Claude app: run "node scripts/site-changes/bridge.mjs login" there in Projects\\thelibrary-site-changes. Until then, requests run on GitHub.' }
  return { tone: 'good', label: 'Connected', hint: 'Each request opens a new Claude Code chat on this PC, one at a time, and can run any command there. Only your own requests reach it.' }
}

export function PcBridgeCard({ pc, onConnect, onDisconnect }: { pc: PcInfo; onConnect: (code: string) => Promise<void>; onDisconnect: () => Promise<void> }) {
  const [code, setCode] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const state = pcState(pc)

  async function save(work: () => Promise<void>) {
    setSaving(true); setError('')
    try { await work(); setCode('') }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'That could not be saved.') }
    finally { setSaving(false) }
  }
  function connect(event: FormEvent) {
    event.preventDefault()
    void save(() => onConnect(code))
  }
  function disconnect() {
    if (window.confirm('Disconnect this PC? Anything it is working on stops.')) void save(onDisconnect)
  }

  return <section className="change-credits" aria-label="Your PC">
    <div className="change-credits-main">
      <MonitorCheck size={18} aria-hidden="true"/>
      <div>
        <span className="change-credits-label">Your PC{pc.connected && pc.host ? ` · ${pc.host}` : ''}</span>
        <strong className={`tracker-host-state is-${state.tone}`} role="status">{state.label}</strong>
      </div>
      {pc.connected && <button type="button" onClick={disconnect} disabled={saving}>Disconnect</button>}
    </div>
    {!pc.connected && <form className="change-credits-form" onSubmit={connect}>
      <label>Key from your PC<span className="change-dollar"><input style={{ width: 230 }} value={code} onChange={event => setCode(event.target.value)} placeholder="XXXX-XXXX-XXXX-XXXX" maxLength={60} autoComplete="off" spellCheck={false}/></span></label>
      <button type="submit" disabled={saving || !code.trim()}>{saving && <LoaderCircle className="spin" size={14} aria-hidden="true"/>} Connect</button>
    </form>}
    {error && <p role="alert" className="change-error">{error}</p>}
    <p className="change-credits-note">{state.hint}</p>
  </section>
}
