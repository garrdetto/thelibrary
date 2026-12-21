import { ExternalLink, Maximize2, Minimize2, RefreshCw } from 'lucide-react'
import { count } from './format'

export interface FeedStatus {
  source: 'sim' | 'kalshi' | 'real'
  connected: boolean
  latency: number | null
  tick: number
}

interface Props {
  board: 'sim' | 'real'
  onBoard: (board: 'sim' | 'real') => void
  feed: FeedStatus
  live: number
  open: number
  bankroll: number
  kelly: number
  full: boolean
  syncing: boolean
  onBankroll: (value: number) => void
  onKelly: (value: number) => void
  onSync: () => void
  onFull: () => void
}

const KELLY = [0.1, 0.25, 0.5]

export function DeskHeader({ board, onBoard, feed, live, open, bankroll, kelly, full, syncing, onBankroll, onKelly, onSync, onFull }: Props) {
  return <header className="sdk-head">
    <div className="sdk-logo">QUANT<span>/</span>DESK</div>
    <div className="sdk-seg" role="group" aria-label="Board">
      <button type="button" aria-pressed={board === 'sim'} onClick={() => onBoard('sim')} title="Simulated leagues and order books">SIM BOARD</button>
      <button type="button" aria-pressed={board === 'real'} onClick={() => onBoard('real')} title="Real teams from ESPN, priced on real Kalshi books">REAL BOARD</button>
    </div>
    <div className="sdk-tele" title={feed.source === 'sim' ? 'Simulated Kalshi-style market feed running in this browser' : feed.source === 'real' ? 'ESPN scores and Kalshi order books through the site, refreshed every 15 seconds' : 'Kalshi public market data through the site'}>
      <span className={`sdk-dot${feed.connected ? '' : ' is-off'}`} aria-hidden/>
      <span>{feed.source === 'sim' ? 'SIM FEED' : feed.source === 'real' ? 'ESPN + KALSHI' : 'KALSHI'}: <strong>{feed.connected ? 'CONNECTED' : 'OFFLINE'}</strong>{feed.latency !== null ? <> • <strong>{feed.latency}ms</strong></> : null}</span>
    </div>
    <div className="sdk-tele"><strong className="sdk-up">{live}</strong> LIVE • <strong>{open}</strong> OPEN • TICK <strong>{count(feed.tick)}</strong></div>
    <label className="sdk-field">BANKROLL
      <input type="number" min={100} step={500} value={bankroll} onChange={event => onBankroll(Math.max(100, Number(event.target.value) || 0))} aria-label="Bankroll in dollars"/>
    </label>
    <div className="sdk-field" role="group" aria-label="Kelly fraction">KELLY
      <div className="sdk-seg">
        {KELLY.map(value => <button key={value} type="button" aria-pressed={kelly === value} onClick={() => onKelly(value)}>{value.toFixed(2)}x</button>)}
      </div>
    </div>
    <span className="sdk-spacer"/>
    <a className="sdk-btn is-ghost" href="/kalshi-pro-analyzer" title="Open the Kalshi Pro Analyzer: independent fair prices for winners, totals, spreads and tennis on a full page" style={{ textDecoration: 'none' }}><ExternalLink size={13} aria-hidden/> PRO ANALYZER</a>
    <button type="button" className="sdk-btn" onClick={onSync} disabled={syncing} title="Re-read the blotter and market data, then recompute every probability and combo (R)">
      <RefreshCw size={13} className={syncing ? 'spin' : undefined} aria-hidden/> SYNC &amp; RECOMPUTE
    </button>
    <button type="button" className="sdk-btn is-ghost" onClick={onFull} aria-pressed={full} title="Full screen (F)">
      {full ? <Minimize2 size={13} aria-hidden/> : <Maximize2 size={13} aria-hidden/>}<span className="sdk-sr">{full ? 'Leave full screen' : 'Full screen'}</span>
    </button>
  </header>
}
