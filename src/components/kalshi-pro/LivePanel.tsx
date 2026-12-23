import { Radio } from 'lucide-react'
import { americanOdds, liveOddsCounts, type LiveOddsLine } from '@/lib/sports-desk/fair/live-odds'
import { PRO_LEAGUES, SPORT_GROUPS, type ProLeague, type SportGroup } from '@/lib/sports-desk/fair/leagues'
import type { Shown } from './display'
import { InfoTip } from './Popover'
import { chance } from './ui'

interface Props {
  lines: LiveOddsLine[]
  off: Set<string>
  onSport: (sport: SportGroup, on: boolean) => void
  showAll: boolean
  onShowAll: (value: boolean) => void
  loaded: Set<string>
  loading: Set<string>
  onLoad: (league: ProLeague) => void
  onOpen: (cardId: string) => void
  shown: Shown
}

const GRADE_LABEL = { breakout: 'Breakout', watch: 'Watch', steady: 'Steady' } as const

function Odds({ value, american }: { value: number | null; american: boolean }) {
  return <span className="kpa-lodds-odds"><b>{chance(value)}</b>{american ? <small>{americanOdds(value)}</small> : null}</span>
}

function Change({ value, label }: { value: number | null; label: string }) {
  if (value === null) return <span className="kpa-faint">—</span>
  const move = Math.round(value * 100)
  if (move === 0) return <span className="kpa-faint" title={label}>0</span>
  return <span className={move > 0 ? 'kpa-up' : 'kpa-down'} title={label}>{move > 0 ? '▲' : '▼'}{Math.abs(move)}</span>
}

/**
 * Live odds: every outcome in play in the chosen sports, as odds only (Kalshi's chance at the start and now, and the research projection before
 * the start and now), ranked by how likely the research says the odds are to break out upward, with the research behind each on hover.
 */
export function LivePanel({ lines, off, onSport, showAll, onShowAll, loaded, loading, onLoad, onOpen, shown }: Props) {
  const counts = liveOddsCounts(lines)
  const inSports = lines.filter(line => !off.has(line.group))
  const visible = showAll ? inSports : inSports.filter(line => line.grade !== 'steady')
  const unloaded = PRO_LEAGUES.filter(league => !off.has(league.group) && !loaded.has(league.key))
  const american = shown('american')
  return <div className="kpa-live-panel">
    {shown('intro') ? <p className="kpa-note">
      Every outcome in play, ranked by how likely the research says its odds are to break out. <b>Start</b> is the odds before the matchup began, <b>Now</b> the current odds, and <b>Research</b> what the analyzer projected before the start and projects now from the live score. <b>Breakout</b> means the research now sits 7 or more points above the current odds and it backed this side before the start too; <b>Watch</b> means it sits above them. Hover the (i) for the research behind each one.
    </p> : null}
    <div className="kpa-live-sports" role="group" aria-label="Sports shown">
      {SPORT_GROUPS.map(sport => {
        const on = !off.has(sport)
        const count = counts[sport]
        return <button key={sport} type="button" className="kpa-live-sport" aria-pressed={on} onClick={() => onSport(sport, !on)} title={on ? `Hide ${sport}` : `Show ${sport}`}>
          <span className="kpa-live-switch" aria-hidden/>{sport}<small>{count ? `${count.live} live` : '0 live'}</small>
        </button>
      })}
      <label className="kpa-live-only"><input type="checkbox" checked={showAll} onChange={event => onShowAll(event.target.checked)}/> Show every outcome</label>
    </div>
    {unloaded.length ? <div className="kpa-live-load">
      <small className="kpa-faint">Not loaded yet:</small>
      {unloaded.map(league => <button key={league.key} type="button" className="kpa-btn kpa-mini" disabled={loading.has(league.key)} onClick={() => onLoad(league)} title={`Load ${league.label}`}>{loading.has(league.key) ? 'Loading…' : league.short}</button>)}
    </div> : null}
    {!visible.length ? <p className="kpa-empty"><Radio size={15} aria-hidden/> {inSports.length ? 'No live outcome in the sports shown has research above its current odds right now. Tick “Show every outcome” to see them all.' : 'Nothing is in play in the sports shown right now. Live matchups appear here as they start.'}</p> : <div className="kpa-table-wrap kpa-lodds-wrap">
      <table className="kpa-table kpa-lodds">
        <thead><tr>
          <th className="is-left" scope="col">#</th>
          <th className="is-left" scope="col">Matchup</th>
          <th className="is-left" scope="col">Outcome</th>
          <th scope="col" title="Kalshi's odds before the start (its price 24 hours earlier)">Start</th>
          <th scope="col" title="Kalshi's odds now">Now</th>
          <th scope="col" title="Points the odds have moved since the start">Change</th>
          {shown('pre') ? <th scope="col" title="The research projection before the start: recent form, injuries, rest and weather">Research before</th> : null}
          <th scope="col" title="The research projection now: the time left simulated from the current score">Research now</th>
          <th scope="col" title="Points the research now sits above (or below) the current odds">Room</th>
          <th scope="col">Rating</th>
          <th scope="col"><span className="kpa-sr">Research</span></th>
        </tr></thead>
        <tbody>
          {visible.map((line, index) => <tr key={line.id} className={line.grade === 'breakout' ? 'is-dog' : undefined}>
            <td className="is-left kpa-faint">{index + 1}</td>
            <td className="is-left kpa-lodds-match">
              <button type="button" className="kpa-linkish" onClick={() => onOpen(line.card.id)} title={line.card.title}>{line.card.title}</button>
              <small title={line.card.detail || 'Live'}>{line.card.leagueLabel} · {line.card.sides.filter(side => side.score !== null).map(side => `${side.short} ${side.score}`).join('–') || 'Live'}{line.card.detail ? ` · ${line.card.detail}` : ''}</small>
            </td>
            <td className="is-left kpa-cell-clip" title={line.label}>{line.label}{line.underdog ? <> <span className="kpa-tag is-dog">underdog</span></> : null}</td>
            <td><Odds value={line.start} american={american}/></td>
            <td><Odds value={line.now} american={american}/></td>
            <td><Change value={line.move} label="Since the start"/></td>
            {shown('pre') ? <td>{chance(line.preModel)}</td> : null}
            <td><b>{chance(line.liveModel)}</b></td>
            <td><Change value={line.room} label="Research now minus the current odds"/></td>
            <td><span className={`kpa-tag${line.grade === 'breakout' ? ' is-dog' : line.grade === 'watch' ? '' : ' is-soft'}`}>{GRADE_LABEL[line.grade]}</span></td>
            <td><InfoTip hover title={line.headline} points={line.reasons} label="Research behind these odds"/></td>
          </tr>)}
        </tbody>
      </table>
    </div>}
  </div>
}
