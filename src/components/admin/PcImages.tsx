import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Download, LoaderCircle, Monitor, RotateCcw, Send, Trash2, X } from 'lucide-react'
import { pcImageAspects, pcImageEngineLabels, pcImageEngines, pcWorkerEngineLabel, pcImageMaxCount, pcImagePromptMax, pcImageStatusLabels, type PcImageAspect, type PcImageEngine, type PcImageJob, type PcImagesView } from '@/lib/pc-images'

const POLL_MS = 4000

function ago(ms: number) {
  const seconds = Math.max(0, Math.round(ms / 1000))
  if (seconds < 60) return `${seconds}s ago`
  const minutes = Math.round(seconds / 60)
  if (minutes < 60) return `${minutes} min ago`
  const hours = Math.round(minutes / 60)
  return hours < 48 ? `${hours} h ago` : `${Math.round(hours / 24)} days ago`
}

function took(job: PcImageJob) {
  if (!job.startedAt || !job.finishedAt) return null
  const seconds = Math.max(1, Math.round((job.finishedAt - job.startedAt) / 1000))
  return seconds < 90 ? `${seconds}s` : `${Math.round(seconds / 60)} min`
}

function fileName(job: PcImageJob, index: number, type: string) {
  const words = job.prompt.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 40) || 'picture'
  return `${words}${job.images.length > 1 ? `-${index + 1}` : ''}.${type === 'image/jpeg' ? 'jpg' : type === 'image/webp' ? 'webp' : 'png'}`
}

function hostState(view: PcImagesView) {
  if (!view.checkedInAt) return { tone: 'bad', label: 'Not connected yet', hint: 'Your PC has never checked in. Run the one-time setup on the PC (below) and it connects within a few seconds.' }
  if (!view.online) return { tone: 'bad', label: 'PC offline', hint: `Your PC last checked in ${ago(view.now - view.checkedInAt)}. It may be asleep or off. Requests wait here and start as soon as it is back.` }
  if (!view.report?.claude) return { tone: 'bad', label: 'Claude Code not found', hint: 'Your PC is connected but could not find Claude Code. Install it or sign in on the PC.' }
  if (view.report.busy) return { tone: 'good', label: 'Working', hint: 'Your PC is working on a request right now.' }
  return { tone: 'good', label: 'Connected', hint: `Your PC is ready: ${view.report.engines.map(pcWorkerEngineLabel).join(', ') || 'no picture tools found'}. The Image Studio can send pictures here too (Make it with → My PC).` }
}

export default function PcImages() {
  const [view, setView] = useState<PcImagesView | null>(null)
  const [denied, setDenied] = useState('')
  const [error, setError] = useState('')
  const [prompt, setPrompt] = useState('')
  const [aspect, setAspect] = useState<PcImageAspect>('1:1')
  const [count, setCount] = useState(1)
  const [engine, setEngine] = useState<PcImageEngine>('claude')
  const [busy, setBusy] = useState<string | null>(null)

  const load = useCallback(async () => {
    try {
      const response = await fetch('/api/pc-images', { headers: { Accept: 'application/json' } })
      const result = await response.json().catch(() => ({ error: 'Your PC pictures could not be read.' }))
      if (response.status === 403) { setDenied((result as { error?: string }).error ?? 'Only the owner can use this.'); return }
      if (!response.ok) throw new Error((result as { error?: string }).error ?? 'Your PC pictures are unavailable.')
      setView(result as PcImagesView)
      setError('')
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'Your PC pictures are unavailable.') }
  }, [])

  useEffect(() => {
    void load()
    const timer = window.setInterval(() => { if (!document.hidden) void load() }, POLL_MS)
    return () => window.clearInterval(timer)
  }, [load])

  const post = async (body: Record<string, unknown>, tag: string) => {
    setBusy(tag)
    try {
      const response = await fetch('/api/pc-images', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      const result = await response.json().catch(() => ({ error: 'That did not go through.' }))
      if (!response.ok) throw new Error((result as { error?: string }).error ?? 'That did not go through.')
      setView(result as PcImagesView)
      setError('')
      return true
    } catch (failure) {
      setError(failure instanceof Error ? failure.message : 'That did not go through.')
      return false
    } finally { setBusy(null) }
  }

  const submit = async (event: FormEvent) => {
    event.preventDefault()
    if (prompt.trim().length < 3) { setError('Describe the picture in a few words.'); return }
    if (await post({ action: 'create', prompt: prompt.trim(), aspect, engine, count }, 'create')) setPrompt('')
  }

  const remove = (job: PcImageJob) => {
    if (!window.confirm('Delete this request and its pictures? This cannot be undone.')) return
    void post({ action: 'delete', id: job.id }, job.id)
  }

  if (denied) return <p className="adm-empty">{denied}</p>
  if (!view) return error ? <p role="alert" className="adm-error">{error}</p> : <p className="race-loading" role="status"><LoaderCircle className="spin" size={18}/> Checking your PC…</p>

  const state = hostState(view)
  const missing = view.report ? pcImageEngines.filter(option => !view.report!.engines.includes(option)) : []
  return <div className="pci">
    <section className="adm-card pci-host" aria-label="Your PC">
      <div className="pci-host-main">
        <span className="adm-stat-icon"><Monitor size={18} aria-hidden="true"/></span>
        <div>
          <span className="pci-label">Your PC</span>
          <strong className={`pci-state is-${state.tone}`}>{state.label}</strong>
        </div>
        {view.report && <span className="pci-host-name">{view.report.host}{view.checkedInAt !== null && ` · checked in ${ago(view.now - view.checkedInAt)}`}</span>}
      </div>
      <p className="adm-help">{state.hint}</p>
      {!view.checkedInAt && <details className="pci-setup" open>
        <summary>One-time setup on the PC</summary>
        <p>In PowerShell on the PC, from <code>C:\dev\thelibrary-axiom-radar</code> (it already holds the site token), run:</p>
        <pre><code>git fetch; git merge --ff-only origin/main{'\n'}powershell -ExecutionPolicy Bypass -File scripts\pc-bridge\autostart.ps1</code></pre>
        <p>That adds a Windows task that keeps the connection running whenever you are signed in. It uses what is signed in on the PC: Claude Code, Codex (<code>codex login</code> with ChatGPT) and Antigravity (signed in with Google).</p>
      </details>}
      {view.checkedInAt !== null && missing.length > 0 && <p className="adm-help pci-wait">Not available on the PC right now: {missing.map(option => pcImageEngineLabels[option].label).join(', ')}. {missing.includes('chatgpt') ? 'ChatGPT needs Codex signed in with ChatGPT (codex login). ' : ''}{missing.includes('gemini') ? 'Gemini needs Antigravity installed and signed in with Google. ' : ''}{missing.includes('claude') ? 'Claude needs Claude Code signed in. ' : ''}</p>}
    </section>

    <form className="adm-card pci-form" onSubmit={event => void submit(event)}>
      <label htmlFor="pci-prompt" className="pci-label">What should your PC make?</label>
      <textarea id="pci-prompt" value={prompt} maxLength={pcImagePromptMax} rows={3} placeholder="A cozy lakeside cabin at dusk with a canoe on the dock, painted in watercolor" onChange={event => setPrompt(event.target.value)}
        onKeyDown={event => { if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) void submit(event) }}/>
      <fieldset className="pci-engines">
        <legend className="adm-sr">How the picture is made</legend>
        {pcImageEngines.map(option => <label key={option} className={engine === option ? 'is-active' : ''}>
          <input type="radio" name="pci-engine" value={option} checked={engine === option} onChange={() => setEngine(option)}/>
          <strong>{pcImageEngineLabels[option].label}</strong>
          <span>{pcImageEngineLabels[option].hint}</span>
        </label>)}
      </fieldset>
      {missing.includes(engine) && <p className="adm-help pci-wait">{pcImageEngineLabels[engine].label} is not set up on your PC yet, so this would fail (see above).</p>}
      <div className="pci-options">
        <label>Shape <select value={aspect} onChange={event => setAspect(event.target.value as PcImageAspect)}>{pcImageAspects.map(option => <option key={option} value={option}>{option}</option>)}</select></label>
        <label>Pictures <select value={count} onChange={event => setCount(Number(event.target.value))}>{Array.from({ length: pcImageMaxCount }, (_, index) => index + 1).map(option => <option key={option} value={option}>{option}</option>)}</select></label>
        <button type="submit" className="adm-btn adm-btn-primary" disabled={busy === 'create' || prompt.trim().length < 3}>{busy === 'create' ? <LoaderCircle className="spin" size={16}/> : <Send size={16}/>} Send to my PC</button>
      </div>
      {!view.online && <p className="adm-help pci-wait">Your PC is offline, so this will wait until it checks in.</p>}
      {error && <p role="alert" className="adm-error">{error}</p>}
    </form>

    {!view.jobs.length ? <p className="adm-empty">No pictures yet. Describe one above and your PC makes it.</p> : <ol className="pci-jobs" aria-live="polite">
      {view.jobs.map(job => <li key={job.id} className={`adm-card pci-job is-${job.status}`}>
        <header className="pci-job-head">
          <p className="pci-prompt">{job.prompt}</p>
          <div className="pci-job-actions">
            {(job.status === 'queued' || job.status === 'running') && <button type="button" className="adm-icon" onClick={() => void post({ action: 'cancel', id: job.id }, job.id)} disabled={busy === job.id} aria-label="Cancel this request" title="Cancel"><X size={16}/></button>}
            {(job.status === 'done' || job.status === 'failed' || job.status === 'cancelled') && <button type="button" className="adm-icon" onClick={() => void post({ action: 'retry', id: job.id }, job.id)} disabled={busy === job.id} aria-label="Make this again" title="Make again"><RotateCcw size={16}/></button>}
            {job.status !== 'running' && <button type="button" className="adm-icon" onClick={() => remove(job)} disabled={busy === job.id} aria-label="Delete this request" title="Delete"><Trash2 size={16}/></button>}
          </div>
        </header>
        <p className="pci-meta">
          {(job.status === 'queued' || job.status === 'running') && <LoaderCircle className="spin" size={14} aria-hidden="true"/>}
          <span className={`pci-status is-${job.status}`}>{pcImageStatusLabels[job.status]}</span>
          <span>{pcImageEngineLabels[job.engine].label}{job.fromStudio ? ' · from Image Studio' : ''}{job.paint ? ' · Short Track paint (Claude directs, ChatGPT paints)' : ''} · {job.aspect} · {job.count} {job.count === 1 ? 'picture' : 'pictures'} · asked {ago(view.now - job.createdAt)}{took(job) ? ` · took ${took(job)}` : ''}{job.costUsd ? ` · $${job.costUsd.toFixed(2)} of plan usage` : ''}</span>
        </p>
        {job.error && <p className="adm-error">{job.error}</p>}
        {job.images.length > 0 && <ul className="pci-images">{job.images.map((image, index) => <li key={image.url}>
          <a href={image.url} target="_blank" rel="noreferrer"><img src={image.url} alt={`Picture ${index + 1}: ${job.prompt.slice(0, 120)}`} loading="lazy"/></a>
          <a className="adm-link" href={image.url} download={fileName(job, index, image.type)}><Download size={14}/> Download</a>
        </li>)}</ul>}
        {job.note && <p className="pci-note">{job.note}</p>}
      </li>)}
    </ol>}
  </div>
}
