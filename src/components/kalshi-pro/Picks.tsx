import type { FairRow } from '@/lib/sports-desk/fair/board'

export const kindLabel: Record<FairRow['kind'], string> = { winner: 'Winner', total: 'Total', spread: 'Spread', games: 'Games' }

export function startTime(at: number, state: FairRow['state']) {
  if (state === 'in') return 'Live'
  if (!Number.isFinite(at) || !at) return ''
  const date = new Date(at)
  const today = new Date()
  const sameDay = date.toDateString() === today.toDateString()
  return sameDay ? date.toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }) : date.toLocaleDateString([], { weekday: 'short', hour: 'numeric', minute: '2-digit' })
}
