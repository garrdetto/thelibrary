export type MomentumRegime = 'EARLY_TRENCHES' | 'BONDED_RUNNERS'

export type RegimeProfile = {
  label: string
  marketCapMin: number
  marketCapMax: number
  bondingCurveOnly: boolean
  migratedOnly: boolean
  fullBuyerVelocity: number
  minBuyerVelocity: number
  baselineFloor: number
  washTurnover: number
  washMakers: number
}

export const CONFIG = {
  regime: 'AUTO' as MomentumRegime | 'AUTO',
  profiles: {
    EARLY_TRENCHES: {
      label: 'Early trenches',
      marketCapMin: 0,
      marketCapMax: 150_000,
      bondingCurveOnly: true,
      migratedOnly: false,
      fullBuyerVelocity: 12,
      minBuyerVelocity: 2,
      baselineFloor: 0.5,
      washTurnover: 8,
      washMakers: 120,
    },
    BONDED_RUNNERS: {
      label: 'Bonded runners',
      marketCapMin: 250_000,
      marketCapMax: 5_000_000,
      bondingCurveOnly: false,
      migratedOnly: true,
      fullBuyerVelocity: 20,
      minBuyerVelocity: 3,
      baselineFloor: 1,
      washTurnover: 8,
      washMakers: 120,
    },
  } satisfies Record<MomentumRegime, RegimeProfile>,
  sampling: {
    fineEveryMs: 250,
    fineKeepMs: 10 * 60_000,
    coarseEveryMs: 10_000,
    coarseKeepMs: 60 * 60_000,
    forgetAfterMs: 10 * 60_000,
  },
  disqualify: {
    bundlersAbove: 10,
    freshAbove: 10,
    top10Above: 35,
    sameBuyShare: 0.4,
    dustShare: 0.4,
    dustUsd: 5,
    minBuysForSizes: 25,
  },
  positives: {
    buyerVelocity: 30,
    volumeAbsorption: 25,
    smartMoney: 20,
    orderFlow: 15,
    social: 10,
    volumeRatioFull: 3,
    orderFlowLow: 1.3,
    orderFlowHigh: 2.8,
  },
  penalties: {
    overhang: 35,
    overhangFrom: 15,
    overhangFull: 35,
    exhaustion: 25,
    exhaustionRise: 2.5,
    exhaustionRetrace: 0.3,
    distribution: 25,
    top10: 15,
    top10From: 20,
  },
  grades: { S: 90, A: 80, B: 65 },
  persistence: { cycleMs: 5_000, cycles: 3, elevatedScore: 65 },
  alerts: { score: 80, rescoreStep: 10, marketCapMultiple: 2, rememberMs: 24 * 60 * 60_000 },
  hot: { count: 5, pushEveryMs: 250 },
}

export type MomentumConfig = typeof CONFIG

const envRegime = process.env.AXIOM_MOMENTUM_REGIME?.trim().toUpperCase()
if (envRegime === 'EARLY_TRENCHES' || envRegime === 'BONDED_RUNNERS' || envRegime === 'AUTO') CONFIG.regime = envRegime
