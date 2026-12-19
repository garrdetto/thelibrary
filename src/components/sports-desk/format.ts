export const pct = (value: number, digits = 1) => Number.isFinite(value) ? `${(value * 100).toFixed(digits)}%` : '—'
export const signedPct = (value: number, digits = 1) => Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${(value * 100).toFixed(digits)}%` : '—'
export const cents = (value: number) => Number.isFinite(value) ? `${(value * 100).toFixed(value * 100 % 1 ? 1 : 0)}¢` : '—'
export const money = (value: number) => Number.isFinite(value) ? value.toLocaleString('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }) : '—'
export const signedMoney = (value: number) => `${value >= 0 ? '+' : '−'}${money(Math.abs(value))}`
export const fixed = (value: number, digits = 2) => Number.isFinite(value) ? value.toFixed(digits) : '—'
export const signed = (value: number, digits = 2) => Number.isFinite(value) ? `${value >= 0 ? '+' : ''}${value.toFixed(digits)}` : '—'
export const count = (value: number) => Math.round(value).toLocaleString('en-US')

export function clock(elapsed: number, total: number, periods: number, label: string, periodSeconds: number, sport: string) {
  if (elapsed >= total) return 'FINAL'
  if (sport === 'MLB') {
    const outs = Math.floor(elapsed / 60)
    const inning = Math.floor(outs / 6) + 1
    const half = outs % 6 < 3 ? 'TOP' : 'BOT'
    return `${half} ${Math.min(inning, periods)}`
  }
  const period = Math.min(Math.floor(elapsed / periodSeconds) + 1, periods)
  const left = Math.max(0, periodSeconds - (elapsed - (period - 1) * periodSeconds))
  return `${label}${period} ${Math.floor(left / 60)}:${String(Math.floor(left % 60)).padStart(2, '0')}`
}

export function startsIn(at: number, now: number) {
  const minutes = Math.max(0, Math.round((at - now) / 60000))
  return minutes < 60 ? `in ${minutes}m` : `in ${Math.floor(minutes / 60)}h ${minutes % 60}m`
}
