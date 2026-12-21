import { ChevronRight, Plus, Star } from 'lucide-react'
import type { ScanFlag } from '@/lib/sports-desk/fair/benchmarks'
import type { FairRow } from '@/lib/sports-desk/fair/board'
import type { CardSide, EventCard } from '@/lib/sports-desk/fair/events'
import { InfoTip } from './ViewSettings'
import { chance, flagText, implied, mainLines, payout, payoutAfterFee, points, price, sideColor, suggestionPoints, volume, when } from './ui'
import type { GamesView } from './views'

export interface CardActions {
  onAdd: (row: FairRow) => void
  onOpen: (card: EventCard) => void
  inSlip: Set<string>
  flags: Map<string, ScanFlag>
  show?: Partial<Record<GamesView, boolean>>
}

const shows = (actions: CardActions, key: GamesView) => actions.show?.[key] !== false

/** Kalshi's Yes or No price for an outcome. A side the scan flags as underestimated gets the pulsing yellow outline and its edge in the tooltip. */
export function TradeButton({ row, side, fallback, actions, label }: { row: FairRow | null; side: 'yes' | 'no'; fallback: number | null; actions: CardActions; label: string }) {
  const ask = row?.ask ?? fallback
  const added = row ? actions.inSlip.has(row.id) : false
  const flag = row ? actions.flags.get(row.id) : undefined
  const flagged = flag?.is_underestimated
  const odds = `Kalshi ${price(ask)} = ${implied(ask)} implied, pays ${payout(ask)} (${payoutAfterFee(ask)} after the fee)`
  const title = flagged ? `${flagText(flag)} | ${odds}` : row ? `${row.market}: ${odds}; model ${chance(row.modelP)}, edge ${points(row.edge)} pts, EV ${(row.ev * 100).toFixed(1)}%` : `${odds}. Kalshi price only: the analyzer has no model for this matchup`
  return <span className={`kpa-trade-wrap${flagged ? ' is-underestimated' : ''}`}>
    <button type="button" className={`kpa-trade is-${side}${added ? ' is-added' : ''}${flagged ? ' is-underestimated' : ''}`} disabled={!row || added} onClick={() => row && actions.onAdd(row)}
      aria-label={row ? `${added ? 'In slip' : 'Add'}: ${label} ${side === 'yes' ? 'Yes' : 'No'} at ${price(ask)}${flagged ? `, underestimated: ${flagText(flag)}` : ''}` : `${label} ${side === 'yes' ? 'Yes' : 'No'} ${price(ask)}, not modelled`}
      title={title}>
      <span>{side === 'yes' ? 'Yes' : 'No'}</span><b>{price(ask)}</b>{shows(actions, 'payout') ? <small className="kpa-trade-x">{payout(ask)}</small> : null}
    </button>
    {flagged ? <small className="kpa-ev-badge" aria-hidden>+EV {Math.round(flag.edge * 100)}pt</small> : null}
  </span>
}

function Outcome({ card, side, index, actions }: { card: EventCard; side: CardSide; index: number; actions: CardActions }) {
  const edge = side.yes ? side.yes.edge : null
  return <li className="kpa-out">
    <span className="kpa-out-dot" style={{ background: sideColor(card, index) }} aria-hidden/>
    <span className="kpa-out-name">
      <b>{side.short}</b>
      {side.name !== side.short ? <small>{side.name}</small> : null}
    </span>
    {card.state !== 'pre' && side.score !== null ? <span className="kpa-out-score">{side.score}</span> : null}
    <span className="kpa-out-chance">
      <b title="Kalshi's chance: the midpoint of the best bid and ask">{chance(side.chance)}{side.move !== null && Math.abs(side.move) >= 0.01 ? <small className={side.move > 0 ? 'kpa-up' : 'kpa-down'}>{side.move > 0 ? '▲' : '▼'}{Math.round(Math.abs(side.move) * 100)}</small> : null}</b>
      {shows(actions, 'model') && side.model !== null && card.priced ? <span className="kpa-out-model" title="The analyzer's probability, and its edge over Kalshi's Yes price">model {chance(side.model)}{edge !== null ? <em className={edge >= 0 ? 'kpa-up' : 'kpa-down'}> {points(edge)}</em> : null}</span> : null}
    </span>
    <span className="kpa-out-trade">
      <TradeButton row={side.yes} side="yes" fallback={side.ask} actions={actions} label={side.name}/>
      <TradeButton row={side.no} side="no" fallback={side.bid !== null ? 1 - side.bid : null} actions={actions} label={side.name}/>
    </span>
  </li>
}

/** One matchup as a Kalshi-style card: league and clock, each outcome with Kalshi's chance, the model and Yes and No prices, and the suggestion. */
export function MatchupCard({ card, now, actions }: { card: EventCard; now: number; actions: CardActions }) {
  const suggestion = card.suggestion
  const lines = mainLines(card)
  const flagged = card.sides.some(side => [side.yes, side.no].some(row => row && actions.flags.get(row.id)?.is_underestimated))
  return <article className={`kpa-card${suggestion ? ' is-suggested' : ''}${card.state === 'in' ? ' is-live' : ''}${flagged ? ' has-flag' : ''}`}>
    <header className="kpa-card-head">
      <span className="kpa-league">{card.leagueLabel}</span>
      {card.state === 'in' ? <span className="kpa-livepill"><i aria-hidden/>LIVE{card.detail ? ` · ${card.detail}` : ''}</span> : <span className="kpa-when">{when(card, now)}</span>}
      {suggestion ? <span className="kpa-suggest-pill"><Star size={11} aria-hidden/> Suggested{suggestion.grade ? ` · ${suggestion.grade}` : ''}</span> : null}
      <span className="kpa-spacer"/>
      {shows(actions, 'volume') ? <span className="kpa-vol" title="Contracts traded on Kalshi across this matchup's markets">{volume(card.volume)} vol</span> : null}
    </header>
    <button type="button" className="kpa-card-title" onClick={() => actions.onOpen(card)}>
      <span title={card.title}>{card.title}</span>
      <small title={card.subtitle || undefined}>{card.subtitle || '\u00a0'}</small>
      <ChevronRight size={15} aria-hidden/>
    </button>
    <div className="kpa-out-head" aria-hidden>
      <span/><span>Outcome</span>{card.state !== 'pre' ? <span/> : null}<span>Chance</span><span/>
    </div>
    <ul className={`kpa-outcomes${card.state !== 'pre' ? ' has-score' : ''}`}>
      {card.sides.map((side, index) => <Outcome key={side.key} card={card} side={side} index={index} actions={actions}/>)}
    </ul>
    {shows(actions, 'lines') && lines.length ? <div className="kpa-lines">
      {lines.map(line => <button key={line.row.id} type="button" className={`kpa-line${actions.flags.get(line.row.id)?.is_underestimated ? ' is-underestimated' : ''}`} disabled={actions.inSlip.has(line.row.id)} onClick={() => actions.onAdd(line.row)} title={`${line.row.market}: Kalshi ${price(line.row.ask)} (${implied(line.row.ask)}, pays ${payout(line.row.ask)}), model ${chance(line.row.modelP)}`}>
        <span>{line.label}</span><b>{line.row.market}</b><em>{price(line.row.ask)}</em>{shows(actions, 'payout') ? <small>{payout(line.row.ask)}</small> : null}
      </button>)}
    </div> : null}
    {shows(actions, 'lastPlay') && card.live?.lastPlay && card.state === 'in' ? <p className="kpa-lastplay" title={card.live.lastPlay}>{card.live.lastPlay}</p> : null}
    {suggestion && shows(actions, 'suggestion') ? <footer className="kpa-card-suggest">
      <div>
        <strong title={suggestion.headline}>{suggestion.headline}</strong>
        <span title={suggestion.reasons[0]}>{suggestion.reasons[0]}</span>
      </div>
      <InfoTip prefix="kpa" title="Why it is suggested" points={suggestionPoints(card)}/>
      <button type="button" className="kpa-btn is-accent" disabled={actions.inSlip.has(suggestion.row.id)} onClick={() => actions.onAdd(suggestion.row)}><Plus size={13} aria-hidden/> {actions.inSlip.has(suggestion.row.id) ? 'In slip' : `${suggestion.row.side === 'yes' ? 'Yes' : 'No'} ${price(suggestion.row.ask)} · ${payout(suggestion.row.ask)}`}</button>
    </footer> : !suggestion && !card.priced ? <p className="kpa-card-note">Kalshi's prices only: the analyzer has no rated matchup to model this one.</p> : null}
  </article>
}
