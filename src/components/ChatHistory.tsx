import { useEffect, useMemo, useRef, useState } from 'react'
import type { FormEvent, KeyboardEvent } from 'react'
import { Check, ChevronDown, History, LoaderCircle, Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import type { ChatConversationSummary, Creation } from '@/lib/studio-types'

type Props = {
  activeId: string | null
  activeTitle: string | null
  disabled: boolean
  refreshKey: number
  onOpen: (item: Creation) => void
  onNew: () => void
  onDeleted: (id: string) => void
}

async function historyApi(url: string, body?: unknown) {
  const response = await fetch(url, body ? { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) } : undefined)
  const result = await response.json().catch(() => ({ error: 'Your saved chats could not be reached. Please try again shortly.' }))
  if (!response.ok) throw new Error(result.error || 'Something went wrong. Please try again.')
  return result
}

function whenSaved(iso: string) {
  const at = new Date(iso)
  const minutes = Math.round((Date.now() - at.getTime()) / 60000)
  if (minutes < 1) return 'Just now'
  if (minutes < 60) return `${minutes}m ago`
  if (minutes < 60 * 24) return `${Math.round(minutes / 60)}h ago`
  if (minutes < 60 * 24 * 7) return `${Math.round(minutes / 1440)}d ago`
  return at.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: at.getFullYear() === new Date().getFullYear() ? undefined : 'numeric' })
}

export function ChatHistory({ activeId, activeTitle, disabled, refreshKey, onOpen, onNew, onDeleted }: Props) {
  const [open, setOpen] = useState(false)
  const [items, setItems] = useState<ChatConversationSummary[] | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('')
  const [busyId, setBusyId] = useState('')
  const [renaming, setRenaming] = useState<{ id: string; title: string } | null>(null)
  const [confirmDelete, setConfirmDelete] = useState('')
  const rootRef = useRef<HTMLDivElement>(null)
  const toggleRef = useRef<HTMLButtonElement>(null)

  async function load() {
    setLoading(true)
    setError('')
    try { setItems((await historyApi('/api/chat-history')).items) }
    catch (failure) { setError(failure instanceof Error ? failure.message : 'Your saved chats could not be loaded.') }
    finally { setLoading(false) }
  }

  useEffect(() => { void load() }, [refreshKey])

  useEffect(() => {
    if (!open) return
    function outside(event: PointerEvent) { if (!rootRef.current?.contains(event.target as Node)) close() }
    document.addEventListener('pointerdown', outside)
    return () => document.removeEventListener('pointerdown', outside)
  }, [open])

  function close() {
    setOpen(false)
    setRenaming(null)
    setConfirmDelete('')
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key !== 'Escape' || !open) return
    event.stopPropagation()
    if (renaming) { setRenaming(null); return }
    close()
    toggleRef.current?.focus()
  }

  async function openChat(id: string) {
    if (disabled || busyId) return
    setBusyId(id)
    setError('')
    try {
      onOpen((await historyApi(`/api/chat-history?id=${encodeURIComponent(id)}`)).item)
      close()
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'That chat could not be opened.') }
    finally { setBusyId('') }
  }

  async function saveName(event: FormEvent) {
    event.preventDefault()
    if (!renaming || busyId) return
    const title = renaming.title.trim()
    if (!title) return
    setBusyId(renaming.id)
    setError('')
    try {
      await historyApi('/api/chat-history', { action: 'rename', id: renaming.id, title })
      setItems(list => list?.map(item => item.id === renaming.id ? { ...item, title } : item) ?? list)
      setRenaming(null)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The chat could not be renamed.') }
    finally { setBusyId('') }
  }

  async function remove(id: string) {
    if (busyId) return
    setBusyId(id)
    setError('')
    try {
      await historyApi('/api/chat-history', { action: 'delete', id })
      setItems(list => list?.filter(item => item.id !== id) ?? list)
      setConfirmDelete('')
      onDeleted(id)
    } catch (failure) { setError(failure instanceof Error ? failure.message : 'The chat could not be deleted.') }
    finally { setBusyId('') }
  }

  const shown = useMemo(() => {
    const words = filter.trim().toLowerCase()
    return (items ?? []).filter(item => !words || item.title.toLowerCase().includes(words))
  }, [items, filter])
  const count = items?.length ?? 0
  const activeName = activeId ? items?.find(item => item.id === activeId)?.title ?? activeTitle : null

  return <div className="chat-history" ref={rootRef} onKeyDown={onKeyDown}>
    <div className="chat-history-bar">
      <button ref={toggleRef} type="button" className="chat-history-toggle" aria-expanded={open} aria-controls="chat-history-panel" onClick={() => (open ? close() : setOpen(true))}>
        <History size={15}/><span>Saved chats</span>{count > 0 && <span className="chat-history-count">{count}</span>}<ChevronDown size={14} className={open ? 'is-flipped' : ''}/>
      </button>
      {activeName && <span className="chat-history-current" title={activeName}>{activeName}</span>}
      <button type="button" className="chat-history-new" onClick={() => { close(); onNew() }} disabled={disabled || !activeId}><Plus size={15}/> New chat</button>
    </div>
    {open && <section id="chat-history-panel" className="chat-history-panel" aria-label="Saved chats">
      <p className="chat-history-note">Every conversation is saved to your account automatically.</p>
      {count > 6 && <label className="chat-history-search"><Search size={14}/><input value={filter} onChange={event => setFilter(event.target.value)} placeholder="Find a chat" aria-label="Find a saved chat" autoFocus/></label>}
      {error && <p className="chat-history-error" role="alert">{error}</p>}
      {loading && !items ? <p className="chat-history-empty" role="status"><LoaderCircle className="spin" size={15}/> Loading your chats…</p>
        : !count ? <p className="chat-history-empty">No saved chats yet. Send a message and it will appear here.</p>
        : !shown.length ? <p className="chat-history-empty">No chat matches “{filter.trim()}”.</p>
        : <ul className="chat-history-list">{shown.map(item => <li key={item.id} className={item.id === activeId ? 'is-active' : ''}>
          {renaming?.id === item.id ? <form className="chat-history-rename" onSubmit={saveName}>
            <input value={renaming.title} onChange={event => setRenaming({ id: item.id, title: event.target.value })} maxLength={80} aria-label="Chat name" autoFocus/>
            <button type="submit" aria-label="Save name" disabled={!renaming.title.trim() || busyId === item.id}>{busyId === item.id ? <LoaderCircle className="spin" size={14}/> : <Check size={14}/>}</button>
            <button type="button" aria-label="Cancel renaming" onClick={() => setRenaming(null)}><X size={14}/></button>
          </form> : confirmDelete === item.id ? <div className="chat-history-confirm" role="group" aria-label={`Delete ${item.title}`}>
            <span>Delete this chat for good?</span>
            <button type="button" className="is-danger" onClick={() => void remove(item.id)} disabled={busyId === item.id} autoFocus>{busyId === item.id ? <LoaderCircle className="spin" size={14}/> : 'Delete'}</button>
            <button type="button" onClick={() => setConfirmDelete('')}>Keep</button>
          </div> : <>
            <button type="button" className="chat-history-open" onClick={() => void openChat(item.id)} disabled={disabled || Boolean(busyId)} aria-current={item.id === activeId ? 'true' : undefined}>
              <strong>{item.title}</strong>
              <small>{whenSaved(item.updatedAt)} · {Math.ceil(item.messageCount / 2)} {Math.ceil(item.messageCount / 2) === 1 ? 'reply' : 'replies'}</small>
              {busyId === item.id && <LoaderCircle className="spin" size={14}/>}
            </button>
            <span className="chat-history-actions">
              <button type="button" aria-label={`Rename ${item.title}`} title="Rename" onClick={() => setRenaming({ id: item.id, title: item.title })} disabled={Boolean(busyId)}><Pencil size={14}/></button>
              <button type="button" aria-label={`Delete ${item.title}`} title="Delete" onClick={() => setConfirmDelete(item.id)} disabled={Boolean(busyId) || disabled}><Trash2 size={14}/></button>
            </span>
          </>}
        </li>)}</ul>}
    </section>}
  </div>
}
