/** What each Graphics preset turns on in the standalone lake country. Low is where everyone starts, so it keeps to what an integrated GPU can draw. */
export type LakeQuality = 'low' | 'medium' | 'high' | 'ultra'

export interface LakeTier {
  /** Ground scans: colour and surface (normal and height) size tags under `textures/ground/`. */
  ground: { color: ScanSize; surface: ScanSize }
  /** Sky picture size tag. */
  sky: '2k' | '4k' | '8k'
  /** Samples per pixel of the main picture. */
  samples: number
  /** Texture filtering along slanted ground. */
  anisotropy: number
  /** Lines of the lake's mirror picture, 0 for the analytic reflection only. */
  mirror: number
  /** Metres shadows reach, and the size of each cascade. */
  shadowReach: number
  shadowMap: number
  /** Share of the grass and plant draw distance. */
  plants: number
  /** Metres at which trees change from the full model to the middle one, to the far one, and are gone. */
  trees: readonly [mid: number, low: number, out: number]
  /** Shell layers of an animal's coat close up. */
  fur: number
}

export type ScanSize = '1k' | '2k' | '4k'

export const LAKE_TIERS: Record<LakeQuality, LakeTier> = {
  low: { ground: { color: '1k', surface: '1k' }, sky: '2k', samples: 1, anisotropy: 4, mirror: 0, shadowReach: 90, shadowMap: 1024, plants: 0.62, trees: [0, 58, 520], fur: 0 },
  medium: { ground: { color: '2k', surface: '1k' }, sky: '4k', samples: 1, anisotropy: 8, mirror: 360, shadowReach: 130, shadowMap: 1536, plants: 0.76, trees: [42, 115, 720], fur: 8 },
  high: { ground: { color: '2k', surface: '2k' }, sky: '8k', samples: 4, anisotropy: 12, mirror: 720, shadowReach: 180, shadowMap: 2048, plants: 0.9, trees: [78, 200, 1000], fur: 14 },
  ultra: { ground: { color: '4k', surface: '2k' }, sky: '8k', samples: 4, anisotropy: 16, mirror: 1080, shadowReach: 240, shadowMap: 2048, plants: 1, trees: [115, 310, 1400], fur: 20 },
}
