import { CONFIG, type MomentumRegime, type RegimeProfile } from './config.js'
import type { MomentumDerived } from './derive.js'
import type { Disqualified } from './disqualify.js'
import type { MomentumStatic } from './rolling-state.js'

export type MomentumGrade = 'S' | 'A' | 'B' | null

export type MomentumPoints = { key: string; label: string; points: number; max: number; note: string }

export type MomentumResult = {
  score: number
  grade: MomentumGrade
  regime: MomentumRegime | null
  disqualified: Disqualified | null
  positives: MomentumPoints[]
  penalties: MomentumPoints[]
  rugRisk: string
}

const clamp01 = (value: number) => Math.max(0, Math.min(1, value))
const round1 = (value: number) => Math.round(value * 10) / 10
const fmt = (value: number | null, digits = 1) => value === null ? '—' : value.toFixed(digits)

/**
 * Which preset scores the coin. A chosen preset takes only coins inside its stage and market cap band. AUTO puts every
 * bonding-curve coin in the trenches and every migrated coin up to the runner cap in the runners, so no coin falls in the gap.
 */
export function regimeFor(fixed: MomentumStatic, marketCap: number | null): MomentumRegime | null {
  const stageFits = (profile: RegimeProfile) => !(profile.bondingCurveOnly && fixed.column === 'migrated') && !(profile.migratedOnly && fixed.column !== 'migrated')
  if (CONFIG.regime !== 'AUTO') {
    const profile: RegimeProfile = CONFIG.profiles[CONFIG.regime]
    return stageFits(profile) && (marketCap === null || (marketCap >= profile.marketCapMin && marketCap <= profile.marketCapMax)) ? CONFIG.regime : null
  }
  if (fixed.column !== 'migrated') return 'EARLY_TRENCHES'
  return marketCap === null || marketCap <= CONFIG.profiles.BONDED_RUNNERS.marketCapMax ? 'BONDED_RUNNERS' : null
}

export function positivePoints(fixed: MomentumStatic, derived: MomentumDerived, profile: RegimeProfile): MomentumPoints[] {
  const weights = CONFIG.positives
  const velocity = derived.buyerVelocity5m
  let buyerPoints = 0
  let buyerNote = 'not enough history yet'
  if (velocity !== null) {
    const activity = clamp01((velocity - profile.minBuyerVelocity) / Math.max(1, profile.fullBuyerVelocity - profile.minBuyerVelocity))
    const baseline = derived.buyerVelocityBaseline
    const lift = baseline === null ? 0.5 : clamp01(Math.log2(Math.max(1, velocity / Math.max(profile.baselineFloor, baseline))) / 2)
    const steady = derived.buyerSteadiness ?? 0.5
    const accel = derived.buyerAcceleration === null ? 0.5 : clamp01((derived.buyerAcceleration - 0.8) / 1.2)
    buyerPoints = weights.buyerVelocity * activity * (0.35 * lift + 0.4 * steady + 0.25 * accel)
    buyerNote = `${fmt(velocity)} new holders/min vs ${fmt(baseline)} baseline, steady ${fmt(steady, 2)}, accel ${fmt(derived.buyerAcceleration, 2)}x`
  }

  let volumePoints = 0
  let volumeNote = 'needs 15 min of volume history'
  if (derived.volumeRatio !== null) {
    const ratio = clamp01((derived.volumeRatio - 1) / (weights.volumeRatioFull - 1))
    const absorbed = derived.aboveVwap === null ? 0.5 : derived.aboveVwap ? 1 : 0.3
    volumePoints = weights.volumeAbsorption * ratio * absorbed
    volumeNote = `5m volume ${fmt(derived.volumeRatio)}x the hour's average, ${derived.aboveVwap === null ? 'VWAP unknown' : derived.aboveVwap ? 'holding above VWAP' : 'below VWAP'}`
  }

  const kols = Math.min(2, fixed.kols ?? 0) / 2
  const pros = clamp01(((fixed.proTraders ?? 0) - 3) / 12)
  const dumping = derived.proTradersDrop5m !== null && derived.proTradersDrop5m > 0.3
  const smartPoints = dumping ? 0 : weights.smartMoney * (0.5 * kols + 0.5 * pros)
  const smartNote = dumping ? `pro traders cut their share ${Math.round((derived.proTradersDrop5m ?? 0) * 100)}% in 5m` : `${fixed.kols ?? 0} KOLs, pro traders hold ${fmt(fixed.proTraders)}%`

  let flowPoints = 0
  let flowNote = 'too few trades'
  const flow = derived.orderFlowRatio
  if (flow !== null) {
    const { orderFlowLow: low, orderFlowHigh: high } = weights
    const share = flow < 1 ? 0 : flow < low ? (flow - 1) / (low - 1) : flow <= high ? 1 : flow <= 4 ? 1 - (flow - high) / (4 - high) * 0.67 : 0.2
    flowPoints = weights.orderFlow * share
    flowNote = `${fmt(flow, 2)} buys per sell over 5m`
  }

  const followers = fixed.twitterFollowers ?? 0
  const socialPoints = fixed.imageReused ? 0 : Math.min(weights.social, (fixed.twitter ? 4 : 0) + (fixed.telegram ? 2 : 0) + (fixed.website ? 2 : 0) + (followers >= 1_000 ? 2 : 0))
  const socialNote = fixed.imageReused ? 'image reused from another coin' : [fixed.twitter && 'X', fixed.telegram && 'Telegram', fixed.website && 'website'].filter(Boolean).join(', ') || 'no socials'

  return [
    { key: 'buyerVelocity', label: 'Organic buyer velocity', points: round1(buyerPoints), max: weights.buyerVelocity, note: buyerNote },
    { key: 'volumeAbsorption', label: 'Volume acceleration & absorption', points: round1(volumePoints), max: weights.volumeAbsorption, note: volumeNote },
    { key: 'smartMoney', label: 'Smart money inflow', points: round1(smartPoints), max: weights.smartMoney, note: smartNote },
    { key: 'orderFlow', label: 'Order-flow balance', points: round1(flowPoints), max: weights.orderFlow, note: flowNote },
    { key: 'social', label: 'Socials & narrative', points: round1(socialPoints), max: weights.social, note: socialNote },
  ]
}

export function penaltyPoints(fixed: MomentumStatic, derived: MomentumDerived): MomentumPoints[] {
  const rules = CONFIG.penalties
  const overhang = (fixed.snipers ?? 0) + (fixed.insiders ?? 0) + (fixed.dev ?? 0)
  const overhangPoints = rules.overhang * clamp01((overhang - rules.overhangFrom) / (rules.overhangFull - rules.overhangFrom))

  let exhaustionPoints = 0
  let exhaustionNote = 'no blow-off'
  if (derived.rise10m !== null && derived.retrace10m !== null && derived.rise10m > 1) {
    exhaustionPoints = rules.exhaustion * clamp01((derived.rise10m - 1) / (rules.exhaustionRise - 1)) * clamp01(derived.retrace10m / rules.exhaustionRetrace)
    exhaustionNote = `+${Math.round(derived.rise10m * 100)}% in 10m, ${Math.round(derived.retrace10m * 100)}% off the peak`
  }

  const distributionPoints = derived.distributionSteps >= 2 ? rules.distribution : derived.distributionSteps === 1 ? rules.distribution * 0.4 : 0
  const top10 = fixed.top10 ?? 0
  const top10Points = rules.top10 * clamp01((top10 - rules.top10From) / (CONFIG.disqualify.top10Above - rules.top10From)) ** 2
  return [
    { key: 'overhang', label: 'Sniper/insider/dev overhang', points: round1(overhangPoints), max: rules.overhang, note: `${overhang.toFixed(1)}% combined` },
    { key: 'exhaustion', label: 'Parabolic exhaustion', points: round1(exhaustionPoints), max: rules.exhaustion, note: exhaustionNote },
    { key: 'distribution', label: 'Distribution divergence', points: round1(distributionPoints), max: rules.distribution, note: derived.distributionSteps ? `volume up, highs down for ${derived.distributionSteps + 1} minutes` : 'none' },
    { key: 'top10', label: 'Top 10 concentration', points: round1(top10Points), max: rules.top10, note: `top 10 hold ${top10.toFixed(1)}%` },
  ]
}

export function gradeFor(score: number): MomentumGrade {
  const { S, A, B } = CONFIG.grades
  return score >= S ? 'S' : score >= A ? 'A' : score >= B ? 'B' : null
}

/** A short plain summary of what could make the coin a rug, worst first. */
export function rugRiskSummary(disqualified: Disqualified | null, penalties: MomentumPoints[], notes: string[]) {
  if (disqualified) return disqualified.reason
  const worst = penalties.filter(item => item.points >= 3).sort((first, second) => second.points - first.points).map(item => `${item.label.toLowerCase()} (${item.note})`)
  return [...worst, ...notes].slice(0, 3).join('; ') || 'No structural risk seen'
}

export function scoreMomentum(fixed: MomentumStatic, derived: MomentumDerived, regime: MomentumRegime | null, disqualified: Disqualified | null, notes: string[]): MomentumResult {
  if (!regime) return { score: 0, grade: null, regime, disqualified, positives: [], penalties: [], rugRisk: disqualified?.reason ?? 'Outside the active regime' }
  const profile = CONFIG.profiles[regime]
  const positives = positivePoints(fixed, derived, profile)
  const penalties = penaltyPoints(fixed, derived)
  const raw = positives.reduce((total, item) => total + item.points, 0) - penalties.reduce((total, item) => total + item.points, 0)
  const score = disqualified ? 0 : Math.round(Math.max(0, Math.min(100, raw)))
  return { score, grade: disqualified ? null : gradeFor(score), regime, disqualified, positives, penalties, rugRisk: rugRiskSummary(disqualified, penalties, notes) }
}
