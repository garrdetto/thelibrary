import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'
import { DEFAULT_REQUEST, rangeLegs, simulateCombo } from '@/lib/sports-desk/combos'
import { fetchKalshiBook, fetchKalshiMarkets, fetchTickets, loadBooks, postTickets, runCombos, runSwap, type KalshiMarketRow, type Ticket, type TicketLeg } from '@/lib/sports-desk/client'
import type { SportBook } from '@/lib/sports-desk/engine'
import { hashSeed } from '@/lib/sports-desk/math'
import { buildLegs, createDesk, homeProbability, tickDesk, TICK_MS, type DeskState } from '@/lib/sports-desk/market'
import { bidsFor } from '@/lib/sports-desk/orderbook'
import { buildRealDesk } from '@/lib/sports-desk/real'
import { loadRealSport, refreshBooks, refreshSlate, type RealSport } from '@/lib/sports-desk/realBoard'
import type { OrderBook } from '@/lib/sports-desk/types'
import { SPORT_IDS } from '@/lib/sports-desk/sports'
import type { Combo, ComboRequest, Leg, Matchup, SportId } from '@/lib/sports-desk/types'
import { ComboCard } from './ComboCard'
import { ControlRail, type SportCounts } from './ControlRail'
import { RealBanner } from './RealBanner'
import { DeskHeader } from './DeskHeader'
import { ExecutionBlotter, type Mark } from './ExecutionBlotter'
import { ForensicL5Drawer, type DrawerTarget } from './ForensicL5Drawer'
import { MarketScannerTable } from './MarketScannerTable'
import { Scoreboard } from './Scoreboard'
import { StagingTray, contractsFor, type StagedSlip } from './StagingTray'
import { count } from './format'
import './sports-desk.css'

type Tab = 'combos' | 'scoreboard' | 'scanner' | 'blotter'
const TABS: { id: Tab; label: string }[] = [
  { id: 'combos', label: 'OPTIMIZED COMBO MATRIX' },
  { id: 'scoreboard', label: 'SCOREBOARD' },
  { id: 'scanner', label: 'MARKET ORDER BOOK SCANNER' },
  { id: 'blotter', label: 'PAPER EXECUTION BLOTTER' },
]

const sessionKey = () => Array.from(crypto.getRandomValues(new Uint8Array(4)), byte => byte.toString(36).padStart(2, '0')).join('').slice(0, 6)
const ticketId = (session: string) => `${session}-${Array.from(crypto.getRandomValues(new Uint8Array(8)), byte => byte.toString(16).padStart(2, '0')).join('')}`

function legResult(matchup: Matchup | undefined, side: 'yes' | 'no'): 'won' | 'lost' | null {
  if (!matchup || matchup.state !== 'FINAL' || !matchup.result) return null
  return (matchup.result === 'home') === (side === 'yes') ? 'won' : 'lost'
}

function markTicket(ticket: Ticket, matchups: Map<string, Matchup>): Mark | null {
  let value = 1
  let live = false
  for (const leg of ticket.legs) {
    const matchup = matchups.get(leg.matchupId)
    if (!matchup || (matchup.ticker !== leg.ticker && !matchup.ticker.startsWith('ESPN-'))) return null
    const result = legResult(matchup, leg.side)
    if (result) { value *= result === 'won' ? 1 : 0; continue }
    const bid = bidsFor(matchup.book, leg.side)[0]?.price ?? 0
    value *= bid
    if (matchup.state === 'LIVE') live = true
  }
  return { value, pnl: ticket.contracts * value - ticket.stake, live }
}

export default function SportsDesk() {
  const seed = useMemo(() => Math.floor(Date.now() / 86_400_000), [])
  const session = useMemo(sessionKey, [])
  const [books, setBooks] = useState<Record<SportId, SportBook> | null>(null)
  const [loading, setLoading] = useState<{ share: number; label: string }>({ share: 0, label: 'Building leagues' })
  const [loadError, setLoadError] = useState<string | null>(null)
  const [simDesk, setDesk] = useState<DeskState | null>(null)
  const [board, setBoard] = useState<'sim' | 'real'>('sim')
  const [real, setReal] = useState<Partial<Record<SportId, RealSport>>>({})
  const [realProgress, setRealProgress] = useState<{ sport: SportId; share: number } | null>(null)
  const [realErrors, setRealErrors] = useState<Partial<Record<SportId, string>>>({})
  const [orderBooks, setOrderBooks] = useState<Record<string, OrderBook>>({})
  const [realLatency, setRealLatency] = useState<number | null>(null)
  const [realClock, setRealClock] = useState(() => Date.now())
  const realStarted = useRef(false)
  const realPrevious = useRef<DeskState | undefined>(undefined)
  const [tickMs, setTickMs] = useState<number | null>(null)
  const [bankroll, setBankroll] = useState(DEFAULT_REQUEST.bankroll)
  const [kelly, setKelly] = useState(DEFAULT_REQUEST.kellyMultiplier)
  const [request, setRequest] = useState<ComboRequest>(DEFAULT_REQUEST)
  const [combos, setCombos] = useState<Combo[]>([])
  const [generatedAt, setGeneratedAt] = useState<number | null>(null)
  const [running, setRunning] = useState(false)
  const [progress, setProgress] = useState(0)
  const [note, setNote] = useState<string | null>(null)
  const [swapping, setSwapping] = useState<string | null>(null)
  const [tab, setTab] = useState<Tab>('combos')
  const [target, setTarget] = useState<DrawerTarget | null>(null)
  const [scoreSport, setScoreSport] = useState<SportId | 'all'>('all')
  const [game, setGame] = useState<string | null>(null)
  const [staged, setStaged] = useState<StagedSlip[]>([])
  const [draft, setDraft] = useState<Leg[]>([])
  const [trayOpen, setTrayOpen] = useState(true)
  const [tickets, setTickets] = useState<Ticket[]>([])
  const [ticketError, setTicketError] = useState<string | null>(null)
  const [executing, setExecuting] = useState(false)
  const [trayMessage, setTrayMessage] = useState<string | null>(null)
  const [full, setFull] = useState(false)
  const [syncing, setSyncing] = useState(false)
  const [source, setSource] = useState<'sim' | 'kalshi'>('sim')
  const [kalshi, setKalshi] = useState<{ sport: SportId; markets: KalshiMarketRow[]; loading: boolean; error: string | null; fetchedAt: string | null; latency: number | null }>({ sport: 'NBA', markets: [], loading: false, error: null, fetchedAt: null, latency: null })
  const settling = useRef(new Set<string>())
  const voided = useRef(false)
  const root = useRef<HTMLDivElement>(null)

  useEffect(() => {
    let cancelled = false
    loadBooks(seed, (share, label) => { if (!cancelled) setLoading({ share, label: label ? `Trained ${label}` : 'Training models' }) })
      .then(result => {
        if (cancelled) return
        setBooks(result)
        setDesk(createDesk(seed, Date.now(), result))
      })
      .catch(error => { if (!cancelled) setLoadError(error instanceof Error ? error.message : 'The models could not be built.') })
    return () => { cancelled = true }
  }, [seed])

  useEffect(() => {
    if (!books) return
    const timer = window.setInterval(() => {
      const started = performance.now()
      setDesk(current => current ? tickDesk(current, Date.now()) : current)
      setTickMs(Math.max(1, Math.round(performance.now() - started)))
    }, TICK_MS)
    return () => window.clearInterval(timer)
  }, [books])

  const refreshTickets = useCallback(async () => {
    try {
      setTickets(await fetchTickets())
      setTicketError(null)
    } catch (error) {
      setTicketError(error instanceof Error ? error.message : 'The blotter could not be read.')
    }
  }, [])
  useEffect(() => { void refreshTickets() }, [refreshTickets])

  useEffect(() => {
    if (board !== 'real' || realStarted.current) return
    realStarted.current = true
    void (async () => {
      for (const sport of SPORT_IDS) {
        setRealProgress({ sport, share: 0 })
        try {
          const loaded = await loadRealSport(sport, Date.now(), share => setRealProgress({ sport, share }))
          setReal(current => ({ ...current, [sport]: loaded }))
          const fresh = await refreshBooks([loaded], {})
          setOrderBooks(current => ({ ...current, ...fresh.books }))
          if (fresh.latency !== null) setRealLatency(fresh.latency)
        } catch (error) {
          setRealErrors(current => ({ ...current, [sport]: error instanceof Error ? error.message : 'ESPN data could not be read.' }))
        }
      }
      setRealProgress(null)
    })()
  }, [board])

  useEffect(() => {
    if (board !== 'real') return
    let busy = false
    const timer = window.setInterval(() => {
      if (busy) return
      busy = true
      const loaded = Object.values(real).filter((item): item is RealSport => Boolean(item))
      void (async () => {
        try {
          const now = Date.now()
          const slates = await Promise.all(loaded.map(item => refreshSlate(item, now).then(slate => ({ ...item, slate })).catch(() => item)))
          setReal(current => Object.fromEntries(Object.entries(current).map(([sport, item]) => [sport, slates.find(next => next.sport === sport) ?? item])))
          const fresh = await refreshBooks(slates, orderBooks)
          setOrderBooks(fresh.books)
          if (fresh.latency !== null) setRealLatency(fresh.latency)
          setRealClock(Date.now())
        } finally {
          busy = false
        }
      })()
    }, 15_000)
    return () => window.clearInterval(timer)
  }, [board, real, orderBooks])

  const realDesk = useMemo(() => {
    const loaded = Object.values(real).filter((item): item is RealSport => Boolean(item))
    const next = buildRealDesk(
      Object.fromEntries(loaded.map(item => [item.sport, item.book])),
      Object.fromEntries(loaded.map(item => [item.sport, item.slate])),
      Object.fromEntries(loaded.map(item => [item.sport, item.markets])),
      orderBooks,
      Object.fromEntries(loaded.map(item => [item.sport, item.injuries])),
      realClock,
      realPrevious.current,
    )
    realPrevious.current = next
    return next
  }, [real, orderBooks, realClock])
  const desk = board === 'real' ? realDesk : simDesk
  const activeBooks = (board === 'real' ? realDesk.books : books) ?? ({} as Record<SportId, SportBook>)
  const allMatchups = useMemo(() => new Map([...(simDesk?.matchups ?? []), ...realDesk.matchups].map(matchup => [matchup.id, matchup])), [simDesk, realDesk])

  const matchups = useMemo(() => new Map((desk?.matchups ?? []).map(matchup => [matchup.id, matchup])), [desk])
  const legs = useMemo(() => desk ? buildLegs(desk, bankroll, kelly) : [], [desk, bankroll, kelly])
  const fullRequest = useMemo<ComboRequest>(() => ({ ...request, bankroll, kellyMultiplier: kelly }), [request, bankroll, kelly])
  const eligibleCount = useMemo(() => rangeLegs(legs, fullRequest).length, [legs, fullRequest])
  const counts = useMemo(() => Object.fromEntries(SPORT_IDS.map(sport => {
    const open = (desk?.matchups ?? []).filter(matchup => matchup.sport === sport && matchup.state !== 'FINAL')
    return [sport, { open: open.length, live: open.filter(matchup => matchup.state === 'LIVE').length, volume: open.reduce((sum, matchup) => sum + matchup.volume, 0) }]
  })) as Record<SportId, SportCounts>, [desk])
  const marks = useMemo(() => {
    const out = new Map<string, Mark>()
    for (const ticket of tickets) {
      if (ticket.status !== 'open') continue
      const mark = markTicket(ticket, allMatchups)
      if (mark) out.set(ticket.id, mark)
    }
    return out
  }, [tickets, allMatchups])

  useEffect(() => {
    if (!simDesk || voided.current) return
    voided.current = true
    const stale = tickets.filter(ticket => ticket.status === 'open' && ticket.source === 'sim' && !ticket.id.startsWith(`${session}-`))
    if (!stale.length) { voided.current = false; return }
    void Promise.all(stale.map(ticket => postTickets({ action: 'settle', id: ticket.id, status: 'void', pnl: 0, legs: ticket.legs })))
      .then(results => { const last = results[results.length - 1]; if (last) setTickets(last) })
      .catch(() => undefined)
  }, [simDesk, tickets, session])

  useEffect(() => {
    for (const ticket of tickets) {
      if (ticket.status !== 'open' || (ticket.source === 'sim' && !ticket.id.startsWith(`${session}-`)) || settling.current.has(ticket.id)) continue
      const results = ticket.legs.map(leg => { const matchup = allMatchups.get(leg.matchupId); return matchup && (matchup.ticker === leg.ticker || matchup.ticker.startsWith('ESPN-')) ? legResult(matchup, leg.side) : null })
      const lost = results.includes('lost')
      const won = results.every(result => result === 'won')
      if (!lost && !won) continue
      settling.current.add(ticket.id)
      const legsWithResults: TicketLeg[] = ticket.legs.map((leg, position) => ({ ...leg, result: results[position] }))
      void postTickets({ action: 'settle', id: ticket.id, status: won ? 'won' : 'lost', pnl: won ? ticket.contracts - ticket.stake : -ticket.stake, legs: legsWithResults })
        .then(setTickets)
        .catch(error => { settling.current.delete(ticket.id); setTicketError(error instanceof Error ? error.message : 'A ticket could not be settled.') })
    }
  }, [allMatchups, tickets, session])

  const generate = useCallback(async () => {
    if (!desk || running) return
    setRunning(true)
    setProgress(0)
    setNote(null)
    try {
      const result = await runCombos(legs, { ...fullRequest, seed: hashSeed(`${seed}:${desk.tick}`) }, setProgress)
      setCombos(result.combos)
      setGeneratedAt(desk.tick)
      setNote(result.note)
      setTab('combos')
    } catch (error) {
      setNote(error instanceof Error ? error.message : 'The solver stopped.')
    } finally {
      setRunning(false)
      setProgress(1)
    }
  }, [desk, running, legs, fullRequest, seed])

  const swap = useCallback(async (combo: Combo) => {
    setSwapping(combo.id)
    try {
      const next = await runSwap(combo, legs, fullRequest)
      if (!next) setNote(`No other leg keeps slip #${combo.rank} inside the payout range with the current filters.`)
      else setCombos(current => current.map(item => item.id === combo.id ? next : item))
    } finally {
      setSwapping(null)
    }
  }, [legs, fullRequest])

  const stage = (combo: Combo, custom = false) => setStaged(current => current.some(slip => slip.key === combo.id) ? current : [...current, { key: combo.id, combo, stake: combo.stats.stake, custom }])

  const simulateDraft = () => {
    if (draft.length < 2) return
    const stats = simulateCombo(draft, fullRequest, hashSeed(`custom:${draft.map(leg => leg.id).join('|')}`))
    stage({ id: `custom:${draft.map(leg => leg.id).sort().join('|')}`, rank: 0, score: 0, legs: draft, stats }, true)
    setDraft([])
  }

  const execute = async (keys: string[]) => {
    const chosen = staged.filter(slip => keys.includes(slip.key) && slip.stake > 0 && contractsFor(slip) > 0)
    if (!chosen.length) { setTrayMessage('Set a stake of at least one contract first.'); return }
    setExecuting(true)
    try {
      const next = await postTickets({
        action: 'add',
        tickets: chosen.map(slip => ({
          id: ticketId(session),
          source: board === 'real' ? 'kalshi' : 'sim',
          stake: Math.round(contractsFor(slip) * slip.combo.stats.costPerContract * 100) / 100,
          contracts: contractsFor(slip),
          costPerContract: slip.combo.stats.costPerContract,
          modelProb: slip.combo.stats.modelProb,
          marketProb: slip.combo.stats.marketProb,
          legs: slip.combo.legs.map(leg => ({ matchupId: leg.matchupId, ticker: leg.ticker, side: leg.side, label: leg.label, sport: leg.sport, prob: Math.round(leg.prob.p * 10000) / 10000, price: Math.round(leg.vwap * 10000) / 10000 })),
        })),
      })
      setTickets(next)
      setStaged(current => current.filter(slip => !chosen.includes(slip)))
      setTrayMessage(`${chosen.length} paper ticket${chosen.length === 1 ? '' : 's'} written to the blotter.`)
      setTicketError(null)
    } catch (error) {
      setTrayMessage(null)
      setTicketError(error instanceof Error ? error.message : 'The tickets could not be saved.')
      setTab('blotter')
    } finally {
      setExecuting(false)
    }
  }

  const loadKalshi = useCallback(async (sport: SportId) => {
    setKalshi(current => ({ ...current, sport, loading: true, error: null }))
    try {
      const result = await fetchKalshiMarkets(sport)
      setKalshi({ sport, markets: result.markets, loading: false, error: null, fetchedAt: result.fetchedAt, latency: result.latency })
    } catch (error) {
      setKalshi(current => ({ ...current, sport, markets: [], loading: false, error: error instanceof Error ? error.message : 'Kalshi market data is unavailable right now.' }))
    }
  }, [])

  const openKalshiBook = async (market: KalshiMarketRow) => {
    setTarget({ kind: 'kalshi', ticker: market.ticker, title: market.title, side: market.side, book: null, loading: true, error: null, latency: null })
    try {
      const result = await fetchKalshiBook(market.ticker)
      setTarget(current => current?.kind === 'kalshi' && current.ticker === market.ticker ? { ...current, book: result.book, loading: false, latency: result.latency } : current)
    } catch (error) {
      setTarget(current => current?.kind === 'kalshi' && current.ticker === market.ticker ? { ...current, loading: false, error: error instanceof Error ? error.message : 'That book could not be read.' } : current)
    }
  }

  const sync = async () => {
    setSyncing(true)
    try {
      await refreshTickets()
      if (source === 'kalshi') await loadKalshi(kalshi.sport)
      if (combos.length) await generate()
    } finally {
      setSyncing(false)
    }
  }

  const onKey = (event: KeyboardEvent<HTMLDivElement>) => {
    const element = event.target as HTMLElement
    if (element.closest('input, textarea, select, [contenteditable=true]') || event.metaKey || event.ctrlKey || event.altKey) return
    if (event.key === 'Escape') {
      if (target) setTarget(null)
      else if (game && tab === 'scoreboard') setGame(null)
      else if (full) setFull(false)
      return
    }
    const key = event.key.toLowerCase()
    if (key === 'g') { event.preventDefault(); void generate() }
    else if (key.length === 1 && key >= '1' && key <= String(TABS.length)) setTab(TABS[Number(key) - 1].id)
    else if (key === 'r') void sync()
    else if (key === 't') setTrayOpen(open => !open)
    else if (key === 'f') setFull(value => !value)
  }

  useEffect(() => {
    if (!full) return
    const previous = document.body.style.overflow
    document.body.style.overflow = 'hidden'
    root.current?.focus()
    return () => { document.body.style.overflow = previous }
  }, [full])

  if (!books || !simDesk || !desk) {
    return <div className="sdk" style={{ display: 'grid', gridTemplateRows: '1fr' }}>
      <div className="sdk-loading" role="status">
        {loadError ? <><TriangleAlert size={20} className="sdk-down" aria-hidden/><strong>{loadError}</strong></> : <>
          <LoaderCircle size={20} className="spin" aria-hidden/>
          <strong>{loading.label}…</strong>
          <div className="sdk-progress"><span style={{ width: `${Math.round(loading.share * 100)}%` }}/></div>
          <span>Simulating six leagues, rating every team with Glicko-2 and training the boosted models</span>
        </>}
      </div>
    </div>
  }

  const live = desk.matchups.filter(matchup => matchup.state === 'LIVE').length
  const open = desk.matchups.filter(matchup => matchup.state !== 'FINAL').length
  const stagedKeys = new Set(staged.map(slip => slip.key))
  const loadedReal = Object.values(real).filter((item): item is RealSport => Boolean(item))
  const feed = board === 'real'
    ? { source: 'real' as const, connected: loadedReal.length > 0, latency: realLatency, tick: desk.tick }
    : source === 'sim'
      ? { source, connected: true, latency: tickMs, tick: desk.tick }
      : { source, connected: !kalshi.error && kalshi.fetchedAt !== null, latency: kalshi.latency, tick: desk.tick }

  return <div ref={root} tabIndex={-1} className={`sdk${full ? ' is-full' : ''}`} onKeyDown={onKey} aria-label="Quant sports desk">
    <DeskHeader board={board} onBoard={next => { setBoard(next); setCombos([]); setStaged([]); setDraft([]); setTarget(null); setGame(null) }} feed={feed} live={live} open={open} bankroll={bankroll} kelly={kelly} full={full} syncing={syncing}
      onBankroll={setBankroll} onKelly={setKelly} onSync={() => void sync()} onFull={() => setFull(value => !value)}/>
    <div className="sdk-body">
      <ControlRail request={request} counts={counts} eligible={eligibleCount} running={running} progress={progress} note={note}
        onChange={next => setRequest(current => ({ ...current, ...next }))} onGenerate={() => void generate()}/>
      <div className="sdk-center">
        <div className="sdk-tabs" role="tablist" aria-label="Workspace">
          {TABS.map((item, position) => <button key={item.id} type="button" role="tab" id={`sdk-tab-${item.id}`} aria-selected={tab === item.id} aria-controls="sdk-pane" onClick={() => setTab(item.id)}>{item.label}<kbd>{position + 1}</kbd></button>)}
        </div>
        <div className="sdk-pane" id="sdk-pane" role="tabpanel" aria-labelledby={`sdk-tab-${tab}`}>
          {board === 'real' ? <RealBanner real={real} errors={realErrors} progress={realProgress} desk={desk}/> : null}
          {tab === 'combos' ? (combos.length ? <>
            <p className="sdk-note" style={{ marginBottom: 8 }}>{combos.length} slip{combos.length === 1 ? '' : 's'} solved at tick {count(generatedAt ?? 0)}; prices and probabilities shown are from that moment. Press G or SYNC to re-solve.</p>
            <div className="sdk-grid">
              {combos.map(combo => <ComboCard key={combo.id} combo={combo} matchups={matchups} now={desk.now} staged={stagedKeys.has(combo.id)} swapping={swapping === combo.id}
                onStage={() => stage(combo)} onSwap={() => void swap(combo)} onAudit={matchupId => setTarget({ kind: 'matchups', ids: matchupId ? [matchupId] : combo.legs.map(leg => leg.matchupId) })}/>)}
            </div>
          </> : <div className="sdk-empty">
            <strong>No slips yet</strong>
            <span>Set the filters on the left and press GENERATE QUANT COMBOS (or G).</span>
            <span className="sdk-dim">{eligibleCount} matchups have a leg that passes the filters and can fit a combo paying {request.payoutMin.toFixed(2)}x to {request.payoutMax.toFixed(2)}x.</span>
          </div>) : null}
          {tab === 'scoreboard' ? <Scoreboard board={board} matchups={desk.matchups} books={activeBooks} legs={legs} now={desk.now} sport={scoreSport} onSport={setScoreSport}
            selected={game} onSelect={setGame} onAudit={id => setTarget({ kind: 'matchups', ids: [id] })} probabilityOf={matchup => homeProbability(desk, matchup)}/> : null}
          {tab === 'scanner' ? <MarketScannerTable legs={legs} matchups={matchups} now={desk.now} tick={desk.tick} selected={target?.kind === 'matchups' && target.ids.length === 1 ? target.ids[0] : null}
            draft={new Set(draft.map(leg => leg.id))} onSelect={id => setTarget({ kind: 'matchups', ids: [id] })}
            onAdd={leg => { setDraft(current => current.length >= 6 || current.some(item => item.matchupId === leg.matchupId) ? current : [...current, leg]); setTrayOpen(true) }}
            source={source} onSource={next => { setSource(next); if (next === 'kalshi' && !kalshi.fetchedAt) void loadKalshi(kalshi.sport) }}
            kalshi={kalshi} onKalshiSport={sport => void loadKalshi(sport)} onKalshiBook={market => void openKalshiBook(market)} kalshiSelected={target?.kind === 'kalshi' ? target.ticker : null}/> : null}
          {tab === 'blotter' ? <ExecutionBlotter tickets={tickets} marks={marks} books={activeBooks} error={ticketError}
            onRemove={id => void postTickets({ action: 'remove', id }).then(setTickets).catch(error => setTicketError(error instanceof Error ? error.message : 'That ticket could not be removed.'))}
            onClear={() => void postTickets({ action: 'clear' }).then(setTickets).catch(error => setTicketError(error instanceof Error ? error.message : 'The blotter could not be cleared.'))}/> : null}
        </div>
      </div>
    </div>
    <StagingTray open={trayOpen} slips={staged} draft={draft} matchups={matchups} bankroll={bankroll} executing={executing} message={trayMessage}
      onToggle={() => setTrayOpen(value => !value)} onStake={(key, stake) => setStaged(current => current.map(slip => slip.key === key ? { ...slip, stake } : slip))}
      onRemove={key => setStaged(current => current.filter(slip => slip.key !== key))} onDraftRemove={id => setDraft(current => current.filter(leg => leg.id !== id))}
      onDraftClear={() => setDraft([])} onDraftSimulate={simulateDraft} onExecute={keys => void execute(keys)}/>
    <ForensicL5Drawer target={target} matchups={matchups} books={activeBooks} probabilityOf={matchup => homeProbability(desk, matchup)} stake={Math.max(Math.round(bankroll * kelly * 0.1), 50)} now={desk.now} onClose={() => setTarget(null)}/>
  </div>
}
