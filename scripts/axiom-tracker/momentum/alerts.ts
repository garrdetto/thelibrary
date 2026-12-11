import { CONFIG } from './config.js'
import type { MomentumGrade } from './score.js'

export type MomentumAlert = { mint: string; at: number; score: number; grade: MomentumGrade; marketCap: number | null; kind: 'first' | 'rescored' | 'doubled'; rugRisk: string }

type Streak = { lastCycle: number; count: number }
type Alerted = { at: number; score: number; marketCap: number | null }

const streaks = new Map<string, Streak>()
const alerted = new Map<string, Alerted>()

/**
 * Counts how many polling cycles in a row the coin has stayed elevated. One reading per cycle counts, and a reading below
 * the bar (or a skipped cycle) starts the count again, so a single-block spike never reaches an alert.
 */
export function notePersistence(mint: string, score: number, now: number) {
  const { cycleMs, elevatedScore } = CONFIG.persistence
  const cycle = Math.floor(now / cycleMs)
  const streak = streaks.get(mint) ?? { lastCycle: -2, count: 0 }
  if (score < elevatedScore) {
    streaks.set(mint, { lastCycle: cycle, count: 0 })
    return 0
  }
  if (cycle === streak.lastCycle) return streak.count
  const count = cycle === streak.lastCycle + 1 ? streak.count + 1 : 1
  streaks.set(mint, { lastCycle: cycle, count })
  return count
}

export const persistent = (cycles: number) => cycles >= CONFIG.persistence.cycles

/** Alerts once when a persistent coin reaches the alert score, then only again after +10 points or a doubled market cap. */
export function alertFor(mint: string, score: number, grade: MomentumGrade, marketCap: number | null, cycles: number, rugRisk: string, now: number): MomentumAlert | null {
  const rules = CONFIG.alerts
  if (score < rules.score || !persistent(cycles)) return null
  const last = alerted.get(mint)
  let kind: MomentumAlert['kind'] | null = null
  if (!last || now - last.at > rules.rememberMs) kind = 'first'
  else if (score >= last.score + rules.rescoreStep) kind = 'rescored'
  else if (marketCap !== null && last.marketCap !== null && last.marketCap > 0 && marketCap >= last.marketCap * rules.marketCapMultiple) kind = 'doubled'
  if (!kind) return null
  alerted.set(mint, { at: now, score, marketCap })
  return { mint, at: now, score, grade, marketCap, kind, rugRisk }
}

/** Loads the alerts already sent (from the tracker database) so a restart does not repeat them. */
export function rememberAlerts(rows: Array<{ mint: string; at: number; score: number; market_cap: number | null }>) {
  for (const row of rows) {
    const known = alerted.get(row.mint)
    if (!known || row.at > known.at) alerted.set(row.mint, { at: row.at, score: row.score, marketCap: row.market_cap })
  }
}

export function forgetAlertState(mint: string) {
  streaks.delete(mint)
}

export function resetAlertsForTests() {
  streaks.clear()
  alerted.clear()
}
