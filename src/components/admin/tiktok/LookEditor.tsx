import { useState } from 'react'
import type { FormEvent } from 'react'
import { LoaderCircle, RotateCcw, Undo2, WandSparkles } from 'lucide-react'
import { colourNames, finishes, hookMoves, lineModes, mapMotions, particleKinds, plainLook, transitions, type Look } from '@/lib/tiktok/look'
import type { Project } from '@/lib/tiktok/project'
import { problem, studio } from './api'

export const themeColours: Record<Project['theme'], string> = { kwik: '#FF2A3F', culvers: '#35A7FF', golf: '#B4EC3A', cyan: '#00F0FF', gold: '#FFB800', magenta: '#FF2BD6' }
const examples = ['Neon Miami at night, pink and blue, stars, race car on the line', 'Old paper road map, red ink, little truck, words type out', 'Spooky Halloween, orange on black, embers, shaky camera', 'Money falling everywhere, gold line, fireworks at the end', 'VHS tape from 1987, scan lines, glitch into the map']
type Styled = Pick<Project, 'look' | 'accent'>
const list = (values: Record<string, string>) => Object.entries(values).map(([value, label]) => <option key={value} value={value}>{label}</option>)

export function LookEditor({ project, onChange }: { project: Project; onChange: (next: Styled) => void }) {
  const [prompt, setPrompt] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [answer, setAnswer] = useState<{ summary: string; missing: string } | null>(null)
  const [past, setPast] = useState<Styled[]>([])
  const { look } = project, line = project.accent ?? themeColours[project.theme]
  const plain = !project.accent && JSON.stringify(look) === JSON.stringify(plainLook)

  function change(next: Styled) { setPast(before => [...before.slice(-19), { look: project.look, accent: project.accent }]); onChange(next) }
  const set = <K extends keyof Look>(key: K, value: Look[K]) => { setAnswer(null); onChange({ look: { ...look, [key]: value }, accent: project.accent }) }
  async function describe(event: FormEvent) {
    event.preventDefault()
    const words = prompt.trim()
    if (words.length < 3 || busy) return
    setBusy(true); setError(''); setAnswer(null)
    try {
      const made = await studio<{ look: Look; line: string; summary: string; missing: string }>('', { action: 'look', prompt: words, title: project.title, look, line })
      change({ look: made.look, accent: made.line.toUpperCase() === themeColours[project.theme] ? null : made.line }); setAnswer(made); setPrompt('')
    } catch (failure) { setError(problem(failure)) } finally { setBusy(false) }
  }
  function undo() { const last = past.at(-1); if (!last) return; setPast(past.slice(0, -1)); setAnswer(null); onChange(last) }

  const choice = <K extends 'lineMode' | 'motion' | 'particles' | 'finish' | 'hookMove' | 'transition'>(key: K, label: string, values: Record<string, string>) => <label>{label}<select className="tks-input" value={look[key]} onChange={event => {
    const value = event.target.value as Look[K]
    setAnswer(null)
    onChange({ accent: project.accent, look: { ...look, [key]: value, ...(key === 'lineMode' && (value === 'gradient' || value === 'cycle') && !look.line2 ? { line2: '#FFFFFF' } : {}), ...(key === 'particles' && value === 'emoji' && !look.particleEmoji ? { particleEmoji: '💸' } : {}) } })
  }}>{list(values)}</select></label>
  const slider = (key: 'lineWidth' | 'glow' | 'particleAmount' | 'grain' | 'scanlines' | 'vignette', label: string, least: number, most: number) => <label>{label} <b>{Math.round(look[key] * 100)}%</b><input type="range" min={least} max={most} step={0.05} value={look[key]} onChange={event => set(key, Number(event.target.value))}/></label>
  const colour = (label: string, value: string, use: (value: string) => void) => <label key={label}><input type="color" value={value} onChange={event => use(event.target.value.toUpperCase())}/>{label}</label>
  const emoji = (key: 'rider' | 'particleEmoji', label: string) => <label>{label}<select className="tks-input" value={look[key]} onChange={event => set(key, event.target.value)}>{[...new Set([...(key === 'rider' ? [''] : []), look[key], '🚚', '🏎️', '🚗', '🏍️', '🚓', '🚌', '✈️', '🐄', '🍺', '🍔', '💸', '🔥', '❤️', '💀', '👻'])].filter(item => key === 'rider' || item).map(item => <option key={item} value={item}>{item || 'None'}</option>)}</select></label>

  return <section className="adm-card">
    <h2>Style</h2>
    <form className="tks-search" onSubmit={event => void describe(event)}>
      <label htmlFor="tks-look">Describe the colors, style and animations you want</label>
      <textarea id="tks-look" className="tks-input" rows={3} maxLength={600} value={prompt} placeholder={plain ? 'Neon Miami at night, pink and blue, a race car on the line' : 'Change anything: “calmer”, “more purple”, “add snow”'} onChange={event => setPrompt(event.target.value)} onKeyDown={event => { if (event.key === 'Enter' && (event.metaKey || event.ctrlKey)) event.currentTarget.form?.requestSubmit() }}/>
      <div className="tks-look-actions">
        <button type="submit" className="adm-btn adm-btn-primary" disabled={busy || prompt.trim().length < 3}>{busy ? <LoaderCircle className="spin" size={16}/> : <WandSparkles size={16}/>} {busy ? 'Styling…' : 'Style it'}</button>
        <button type="button" className="adm-btn adm-btn-ghost" disabled={busy || !past.length} onClick={undo}><Undo2 size={16}/> Undo</button>
        <button type="button" className="adm-btn adm-btn-ghost" disabled={busy || plain} onClick={() => { setAnswer(null); change({ look: plainLook, accent: null }) }}><RotateCcw size={16}/> Back to plain</button>
      </div>
    </form>
    {error && <p role="alert" className="adm-error">{error}</p>}
    {answer && <p role="status" className="tks-notice tks-tight">{answer.summary || 'Done.'}{answer.missing && <><br/>{answer.missing}</>}</p>}
    <div className="tks-chips" role="group" aria-label="Examples">{examples.map(item => <button key={item} type="button" disabled={busy} onClick={() => setPrompt(item)}>{item}</button>)}</div>
    <details className="tks-fine"><summary>Adjust it by hand</summary>
      <div className="tks-grid">
        {choice('lineMode', 'Line color', lineModes)}{slider('lineWidth', 'Line thickness', 0.5, 2.5)}{slider('glow', 'Glow', 0, 2)}
        {emoji('rider', 'Rides on the line')}{choice('motion', 'Map movement', mapMotions)}
        {choice('particles', 'Falling or floating', particleKinds)}{look.particles === 'emoji' && emoji('particleEmoji', 'Which emoji')}{look.particles !== 'none' && slider('particleAmount', 'How much', 0, 1)}
        {choice('hookMove', 'Hook text arrives', hookMoves)}{choice('transition', 'Hook turns into map', transitions)}{choice('finish', 'At the last stop', finishes)}
        {slider('grain', 'Film grain', 0, 1)}{slider('scanlines', 'Scan lines', 0, 1)}{slider('vignette', 'Dark corners', 0, 1)}
        <label className="tks-check"><input type="checkbox" checked={look.neon} onChange={event => set('neon', event.target.checked)}/> White-hot line core</label>
      </div>
      <div className="tks-colours">
        {(look.lineMode === 'gradient' || look.lineMode === 'cycle') && colour('Second line color', look.line2 ?? '#FFFFFF', value => set('line2', value))}
        {colour(`${transitions[look.transition]} color`, look.transitionColour, value => set('transitionColour', value))}
        {look.colours && (Object.keys(colourNames) as (keyof typeof colourNames)[]).map(name => colour(colourNames[name], look.colours![name], value => set('colours', { ...look.colours!, [name]: value })))}
      </div>
    </details>
  </section>
}
