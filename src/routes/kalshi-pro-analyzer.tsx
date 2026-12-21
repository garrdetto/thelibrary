import { createFileRoute } from '@tanstack/react-router'
import { lazy, Suspense, useEffect, useState, type ComponentType, type ReactNode } from 'react'
import { LoaderCircle } from 'lucide-react'
import { useStandalonePage } from '@/lib/standalone-page'

const ProAnalyzer = lazy<ComponentType>(() => import.meta.env.SSR ? Promise.resolve({ default: () => null }) : import('@/components/kalshi-pro/ProAnalyzer'))

export const Route = createFileRoute('/kalshi-pro-analyzer')({
  head: () => ({ meta: [{ title: 'Kalshi Pro Analyzer' }, { name: 'description', content: 'Independent fair prices for Kalshi sports markets: team totals, spreads, winners and tennis, with +EV picks and combos.' }, { name: 'robots', content: 'noindex, nofollow' }] }),
  component: KalshiProPage,
})

type Viewer = { state: 'loading' } | { state: 'ready'; username: string | null; isAdmin: boolean } | { state: 'error' }

const gateStyle = { minHeight: '100dvh', display: 'grid', placeItems: 'center', alignContent: 'center', gap: 12, padding: 24, textAlign: 'center', background: '#06090f', color: '#8090a8', fontFamily: "'TL Fox Dollar', ui-sans-serif, system-ui, sans-serif" } as const

function Gate({ children }: { children: ReactNode }) {
  return <div style={gateStyle} role="status">{children}</div>
}

function KalshiProPage() {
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
  if (viewer.state === 'loading') return <Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Checking your account…</p></Gate>
  if (viewer.state === 'error') return <Gate><h2 style={{ color: '#d7e0ee', margin: 0 }}>Could not check your account</h2><p>Reload the page to try again.</p></Gate>
  if (!viewer.isAdmin) return <Gate><h2 style={{ color: '#d7e0ee', margin: 0 }}>Administrator only</h2><p>{viewer.username ? 'This page is only open to the site administrator.' : 'Sign in as the administrator on the library, then come back to this page.'}</p><a href="/" style={{ color: '#38bdf8' }}>Go to the library</a></Gate>
  return <Suspense fallback={<Gate><LoaderCircle size={22} className="spin" aria-hidden/><p>Loading the analyzer…</p></Gate>}><ProAnalyzer/></Suspense>
}
