import { createFileRoute } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { ArrowLeft, Languages, LoaderCircle } from 'lucide-react'
import { useStandalonePage } from '@/lib/standalone-page'
import '@/components/admin/translator/translator.css'

const SlangTranslator = lazy<ComponentType>(() => import.meta.env.SSR ? Promise.resolve({ default: () => null }) : import('@/components/admin/translator/SlangTranslator'))

export const Route = createFileRoute('/translator')({
  head: () => ({ meta: [{ title: 'Slang translator' }, { name: 'description', content: 'Type a message and copy it back in another style.' }, { name: 'robots', content: 'noindex, nofollow' }, { name: 'theme-color', content: '#111829' }] }),
  component: TranslatorPage,
})

type Viewer = { state: 'loading' } | { state: 'ready'; username: string | null; isAdmin: boolean } | { state: 'error' }

function Gate({ children }: { children: ReactNode }) {
  return <div className="st-gate" role="status">{children}</div>
}

function TranslatorPage() {
  useStandalonePage()
  const [viewer, setViewer] = useState<Viewer>({ state: 'loading' })
  useEffect(() => {
    let active = true
    fetch('/api/workspace-access', { headers: { Accept: 'application/json' } })
      .then(async response => {
        const result = await response.json() as { username?: string | null; isAdmin?: boolean }
        if (active) setViewer(response.ok ? { state: 'ready', username: result.username ?? null, isAdmin: Boolean(result.isAdmin) } : { state: 'error' })
      })
      .catch(() => { if (active) setViewer({ state: 'error' }) })
    return () => { active = false }
  }, [])

  return <div className="st-page">
    <header className="st-appbar">
      <h1><Languages size={18} aria-hidden/> Slang translator</h1>
      <span className="st-appbar-side">
        <a className="adm-btn adm-btn-ghost st-back" href="/#admin/overview"><ArrowLeft size={14} aria-hidden/> Admin</a>
      </span>
    </header>
    <main className="st-main">
      {viewer.state === 'loading' && <Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Checking your account…</p></Gate>}
      {viewer.state === 'error' && <Gate><h2>Could not check your account</h2><p>Reload the page to try again.</p></Gate>}
      {viewer.state === 'ready' && !viewer.isAdmin && <Gate><h2>Administrator only</h2><p>{viewer.username ? 'This page is only open to the site administrator.' : 'Sign in as the administrator on the library, then come back to this page.'}</p><a className="adm-btn adm-btn-primary" href="/">Go to the library</a></Gate>}
      {viewer.state === 'ready' && viewer.isAdmin && <Suspense fallback={<Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Opening the translator…</p></Gate>}><SlangTranslator/></Suspense>}
    </main>
  </div>
}
