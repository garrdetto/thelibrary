import type { FairEvent, LeagueDiagnostics } from '@/lib/sports-desk/fair/board'
import { fixed, pct } from '../sports-desk/format'
import { startTime } from './Picks'
import type { ProjectionsView } from './views'

/** Every open matchup the scoring model simulated: projected score, total and margin, and the win probabilities behind every price. */
export function Projections({ events, diagnostics, show }: { events: FairEvent[]; diagnostics: LeagueDiagnostics[]; show: Record<ProjectionsView, boolean> }) {
  const headers = ['LEAGUE', 'MATCHUP', 'STATUS', 'PROJECTED', 'TOTAL', 'MARGIN', 'AWAY', 'DRAW', 'HOME', ...(show.modelSim ? ['MODEL / SIM'] : []), ...(show.adjustments ? ['ADJUSTMENTS'] : [])]
  return <div className="kpa-table-panel">
    <div className="kpa-table-wrap">
      <table className="kpa-table">
        <thead><tr>
          {headers.map((label, index) => <th key={label} className={index <= 3 || label === 'ADJUSTMENTS' ? 'is-left' : undefined}><button type="button" tabIndex={-1}>{label}</button></th>)}
        </tr></thead>
        <tbody>{events.map(event => <tr key={`${event.league}-${event.id}`}>
          <td className="is-left"><span className="kpa-tag">{event.leagueLabel}</span></td>
          <td className="is-left" title={`${event.away.name} at ${event.home.name}`}>{event.label}</td>
          <td className="is-left">{event.state === 'in' ? <span className="kpa-live">{event.detail || 'LIVE'} · {event.away.score}-{event.home.score}</span> : startTime(event.startsAt, event.state)}</td>
          <td className="is-left">{event.away.abbr} {fixed(event.projAway, 1)} – {fixed(event.projHome, 1)} {event.home.abbr}</td>
          <td>{fixed(event.projTotal, 1)} <small className="kpa-dim">±{fixed(event.totalSd, 1)}</small></td>
          <td>{event.projHome >= event.projAway ? event.home.abbr : event.away.abbr} {fixed(Math.abs(event.projHome - event.projAway), 1)}</td>
          <td>{pct(event.pAway, 0)}</td>
          <td>{event.pDraw ? pct(event.pDraw, 0) : '—'}</td>
          <td>{pct(event.pHome, 0)}</td>
          {show.modelSim ? <td className="kpa-dim" title="Home win: the desk's trained model, then the scoring simulation; the price uses 60/40 of the two">{event.stackHome !== null ? `${pct(event.stackHome, 0)} / ${pct(event.simHome, 0)}` : `— / ${pct(event.simHome, 0)}`}</td> : null}
          {show.adjustments ? <td className="is-left kpa-dim kpa-cell-clip" title={event.factors.join(' · ')}>{event.factors.join(' · ')}</td> : null}
        </tr>)}</tbody>
      </table>
    </div>
    {show.fit && diagnostics.length ? <div className="kpa-diag">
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
