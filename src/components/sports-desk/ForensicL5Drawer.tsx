import { useMemo, useState } from 'react'
import { Area, AreaChart, CartesianGrid, Legend, PolarAngleAxis, PolarGrid, PolarRadiusAxis, Radar, RadarChart, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { TriangleAlert, X } from 'lucide-react'
import type { SportBook } from '@/lib/sports-desk/engine'
import { asksFor, bidsFor, costPerContract, fillForStake } from '@/lib/sports-desk/orderbook'
import { SPORTS } from '@/lib/sports-desk/sports'
import type { LegSide, Matchup, OrderBook, Probability, RadarAxis, TeamForm } from '@/lib/sports-desk/types'
import { cents, count, fixed, money, pct, signed } from './format'
import { legClock } from './LegStatus'

export type DrawerTarget =
  | { kind: 'matchups'; ids: string[]; title?: string }
  | { kind: 'kalshi'; ticker: string; title: string; side: string; book: OrderBook | null; loading: boolean; error: string | null; latency: number | null }

interface Props {
  target: DrawerTarget | null
  matchups: Map<string, Matchup>
  books: Record<string, SportBook>
  probabilityOf: (matchup: Matchup) => Probability
  stake: number
  now: number
  onClose: () => void
}

const AXES: { key: RadarAxis; label: string }[] = [
  { key: 'offense', label: 'Adj. offense' },
  { key: 'defense', label: 'Adj. defense' },
  { key: 'tempo', label: 'Pace / tempo' },
  { key: 'discipline', label: 'Turnovers / discipline' },
  { key: 'possession', label: 'Rebounds / possession' },
  { key: 'health', label: 'Rest / injury health' },
]

const tooltipStyle = { background: 'var(--sdk-panel)', border: '1px solid var(--sdk-line-2)', borderRadius: 10, fontSize: 12, color: 'var(--sdk-text)', boxShadow: '0 6px 20px rgba(16,24,40,.14)' }
const zColor = (z: number) => z >= 1 ? '#0a9d6c' : z >= 0.35 ? '#6ee7b7' : z <= -1 ? '#d12c4b' : z <= -0.35 ? '#fda4af' : '#8090a8'

function DepthChart({ book, side, stake }: { book: OrderBook; side: LegSide; stake: number }) {
  const asks = asksFor(book, side)
  const bids = bidsFor(book, side)
  const fill = fillForStake(asks, stake)
  const data = useMemo(() => {
    const prices = [...new Set([...asks.map(level => Math.round(level.price * 100)), ...bids.map(level => Math.round(level.price * 100))])].sort((a, b) => a - b)
    if (!prices.length) return []
    const low = Math.max(1, prices[0] - 1)
    const high = Math.min(99, prices[prices.length - 1] + 1)
    const out: { price: number; bids: number | null; asks: number | null }[] = []
    for (let price = low; price <= high; price++) {
      const bidDepth = bids.filter(level => level.price * 100 >= price - 1e-6).reduce((sum, level) => sum + level.size, 0)
      const askDepth = asks.filter(level => level.price * 100 <= price + 1e-6).reduce((sum, level) => sum + level.size, 0)
      out.push({ price, bids: bidDepth || null, asks: askDepth || null })
    }
    return out
  }, [asks, bids])
  if (!data.length) return <p className="sdk-note">This book is empty.</p>
  return <>
    <div className="sdk-chart">
      <ResponsiveContainer width="100%" height="100%">
        <AreaChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: -8 }}>
          <CartesianGrid stroke="rgba(128,140,160,.28)" strokeDasharray="2 3"/>
          <XAxis dataKey="price" tick={{ fill: '#7d8796', fontSize: 10 }} tickFormatter={value => `${value}¢`}/>
          <YAxis tick={{ fill: '#7d8796', fontSize: 10 }} tickFormatter={value => value >= 1000 ? `${(value / 1000).toFixed(1)}k` : String(value)}/>
          <Tooltip contentStyle={tooltipStyle} formatter={(value: unknown, name: unknown) => [`${count(Number(value))} contracts`, String(name)]} labelFormatter={label => `${label}¢`}/>
          <Area type="stepAfter" dataKey="bids" name="Bids" stroke="#0a9d6c" fill="rgba(10,157,108,.16)" isAnimationActive={false} connectNulls={false}/>
          <Area type="stepBefore" dataKey="asks" name="Asks" stroke="#d12c4b" fill="rgba(209,44,75,.14)" isAnimationActive={false} connectNulls={false}/>
          {fill.contracts ? <ReferenceLine x={Math.round(fill.vwap * 100)} stroke="#257de0" strokeDasharray="4 3" label={{ value: `VWAP ${cents(fill.vwap)}`, fill: '#257de0', fontSize: 10, position: 'insideTopRight' }}/> : null}
        </AreaChart>
      </ResponsiveContainer>
    </div>
    <div className="sdk-kv">
      <span>Stake <b>{money(stake)}</b></span>
      <span>Contracts <b>{count(fill.contracts)}</b></span>
      <span>Best ask <b>{cents(fill.bestAsk)}</b></span>
      <span>VWAP <b>{cents(fill.vwap)}</b></span>
      <span>Slippage <b>{cents(fill.slippage)}</b></span>
      <span>Levels used <b>{fill.levels}</b></span>
      <span>Fee <b>{money(fill.fee)}</b></span>
      <span>All-in / ct <b>{cents(costPerContract(fill))}</b></span>
    </div>
    {!fill.complete ? <div className="sdk-warn"><TriangleAlert size={13} aria-hidden/> The book is too thin to fill this stake; the price shown is for what the visible levels hold.</div> : null}
  </>
}

function L5Table({ form, book, title }: { form: TeamForm; book: SportBook; title: string }) {
  const sport = book.sport
  const key = sport.metrics.find(metric => metric.key === sport.keyStat)!
  return <div>
    <p className="sdk-label">{title}</p>
    <div className="sdk-table-wrap">
      <table className="sdk-table">
        <thead><tr><th className="is-left"><button type="button" tabIndex={-1}>DAY</button></th><th className="is-left"><button type="button" tabIndex={-1}>OPP</button></th><th><button type="button" tabIndex={-1} title="Opponent Glicko-2 rating and rank on that day">ELO/RK</button></th><th><button type="button" tabIndex={-1}>H/A</button></th><th><button type="button" tabIndex={-1}>SCORE</button></th><th><button type="button" tabIndex={-1}>{key.short}</button></th><th><button type="button" tabIndex={-1} title="Key stat minus what that opponent allowed before the matchup">ADJ ±</button></th></tr></thead>
        <tbody>
          {[...form.rows].reverse().map(row => <tr key={row.gameId}>
            <td className="is-left sdk-dim">D{row.day + 1}</td>
            <td className="is-left">{book.index.teamById[row.opponent]?.abbr}</td>
            <td>{row.opponentRating}<small className="sdk-dim">/{row.opponentRank}</small></td>
            <td>{row.home ? 'H' : 'A'}</td>
            <td className={row.scoreFor > row.scoreAgainst ? 'sdk-up' : 'sdk-down'}>{row.scoreFor}-{row.scoreAgainst}</td>
            <td>{fixed(row.keyStat, key.digits)}</td>
            <td style={{ color: zColor(row.residualZ) }} title={`${signed(row.residualZ)} standard deviations`}>{signed(row.residual, key.digits)}</td>
          </tr>)}
        </tbody>
      </table>
    </div>
    <div className="sdk-kv" style={{ marginTop: 6 }}>
      <span>EWMA adj. offense <b>{signed(form.offense)}σ</b></span>
      <span>EWMA adj. defense <b>{signed(form.defense)}σ</b></span>
      <span>Season adj. net <b>{signed(form.season)}σ</b></span>
      <span>L5 volatility <b>{fixed(form.volatility)}σ</b></span>
      <span>Rest days <b>{form.rest}</b></span>
      <span>Injury shock <b>{form.injuryElo ? `−${Math.round(form.injuryElo)} Elo` : 'none'}</b></span>
    </div>
  </div>
}

function MatchupView({ matchup, book, probability, stake, now }: { matchup: Matchup; book: SportBook; probability: Probability; stake: number; now: number }) {
  const home = book.index.teamById[matchup.home]
  const away = book.index.teamById[matchup.away]
  const homeForm = book.forms[matchup.home]
  const awayForm = book.forms[matchup.away]
  const [side, setSide] = useState<LegSide>('yes')
  const model = book.model
  const mid = matchup.book.yes.length && matchup.book.no.length ? (matchup.book.yes[matchup.book.yes.length - 1].price + 1 - matchup.book.no[matchup.book.no.length - 1].price) / 2 : NaN
  const radar = AXES.map(axis => ({ axis: axis.label, [home.abbr]: homeForm?.radar[axis.key] ?? 50, [away.abbr]: awayForm?.radar[axis.key] ?? 50 }))
  const injured = [...home.roster.map(player => ({ player, team: home.abbr })), ...away.roster.map(player => ({ player, team: away.abbr }))].filter(item => item.player.status !== 'ACTIVE')
  return <>
    <section className="sdk-section">
      <p className="sdk-label">Posterior · {home.abbr} to win</p>
      <div className="sdk-stats">
        <div className="sdk-stat"><small>Posterior</small><strong>{pct(probability.p)}</strong></div>
        <div className="sdk-stat"><small>90% interval</small><strong>{pct(probability.low, 0)}–{pct(probability.high, 0)}</strong></div>
        <div className="sdk-stat"><small>Market mid</small><strong>{pct(mid)}</strong></div>
        <div className="sdk-stat"><small>Glicko-2 prior</small><strong>{pct(probability.prior)}</strong></div>
        <div className="sdk-stat"><small>Boosted + iso</small><strong>{pct(probability.model)}</strong></div>
        <div className="sdk-stat" title="Share of the stacked logit that comes from the boosted model"><small>Model weight</small><strong>{pct(probability.weight, 0)}</strong></div>
      </div>
      {matchup.state === 'LIVE' ? <p className="sdk-note">In play: the pre-match posterior of {pct(probability.pregame)} is carried through a Brownian bridge on the live margin, time left and pace.</p> : null}
      <div className="sdk-kv">
        {'windowStart' in book ? <span>Source <b>ESPN + Kalshi</b></span> : <span>Travel shift <b>{matchup.travelShift} tz</b></span>}
        <span>Rest {away.abbr}/{home.abbr} <b>{matchup.awayRest}/{matchup.homeRest}</b></span>
      </div>
      {injured.length ? <div className="sdk-warn"><TriangleAlert size={13} aria-hidden/><span>{injured.map(item => `${item.team} ${item.player.role} ${item.player.name} ${item.player.status} (−${Math.round(item.player.impact * (item.player.status === 'OUT' ? 1 : 0.45))} Elo)`).join(' · ')}</span></div> : null}
    </section>
    <section className="sdk-section">
      <p className="sdk-label">Last five opponents, opponent-adjusted</p>
      {awayForm ? <L5Table form={awayForm} book={book} title={`${away.city} ${away.name} (away)`}/> : null}
      {homeForm ? <L5Table form={homeForm} book={book} title={`${home.city} ${home.name} (home)`}/> : null}
    </section>
    <section className="sdk-section">
      <p className="sdk-label">Matchup radar (L5, 50 = league average)</p>
      {'windowStart' in book ? <p className="sdk-note">Real board: ESPN&apos;s free feed gives final scores for every matchup, so offense, defense and tempo come from scoring; the other axes need box scores and sit near 50.</p> : null}
      <div className="sdk-chart">
        <ResponsiveContainer width="100%" height="100%">
          <RadarChart data={radar} outerRadius="70%">
            <PolarGrid stroke="rgba(128,140,160,.35)"/>
            <PolarAngleAxis dataKey="axis" tick={{ fill: '#7d8796', fontSize: 9 }}/>
            <PolarRadiusAxis domain={[0, 100]} tick={false} axisLine={false}/>
            <Radar name={away.abbr} dataKey={away.abbr} stroke="#f47230" fill="#f47230" fillOpacity={0.18} isAnimationActive={false}/>
            <Radar name={home.abbr} dataKey={home.abbr} stroke="#257de0" fill="#257de0" fillOpacity={0.18} isAnimationActive={false}/>
            <Legend wrapperStyle={{ fontSize: 10 }}/>
            <Tooltip contentStyle={tooltipStyle}/>
          </RadarChart>
        </ResponsiveContainer>
      </div>
    </section>
    {matchup.state !== 'FINAL' ? <section className="sdk-section">
      <div className="sdk-toolbar" style={{ marginBottom: 0 }}>
        <p className="sdk-label" style={{ margin: 0 }}>Order book depth and slippage</p>
        <div className="sdk-seg" role="group" aria-label="Side">
          <button type="button" aria-pressed={side === 'yes'} onClick={() => setSide('yes')}>YES {home.abbr}</button>
          <button type="button" aria-pressed={side === 'no'} onClick={() => setSide('no')}>NO ({away.abbr})</button>
        </div>
      </div>
      <DepthChart book={matchup.book} side={side} stake={stake}/>
    </section> : null}
    <section className="sdk-section">
      <p className="sdk-label">{matchup.sport} model, scored out of sample on {'windowStart' in book ? 'the latest quarter of real results' : 'this season'}</p>
      <div className="sdk-kv">
        <span>Brier, stacked <b>{fixed(model.brier.blend, 4)}</b></span>
        <span>Brier, base rate <b>{fixed(model.brier.climate, 4)}</b></span>
        <span>Brier, boosted <b>{fixed(model.brier.model, 4)}</b></span>
        <span>Brier, Glicko-2 <b>{fixed(model.brier.prior, 4)}</b></span>
        <span>Trained on <b>{count(model.trained)}</b></span>
        <span>Scored on <b>{count(model.evaluated)}</b></span>
      </div>
      <p className="sdk-note">Top drivers: {model.importance.slice(0, 5).map(item => `${item.name} ${pct(item.gain, 0)}`).join(' · ')}</p>
      <p className="sdk-note">{legClock(matchup, now)}</p>
    </section>
  </>
}

export function ForensicL5Drawer({ target, matchups, books, probabilityOf, stake, now, onClose }: Props) {
  const open = target !== null
  const ids = target?.kind === 'matchups' ? target.ids : []
  const idsKey = ids.join(',')
  const [chosen, setChosen] = useState({ key: idsKey, index: 0 })
  const active = chosen.key === idsKey ? chosen.index : 0
  const setActive = (index: number) => setChosen({ key: idsKey, index })
  const current = ids.length ? matchups.get(ids[Math.min(active, ids.length - 1)]) : undefined
  const book = current ? books[current.sport] : undefined
  const title = target?.kind === 'kalshi' ? target.title : current && book ? `${book.index.teamById[current.away].abbr} @ ${book.index.teamById[current.home].abbr}` : ''
  return <aside className={`sdk-drawer${open ? ' is-open' : ''}`} aria-label="Forensic L5 and order book inspector" aria-hidden={!open} inert={!open}>
    <div className="sdk-drawer-head">
      <div style={{ minWidth: 0, flex: 1 }}>
        <h2>{title || 'Inspector'}</h2>
        <p>{target?.kind === 'kalshi' ? `${target.ticker}${target.side ? ` · YES = ${target.side}` : ''}${target.latency !== null ? ` · ${target.latency}ms` : ''}` : current && book ? `${SPORTS[current.sport].label} · ${current.ticker} · ${legClock(current, now)}` : ''}</p>
      </div>
      <button type="button" className="sdk-btn is-ghost sdk-mini" onClick={onClose} aria-label="Close the inspector (Escape)"><X size={13} aria-hidden/></button>
    </div>
    <div className="sdk-drawer-body">
      {ids.length > 1 ? <div className="sdk-seg" role="tablist" aria-label="Legs">
        {ids.map((id, position) => {
          const matchup = matchups.get(id)
          const sportBook = matchup ? books[matchup.sport] : undefined
          return <button key={id} type="button" role="tab" aria-selected={position === active} aria-pressed={position === active} onClick={() => setActive(position)}>{matchup && sportBook ? `${sportBook.index.teamById[matchup.away].abbr}@${sportBook.index.teamById[matchup.home].abbr}` : id}</button>
        })}
      </div> : null}
      {target?.kind === 'matchups' && current && book ? <MatchupView key={current.id} matchup={current} book={book} probability={probabilityOf(current)} stake={stake} now={now}/> : null}
      {target?.kind === 'matchups' && !current ? <p className="sdk-note">That matchup has settled and left the board.</p> : null}
      {target?.kind === 'kalshi' ? <section className="sdk-section">
        <p className="sdk-label">Kalshi order book · YES side</p>
        {target.loading ? <p className="sdk-note">Reading the book…</p> : null}
        {target.error ? <div className="sdk-warn" role="alert"><TriangleAlert size={13} aria-hidden/> {target.error}</div> : null}
        {target.book ? <DepthChart book={target.book} side="yes" stake={stake}/> : null}
        <p className="sdk-note">Read-only. Kalshi&apos;s books list bids on both sides; a YES ask is a NO bid at 100¢ minus its price.</p>
      </section> : null}
    </div>
  </aside>
}
