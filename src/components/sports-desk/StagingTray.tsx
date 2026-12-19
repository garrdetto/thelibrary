import { useMemo, useState } from 'react'
import { ChevronDown, ChevronUp, FlaskConical, Play, Trash2, TriangleAlert, X } from 'lucide-react'
import { hashSeed } from '@/lib/sports-desk/math'
import { asksFor, fillForContracts, orderPayloads } from '@/lib/sports-desk/orderbook'
import type { Combo, Leg, Matchup } from '@/lib/sports-desk/types'
import { cents, count, money, pct, signedPct } from './format'

export interface StagedSlip {
  key: string
  combo: Combo
  stake: number
  custom: boolean
}

interface Props {
  open: boolean
  slips: StagedSlip[]
  draft: Leg[]
  matchups: Map<string, Matchup>
  bankroll: number
  executing: boolean
  message: string | null
  onToggle: () => void
  onStake: (key: string, stake: number) => void
  onRemove: (key: string) => void
  onDraftRemove: (legId: string) => void
  onDraftClear: () => void
  onDraftSimulate: () => void
  onExecute: (keys: string[]) => void
}

export function contractsFor(slip: StagedSlip) {
  return Math.max(0, Math.floor(slip.stake / slip.combo.stats.costPerContract))
}

export function StagingTray(props: Props) {
  const { open, slips, draft, matchups, bankroll, executing, message } = props
  const [active, setActive] = useState<string | null>(null)
  const [format, setFormat] = useState(0)
  const selected = slips.find(slip => slip.key === active) ?? slips[0]
  const total = slips.reduce((sum, slip) => sum + slip.stake, 0)
  const legUse = useMemo(() => {
    const use = new Map<string, number>()
    for (const slip of slips) for (const leg of slip.combo.legs) use.set(leg.id, (use.get(leg.id) ?? 0) + slip.stake)
    return use
  }, [slips])
  const heaviest = [...legUse.entries()].sort((a, b) => b[1] - a[1])[0]
  const warnings: string[] = []
  if (total > bankroll) warnings.push(`Staged stakes total ${money(total)}, more than the ${money(bankroll)} bankroll.`)
  else if (total > bankroll * 0.25) warnings.push(`Staged stakes are ${pct(total / bankroll, 0)} of the bankroll.`)
  if (heaviest && total > 0 && heaviest[1] / total > 0.5 && slips.length > 1) warnings.push(`One leg carries ${pct(heaviest[1] / total, 0)} of the staged money.`)
  const stale = slips.filter(slip => slip.combo.legs.some(leg => matchups.get(leg.matchupId)?.state === 'FINAL' || !matchups.get(leg.matchupId)))
  if (stale.length) warnings.push(`${stale.length} slip${stale.length === 1 ? ' has' : 's have'} a leg that has already settled; remove ${stale.length === 1 ? 'it' : 'them'} before executing.`)

  const { payload, thin } = useMemo(() => {
    if (!selected) return { payload: '', thin: [] as string[] }
    const contracts = contractsFor(selected)
    const short: string[] = []
    const orders = selected.combo.legs.map((leg, position) => {
      const matchup = matchups.get(leg.matchupId)
      const asks = matchup ? asksFor(matchup.book, leg.side) : []
      const fill = fillForContracts(asks, contracts)
      if (!fill.complete) short.push(`${leg.label} shows ${fill.contracts.toLocaleString('en-US')} of ${contracts.toLocaleString('en-US')} contracts`)
      const worst = fill.levels ? asks[fill.levels - 1].price : leg.bestAsk
      const id = `paper-${hashSeed(selected.key).toString(36)}-${position + 1}`
      return orderPayloads(leg.ticker, leg.side, contracts, worst, id)[format]
    })
    return { payload: JSON.stringify({ endpoint: orders[0]?.endpoint, mode: 'PAPER, not sent', orders: orders.map(order => order.body) }, null, 2), thin: short }
  }, [selected, matchups, format])

  return <section className={`sdk-tray${open ? '' : ' is-closed'}`} aria-label="Execution staging tray">
    <div className="sdk-tray-head">
      <button type="button" className="sdk-tray-toggle" onClick={props.onToggle} aria-expanded={open}>
        {open ? <ChevronDown size={14} aria-hidden/> : <ChevronUp size={14} aria-hidden/>} EXECUTION STAGING TRAY
      </button>
      <span className="sdk-dim">{slips.length} slip{slips.length === 1 ? '' : 's'} · {money(total)} · {pct(bankroll ? total / bankroll : 0, 1)} of bankroll{draft.length ? ` · custom slip ${draft.length} leg${draft.length === 1 ? '' : 's'}` : ''}</span>
      <span className="sdk-spacer"/>
      {message ? <span className="sdk-ok" role="status">{message}</span> : null}
      <button type="button" className="sdk-btn is-primary sdk-mini" disabled={!slips.length || executing || stale.length > 0 || total > bankroll} onClick={() => props.onExecute(slips.map(slip => slip.key))}><Play size={11} aria-hidden/> Paper-execute all</button>
    </div>
    <div className="sdk-tray-body">
      <div style={{ display: 'grid', gap: 6, alignContent: 'start' }}>
        {draft.length ? <div className="sdk-slip">
          <strong>Custom slip</strong>
          <span className="sdk-actions">
            <button type="button" className="sdk-btn sdk-mini" disabled={draft.length < 2} onClick={props.onDraftSimulate}><FlaskConical size={11} aria-hidden/> Simulate &amp; stage</button>
            <button type="button" className="sdk-btn is-ghost sdk-mini" onClick={props.onDraftClear} aria-label="Clear the custom slip"><Trash2 size={11} aria-hidden/></button>
          </span>
          <span style={{ gridColumn: '1/-1' }}>{draft.map(leg => <span key={leg.id} className="sdk-pill" style={{ marginRight: 4 }}>{leg.label} {pct(leg.prob.p, 0)}
            <button type="button" className="sdk-btn is-ghost" style={{ padding: 0, border: 0 }} onClick={() => props.onDraftRemove(leg.id)} aria-label={`Remove ${leg.label}`}><X size={10} aria-hidden/></button></span>)}</span>
          {draft.length < 2 ? <small className="sdk-dim" style={{ gridColumn: '1/-1' }}>Add at least two legs from the scanner.</small> : null}
        </div> : null}
        {slips.map(slip => <div key={slip.key} className={`sdk-slip${selected?.key === slip.key ? ' is-active' : ''}`}>
          <button type="button" className="sdk-btn is-ghost" style={{ border: 0, padding: 0, justifyContent: 'flex-start', textAlign: 'left' }} onClick={() => setActive(slip.key)}>
            <strong>{slip.custom ? 'Custom' : `#${slip.combo.rank}`}</strong>&nbsp;{slip.combo.legs.map(leg => leg.label).join(' · ')}
          </button>
          <span className="sdk-actions">
            <label className="sdk-field">$<input type="number" min={0} step={10} value={Math.round(slip.stake * 100) / 100} onChange={event => props.onStake(slip.key, Math.max(0, Number(event.target.value) || 0))} aria-label="Stake in dollars" style={{ width: 84 }}/></label>
            <button type="button" className="sdk-btn sdk-mini" disabled={executing || total > bankroll || stale.includes(slip)} onClick={() => props.onExecute([slip.key])}><Play size={10} aria-hidden/> Execute</button>
            <button type="button" className="sdk-btn is-ghost sdk-mini" onClick={() => props.onRemove(slip.key)} aria-label="Remove this slip"><X size={11} aria-hidden/></button>
          </span>
          <small className="sdk-dim">{count(contractsFor(slip))} contracts at {cents(slip.combo.stats.costPerContract)} · pays {money(contractsFor(slip))}</small>
          <small className={slip.combo.stats.edge >= 0 ? 'sdk-up' : 'sdk-down'}>{signedPct(slip.combo.stats.edge)} EV · model {pct(slip.combo.stats.modelProb)}</small>
        </div>)}
        {!slips.length && !draft.length ? <p className="sdk-note">Stage slips from the combo matrix, or add legs from the scanner to build your own.</p> : null}
        {warnings.map(warning => <div key={warning} className="sdk-warn"><TriangleAlert size={13} aria-hidden/> {warning}</div>)}
      </div>
      <div style={{ display: 'grid', gap: 6, alignContent: 'start', minWidth: 0 }}>
        <div className="sdk-toolbar" style={{ marginBottom: 0 }}>
          <p className="sdk-label" style={{ margin: 0 }}>Order payloads (display only)</p>
          <div className="sdk-seg" role="group" aria-label="Payload format">
            <button type="button" aria-pressed={format === 0} onClick={() => setFormat(0)}>events/orders</button>
            <button type="button" aria-pressed={format === 1} onClick={() => setFormat(1)}>portfolio/orders</button>
          </div>
        </div>
        {selected ? <pre className="sdk-code" tabIndex={0} aria-label="Order payload JSON">{payload}</pre> : <p className="sdk-note">Pick a staged slip to see its payloads.</p>}
        {thin.length ? <div className="sdk-warn"><TriangleAlert size={13} aria-hidden/> Bought one leg at a time, the visible books are too thin: {thin.join('; ')}.</div> : null}
        <p className="sdk-note">Each leg is shown as its own buy with a limit at the deepest price it would reach. Kalshi lists combos as their own markets, so buying the legs separately is not the same position. These bodies are never sent; Paper-execute writes the slip to the blotter.</p>
      </div>
    </div>
  </section>
}
