import { ArrowLeft, ExternalLink, Maximize2, Minimize2, Moon, Radio, RefreshCw, Sun, SunMoon } from 'lucide-react'
import { count } from './format'

export interface FeedStatus {
  source: 'kalshi' | 'real'
  connected: boolean
  latency: number | null
  tick: number
}

export type ColourMode = 'auto' | 'light' | 'dark'

interface Props {
  standalone: boolean
  feed: FeedStatus
  live: number
  open: number
  bankroll: number
  kelly: number
  full: boolean
  syncing: boolean
  mode: ColourMode
  onMode: () => void
  onBankroll: (value: number) => void
  onKelly: (value: number) => void
  onSync: () => void
  onFull: () => void
}

const KELLY = [0.1, 0.25, 0.5]

export function DeskHeader({ standalone, feed, live, open, bankroll, kelly, full, syncing, mode, onMode, onBankroll, onKelly, onSync, onFull }: Props) {
  return <header className="sdk-head">
    {standalone ? <a className="sdk-icon-btn" href="/#admin" title="Back to the admin console"><ArrowLeft size={16} aria-hidden/><span className="sdk-sr">Admin console</span></a> : null}
    <div className="sdk-logo">
      <span className="sdk-logo-mark" aria-hidden>Q</span>
      <span><strong>Quant Workstation</strong><small>ESPN research · Kalshi prices · paper only</small></span>
    </div>
    <div className="sdk-tele" title={feed.source === 'real' ? 'ESPN scores and Kalshi order books through the site, refreshed every 15 seconds' : 'Kalshi public market data through the site'}>
      <span className={`sdk-dot${feed.connected ? '' : ' is-off'}`} aria-hidden/>
      <span>{feed.source === 'real' ? 'ESPN + Kalshi' : 'Kalshi'} <strong>{feed.connected ? 'connected' : 'offline'}</strong>{feed.latency !== null ? <> · <strong>{feed.latency} ms</strong></> : null}</span>
    </div>
    <div className="sdk-tele"><strong className="sdk-live-num">{live}</strong> live · <strong>{open}</strong> open · tick <strong>{count(feed.tick)}</strong></div>
    <span className="sdk-spacer"/>
    <label className="sdk-field">Bankroll
      <input type="number" min={100} step={500} value={bankroll} onChange={event => onBankroll(Math.max(100, Number(event.target.value) || 0))} aria-label="Bankroll in dollars"/>
    </label>
    <div className="sdk-field" role="group" aria-label="Kelly fraction">Kelly
      <div className="sdk-seg">
        {KELLY.map(value => <button key={value} type="button" aria-pressed={kelly === value} onClick={() => onKelly(value)}>{value.toFixed(2)}x</button>)}
      </div>
    </div>
    <a className="sdk-btn" href="/kalshi-pro-analyzer#live" title="Live odds: matchups in play, with the pre-match projection beside Kalshi's price before the start and now"><Radio size={14} aria-hidden/> Live odds</a>
    <a className="sdk-btn" href="/kalshi-pro-analyzer" title="Open the Kalshi Pro Analyzer: independent fair prices for winners, totals, spreads and tennis on a full page"><ExternalLink size={14} aria-hidden/> Pro Analyzer</a>
    <button type="button" className="sdk-btn is-primary" onClick={onSync} disabled={syncing} title="Re-read the blotter and market data, then recompute every probability and combo (R)">
      <RefreshCw size={14} className={syncing ? 'spin' : undefined} aria-hidden/> Sync &amp; recompute
    </button>
    <button type="button" className="sdk-icon-btn" onClick={onMode} aria-label={`Colour mode: ${mode}`} title={`Colour mode: ${mode}`}>
      {mode === 'auto' ? <SunMoon size={16} aria-hidden/> : mode === 'light' ? <Sun size={16} aria-hidden/> : <Moon size={16} aria-hidden/>}
    </button>
    {standalone ? null : <button type="button" className="sdk-icon-btn" onClick={onFull} aria-pressed={full} title="Full screen (F)">
      {full ? <Minimize2 size={16} aria-hidden/> : <Maximize2 size={16} aria-hidden/>}<span className="sdk-sr">{full ? 'Leave full screen' : 'Full screen'}</span>
    </button>}
  </header>
}
