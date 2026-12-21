import { useEffect, useMemo, useRef, useState } from 'react'

export interface ChartSeries {
  key: string
  name: string
  /** CSS colour, a series token from the page's palette. */
  color: string
  /** [unix seconds, price 0–1] */
  points: [number, number][]
  /** The analyzer's probability for this outcome, drawn as a dashed level. */
  model: number | null
}

const pctText = (value: number) => `${Math.round(value * 100)}%`

function timeLabel(seconds: number, span: number) {
  const date = new Date(seconds * 1000)
  if (span <= 2 * 86400) return date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })
  if (span <= 60 * 86400) return date.toLocaleDateString([], { month: 'short', day: 'numeric' })
  return date.toLocaleDateString([], { month: 'short', year: '2-digit' })
}

/** Even probability ticks inside the shown range, 5 or 10 points apart. */
function ticks(low: number, high: number) {
  const step = high - low > 0.5 ? 0.25 : high - low > 0.2 ? 0.1 : 0.05
  const out: number[] = []
  for (let value = Math.ceil(low / step) * step; value <= high + 1e-9; value += step) out.push(Math.round(value * 100) / 100)
  return out
}

/**
 * Kalshi-style chance chart: one line per outcome (Kalshi's price as a chance), the analyzer's model as a dashed level in the same colour, the
 * current chance labelled at each line's end, and a crosshair with every outcome's value under the pointer. Drawn at the element's own width.
 */
export function PriceChart({ series, height = 220, emptyText }: { series: ChartSeries[]; height?: number; emptyText: string }) {
  const box = useRef<HTMLDivElement>(null)
  const [width, setWidth] = useState(0)
  const [hover, setHover] = useState<number | null>(null)
  useEffect(() => {
    const element = box.current
    if (!element) return
    const observer = new ResizeObserver(entries => setWidth(Math.floor(entries[0]?.contentRect.width ?? 0)))
    observer.observe(element)
    return () => observer.disconnect()
  }, [])
  const drawn = series.filter(item => item.points.length > 1)
  const geometry = useMemo(() => {
    if (!drawn.length || width < 80) return null
    const times = drawn.flatMap(item => item.points.map(point => point[0]))
    const values = drawn.flatMap(item => [...item.points.map(point => point[1]), ...(item.model !== null ? [item.model] : [])])
    const t0 = Math.min(...times)
    const t1 = Math.max(...times)
    const pad = 0.04
    const low = Math.max(0, Math.floor((Math.min(...values) - pad) * 20) / 20)
    const high = Math.min(1, Math.ceil((Math.max(...values) + pad) * 20) / 20)
    const left = 36
    const right = 46
    const top = 10
    const bottom = 24
    const x = (t: number) => left + (t1 === t0 ? 0 : (t - t0) / (t1 - t0)) * (width - left - right)
    const y = (p: number) => top + (1 - (p - low) / Math.max(high - low, 0.01)) * (height - top - bottom)
    return { t0, t1, low, high, x, y, left, right, top, bottom }
  }, [drawn, width, height])
  if (!drawn.length) return <div className="kpa-chart is-empty" ref={box} style={{ height }}><p>{emptyText}</p></div>
  const g = geometry
  const hovered = g && hover !== null ? hover : null
  const at = (item: ChartSeries, t: number) => {
    let best = item.points[0]
    for (const point of item.points) if (point[0] <= t) best = point
    return best[1]
  }
  const ends = g ? drawn.map(item => ({ item, value: item.points[item.points.length - 1][1] })).sort((a, b) => b.value - a.value) : []
  const placed: { item: ChartSeries; value: number; y: number }[] = []
  for (const end of ends) {
    let y = g!.y(end.value)
    const previous = placed[placed.length - 1]
    if (previous && y - previous.y < 14) y = previous.y + 14
    placed.push({ ...end, y })
  }
  return <div className="kpa-chart" ref={box} style={{ height }}>
    {g ? <svg width={width} height={height} role="img" aria-label={`Chance over time: ${drawn.map(item => `${item.name} ${pctText(item.points[item.points.length - 1][1])}`).join(', ')}`}
      onPointerMove={event => {
        const rect = (event.currentTarget as SVGSVGElement).getBoundingClientRect()
        const share = Math.min(Math.max((event.clientX - rect.left - g.left) / (width - g.left - g.right), 0), 1)
        setHover(g.t0 + share * (g.t1 - g.t0))
      }}
      onPointerLeave={() => setHover(null)}>
      {ticks(g.low, g.high).map(value => <g key={value} className="kpa-chart-grid">
        <line x1={g.left} x2={width - g.right} y1={g.y(value)} y2={g.y(value)}/>
        <text x={g.left - 6} y={g.y(value) + 4} textAnchor="end">{pctText(value)}</text>
      </g>)}
      {[0, 0.5, 1].map(share => <text key={share} className="kpa-chart-axis" x={g.left + share * (width - g.left - g.right)} y={height - 6} textAnchor={share === 0 ? 'start' : share === 1 ? 'end' : 'middle'}>{timeLabel(g.t0 + share * (g.t1 - g.t0), g.t1 - g.t0)}</text>)}
      {drawn.map(item => item.model !== null ? <line key={`${item.key}-model`} className="kpa-chart-model" x1={g.left} x2={width - g.right} y1={g.y(item.model)} y2={g.y(item.model)} stroke={item.color}/> : null)}
      {drawn.map(item => <path key={item.key} className="kpa-chart-line" stroke={item.color} d={item.points.map((point, index) => `${index ? 'L' : 'M'}${g.x(point[0]).toFixed(1)},${g.y(point[1]).toFixed(1)}`).join('')}/>)}
      {drawn.map(item => {
        const last = item.points[item.points.length - 1]
        return <circle key={`${item.key}-end`} className="kpa-chart-dot" cx={g.x(last[0])} cy={g.y(last[1])} r={4} fill={item.color}/>
      })}
      {hovered === null ? placed.map(end => <text key={`${end.item.key}-label`} className="kpa-chart-end" x={width - g.right + 6} y={end.y + 4} fill="currentColor">{pctText(end.value)}</text>) : null}
      {hovered !== null ? <g className="kpa-chart-cross">
        <line x1={g.x(hovered)} x2={g.x(hovered)} y1={g.top} y2={height - g.bottom}/>
        {drawn.map(item => <circle key={item.key} cx={g.x(hovered)} cy={g.y(at(item, hovered))} r={4} fill={item.color}/>)}
      </g> : null}
    </svg> : null}
    {g && hovered !== null ? <div className="kpa-chart-tip" style={{ left: Math.min(Math.max(g.x(hovered) - 70, 0), width - 150) }} role="status">
      <small>{new Date(hovered * 1000).toLocaleString([], { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })}</small>
      {drawn.map(item => <span key={item.key}><i style={{ background: item.color }} aria-hidden/>{item.name}<b>{pctText(at(item, hovered))}</b></span>)}
    </div> : null}
  </div>
}
