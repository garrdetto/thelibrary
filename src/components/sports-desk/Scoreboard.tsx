import { useEffect, useMemo, useState } from 'react'
import { LoaderCircle, Microscope, TriangleAlert, X } from 'lucide-react'
import type { SportBook } from '@/lib/sports-desk/engine'
import type { EspnSummary, SummaryPlayers } from '@/lib/sports-desk/espn'
import { fetchSummary } from '@/lib/sports-desk/realBoard'
import { SPORTS, SPORT_IDS } from '@/lib/sports-desk/sports'
import type { Leg, Matchup, MetricDef, Probability, SportId, Team } from '@/lib/sports-desk/types'
import { cents, clock, count, fixed, pct, signed, startsIn } from './format'
import { MORE_LEAGUES, MoreBoards } from './MoreBoards'
import type { DeskScoreView } from './views'

type StateFilter = 'all' | 'LIVE' | 'PRE' | 'FINAL'
const FILTERS: { id: StateFilter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'LIVE', label: 'Live' },
  { id: 'PRE', label: 'Upcoming' },
  { id: 'FINAL', label: 'Final' },
]
const ORDER = { LIVE: 0, PRE: 1, FINAL: 2 } as const

interface Props {
  board: 'sim' | 'real'
  matchups: Matchup[]
  books: Partial<Record<SportId, SportBook>>
  legs: Leg[]
  now: number
  sport: SportId | 'all'
  onSport: (sport: SportId | 'all') => void
  selected: string | null
  onSelect: (id: string | null) => void
  onAudit: (id: string) => void
  probabilityOf: (matchup: Matchup) => Probability
  show: Record<DeskScoreView, boolean>
  extra: string | null
  onExtra: (league: string | null) => void
}

const teamOf = (books: Props['books'], matchup: Matchup, id: string): Team | undefined => books[matchup.sport]?.index.teamById[id]
const fullName = (team: Team | undefined, fallback: string) => team ? [team.city, team.name].filter(Boolean).join(' ') : fallback

/** Season win-loss records from a simulated league's results (the real board shows ESPN's records instead). */
function useRecords(books: Props['books'], board: Props['board']) {
  return useMemo(() => {
    const out: Record<string, string> = {}
    if (board !== 'sim') return out
    for (const book of Object.values(books)) {
      if (!book) continue
      const tally: Record<string, [number, number]> = {}
      for (const game of book.index.league.games) {
        const homeWon = game.homeScore > game.awayScore
        ;(tally[game.home] ??= [0, 0])[homeWon ? 0 : 1]++
        ;(tally[game.away] ??= [0, 0])[homeWon ? 1 : 0]++
      }
      for (const [team, [won, lost]] of Object.entries(tally)) out[team] = `${won}-${lost}`
    }
    return out
  }, [books, board])
}

function periodLabels(matchup: Matchup, played: number) {
  const sport = SPORTS[matchup.sport]
  const columns = Math.max(sport.periods, played)
  return Array.from({ length: columns }, (_, index) => {
    if (index < sport.periods) return String(index + 1)
    const extra = index - sport.periods + 1
    return sport.id === 'MLB' ? String(index + 1) : extra === 1 ? 'OT' : `${extra}OT`
  })
}

function lineScores(matchup: Matchup) {
  const home = matchup.board?.home.line ?? matchup.live?.lines?.home ?? []
  const away = matchup.board?.away.line ?? matchup.live?.lines?.away ?? []
  return { home, away, played: Math.max(home.length, away.length) }
}

function statusText(matchup: Matchup, now: number) {
  const sport = SPORTS[matchup.sport]
  if (matchup.state === 'FINAL') return matchup.board?.detail || 'FINAL'
  if (matchup.state === 'LIVE') {
    if (matchup.board?.detail) return matchup.board.detail
    return matchup.live ? clock(matchup.live.elapsed, matchup.live.total, sport.periods, sport.periodLabel, sport.periodSeconds, sport.id) : 'LIVE'
  }
  const time = new Date(matchup.startsAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  return matchup.startsAt > now ? `${time} · ${startsIn(matchup.startsAt, now)}` : time
}

function LineScore({ matchup, books, records, compact, showRecords = true }: { matchup: Matchup; books: Props['books']; records: Record<string, string>; compact?: boolean; showRecords?: boolean }) {
  const lines = lineScores(matchup)
  const labels = periodLabels(matchup, lines.played)
  const started = matchup.state !== 'PRE'
  const score = (side: 'home' | 'away') => started ? (side === 'home' ? matchup.live?.homeScore : matchup.live?.awayScore) ?? 0 : null
  const winner = matchup.state === 'FINAL' ? matchup.result : null
  const leader = started && matchup.live ? (matchup.live.homeScore > matchup.live.awayScore ? 'home' : matchup.live.awayScore > matchup.live.homeScore ? 'away' : null) : null
  const row = (side: 'home' | 'away') => {
    const teamId = side === 'home' ? matchup.home : matchup.away
    const team = teamOf(books, matchup, teamId)
    const extra = matchup.board?.[side]
    const record = showRecords ? extra?.record ?? records[teamId] : undefined
    const line = side === 'home' ? lines.home : lines.away
    const total = score(side)
    const has = matchup.state === 'LIVE' && matchup.live?.possession === side
    return <tr className={winner === side || (!winner && leader === side) ? 'is-lead' : winner ? 'is-trail' : undefined}>
      <th scope="row" className="sdk-line-team">
        {extra?.rank ? <small className="sdk-rank-tag">{extra.rank}</small> : null}
        <b>{team?.abbr ?? teamId}</b>
        {!compact ? <span className="sdk-line-name">{fullName(team, teamId)}</span> : null}
        {record ? <small className="sdk-dim">{record}</small> : null}
        {has ? <i className="sdk-poss" title="Has possession" aria-label="Has possession"/> : null}
      </th>
      {labels.map((label, index) => <td key={label}>{started && index < line.length ? line[index] : <span className="sdk-faint">–</span>}</td>)}
      <td className="sdk-line-total">{total ?? <span className="sdk-faint">–</span>}</td>
    </tr>
  }
  return <table className={`sdk-line${compact ? ' is-compact' : ''}`}>
    <thead><tr><th scope="col"><span className="sdk-sr">Team</span></th>{labels.map(label => <th key={label} scope="col">{label}</th>)}<th scope="col">T</th></tr></thead>
    <tbody>{row('away')}{row('home')}</tbody>
  </table>
}

function ProbabilityBar({ home, homeAbbr, awayAbbr }: { home: number; homeAbbr: string; awayAbbr: string }) {
  const share = Math.min(Math.max(home, 0), 1)
  return <div className="sdk-wp" title={`Model win probability: ${awayAbbr} ${pct(1 - share)}, ${homeAbbr} ${pct(share)}`}>
    <span>{awayAbbr} {pct(1 - share, 0)}</span>
    <div className="sdk-wp-bar"><i style={{ width: `${(1 - share) * 100}%` }}/></div>
    <span>{pct(share, 0)} {homeAbbr}</span>
  </div>
}

function sideQuote(legs: Map<string, Leg>, matchup: Matchup, side: 'yes' | 'no') {
  const leg = legs.get(`${matchup.id}:${side}`)
  if (!leg) return null
  return { ask: leg.bestAsk, payout: leg.bestAsk > 0 ? 1 / leg.bestAsk : NaN, afterFee: leg.costPerContract > 0 ? 1 / leg.costPerContract : NaN, edge: leg.edge }
}

function Quotes({ matchup, legs, books }: { matchup: Matchup; legs: Map<string, Leg>; books: Props['books'] }) {
  if (matchup.state === 'FINAL') return null
  const yes = sideQuote(legs, matchup, 'yes')
  const no = sideQuote(legs, matchup, 'no')
  if (!yes && !no) return <p className="sdk-note">No Kalshi market for this matchup.</p>
  const label = (teamId: string) => teamOf(books, matchup, teamId)?.abbr ?? teamId
  const one = (team: string, quote: ReturnType<typeof sideQuote>) => quote
    ? <span title={`Best ask ${cents(quote.ask)} (Kalshi's ${pct(quote.ask, 0)}), Kalshi pays ${fixed(quote.payout, 2)}x per dollar (${fixed(quote.afterFee, 2)}x after the fee), net edge ${signed(quote.edge * 100, 1)}%`}><b>{team}</b> {cents(quote.ask)} · {pct(quote.ask, 0)} · {fixed(quote.payout, 2)}x <span className={quote.edge >= 0 ? 'sdk-up' : 'sdk-down'}>{signed(quote.edge * 100, 1)}%</span></span>
    : <span className="sdk-dim">{team} —</span>
  return <div className="sdk-quotes">{one(label(matchup.away), no)}{one(label(matchup.home), yes)}</div>
}

export function Scoreboard({ board, matchups, books, legs, now, sport, onSport, selected, onSelect, onAudit, probabilityOf, show, extra, onExtra: setExtra }: Props) {
  const [filter, setFilter] = useState<StateFilter>('all')
  const records = useRecords(books, board)
  const legMap = useMemo(() => new Map(legs.map(leg => [leg.id, leg])), [legs])
  const counts = useMemo(() => Object.fromEntries(SPORT_IDS.map(id => {
    const list = matchups.filter(matchup => matchup.sport === id)
    return [id, { total: list.length, live: list.filter(matchup => matchup.state === 'LIVE').length }]
  })) as Record<SportId, { total: number; live: number }>, [matchups])
  const shown = useMemo(() => matchups
    .filter(matchup => (sport === 'all' || matchup.sport === sport) && (filter === 'all' || matchup.state === filter))
    .sort((a, b) => ORDER[a.state] - ORDER[b.state] || (a.state === 'FINAL' ? (b.finishedAt ?? 0) - (a.finishedAt ?? 0) : a.startsAt - b.startsAt) || a.id.localeCompare(b.id)), [matchups, sport, filter])
  const current = selected ? matchups.find(matchup => matchup.id === selected) ?? null : null
  const live = matchups.filter(matchup => matchup.state === 'LIVE').length

  return <div className="sdk-sb">
    <div className="sdk-toolbar">
      <div className="sdk-sb-sports" role="tablist" aria-label="Sport">
        <button type="button" role="tab" aria-selected={!extra && sport === 'all'} onClick={() => { setExtra(null); onSport('all') }}>All <small>{matchups.length}{live ? ` · ${live} live` : ''}</small></button>
        {SPORT_IDS.map(id => <button key={id} type="button" role="tab" aria-selected={!extra && sport === id} title={SPORTS[id].label} onClick={() => { setExtra(null); onSport(id) }} disabled={!counts[id].total}>
          {id} <small>{counts[id].total}{counts[id].live ? <span className="sdk-up"> · {counts[id].live} live</span> : null}</small>
        </button>)}
        <span className="sdk-sb-sep" aria-hidden/>
        {MORE_LEAGUES.map(league => <button key={league.key} type="button" role="tab" aria-selected={extra === league.key} title={`${league.label}: Kalshi prices, the analyzer's chance and ESPN scores`} onClick={() => { setExtra(league.key); onSelect(null) }}>{league.short}</button>)}
      </div>
      <span className="sdk-spacer"/>
      {extra ? null : <div className="sdk-seg" role="group" aria-label="Matchup state">
        {FILTERS.map(item => <button key={item.id} type="button" aria-pressed={filter === item.id} onClick={() => setFilter(item.id)}>{item.label}</button>)}
      </div>}
    </div>
    {extra ? <MoreBoards key={extra} league={extra} now={now}/> : <div className={`sdk-sb-body${current ? ' has-detail' : ''}`}>
      <div className="sdk-sb-grid">
        {shown.length ? shown.map(matchup => {
          const home = teamOf(books, matchup, matchup.home)
          const away = teamOf(books, matchup, matchup.away)
          const probability = probabilityOf(matchup)
          const open = () => onSelect(selected === matchup.id ? null : matchup.id)
          return <div key={matchup.id} role="button" tabIndex={0} className={`sdk-sb-card is-${matchup.state.toLowerCase()}`} aria-pressed={selected === matchup.id} onClick={open}
            onKeyDown={event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); open() } }}
            aria-label={`${fullName(away, matchup.away)} at ${fullName(home, matchup.home)}, ${statusText(matchup, now)}. Open live stats.`}>
            <span className="sdk-sb-top">
              <span className="sdk-sport-tag">{matchup.sport}</span>
              {matchup.state === 'LIVE' ? <span className="sdk-live-tag">LIVE</span> : null}
              <span className="sdk-sb-status">{statusText(matchup, now)}</span>
              {show.broadcast && matchup.board?.broadcast ? <span className="sdk-dim sdk-sb-tv">{matchup.board.broadcast}</span> : null}
            </span>
            <LineScore matchup={matchup} books={books} records={records} compact showRecords={show.records}/>
            {show.probability && matchup.state !== 'FINAL' ? <ProbabilityBar home={probability.p} homeAbbr={home?.abbr ?? 'HOME'} awayAbbr={away?.abbr ?? 'AWAY'}/> : null}
            {show.quotes ? <Quotes matchup={matchup} legs={legMap} books={books}/> : null}
            {show.note && matchup.board?.note ? <span className="sdk-note sdk-sb-note" title={matchup.board.note}>{matchup.board.note}</span> : null}
          </div>
        }) : <div className="sdk-empty">
          <strong>No matchups here</strong>
          <span>{board === 'real' ? 'ESPN lists nothing for this sport and filter today, or it is still loading.' : 'Pick another sport or filter.'}</span>
        </div>}
      </div>
      {current ? <GameDetail key={current.id} board={board} matchup={current} books={books} records={records} legs={legMap} now={now} probability={probabilityOf(current)} onClose={() => onSelect(null)} onAudit={() => onAudit(current.id)}/> : null}
    </div>}
  </div>
}

function marketMid(legs: Map<string, Leg>, matchup: Matchup) {
  const yes = legs.get(`${matchup.id}:yes`)
  if (!yes || !(yes.bestBid > 0) || !(yes.bestAsk > 0)) return NaN
  return (yes.bestBid + yes.bestAsk) / 2
}

/** Each team's last five matchups, averaged per stat, with the opponent-adjusted EWMA beside it. */
function FormTable({ matchup, books }: { matchup: Matchup; books: Props['books'] }) {
  const book = books[matchup.sport]
  if (!book) return null
  const sport = book.sport
  const averages = (teamId: string) => {
    const games = book.index.scored[teamId]?.slice(-5) ?? []
    return Object.fromEntries(sport.metrics.map(metric => {
      const values = games.map(item => item.game.home === teamId ? item.game.metrics[metric.key]?.home : item.game.metrics[metric.key]?.away).filter((value): value is number => Number.isFinite(value))
      return [metric.key, values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : NaN]
    }))
  }
  const home = averages(matchup.home)
  const away = averages(matchup.away)
  const homeForm = book.forms[matchup.home]
  const awayForm = book.forms[matchup.away]
  const homeAbbr = book.index.teamById[matchup.home]?.abbr ?? 'HOME'
  const awayAbbr = book.index.teamById[matchup.away]?.abbr ?? 'AWAY'
  const better = (metric: MetricDef, a: number, b: number) => !Number.isFinite(a) || !Number.isFinite(b) || a === b || metric.side === 'pace' ? '' : (a > b) === metric.higherIsBetter ? 'sdk-up' : ''
  return <div className="sdk-table-wrap">
    <table className="sdk-table">
      <thead><tr><th className="is-left"><button type="button" tabIndex={-1}>LAST 5</button></th><th><button type="button" tabIndex={-1}>{awayAbbr}</button></th><th><button type="button" tabIndex={-1}>{homeAbbr}</button></th><th><button type="button" tabIndex={-1} title="Opponent-adjusted EWMA, away then home, in standard deviations">ADJ σ</button></th></tr></thead>
      <tbody>
        {sport.metrics.map(metric => <tr key={metric.key} title={metric.label}>
          <td className="is-left">{metric.short}</td>
          <td className={better(metric, away[metric.key], home[metric.key])}>{fixed(away[metric.key], metric.digits)}</td>
          <td className={better(metric, home[metric.key], away[metric.key])}>{fixed(home[metric.key], metric.digits)}</td>
          <td className="sdk-dim">{signed(awayForm?.perMetric[metric.key] ?? NaN, 2)} / {signed(homeForm?.perMetric[metric.key] ?? NaN, 2)}</td>
        </tr>)}
      </tbody>
    </table>
  </div>
}

function PlayerTable({ table }: { table: SummaryPlayers }) {
  return <div className="sdk-table-wrap">
    <table className="sdk-table sdk-box">
      <thead><tr><th className="is-left"><button type="button" tabIndex={-1}>{table.title.toUpperCase()}</button></th>{table.labels.map((label, index) => <th key={`${label}-${index}`}><button type="button" tabIndex={-1}>{label}</button></th>)}</tr></thead>
      <tbody>
        {table.rows.map((row, position) => <tr key={`${row.name}-${position}`}>
          <td className="is-left">{row.name} <small className="sdk-dim">{row.position}</small></td>
          {table.labels.map((label, index) => <td key={`${label}-${index}`}>{row.stats[index] ?? ''}</td>)}
        </tr>)}
        {table.totals.some(Boolean) ? <tr className="sdk-box-total"><td className="is-left">TEAM</td>{table.labels.map((label, index) => <td key={`${label}-${index}`}>{table.totals[index] ?? ''}</td>)}</tr> : null}
      </tbody>
    </table>
  </div>
}

interface DetailProps {
  board: 'sim' | 'real'
  matchup: Matchup
  books: Props['books']
  records: Record<string, string>
  legs: Map<string, Leg>
  now: number
  probability: Probability
  onClose: () => void
  onAudit: () => void
}

function useSummary(board: 'sim' | 'real', matchup: Matchup) {
  const eventId = board === 'real' ? matchup.board?.eventId : undefined
  const live = matchup.state === 'LIVE'
  const [state, setState] = useState<{ summary: EspnSummary | null; loading: boolean; error: string | null; fetchedAt: number | null }>({ summary: null, loading: Boolean(eventId), error: null, fetchedAt: null })
  useEffect(() => {
    if (!eventId) return
    let cancelled = false
    const load = () => fetchSummary(matchup.sport, eventId)
      .then(reply => { if (!cancelled) setState({ summary: reply.summary, loading: false, error: null, fetchedAt: Date.now() }) })
      .catch(error => { if (!cancelled) setState(current => ({ ...current, loading: false, error: error instanceof Error ? error.message : 'ESPN detail is unavailable right now.' })) })
    void load()
    const timer = live ? window.setInterval(() => void load(), 15_000) : undefined
    return () => { cancelled = true; if (timer) window.clearInterval(timer) }
  }, [eventId, live, matchup.sport])
  return state
}

function GameDetail({ board, matchup, books, records, legs, now, probability, onClose, onAudit }: DetailProps) {
  const home = teamOf(books, matchup, matchup.home)
  const away = teamOf(books, matchup, matchup.away)
  const sport = SPORTS[matchup.sport]
  const { summary, loading, error, fetchedAt } = useSummary(board, matchup)
  const [team, setTeam] = useState<'away' | 'home'>('away')
  const mid = marketMid(legs, matchup)
  const homeAbbr = home?.abbr ?? 'HOME'
  const awayAbbr = away?.abbr ?? 'AWAY'
  const injured = (teamId: string) => (teamOf(books, matchup, teamId)?.roster ?? []).filter(player => player.status !== 'ACTIVE')
  const absences = [...injured(matchup.away).map(player => ({ ...player, team: awayAbbr })), ...injured(matchup.home).map(player => ({ ...player, team: homeAbbr }))]
  const tables = summary?.players.filter(table => table.side === team) ?? []

  return <aside className="sdk-sb-detail" aria-label={`${awayAbbr} at ${homeAbbr} live stats`}>
    <div className="sdk-drawer-head">
      <div style={{ flex: 1, minWidth: 0 }}>
        <h2>{fullName(away, matchup.away)} @ {fullName(home, matchup.home)}</h2>
        <p>{matchup.sport} · {statusText(matchup, now)}{matchup.board?.venue ? ` · ${matchup.board.venue}` : ''}</p>
      </div>
      <button type="button" className="sdk-btn sdk-mini" onClick={onAudit} title="Open the L5 forensic audit and order book"><Microscope size={11} aria-hidden/> L5 audit</button>
      <button type="button" className="sdk-btn sdk-mini is-ghost" onClick={onClose} aria-label="Close live stats"><X size={12} aria-hidden/></button>
    </div>
    <div className="sdk-drawer-body">
      <LineScore matchup={matchup} books={books} records={records}/>
      {(summary?.situation ?? matchup.board?.note) && matchup.state === 'LIVE' ? <p className="sdk-sb-situation">{summary?.situation ?? matchup.board?.note}</p> : null}
      <section className="sdk-section">
        <p className="sdk-label">Win probability ({homeAbbr})</p>
        <div className="sdk-stats">
          <div className="sdk-stat" title="The desk's model, updated in play"><small>Model</small><strong>{pct(probability.p)}</strong></div>
          <div className="sdk-stat"><small>Pre-match</small><strong>{pct(probability.pregame)}</strong></div>
          <div className="sdk-stat" title="Mid of the YES bid and ask"><small>Kalshi mid</small><strong>{pct(mid)}</strong></div>
          {board === 'real' ? <div className="sdk-stat" title="ESPN's own in-play win probability"><small>ESPN</small><strong>{summary?.winProbability !== null && summary?.winProbability !== undefined ? pct(summary.winProbability) : '—'}</strong></div> : null}
          {matchup.live && matchup.state === 'LIVE' ? <div className="sdk-stat"><small>Time left</small><strong>{pct(1 - matchup.live.elapsed / matchup.live.total, 0)}</strong></div> : null}
          {matchup.volume ? <div className="sdk-stat"><small>Volume</small><strong>{count(matchup.volume)}</strong></div> : null}
        </div>
        <Quotes matchup={matchup} legs={legs} books={books}/>
      </section>

      {board === 'real' ? <>
        {loading && !summary ? <p className="sdk-note"><LoaderCircle size={12} className="spin" aria-hidden/> Reading ESPN's box score…</p> : null}
        {error && !summary ? <div className="sdk-warn"><TriangleAlert size={13} aria-hidden/> {error}</div> : null}
        {summary ? <>
          {summary.leaders.length ? <section className="sdk-section">
            <p className="sdk-label">Leaders</p>
            <div className="sdk-leaders">
              {summary.leaders.map((leader, index) => <span key={`${leader.side}-${leader.category}-${index}`}><small className="sdk-dim">{leader.side === 'home' ? homeAbbr : awayAbbr} · {leader.category}</small><br/><b>{leader.player}</b> {leader.value}</span>)}
            </div>
          </section> : null}
          {summary.teamStats.length ? <section className="sdk-section">
            <p className="sdk-label">Team stats</p>
            <div className="sdk-table-wrap">
              <table className="sdk-table">
                <thead><tr><th className="is-left"><button type="button" tabIndex={-1}>STAT</button></th><th><button type="button" tabIndex={-1}>{awayAbbr}</button></th><th><button type="button" tabIndex={-1}>{homeAbbr}</button></th></tr></thead>
                <tbody>{summary.teamStats.map((stat, index) => <tr key={`${stat.label}-${index}`}><td className="is-left">{stat.label}</td><td>{stat.away}</td><td>{stat.home}</td></tr>)}</tbody>
              </table>
            </div>
          </section> : null}
          {summary.players.length ? <section className="sdk-section">
            <div className="sdk-toolbar" style={{ marginBottom: 0 }}>
              <p className="sdk-label" style={{ margin: 0 }}>Box score</p>
              <span className="sdk-spacer"/>
              <div className="sdk-seg" role="group" aria-label="Team">
                <button type="button" aria-pressed={team === 'away'} onClick={() => setTeam('away')}>{awayAbbr}</button>
                <button type="button" aria-pressed={team === 'home'} onClick={() => setTeam('home')}>{homeAbbr}</button>
              </div>
            </div>
            {tables.length ? tables.map((table, index) => <PlayerTable key={`${table.title}-${index}`} table={table}/>) : <p className="sdk-note">No player lines for this team yet.</p>}
          </section> : null}
          {summary.plays.length ? <section className="sdk-section">
            <p className="sdk-label">Latest plays</p>
            <ol className="sdk-plays">
              {summary.plays.map((play, index) => <li key={index} className={play.scoring ? 'is-scoring' : undefined}>
                <small className="sdk-dim">{play.period ? `${sport.periodLabel}${play.period}` : ''} {play.clock}</small>
                <span>{play.text}</span>
                {play.home !== null && play.away !== null ? <small>{play.away}-{play.home}</small> : null}
              </li>)}
            </ol>
          </section> : null}
          {!summary.teamStats.length && !summary.players.length && !summary.plays.length ? <p className="sdk-note">ESPN has no box score for this matchup yet{matchup.state === 'PRE' ? '; it fills in once play starts' : ''}.</p> : null}
          <p className="sdk-note">ESPN{fetchedAt ? `, read ${Math.max(0, Math.round((now - fetchedAt) / 1000))}s ago` : ''}{matchup.state === 'LIVE' ? ', refreshes every 15 seconds' : ''}{summary.odds ? ` · ${summary.odds}` : ''}{summary.attendance ? ` · attendance ${count(summary.attendance)}` : ''}</p>
        </> : null}
      </> : <p className="sdk-note">Simulated board: scores and the line score come from the simulator; there is no play-by-play, so the stats below are each team's last five matchups.</p>}

      <section className="sdk-section">
        <p className="sdk-label">Form, last five matchups</p>
        <FormTable matchup={matchup} books={books}/>
      </section>
      {absences.length ? <section className="sdk-section">
        <p className="sdk-label">Injury report</p>
        <div className="sdk-kv">
          {absences.slice(0, 12).map((player, index) => <span key={`${player.team}-${player.name}-${index}`}>{player.team} {player.name} <small>{player.role}</small><b className={player.status === 'OUT' ? 'sdk-down' : 'sdk-amber'}>{player.status === 'OUT' ? 'Out' : 'Questionable'}</b></span>)}
        </div>
      </section> : null}
    </div>
  </aside>
}
