import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, LoaderCircle, RefreshCcw, Search, TriangleAlert } from 'lucide-react'
import { smartCombos, trendingPicks, type BoardInput, type ComboFilter, type FairBoard, type FairRow, type SmartCombo } from '@/lib/sports-desk/fair/board'
import { loadLeague, priceBoard, refreshQuotes, type LoadedLeague } from '@/lib/sports-desk/fair/client'
import { PRO_LEAGUES, type ProLeague } from '@/lib/sports-desk/fair/leagues'
import { ComboSlip } from './ComboSlip'
import { OddsTable } from './OddsTable'
import { PanelBoundary, Skeleton } from './PanelBoundary'
import { ComboControls, SinglePicks, SmartCombos, TrendingPicks } from './Picks'
import { Projections } from './Projections'
import { TennisPanel } from './TennisPanel'
import { TennisResearchPanel } from './TennisResearch'
import './kalshi-pro.css'

type Tab = 'picks' | 'table' | 'research' | 'tennis' | 'projections'
type KindFilter = 'all' | FairRow['kind']
const TABS: { id: Tab; label: string }[] = [
  { id: 'picks', label: 'SUGGESTED PICKS & SMART COMBOS' },
  { id: 'table', label: 'UNDERESTIMATED ODDS' },
  { id: 'research', label: 'TENNIS RESEARCH' },
  { id: 'tennis', label: 'TENNIS LAST-10' },
  { id: 'projections', label: 'PROJECTIONS' },
]
const KINDS: { id: KindFilter; label: string }[] = [
  { id: 'all', label: 'ALL' },
  { id: 'winner', label: 'WINNERS' },
  { id: 'total', label: 'TOTALS' },
  { id: 'spread', label: 'SPREADS' },
  { id: 'games', label: 'TENNIS GAMES' },
]
const QUOTE_REFRESH_MS = 60_000

interface LeagueState { share: number; error: string | null; loading: boolean }

function inputFrom(loaded: Record<string, LoadedLeague>, now: number): BoardInput {
  const items = Object.values(loaded)
  return {
    now,
    team: items.flatMap(item => item.kind === 'team' ? [item.input] : []),
    tennis: items.flatMap(item => item.kind === 'tennis' ? [item.input] : []),
  }
}

export default function ProAnalyzer() {
  const [loaded, setLoaded] = useState<Record<string, LoadedLeague>>({})
  const [status, setStatus] = useState<Record<string, LeagueState>>({})
  const [selected, setSelected] = useState<Set<string>>(() => new Set(PRO_LEAGUES.filter(league => league.initial).map(league => league.key)))
  const [board, setBoard] = useState<FairBoard | null>(null)
  const [pricing, setPricing] = useState(false)
  const [pricingError, setPricingError] = useState<string | null>(null)
  const [pricedAt, setPricedAt] = useState<number | null>(null)
  const [tab, setTab] = useState<Tab>('picks')
  const [kind, setKind] = useState<KindFilter>('all')
  const [minEdge, setMinEdge] = useState(0.02)
  const [query, setQuery] = useState('')
  const [slip, setSlip] = useState<FairRow[]>([])
  const [stake, setStake] = useState(50)
  const [comboFilter, setComboFilter] = useState<ComboFilter>({ count: 6, maxLegs: 3, minLegEdge: 0.02, payoutMin: 1.3, payoutMax: 6 })
  const [showMath, setShowMath] = useState(false)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const started = useRef(new Set<string>())
  const priceSerial = useRef(0)

  const reprice = useCallback((next: Record<string, LoadedLeague>) => {
    const serial = ++priceSerial.current
    setPricing(true)
    priceBoard(inputFrom(next, Date.now()))
      .then(result => { if (serial === priceSerial.current) { setBoard(result); setPricedAt(Date.now()); setPricingError(null) } })
      .catch(error => { if (serial === priceSerial.current) setPricingError(error instanceof Error ? error.message : 'The pricing engine stopped.') })
      .finally(() => { if (serial === priceSerial.current) setPricing(false) })
  }, [])

  const load = useCallback((league: ProLeague) => {
    if (started.current.has(league.key)) return
    started.current.add(league.key)
    setStatus(current => ({ ...current, [league.key]: { share: 0, error: null, loading: true } }))
    queue.current = queue.current.then(async () => {
      try {
        const result = await loadLeague(league, PRO_LEAGUES, Date.now(), share => setStatus(current => ({ ...current, [league.key]: { share, error: null, loading: true } })))
        setStatus(current => ({ ...current, [league.key]: { share: 1, error: result.quoteError, loading: false } }))
        setLoaded(current => ({ ...current, [league.key]: result }))
      } catch (error) {
        started.current.delete(league.key)
        setStatus(current => ({ ...current, [league.key]: { share: 0, error: error instanceof Error ? error.message : 'This league could not be read.', loading: false } }))
      }
    })
  }, [])

  useEffect(() => {
    if (Object.keys(loaded).length) reprice(loaded)
  }, [loaded, reprice])

  useEffect(() => {
    for (const league of PRO_LEAGUES) if (selected.has(league.key)) load(league)
  }, [selected, load])

  const refresh = useCallback(async () => {
    const entries = Object.entries(loaded)
    if (!entries.length) return
    setPricing(true)
    const fresh = await Promise.all(entries.map(([key, item]) => refreshQuotes(item, PRO_LEAGUES).then(next => [key, next] as const).catch(() => [key, item] as const)))
    setLoaded(Object.fromEntries(fresh))
  }, [loaded])

  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh() }, QUOTE_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [refresh])

  const toggle = (league: ProLeague) => setSelected(current => {
    const next = new Set(current)
    if (next.has(league.key)) next.delete(league.key)
    else next.add(league.key)
    return next
  })

  const rows = useMemo(() => {
    if (!board) return []
    const needle = query.trim().toLowerCase()
    return board.rows.filter(row => selected.has(row.league) && row.state !== 'post' && (kind === 'all' || row.kind === kind) && (!needle || `${row.event} ${row.market} ${row.leagueLabel}`.toLowerCase().includes(needle)))
  }, [board, selected, kind, query])
  const singles = useMemo(() => {
    const best = new Map<string, FairRow>()
    for (const row of rows) {
      if (row.ev <= 0 || row.edge < minEdge) continue
      const key = `${row.league}:${row.eventId}:${row.kind}`
      const current = best.get(key)
      if (!current || row.ev > current.ev) best.set(key, row)
    }
    return [...best.values()].sort((a, b) => b.ev - a.ev).slice(0, 20)
  }, [rows, minEdge])
  const combos = useMemo(() => smartCombos(rows, { ...comboFilter, minLegEdge: minEdge }), [rows, comboFilter, minEdge])
  const trending = useMemo(() => trendingPicks(rows), [rows])
  const tennis = useMemo(() => (board?.tennis ?? []).filter(card => selected.has(card.league)), [board, selected])
  const research = useMemo(() => (board?.research ?? []).filter(item => selected.has(item.league)), [board, selected])
  const events = useMemo(() => (board?.events ?? []).filter(event => selected.has(event.league)), [board, selected])
  const inSlip = useMemo(() => new Set(slip.map(leg => leg.id)), [slip])
  const add = (row: FairRow) => setSlip(current => current.some(leg => leg.id === row.id) ? current : [...current.filter(leg => !(leg.league === row.league && leg.eventId === row.eventId && leg.kind === row.kind)), row])
  const addCombo = (combo: SmartCombo) => setSlip(combo.legs)

  const loading = Object.values(status).some(item => item.loading)
  const positive = rows.filter(row => row.ev > 0 && row.edge >= minEdge).length

  return <div className="kpa">
    <header className="kpa-top">
      <div className="kpa-brand"><strong>KALSHI <span>PRO</span> ANALYZER</strong><small>independent fair value · paper only</small></div>
      <div className="kpa-status" role="status">
        {loading ? <><LoaderCircle size={13} className="spin" aria-hidden/> Reading leagues…</> : pricing ? <><LoaderCircle size={13} className="spin" aria-hidden/> Simulating…</> : pricedAt ? <>Priced {new Date(pricedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' })} · {board?.rows.length ?? 0} sides · {positive} +EV</> : 'Starting…'}
      </div>
      <span className="kpa-spacer"/>
      <button type="button" className="kpa-btn" onClick={() => void refresh()} disabled={pricing || !Object.keys(loaded).length} title="Re-read every Kalshi market and re-price"><RefreshCcw size={12} aria-hidden className={pricing ? 'spin' : undefined}/> Refresh</button>
      <button type="button" className="kpa-btn is-ghost" onClick={() => setShowMath(value => !value)} aria-expanded={showMath}><BookOpen size={12} aria-hidden/> How prices are made</button>
      <a className="kpa-btn is-ghost" href="/sports-desk"><ArrowLeft size={12} aria-hidden/> Quant desk</a>
    </header>
    <nav className="kpa-filters" aria-label="Filters">
      <div className="kpa-leagues" role="group" aria-label="Leagues">
        {PRO_LEAGUES.map(league => {
          const state = status[league.key]
          const on = selected.has(league.key)
          return <button key={league.key} type="button" aria-pressed={on} onClick={() => toggle(league)} title={state?.error ?? league.label} className={state?.error && !loaded[league.key] ? 'is-error' : undefined}>
            {league.short}
            {state?.loading ? <small>{Math.round(state.share * 100)}%</small> : null}
            {state?.error ? <TriangleAlert size={10} aria-label="Problem reading this league"/> : null}
          </button>
        })}
      </div>
      <div className="kpa-seg" role="group" aria-label="Market type">
        {KINDS.map(item => <button key={item.id} type="button" aria-pressed={kind === item.id} onClick={() => setKind(item.id)}>{item.label}</button>)}
      </div>
      <label className="kpa-field">Min edge <input type="range" min={0} max={0.15} step={0.005} value={minEdge} onChange={event => setMinEdge(Number(event.target.value))}/> <b>{(minEdge * 100).toFixed(1)} pts</b></label>
      <label className="kpa-field kpa-search"><Search size={12} aria-hidden/><input type="search" placeholder="Team, player or market" value={query} onChange={event => setQuery(event.target.value)} aria-label="Search markets"/></label>
    </nav>
    {showMath ? <section className="kpa-math">
      <p><b>Team sports.</b> Each team gets attack and defense strengths from a recency-weighted fit, log λ_home = μ + h + att_home − def_away. Scores are drawn 20,000 times from a Negative Binomial with Var = λ + λ²/φ (φ fitted per league; Poisson when scores are no more spread). Injuries, back-to-backs and outdoor weather scale λ; in play, λ covers only the time left and starts from the live score. For the six desk sports the win price is 60% the desk's trained model and 40% this simulation.</p>
      <p><b>Tennis.</b> Surface-blended Glicko-2 Elo, plus last-10 form F = Σw·(g − ĝ)/Σw, where g is the share of games won, ĝ the share the two Elos expected, and w = 0.35·0.65^age × surface weight × opponent quality. Head to head adds 200·(wins − expected)/(n + 5). Serve points p = μ_surface ± k·(θ_A − θ_B)/2 go through the exact game, tiebreak, set and match chain, and k is fitted on held-out matches.</p>
      <p><b>Value.</b> Fair price = 100 × P (1¢ to 99¢). Edge = P − Kalshi ask. +EV = P ÷ (ask + 0.07·ask·(1 − ask)) − 1. Combos use legs from different matchups: P = ∏P, price = ∏ask. Trending = 0.6·volume z-score + 0.25·|24h move|/5¢ + 0.35·|1h move|/3¢.</p>
    </section> : null}
    <div className="kpa-body">
      <main className="kpa-main">
        <section className="kpa-section">
          <p className="kpa-label">Trending picks</p>
          <PanelBoundary name="Trending picks">{board ? <TrendingPicks picks={trending} onAdd={add} inSlip={inSlip}/> : <Skeleton rows={2} height={60}/>}</PanelBoundary>
        </section>
        {pricingError ? <div className="kpa-warn" role="alert"><TriangleAlert size={13} aria-hidden/> {pricingError}</div> : null}
        <div className="kpa-tabs" role="tablist" aria-label="Workspace">
          {TABS.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)}>{item.label}</button>)}
        </div>
        <section className="kpa-pane" role="tabpanel">
          {!board ? <Skeleton rows={10}/> : null}
          {board && tab === 'picks' ? <div className="kpa-picks">
            <PanelBoundary name="Suggested picks">
              <div>
                <p className="kpa-label">Top +EV singles</p>
                <SinglePicks rows={singles} onAdd={add} inSlip={inSlip}/>
              </div>
            </PanelBoundary>
            <PanelBoundary name="Smart combos">
              <div>
                <p className="kpa-label">Smart combos (+EV legs only)</p>
                <ComboControls filter={comboFilter} onChange={next => setComboFilter(current => ({ ...current, ...next }))}/>
                <SmartCombos combos={combos} onAdd={addCombo}/>
              </div>
            </PanelBoundary>
          </div> : null}
          {board && tab === 'table' ? <PanelBoundary name="Underestimated odds"><OddsTable rows={rows} onAdd={add} inSlip={inSlip}/></PanelBoundary> : null}
          {board && tab === 'research' ? <PanelBoundary name="Tennis research"><TennisResearchPanel items={research} cards={tennis} rows={rows} onAdd={add} inSlip={inSlip}/></PanelBoundary> : null}
          {board && tab === 'tennis' ? <PanelBoundary name="Tennis"><TennisPanel cards={tennis} rows={rows} notes={(board.diagnostics ?? []).filter(item => (item.league === 'ATP' || item.league === 'WTA') && selected.has(item.league)).map(item => `${item.league}: ${item.note ?? ''}`)} onAdd={add} inSlip={inSlip}/></PanelBoundary> : null}
          {board && tab === 'projections' ? <PanelBoundary name="Projections"><Projections events={events} diagnostics={(board.diagnostics ?? []).filter(item => selected.has(item.league))}/></PanelBoundary> : null}
          {board && board.unmatched ? <p className="kpa-note">{board.unmatched} Kalshi markets could not be matched to a listed matchup or line (props, futures, finished matchups or names spelled differently) and are left out.</p> : null}
          {Object.entries(status).filter(([, item]) => item.error).map(([key, item]) => <p key={key} className="kpa-note kpa-amber">{key}: {item.error}</p>)}
        </section>
      </main>
      <PanelBoundary name="Slip">
        <ComboSlip legs={slip} stake={stake} onStake={setStake} onRemove={id => setSlip(current => current.filter(leg => leg.id !== id))} onClear={() => setSlip([])}/>
      </PanelBoundary>
    </div>
  </div>
}
