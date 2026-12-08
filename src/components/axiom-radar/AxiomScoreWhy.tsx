import type { RadarToken } from '@/lib/axiom-radar-types'

const labels: Record<string, string> = {
  tradesPerK: 'Trades per $1K market cap (5m)', volume5mToMcap: '5m volume vs market cap', liquidityToMcap: 'Liquidity vs market cap', buyShare5m: 'Buy share (5m)',
  txPerMin: 'Trades per minute', viewers: 'Viewers', holdersPerMin: 'New holders per minute', mcapChange5m: 'Market cap change (5m)', calm: 'Not chasing a spike',
  buyVolumeShare: 'Buy volume share', insiders: 'Low insiders', fresh: 'Low fresh wallets', proTraders: 'Pro traders', socials: 'Socials',
  actionBuyers: 'Early buyers of past action coins buying now',
}

/** The Axiom Score's reasoning: the weighted average before cuts, each cut (falling price, tank, too little action) and the heaviest measures. */
export function AxiomScoreWhy({ token }: { token: RadarToken }) {
  const axiom = token.axiomScore
  if (!axiom) return null
  const parts = [...axiom.parts].sort((first, second) => second.weight - first.weight).slice(0, 8)
  return <section className="radar-drawer-section" aria-labelledby="radar-axiom-why-title">
    <h3 id="radar-axiom-why-title">Why it scores {axiom.score} <small>{axiom.raw !== undefined && axiom.raw !== axiom.score ? `${axiom.raw} before cuts` : 'no cuts'}</small></h3>
    {token.actionBuyers && token.actionBuyers.count > 0 && <p className="radar-momentum-risk"><b>{token.actionBuyers.count}</b> wallet{token.actionBuyers.count === 1 ? '' : 's'} that bought 2+ coins early before they reached 400 holders and 300 viewers bought this coin in the last 10 minutes.</p>}
    {axiom.caps && axiom.caps.length > 0 && <ul className="radar-pick-reasons radar-axiom-cuts">{axiom.caps.map(reason => <li key={reason}>{reason}</li>)}</ul>}
    <ul className="radar-momentum-points">
      {parts.map(part => <li key={part.measure}>
        <span className="radar-momentum-points-label">{labels[part.measure] ?? part.measure}<small>{part.value} · weight {part.weight}</small></span>
        <span className="radar-momentum-bar up" aria-hidden="true"><span style={{ width: `${part.scaled}%` }}/></span>
        <b className="tabular">{part.scaled}<small>/100</small></b>
      </li>)}
    </ul>
  </section>
}
