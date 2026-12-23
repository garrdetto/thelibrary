import { useEffect, useMemo, useState } from 'react'
import { ExternalLink, LoaderCircle, TriangleAlert } from 'lucide-react'
import type { EspnEvent, EspnSide } from '@/lib/sports-desk/espn'
import { easternDay, shiftDay } from '@/lib/sports-desk/espn'
import { loadLeague, priceBoard, refreshLeague, type LoadedLeague } from '@/lib/sports-desk/fair/client'
import { buildEventCards, type EventCard } from '@/lib/sports-desk/fair/events'
import { LEAGUE_BY_KEY, PRO_LEAGUES } from '@/lib/sports-desk/fair/leagues'
import { payout } from '../kalshi-pro/ui'
import type { TennisMatch } from '@/lib/sports-desk/fair/tennis'
import { startsIn } from './format'

/** The leagues the desk's combo solver does not model: tennis, soccer and the rest. Their Kalshi prices and the analyzer's chance are shown beside ESPN's scores. */
export const MORE_LEAGUES = PRO_LEAGUES.filter(league => !league.sport)

type Board = { events?: EspnEvent[]; matches?: TennisMatch[] }
type Item = { kind: 'team'; event: EspnEvent; at: number; state: 'pre' | 'in' | 'post' } | { kind: 'tennis'; match: TennisMatch; at: number; state: 'pre' | 'in' | 'post' }
type StateFilter = 'all' | 'in' | 'pre' | 'post'

const FILTERS: { id: StateFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'in', label: 'Live' },
  { id: 'pre', label: 'Upcoming' },
  { id: 'post', label: 'Final' },
]
const ORDER = { in: 0, pre: 1, post: 2 } as const

async function readBoards(league: string, now: number) {
  const today = easternDay(now)
  const dates = [shiftDay(today, -1), today, shiftDay(today, 1)]
  const response = await fetch(`/api/sports-desk?pro=${encodeURIComponent(league)}&dates=${dates.join(',')}`, { credentials: 'same-origin' })
  const body = await response.json().catch(() => ({})) as { boards?: { date: string; board: Board | null }[]; error?: string }
  if (!response.ok) throw new Error(body.error ?? 'ESPN could not be read right now.')
  const items: Item[] = []
  const seen = new Set<string>()
  for (const { board } of body.boards ?? []) {
    for (const event of board?.events ?? []) if (!seen.has(event.id)) { seen.add(event.id); items.push({ kind: 'team', event, at: Date.parse(event.date), state: event.state }) }
    for (const match of board?.matches ?? []) if (!seen.has(match.id)) { seen.add(match.id); items.push({ kind: 'tennis', match, at: match.at, state: match.state }) }
  }
  return items
}

function useBoards(league: string) {
  const [state, setState] = useState<{ items: Item[]; loading: boolean; error: string | null; readAt: number | null }>({ items: [], loading: true, error: null, readAt: null })
  const live = state.items.some(item => item.state === 'in')
  useEffect(() => {
    let cancelled = false
    setState({ items: [], loading: true, error: null, readAt: null })
    const load = () => readBoards(league, Date.now())
      .then(items => { if (!cancelled) setState({ items, loading: false, error: null, readAt: Date.now() }) })
      .catch(error => { if (!cancelled) setState(current => ({ ...current, loading: false, error: error instanceof Error ? error.message : 'ESPN could not be read right now.' })) })
    void load()
    return () => { cancelled = true }
  }, [league])
  useEffect(() => {
    let cancelled = false
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void readBoards(league, Date.now()).then(items => { if (!cancelled) setState({ items, loading: false, error: null, readAt: Date.now() }) }).catch(() => undefined)
    }, live ? 15_000 : 60_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [league, live])
  return state
}

type Priced = { cards: EventCard[]; loading: boolean; share: number; error: string | null; readAt: number | null }

async function priceLoaded(loaded: LoadedLeague, now: number) {
  const board = await priceBoard({ now, team: loaded.kind === 'team' ? [loaded.input] : [], tennis: loaded.kind === 'tennis' ? [loaded.input] : [] })
  return buildEventCards(board, loaded.live, { minEdge: 0.03, now }).filter(card => card.state !== 'post')
}

/** Kalshi's open markets for one league, priced by the Pro Analyzer's model, refreshed every 15 seconds while a matchup is live, else every minute. */
function useKalshiLeague(league: string) {
  const [state, setState] = useState<Priced>({ cards: [], loading: true, share: 0, error: null, readAt: null })
  const live = state.cards.some(card => card.state === 'in')
  const [loaded, setLoaded] = useState<LoadedLeague | null>(null)
  useEffect(() => {
    const info = LEAGUE_BY_KEY[league]
    let cancelled = false
    setState({ cards: [], loading: true, share: 0, error: null, readAt: null })
    setLoaded(null)
    if (!info) return
    void loadLeague(info, Date.now(), share => { if (!cancelled) setState(current => ({ ...current, share })) })
      .then(async result => {
        if (cancelled) return
        setLoaded(result)
        const cards = await priceLoaded(result, Date.now())
        if (!cancelled) setState({ cards, loading: false, share: 1, error: result.quoteError, readAt: Date.now() })
      })
      .catch(error => { if (!cancelled) setState(current => ({ ...current, loading: false, error: error instanceof Error ? error.message : 'Kalshi could not be read right now.' })) })
    return () => { cancelled = true }
  }, [league])
  useEffect(() => {
    if (!loaded) return
    let cancelled = false
    const timer = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return
      void refreshLeague(loaded, Date.now(), true).then(async next => {
        if (cancelled) return
        const cards = await priceLoaded(next, Date.now())
        if (!cancelled) { setLoaded(next); setState({ cards, loading: false, share: 1, error: next.quoteError, readAt: Date.now() }) }
      }).catch(() => undefined)
    }, live ? 15_000 : 60_000)
    return () => { cancelled = true; window.clearInterval(timer) }
  }, [loaded, live])
  return state
}

const pctText = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? '—' : `${Math.round(value * 100)}%`
const centsText = (value: number | null | undefined) => value === null || value === undefined || !Number.isFinite(value) ? '—' : `${Math.round(value * 100)}¢`

function KalshiPrices({ league, now }: { league: string; now: number }) {
  const { cards, loading, share, error, readAt } = useKalshiLeague(league)
  const [limit, setLimit] = useState(30)
  const shown = cards.slice(0, limit)
  return <section className="sdk-kx">
    <div className="sdk-toolbar" style={{ marginBottom: 0 }}>
      <h3 style={{ margin: 0, fontSize: 15 }}>Kalshi prices <small className="sdk-faint" style={{ fontWeight: 600 }}>{cards.length} open{readAt ? ` · read ${Math.max(0, Math.round((now - readAt) / 1000))}s ago` : ''}</small></h3>
      <span className="sdk-spacer"/>
      <a className="sdk-btn sdk-mini" href="/kalshi-pro-analyzer" title="Open the Pro Analyzer for order books, charts, research and the slip"><ExternalLink size={12} aria-hidden/> Pro Analyzer</a>
    </div>
    {loading && !cards.length ? <div className="sdk-note"><LoaderCircle size={12} className="spin" aria-hidden/> Reading Kalshi and rating the field… {Math.round(share * 100)}%
      <div className="sdk-progress" aria-hidden><span style={{ width: `${Math.round(share * 100)}%` }}/></div></div> : null}
    {error && !cards.length ? <div className="sdk-warn"><TriangleAlert size={14} aria-hidden/> {error}</div> : null}
    {!loading && !cards.length && !error ? <p className="sdk-note">Kalshi has no open matchup in this league right now.</p> : null}
    {shown.length ? <div className="sdk-table-wrap">
      <table className="sdk-table sdk-kx-table">
        <thead><tr>
          <th className="is-left"><button type="button" tabIndex={-1}>Matchup</button></th>
          <th className="is-left"><button type="button" tabIndex={-1}>Outcome</button></th>
          <th><button type="button" tabIndex={-1} title="The chance Kalshi's price implies (bid–ask midpoint)">Kalshi</button></th>
          <th><button type="button" tabIndex={-1} title="Price to buy Yes">Yes</button></th>
          <th><button type="button" tabIndex={-1} title="What each $1 returns if it wins, after the fee">Pays</button></th>
          <th><button type="button" tabIndex={-1} title="The Pro Analyzer's chance">Model</button></th>
          <th><button type="button" tabIndex={-1} title="Model chance minus the Yes price">Edge</button></th>
        </tr></thead>
        <tbody>{shown.flatMap(card => card.sides.map((side, index) => {
          const edge = side.yes ? side.yes.edge : null
          return <tr key={`${card.id}:${side.key}`} className={index === 0 ? 'sdk-kx-first' : undefined} style={{ cursor: 'default' }}>
            <td className="is-left sdk-kx-match" title={card.title}>{index === 0 ? <>{card.state === 'in' ? <span className="sdk-live-tag">LIVE</span> : <small className="sdk-faint">{startsLabel(card, now)}</small>}<span>{card.title}</span></> : null}</td>
            <td className="is-left sdk-kx-side" title={side.name}>{side.name}</td>
            <td>{pctText(side.chance)}</td>
            <td><b>{centsText(side.ask)}</b></td>
            <td>{payout(side.ask)}</td>
            <td>{card.priced ? pctText(side.model) : <span className="sdk-faint">—</span>}</td>
            <td className={edge === null ? 'sdk-faint' : edge >= 0 ? 'sdk-up' : 'sdk-down'}>{edge === null ? '—' : `${edge >= 0 ? '+' : '−'}${Math.abs(edge * 100).toFixed(1)}`}</td>
          </tr>
        }))}</tbody>
      </table>
    </div> : null}
    {cards.length > limit ? <button type="button" className="sdk-btn sdk-mini" onClick={() => setLimit(current => current + 30)}>Show {Math.min(30, cards.length - limit)} more matchups</button> : null}
  </section>
}

function startsLabel(card: EventCard, now: number) {
  if (!Number.isFinite(card.startsAt) || !card.startsAt) return 'Upcoming'
  const time = new Date(card.startsAt).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  return card.startsAt > now ? time : 'Starting'
}

function status(item: Item, now: number) {
  const detail = item.kind === 'team' ? item.event.detail : item.match.detail
  if (item.state !== 'pre') return detail || (item.state === 'in' ? 'Live' : 'Final')
  const time = new Date(item.at).toLocaleString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
  return item.at > now ? `${time} · ${startsIn(item.at, now)}` : time
}

function TeamRow({ side, started, lead }: { side: EspnSide; started: boolean; lead: boolean | null }) {
  return <tr className={lead === true ? 'is-lead' : lead === false ? 'is-trail' : undefined}>
    <th scope="row" className="sdk-line-team">
      <b>{side.abbr}</b>
      <span className="sdk-line-name">{side.displayName || side.name}</span>
      {side.record ? <small className="sdk-dim">{side.record}</small> : null}
    </th>
    {(side.line ?? []).map((value, index) => <td key={index}>{value}</td>)}
    <td className="sdk-line-total">{started ? side.score : <span className="sdk-faint">–</span>}</td>
  </tr>
}

function TeamCard({ event, now }: { event: EspnEvent; now: number }) {
  const started = event.state !== 'pre'
  const periods = Math.max(event.home.line?.length ?? 0, event.away.line?.length ?? 0)
  const lead = (side: 'home' | 'away') => !started || event.home.score === event.away.score ? null : (side === 'home') === (event.home.score > event.away.score)
  return <article className={`sdk-sb-card is-static is-${event.state === 'in' ? 'live' : event.state === 'post' ? 'final' : 'pre'}`} aria-label={`${event.away.displayName} at ${event.home.displayName}`}>
    <span className="sdk-sb-top">
      {event.state === 'in' ? <span className="sdk-live-tag">LIVE</span> : null}
      <span className="sdk-sb-status">{status({ kind: 'team', event, at: Date.parse(event.date), state: event.state }, now)}</span>
      {event.broadcast ? <span className="sdk-dim sdk-sb-tv">{event.broadcast}</span> : null}
    </span>
    <table className="sdk-line is-compact">
      <thead><tr><th scope="col"><span className="sdk-sr">Team</span></th>{Array.from({ length: periods }, (_, index) => <th key={index} scope="col">{index < 2 ? `${index + 1}H` : index === 2 ? 'ET' : 'P'}</th>)}<th scope="col">T</th></tr></thead>
      <tbody><TeamRow side={event.away} started={started} lead={lead('away')}/><TeamRow side={event.home} started={started} lead={lead('home')}/></tbody>
    </table>
    {event.note || event.venue ? <span className="sdk-sb-note">{event.note ?? event.venue}</span> : null}
  </article>
}

function TennisCard({ match, now }: { match: TennisMatch; now: number }) {
  const sets = Math.max(match.sets.length, 1)
  const row = (player: 1 | 2) => {
    const who = player === 1 ? match.p1 : match.p2
    return <div className={`sdk-set-row${match.winner === player ? ' is-win' : ''}`} style={{ ['--sets' as string]: sets }}>
      <b>{who.name}</b>
      {match.sets.length ? match.sets.map((set, index) => <span key={index}>{set[player - 1]}</span>) : <span className="sdk-faint">–</span>}
    </div>
  }
  const point = match.live?.points ? ` · ${match.live.points[0]}–${match.live.points[1]}` : ''
  return <article className={`sdk-sb-card is-static is-${match.state === 'in' ? 'live' : match.state === 'post' ? 'final' : 'pre'}`} aria-label={`${match.p1.name} against ${match.p2.name}`}>
    <span className="sdk-sb-top">
      {match.state === 'in' ? <span className="sdk-live-tag">LIVE</span> : null}
      <span className="sdk-sb-status">{status({ kind: 'tennis', match, at: match.at, state: match.state }, now)}{point}</span>
      {match.round ? <span className="sdk-dim sdk-sb-tv">{match.round}</span> : null}
    </span>
    <div className="sdk-sets">{row(1)}{row(2)}</div>
    {match.tournament ? <span className="sdk-sb-note">{match.tournament}{match.surface ? ` · ${match.surface}` : ''} · best of {match.bestOf}</span> : null}
  </article>
}

export function MoreBoards({ league, now }: { league: string; now: number }) {
  const { items, loading, error, readAt } = useBoards(league)
  const [filter, setFilter] = useState<StateFilter>('all')
  const info = LEAGUE_BY_KEY[league]
  const shown = useMemo(() => items
    .filter(item => filter === 'all' || item.state === filter)
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.state === 'post' ? b.at - a.at : a.at - b.at)), [items, filter])
  const live = items.filter(item => item.state === 'in').length

  return <div className="sdk-sb-day">
    <div className="sdk-toolbar" style={{ marginBottom: 0 }}>
      <h2 style={{ margin: 0, fontSize: 18 }}>{info?.label ?? league} <small className="sdk-faint" style={{ fontSize: 12.5, fontWeight: 600 }}>{items.length} on ESPN{live ? ` · ${live} live` : ''}</small></h2>
      <span className="sdk-spacer"/>
      <div className="sdk-seg" role="group" aria-label="Matchup state">
        {FILTERS.map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}
      </div>
    </div>
    <KalshiPrices league={league} now={now}/>
    <h3 style={{ margin: '6px 0 0', fontSize: 15 }}>ESPN scores</h3>
    <p className="sdk-note">ESPN scores and schedule for yesterday, today and tomorrow. The combo solver does not use this league; the prices above come from the Pro Analyzer&apos;s model.{readAt ? ` Read ${Math.max(0, Math.round((now - readAt) / 1000))}s ago${live ? ', refreshes every 15 seconds' : ', refreshes every minute'}.` : ''}</p>
    {loading && !items.length ? <p className="sdk-note"><LoaderCircle size={12} className="spin" aria-hidden/> Reading ESPN…</p> : null}
    {error && !items.length ? <div className="sdk-warn"><TriangleAlert size={14} aria-hidden/> {error}</div> : null}
    {!loading && !error && !shown.length ? <div className="sdk-empty"><strong>No matchups here</strong><span>ESPN lists nothing for this league and filter from yesterday to tomorrow.</span></div> : null}
    {shown.length ? <div className="sdk-sb-grid">
      {shown.map(item => item.kind === 'team' ? <TeamCard key={item.event.id} event={item.event} now={now}/> : <TennisCard key={item.match.id} match={item.match} now={now}/>)}
    </div> : null}
  </div>
}
