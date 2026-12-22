import { ChevronRight, Plus, Radio } from 'lucide-react'
import type { FairRow } from '@/lib/sports-desk/fair/board'
import { liveCounts, type LiveLineWatch, type LiveSignal, type LiveWatch } from '@/lib/sports-desk/fair/live-watch'
import { PRO_LEAGUES, SPORT_GROUPS, type ProLeague, type SportGroup } from '@/lib/sports-desk/fair/leagues'
import type { Shown } from './display'
import { InfoTip } from './Popover'
import { chance, payout, price } from './ui'

interface Props {
  watches: LiveWatch[]
  off: Set<string>
  onSport: (sport: SportGroup, on: boolean) => void
  onlySignals: boolean
  onOnlySignals: (value: boolean) => void
  loaded: Set<string>
  loading: Set<string>
  onLoad: (league: ProLeague) => void
  inSlip: Set<string>
  onAdd: (row: FairRow) => void
  onOpen: (cardId: string) => void
  shown: Shown
}

const number = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : value.toFixed(1)
const signed = (value: number | null) => value === null || !Number.isFinite(value) ? '—' : `${value > 0 ? '+' : value < 0 ? '−' : ''}${Math.abs(value).toFixed(1)}`

/** Points between two chances, coloured by direction: "▲12" when the later one is higher. */
function Move({ from, to }: { from: number | null; to: number | null }) {
  if (from === null || to === null) return null
  const move = Math.round((to - from) * 100)
  if (Math.abs(move) < 2) return null
  return <small className={move > 0 ? 'kpa-up' : 'kpa-down'}>{move > 0 ? '▲' : '▼'}{Math.abs(move)}</small>
}

function LineRow({ label, line, format, home }: { label: string; line: LiveLineWatch; format: (value: number | null) => string; home?: string }) {
  const far = line.drift !== null && Math.abs(line.drift) >= 0.5
  return <tr className={far ? 'is-flag' : undefined} title={far ? "Kalshi's live line sits far from the pre-match projection" : undefined}>
    <td className="is-left kpa-cell-clip">{label}{home ? <small className="kpa-faint"> ({home})</small> : null}</td>
    <td>{format(line.pre)}</td>
    <td>{format(line.kalshiPre)}</td>
    <td><b>{format(line.kalshiNow)}</b></td>
    <td>{format(line.live)}</td>
  </tr>
}

function SignalItem({ signal, inSlip, onAdd, shown }: { signal: LiveSignal; inSlip: Set<string>; onAdd: (row: FairRow) => void; shown: Shown }) {
  const { row } = signal
  const added = inSlip.has(row.id)
  return <li className={`kpa-live-signal is-${signal.grade}`}>
    <div className="kpa-live-signal-head">
      <span className={`kpa-tag${signal.grade === 'strong' ? ' is-dog' : ' is-soft'}`}>{signal.grade === 'strong' ? 'Potential' : 'Lean'}</span>
      <b className="kpa-live-signal-title" title={signal.headline}>{signal.headline}</b>
      <InfoTip title={signal.headline} points={signal.reasons} label="Why this is flagged"/>
      <button type="button" className={`kpa-btn kpa-mini kpa-live-add${added ? ' is-added' : ''}`} disabled={added} onClick={() => onAdd(row)} aria-label={`${added ? 'In slip' : 'Add to slip'}: ${row.market} at ${price(row.ask)}`}>
        {added ? 'In slip' : <><Plus size={13} aria-hidden/> {price(row.ask)}</>}
      </button>
    </div>
    <small className="kpa-live-signal-line" title={`${row.market} · Kalshi ${price(row.ask)} · pays ${payout(row.ask)} · live model ${chance(row.modelP)}`}>
      {row.market} · Kalshi {price(row.ask)}{signal.pricePre !== null ? ` (was ${price(signal.pricePre)})` : ''} · pays {payout(row.ask)} · live model {chance(row.modelP)}{row.preModelP !== null && row.preModelP !== undefined ? ` · pre-match ${chance(row.preModelP)}` : ''}
    </small>
    {shown('reasons') ? <ul className="kpa-live-reasons">{signal.reasons.slice(1, 3).map(reason => <li key={reason} title={reason}>{reason}</li>)}</ul> : null}
  </li>
}

function WatchCard({ watch, inSlip, onAdd, onOpen, shown }: { watch: LiveWatch; inSlip: Set<string>; onAdd: (row: FairRow) => void; onOpen: (cardId: string) => void; shown: Shown }) {
  const { card } = watch
  const homeShort = card.sides[card.sides.length - 1]?.short
  const hasLines = (shown('total') && watch.total) || (shown('margin') && watch.margin && (watch.margin.kalshiNow !== null || watch.margin.pre !== null))
  return <article className={`kpa-card kpa-live-card${watch.signals.some(signal => signal.grade === 'strong') ? ' is-suggested' : ''}`}>
    <div className="kpa-card-head">
      <span className="kpa-league">{card.leagueLabel}</span>
      <span className="kpa-livepill"><i aria-hidden/><span title={card.detail || 'Live'}>{card.detail || 'Live'}</span></span>
      {watch.remaining !== null ? <span className="kpa-when">{Math.round(watch.remaining * 100)}% left</span> : null}
    </div>
    <button type="button" className="kpa-card-title" onClick={() => onOpen(card.id)} title={card.title}>
      <span>{card.title}</span>
      <small>{card.sides.filter(side => side.score !== null).map(side => `${side.short} ${side.score}`).join(' · ') || card.subtitle}</small>
      <ChevronRight size={16} aria-hidden/>
    </button>
    {shown('winner') || hasLines ? <div className="kpa-table-wrap kpa-live-table">
      <table className="kpa-table is-compact">
        <thead><tr>
          <th className="is-left">{' '}</th>
          <th title="The analyzer's projection before the start, from recent form, injuries, rest and weather">Pre-match model</th>
          <th title="Kalshi's price 24 hours ago, before the start">Kalshi before</th>
          <th title="Kalshi's current midpoint, or for a line the final number its markets imply">Kalshi now</th>
          <th title="The analyzer's model now: the time left simulated from the current score">Live model</th>
        </tr></thead>
        <tbody>
          {shown('winner') ? watch.sides.map(side => {
            const gap = side.liveModel !== null && side.kalshiNow !== null ? side.liveModel - side.kalshiNow : null
            return <tr key={side.key} className={gap !== null && gap >= 0.05 ? 'is-dog' : undefined}>
              <td className="is-left kpa-cell-clip" title={side.name}>{side.key === 'draw' ? 'Draw' : side.short} win{side.underdog ? <> <span className="kpa-tag is-dog">underdog</span></> : null}</td>
              <td>{chance(side.preModel)}</td>
              <td>{chance(side.kalshiPre)}</td>
              <td><b>{chance(side.kalshiNow)}</b> <Move from={side.kalshiPre} to={side.kalshiNow}/></td>
              <td>{chance(side.liveModel)}</td>
            </tr>
          }) : null}
          {shown('total') && watch.total ? <LineRow label="Final total" line={watch.total} format={number}/> : null}
          {shown('margin') && watch.margin && (watch.margin.kalshiNow !== null || watch.margin.pre !== null) ? <LineRow label="Final margin" home={homeShort} line={watch.margin} format={signed}/> : null}
        </tbody>
      </table>
    </div> : null}
    {shown('pace') && watch.total && watch.total.pace !== null ? <p className="kpa-note kpa-live-pace" title="Points so far divided by the share of regulation played">
      {watch.total.current} scored so far · on pace for {number(watch.total.pace)}{watch.total.pre !== null ? ` · pre-match projection ${number(watch.total.pre)}` : ''}
    </p> : null}
    {shown('signals') ? watch.signals.length
      ? <ul className="kpa-live-signals">{watch.signals.map(signal => <SignalItem key={signal.row.id} signal={signal} inSlip={inSlip} onAdd={onAdd} shown={shown}/>)}</ul>
      : <p className="kpa-note">No live price is 4 or more points below the model right now.</p> : null}
  </article>
}

/**
 * Live odds: every matchup in play in the switched-on sports, comparing what the research projected before the start with Kalshi's price then
 * and now, and the live model, with the live prices that look mispriced.
 */
export function LivePanel({ watches, off, onSport, onlySignals, onOnlySignals, loaded, loading, onLoad, inSlip, onAdd, onOpen, shown }: Props) {
  const counts = liveCounts(watches)
  const visible = watches.filter(watch => !off.has(watch.card.group) && (!onlySignals || watch.signals.length))
  const unloaded = PRO_LEAGUES.filter(league => !off.has(league.group) && !loaded.has(league.key))
  return <div className="kpa-live-panel">
    {shown('intro') ? <p className="kpa-note">
      Matchups in play, side by side: the analyzer’s projection before the start (recent form, injuries, rest, weather), Kalshi’s price before the start and now, and the live model (the time left simulated from the current score). For totals and margins, Kalshi’s column is the final number its over/under and spread markets imply. <b>Potential</b> means the live model is at least 7 points above Kalshi’s ask and the pre-match research agreed; <b>Lean</b> means at least 4 points from the live model alone. Paper only.
    </p> : null}
    <div className="kpa-live-sports" role="group" aria-label="Sports shown">
      {SPORT_GROUPS.map(sport => {
        const on = !off.has(sport)
        const count = counts[sport]
        return <button key={sport} type="button" className="kpa-live-sport" aria-pressed={on} onClick={() => onSport(sport, !on)} title={on ? `Hide ${sport}` : `Show ${sport}`}>
          <span className="kpa-live-switch" aria-hidden/>{sport}<small>{count ? `${count.live} live` : '0 live'}</small>
        </button>
      })}
      <label className="kpa-live-only"><input type="checkbox" checked={onlySignals} onChange={event => onOnlySignals(event.target.checked)}/> Only with opportunities</label>
    </div>
    {unloaded.length ? <div className="kpa-live-load">
      <small className="kpa-faint">Not loaded yet:</small>
      {unloaded.map(league => <button key={league.key} type="button" className="kpa-btn kpa-mini" disabled={loading.has(league.key)} onClick={() => onLoad(league)} title={`Load ${league.label}`}>{loading.has(league.key) ? 'Loading…' : league.short}</button>)}
    </div> : null}
    {!visible.length ? <p className="kpa-empty"><Radio size={15} aria-hidden/> {watches.length && onlySignals ? 'No live matchup in the sports shown has an opportunity right now.' : 'Nothing is in play in the sports shown right now. Live matchups appear here as they start.'}</p> : null}
    <div className="kpa-grid">{visible.map(watch => <WatchCard key={watch.card.id} watch={watch} inSlip={inSlip} onAdd={onAdd} onOpen={onOpen} shown={shown}/>)}</div>
  </div>
}
