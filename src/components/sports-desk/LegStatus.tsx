import { SPORTS } from '@/lib/sports-desk/sports'
import type { Matchup } from '@/lib/sports-desk/types'
import { clock, startsIn } from './format'

export function legClock(matchup: Matchup | undefined, now: number) {
  if (!matchup) return ''
  const sport = SPORTS[matchup.sport]
  if (matchup.state === 'FINAL') return `FINAL ${matchup.live?.awayScore ?? 0}-${matchup.live?.homeScore ?? 0}`
  if (matchup.state === 'LIVE' && matchup.live) return `${clock(matchup.live.elapsed, matchup.live.total, sport.periods, sport.periodLabel, sport.periodSeconds, sport.id)} · ${matchup.live.awayScore}-${matchup.live.homeScore}`
  return startsIn(matchup.startsAt, now)
}

export function StateTag({ matchup }: { matchup: Matchup | undefined }) {
  if (!matchup) return null
  if (matchup.state === 'LIVE') return <span className="sdk-live-tag">LIVE</span>
  if (matchup.state === 'FINAL') return <span className="sdk-sport-tag">FINAL</span>
  return <span className="sdk-sport-tag">PRE</span>
}
