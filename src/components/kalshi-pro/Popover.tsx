import { useEffect, useId, useRef, useState } from 'react'
import type { FocusEvent, ReactNode } from 'react'
import { Info, SlidersHorizontal } from 'lucide-react'
import { DISPLAY_OPTIONS, type DisplayPage, type Shown } from './display'

function usePopover() {
  const [open, setOpen] = useState(false)
  const root = useRef<HTMLSpanElement>(null)
  useEffect(() => {
    if (!open) return
    const onDown = (event: PointerEvent) => { if (root.current && !root.current.contains(event.target as Node)) setOpen(false) }
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') { setOpen(false); root.current?.querySelector('button')?.focus() } }
    document.addEventListener('pointerdown', onDown)
    document.addEventListener('keydown', onKey)
    return () => { document.removeEventListener('pointerdown', onDown); document.removeEventListener('keydown', onKey) }
  }, [open])
  return { open, setOpen, root }
}

/** A small (i) button that opens the key points behind a number. */
export function InfoTip({ title, points, label = 'Key points', align = 'end', hover = false }: { title: string; points: ReactNode[]; label?: string; align?: 'start' | 'end'; hover?: boolean }) {
  const { open, setOpen, root } = usePopover()
  const id = useId()
  const hoverProps = hover ? { onMouseEnter: () => setOpen(true), onMouseLeave: () => setOpen(false), onFocus: () => setOpen(true), onBlur: (event: FocusEvent<HTMLSpanElement>) => { if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOpen(false) } } : {}
  return <span className="kpa-pop" ref={root} {...hoverProps}>
    <button type="button" className="kpa-info" aria-expanded={open} aria-controls={id} aria-label={`${label}: ${title}`} title={label} onClick={event => { event.stopPropagation(); setOpen(value => hover || !value) }}><Info size={15} aria-hidden/></button>
    {open ? <span id={id} role="dialog" aria-label={title} className={`kpa-pop-panel is-${align}`}>
      <b>{title}</b>
      <ul>{points.map((point, index) => <li key={index}>{point}</li>)}</ul>
    </span> : null}
  </span>
}

/** The Show menu for one page: a checkbox for each kind of information the page can hide. */
export function DisplayMenu({ page, shown, onToggle, onReset }: { page: DisplayPage; shown: Shown; onToggle: (key: string, on: boolean) => void; onReset: () => void }) {
  const { open, setOpen, root } = usePopover()
  const id = useId()
  const options = DISPLAY_OPTIONS[page]
  const off = options.filter(option => !shown(option.key)).length
  return <span className="kpa-pop" ref={root}>
    <button type="button" className="kpa-btn kpa-mini kpa-show-btn" aria-expanded={open} aria-controls={id} onClick={() => setOpen(value => !value)}>
      <SlidersHorizontal size={13} aria-hidden/> Show<span className="kpa-show-count">{off ? `${off} hidden` : 'all'}</span>
    </button>
    {open ? <span id={id} role="dialog" aria-label="Choose what this page shows" className="kpa-pop-panel is-end kpa-show-panel">
      <b>Show on this page</b>
      {options.map(option => <label key={option.key} className="kpa-check"><input type="checkbox" checked={shown(option.key)} onChange={event => onToggle(option.key, event.target.checked)}/> {option.label}</label>)}
      <button type="button" className="kpa-btn kpa-mini" disabled={!off} onClick={onReset}>Show everything</button>
    </span> : null}
  </span>
}
