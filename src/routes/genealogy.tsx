import { createFileRoute } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState, type ComponentType } from 'react'
import { ArrowLeft, LoaderCircle, Network } from 'lucide-react'
import '@/components/genealogy/genealogy.css'

const GenealogyApp = lazy<ComponentType>(() => import.meta.env.SSR ? Promise.resolve({ default: () => null }) : import('@/components/genealogy/GenealogyApp'))

export const Route = createFileRoute('/genealogy')({
  head: () => ({ meta: [{ title: 'Genealogy' }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: GenealogyPage,
})

type Viewer = { state: 'loading' } | { state: 'ready'; username: string } | { state: 'missing' } | { state: 'error' }

function Gate({ children }: { children: React.ReactNode }) {
  return <div className="gn-gate" role="status">{children}</div>
}

function GenealogyPage() {
  const [viewer, setViewer] = useState<Viewer>({ state: 'loading' })

  useEffect(() => {
    let active = true
    fetch('/api/genealogy/access', { headers: { Accept: 'application/json' } })
      .then(async response => {
        if (!active) return
        if (response.status === 404) { setViewer({ state: 'missing' }); return }
        const result = await response.json() as { username?: string }
        setViewer(response.ok ? { state: 'ready', username: result.username ?? '' } : { state: 'error' })
      })
      .catch(() => { if (active) setViewer({ state: 'error' }) })
    return () => { active = false }
  }, [])

  if (viewer.state === 'missing') return <div className="gn-page"><main className="gn-main"><Gate><h2>Page not found</h2><p>There is nothing at this address.</p><a className="gn-button" href="/">Go to the library</a></Gate></main></div>

  return <div className="gn-page">
    <header className="gn-appbar">
      <h1 className="gn-brand"><span aria-hidden="true"><Network size={18} strokeWidth={2}/></span>Genealogy<small>family tree research</small></h1>
      <div className="gn-appbar-side">
        {viewer.state === 'ready' && viewer.username && <span className="gn-user">{viewer.username}</span>}
        <a className="gn-exit" href="/#admin/overview"><ArrowLeft size={13} aria-hidden="true"/>Admin console</a>
      </div>
    </header>
    <main className="gn-main">
      {viewer.state === 'loading' && <Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Checking your account…</p></Gate>}
      {viewer.state === 'error' && <Gate><h2>Could not check your account</h2><p>Reload the page to try again.</p></Gate>}
      {viewer.state === 'ready' && <Suspense fallback={<Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Loading…</p></Gate>}><GenealogyApp/></Suspense>}
    </main>
  </div>
}
