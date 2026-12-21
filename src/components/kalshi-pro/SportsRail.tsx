import type { ReactNode } from 'react'
import { CircleDot, LayoutGrid, LoaderCircle, Star, TriangleAlert } from 'lucide-react'
import { PRO_LEAGUES, SPORT_GROUPS, type ProLeague } from '@/lib/sports-desk/fair/leagues'

export type View = { kind: 'all' } | { kind: 'live' } | { kind: 'suggested' } | { kind: 'league'; league: string }

export interface LeagueStatus { share: number; error: string | null; loading: boolean }

interface Counts { total: Record<string, number>; live: Record<string, number>; allLive: number; suggested: number; all: number }

const same = (a: View, b: View) => a.kind === b.kind && (a.kind !== 'league' || (b.kind === 'league' && a.league === b.league))

/**
 * Kalshi-style sport navigation: Live, Suggested and All on top, then each sport with its leagues, their open matchup counts and a live dot.
 * On narrow screens the same items run as one scrolling row of chips.
 */
export function SportsRail({ view, onView, counts, status, loaded }: { view: View; onView: (view: View, league?: ProLeague) => void; counts: Counts; status: Record<string, LeagueStatus>; loaded: Set<string> }) {
  const item = (target: View, label: string, icon: ReactNode, count: number | null, extra?: ReactNode, league?: ProLeague) => <button key={target.kind === 'league' ? target.league : target.kind} type="button" className="kpa-rail-item" aria-current={same(view, target) ? 'page' : undefined} onClick={() => onView(target, league)}>
    {icon}<span className="kpa-rail-label">{label}</span>{extra}{count !== null ? <small>{count}</small> : null}
  </button>
  return <nav className="kpa-rail" aria-label="Sports">
    <div className="kpa-rail-top">
      {item({ kind: 'live' }, 'Live now', <span className={`kpa-rail-live${counts.allLive ? ' is-on' : ''}`} aria-hidden/>, counts.allLive)}
      {item({ kind: 'suggested' }, 'Suggested', <Star size={14} aria-hidden/>, counts.suggested)}
      {item({ kind: 'all' }, 'All sports', <LayoutGrid size={14} aria-hidden/>, counts.all)}
    </div>
    {SPORT_GROUPS.map(group => <div key={group} className="kpa-rail-group">
      <p>{group}</p>
      {PRO_LEAGUES.filter(league => league.group === group).map(league => {
        const state = status[league.key]
        const live = counts.live[league.key] ?? 0
        const extra = state?.loading ? <LoaderCircle size={12} className="spin" aria-label={`Loading ${Math.round(state.share * 100)}%`}/> : state?.error && !loaded.has(league.key) ? <TriangleAlert size={12} className="kpa-down" aria-label={state.error}/> : live ? <CircleDot size={12} className="kpa-live-ico" aria-label={`${live} live`}/> : null
        return item({ kind: 'league', league: league.key }, league.short === league.key ? league.key : league.short, null, loaded.has(league.key) ? counts.total[league.key] ?? 0 : null, extra, league)
      })}
    </div>)}
  </nav>
}
