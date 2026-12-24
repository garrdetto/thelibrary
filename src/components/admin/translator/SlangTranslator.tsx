import { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react'
import { Check, Copy, Eraser, Share2, Shuffle } from 'lucide-react'
import { defaultStyleId, findStyle, slangStyles, strengthLabels, type SlangStyle } from '@/lib/slang/styles'
import { clampStrength, STRENGTH_MAX, STRENGTH_MIN, translateSlang } from '@/lib/slang/translate'

const PREFS_KEY = 'tl-slang-translator'

type Prefs = { style: string; strength: number }

function readPrefs(): Prefs {
  try {
    const saved = JSON.parse(window.localStorage.getItem(PREFS_KEY) ?? '{}') as Partial<Prefs>
    return { style: findStyle(String(saved.style ?? defaultStyleId)).id, strength: clampStrength(Number(saved.strength ?? 3)) }
  } catch {
    return { style: defaultStyleId, strength: 3 }
  }
}

function groupStyles() {
  const groups = new Map<SlangStyle['group'], SlangStyle[]>()
  for (const style of slangStyles) groups.set(style.group, [...(groups.get(style.group) ?? []), style])
  return [...groups.entries()]
}

async function copyText(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    return true
  } catch {
    const area = document.createElement('textarea')
    area.value = text
    area.setAttribute('readonly', '')
    area.style.position = 'fixed'
    area.style.opacity = '0'
    document.body.appendChild(area)
    area.select()
    const done = document.execCommand('copy')
    area.remove()
    return done
  }
}

export default function SlangTranslator() {
  const [prefs, setPrefs] = useState<Prefs>({ style: defaultStyleId, strength: 3 })
  const [text, setText] = useState('')
  const [shuffle, setShuffle] = useState(0)
  const [copied, setCopied] = useState<'idle' | 'done' | 'failed'>('idle')
  const copiedTimer = useRef<number | undefined>(undefined)
  const groups = useMemo(groupStyles, [])
  const style = findStyle(prefs.style)
  const deferredText = useDeferredValue(text)
  const output = useMemo(() => translateSlang(deferredText, { style: prefs.style, strength: prefs.strength, shuffle }), [deferredText, prefs, shuffle])
  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function'

  useEffect(() => { setPrefs(readPrefs()) }, [])
  useEffect(() => () => window.clearTimeout(copiedTimer.current), [])

  function update(next: Partial<Prefs>) {
    setPrefs(current => {
      const merged = { ...current, ...next }
      try { window.localStorage.setItem(PREFS_KEY, JSON.stringify(merged)) } catch { /* private mode */ }
      return merged
    })
    setCopied('idle')
  }

  async function copy() {
    if (!output.trim()) return
    const done = await copyText(output)
    setCopied(done ? 'done' : 'failed')
    window.clearTimeout(copiedTimer.current)
    copiedTimer.current = window.setTimeout(() => setCopied('idle'), 1800)
  }

  async function share() {
    if (!output.trim()) return
    try { await navigator.share({ text: output }) } catch { /* closed */ }
  }

  const empty = !text.trim()

  return <div className="st">
    <section className="st-controls" aria-label="Translation settings">
      <label className="st-field">
        <span className="st-label">Translate to</span>
        <select className="st-select" value={prefs.style} onChange={event => update({ style: event.target.value })}>
          {groups.map(([group, styles]) => <optgroup key={group} label={group}>
            {styles.map(item => <option key={item.id} value={item.id}>{item.icon} {item.label}</option>)}
          </optgroup>)}
        </select>
        <span className="st-blurb">{style.blurb}</span>
      </label>
      <label className="st-field">
        <span className="st-label st-label-row">Strength <strong>{strengthLabels[prefs.strength - 1]}</strong></span>
        <input className="st-range" type="range" min={STRENGTH_MIN} max={STRENGTH_MAX} step={1} value={prefs.strength} onChange={event => update({ strength: clampStrength(Number(event.target.value)) })} aria-valuetext={strengthLabels[prefs.strength - 1]}/>
        <span className="st-ticks" aria-hidden>{strengthLabels.map(label => <span key={label}>{label}</span>)}</span>
      </label>
    </section>

    <label className="st-field st-input-wrap">
      <span className="st-label st-label-row">Your message
        {!empty && <button type="button" className="st-text-btn" onClick={() => { setText(''); setCopied('idle') }}><Eraser size={14} aria-hidden/> Clear</button>}
      </span>
      <textarea className="st-input" value={text} onChange={event => { setText(event.target.value); setCopied('idle') }} placeholder="Type something to translate…" rows={4} autoFocus autoCapitalize="sentences" spellCheck enterKeyHint="done"/>
    </label>

    <section className="st-output" aria-live="polite" aria-label={`${style.label} translation`}>
      <header className="st-output-head">
        <span className="st-label">{style.icon} {style.label}</span>
        <span className="st-output-actions">
          <button type="button" className="st-icon-btn" onClick={() => { setShuffle(value => value + 1); setCopied('idle') }} disabled={empty} aria-label="Try other words" title="Try other words"><Shuffle size={20} aria-hidden/></button>
          {canShare && <button type="button" className="st-icon-btn" onClick={share} disabled={empty} aria-label="Share" title="Share"><Share2 size={20} aria-hidden/></button>}
          <button type="button" className={`st-icon-btn st-copy${copied === 'done' ? ' is-done' : ''}`} onClick={copy} disabled={empty} aria-label={copied === 'done' ? 'Copied' : 'Copy translation'} title="Copy translation">
            {copied === 'done' ? <Check size={22} aria-hidden/> : <Copy size={22} aria-hidden/>}
          </button>
        </span>
      </header>
      <p className={`st-output-text${empty ? ' is-empty' : ''}`} onClick={empty ? undefined : copy}>{empty ? 'Your translation shows up here as you type.' : output}</p>
      <p className="st-status" role="status">{copied === 'done' ? 'Copied. Paste it into your text.' : copied === 'failed' ? 'Couldn’t copy. Press and hold the text to copy it.' : '\u00a0'}</p>
    </section>
  </div>
}
