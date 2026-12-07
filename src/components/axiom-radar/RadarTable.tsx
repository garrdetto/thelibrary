import { MomentumGradeBadge } from './MomentumBadge'
import { AxiomLink, CoinName } from './AxiomLink'
import { memo, useState, type KeyboardEvent, type MouseEvent } from 'react'
import { ArrowDown, ArrowUp, ArrowUpDown, Check, Copy, ExternalLink, Globe, Send, Star, TriangleAlert, Twitter } from 'lucide-react'
import { Line, LineChart, YAxis } from 'recharts'
import type { RadarHistoryPoint, RadarPriceWindow, RadarPriceWindowSource, RadarSafetyLevel, RadarToken } from '@/lib/axiom-radar-types'
import { dexScreenerUrl, formatAge, formatCount, formatSigned, formatUsd, holderCount } from './format'
import { PriceSpark, chartWindows, sparkPoints, type ChartWindow } from './PriceSpark'
import { useRadarAccess } from './access'
import { scoreModeLabel, useScoreMode } from './score-mode'
import { EarlyTag } from './EarlyStart'

const axiomListLabels = { trending: 'Trending', surge: 'Surge' } as const

export type RadarSortKey = 'score' | 'momentum' | 'quality' | 'viewers' | 'viewersPerMin' | 'holders' | 's5' | 's30' | 'm1' | 'm5' | 'm10' | 'marketCap' | 'volume5m' | 'ageMinutes'
export type RadarSort = { key: RadarSortKey; direction: 'asc' | 'desc' }

const safetyLabels: Record<RadarSafetyLevel, string> = { safe: 'Safe', caution: 'Caution', risky: 'Risky', unknown: 'Unchecked' }

export function sortValue(token: RadarToken, key: RadarSortKey, scoreOf: (token: RadarToken) => number = item => item.score) {
  const value = key === 'score' ? scoreOf(token) : key === 'momentum' ? token.momentum?.score ?? null : key === 's5' || key === 's30' || key === 'm1' || key === 'm5' || key === 'm10' ? token.priceChange[key] : key === 'holders' ? holderCount(token) : key === 'quality' ? token.quality.score : token[key]
  return typeof value === 'number' ? value : Number.NEGATIVE_INFINITY
}

export function scoreTier(score: number) {
  return score >= 85 ? 'hot' : score >= 75 ? 'strong' : score >= 50 ? 'mid' : 'low'
}

export function formatChange(value: number | null) {
  if (value === null || !Number.isFinite(value)) return '—'
  return `${value > 0 ? '+' : ''}${Math.abs(value) >= 100 ? value.toFixed(0) : value.toFixed(1)}%`
}

const windowSourceNotes: Record<RadarPriceWindowSource, string> = {
  'since-launch': 'The coin is younger than this window: change since its first price',
  'since-tracked': 'The tracker started following this coin inside this window: change since its first reading',
  'between-readings': 'No reading at the start of this window: the price there is estimated from the readings on either side',
  dexscreener: "DexScreener's own 5-minute change: the tracker has no reading from 5 minutes ago",
}

export function windowSourceNote(source: RadarPriceWindowSource | undefined) {
  return source ? windowSourceNotes[source] : undefined
}

/** One price-change window; a stand-in reading is marked with ~ and says where it came from. */
export function WindowChange({ token, window }: { token: RadarToken; window: RadarPriceWindow }) {
  const value = token.priceChange[window] ?? null
  const source = token.priceChangeSources?.[window]
  return <span className={`radar-delta tabular ${changeClass(value)} ${source ? 'estimated' : ''}`} title={windowSourceNote(source)}>{source && value !== null ? '~' : ''}{formatChange(value)}</span>
}

export function changeClass(value: number | null) {
  return value === null ? '' : value > 0 ? 'up' : value < 0 ? 'down' : ''
}

const sameHistory = (previous: { history: RadarHistoryPoint[]; field?: string }, next: { history: RadarHistoryPoint[]; field?: string }) =>
  previous.field === next.field && previous.history.length === next.history.length && previous.history.at(-1)?.t === next.history.at(-1)?.t

export const ViewerSparkline = memo(function ViewerSparkline({ history, field = 'viewers' }: { history: RadarHistoryPoint[]; field?: 'viewers' | 'priceUsd' }) {
  const data = history.filter(point => point[field] !== null)
  if (data.length < 2) return <span className="radar-spark-empty" aria-hidden="true">—</span>
  const rising = (data.at(-1)?.[field] ?? 0) >= (data[0][field] ?? 0)
  return <LineChart width={72} height={24} data={data} margin={{ top: 3, right: 2, bottom: 3, left: 2 }} aria-hidden="true">
    <YAxis hide domain={['dataMin', 'dataMax']}/>
    <Line type="monotone" dataKey={field} stroke={field === 'viewers' ? 'var(--green)' : rising ? 'var(--radar-up)' : 'var(--radar-down)'} strokeWidth={1.6} dot={false} isAnimationActive={false}/>
  </LineChart>
}, sameHistory)

const dexCheckNames = ['Movement', 'Volume', 'Liquidity', 'Buy pressure', 'Not rising', 'Falling']

function DexTooltip({ token }: { token: RadarToken }) {
  if (!token.dex) return <><b>DexScreener score</b><span className="muted"><span>Waiting for the tracker</span><span>no data</span></span></>
  return <>
    <b>DexScreener score {token.dex.score}/100</b>
    {token.dex.checks.map((item, index) => <span key={item.label}><span>{dexCheckNames[index] ?? item.label}</span><span className="tabular">{item.max ? `${item.points.toFixed(0)} of ${item.max}` : item.points}</span></span>)}
    {token.dex.cuts.length ? <span className="radar-tooltip-cuts">Cuts: {token.dex.cuts.slice(0, 3).join(' · ')}</span> : null}
  </>
}

export function ScoreBadge({ token, large = false }: { token: RadarToken; large?: boolean }) {
  const tooltipId = `score-tip-${token.mint}`
  const { mode, scoreOf } = useScoreMode()
  const shown = scoreOf(token)
  return <span className={`radar-score ${scoreTier(shown)} ${large ? 'large' : ''}`} tabIndex={0} aria-describedby={tooltipId} aria-label={`${scoreModeLabel(mode)} ${shown}`} onClick={event => event.stopPropagation()}>
    <strong className="tabular">{shown}</strong>
    <span role="tooltip" id={tooltipId} className="radar-tooltip">
      {mode.runner && mode.dex && <b>Blended {shown}/100: runner {token.score}, DexScreener {token.dex?.score ?? '—'}</b>}
      {mode.dex && <DexTooltip token={token}/>}
      {mode.runner && <><b>Runner score {token.score}/100</b>
      {token.scoreParts
        ? token.scoreParts.map(part => <span key={`${part.key}:${part.label}`} className={part.available ? '' : 'muted'}>
          <span>{part.label}</span>
          <span className="tabular">{part.key === 'penalty' || part.key === 'learned' ? `${part.points > 0 ? '+' : ''}${part.points}` : part.available ? `${part.points.toFixed(0)} of ${part.max}` : 'no data'}</span>
        </span>)
        : token.factors.map(factor => <span key={factor.key} className={factor.available ? '' : 'muted'}>
          <span>{factor.label}</span>
          <span className="tabular">{factor.available ? `${Math.round(factor.value * 100)}% × ${factor.weight.toFixed(2)} → ${factor.contribution.toFixed(1)}` : 'no data'}</span>
        </span>)}
      {token.scoreParts && token.scoreCuts?.length ? <span className="radar-tooltip-cuts">{token.holderRisk?.blocked ? 'Scored 0' : 'Cuts'}: {token.scoreCuts.slice(0, 3).join(' · ')}</span> : null}</>}
    </span>
  </span>
}

const scoreMoveWindowMs = 60_000

/** How far the score moved in the last minute, from the tracker's per-second score trail. */
export function ScoreMove({ token }: { token: RadarToken }) {
  const points = token.scoreTrail?.points ?? []
  const latest = points.at(-1)
  if (!latest) return null
  const since = latest[0] - scoreMoveWindowMs
  const earlier = [...points].reverse().find(([t]) => t <= since) ?? points[0]
  const moved = latest[1] - earlier[1]
  if (!moved) return null
  return <small className={`radar-score-move tabular ${moved > 0 ? 'up' : 'down'}`} title={`Score ${moved > 0 ? 'rose' : 'fell'} ${Math.abs(moved)} in the last minute`}>{moved > 0 ? '▲' : '▼'}{Math.abs(moved)}</small>
}

export function SignalBadge({ token }: { token: RadarToken }) {
  if (!token.signal) return <span className="radar-muted">—</span>
  return <span className={`radar-signal ${token.signal}`} title={token.signalReasons.join(' · ')}>{token.signal === 'buy' ? 'Buy' : 'Watch'}</span>
}

export function SafetyBadge({ level }: { level: RadarSafetyLevel }) {
  return <span className={`radar-safety ${level}`}>{safetyLabels[level]}</span>
}

export function QualityBadge({ token }: { token: RadarToken }) {
  if (token.quality.score === null) return <SafetyBadge level={token.safety.level}/>
  const flags = token.quality.checks.filter(check => check.status === 'fail').length
  const tone = flags ? 'risky' : token.quality.score >= 70 ? 'safe' : 'caution'
  const summary = token.quality.checks.map(check => `${check.status === 'pass' ? '✓' : check.status === 'warn' ? '!' : '✗'} ${check.label}: ${check.detail}`).join('\n')
  return <span className={`radar-safety ${tone}`} title={summary}>{token.quality.score}{flags ? ` · ${flags} flag${flags === 1 ? '' : 's'}` : ''}</span>
}

export function TokenIcon({ token }: { token: RadarToken }) {
  const [failed, setFailed] = useState(false)
  if (!token.imageUrl || failed) return <span className="radar-token-icon fallback" aria-hidden="true">{token.symbol.slice(0, 2)}</span>
  return <img className="radar-token-icon" src={token.imageUrl} alt="" loading="lazy" width={30} height={30} onError={() => setFailed(true)}/>
}

export function PinButton({ token, onTogglePin }: { token: RadarToken; onTogglePin: (mint: string) => void }) {
  const { canEdit } = useRadarAccess()
  if (!canEdit) return null
  return <button type="button" className={`radar-icon-button radar-pin ${token.pinned ? 'on' : ''}`} aria-pressed={token.pinned} aria-label={token.pinned ? `Unpin ${token.symbol}` : `Pin ${token.symbol}`} title={token.pinned ? 'Pinned: always tracked' : 'Pin: always track this coin'} onClick={event => { event.stopPropagation(); onTogglePin(token.mint) }}>
    <Star size={14} fill={token.pinned ? 'currentColor' : 'none'}/>
  </button>
}

function CopyMint({ mint }: { mint: string }) {
  const [copied, setCopied] = useState(false)
  async function copy(event: MouseEvent) {
    event.stopPropagation()
    try {
      await navigator.clipboard.writeText(mint)
      setCopied(true)
      setTimeout(() => setCopied(false), 1500)
    } catch { }
  }
  return <button type="button" className="radar-icon-button" onClick={copy} aria-label={copied ? 'Mint address copied' : `Copy mint address ${mint}`} title="Copy mint address">
    {copied ? <Check size={13}/> : <Copy size={13}/>}
  </button>
}

const stop = (event: MouseEvent) => event.stopPropagation()

function ExternalIcon({ href, label, children }: { href: string; label: string; children: React.ReactNode }) {
  return <a className="radar-icon-button" href={href} target="_blank" rel="noopener noreferrer" aria-label={label} title={label} onClick={stop}>{children}</a>
}

function BuySellBar({ buys, sells }: { buys: number | null; sells: number | null }) {
  const total = (buys ?? 0) + (sells ?? 0)
  if (!total) return <span className="radar-muted">—</span>
  const share = Math.round(((buys ?? 0) / total) * 100)
  return <span className="radar-buysell" role="img" aria-label={`${buys} buys, ${sells} sells, ${share}% buys`}>
    <span className="radar-buysell-track"><span style={{ width: `${share}%` }}/></span>
    <span className="radar-buysell-label tabular">{share}%</span>
  </span>
}

function SortHeader({ label, sortKey, sort, onSort, className }: { label: string; sortKey: RadarSortKey; sort: RadarSort; onSort: (key: RadarSortKey) => void; className?: string }) {
  const active = sort.key === sortKey
  return <th scope="col" className={className} aria-sort={active ? (sort.direction === 'asc' ? 'ascending' : 'descending') : 'none'}>
    <button type="button" className={`radar-sort ${active ? 'active' : ''}`} onClick={() => onSort(sortKey)}>
      {label}{active ? sort.direction === 'asc' ? <ArrowUp size={12}/> : <ArrowDown size={12}/> : <ArrowUpDown size={12} className="radar-sort-idle"/>}
    </button>
  </th>
}

export function LaunchLinks({ token }: { token: RadarToken }) {
  return <div className="radar-launch">
    <a href={dexScreenerUrl(token.pairAddress)} target="_blank" rel="noopener noreferrer" onClick={stop} aria-label={`Open ${token.symbol} on DexScreener`}>Dex<ExternalLink size={11}/></a>
  </div>
}

type RadarTableProps = {
  tokens: RadarToken[]
  chartWindow: ChartWindow
  sort: RadarSort
  onSort: (key: RadarSortKey) => void
  onOpen: (mint: string) => void
  onTogglePin: (mint: string) => void
  selected: string | null
}

export function RadarTable({ tokens, chartWindow, sort, onSort, onOpen, onTogglePin, selected }: RadarTableProps) {
  const { mode, scoreOf } = useScoreMode()
  const scoreHeader = mode.runner && mode.dex ? 'Blend' : mode.dex ? 'Dex score' : 'Score'
  const openWithKeyboard = (event: KeyboardEvent<HTMLTableRowElement>, mint: string) => {
    if (event.target !== event.currentTarget) return
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault()
      onOpen(mint)
    }
  }
  return <div className="radar-table-wrap">
    <table className="radar-table">
      <caption className="sr-only">Tracked coins ranked by Axiom viewers. Select a row for details.</caption>
      <thead>
        <tr>
          <SortHeader label="Token" sortKey="ageMinutes" sort={sort} onSort={onSort} className="radar-col-token"/>
          <th scope="col">Signal</th>
          <SortHeader label={scoreHeader} sortKey="score" sort={sort} onSort={onSort}/>
          <SortHeader label="Momentum" sortKey="momentum" sort={sort} onSort={onSort}/>
          <SortHeader label="Quality" sortKey="quality" sort={sort} onSort={onSort}/>
          <SortHeader label="Viewers" sortKey="viewers" sort={sort} onSort={onSort}/>
          <SortHeader label="Viewers / min" sortKey="viewersPerMin" sort={sort} onSort={onSort}/>
          <SortHeader label="Holders" sortKey="holders" sort={sort} onSort={onSort}/>
          <SortHeader label="5s" sortKey="s5" sort={sort} onSort={onSort} className="radar-col-change"/>
          <SortHeader label="30s" sortKey="s30" sort={sort} onSort={onSort} className="radar-col-change"/>
          <SortHeader label="1m" sortKey="m1" sort={sort} onSort={onSort} className="radar-col-change"/>
          <SortHeader label="5m" sortKey="m5" sort={sort} onSort={onSort} className="radar-col-change"/>
          <SortHeader label="10m" sortKey="m10" sort={sort} onSort={onSort} className="radar-col-change"/>
          <th scope="col">Price chart · {chartWindows.find(item => item.key === chartWindow)?.label}</th>
          <SortHeader label="MCap / Liq" sortKey="marketCap" sort={sort} onSort={onSort}/>
          <SortHeader label="5m vol · buys" sortKey="volume5m" sort={sort} onSort={onSort}/>
          <th scope="col"><span className="sr-only">Launch links</span></th>
        </tr>
      </thead>
      <tbody>
        {tokens.map(token => <tr key={token.mint} tabIndex={0} className={`${selected === token.mint ? 'selected' : ''} ${token.alerts.length ? 'alerting' : ''}`} onClick={() => onOpen(token.mint)} onKeyDown={event => openWithKeyboard(event, token.mint)} aria-label={`${token.symbol}, ${token.viewers ?? 'no'} viewers, ${scoreHeader.toLowerCase()} ${scoreOf(token)}. Open details`}>
          <td className="radar-col-token">
            <div className="radar-token">
              <PinButton token={token} onTogglePin={onTogglePin}/>
              <TokenIcon token={token}/>
              <div className="radar-token-text">
                <div className="radar-token-line"><CoinName pairAddress={token.pairAddress} symbol={token.symbol}/><AxiomLink pairAddress={token.pairAddress} symbol={token.symbol}/><span className="radar-age tabular">{formatAge(token.ageMinutes)}</span>{token.onPulse && <span className="radar-tag" title="On your Axiom Pulse">Pulse</span>}{token.axiomLists?.map(list => <span key={list} className="radar-tag" title={`On Axiom Discover's ${axiomListLabels[list]} list in your open tab`}>{axiomListLabels[list]}</span>)}<EarlyTag early={token.early}/>{token.runnerWallets > 0 && <span className="radar-tag" title="Smart wallets holding">🐋 {token.runnerWallets}</span>}{token.wallets && (token.wallets.known > 0 || (token.wallets.flippersBuying ?? 0) > 0) && <span className={`radar-tag${token.wallets.score >= 65 ? ' radar-delta up' : token.wallets.score < 35 ? ' radar-delta down' : ''}`} title={`Wallet Score: ${token.wallets.summary}`}>Wallets {token.wallets.score}{(token.wallets.flippersBuying ?? 0) > 0 ? ` · ${token.wallets.flippersBuying} flipper${token.wallets.flippersBuying === 1 ? '' : 's'}` : ''}</span>}{token.alerts.length > 0 && <span className="radar-alert-icon" title={token.alerts.join(' · ')}><TriangleAlert size={13}/></span>}</div>
                <div className="radar-token-line radar-token-actions">
                  <span className="radar-token-name" title={token.name}>{token.name}</span>
                  <CopyMint mint={token.mint}/>
                  {token.socials.twitter && <ExternalIcon href={token.socials.twitter} label={`${token.symbol} on X`}><Twitter size={13}/></ExternalIcon>}
                  {token.socials.telegram && <ExternalIcon href={token.socials.telegram} label={`${token.symbol} on Telegram`}><Send size={13}/></ExternalIcon>}
                  {token.socials.website && <ExternalIcon href={token.socials.website} label={`${token.symbol} website`}><Globe size={13}/></ExternalIcon>}
                </div>
              </div>
            </div>
          </td>
          <td><SignalBadge token={token}/></td>
          <td><div className="radar-score-cell"><ScoreBadge token={token}/><ScoreMove token={token}/></div></td>
          <td><MomentumGradeBadge momentum={token.momentum ?? null}/></td>
          <td><QualityBadge token={token}/></td>
          <td><div className="radar-viewers">{token.viewerRank && <span className="radar-rank-chip tabular">#{token.viewerRank}</span>}<span className="tabular">{formatCount(token.viewers)}</span>{token.viewerSurge && <span className="radar-surge" title="Gaining viewers quickly" role="img" aria-label="Gaining viewers quickly">🔥</span>}<ViewerSparkline history={token.history}/></div></td>
          <td><div className="radar-stack tabular"><strong className={`radar-delta ${changeClass(token.viewersPerMin)}`}>{formatSigned(token.viewersPerMin)}</strong><small>{formatSigned(token.viewersDelta5m)} in 5m</small></div></td>
          <td><div className="radar-stack tabular"><strong>{formatCount(holderCount(token))}</strong><small className={`radar-delta ${changeClass(token.holdersPerMin ?? null)}`}>{token.holdersPerMin === null || token.holdersPerMin === undefined ? '—' : `${formatSigned(token.holdersPerMin)}/min`}</small></div></td>
          {(['s5', 's30', 'm1', 'm5', 'm10'] as const).map(window => <td key={window} className="radar-col-change"><WindowChange token={token} window={window}/></td>)}
          <td><PriceSpark points={sparkPoints(token, chartWindow)} width={112} height={32}/></td>
          <td><div className="radar-stack tabular"><strong>{formatUsd(token.marketCap)}</strong><small>{formatUsd(token.liquidityUsd)} liq</small></div></td>
          <td><div className="radar-stack tabular"><strong>{formatUsd(token.volume5m)}</strong><BuySellBar buys={token.buys5m} sells={token.sells5m}/></div></td>
          <td><LaunchLinks token={token}/></td>
        </tr>)}
      </tbody>
    </table>
  </div>
}
