import type { ReactNode } from 'react'
import { ExternalLink, Plus } from 'lucide-react'
import { SCAN_RULES, type ScanFlag } from '@/lib/sports-desk/fair/benchmarks'
import type { FairRow } from '@/lib/sports-desk/fair/board'
import type { EventCard } from '@/lib/sports-desk/fair/events'
import type { Shown, UnderView } from './display'
import { InfoTip } from './Popover'
import { chance, flagText, payout, price, sideChance } from './ui'

const apyText = (apy: number | null) => apy === null ? '—' : `${Math.round(apy * 100).toLocaleString()}%`
const money = (value: number) => `${value >= 0 ? '+' : '−'}$${Math.abs(value).toFixed(2)}`

function endsText(expires: number | null, now: number) {
  if (!expires || !Number.isFinite(expires)) return '—'
  const hours = (expires - now) / 3_600_000
  if (hours <= 0) return 'Soon'
  if (hours < 24) return `${Math.max(1, Math.round(hours))} h`
  return `${Math.round(hours / 24)} day${Math.round(hours / 24) === 1 ? '' : 's'}`
}

/** The key points behind one flag's estimate, in plain words, for its (i) button. */
function keyPoints(flag: ScanFlag, card: EventCard | undefined, row: FairRow | undefined): ReactNode[] {
  const side = flag.side === 'yes' ? 'Yes' : 'No'
  const points: ReactNode[] = [
    <>Our estimate is <b>{chance(flag.estimated_true_prob)}</b>, the average of {flag.benchmarks.length === 1 ? 'one reading' : `${flag.benchmarks.length} readings`}: {flag.benchmarks.map(reading => `${reading.source} ${chance(reading.prob)}`).join(', ')}.</>,
    ...flag.benchmarks.map(reading => <>{reading.source}: {reading.detail}</>),
    <>Kalshi sells {side} at <b>{price(flag.ask)}</b>, so the market gives it about <b>{chance(sideChance(flag.ask, flag.bid))}</b>. Each $1 spent pays <b>{payout(flag.ask)}</b> if it wins (after Kalshi’s fee).</>,
    <>The estimate is {(flag.edge * 100).toFixed(1)} points above the price (it must be more than {Math.round(SCAN_RULES.minEdge * 100)}), the gap between buy and sell prices is {flag.spread === null ? 'unknown' : price(flag.spread)} (at most {Math.round(SCAN_RULES.maxSpread * 100)}¢), and it still makes money on average after the fee.</>,
    <>If the estimate is right, every $1 spent returns {money(flag.ev_per_dollar)} on average; a careful stake (a quarter of the Kelly rule) is {(flag.kelly_fraction * 100).toFixed(1)}% of your bankroll.</>,
  ]
  for (const reason of card?.research?.flags ?? card?.suggestion?.reasons ?? []) points.push(reason)
  if (row?.projection) points.push(<>Model projection: {row.projection}</>)
  if (flag.bias === 'favourite') points.push('Heavy favourite (85¢ or more): small payout, and markets tend to price favourites fairly, so the edge is thin.')
  if (flag.bias === 'longshot') points.push('Longshot (15¢ or less): big payout but it loses most of the time; prediction markets often overprice longshots.')
  return points
}

/**
 * The Underestimated Odds (+EV) tab: every contract the last scan flagged, best EV first. Simple shows each one in plain words; Advanced shows
 * the full numbers. Each entry's Kalshi price wears the pulsing yellow outline and has an (i) with the key points behind the estimate.
 */
export function UnderestimatedPanel({ flags, rows, cards, inSlip, onAdd, onOpen, scannedAt, stale, shown, view, onView, now }: {
  flags: ScanFlag[]; rows: Map<string, FairRow>; cards: Map<string, EventCard>; inSlip: Set<string>; onAdd: (row: FairRow) => void; onOpen: (cardId: string) => void
  scannedAt: number | null; stale: boolean; shown: Shown; view: UnderView; onView: (view: UnderView) => void; now: number
}) {
  const flagged = flags.filter(flag => flag.is_underestimated).sort((a, b) => b.ev_per_dollar - a.ev_per_dollar)
  const simple = view === 'simple'
  return <div className="kpa-under">
    <div className="kpa-toolbar">
      <div className="kpa-seg" role="group" aria-label="How much detail">
        <button type="button" aria-pressed={simple} onClick={() => onView('simple')}>Simple</button>
        <button type="button" aria-pressed={!simple} onClick={() => onView('advanced')}>Advanced</button>
      </div>
      <span className="kpa-dim">{flagged.length} contract{flagged.length === 1 ? '' : 's'} flagged</span>
    </div>
    {shown('intro') ? <p className="kpa-note">
      {simple
        ? `These are contracts Kalshi sells for less than we think they are worth. "Kalshi's chance" is what the price implies; "Our estimate" is what our research says. Payout is what each $1 returns if it wins. Tap (i) to see why.`
        : <>A contract is flagged when its estimated true chance beats Kalshi’s executable ask by more than {Math.round(SCAN_RULES.minEdge * 100)} points, the bid–ask spread on that side is {Math.round(SCAN_RULES.maxSpread * 100)}¢ or less, and the EV is still positive after Kalshi’s fee.
        The estimate is the mean of the readings shown: the analyzer’s model (from ESPN results, injuries and rest), Polymarket’s moneyline where it lists the matchup, and for tennis the five-signal research. Matchups already in play are not scanned.</>}
      {stale && scannedAt ? ` Showing the scan saved ${new Date(scannedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}; prices may have moved since.` : ''}
    </p> : null}
    {!flagged.length ? <p className="kpa-empty">Nothing is underestimated right now. Press Refresh / Scan Odds to check again, or load more leagues from the sidebar.</p> : <ol className={`kpa-under-list${simple ? ' is-simple' : ''}`}>
      {flagged.map(flag => {
        const row = rows.get(flag.id)
        const card = cards.get(flag.cardId)
        const side = flag.side === 'yes' ? 'Yes' : 'No'
        const marketChance = sideChance(flag.ask, flag.bid)
        return <li key={flag.id} className="kpa-under-item">
          <div className="kpa-under-main">
            <span className="kpa-league">{flag.leagueLabel}</span>
            <button type="button" className="kpa-linkish kpa-under-event" onClick={() => onOpen(flag.cardId)} title={flag.event}>{flag.event}</button>
            <strong className="kpa-under-market" title={flag.market}>{flag.market}</strong>
            {shown('readings') && !simple ? <ul className="kpa-sources">{flag.benchmarks.map(reading => <li key={reading.source}>{reading.url ? <a href={reading.url} target="_blank" rel="noreferrer">{reading.source} <ExternalLink size={11} aria-hidden/></a> : reading.source} {chance(reading.prob)} <span className="kpa-faint">· {reading.detail}</span></li>)}</ul> : null}
            {shown('readings') && simple ? <p className="kpa-under-why">Based on {flag.benchmarks.map(reading => reading.source).join(' and ')}</p> : null}
            {shown('bias') && flag.bias ? <span className="kpa-tag is-dog kpa-under-bias">{flag.bias === 'favourite' ? 'Heavy favourite ≥85¢' : 'Longshot ≤15¢'}</span> : null}
          </div>
          <span className="kpa-under-ask is-underestimated" title={flagText(flag)}>
            <small>Buy {side}</small><b>{price(flag.ask)}</b>
            {shown('payout') ? <small className="kpa-under-payout" title="What each $1 returns if it wins, after Kalshi's fee">pays <b>{payout(flag.ask)}</b></small> : null}
          </span>
          {shown('chances') ? <dl className="kpa-under-chances">
            <div><dt>Kalshi’s chance</dt><dd>{chance(marketChance)}</dd></div>
            <div><dt>Our estimate</dt><dd className="kpa-up">{chance(flag.estimated_true_prob)}</dd></div>
            {!simple ? <div><dt>Model</dt><dd>{chance(flag.model_prob)}</dd></div> : null}
          </dl> : null}
          {shown('stats') ? simple ? <dl className="kpa-under-stats is-simple">
            <div title="If the estimate is right: the average profit for each $1 spent"><dt>Avg. profit per $1</dt><dd className="kpa-up">{money(flag.ev_per_dollar)}</dd></div>
            <div title="A careful share of your bankroll to put on it (a quarter of the Kelly rule)"><dt>Suggested stake</dt><dd>{(flag.kelly_fraction * 100).toFixed(1)}% of bankroll</dd></div>
            <div title="When Kalshi expects to settle the contract"><dt>Settles in</dt><dd>{endsText(flag.expires, now)}</dd></div>
          </dl> : <dl className="kpa-under-stats">
            <div><dt>Edge</dt><dd className="kpa-up">+{(flag.edge * 100).toFixed(1)} pts</dd></div>
            <div><dt>EV / $1</dt><dd className="kpa-up">+{(flag.ev_per_dollar * 100).toFixed(1)}%</dd></div>
            <div><dt>EV / contract</dt><dd>${flag.ev_per_contract.toFixed(2)}</dd></div>
            <div><dt>¼ Kelly</dt><dd>{(flag.kelly_fraction * 100).toFixed(1)}%</dd></div>
            <div><dt>APY</dt><dd>{apyText(flag.apy)}</dd></div>
            <div><dt>Spread</dt><dd>{flag.spread === null ? '—' : price(flag.spread)}</dd></div>
          </dl> : null}
          <span className="kpa-under-act">
            <InfoTip title={`Why ${flag.market} looks underestimated`} points={keyPoints(flag, card, row)} label="Key points of the research estimate"/>
            <button type="button" className="kpa-btn is-accent kpa-under-add" disabled={!row || inSlip.has(flag.id)} onClick={() => row && onAdd(row)}><Plus size={13} aria-hidden/> {inSlip.has(flag.id) ? 'In slip' : row ? 'Add' : 'Moved'}</button>
          </span>
        </li>
      })}
    </ol>}
  </div>
}
