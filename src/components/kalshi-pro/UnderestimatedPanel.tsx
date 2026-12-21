import { ExternalLink, Plus } from 'lucide-react'
import { SCAN_RULES, type ScanFlag } from '@/lib/sports-desk/fair/benchmarks'
import type { FairRow } from '@/lib/sports-desk/fair/board'
import type { EventCard } from '@/lib/sports-desk/fair/events'
import { InfoTip } from './ViewSettings'
import { chance, flagPoints, flagText, implied, payout, payoutAfterFee, price } from './ui'
import type { UnderView } from './views'

const apyText = (apy: number | null) => apy === null ? '—' : `${Math.round(apy * 100).toLocaleString()}%`

/**
 * The Underestimated Odds (+EV) tab: every contract the last scan flagged, best EV first. Each entry's Kalshi ask wears the pulsing yellow
 * outline, with Kalshi's payout and implied chance, the estimated true chance, EV, quarter Kelly, APY to expiry and every reading behind it.
 * The (i) button lists the key points behind the estimate.
 */
export function UnderestimatedPanel({ flags, rows, cards, inSlip, onAdd, onOpen, scannedAt, stale, show }: { flags: ScanFlag[]; rows: Map<string, FairRow>; cards: Map<string, EventCard>; inSlip: Set<string>; onAdd: (row: FairRow) => void; onOpen: (cardId: string) => void; scannedAt: number | null; stale: boolean; show: Record<UnderView, boolean> }) {
  const flagged = flags.filter(flag => flag.is_underestimated).sort((a, b) => b.ev_per_dollar - a.ev_per_dollar)
  return <div className="kpa-under">
    {show.about ? <p className="kpa-note">
      A contract is flagged when its estimated true chance beats Kalshi’s executable ask by more than {Math.round(SCAN_RULES.minEdge * 100)} points, the bid–ask spread on that side is {Math.round(SCAN_RULES.maxSpread * 100)}¢ or less, and the EV is still positive after Kalshi’s fee.
      The estimate is the mean of the readings shown: the analyzer’s model (from ESPN results, injuries and rest), Polymarket’s moneyline where it lists the matchup, and for tennis the five-signal research. Matchups already in play are not scanned.
      Kalshi’s odds are its payout per dollar: a 96¢ contract pays 1.04x. Press (i) on any entry for the key points behind its estimate.
    </p> : null}
    {stale && scannedAt ? <p className="kpa-note">Showing the scan saved {new Date(scannedAt).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}; prices may have moved since.</p> : null}
    {!flagged.length ? <p className="kpa-empty">Nothing is underestimated right now. Press Refresh / Scan Odds to check again, or load more leagues from the sidebar.</p> : <ol className="kpa-under-list">
      {flagged.map(flag => {
        const row = rows.get(flag.id)
        const card = cards.get(flag.cardId) ?? null
        return <li key={flag.id} className="kpa-under-item">
          <div className="kpa-under-main">
            <p><span className="kpa-league">{flag.leagueLabel}</span> <button type="button" className="kpa-linkish" onClick={() => onOpen(flag.cardId)} title={flag.event}>{flag.event}</button></p>
            <strong title={flag.market}>{flag.market}<InfoTip prefix="kpa" title="Key points behind this estimate" points={flagPoints(flag, card)}/></strong>
            {show.readings ? <ul className="kpa-sources">{flag.benchmarks.map(reading => <li key={reading.source} title={reading.detail}>{reading.url ? <a href={reading.url} target="_blank" rel="noreferrer">{reading.source} <ExternalLink size={11} aria-hidden/></a> : reading.source} {chance(reading.prob)} <span className="kpa-faint">· {reading.detail}</span></li>)}</ul> : null}
          </div>
          <span className="kpa-under-ask is-underestimated" title={flagText(flag)}>
            <small>{flag.side === 'yes' ? 'Yes' : 'No'} ask</small><b>{price(flag.ask)}</b>
            <small className="kpa-ev-badge">Est. {chance(flag.estimated_true_prob)}</small>
          </span>
          {show.odds ? <dl className="kpa-under-odds" aria-label="Kalshi odds">
            <div><dt>Kalshi odds</dt><dd title={`${payoutAfterFee(flag.ask)} after Kalshi's fee`}>{payout(flag.ask)}</dd></div>
            <div><dt>After fee</dt><dd>{payoutAfterFee(flag.ask)}</dd></div>
            <div><dt>Kalshi %</dt><dd>{implied(flag.ask)}</dd></div>
            <div><dt>Est. true %</dt><dd className="kpa-up">{chance(flag.estimated_true_prob)}</dd></div>
          </dl> : null}
          {show.stats || show.apy ? <dl className="kpa-under-stats">
            {show.stats ? <>
              <div><dt>Edge</dt><dd className="kpa-up">+{(flag.edge * 100).toFixed(1)} pts</dd></div>
              <div><dt>EV / $1</dt><dd className="kpa-up">+{(flag.ev_per_dollar * 100).toFixed(1)}%</dd></div>
              <div><dt>EV / contract</dt><dd>${flag.ev_per_contract.toFixed(2)}</dd></div>
              <div><dt>¼ Kelly</dt><dd>{(flag.kelly_fraction * 100).toFixed(1)}%</dd></div>
              <div><dt>Spread</dt><dd>{flag.spread === null ? '—' : price(flag.spread)}</dd></div>
            </> : null}
            {show.apy ? <>
              <div><dt>APY</dt><dd>{apyText(flag.apy)}</dd></div>
              <div><dt>Bias</dt><dd>{flag.bias === 'favourite' ? 'Fav ≥85¢' : flag.bias === 'longshot' ? 'Long ≤15¢' : '—'}</dd></div>
            </> : null}
          </dl> : null}
          <button type="button" className="kpa-btn is-accent kpa-under-add" disabled={!row || inSlip.has(flag.id)} onClick={() => row && onAdd(row)}><Plus size={13} aria-hidden/> {inSlip.has(flag.id) ? 'In slip' : row ? 'Add' : 'Moved'}</button>
        </li>
      })}
    </ol>}
  </div>
}
