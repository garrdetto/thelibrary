import { useEffect, useMemo, useRef, useState } from 'react'
import { Pin, RotateCcw, X } from 'lucide-react'
import type { Context } from './actions'
import { commandById, commandFor, commands, keyText, keysOf, type Command } from './commands'
import type { Preferences } from './preferences'

function matches(command: Command, words: string[]) {
  const text = `${command.label} ${command.group} ${command.about ?? ''}`.toLowerCase()
  return words.every(word => text.includes(word))
}

export function CommandPalette({ ctx, onClose }: { ctx: Context; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const list = useRef<HTMLUListElement>(null)
  const [query, setQuery] = useState('')
  const [pick, setPick] = useState(0)
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])
  const found = useMemo(() => {
    const words = query.toLowerCase().split(/\s+/).filter(Boolean)
    return commands.filter(command => command.id !== 'palette' && matches(command, words)).sort((a, b) => words.length ? Number(b.label.toLowerCase().startsWith(words[0])) - Number(a.label.toLowerCase().startsWith(words[0])) : 0)
  }, [query])
  useEffect(() => { list.current?.children[pick]?.scrollIntoView({ block: 'nearest' }) }, [pick])
  const run = (command: Command | undefined) => { if (!command) return; onClose(); command.run(ctx) }
  return <dialog ref={dialog} className="xw-dialog xw-palette" aria-label="Search every command" onClose={onClose} onClick={event => { if (event.target === dialog.current) onClose() }}>
    <input className="xw-input" autoFocus type="search" placeholder="What do you want to do? Try “duplicates”, “freeze” or “leading”" aria-label="Search commands" value={query} role="combobox" aria-expanded aria-controls="xw-palette-list" aria-activedescendant={found[pick] ? `xw-cmd-${found[pick].id}` : undefined}
      onChange={event => { setQuery(event.target.value); setPick(0) }}
      onKeyDown={event => {
        if (event.key === 'ArrowDown') { event.preventDefault(); setPick(value => Math.min(found.length - 1, value + 1)) }
        else if (event.key === 'ArrowUp') { event.preventDefault(); setPick(value => Math.max(0, value - 1)) }
        else if (event.key === 'Enter') { event.preventDefault(); run(found[pick]) }
      }}/>
    <ul ref={list} id="xw-palette-list" role="listbox" aria-label="Commands">{found.map((command, index) => <li key={command.id} id={`xw-cmd-${command.id}`} role="option" aria-selected={index === pick} className={index === pick ? 'is-picked' : ''} onClick={() => run(command)} onMouseMove={() => setPick(index)}>
      {command.icon ? <command.icon size={16} aria-hidden/> : <i aria-hidden/>}<span>{command.label}{command.about && <small>{command.about}</small>}</span><small>{command.group}</small>{keysOf(command, ctx.prefs.keys) && <kbd>{keysOf(command, ctx.prefs.keys)}</kbd>}
    </li>)}</ul>
    {!found.length && <p className="xw-muted">No command matches. Try a shorter word.</p>}
  </dialog>
}

const reserved = new Set(['Ctrl+V', 'Ctrl+Shift+V', 'Ctrl+W', 'Ctrl+T', 'Ctrl+N', 'Enter', 'Tab', 'Esc', 'Space', 'F2', 'Backspace', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'])

export function CustomizePanel({ prefs, setPrefs, onClose }: { prefs: Preferences; setPrefs: (patch: Partial<Preferences>) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [query, setQuery] = useState('')
  const [listening, setListening] = useState<string | null>(null)
  const [problem, setProblem] = useState<string | null>(null)
  useEffect(() => { if (!dialog.current?.open) dialog.current?.showModal() }, [])
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  const setKey = (id: string, keys: string | null) => {
    const next = { ...prefs.keys }
    if (keys === null) delete next[id]
    else next[id] = keys
    setPrefs({ keys: next })
  }
  const record = (id: string, keys: string) => {
    if (!keys) return
    if (keys === 'Esc') { setListening(null); setProblem(null); return }
    if (reserved.has(keys) || !/^(Ctrl|Alt|F\d|Shift\+F\d|Delete)/.test(keys)) { setProblem(`${keys} can’t be used: start with Ctrl or Alt, or use a function key, and avoid keys the browser or the grid needs.`); return }
    const taken = commandFor(keys, prefs.keys)
    const next = { ...prefs.keys, [id]: keys }
    if (taken && taken.id !== id) next[taken.id] = ''
    setPrefs({ keys: next })
    setProblem(taken && taken.id !== id ? `${keys} was on “${taken.label}”, which now has no shortcut.` : null)
    setListening(null)
  }
  const pin = (id: string) => setPrefs({ pins: prefs.pins.includes(id) ? prefs.pins.filter(item => item !== id) : [...prefs.pins, id].slice(0, 24) })
  const shift = (id: string, by: number) => { const pins = [...prefs.pins], at = pins.indexOf(id); if (at + by < 0 || at + by >= pins.length) return; pins.splice(at, 1); pins.splice(at + by, 0, id); setPrefs({ pins }) }
  return <dialog ref={dialog} className="xw-dialog xw-customize" aria-labelledby="xw-customize-title" onClose={onClose} onCancel={event => { if (listening) { event.preventDefault(); setListening(null) } }}>
    <header className="xw-row"><h3 id="xw-customize-title" style={{ margin: 0 }}>Customize the workbench</h3><button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" style={{ marginLeft: 'auto' }} onClick={onClose} aria-label="Close"><X size={16}/></button></header>
    <div className="xw-custom-grid">
      <label className="xw-field">Typing into cells<select className="xw-select" value={prefs.entry} onChange={event => setPrefs({ entry: event.target.value as Preferences['entry'] })}><option value="careful">Careful: keep leading zeros, only clear dates become dates</option><option value="text">Exactly as typed: never convert anything</option></select></label>
      <label className="xw-field">Dates are written<select className="xw-select" value={prefs.dates} onChange={event => setPrefs({ dates: event.target.value as Preferences['dates'] })}><option value="mdy">Month first (3/14/2026)</option><option value="dmy">Day first (14/3/2026)</option></select></label>
      <label className="xw-field">Enter moves<select className="xw-select" value={prefs.enter} onChange={event => setPrefs({ enter: event.target.value as Preferences['enter'] })}><option value="down">Down</option><option value="right">Right</option><option value="stay">Nowhere</option></select></label>
      <label className="xw-field">Sheets shown as<select className="xw-select" value={prefs.sheetList} onChange={event => setPrefs({ sheetList: event.target.value as Preferences['sheetList'] })}><option value="tabs">Tabs</option><option value="side">A searchable list at the side</option></select></label>
    </div>
    <h4>Pinned buttons</h4>
    {prefs.pins.length ? <ul className="xw-pins">{prefs.pins.map((id, index) => { const command = commandById.get(id); return command && <li key={id}><button type="button" onClick={() => shift(id, -1)} disabled={!index} aria-label={`Move ${command.label} left`}>‹</button><span>{command.label}</span><button type="button" onClick={() => shift(id, 1)} disabled={index === prefs.pins.length - 1} aria-label={`Move ${command.label} right`}>›</button><button type="button" onClick={() => pin(id)} aria-label={`Unpin ${command.label}`}><X size={12}/></button></li> })}</ul> : <p className="xw-muted">Nothing pinned. Pin commands below.</p>}
    <div className="xw-row"><input className="xw-input" style={{ flex: 1 }} type="search" placeholder="Find a command" aria-label="Find a command" value={query} onChange={event => setQuery(event.target.value)}/><button type="button" className="adm-btn adm-btn-ghost xw-btn-sm" onClick={() => { setPrefs({ keys: {} }); setProblem(null) }} disabled={!Object.keys(prefs.keys).length}><RotateCcw size={14}/> Reset shortcuts</button></div>
    {problem && <p className="xw-issue" role="status">{problem}</p>}
    <ul className="xw-cmdlist">{commands.filter(command => matches(command, words)).map(command => {
      const keys = keysOf(command, prefs.keys)
      return <li key={command.id}>
        <button type="button" className="xw-pin" aria-pressed={prefs.pins.includes(command.id)} aria-label={`Pin ${command.label}`} title="Pin to the toolbar" onClick={() => pin(command.id)}><Pin size={14}/></button>
        <span>{command.label}<small>{command.group}</small></span>
        <button type="button" className={`xw-keycap${listening === command.id ? ' is-on' : ''}`} aria-label={`Shortcut for ${command.label}: ${keys || 'none'}. Press to change`} onClick={() => { setListening(command.id); setProblem(null) }} onBlur={() => setListening(current => current === command.id ? null : current)}
          onKeyDown={event => { if (listening !== command.id) return; event.preventDefault(); event.stopPropagation(); record(command.id, keyText(event.nativeEvent)) }}>{listening === command.id ? 'Press keys…' : keys || 'Set'}</button>
        <button type="button" className="xw-pin" aria-label={`Remove the shortcut for ${command.label}`} disabled={!keys} onClick={() => setKey(command.id, '')}><X size={13}/></button>
      </li>
    })}</ul>
    <p className="xw-muted">Saved in this browser. Nothing from your workbooks is kept.</p>
  </dialog>
}
