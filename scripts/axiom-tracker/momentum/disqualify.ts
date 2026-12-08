import { CONFIG, type RegimeProfile } from './config.js'
import type { MomentumDerived } from './derive.js'
import type { MomentumStatic } from './rolling-state.js'

export type Authorities = { mint: boolean | null; freeze: boolean | null }

export type Disqualified = { code: string; reason: string }

const pumpLaunch = /pump$/
const burnsOnMigration = /pump\s*(amm|swap)/i

export const onBondingCurve = (fixed: MomentumStatic) => fixed.column !== 'migrated'

/** Mint and freeze authority: pump.fun launches have both revoked by the launch program; others need an on-chain or Axiom reading. */
export function authoritiesFor(mint: string, read: Authorities | null): Authorities {
  if (pumpLaunch.test(mint)) return { mint: false, freeze: false }
  return read ?? { mint: null, freeze: null }
}

/** Risks the feed cannot settle either way; they never zero a coin but are named in the rug-risk summary. */
export function unverified(fixed: MomentumStatic, authorities: Authorities) {
  const notes: string[] = []
  if (authorities.mint === null || authorities.freeze === null) notes.push('mint/freeze authority not read yet')
  if (!onBondingCurve(fixed) && !burnsOnMigration.test(fixed.protocol ?? '')) notes.push(`LP lock not readable on ${fixed.protocol ?? 'this pool'}`)
  return notes
}

/** The first hard disqualifier the coin trips, or null. Any one of these makes the momentum score 0. */
export function disqualify(fixed: MomentumStatic, derived: MomentumDerived, authorities: Authorities, profile: RegimeProfile): Disqualified | null {
  const rules = CONFIG.disqualify
  if (authorities.mint === true) return { code: 'mint-authority', reason: 'Mint authority is still active' }
  if (authorities.freeze === true) return { code: 'freeze-authority', reason: 'Freeze authority is still active' }
  if (fixed.bundlers !== null && fixed.bundlers > rules.bundlersAbove) return { code: 'bundled', reason: `Bundlers hold ${fixed.bundlers.toFixed(1)}% (limit ${rules.bundlersAbove}%)` }
  if (fixed.fresh !== null && fixed.fresh > rules.freshAbove) return { code: 'fresh-wallets', reason: `Fresh wallets hold ${fixed.fresh.toFixed(1)}% (limit ${rules.freshAbove}%)` }
  if (fixed.top10 !== null && fixed.top10 > rules.top10Above) return { code: 'top10', reason: `Top 10 hold ${fixed.top10.toFixed(1)}% (limit ${rules.top10Above}%)` }
  if (derived.turnover15m !== null && derived.turnover15m > profile.washTurnover && derived.holders !== null && derived.holders < profile.washMakers) {
    return { code: 'wash-trading', reason: `15m volume is ${derived.turnover15m.toFixed(1)}x liquidity with only ${derived.holders} holders` }
  }
  if (derived.sameBuyShare !== null && derived.sameBuyShare > rules.sameBuyShare) {
    return { code: 'bot-sizes', reason: `${Math.round(derived.sameBuyShare * 100)}% of buys are the same ${derived.sameBuySol} SOL` }
  }
  if (derived.dustShare !== null && derived.dustShare > rules.dustShare) {
    return { code: 'dust', reason: `${Math.round(derived.dustShare * 100)}% of buys are under $${rules.dustUsd}` }
  }
  if (derived.dustShare === null && derived.avgBuyUsd5m !== null && derived.buys5m !== null && derived.buys5m >= 40 && derived.avgBuyUsd5m < rules.dustUsd) {
    return { code: 'dust', reason: `${derived.buys5m} buys in 5m average $${derived.avgBuyUsd5m.toFixed(2)}` }
  }
  return null
}
