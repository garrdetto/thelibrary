import type { RadarMomentum } from '@/lib/axiom-radar-types'

export function MomentumGradeBadge({ momentum }: { momentum: RadarMomentum | null }) {
  if (!momentum) return <span className="radar-momentum-badge none" aria-label="No momentum reading yet">—</span>
  const tier = momentum.disqualified ? 'dq' : momentum.grade ? momentum.grade.toLowerCase() : 'low'
  return <span className={`radar-momentum-badge ${tier}`} aria-label={`Momentum ${momentum.score}${momentum.grade ? `, grade ${momentum.grade}` : ''}${momentum.disqualified ? ', disqualified' : ''}`}>
    <strong className="tabular">{momentum.score}</strong>{momentum.grade && <small>{momentum.grade}</small>}{momentum.disqualified && <small>DQ</small>}
  </span>
}
