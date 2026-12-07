import { useEffect, useMemo, useRef, useState } from 'react'
import { Zap } from 'lucide-react'
import type { RadarMomentum, RadarMomentumPoint, RadarToken, RadarTokenDetail } from '@/lib/axiom-radar-types'
import { formatUsd } from './format'
import { useHotLane } from './hot-lane'
import { MomentumGradeBadge } from './MomentumBadge'

const spans = [['1m', 60_000], ['5m', 5 * 60_000], ['10m', 10 * 60_000]] as const
type Span = typeof spans[number][0]
const width = 640
const height = 260
const priceHeight = 190
const vwapMs = 5 * 60_000

/** Market cap line, rolling 5-minute VWAP and per-step volume bars, drawn from Axiom's own readings. */
export function MomentumChartSvg({ points, spanMs, title }: { points: RadarMomentumPoint[]; spanMs: number; title: string }) {
  const newest = points.at(-1)?.t ?? 0
  const shown = points.filter(point => point.t >= newest - spanMs)
  const drawn = useMemo(() => {
    if (shown.length < 2) return null
    const start = newest - spanMs
    const caps = shown.map(point => point.marketCap)
    let low = Math.min(...caps)
    let high = Math.max(...caps)
    if (high - low < high * 0.002) { high *= 1.001; low *= 0.999 }
    const pad = (high - low) * 0.08
    low -= pad
    high += pad
    const x = (t: number) => (t - start) / spanMs * width
    const y = (value: number) => priceHeight - (value - low) / (high - low) * (priceHeight - 8) - 4
    const line = shown.map((point, index) => `${index ? 'L' : 'M'}${x(point.t).toFixed(1)},${y(point.marketCap).toFixed(1)}`).join('')
    const vwapPath: string[] = []
    let weighted = 0
    let traded = 0
    let tail = 0
    const all = points
    for (let index = 0; index < all.length; index += 1) {
      weighted += all[index].volume * all[index].marketCap
      traded += all[index].volume
      while (all[index].t - all[tail].t > vwapMs) { weighted -= all[tail].volume * all[tail].marketCap; traded -= all[tail].volume; tail += 1 }
      if (all[index].t < start || traded <= 0) continue
      vwapPath.push(`${vwapPath.length ? 'L' : 'M'}${x(all[index].t).toFixed(1)},${y(Math.min(high, Math.max(low, weighted / traded))).toFixed(1)}`)
    }
    const bucketMs = spanMs / 60
    const buckets = new Map<number, number>()
    for (const point of shown) buckets.set(Math.floor((point.t - start) / bucketMs), (buckets.get(Math.floor((point.t - start) / bucketMs)) ?? 0) + point.volume)
    const most = Math.max(1, ...buckets.values())
    const bars = [...buckets.entries()].map(([bucket, volume]) => ({ x: bucket * bucketMs / spanMs * width, h: volume / most * (height - priceHeight - 10), volume }))
    const rising = shown.at(-1)!.marketCap >= shown[0].marketCap
    return { line, vwap: vwapPath.join(''), bars, barWidth: Math.max(2, width / 60 - 2), rising, high: high - pad, low: low + pad, lastY: y(shown.at(-1)!.marketCap) }
  }, [shown, points, newest, spanMs])
  if (!drawn) return <div className="radar-axiom-chart-empty">Waiting for Axiom readings…</div>
  return <svg className={`radar-axiom-chart ${drawn.rising ? 'up' : 'down'}`} viewBox={`0 0 ${width} ${height}`} preserveAspectRatio="none" role="img" aria-label={title}>
    <line x1="0" x2={width} y1={priceHeight} y2={priceHeight} className="radar-axiom-chart-base"/>
    {drawn.bars.map(bar => <rect key={bar.x} x={bar.x} y={height - bar.h} width={drawn.barWidth} height={bar.h} className="radar-axiom-chart-volume"/>)}
    {drawn.vwap && <path d={drawn.vwap} className="radar-axiom-chart-vwap" vectorEffect="non-scaling-stroke"/>}
    <path d={drawn.line} className="radar-axiom-chart-line" vectorEffect="non-scaling-stroke"/>
    <circle cx={width - 1} cy={drawn.lastY} r="3.5" className="radar-axiom-chart-dot"/>
    <text x="6" y="14" className="radar-axiom-chart-label">{formatUsd(drawn.high)}</text>
    <text x="6" y={priceHeight - 6} className="radar-axiom-chart-label">{formatUsd(drawn.low)}</text>
  </svg>
}

/**
 * The drawer's live Axiom chart. For the top momentum coins it reads the tracker's fast lane (several updates a second);
 * otherwise it starts from the coin's detail readings and adds each new market cap as the Radar receives it.
 */
export function AxiomLiveChart({ token, detail }: { token: RadarToken; detail: RadarTokenDetail | null }) {
  const lane = useHotLane()
  const [span, setSpan] = useState<Span>('5m')
  const [ticks, setTicks] = useState<RadarMomentumPoint[]>([])
  const mintRef = useRef(token.mint)
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    if (mintRef.current !== token.mint) { mintRef.current = token.mint; setTicks([]) }
  }, [token.mint])
  useEffect(() => {
    if (token.marketCap === null) return
    const at = Date.now()
    setTicks(current => [...current.filter(point => at - point.t <= 10 * 60_000), { t: at, marketCap: token.marketCap as number, volume: 0 }])
  }, [token.marketCap, token.momentum?.at])
  const hot = lane.connected ? lane.coins[token.mint] : undefined
  const points = useMemo(() => {
    if (hot?.points.length) return hot.points
    const base = detail?.axiomChart ?? []
    const newest = base.at(-1)?.t ?? 0
    return [...base, ...ticks.filter(point => point.t > newest)]
  }, [hot, detail?.axiomChart, ticks])
  const updatedAt = hot ? lane.at : points.at(-1)?.t ?? 0
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1_000)
    return () => clearInterval(timer)
  }, [])
  const momentum: RadarMomentum | null | undefined = hot?.momentum ?? token.momentum
  const age = updatedAt ? Math.max(0, Math.max(now, lane.at) - updatedAt) : null
  const spanMs = spans.find(([key]) => key === span)![1]
  return <section className="radar-drawer-section radar-axiom-live" aria-labelledby="radar-axiom-live-title">
    <div className="radar-axiom-live-head">
      <h3 id="radar-axiom-live-title">Live Axiom chart <small>market cap, 5-min VWAP (dashed) and volume</small></h3>
      <span className={`radar-live-pill ${hot ? 'hot' : ''}`} title={hot ? 'Top-5 fast lane: updated as soon as Axiom changes' : 'Updated with every Radar refresh'}>
        {hot ? <Zap size={12} aria-hidden="true"/> : <span className="radar-live-dot" aria-hidden="true"/>}
        {hot ? 'Instant' : 'Live'}{age !== null ? ` · ${age < 1_000 ? 'now' : `${Math.round(age / 1_000)}s ago`}` : ''}
      </span>
    </div>
    <div className="radar-axiom-live-stats">
      <MomentumGradeBadge momentum={momentum ?? null}/>
      <span className="tabular"><b>{formatUsd(points.at(-1)?.marketCap ?? token.marketCap)}</b> mcap</span>
      {momentum?.vwap ? <span className={`tabular ${momentum.aboveVwap ? 'radar-good' : 'radar-bad'}`}>VWAP {formatUsd(momentum.vwap)}</span> : null}
      <div className="radar-axiom-live-spans" role="group" aria-label="Chart window">
        {spans.map(([key]) => <button key={key} type="button" className={key === span ? 'active' : ''} aria-pressed={key === span} onClick={() => setSpan(key)}>{key}</button>)}
      </div>
    </div>
    <MomentumChartSvg points={points} spanMs={spanMs} title={`${token.symbol} market cap over the last ${span}`}/>
  </section>
}
