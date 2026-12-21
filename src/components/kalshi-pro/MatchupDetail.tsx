import { useEffect, useMemo, useRef, useState } from 'react'
import { ExternalLink, Plus, Star, X } from 'lucide-react'
import { fetchBook, fetchHistory, fetchRules, type HistoryRange } from '@/lib/sports-desk/fair/client'
import type { EventCard } from '@/lib/sports-desk/fair/events'
import type { OrderBook } from '@/lib/sports-desk/types'
import { TradeButton, type CardActions } from './MatchupCard'
import { PriceChart, type ChartSeries } from './PriceChart'
import { InfoTip } from './ViewSettings'
import { chance, flagPoints, flagText, implied, payout, payoutAfterFee, points, price, sideColor, suggestionPoints, volume, when } from './ui'

const RANGES: { id: HistoryRange; label: string }[] = [{ id: '6h', label: '6H' }, { id: '1d', label: '1D' }, { id: '1w', label: '1W' }, { id: '1m', label: '1M' }, { id: 'all', label: 'ALL' }]

type Rules = Awaited<ReturnType<typeof fetchRules>>

function Scoreboard({ card }: { card: EventCard }) {
  const live = card.live
  if (card.state === 'pre' && !live?.homeForm.length) return null
  if (card.tennis || card.group === 'Tennis') {
    const sets = card.tennis?.sets.length ? card.tennis.sets : []
    if (!sets.length) return null
    const points = card.tennis?.live?.points
    return <section className="kpa-board" aria-label="Score">
      <table>
        <tbody>
          {card.sides.map((side, index) => <tr key={side.key}>
            <th scope="row">{side.name}</th>
            {sets.map((set, setIndex) => <td key={setIndex}>{set[index as 0 | 1]}</td>)}
            {points ? <td className="kpa-board-points">{points[index as 0 | 1]}</td> : null}
          </tr>)}
        </tbody>
      </table>
      <p>{card.detail}{live?.delayed ? ' · Kalshi marks this feed as delayed' : ''}</p>
    </section>
  }
  const away = card.sides[0]
  const home = card.sides[card.sides.length - 1]
  return <section className="kpa-board" aria-label="Score">
    {card.state !== 'pre' ? <div className="kpa-board-score">
      <span><small>{away.short}</small><b>{away.score ?? '—'}</b>{live?.possession === 'away' ? <i aria-label="Possession">●</i> : null}</span>
      <em>{card.detail || 'Live'}</em>
      <span><small>{home.short}</small><b>{home.score ?? '—'}</b>{live?.possession === 'home' ? <i aria-label="Possession">●</i> : null}</span>
    </div> : null}
    {live?.lastPlay && card.state === 'in' ? <p>Last play: {live.lastPlay}</p> : null}
    {live?.awayForm.length || live?.homeForm.length ? <p className="kpa-form">Last 5 · {away.short} <span>{live.awayForm.join(' ')}</span> · {home.short} <span>{live.homeForm.join(' ')}</span></p> : null}
  </section>
}

function Book({ ticker, name }: { ticker: string; name: string }) {
  const [book, setBook] = useState<OrderBook | null>(null)
  const [error, setError] = useState<string | null>(null)
  useEffect(() => {
    let alive = true
    const read = () => fetchBook(ticker).then(reply => { if (alive) { setBook(reply.book); setError(null) } }).catch(problem => { if (alive) setError(problem instanceof Error ? problem.message : 'The order book could not be read.') })
    void read()
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void read() }, 20_000)
    return () => { alive = false; window.clearInterval(timer) }
  }, [ticker])
  if (error) return <p className="kpa-note kpa-down">{error}</p>
  if (!book) return <p className="kpa-note">Reading the order book…</p>
  const levels = (list: OrderBook['yes']) => [...list].sort((a, b) => b.price - a.price).slice(0, 8)
  const yes = levels(book.yes)
  const no = levels(book.no)
  const max = Math.max(1, ...yes.map(level => level.size), ...no.map(level => level.size))
  const side = (list: typeof yes, label: string, kind: 'yes' | 'no') => <div className={`kpa-book-side is-${kind}`}>
    <p>{label}</p>
    {list.length ? list.map(level => <div key={level.price} className="kpa-book-row"><span style={{ width: `${Math.round(level.size / max * 100)}%` }} aria-hidden/><b>{price(level.price)}</b><small>{Math.round(level.size).toLocaleString()}</small></div>) : <small className="kpa-faint">No resting bids</small>}
  </div>
  return <div className="kpa-book" aria-label={`Order book for ${name}`}>
    {side(yes, `Yes bids · ${name}`, 'yes')}
    {side(no, `No bids · ${name}`, 'no')}
    <p className="kpa-note">A Yes bid at 40¢ is a No offer at 60¢. Sizes are contracts. Refreshed every 20 seconds.</p>
  </div>
}

/** One matchup in full, the way Kalshi's market page lays it out: score, chance chart, outcomes, other lines, order book, research and rules. */
export function MatchupDetail({ card, now, actions, onClose }: { card: EventCard; now: number; actions: CardActions; onClose: () => void }) {
  const [range, setRange] = useState<HistoryRange>(card.state === 'in' ? '6h' : '1d')
  const [history, setHistory] = useState<Record<string, [number, number, number][]> | null>(null)
  const [historyError, setHistoryError] = useState<string | null>(null)
  const [bookSide, setBookSide] = useState(0)
  const [rules, setRules] = useState<Rules | null>(null)
  const close = useRef<HTMLButtonElement>(null)
  const tickers = useMemo(() => card.sides.map(side => side.ticker).filter((ticker): ticker is string => Boolean(ticker)), [card.sides])
  const tickerKey = tickers.join(',')
  useEffect(() => { close.current?.focus() }, [card.id])
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => { if (event.key === 'Escape') onClose() }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [onClose])
  useEffect(() => {
    if (!tickerKey) return
    let alive = true
    setHistory(null)
    const read = () => fetchHistory(tickerKey.split(','), range).then(reply => { if (alive) { setHistory(reply.series); setHistoryError(null) } }).catch(problem => { if (alive) setHistoryError(problem instanceof Error ? problem.message : 'Price history is unavailable right now.') })
    void read()
    const timer = range === '6h' || range === '1d' ? window.setInterval(() => { if (document.visibilityState === 'visible') void read() }, 30_000) : undefined
    return () => { alive = false; if (timer) window.clearInterval(timer) }
  }, [tickerKey, range])
  useEffect(() => {
    const first = tickerKey.split(',')[0]
    if (!first) return
    let alive = true
    fetchRules(first).then(reply => { if (alive) setRules(reply) }).catch(() => undefined)
    return () => { alive = false }
  }, [tickerKey])
  const series: ChartSeries[] = card.sides.flatMap((side, index) => side.ticker ? [{ key: side.key, name: side.short, color: sideColor(card, index), points: (history?.[side.ticker] ?? []).map(point => [point[0], point[1]] as [number, number]), model: card.priced ? side.model : null }] : [])
  const flags = card.sides.flatMap(side => [side.yes, side.no]).flatMap(row => row ? [actions.flags.get(row.id)].filter(flag => flag?.is_underestimated) : []).map(flag => flag!)
  const bookTicker = card.sides[bookSide]?.ticker ?? tickers[0]
  const research = card.research
  return <div className="kpa-detail-shade" onClick={event => { if (event.target === event.currentTarget) onClose() }}>
    <aside className="kpa-detail" role="dialog" aria-modal="true" aria-label={card.title}>
      <header className="kpa-detail-head">
        <div>
          <p><span className="kpa-league">{card.leagueLabel}</span> {card.state === 'in' ? <span className="kpa-livepill"><i aria-hidden/>LIVE</span> : <span className="kpa-when">{when(card, now)}{card.startsAt ? ` · ${new Date(card.startsAt).toLocaleDateString([], { weekday: 'short', month: 'short', day: 'numeric' })}` : ''}</span>}</p>
          <h2>{card.title}</h2>
          {card.subtitle ? <small>{card.subtitle}</small> : null}
        </div>
        <button ref={close} type="button" className="kpa-icon-btn" onClick={onClose} aria-label="Close"><X size={18} aria-hidden/></button>
      </header>
      <Scoreboard card={card}/>
      <section className="kpa-detail-chart">
        <div className="kpa-legend">
          {series.map(item => <span key={item.key}><i style={{ background: item.color }} aria-hidden/>{item.name} <b>{chance(card.sides.find(side => side.key === item.key)?.chance)}</b>{item.model !== null ? <small> model {chance(item.model)}</small> : null}</span>)}
          <span className="kpa-spacer"/>
          <div className="kpa-seg" role="group" aria-label="Chart range">
            {RANGES.map(item => <button key={item.id} type="button" aria-pressed={range === item.id} onClick={() => setRange(item.id)}>{item.label}</button>)}
          </div>
        </div>
        <PriceChart series={series} emptyText={historyError ?? (history ? 'Kalshi has no trades in this range yet.' : 'Reading Kalshi’s price history…')}/>
        {card.priced ? <p className="kpa-note">Solid lines: Kalshi’s chance (last trade, or the bid–ask midpoint). Dashed: the analyzer’s model for the same outcome.</p> : null}
      </section>
      <section>
        <h3>Outcomes</h3>
        <div className="kpa-table-wrap">
          <table className="kpa-table">
            <thead><tr><th className="is-left">Outcome</th><th>Chance</th><th>Bid</th><th>Ask</th><th>Last</th><th>24h</th><th>Model</th><th>Edge</th><th className="is-left">Trade</th></tr></thead>
            <tbody>
              {card.sides.map((side, index) => <tr key={side.key}>
                <td className="is-left"><i className="kpa-dot" style={{ background: sideColor(card, index) }} aria-hidden/> {side.name}</td>
                <td><b>{chance(side.chance)}</b></td><td>{price(side.bid)}</td><td>{price(side.ask)}</td><td>{price(side.last)}</td>
                <td className={side.move === null ? '' : side.move >= 0 ? 'kpa-up' : 'kpa-down'}>{side.move === null ? '—' : `${side.move >= 0 ? '+' : '−'}${Math.round(Math.abs(side.move) * 100)}¢`}</td>
                <td>{card.priced ? chance(side.model) : '—'}</td>
                <td className={side.yes ? (side.yes.edge >= 0 ? 'kpa-up' : 'kpa-down') : ''}>{side.yes ? points(side.yes.edge) : '—'}</td>
                <td className="is-left kpa-out-trade"><TradeButton row={side.yes} side="yes" fallback={side.ask} actions={actions} label={side.name}/><TradeButton row={side.no} side="no" fallback={side.bid !== null ? 1 - side.bid : null} actions={actions} label={side.name}/></td>
              </tr>)}
            </tbody>
          </table>
        </div>
        <dl className="kpa-stats">
          <div><dt>Volume</dt><dd>{volume(card.volume)}</dd></div>
          <div><dt>24h volume</dt><dd>{volume(card.volume24h)}</dd></div>
          <div><dt>Open interest</dt><dd>{volume(card.openInterest)}</dd></div>
          {card.eventTicker ? <div><dt>Kalshi event</dt><dd className="kpa-mono">{card.eventTicker}</dd></div> : null}
        </dl>
      </section>
      {card.suggestion ? <section className="kpa-detail-suggest">
        <h3><Star size={14} aria-hidden/> Suggested{card.suggestion.grade ? ` · grade ${card.suggestion.grade}` : ''}<InfoTip prefix="kpa" title="Why it is suggested" points={suggestionPoints(card)}/></h3>
        <p><strong>{card.suggestion.headline}</strong></p>
        <ul>{card.suggestion.reasons.map(reason => <li key={reason}>{reason}</li>)}</ul>
        <button type="button" className="kpa-btn is-accent" disabled={actions.inSlip.has(card.suggestion.row.id)} onClick={() => actions.onAdd(card.suggestion!.row)}><Plus size={13} aria-hidden/> Add {card.suggestion.row.market} at {price(card.suggestion.row.ask)} · {payout(card.suggestion.row.ask)}</button>
      </section> : null}
      {flags.length ? <section className="kpa-detail-flags">
        <h3>Underestimated odds (+EV)</h3>
        {flags.map(flag => <article key={flag.id} className="kpa-flag">
          <p><strong>{flag.market}</strong> <span className="kpa-flag-ask">{price(flag.ask)}</span><InfoTip prefix="kpa" title="Key points behind this estimate" points={flagPoints(flag, card)}/></p>
          <p className="kpa-note">{flagText(flag)}</p>
          <dl className="kpa-stats">
            <div><dt>Kalshi odds</dt><dd>{payout(flag.ask)} <small className="kpa-faint">{payoutAfterFee(flag.ask)} after fee</small></dd></div>
            <div><dt>Kalshi %</dt><dd>{implied(flag.ask)}</dd></div>
            <div><dt>Est. true</dt><dd>{chance(flag.estimated_true_prob)}</dd></div>
            <div><dt>EV per $1</dt><dd className="kpa-up">{(flag.ev_per_dollar * 100).toFixed(1)}%</dd></div>
            <div><dt>¼ Kelly</dt><dd>{(flag.kelly_fraction * 100).toFixed(1)}%</dd></div>
            <div><dt>APY</dt><dd>{flag.apy === null ? '—' : `${Math.round(flag.apy * 100).toLocaleString()}%`}</dd></div>
            <div><dt>Spread</dt><dd>{flag.spread === null ? '—' : price(flag.spread)}</dd></div>
          </dl>
          <ul className="kpa-sources">{flag.benchmarks.map(reading => <li key={reading.source}>{reading.url ? <a href={reading.url} target="_blank" rel="noreferrer">{reading.source} <ExternalLink size={11} aria-hidden/></a> : reading.source}: {chance(reading.prob)} · {reading.detail}</li>)}</ul>
        </article>)}
      </section> : null}
      {card.markets.length ? <section>
        <h3>Spreads, totals and games</h3>
        <div className="kpa-table-wrap">
          <table className="kpa-table is-compact">
            <thead><tr><th className="is-left">Market</th><th>Ask</th><th>Odds</th><th>Bid</th><th>Model</th><th>Edge</th><th>EV</th><th/></tr></thead>
            <tbody>
              {[...card.markets].sort((a, b) => a.market.localeCompare(b.market, undefined, { numeric: true })).map(row => <tr key={row.id} className={actions.flags.get(row.id)?.is_underestimated ? 'is-flag' : undefined}>
                <td className="is-left">{row.market}</td><td><b>{price(row.ask)}</b></td><td>{payout(row.ask)}</td><td>{price(row.bid)}</td><td>{chance(row.modelP)}</td>
                <td className={row.edge >= 0 ? 'kpa-up' : 'kpa-down'}>{points(row.edge)}</td><td className={row.ev >= 0 ? 'kpa-up' : 'kpa-down'}>{(row.ev * 100).toFixed(1)}%</td>
                <td><button type="button" className="kpa-btn kpa-mini" disabled={actions.inSlip.has(row.id)} onClick={() => actions.onAdd(row)} aria-label={`Add ${row.market}`}><Plus size={11} aria-hidden/></button></td>
              </tr>)}
            </tbody>
          </table>
        </div>
      </section> : null}
      {bookTicker ? <section>
        <h3>Order book</h3>
        <div className="kpa-seg" role="group" aria-label="Order book outcome">
          {card.sides.map((side, index) => side.ticker ? <button key={side.key} type="button" aria-pressed={(card.sides[bookSide]?.ticker ?? tickers[0]) === side.ticker} onClick={() => setBookSide(index)}>{side.short}</button> : null)}
        </div>
        <Book ticker={bookTicker} name={card.sides.find(side => side.ticker === bookTicker)?.name ?? bookTicker}/>
      </section> : null}
      {research ? <section>
        <h3>Tennis research</h3>
        <p className="kpa-note">Research fair for {card.sides[0].name}: <b>{chance(research.fair)}</b> ± {Math.round(research.sigma * 100)} pts · Kalshi margin-free {chance(research.market.devig)} · verdict {research.verdict}</p>
        <div className="kpa-table-wrap">
          <table className="kpa-table is-compact">
            <thead><tr><th className="is-left">Model</th><th>{card.sides[0].short}</th><th>Weight</th><th className="is-left">Why</th></tr></thead>
            <tbody>{research.signals.map(signal => <tr key={signal.key}><td className="is-left">{signal.label}</td><td>{chance(signal.pA)}</td><td>{signal.weight.toFixed(2)}</td><td className="is-left kpa-dim">{signal.note}</td></tr>)}</tbody>
          </table>
        </div>
        {research.flags.length ? <ul className="kpa-flags">{research.flags.map(flag => <li key={flag}>{flag}</li>)}</ul> : null}
      </section> : null}
      {card.fair ? <section>
        <h3>Projection</h3>
        <p className="kpa-note">{card.fair.away.abbr} {card.fair.projAway.toFixed(1)} – {card.fair.home.abbr} {card.fair.projHome.toFixed(1)} · total {card.fair.projTotal.toFixed(1)} ± {card.fair.totalSd.toFixed(1)}{card.fair.stackHome !== null ? ` · trained model ${chance(card.fair.stackHome)} ${card.fair.home.abbr}, simulation ${chance(card.fair.simHome)}` : ''}</p>
        {card.fair.factors.length ? <ul className="kpa-flags">{card.fair.factors.map(factor => <li key={factor}>{factor}</li>)}</ul> : null}
      </section> : null}
      {rules ? <section className="kpa-rules">
        <h3>Rules</h3>
        <p>{rules.rules}</p>
        {rules.rulesMore ? <details><summary>More</summary><p>{rules.rulesMore}</p></details> : null}
        <p className="kpa-note">{rules.earlyClose}{rules.expires ? ` Expected to settle ${new Date(rules.expires).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}.` : ''}</p>
      </section> : null}
      <p className="kpa-note">Paper only: this page reads Kalshi and never places, changes or cancels an order.</p>
    </aside>
  </div>
}
