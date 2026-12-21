import { LoaderCircle, TriangleAlert } from 'lucide-react'
import type { DeskState } from '@/lib/sports-desk/market'
import type { RealSport } from '@/lib/sports-desk/realBoard'
import { SPORT_IDS } from '@/lib/sports-desk/sports'
import type { SportId } from '@/lib/sports-desk/types'

interface Props {
  real: Partial<Record<SportId, RealSport>>
  errors: Partial<Record<SportId, string>>
  progress: { sport: SportId; share: number } | null
  desk: DeskState
}

export function RealBanner({ real, errors, progress, desk }: Props) {
  const rows = SPORT_IDS.map(sport => {
    const item = real[sport]
    if (errors[sport]) return { sport, text: errors[sport]!, bad: true }
    if (!item) return { sport, text: progress?.sport === sport ? `reading ESPN… ${Math.round(progress.share * 100)}%` : 'waiting', bad: false }
    const open = desk.matchups.filter(matchup => matchup.sport === sport && matchup.state !== 'FINAL')
    const priced = open.filter(matchup => matchup.book.yes.length || matchup.book.no.length).length
    const tail = item.marketError ? ' · Kalshi unavailable' : ''
    return { sport, text: `${open.length} open on ESPN, ${priced} priced on Kalshi · rated on ${item.book.games} results${item.book.model.bags.length ? '' : ' (prior only)'}${tail}`, bad: false }
  })
  return <div className="sdk-section" style={{ marginBottom: 10 }}>
    <p className="sdk-note">Real teams: Glicko-2 and opponent-adjusted last-five scoring from ESPN&apos;s final scores, priced on Kalshi&apos;s live books and refreshed every 15 seconds. ESPN&apos;s feed is unofficial and can change. Injuries move a team by a rule of thumb, 25 Elo per player out.</p>
    <div className="sdk-kv">
      {rows.map(row => <span key={row.sport} className={row.bad ? 'sdk-amber' : undefined}>
        {progress?.sport === row.sport ? <LoaderCircle size={10} className="spin" aria-hidden/> : row.bad ? <TriangleAlert size={10} aria-hidden/> : null} {row.sport} <b style={{ float: 'none', marginLeft: 4, fontWeight: 400 }}>{row.text}</b>
      </span>)}
    </div>
  </div>
}
