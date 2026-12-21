import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { Info, SlidersHorizontal, X } from 'lucide-react'

const PREFS_KEY = 'quant-view-prefs'

type Store = Record<string, Record<string, boolean>>

const readStore = (): Store => {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(PREFS_KEY) ?? '{}')
    return parsed && typeof parsed === 'object' ? parsed as Store : {}
  } catch {
    return {}
  }
}

/** What a page shows, remembered per browser under one key shared by the quant desk and the Pro Analyzer (`<page>.<tab>`). */
export function useViewPrefs<K extends string>(scope: string, defaults: Record<K, boolean>) {
  const [prefs, setPrefs] = useState<Record<K, boolean>>(() => ({ ...defaults, ...(readStore()[scope] ?? {}) }))
  const update = useCallback((key: K, on: boolean) => {
    setPrefs(current => {
      const next = { ...current, [key]: on }
      try { localStorage.setItem(PREFS_KEY, JSON.stringify({ ...readStore(), [scope]: next })) } catch { /* storage unavailable */ }
      return next
    })
  }, [scope])
  const reset = useCallback(() => {
    setPrefs({ ...defaults })
    try { const store = readStore(); delete store[scope]; localStorage.setItem(PREFS_KEY, JSON.stringify(store)) } catch { /* storage unavailable */ }
  }, [scope, defaults])
  return { prefs, update, reset }
}

function useDismiss(open: boolean, close: () => void) {
  const root = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => { if (root.current && !root.current.contains(event.target as Node)) close() }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') close() }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open, close])
  return root
}

export interface ViewOption<K extends string> { id: K; label: string }

/** A small "Show" menu: one switch per kind of information on the current tab. The menu floats, so opening it never moves the page. */
export function ViewSettings<K extends string>({ prefix, title, options, prefs, onChange, onReset }: { prefix: 'kpa' | 'sdk'; title: string; options: ViewOption<K>[]; prefs: Record<K, boolean>; onChange: (key: K, on: boolean) => void; onReset: () => void }) {
  const [open, setOpen] = useState(false)
  const close = useCallback(() => setOpen(false), [])
  const root = useDismiss(open, close)
  const id = useId()
  const hidden = options.filter(option => !prefs[option.id]).length
  return <span ref={root} className={`${prefix}-view`}>
    <button type="button" className={`${prefix}-icon-btn${hidden ? ' is-on' : ''}`} aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)} title={`Choose what ${title} shows`} aria-label={`Display settings for ${title}${hidden ? `, ${hidden} hidden` : ''}`}>
      <SlidersHorizontal size={15} aria-hidden/>
    </button>
    {open ? <div id={id} className={`${prefix}-pop is-menu`} role="group" aria-label={`Show on ${title}`}>
      <p className={`${prefix}-pop-head`}><b>Show on {title}</b><button type="button" className={`${prefix}-pop-x`} onClick={close} aria-label="Close"><X size={13} aria-hidden/></button></p>
      {options.map(option => <label key={option.id} className={`${prefix}-pop-row`}>
        <input type="checkbox" checked={prefs[option.id]} onChange={event => onChange(option.id, event.target.checked)}/>
        <span>{option.label}</span>
      </label>)}
      <button type="button" className={`${prefix}-pop-reset`} onClick={onReset}>Show everything</button>
    </div> : null}
  </span>
}

/** An (i) button that opens a short list of key points beside it, floating over the page instead of pushing anything down. */
export function InfoTip({ prefix, title, points, label }: { prefix: 'kpa' | 'sdk'; title: string; points: string[]; label?: string }) {
  const [place, setPlace] = useState<{ top: number; left: number; width: number } | null>(null)
  const open = place !== null
  const close = useCallback(() => setPlace(null), [])
  const root = useDismiss(open, close)
  const id = useId()
  useEffect(() => {
    if (!open) return
    const onScroll = (event: Event) => { if (!(event.target instanceof Node && root.current?.contains(event.target))) close() }
    window.addEventListener('scroll', onScroll, true)
    window.addEventListener('resize', close)
    return () => { window.removeEventListener('scroll', onScroll, true); window.removeEventListener('resize', close) }
  }, [open, close, root])
  if (!points.length) return null
  const toggle = (button: HTMLElement) => {
    if (open) { close(); return }
    const box = button.getBoundingClientRect()
    const width = Math.min(340, window.innerWidth - 16)
    const left = Math.min(Math.max(8, box.right - width), window.innerWidth - width - 8)
    const below = box.bottom + 6
    setPlace({ top: below + 220 > window.innerHeight && box.top > 260 ? Math.max(8, box.top - 6 - 240) : below, left, width })
  }
  return <span ref={root} className={`${prefix}-info`}>
    <button type="button" className={`${prefix}-info-btn`} aria-expanded={open} aria-controls={id} onClick={event => { event.stopPropagation(); toggle(event.currentTarget) }} aria-label={label ?? `Key points: ${title}`} title={label ?? 'Key points behind this estimate'}>
      <Info size={14} aria-hidden/>
    </button>
    {place ? <div id={id} className={`${prefix}-pop is-info`} role="dialog" aria-label={title} style={{ position: 'fixed', top: place.top, left: place.left, width: place.width, right: 'auto', maxHeight: 'min(60dvh, 420px)', overflow: 'auto' }} onClick={event => event.stopPropagation()}>
      <p className={`${prefix}-pop-head`}><b>{title}</b><button type="button" className={`${prefix}-pop-x`} onClick={close} aria-label="Close"><X size={13} aria-hidden/></button></p>
      <ul>{points.map(point => <li key={point}>{point}</li>)}</ul>
    </div> : null}
  </span>
}
