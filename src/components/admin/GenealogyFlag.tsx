import { useEffect, useState } from 'react'
import { Network } from 'lucide-react'

type FlagState = { state: 'hidden' } | { state: 'ready'; enabled: boolean; owner: boolean } | { state: 'saving'; enabled: boolean; owner: boolean; error?: string }

/** The owner's switch for the genealogy module, and the link to it for administrators once it is on. Renders nothing for anyone else. */
export function GenealogyFlag() {
  const [flag, setFlag] = useState<FlagState>({ state: 'hidden' })
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    fetch('/api/genealogy-flag', { headers: { Accept: 'application/json' } })
      .then(async response => {
        if (!active || !response.ok) return
        const body = await response.json() as { enabled: boolean; owner: boolean }
        setFlag({ state: 'ready', enabled: body.enabled, owner: body.owner })
      })
      .catch(() => undefined)
    return () => { active = false }
  }, [])

  if (flag.state === 'hidden') return null

  async function toggle(enabled: boolean) {
    if (flag.state === 'hidden') return
    setFlag({ state: 'saving', enabled, owner: flag.owner })
    setError(null)
    try {
      const response = await fetch('/api/genealogy-flag', { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json' }, body: JSON.stringify({ enabled }) })
      if (!response.ok) throw new Error('save failed')
      const body = await response.json() as { enabled: boolean }
      setFlag({ state: 'ready', enabled: body.enabled, owner: true })
    } catch {
      setError('Could not save the switch. Please try again.')
      setFlag({ state: 'ready', enabled: !enabled, owner: true })
    }
  }

  return <section className="adm-card" aria-label="Genealogy">
    <div className="adm-card-head"><h3 style={{ display: 'flex', alignItems: 'center', gap: 8 }}><Network size={16} aria-hidden/>Genealogy</h3></div>
    {flag.owner && <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 14 }}>
      <input type="checkbox" checked={flag.enabled} disabled={flag.state === 'saving'} onChange={event => void toggle(event.target.checked)}/>
      Turn on the genealogy module for administrators
    </label>}
    {flag.owner && <p className="adm-muted" style={{ margin: '6px 0 0' }}>While it is off, the page and its API answer like any unknown address.</p>}
    {flag.enabled && <p style={{ margin: '8px 0 0' }}><a className="adm-link" href="/genealogy">Open Genealogy</a></p>}
    {error && <p role="alert" style={{ margin: '6px 0 0' }}>{error}</p>}
  </section>
}
