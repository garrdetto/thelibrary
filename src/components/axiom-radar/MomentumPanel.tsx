import { ShieldAlert, Zap } from 'lucide-react'
import type { RadarMomentumPoints, RadarToken } from '@/lib/axiom-radar-types'
import { CoinName } from './AxiomLink'
import { formatSigned, formatUsd } from './format'
import { useHotLane } from './hot-lane'
import { MomentumChartSvg } from './MomentumChart'
import { MomentumGradeBadge } from './MomentumBadge'

const regimeLabel = { EARLY_TRENCHES: 'Early trenches', BONDED_RUNNERS: 'Bonded runners' } as const
const value = (number: number | null | undefined, digits = 1, suffix = '') => number === null || number === undefined ? '—' : `${number.toFixed(digits)}${suffix}`

function PointsList({ items, sign }: { items: RadarMomentumPoints[]; sign: '+' | '−' }) {
  return <ul className="radar-momentum-points">
    {items.map(item => <li key={item.key}>
      <span className="radar-momentum-points-label">{item.label}<small>{item.note}</small></span>
      <span className={`radar-momentum-bar ${sign === '+' ? 'up' : 'down'}`} aria-hidden="true"><span style={{ width: `${Math.min(100, item.points / item.max * 100)}%` }}/></span>
      <b className="tabular">{sign}{item.points.toFixed(1)}<small>/{item.max}</small></b>
    </li>)}
  </ul>
}

/** The momentum engine's reading for one coin: score and grade, the telemetry line, both breakdowns and the rug-risk summary. */
export function MomentumPanel({ token }: { token: RadarToken }) {
  const lane = useHotLane()
  const momentum = (lane.connected ? lane.coins[token.mint]?.momentum : null) ?? token.momentum ?? null
  if (!momentum) return <section className="radar-drawer-section"><h3>Momentum</h3><p className="radar-muted">The momentum engine has not read this coin yet; it needs Axiom Pulse rows for it.</p></section>
  return <section className="radar-drawer-section radar-momentum" aria-labelledby="radar-momentum-title">
    <h3 id="radar-momentum-title">Momentum {momentum.score} <small>{momentum.regime ? regimeLabel[momentum.regime] : 'outside both regimes'} · +{momentum.positiveTotal} − {momentum.penaltyTotal}{momentum.persistent ? ` · held ${momentum.cycles} cycles` : momentum.cycles ? ` · ${momentum.cycles} cycle${momentum.cycles === 1 ? '' : 's'} so far` : ''}</small></h3>
    {momentum.disqualified && <p className="radar-pick-alert" role="alert"><ShieldAlert size={14} aria-hidden="true"/>Disqualified: {momentum.disqualified.reason}</p>}
    <dl className="radar-facts radar-momentum-facts">
      <div><dt>Buyer velocity</dt><dd className="tabular">{value(momentum.buyerVelocity)}/min <small className="radar-momentum-sub">vs {value(momentum.buyerBaseline)}</small></dd></div>
      <div><dt>Acceleration</dt><dd className="tabular">{value(momentum.buyerAcceleration, 2, 'x')}</dd></div>
      <div><dt>5m vol vs 1h avg</dt><dd className="tabular">{value(momentum.volumeRatio, 2, 'x')}</dd></div>
      <div><dt>Buys per sell</dt><dd className="tabular">{value(momentum.orderFlow, 2)}</dd></div>
      <div><dt>Bundlers</dt><dd className="tabular">{value(momentum.bundlers, 1, '%')}</dd></div>
      <div><dt>Top 10</dt><dd className="tabular">{value(momentum.top10, 1, '%')}</dd></div>
      {momentum.uniqueBuyers5m !== null && <div><dt>Buyers in trades (5m)</dt><dd className="tabular">{momentum.uniqueBuyers5m}{momentum.newBuyersPerMin !== null ? <small className="radar-momentum-sub"> · {momentum.newBuyersPerMin} new/min</small> : null}</dd></div>}
    </dl>
    <p className="radar-momentum-risk"><b>Rug risk:</b> {momentum.rugRisk}</p>
    {momentum.positives.length > 0 && <>
      <h4>Positive signals <small>+{momentum.positiveTotal} of 100</small></h4>
      <PointsList items={momentum.positives} sign="+"/>
      <h4>Risk deductions <small>−{momentum.penaltyTotal}</small></h4>
      <PointsList items={momentum.penalties} sign="−"/>
    </>}
  </section>
}

/** The five highest momentum coins, updated instantly from the tracker's fast lane when the Radar runs on its PC. */
export function MomentumTopStrip({ tokens, onOpen }: { tokens: RadarToken[]; onOpen: (token: RadarToken) => void }) {
  const lane = useHotLane()
  const byMint = new Map(tokens.map(token => [token.mint, token]))
  const fallback = tokens.filter(token => (token.momentum?.score ?? 0) > 0).sort((first, second) => (second.momentum?.score ?? 0) - (first.momentum?.score ?? 0)).slice(0, 5).map(token => token.mint)
  const order = lane.connected && lane.order.length ? lane.order : fallback
  const top = order.map(mint => byMint.get(mint)).filter((token): token is RadarToken => Boolean(token))
  if (!top.length) return null
  return <section className="radar-momentum-strip" aria-label="Top momentum coins">
    <header><Zap size={14} aria-hidden="true"/><b>Top momentum</b><small>{lane.connected ? 'instant from the tracker' : 'every Radar refresh'}</small></header>
    <ol>
      {top.map(token => {
        const hot = lane.connected ? lane.coins[token.mint] : undefined
        const momentum = hot?.momentum ?? token.momentum ?? null
        const points = hot?.points ?? []
        const marketCap = points.at(-1)?.marketCap ?? token.marketCap
        return <li key={token.mint}>
          <button type="button" onClick={() => onOpen(token)} aria-label={`Open ${token.symbol}`}>
            <span className="radar-momentum-strip-name"><CoinName pairAddress={token.pairAddress} symbol={token.symbol}/><MomentumGradeBadge momentum={momentum}/></span>
            <span className="tabular radar-momentum-strip-cap">{formatUsd(marketCap)} <small>{formatSigned(momentum?.buyerVelocity ?? null)} buyers/min</small></span>
            {points.length > 1 && <span className="radar-momentum-strip-spark"><MomentumChartSvg points={points} spanMs={5 * 60_000} title={`${token.symbol} last 5 minutes`}/></span>}
          </button>
        </li>
      })}
    </ol>
  </section>
}
