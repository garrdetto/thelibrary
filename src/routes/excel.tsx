import { createFileRoute } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { ArrowLeft, FileSpreadsheet, LoaderCircle } from 'lucide-react'
import { useStandalonePage } from '@/lib/standalone-page'
import '@/components/admin/excel/excel.css'

const ExcelWorkbench = lazy<ComponentType>(() => import.meta.env.SSR ? Promise.resolve({ default: () => null }) : import('@/components/admin/excel/ExcelWorkbench'))

export const Route = createFileRoute('/excel')({
  head: () => ({ meta: [{ title: 'Excel workbench' }, { name: 'description', content: 'Open a workbook in the browser to edit formulas, conditional formats, names and macros.' }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: ExcelPage,
})

type Viewer = { state: 'loading' } | { state: 'ready'; username: string | null; isAdmin: boolean } | { state: 'error' }

function Gate({ children }: { children: ReactNode }) {
  return <div className="xw-gate" role="status">{children}</div>
}

function ExcelPage() {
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

  return <div className="xw-page">
    <header className="xw-appbar">
      <h1><FileSpreadsheet size={18} aria-hidden/> Excel workbench</h1>
      <span className="xw-appbar-side">
        {viewer.state === 'ready' && viewer.username && <span className="xw-muted">{viewer.username}</span>}
        <a className="adm-btn adm-btn-ghost xw-btn-sm" href="/#admin/overview"><ArrowLeft size={14} aria-hidden/> Admin console</a>
      </span>
    </header>
    <main className="xw-page-main">
      {viewer.state === 'loading' && <Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Checking your account…</p></Gate>}
      {viewer.state === 'error' && <Gate><h2>Could not check your account</h2><p>Reload the page to try again.</p></Gate>}
      {viewer.state === 'ready' && !viewer.isAdmin && <Gate><h2>Administrator only</h2><p>{viewer.username ? 'This page is only open to the site administrator.' : 'Sign in as the administrator on the library, then come back to this page.'}</p><a className="adm-btn adm-btn-primary" href="/">Go to the library</a></Gate>}
      {viewer.state === 'ready' && viewer.isAdmin && <Suspense fallback={<Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Opening the Excel workbench…</p></Gate>}><ExcelWorkbench/></Suspense>}
    </main>
  </div>
}
