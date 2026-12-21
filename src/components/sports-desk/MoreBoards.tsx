import { useEffect, useMemo, useState } from 'react'
import { LoaderCircle, TriangleAlert } from 'lucide-react'
import type { EspnEvent, EspnSide } from '@/lib/sports-desk/espn'
import { easternDay, shiftDay } from '@/lib/sports-desk/espn'
import { LEAGUE_BY_KEY, PRO_LEAGUES } from '@/lib/sports-desk/fair/leagues'
import type { TennisMatch } from '@/lib/sports-desk/fair/tennis'
import { startsIn } from './format'

/** The leagues the desk does not model but whose ESPN scoreboards it shows: soccer and tennis. */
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
    <p className="sdk-note">ESPN scores and schedule for yesterday, today and tomorrow (display only; the desk does not model this league). For Kalshi prices and the analyzer&apos;s fair value, open it in the Pro Analyzer.{readAt ? ` Read ${Math.max(0, Math.round((now - readAt) / 1000))}s ago${live ? ', refreshes every 15 seconds' : ', refreshes every minute'}.` : ''}</p>
    {loading && !items.length ? <p className="sdk-note"><LoaderCircle size={12} className="spin" aria-hidden/> Reading ESPN…</p> : null}
    {error && !items.length ? <div className="sdk-warn"><TriangleAlert size={14} aria-hidden/> {error}</div> : null}
    {!loading && !error && !shown.length ? <div className="sdk-empty"><strong>No matchups here</strong><span>ESPN lists nothing for this league and filter from yesterday to tomorrow.</span></div> : null}
    {shown.length ? <div className="sdk-sb-grid">
      {shown.map(item => item.kind === 'team' ? <TeamCard key={item.event.id} event={item.event} now={now}/> : <TennisCard key={item.match.id} match={item.match} now={now}/>)}
    </div> : null}
  </div>
}
