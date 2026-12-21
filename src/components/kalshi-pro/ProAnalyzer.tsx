import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ArrowLeft, BookOpen, LoaderCircle, Moon, RefreshCcw, Search, Star, Sun, SunMoon, TriangleAlert } from 'lucide-react'
import { polymarketSlug, scanCards, type PolymarketLine, type ScanFlag } from '@/lib/sports-desk/fair/benchmarks'
import { smartCombos, type BoardInput, type ComboFilter, type FairBoard, type FairRow } from '@/lib/sports-desk/fair/board'
import { fetchPolymarket, loadLeague, loadScan, priceBoard, refreshLeague, saveScan, type LoadedLeague } from '@/lib/sports-desk/fair/client'
import { buildEventCards, suggestedCards, type EventCard } from '@/lib/sports-desk/fair/events'
import { LEAGUE_BY_KEY, PRO_LEAGUES, type ProLeague } from '@/lib/sports-desk/fair/leagues'
import { BetSlip } from './BetSlip'
import { CombosPanel } from './CombosPanel'
import { MatchupCard, type CardActions } from './MatchupCard'
import { MatchupDetail } from './MatchupDetail'
import { OddsTable } from './OddsTable'
import { PanelBoundary, Skeleton } from './PanelBoundary'
import { Projections } from './Projections'
import { SportsRail, type LeagueStatus, type View } from './SportsRail'
import { TennisPanel } from './TennisPanel'
import { TennisResearchPanel } from './TennisResearch'
import { UnderestimatedPanel } from './UnderestimatedPanel'
import { ago, chance, dayLabel, implied, payout, price, suggestionPoints } from './ui'
import { InfoTip, useViewPrefs, ViewSettings, type ViewOption } from './ViewSettings'
import { COMBOS_DEFAULTS, COMBOS_OPTIONS, GAMES_DEFAULTS, GAMES_OPTIONS, MARKETS_DEFAULTS, MARKETS_OPTIONS, PROJECTIONS_DEFAULTS, PROJECTIONS_OPTIONS, RESEARCH_DEFAULTS, RESEARCH_OPTIONS, UNDER_DEFAULTS, UNDER_OPTIONS } from './views'
import './kalshi-pro.css'

type Tab = 'games' | 'underestimated' | 'combos' | 'markets' | 'research' | 'projections'
type StateFilter = 'all' | 'live' | 'upcoming'
type Mode = 'auto' | 'light' | 'dark'

const LIVE_REFRESH_MS = 15_000
const IDLE_REFRESH_MS = 60_000
const POLYMARKET_EVERY_MS = 120_000
const MODE_KEY = 'kpa-mode'

function inputFrom(loaded: Record<string, LoadedLeague>, now: number): BoardInput {
  const items = Object.values(loaded)
  return { now, team: items.flatMap(item => item.kind === 'team' ? [item.input] : []), tennis: items.flatMap(item => item.kind === 'tennis' ? [item.input] : []) }
}

const readMode = (): Mode => { try { const value = localStorage.getItem(MODE_KEY); return value === 'light' || value === 'dark' ? value : 'auto' } catch { return 'auto' } }

export default function ProAnalyzer() {
  const [loaded, setLoaded] = useState<Record<string, LoadedLeague>>({})
  const [status, setStatus] = useState<Record<string, LeagueStatus>>({})
  const [wanted, setWanted] = useState<Set<string>>(() => new Set(PRO_LEAGUES.filter(league => league.initial).map(league => league.key)))
  const [board, setBoard] = useState<FairBoard | null>(null)
  const [pricedAt, setPricedAt] = useState(0)
  const [pricing, setPricing] = useState(false)
  const [pricingError, setPricingError] = useState<string | null>(null)
  const [view, setView] = useState<View>({ kind: 'all' })
  const [tab, setTab] = useState<Tab>('games')
  const [stateFilter, setStateFilter] = useState<StateFilter>('all')
  const [minEdge, setMinEdge] = useState(0.03)
  const [query, setQuery] = useState('')
  const [slip, setSlip] = useState<FairRow[]>([])
  const [stake, setStake] = useState(50)
  const [comboFilter, setComboFilter] = useState<ComboFilter>({ count: 8, maxLegs: 3, minLegEdge: 0.03, payoutMin: 1.5, payoutMax: 4 })
  const [detailId, setDetailId] = useState<string | null>(null)
  const [now, setNow] = useState(() => Date.now())
  const [polymarket, setPolymarket] = useState<Record<string, PolymarketLine>>({})
  const [scannedAt, setScannedAt] = useState<number | null>(null)
  const [savedScan, setSavedScan] = useState<{ scannedAt: number; flags: ScanFlag[] } | null>(null)
  const [scanning, setScanning] = useState(false)
  const [scanError, setScanError] = useState<string | null>(null)
  const [showMath, setShowMath] = useState(false)
  const [mode, setMode] = useState<Mode>(readMode)
  const gamesView = useViewPrefs('pro.games', GAMES_DEFAULTS)
  const underView = useViewPrefs('pro.underestimated', UNDER_DEFAULTS)
  const combosView = useViewPrefs('pro.combos', COMBOS_DEFAULTS)
  const marketsView = useViewPrefs('pro.markets', MARKETS_DEFAULTS)
  const researchPrefs = useViewPrefs('pro.research', RESEARCH_DEFAULTS)
  const projectionsView = useViewPrefs('pro.projections', PROJECTIONS_DEFAULTS)
  const queue = useRef<Promise<void>>(Promise.resolve())
  const started = useRef(new Set<string>())
  const priceSerial = useRef(0)
  const refreshing = useRef(false)
  const scanRequest = useRef<number | null>(null)
  const polyAt = useRef(0)
  const loadedRef = useRef(loaded)
  loadedRef.current = loaded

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
        const result = await loadLeague(league, Date.now(), share => setStatus(current => ({ ...current, [league.key]: { share, error: null, loading: true } })))
        setStatus(current => ({ ...current, [league.key]: { share: 1, error: result.quoteError, loading: false } }))
        setLoaded(current => ({ ...current, [league.key]: result }))
      } catch (error) {
        started.current.delete(league.key)
        setStatus(current => ({ ...current, [league.key]: { share: 0, error: error instanceof Error ? error.message : 'This league could not be read.', loading: false } }))
      }
    })
  }, [])

  useEffect(() => { for (const league of PRO_LEAGUES) if (wanted.has(league.key)) load(league) }, [wanted, load])
  useEffect(() => { if (Object.keys(loaded).length) reprice(loaded) }, [loaded, reprice])
  useEffect(() => { void loadScan().then(scan => { if (scan) setSavedScan({ scannedAt: scan.scannedAt, flags: scan.flags }) }) }, [])
  useEffect(() => { const timer = window.setInterval(() => setNow(Date.now()), 5000); return () => window.clearInterval(timer) }, [])
  useEffect(() => { try { if (mode === 'auto') localStorage.removeItem(MODE_KEY); else localStorage.setItem(MODE_KEY, mode) } catch { /* storage unavailable */ } }, [mode])

  const live = useMemo(() => Object.values(loaded).flatMap(item => item.live), [loaded])
  const cards = useMemo(() => board ? buildEventCards(board, live, { minEdge, now: pricedAt || Date.now() }) : [], [board, live, minEdge, pricedAt])
  const liveLeagues = useMemo(() => new Set(cards.filter(card => card.state === 'in').map(card => card.league)), [cards])

  const refresh = useCallback(async (force: boolean) => {
    if (refreshing.current) return
    const current = loadedRef.current
    const due = Object.entries(current).filter(([key, item]) => force || Date.now() - item.quotedAt >= (liveLeagues.has(key) ? LIVE_REFRESH_MS : IDLE_REFRESH_MS) - 1000)
    if (!due.length) return
    refreshing.current = true
    try {
      const fresh = await Promise.all(due.map(([key, item]) => refreshLeague(item, Date.now(), true).then(next => [key, next] as const).catch(() => [key, item] as const)))
      setStatus(previous => ({ ...previous, ...Object.fromEntries(fresh.map(([key, item]) => [key, { share: 1, loading: false, error: item.quoteError }])) }))
      setLoaded(previous => ({ ...previous, ...Object.fromEntries(fresh) }))
    } finally {
      refreshing.current = false
    }
  }, [liveLeagues])

  useEffect(() => {
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void refresh(false) }, 5000)
    return () => window.clearInterval(timer)
  }, [refresh])

  const slugs = useMemo(() => [...new Set(cards.filter(card => card.state === 'pre' && card.priced).map(card => polymarketSlug(card.league, card.eventTicker, card.sides.map(side => side.ticker))).filter((slug): slug is string => Boolean(slug)))].slice(0, 40), [cards])
  const slugKey = slugs.join(',')

  const flags = useMemo(() => cards.length && scannedAt ? scanCards(cards, polymarket, scannedAt) : [], [cards, polymarket, scannedAt])
  const flagMap = useMemo(() => new Map(flags.map(flag => [flag.id, flag])), [flags])
  const shownFlags = flags.length || !savedScan ? flags : savedScan.flags
  const flaggedCount = shownFlags.filter(flag => flag.is_underestimated).length

  const polyBusy = useRef(false)
  const readBenchmarks = useCallback(async () => {
    polyBusy.current = true
    try {
      const lines = await fetchPolymarket(slugKey ? slugKey.split(',') : [])
      polyAt.current = Date.now()
      setPolymarket(lines)
      const at = Date.now()
      setScannedAt(at)
      return { at, lines }
    } finally {
      polyBusy.current = false
    }
  }, [slugKey])

  useEffect(() => {
    if (!board || !cards.length || polyBusy.current) return
    const pending = scanRequest.current
    if (pending !== null && pricedAt >= pending) {
      scanRequest.current = null
      void readBenchmarks().then(({ at, lines }) => {
        setScanning(false)
        return saveScan(at, scanCards(cards, lines, at)).then(() => setScanError(null))
      }).catch(error => { setScanning(false); setScanError(error instanceof Error ? error.message : 'The scan could not be saved.') })
      return
    }
    if (!scannedAt || Date.now() - polyAt.current >= POLYMARKET_EVERY_MS) void readBenchmarks().catch(() => undefined)
  }, [board, cards, pricedAt, scannedAt, readBenchmarks])

  const scan = () => {
    if (scanning || !Object.keys(loaded).length) return
    const requested = Date.now()
    setScanning(true)
    setScanError(null)
    scanRequest.current = requested
    void refresh(true)
    window.setTimeout(() => {
      if (scanRequest.current !== requested) return
      scanRequest.current = null
      setScanning(false)
      setScanError('The scan took longer than a minute; Kalshi may be limiting requests. Try again shortly.')
    }, 60_000)
  }

  const openView = (next: View, league?: ProLeague) => {
    setView(next)
    if (tab !== 'games' && tab !== 'underestimated') setTab('games')
    if (league && !wanted.has(league.key)) setWanted(current => new Set([...current, league.key]))
  }

  const scoped = useMemo(() => {
    const needle = query.trim().toLowerCase()
    let list = cards
    if (view.kind === 'live') list = list.filter(card => card.state === 'in')
    else if (view.kind === 'suggested') list = suggestedCards(list)
    else if (view.kind === 'league') list = list.filter(card => card.league === view.league)
    if (stateFilter === 'live') list = list.filter(card => card.state === 'in')
    else if (stateFilter === 'upcoming') list = list.filter(card => card.state === 'pre')
    if (needle) list = list.filter(card => `${card.title} ${card.subtitle} ${card.leagueLabel} ${card.sides.map(side => side.name).join(' ')}`.toLowerCase().includes(needle))
    return list
  }, [cards, view, stateFilter, query])
  const groups = useMemo(() => {
    const out: { label: string; cards: EventCard[] }[] = []
    for (const card of scoped) {
      const label = view.kind === 'suggested' ? 'Suggested' : dayLabel(card, now)
      const last = out[out.length - 1]
      if (last?.label === label) last.cards.push(card)
      else out.push({ label, cards: [card] })
    }
    return out
  }, [scoped, view.kind, now])

  const counts = useMemo(() => {
    const total: Record<string, number> = {}
    const liveCount: Record<string, number> = {}
    for (const card of cards) { total[card.league] = (total[card.league] ?? 0) + 1; if (card.state === 'in') liveCount[card.league] = (liveCount[card.league] ?? 0) + 1 }
    return { total, live: liveCount, allLive: cards.filter(card => card.state === 'in').length, suggested: cards.filter(card => card.suggestion).length, all: cards.length }
  }, [cards])

  const inScope = useCallback((league: string) => view.kind !== 'league' || view.league === league, [view])
  const rows = useMemo(() => (board?.rows ?? []).filter(row => row.state !== 'post' && inScope(row.league)), [board, inScope])
  const rowMap = useMemo(() => new Map((board?.rows ?? []).map(row => [row.id, row])), [board])
  const inSlip = useMemo(() => new Set(slip.map(leg => leg.id)), [slip])
  const add = useCallback((row: FairRow) => setSlip(current => current.some(leg => leg.id === row.id) ? current : [...current.filter(leg => !(leg.league === row.league && leg.eventId === row.eventId && leg.kind === row.kind)), row]), [])
  const gamesShow = gamesView.prefs
  const actions: CardActions = useMemo(() => ({ onAdd: add, onOpen: card => setDetailId(card.id), inSlip, flags: flagMap, show: gamesShow }), [add, inSlip, flagMap, gamesShow])
  const cardMap = useMemo(() => new Map(cards.map(card => [card.id, card])), [cards])
  const combos = useMemo(() => smartCombos(rows, { ...comboFilter, minLegEdge: minEdge }), [rows, comboFilter, minEdge])
  const suggestedLegs = useMemo(() => suggestedCards(cards.filter(card => inScope(card.league))).map(card => card.suggestion!.row), [cards, inScope])
  const flaggedLegs = useMemo(() => {
    const seen = new Set<string>()
    return flags.filter(flag => flag.is_underestimated && inScope(flag.league)).sort((a, b) => b.ev_per_dollar - a.ev_per_dollar).flatMap(flag => {
      const row = rowMap.get(flag.id)
      if (!row || seen.has(`${row.league}:${row.eventId}`)) return []
      seen.add(`${row.league}:${row.eventId}`)
      return [row]
    })
  }, [flags, rowMap, inScope])
  const topSuggested = useMemo(() => suggestedCards(scoped).slice(0, 8), [scoped])
  const detail = detailId ? cards.find(card => card.id === detailId) ?? null : null
  const tennis = useMemo(() => (board?.tennis ?? []).filter(card => inScope(card.league)), [board, inScope])
  const research = useMemo(() => (board?.research ?? []).filter(item => inScope(item.league)), [board, inScope])
  const events = useMemo(() => (board?.events ?? []).filter(event => inScope(event.league)), [board, inScope])
  const [researchView, setResearchView] = useState<'research' | 'last10'>('research')

  const loading = Object.values(status).some(item => item.loading)
  const loadedKeys = useMemo(() => new Set(Object.keys(loaded)), [loaded])
  const latestQuote = Math.max(0, ...Object.values(loaded).map(item => item.quotedAt))
  const latestLive = Math.max(0, ...Object.values(loaded).map(item => item.liveAt))
  const title = view.kind === 'all' ? 'All sports' : view.kind === 'live' ? 'Live now' : view.kind === 'suggested' ? 'Suggested' : LEAGUE_BY_KEY[view.league]?.label ?? view.league
  const errors = Object.entries(status).filter(([, item]) => item.error)
  const TABS: { id: Tab; label: string; count?: number }[] = [
    { id: 'games', label: 'Games', count: scoped.length },
    { id: 'underestimated', label: 'Underestimated Odds (+EV)', count: flaggedCount },
    { id: 'combos', label: 'Combos' },
    { id: 'markets', label: 'All markets' },
    { id: 'research', label: 'Tennis research' },
    { id: 'projections', label: 'Projections' },
  ]

  const settingsFor = <K extends string>(label: string, options: ViewOption<K>[], view: { prefs: Record<K, boolean>; update: (key: K, on: boolean) => void; reset: () => void }) =>
    <ViewSettings prefix="kpa" title={label} options={options} prefs={view.prefs} onChange={view.update} onReset={view.reset}/>
  const tabSettings = tab === 'games' ? settingsFor('Games', GAMES_OPTIONS, gamesView)
    : tab === 'underestimated' ? settingsFor('Underestimated Odds', UNDER_OPTIONS, underView)
    : tab === 'combos' ? settingsFor('Combos', COMBOS_OPTIONS, combosView)
    : tab === 'markets' ? settingsFor('All markets', MARKETS_OPTIONS, marketsView)
    : tab === 'research' ? settingsFor('Tennis research', RESEARCH_OPTIONS, researchPrefs)
    : settingsFor('Projections', PROJECTIONS_OPTIONS, projectionsView)

  return <div className="kpa" data-mode={mode === 'auto' ? undefined : mode}>
    <header className="kpa-top">
      <a className="kpa-brand" href="/kalshi-pro-analyzer"><span className="kpa-logo" aria-hidden>K</span><span><strong>Pro Analyzer</strong><small>Kalshi sports · paper only</small></span></a>
      <label className="kpa-search"><Search size={15} aria-hidden/><input type="search" placeholder="Search teams, players, tournaments" value={query} onChange={event => setQuery(event.target.value)} aria-label="Search matchups"/></label>
      <span className="kpa-spacer"/>
      <span className="kpa-status" role="status">
        {loading ? <><LoaderCircle size={13} className="spin" aria-hidden/> Loading leagues…</> : pricing && !board ? <><LoaderCircle size={13} className="spin" aria-hidden/> Pricing…</> : <><i className={`kpa-pulse${counts.allLive ? ' is-live' : ''}`} aria-hidden/>{counts.allLive ? `${counts.allLive} live · ` : ''}prices {ago(latestQuote, now)} · scores {ago(latestLive, now)}</>}
      </span>
      <div className="kpa-scan">
        <button type="button" className="kpa-btn is-primary" onClick={scan} disabled={scanning || !Object.keys(loaded).length} aria-busy={scanning}>
          <RefreshCcw size={14} aria-hidden className={scanning ? 'spin' : undefined}/> {scanning ? 'Scanning…' : 'Refresh / Scan Odds'}
        </button>
        <small>Last scanned: {scannedAt ? new Date(scannedAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', second: '2-digit' }) : savedScan ? `${new Date(savedScan.scannedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} (saved)` : 'not yet'}</small>
      </div>
      <button type="button" className="kpa-icon-btn" onClick={() => setMode(current => current === 'auto' ? 'light' : current === 'light' ? 'dark' : 'auto')} aria-label={`Colour mode: ${mode}`} title={`Colour mode: ${mode}`}>{mode === 'auto' ? <SunMoon size={16} aria-hidden/> : mode === 'light' ? <Sun size={16} aria-hidden/> : <Moon size={16} aria-hidden/>}</button>
      <button type="button" className="kpa-icon-btn" onClick={() => setShowMath(value => !value)} aria-expanded={showMath} aria-label="How prices are made" title="How prices are made"><BookOpen size={16} aria-hidden/></button>
      <a className="kpa-icon-btn" href="/sports-desk" aria-label="Back to the quant desk" title="Quant desk"><ArrowLeft size={16} aria-hidden/></a>
    </header>
    {showMath ? <section className="kpa-math">
      <p><b>Prices.</b> Every moneyline, chance and Yes/No price on this page is Kalshi’s current quote: chance is the bid–ask midpoint, the buttons are the executable asks. ESPN supplies the research data (a season of results, injuries, rest) and the display data (scores, clocks, schedule); Kalshi’s own live feed scores tennis that ESPN does not carry.</p>
      <p><b>Model.</b> Team sports: attack and defense strengths from recency-weighted results, 20,000 simulated scores (Negative Binomial), blended 60/40 with the desk’s trained model for the six desk sports; in play, only the time left is simulated from the live score. Tennis: surface Elo, last-10 form, serve and return points and head to head through the exact game–set–match chain; in play, the same chain from the current set and games.</p>
      <p><b>Scan.</b> Estimated true chance = the mean of the analyzer’s model (or the tennis research) and Polymarket’s moneyline where it lists the matchup. Flagged when it beats the ask by more than 4 points on a book no wider than 6¢ with positive EV after Kalshi’s fee 0.07·P·(1−P). EV per $1 = p ÷ (ask + fee) − 1; ¼ Kelly = 0.25·(p − cost)/(1 − cost).</p>
    </section> : null}
    <div className="kpa-shell">
      <SportsRail view={view} onView={openView} counts={counts} status={status} loaded={loadedKeys}/>
      <main className="kpa-main">
        <div className="kpa-head">
          <h1>{title}</h1>
          <div className="kpa-pills" role="group" aria-label="Matchup state">
            {(['all', 'live', 'upcoming'] as const).map(item => <button key={item} type="button" aria-pressed={stateFilter === item} onClick={() => setStateFilter(item)}>{item === 'all' ? 'All' : item === 'live' ? 'Live' : 'Upcoming'}</button>)}
          </div>
          <label className="kpa-edge">Min model edge <input type="range" min={0} max={0.15} step={0.005} value={minEdge} onChange={event => setMinEdge(Number(event.target.value))}/> <b>{(minEdge * 100).toFixed(1)} pts</b></label>
        </div>
        <div className="kpa-tabbar">
        <div className="kpa-tabs" role="tablist" aria-label="Workspace">
          {TABS.map(item => <button key={item.id} type="button" role="tab" aria-selected={tab === item.id} onClick={() => setTab(item.id)} className={item.id === 'underestimated' && flaggedCount ? 'has-flags' : undefined}>
            {item.label}{item.count !== undefined ? <span className="kpa-count">{item.count}</span> : null}
          </button>)}
        </div>
        {tabSettings}
        </div>
        {pricingError ? <div className="kpa-warn" role="alert"><TriangleAlert size={14} aria-hidden/> {pricingError}</div> : null}
        {scanError ? <div className="kpa-warn" role="alert"><TriangleAlert size={14} aria-hidden/> {scanError} The flags below are still current.</div> : null}
        <section className="kpa-pane" role="tabpanel">
          {!board ? <Skeleton rows={8} height={84}/> : null}
          {board && tab === 'games' ? <PanelBoundary name="Games">
            {gamesView.prefs.suggested && topSuggested.length && view.kind !== 'suggested' ? <div className="kpa-strip-wrap">
              <p className="kpa-section-label"><Star size={13} aria-hidden/> Suggested</p>
              <div className="kpa-strip" role="list">
                {topSuggested.map(card => <div key={card.id} role="listitem" className="kpa-strip-item">
                  <button type="button" className="kpa-strip-card" onClick={() => setDetailId(card.id)}>
                    <span className="kpa-strip-top"><span className="kpa-league">{card.leagueLabel}</span><small title={card.title}>{card.title}</small></span>
                    <b title={card.suggestion!.headline}>{card.suggestion!.headline}</b>
                    <small title={card.suggestion!.reasons[0]}>{card.suggestion!.reasons[0]}</small>
                    <em title={`${card.suggestion!.row.market}: Kalshi ${price(card.suggestion!.row.ask)}, ${implied(card.suggestion!.row.ask)} implied, pays ${payout(card.suggestion!.row.ask)}; model ${chance(card.suggestion!.row.modelP)}`}>{card.suggestion!.row.market} · {price(card.suggestion!.row.ask)} · {payout(card.suggestion!.row.ask)} · Kalshi {implied(card.suggestion!.row.ask)} · model {chance(card.suggestion!.row.modelP)}</em>
                  </button>
                  <InfoTip prefix="kpa" title="Why it is suggested" points={suggestionPoints(card)}/>
                </div>)}
              </div>
            </div> : null}
            {!scoped.length ? <p className="kpa-empty">{view.kind === 'league' && status[view.league]?.loading ? 'Loading this league…' : view.kind === 'live' ? 'Nothing is in play in the loaded leagues right now.' : view.kind === 'suggested' ? 'No matchup clears the suggestion rules right now.' : 'No open matchups match.'}</p> : null}
            {groups.map(group => <section key={group.label} className="kpa-day">
              <h2>{group.label === 'Live' ? <><i className="kpa-pulse is-live" aria-hidden/> Live</> : group.label}<small>{group.cards.length}</small></h2>
              <div className="kpa-grid">{group.cards.map(card => <MatchupCard key={card.id} card={card} now={now} actions={actions}/>)}</div>
            </section>)}
          </PanelBoundary> : null}
          {board && tab === 'underestimated' ? <PanelBoundary name="Underestimated odds">
            <UnderestimatedPanel show={underView.prefs} cards={cardMap} flags={shownFlags.filter(flag => inScope(flag.league))} rows={rowMap} inSlip={inSlip} onAdd={add} onOpen={id => setDetailId(id)} scannedAt={scannedAt ?? savedScan?.scannedAt ?? null} stale={!flags.length && Boolean(savedScan)}/>
          </PanelBoundary> : null}
          {board && tab === 'combos' ? <PanelBoundary name="Combos"><CombosPanel show={combosView.prefs} combos={combos} filter={comboFilter} onFilter={next => setComboFilter(current => ({ ...current, ...next }))} onLoad={legs => setSlip(legs)} suggested={suggestedLegs} flagged={flaggedLegs}/></PanelBoundary> : null}
          {board && tab === 'markets' ? <PanelBoundary name="All markets"><OddsTable show={marketsView.prefs} rows={rows} onAdd={add} inSlip={inSlip}/></PanelBoundary> : null}
          {board && tab === 'research' ? <PanelBoundary name="Tennis research">
            <div className="kpa-seg" role="group" aria-label="Research view">
              <button type="button" aria-pressed={researchView === 'research'} onClick={() => setResearchView('research')}>Research</button>
              <button type="button" aria-pressed={researchView === 'last10'} onClick={() => setResearchView('last10')}>Last 10</button>
            </div>
            {researchView === 'research' ? <TennisResearchPanel show={researchPrefs.prefs} items={research} cards={tennis} rows={rows} onAdd={add} inSlip={inSlip}/> : <TennisPanel cards={tennis} rows={rows} notes={(board.diagnostics ?? []).filter(item => (item.league === 'ATP' || item.league === 'WTA') && inScope(item.league)).map(item => `${item.league}: ${item.note ?? ''}`)} onAdd={add} inSlip={inSlip}/>}
          </PanelBoundary> : null}
          {board && tab === 'projections' ? <PanelBoundary name="Projections"><Projections show={projectionsView.prefs} events={events} diagnostics={(board.diagnostics ?? []).filter(item => inScope(item.league))}/></PanelBoundary> : null}
          {errors.length ? <div className="kpa-notes">{errors.map(([key, item]) => <p key={key} className="kpa-note kpa-amber">{LEAGUE_BY_KEY[key]?.short ?? key}: {item.error}</p>)}</div> : null}
        </section>
      </main>
      <PanelBoundary name="Slip">
        <BetSlip legs={slip} stake={stake} onStake={setStake} onRemove={id => setSlip(current => current.filter(leg => leg.id !== id))} onClear={() => setSlip([])}/>
      </PanelBoundary>
    </div>
    {detail ? <PanelBoundary name="Matchup"><MatchupDetail card={detail} now={now} actions={actions} onClose={() => setDetailId(null)}/></PanelBoundary> : null}
  </div>
}
