import type { FairEvent, LeagueDiagnostics } from '@/lib/sports-desk/fair/board'
import { fixed, pct } from '../sports-desk/format'
import type { Shown } from './display'
import { startTime } from './Picks'

/** Every open matchup the scoring model simulated: projected score, total and margin, and the win probabilities behind every price. */
const COLUMNS: { label: string; key: string | null; left?: boolean }[] = [
  { label: 'LEAGUE', key: null, left: true }, { label: 'MATCHUP', key: null, left: true }, { label: 'STATUS', key: 'status', left: true }, { label: 'PROJECTED', key: 'projected', left: true },
  { label: 'TOTAL', key: 'total' }, { label: 'MARGIN', key: 'margin' }, { label: 'AWAY', key: 'chances' }, { label: 'DRAW', key: 'chances' }, { label: 'HOME', key: 'chances' },
  { label: 'MODEL / SIM', key: 'modelSim' }, { label: 'ADJUSTMENTS', key: 'adjustments', left: true },
]

export function Projections({ events, diagnostics, shown }: { events: FairEvent[]; diagnostics: LeagueDiagnostics[]; shown: Shown }) {
  const on = (key: string) => shown(key)
  return <div className="kpa-table-panel">
    <div className="kpa-table-wrap">
      <table className="kpa-table">
        <thead><tr>
          {COLUMNS.filter(column => !column.key || on(column.key)).map(column => <th key={column.label} className={column.left ? 'is-left' : undefined}><button type="button" tabIndex={-1}>{column.label}</button></th>)}
        </tr></thead>
        <tbody>{events.map(event => <tr key={`${event.league}-${event.id}`}>
          <td className="is-left"><span className="kpa-tag">{event.leagueLabel}</span></td>
          <td className="is-left kpa-cell-clip" title={`${event.away.name} at ${event.home.name}`}>{event.label}</td>
          {on('status') ? <td className="is-left">{event.state === 'in' ? <span className="kpa-live">{event.detail || 'LIVE'} · {event.away.score}-{event.home.score}</span> : startTime(event.startsAt, event.state)}</td> : null}
          {on('projected') ? <td className="is-left">{event.away.abbr} {fixed(event.projAway, 1)} – {fixed(event.projHome, 1)} {event.home.abbr}</td> : null}
          {on('total') ? <td>{fixed(event.projTotal, 1)} <small className="kpa-dim">±{fixed(event.totalSd, 1)}</small></td> : null}
          {on('margin') ? <td>{event.projHome >= event.projAway ? event.home.abbr : event.away.abbr} {fixed(Math.abs(event.projHome - event.projAway), 1)}</td> : null}
          {on('chances') ? <><td>{pct(event.pAway, 0)}</td><td>{event.pDraw ? pct(event.pDraw, 0) : '—'}</td><td>{pct(event.pHome, 0)}</td></> : null}
          {on('modelSim') ? <td className="kpa-dim" title="Home win: the desk's trained model, then the scoring simulation; the price uses 60/40 of the two">{event.stackHome !== null ? `${pct(event.stackHome, 0)} / ${pct(event.simHome, 0)}` : `— / ${pct(event.simHome, 0)}`}</td> : null}
          {on('adjustments') ? <td className="is-left kpa-dim">{event.factors.join(' · ')}</td> : null}
        </tr>)}</tbody>
      </table>
    </div>
    {on('diagnostics') && diagnostics.length ? <div className="kpa-diag">
      <p className="kpa-label">Model fit by league</p>
      <ul>{diagnostics.map(item => <li key={item.league}>
        <b>{item.league}</b>: {item.league === 'ATP' || item.league === 'WTA'
          ? `${item.games} matches, ${item.teams} players, game-share scale ${Math.round(item.average)}, k ${item.homeEdge.toFixed(5)} serve points per Elo.`
          : `${item.games} results, ${item.teams} teams, ${fixed(item.average, 2)} per team per game, home edge ${pct(item.homeEdge, 1)}, ${Number.isFinite(item.phi) ? `Negative Binomial size ${fixed(item.phi, 1)}` : 'Poisson spread'}.`}
        {item.note ? ` ${item.note}` : ''}
      </li>)}</ul>
    </div> : null}
  </div>
}
