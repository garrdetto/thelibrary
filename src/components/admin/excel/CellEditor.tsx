import { useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react'
import type { CSSProperties, KeyboardEvent, Ref } from 'react'
import { CalendarDays } from 'lucide-react'
import { callAt, completions, type AssistContext, type Completion } from '@/lib/excel/assist'
import { dateSerial, formatDateText, parseDateText, type DateOrder } from '@/lib/excel/cells'

export type EditorMove = 'down' | 'up' | 'left' | 'right' | 'enter' | 'stay' | 'leave'
export type EditorHandle = { canPoint: () => boolean; point: (ref: string, replace: boolean) => void; commit: () => boolean }
type Props = {
  handle: Ref<EditorHandle>
  label: string
  initial: string
  typed: boolean
  style: CSSProperties
  below: boolean
  toLeft: boolean
  context: AssistContext
  options: string[] | null
  openList: boolean
  date: boolean
  dateOrder: DateOrder
  onCommit: (text: string, move: EditorMove, fill: boolean) => string | null
  onCancel: () => void
}

/** The box that opens over a cell for typing: values, formulas with suggestions, drop-down choices you can search, and a calendar for dates. */
export function CellEditor({ handle, label, initial, typed, style, below, toLeft, context, options, openList, date, dateOrder, onCommit, onCancel }: Props) {
  const [draft, setDraft] = useState(initial)
  const [caret, setCaret] = useState(initial.length)
  const [pick, setPick] = useState(-1)
  const [quick, setQuick] = useState(typed)
  const [hidden, setHidden] = useState(false)
  const [problem, setProblem] = useState<string | null>(null)
  const input = useRef<HTMLTextAreaElement>(null)
  const box = useRef<HTMLDivElement>(null)
  const done = useRef(false)
  const pointed = useRef<[number, number] | null>(null)
  const formula = draft.startsWith('=')

  useEffect(() => {
    const element = input.current
    if (!element) return
    element.focus({ preventScroll: true })
    element.setSelectionRange(initial.length, initial.length)
  }, [initial])
  useEffect(() => {
    const element = input.current
    if (!element) return
    element.style.height = '0'
    element.style.height = `${Math.min(220, element.scrollHeight)}px`
    element.style.width = '0'
    element.style.width = `${Math.min(460, element.scrollWidth + 14)}px`
  }, [draft])

  const suggestions = useMemo(() => hidden || !formula ? null : completions(draft, caret, context, 8), [draft, caret, context, hidden, formula])
  const hint = useMemo(() => formula ? callAt(draft, caret) : null, [draft, caret, formula])
  const choices = useMemo(() => {
    if (!options || formula) return null
    const query = draft.trim().toLowerCase()
    const narrowed = query && draft !== initial || typed ? options.filter(option => option.toLowerCase().includes(query)) : options
    return narrowed.slice(0, 200)
  }, [options, draft, initial, typed, formula])
  const list = suggestions?.items.length ?? choices?.length ?? 0

  const finish = (text: string, move: EditorMove, fill = false) => {
    if (done.current) return true
    done.current = true
    const failure = onCommit(text, move, fill)
    if (!failure) return true
    done.current = false
    setProblem(failure)
    return false
  }
  const cancel = () => { done.current = true; onCancel() }
  useImperativeHandle(handle, () => ({
    canPoint: () => {
      const element = input.current
      if (!element?.value.startsWith('=')) return false
      if (pointed.current) return true
      return /[=(,+\-*/^&<>:;{ ]$/.test(element.value.slice(0, element.selectionStart))
    },
    point: (ref, replace) => {
      const element = input.current
      if (!element) return
      const [from, to] = replace && pointed.current ? pointed.current : [element.selectionStart, element.selectionEnd]
      const next = element.value.slice(0, from) + ref + element.value.slice(to)
      pointed.current = [from, from + ref.length]
      setDraft(next)
      requestAnimationFrame(() => { element.focus({ preventScroll: true }); element.setSelectionRange(from + ref.length, from + ref.length); setCaret(from + ref.length) })
    },
    commit: () => finish(input.current?.value ?? draft, 'stay'),
  }))

  const accept = (item: Completion) => {
    if (!suggestions) return
    const next = draft.slice(0, suggestions.start) + item.insert + draft.slice(caret)
    const position = suggestions.start + item.insert.length
    pointed.current = null
    setDraft(next)
    setPick(-1)
    requestAnimationFrame(() => { input.current?.focus({ preventScroll: true }); input.current?.setSelectionRange(position, position); setCaret(position) })
  }

  const onKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    event.stopPropagation()
    if (event.nativeEvent.isComposing) return
    const { key } = event
    if (list && (key === 'ArrowDown' || key === 'ArrowUp') && !event.altKey && (suggestions || !quick || openList || choices)) {
      event.preventDefault()
      setPick(value => key === 'ArrowDown' ? (value + 1) % list : (Math.max(value, 0) - 1 + list) % list)
      return
    }
    if (suggestions && (key === 'Tab' || (key === 'Enter' && pick >= 0))) { event.preventDefault(); accept(suggestions.items[Math.max(0, pick)]); return }
    if (suggestions && key === 'Escape') { event.preventDefault(); setHidden(true); return }
    if (key === 'Escape') { event.preventDefault(); cancel(); return }
    if (key === 'F2') { event.preventDefault(); setQuick(value => !value); return }
    if (key === 'Enter' && event.altKey) {
      event.preventDefault()
      const element = event.currentTarget
      const next = `${draft.slice(0, element.selectionStart)}\n${draft.slice(element.selectionEnd)}`
      const position = element.selectionStart + 1
      setDraft(next)
      requestAnimationFrame(() => element.setSelectionRange(position, position))
      return
    }
    const chosen = choices && pick >= 0 ? choices[pick] : choices?.length === 1 && draft.trim() ? choices[0] : draft
    if (key === 'Enter') { event.preventDefault(); finish(chosen, event.ctrlKey || event.metaKey ? 'stay' : event.shiftKey ? 'up' : 'enter', event.ctrlKey || event.metaKey); return }
    if (key === 'Tab') { event.preventDefault(); finish(chosen, event.shiftKey ? 'left' : 'right'); return }
    if (quick && !formula && key.startsWith('Arrow')) { event.preventDefault(); finish(draft, key === 'ArrowUp' ? 'up' : key === 'ArrowLeft' ? 'left' : key === 'ArrowRight' ? 'right' : 'down') }
  }

  const dateValue = (() => { const read = parseDateText(draft.trim(), dateOrder); if (!read) return ''; const [month, day, year] = formatDateText(read.serial, 'mdy').split('/'); return `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}` })()
  return <div ref={box} className={`xw-editor${below ? '' : ' is-above'}${toLeft ? ' is-left' : ''}`} style={style} onMouseDown={event => event.stopPropagation()} onDoubleClick={event => event.stopPropagation()} onContextMenu={event => event.stopPropagation()}
    onBlur={event => { if (!box.current?.contains(event.relatedTarget as globalThis.Node | null)) finish(input.current?.value ?? draft, 'leave') }}>
    <textarea ref={input} className={formula ? 'is-formula' : ''} value={draft} rows={1} spellCheck={false} aria-label={label} aria-invalid={Boolean(problem)} aria-autocomplete="list" aria-expanded={list > 0}
      onChange={event => { pointed.current = null; setDraft(event.target.value); setCaret(event.target.selectionStart); setPick(-1); setHidden(false); setProblem(null) }}
      onSelect={event => setCaret(event.currentTarget.selectionStart)} onKeyDown={onKeyDown} onPaste={event => event.stopPropagation()} onCopy={event => event.stopPropagation()} onCut={event => event.stopPropagation()}/>
    {date && <label className="xw-editor-date" title="Pick a date"><CalendarDays size={16} aria-hidden/><input type="date" aria-label="Pick a date" value={dateValue} onChange={event => {
      const [year, month, day] = event.target.value.split('-').map(Number)
      const serial = year ? dateSerial(year, month, day) : null
      if (serial !== null) finish(formatDateText(serial, dateOrder), 'stay')
    }}/></label>}
    {(problem || suggestions || choices || hint?.fn) && <div className="xw-editor-pop">
      {problem && <p className="xw-issue is-error" role="alert">{problem}</p>}
      {suggestions && <ul className="xw-suggest" role="listbox" aria-label="Suggestions">{suggestions.items.map((item, index) => <li key={`${item.kind}${item.label}`} role="option" aria-selected={index === pick} className={index === pick ? 'is-picked' : ''} onMouseDown={event => { event.preventDefault(); accept(item) }}><strong className="xw-mono">{item.label}</strong><span className="xw-kind">{item.kind}</span>{item.detail && <small>{item.detail}</small>}</li>)}</ul>}
      {choices && <ul className="xw-suggest" role="listbox" aria-label="Choices">{choices.map((option, index) => <li key={`${option}${index}`} role="option" aria-selected={index === pick} className={index === pick ? 'is-picked' : ''} onMouseDown={event => { event.preventDefault(); finish(option, 'stay') }}>{option}</li>)}{!choices.length && <li className="xw-muted" role="option" aria-selected={false}>No match in this cell’s list</li>}</ul>}
      {hint?.fn && !suggestions && <p className="xw-hint xw-mono"><strong>{hint.fn.name}</strong>({hint.fn.args})</p>}
    </div>}
  </div>
}
