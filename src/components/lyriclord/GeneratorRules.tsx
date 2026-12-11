import { useCallback, useEffect, useState } from 'react'
import { Check, ListChecks, LoaderCircle, Plus, Replace, RotateCcw, Save, Sparkles, TriangleAlert, Undo2, X } from 'lucide-react'
import { requestApi } from '@/lib/request-api'
import { appendRules } from '@/lib/rules-text'
import type { RuleProposal } from '@/lib/studio-types'

export const RULES_LIMIT = 6000

type Change = { rules: string; label: string }

export function useGeneratorRules(enabled: boolean) {
  const [saved, setSaved] = useState('')
  const [draft, setDraft] = useState('')
  const [loaded, setLoaded] = useState(false)
  const [saving, setSaving] = useState(false)
  const [notice, setNotice] = useState('')
  const [failure, setFailure] = useState('')
  const [undo, setUndo] = useState<Change | null>(null)

  useEffect(() => {
    if (!enabled) { setSaved(''); setDraft(''); setLoaded(false); setUndo(null); return }
    let active = true
    requestApi('/api/lyric-rules').then((result: { rules: string }) => {
      if (!active) return
      setSaved(result.rules || ''); setDraft(result.rules || ''); setLoaded(true)
    }).catch(() => { if (active) { setLoaded(true); setFailure('Your Generator System Rules could not be loaded. Refresh to try again.') } })
    return () => { active = false }
  }, [enabled])

  const commit = useCallback(async (next: string, label: string) => {
    if (next.length > RULES_LIMIT) { setFailure(`Keep your rules under ${RULES_LIMIT.toLocaleString('en-US')} characters.`); return false }
    setSaving(true); setFailure(''); setNotice('')
    const before = saved
    try {
      const result: { rules: string } = next.trim() ? await requestApi('/api/lyric-rules', { rules: next }, 'PUT') : await requestApi('/api/lyric-rules', undefined, 'DELETE')
      setSaved(result.rules); setDraft(result.rules)
      setUndo({ rules: before, label })
      setNotice(`${label}. Your next song uses ${result.rules ? 'these rules' : 'the built-in defaults'}.`)
      return true
    } catch (error) {
      setFailure(error instanceof Error ? error.message : 'Your rules could not be saved. Please try again.')
      return false
    } finally { setSaving(false) }
  }, [saved])

  const undoLast = useCallback(async () => {
    if (!undo || saving) return
    const target = undo
    setSaving(true); setFailure(''); setNotice('')
    try {
      const result: { rules: string } = target.rules.trim() ? await requestApi('/api/lyric-rules', { rules: target.rules }, 'PUT') : await requestApi('/api/lyric-rules', undefined, 'DELETE')
      setSaved(result.rules); setDraft(result.rules); setUndo(null)
      setNotice(`Undid “${target.label}”.`)
    } catch (error) { setFailure(error instanceof Error ? error.message : 'Undo failed. Please try again.') }
    finally { setSaving(false) }
  }, [undo, saving])

  return { saved, draft, setDraft, loaded, saving, notice, setNotice, failure, setFailure, undo, commit, undoLast, dirty: draft !== saved }
}

export type GeneratorRulesState = ReturnType<typeof useGeneratorRules>
type Proposal = RuleProposal & { use: boolean }

export function GeneratorRules({ rules, busy }: { rules: GeneratorRulesState; busy: boolean }) {
  const [vibe, setVibe] = useState('')
  const [building, setBuilding] = useState(false)
  const [buildError, setBuildError] = useState('')
  const [proposals, setProposals] = useState<Proposal[]>([])
  const locked = busy || rules.saving || !rules.loaded
  const picked = proposals.filter(item => item.use && item.text.trim())
  const conflicts = proposals.filter(item => item.conflict)

  async function buildRules() {
    if (!vibe.trim() || building || locked) return
    setBuilding(true); setBuildError('')
    try {
      const result: { rules: RuleProposal[] } = await requestApi('/api/studio', { kind: 'lyrics', action: 'rules', prompt: vibe.trim(), rules: rules.draft })
      setProposals(result.rules.map(item => ({ ...item, use: true })))
    } catch (error) { setBuildError(error instanceof Error ? error.message : 'The Rules Builder is unavailable. Please try again.') }
    finally { setBuilding(false) }
  }

  async function addRules() {
    if (!picked.length) return
    const next = appendRules(rules.draft, picked.map(item => item.text))
    if (next.length > RULES_LIMIT) { rules.setFailure(`Adding these would pass ${RULES_LIMIT.toLocaleString('en-US')} characters. Untick some rules or trim your current ones.`); return }
    if (await rules.commit(next, `Added ${picked.length} rule${picked.length === 1 ? '' : 's'}`)) { setProposals([]); setVibe('') }
  }

  async function replaceRules() {
    if (!picked.length) return
    if (rules.draft.trim() && !window.confirm(`Replace all your current Generator System Rules with the ${picked.length} ticked rule${picked.length === 1 ? '' : 's'}? You can undo this right after.`)) return
    if (await rules.commit(appendRules('', picked.map(item => item.text)), 'Replaced your rules')) { setProposals([]); setVibe('') }
  }

  async function resetRules() {
    if (!window.confirm('Clear all your Generator System Rules and go back to the built-in defaults? You can undo this right after.')) return
    await rules.commit('', 'Reset to defaults')
  }

  const update = (index: number, change: Partial<Proposal>) => setProposals(items => items.map((item, at) => at === index ? { ...item, ...change } : item))

  return <section className="ll-rules-panel" aria-labelledby="ll-rules-title">
    <div className="panel-heading"><span className="number-tag">03</span><h2 id="ll-rules-title">Generator System Rules</h2><span className="panel-caption">YOUR RULES</span></div>
    <p className="box-hint ll-rules-intro">These rules steer every LyricLord request: new songs, fine-tunes, revamps and the Suno style prompt. They outrank the built-in style rules, your song settings and your style instructions. Safety, formatting and the no-code rule always stay in place.</p>
    <div className="ll-rules-grid">
      <div className="ll-rules-box">
        <label className="field-label" htmlFor="ll-rules">Your rules<span>One rule per line works best. Saved to your account, kept when you forget previous prompts.</span></label>
        <textarea id="ll-rules" className="brief-textarea ll-rules-text" rows={11} maxLength={RULES_LIMIT} value={rules.draft} disabled={locked} placeholder={rules.loaded ? 'No rules yet. LyricLord uses its built-in style rules.\nWrite your own here, or describe the vibe and let the Rules Builder draft them.' : 'Loading your rules…'} aria-describedby="ll-rules-count" onChange={(event) => { rules.setDraft(event.target.value); rules.setNotice('') }}/>
        <div className="ll-rules-meta"><span id="ll-rules-count" className={rules.draft.length > RULES_LIMIT * 0.9 ? 'is-near' : ''}>{rules.draft.length.toLocaleString('en-US')} / {RULES_LIMIT.toLocaleString('en-US')} characters</span>{rules.dirty && <span className="ll-unsaved">Unsaved changes</span>}</div>
        <div className="ll-rules-actions">
          <button type="button" className="secondary-button ll-save" onClick={() => void rules.commit(rules.draft, 'Saved your rules')} disabled={locked || !rules.dirty}>{rules.saving ? <LoaderCircle size={14} className="spin"/> : <Save size={14}/>} Save rules</button>
          {rules.dirty && <button type="button" className="secondary-button" onClick={() => rules.setDraft(rules.saved)} disabled={locked}><X size={14}/> Discard edits</button>}
          <button type="button" className="secondary-button" onClick={() => void rules.undoLast()} disabled={locked || !rules.undo} title={rules.undo ? `Undo: ${rules.undo.label}` : 'Nothing to undo'}><Undo2 size={14}/> Undo last change</button>
          <button type="button" className="secondary-button ll-reset" onClick={() => void resetRules()} disabled={locked || (!rules.saved && !rules.draft)}><RotateCcw size={14}/> Reset to defaults</button>
        </div>
        {rules.failure && <p className="ll-error" role="alert">{rules.failure}</p>}
        {rules.notice && <p className="fresh-note ll-notice" role="status"><Check size={13}/> {rules.notice}</p>}
      </div>
      <div className="ll-builder">
        <label className="field-label" htmlFor="ll-vibe"><span className="ll-builder-title"><Sparkles size={14}/> Describe the vibe</span><span>Say it loosely, like you would to a producer. The Rules Builder turns it into clean rules you can review before anything changes.</span></label>
        <textarea id="ll-vibe" className="brief-textarea" rows={4} maxLength={4000} value={vibe} disabled={locked || building} placeholder="For example: make it sound less AI, more emotional and conversational, like a real person talking, don't force phrases or rhymes just to make them rhyme" onChange={(event) => setVibe(event.target.value)}/>
        <button type="button" className="primary-button ll-build" onClick={() => void buildRules()} disabled={locked || building || !vibe.trim()}>{building ? <LoaderCircle size={16} className="spin"/> : <ListChecks size={16}/>} {building ? 'Building rules…' : 'Build rules'}</button>
        {buildError && <p className="ll-error" role="alert">{buildError}</p>}
        {proposals.length > 0 && <fieldset className="ll-proposals" disabled={locked}>
          <legend>Proposed rules <small>Tick the ones you want and edit any wording first.</small></legend>
          {conflicts.length > 0 && <p className="ll-conflict-summary" role="alert"><TriangleAlert size={15}/> {conflicts.length} proposed rule{conflicts.length === 1 ? ' clashes' : 's clash'} with your current rules. Check {conflicts.length === 1 ? 'it' : 'them'} below before you apply.</p>}
          <ol>{proposals.map((item, index) => <li key={index} className={`${item.use ? 'is-on' : ''} ${item.conflict ? 'has-conflict' : ''}`}>
            <input type="checkbox" checked={item.use} onChange={(event) => update(index, { use: event.target.checked })} aria-label={`Use proposed rule ${index + 1}`}/>
            <div>
              <textarea value={item.text} rows={2} maxLength={400} aria-label={`Proposed rule ${index + 1}`} onChange={(event) => update(index, { text: event.target.value })}/>
              {item.reason && <small>{item.reason}</small>}
              {item.conflict && <p className="ll-conflict"><TriangleAlert size={13}/> <span><strong>Conflict:</strong> {item.conflict}</span></p>}
            </div>
          </li>)}</ol>
          <div className="ll-proposal-actions">
            <button type="button" className="secondary-button ll-add" onClick={() => void addRules()} disabled={!picked.length}><Plus size={14}/> Add to rules ({picked.length})</button>
            <button type="button" className="secondary-button" onClick={() => void replaceRules()} disabled={!picked.length}><Replace size={14}/> Replace rules</button>
            <button type="button" className="secondary-button" onClick={() => setProposals([])}><X size={14}/> Discard</button>
          </div>
        </fieldset>}
      </div>
    </div>
  </section>
}
