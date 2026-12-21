import { useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent, PointerEvent } from 'react'
import { ArrowDown, ArrowUp, ChevronsUp, Eye, EyeOff, GripVertical, LoaderCircle, RotateCcw, Star } from 'lucide-react'
import { learningModules } from '@/lib/modules'
import type { ModuleId } from '@/lib/modules'
import { arrangeModules, isPrivateModule, normalizeModuleLayout, sameLayout } from '@/lib/module-layout'
import type { ModuleLayout } from '@/lib/module-layout'
import { loadModuleLayout, resetModuleLayout, saveModuleLayout, useModuleLayout } from '@/lib/use-module-layout'
import { LibraryCategories } from './LibraryCategories'

const byId = new Map(learningModules.map(item => [item.id, item]))

function move<T>(list: T[], from: number, to: number) {
  const next = [...list]
  const [item] = next.splice(from, 1)
  next.splice(Math.max(0, Math.min(next.length, to)), 0, item)
  return next
}

export function LibraryArrange() {
  // The editor arranges the public library, where private modules are always hidden; the administrator's own
  // layout shows them, so put them back before editing.
  const viewerLayout = useModuleLayout()
  const saved = useMemo(() => normalizeModuleLayout(viewerLayout), [viewerLayout])
  const [draft, setDraft] = useState<ModuleLayout>(saved)
  const [dragging, setDragging] = useState<ModuleId | null>(null)
  const [busy, setBusy] = useState<'save' | 'reset' | null>(null)
  const [notice, setNotice] = useState<{ tone: 'ok' | 'error'; text: string } | null>(null)
  const [announce, setAnnounce] = useState('')
  const listRef = useRef<HTMLOListElement>(null)
  const [tab, setTab] = useState<'order' | 'categories'>('order')
  const dirty = !sameLayout(draft, saved)
  const blankCategory = draft.categories.some(item => !item.name.trim())

  useEffect(() => { void loadModuleLayout(true) }, [])
  useEffect(() => { if (!dirty) setDraft(saved) }, [saved])

  const featuredId = useMemo(() => arrangeModules(draft).featured.id, [draft])
  const hidden = new Set(draft.hidden)
  const shownCount = draft.order.length - hidden.size

  function reorder(id: ModuleId, to: number, say = true) {
    setDraft(current => {
      const from = current.order.indexOf(id)
      if (from < 0 || from === to) return current
      return { ...current, order: move(current.order, from, to) }
    })
    if (say) setAnnounce(`${byId.get(id)?.title} moved to position ${to + 1} of ${draft.order.length}.`)
  }

  function onHandleKey(event: KeyboardEvent<HTMLButtonElement>, id: ModuleId, index: number) {
    const to = event.key === 'ArrowUp' ? index - 1 : event.key === 'ArrowDown' ? index + 1 : event.key === 'Home' ? 0 : event.key === 'End' ? draft.order.length - 1 : null
    if (to === null || to < 0 || to >= draft.order.length) return
    event.preventDefault()
    reorder(id, to)
    requestAnimationFrame(() => document.getElementById(`arrange-handle-${id}`)?.focus())
  }

  function onPointerDown(event: PointerEvent<HTMLButtonElement>, id: ModuleId) {
    if (event.button !== 0) return
    event.preventDefault()
    event.currentTarget.setPointerCapture(event.pointerId)
    setDragging(id)
  }

  function onPointerMove(event: PointerEvent<HTMLButtonElement>, id: ModuleId) {
    if (dragging !== id || !listRef.current) return
    const rows = [...listRef.current.querySelectorAll<HTMLLIElement>('li[data-id]')].filter(row => row.dataset.id !== id)
    let target = 0
    for (const row of rows) { const box = row.getBoundingClientRect(); if (event.clientY > box.top + box.height / 2) target++ }
    const from = draft.order.indexOf(id)
    if (target !== from) reorder(id, target, false)
  }

  function onPointerUp(id: ModuleId) {
    if (dragging !== id) return
    setDragging(null)
    setAnnounce(`${byId.get(id)?.title} dropped at position ${draft.order.indexOf(id) + 1}.`)
  }

  function toggleHidden(id: ModuleId) {
    if (!hidden.has(id) && shownCount <= 1) { setNotice({ tone: 'error', text: 'Keep at least one module in the library.' }); return }
    setDraft(current => {
      const showing = current.hidden.includes(id)
      const nextHidden = showing ? current.hidden.filter(item => item !== id) : [...current.hidden, id]
      const released = !isPrivateModule(id) ? current.released : showing ? [...new Set([...current.released, id])] : current.released.filter(item => item !== id)
      return { ...current, hidden: nextHidden, released, featured: current.featured === id && nextHidden.includes(id) ? null : current.featured }
    })
  }

  async function save() {
    setBusy('save'); setNotice(null)
    try { setDraft(await saveModuleLayout(draft)); setNotice({ tone: 'ok', text: 'Library published. Everyone sees it on their next visit.' }) }
    catch (error) { setNotice({ tone: 'error', text: (error as Error).message }) }
    finally { setBusy(null) }
  }

  async function reset() {
    if (!window.confirm('Put every module back in its original order, show them all (private modules go back to admin and granted people only), clear the featured and Top 5 picks and restore the original categories?')) return
    setBusy('reset'); setNotice(null)
    try { setDraft(await resetModuleLayout()); setNotice({ tone: 'ok', text: 'Library order reset to the default.' }) }
    catch (error) { setNotice({ tone: 'error', text: (error as Error).message }) }
    finally { setBusy(null) }
  }

  return <div className="adm-arrange">
    <div className="adm-toolbar">
      <div className="adm-toolbar-stats">
        <span><b>{shownCount}</b> shown</span>
        <span><b>{hidden.size}</b> hidden</span>
        <span><Star size={13} aria-hidden/> {byId.get(featuredId)?.title}</span>
        {saved.updatedAt && <span className="adm-muted">Published {new Date(saved.updatedAt).toLocaleString()}</span>}
      </div>
      <button type="button" className="adm-btn adm-btn-ghost" onClick={() => void reset()} disabled={busy !== null}>{busy === 'reset' ? <LoaderCircle className="spin" size={15}/> : <RotateCcw size={15} aria-hidden/>} Reset to default</button>
    </div>

    <div className="adm-segment adm-arrange-tabs" role="group" aria-label="Library settings">
      <button type="button" className={tab === 'order' ? 'is-active' : ''} aria-pressed={tab === 'order'} onClick={() => setTab('order')}>Order &amp; visibility</button>
      <button type="button" className={tab === 'categories' ? 'is-active' : ''} aria-pressed={tab === 'categories'} onClick={() => setTab('categories')}>Top 5 &amp; categories <span>{draft.categories.length}</span></button>
    </div>

    {tab === 'categories' ? <LibraryCategories draft={draft} setDraft={setDraft}/> : <>
    <p className="adm-help">Drag a module by its handle, or focus the handle and use the arrow keys (Home and End jump to the ends). The order here is the order of the homepage grid and of each sidebar category; the star picks the featured module at the top of the homepage. Hide takes a module off the site: it leaves the homepage, the sidebar and the Top 5, and its links stop opening it for everyone but administrators.</p>

    <ol ref={listRef} className={`adm-arrange-list${dragging ? ' is-dragging' : ''}`} aria-label="Module order">
      {draft.order.map((id, index) => {
        const item = byId.get(id)!
        const isHidden = hidden.has(id)
        return <li key={id} data-id={id} className={`${dragging === id ? 'is-lifted' : ''}${isHidden ? ' is-hidden' : ''}`}>
          <button type="button" id={`arrange-handle-${id}`} className="adm-handle" aria-label={`Move ${item.title}, position ${index + 1} of ${draft.order.length}`} aria-describedby="arrange-help"
            onPointerDown={event => onPointerDown(event, id)} onPointerMove={event => onPointerMove(event, id)} onPointerUp={() => onPointerUp(id)} onPointerCancel={() => onPointerUp(id)} onKeyDown={event => onHandleKey(event, id, index)}>
            <GripVertical size={18} aria-hidden/>
          </button>
          <span className="adm-rank" aria-hidden>{index + 1}</span>
          <img src={item.image} alt="" loading="lazy"/>
          <span className="adm-arrange-meta">
            <strong>{item.title}{featuredId === id && <em className="adm-pill adm-pill-accent">Featured</em>}{isHidden && (isPrivateModule(id) ? <em className="adm-pill" title="Only administrators and people you grant it to can open it">Private</em> : <em className="adm-pill">Hidden</em>)}</strong>
            <small>{item.subject}{(draft.assignments[id] ?? []).length > 0 && ` · ${draft.categories.filter(category => draft.assignments[id]?.includes(category.id)).map(category => category.name).join(', ')}`}</small>
          </span>
          <span className="adm-arrange-actions">
            <button type="button" className="adm-icon" onClick={() => reorder(id, 0)} disabled={index === 0} title="Move to top" aria-label={`Move ${item.title} to the top`}><ChevronsUp size={16} aria-hidden/></button>
            <button type="button" className="adm-icon" onClick={() => reorder(id, index - 1)} disabled={index === 0} title="Move up" aria-label={`Move ${item.title} up`}><ArrowUp size={16} aria-hidden/></button>
            <button type="button" className="adm-icon" onClick={() => reorder(id, index + 1)} disabled={index === draft.order.length - 1} title="Move down" aria-label={`Move ${item.title} down`}><ArrowDown size={16} aria-hidden/></button>
            <button type="button" className={`adm-icon${featuredId === id ? ' is-on' : ''}`} onClick={() => setDraft(current => ({ ...current, featured: id }))} disabled={isHidden} aria-pressed={featuredId === id} title="Feature on the homepage" aria-label={`Feature ${item.title} on the homepage`}><Star size={16} aria-hidden/></button>
            <button type="button" className={`adm-hide-toggle${isHidden ? ' is-off' : ''}`} onClick={() => toggleHidden(id)} aria-pressed={isHidden} title={isHidden ? (isPrivateModule(id) ? 'Private: only administrators and people you grant it to can open it. Click to publish it to everyone' : 'Hidden from the site. Click to show it again') : 'Hide from the site'} aria-label={isHidden ? `Show ${item.title} on the site` : `Hide ${item.title} from the site`}>{isHidden ? <EyeOff size={15} aria-hidden/> : <Eye size={15} aria-hidden/>}<span>{isHidden ? 'Hidden' : 'Hide'}</span></button>
          </span>
        </li>
      })}
    </ol>
    <p id="arrange-help" className="adm-sr">Use the arrow keys to move this module.</p>
    <p className="adm-sr" aria-live="polite">{announce}</p>
    </>}

    <div className={`adm-savebar${dirty ? ' is-dirty' : ''}`} role="region" aria-label="Save changes">
      <span>{dirty ? 'You have unpublished changes to the library.' : notice?.tone === 'ok' ? notice.text : 'The library is up to date.'}</span>
      <div>
        <button type="button" className="adm-btn adm-btn-ghost" onClick={() => setDraft(saved)} disabled={!dirty || busy !== null}>Discard</button>
        <button type="button" className="adm-btn adm-btn-primary" onClick={() => void save()} disabled={!dirty || blankCategory || busy !== null}>{busy === 'save' ? <><LoaderCircle className="spin" size={15}/> Publishing…</> : 'Publish library'}</button>
      </div>
    </div>
    {notice?.tone === 'error' && <p role="alert" className="adm-error">{notice.text}</p>}
  </div>
}
