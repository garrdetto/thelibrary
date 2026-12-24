import { useEffect, useRef, useState } from 'react'
import { Check, ChevronLeft, Copy, Shuffle, X } from 'lucide-react'
import { useSlang } from './use-slang'
import type { Style } from '../../lib/slang'
import './slang.css'

const labels = ['Original', 'Light', 'Medium', 'Strong', 'Max']

export default function SlangTranslator() {
  const [styles, setStyles] = useState<Style[]>([])
  const [failed, setFailed] = useState(false)
  const [attempt, setAttempt] = useState(0)
  useEffect(() => {
    const controller = new AbortController()
    setFailed(false)
    fetch('/api/slang', { signal: controller.signal }).then(async response => {
      if (!response.ok) throw new Error()
      const data = await response.json() as Style[]
      if (!data.length) throw new Error()
      if (!controller.signal.aborted) setStyles(data)
    }).catch(() => { if (!controller.signal.aborted) setFailed(true) })
    return () => controller.abort()
  }, [attempt])

  if (failed) return <p role="alert">Couldn’t load styles. <button type="button" onClick={() => setAttempt(n => n + 1)}>Try again</button></p>
  if (!styles.length) return <p role="status">Loading styles…</p>
  return <Composer styles={styles}/>
}

function Composer({ styles }: { styles: Style[] }) {
  const [style, setStyle] = useState(styles[0])
  const [strength, setStrength] = useState(4)
  const [text, setText] = useState('')
  const [feedback, setFeedback] = useState('')
  const input = useRef<HTMLTextAreaElement>(null)
  const output = useRef<HTMLTextAreaElement>(null)
  const [live, setLive] = useState(false)
  const { result, change, pending, canChange, index, failed, ai } = useSlang(style, strength, text, live)
  useEffect(() => setFeedback(''), [result])
  useEffect(() => {
    if (!feedback) return
    const timer = window.setTimeout(() => setFeedback(''), 2200)
    return () => window.clearTimeout(timer)
  }, [feedback])

  async function copy() {
    try {
      await navigator.clipboard.writeText(result)
    } catch {
      const box = output.current
      if (!box || box.value !== result) return
      box.focus()
      box.select()
      box.setSelectionRange(0, result.length)
      try {
        if (!document.execCommand('copy')) throw new Error()
      } catch {
        setFeedback('Select Copy from the text menu')
        return
      }
    }
    if (output.current?.value === result) setFeedback('Copied')
  }

  return <section className="slang" aria-label="Slang translator">
    <div className="slang-controls">
      <label htmlFor="slang-style">Slang type</label>
      <select id="slang-style" value={style.name} onChange={e => setStyle(styles[e.target.selectedIndex])}>
        {styles.map(item => <option key={item.name}>{item.name}</option>)}
      </select>
      <label htmlFor="slang-level">Strength <span>{labels[strength]}</span></label>
      <input type="range" id="slang-level" min="0" max="4" value={strength} aria-valuetext={labels[strength]} onChange={e => setStrength(e.target.valueAsNumber)}/>
      <label className="slang-live">
        <input type="checkbox" checked={live} onChange={e => setLive(e.target.checked)}/>
        Full AI rewrites · sends text to site AI
      </label>
    </div>
    <div className="slang-box">
      <div className="slang-row">
        <label htmlFor="slang-message">Your message</label>
        <button type="button" aria-label="Clear message" disabled={!text} onClick={() => { setText(''); input.current?.focus() }}><X size={19}/></button>
      </div>
      <textarea ref={input} id="slang-message" rows={4} placeholder="What are you doing tonight?" value={text} onChange={e => setText(e.target.value)}/>
    </div>
    <div className="slang-box slang-result">
      <div className="slang-row">
        <label htmlFor="slang-output">{pending ? 'Rewriting…' : ai ? 'AI rewrite' : 'Translation'}</label>
        <div className="slang-actions">
          <button type="button" aria-label="Previous rewrite" disabled={pending || !index} onClick={() => change(-1)}><ChevronLeft size={19}/></button>
          <button type="button" aria-label="Remix" disabled={!canChange} onClick={() => change(1)}><Shuffle size={17}/><span>Remix</span></button>
          <button type="button" aria-label="Copy translation" disabled={!result.trim()} onClick={copy}>
            {feedback === 'Copied' ? <Check size={18}/> : <Copy size={18}/>}
            {feedback === 'Copied' ? feedback : 'Copy'}
          </button>
        </div>
      </div>
      {failed && <small role="status">{ai ? 'No fresh rewrite. Remix to try again.' : 'Showing the local version. AI unavailable.'}</small>}
      <span role="status">{feedback !== 'Copied' ? feedback : <span className="slang-sr">Copied</span>}</span>
      <textarea id="slang-output" ref={output} rows={4} readOnly placeholder="Your translation appears here" value={result}/>
    </div>
  </section>
}
