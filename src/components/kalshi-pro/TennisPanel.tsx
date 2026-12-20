import { useState } from 'react'
import { Plus } from 'lucide-react'
import type { FairRow, TennisCard } from '@/lib/sports-desk/fair/board'
import type { Last10 } from '@/lib/sports-desk/fair/tennis'
import { cents, pct, signed } from '../sports-desk/format'
import { startTime } from './Picks'

function LastTenTable({ name, last }: { name: string; last: Last10 }) {
  const [wonHard, lostHard] = last.surfaceRecord.hard
  return <div className="kpa-last10">
    <p className="kpa-label">{name}: last {last.rows.length}</p>
    <div className="kpa-kv">
      <span>Record <b>{last.wins}-{last.rows.length - last.wins}</b></span>
      <span title="Weighted mean of game share minus the share the ratings expected">Form <b className={last.form >= 0 ? 'kpa-up' : 'kpa-down'}>{signed(last.form * 100, 1)} pts</b></span>
      <span>Opp. Elo <b>{last.opponentElo || '—'}</b></span>
      <span>Games ± <b>{last.gameDiff >= 0 ? '+' : ''}{last.gameDiff}</b></span>
      <span title="Estimated from games won; ESPN has no serve stats">Hold ≈ <b>{pct(last.holdEstimate, 0)}</b></span>
      <span title="Estimated from games won; ESPN has no serve stats">Break ≈ <b>{pct(last.breakEstimate, 0)}</b></span>
      <span>Hard <b>{wonHard}-{lostHard}</b></span>
      <span>Clay / grass / indoor <b>{last.surfaceRecord.clay.join('-')} · {last.surfaceRecord.grass.join('-')} · {last.surfaceRecord.indoor.join('-')}</b></span>
    </div>
    {last.rows.length ? <div className="kpa-table-wrap">
      <table className="kpa-table is-compact">
        <thead><tr><th className="is-left"><button type="button" tabIndex={-1}>OPPONENT</button></th><th><button type="button" tabIndex={-1}>ELO</button></th><th><button type="button" tabIndex={-1}>W/L</button></th><th className="is-left"><button type="button" tabIndex={-1}>SCORE</button></th><th><button type="button" tabIndex={-1} title="Share of games won">GMS</button></th><th><button type="button" tabIndex={-1} title="Share the ratings expected">EXP</button></th><th><button type="button" tabIndex={-1} title="Weight in the form average">W</button></th></tr></thead>
        <tbody>{last.rows.map(row => <tr key={row.matchId} title={`${row.tournament} · ${row.surface}`}>
          <td className="is-left">{row.opponent}</td>
          <td>{row.opponentElo}</td>
          <td className={row.won ? 'kpa-up' : 'kpa-down'}>{row.won ? 'W' : 'L'}</td>
          <td className="is-left">{row.score}</td>
          <td className={row.residual >= 0 ? 'kpa-up' : 'kpa-down'}>{pct(row.gameShare, 0)}</td>
          <td className="kpa-dim">{pct(row.expectedShare, 0)}</td>
          <td className="kpa-dim">{row.weight.toFixed(2)}</td>
        </tr>)}</tbody>
      </table>
    </div> : <p className="kpa-note">No finished match in the window.</p>}
  </div>
}

export function TennisPanel({ cards, rows, onAdd, inSlip }: { cards: TennisCard[]; rows: FairRow[]; onAdd: (row: FairRow) => void; inSlip: Set<string> }) {
  const [open, setOpen] = useState<string | null>(null)
  const [dogsOnly, setDogsOnly] = useState(false)
  const shown = dogsOnly ? cards.filter(card => card.underdog) : cards
  if (!cards.length) return <p className="kpa-note">ESPN lists no ATP or WTA singles match in the next few days. The tour calendar starts again in the last days of December.</p>
  return <div className="kpa-tennis">
    <div className="kpa-toolbar">
      <label className="kpa-check"><input type="checkbox" checked={dogsOnly} onChange={event => setDogsOnly(event.target.checked)}/> Underdogs the model rates well above their price</label>
      <span className="kpa-dim">{shown.length} matches</span>
    </div>
    {shown.map(card => {
      const pA = card.prediction.pA
      const sideRows = rows.filter(row => row.eventId === card.id && row.kind === 'winner' && row.side === 'yes')
      const expanded = open === card.id
      return <article key={card.id} className={`kpa-match${card.underdog ? ' is-dog' : ''}`}>
        <button type="button" className="kpa-match-head" aria-expanded={expanded} onClick={() => setOpen(expanded ? null : card.id)}>
          <span className="kpa-tag">{card.league}</span>
          <span className="kpa-dim">{card.tournament} · {card.surface} · {card.round} · {startTime(card.startsAt, card.state)}</span>
          {card.underdog ? <span className="kpa-tag is-dog">UNDERDOG VALUE: {card.underdog === 1 ? card.p1 : card.p2}</span> : null}
        </button>
        <div className="kpa-match-body">
          {[{ name: card.p1, p: pA, ask: card.ask1, elo: card.prediction.eloA, form: card.prediction.formEloA }, { name: card.p2, p: 1 - pA, ask: card.ask2, elo: card.prediction.eloB, form: card.prediction.formEloB }].map(player => <div key={player.name} className="kpa-player">
            <strong>{player.name}</strong>
            <span className="kpa-dim">Elo {Math.round(player.elo)} · form {player.form >= 0 ? '+' : ''}{Math.round(player.form)}</span>
            <span>Model <b>{Math.round(player.p * 100)}¢</b> ({pct(player.p, 0)}) vs Kalshi <b>{player.ask !== null ? cents(player.ask) : '—'}</b>{player.ask !== null ? <span className={player.p - player.ask >= 0 ? 'kpa-up' : 'kpa-down'}> {player.p - player.ask >= 0 ? '+' : ''}{((player.p - player.ask) * 100).toFixed(1)} pts</span> : null}</span>
          </div>)}
          <div className="kpa-player">
            <span className="kpa-dim">Serve points {pct(card.prediction.serveA, 1)} / {pct(card.prediction.serveB, 1)} · H2H {card.prediction.h2h.wins}-{card.prediction.h2h.losses}{card.prediction.h2h.shift ? ` (${card.prediction.h2h.shift >= 0 ? '+' : ''}${Math.round(card.prediction.h2h.shift)} Elo)` : ''}</span>
            <span className="kpa-dim">Sets {card.prediction.setScores.slice(0, 4).map(item => `${item.score} ${Math.round(item.share * 100)}%`).join(' · ')} · {card.prediction.gamesMean.toFixed(1)} games</span>
            <span>{sideRows.map(row => <button key={row.id} type="button" className="kpa-btn kpa-mini" disabled={inSlip.has(row.id)} onClick={() => onAdd(row)}><Plus size={11} aria-hidden/> {row.market}</button>)}</span>
          </div>
        </div>
        {expanded ? <div className="kpa-split">
          <LastTenTable name={card.p1} last={card.last1}/>
          <LastTenTable name={card.p2} last={card.last2}/>
        </div> : null}
      </article>
    })}
  </div>
}
