/**
 * Life Sim's three detail levels. Everyone starts on Standard, a lighter picture that runs smoother on most computers;
 * High is the full picture. The Esc menu switches between them at once, and the choice is kept on this device.
 *
 * Standard draws at up to 1080 lines instead of 1440, turns town cells and woods off sooner (700 m, still inside the
 * day fog), draws grass out to 70 % as far, swaps trees to their low models sooner, leaves bloom off, smooths edges with
 * the cheap blur filter (FXAA) and paints other people's clothes at half size. The player's own character is drawn the
 * same at both levels.
 *
 * High is the sharp picture: edges smoothed with 4x multisampling (MSAA) like Home Builder's, grass out to 140 % of its
 * usual reach (about 118 m) with whole clumps drawn 60 % farther before they thin out, and full trees kept to 200 m with low trees out to 820 m, just inside where town cells are
 * switched off, with cascaded sun shadows (soft-edged, on the grass and leaves too) and a stronger sun.
 *
 * 4K is High drawn at 2160 lines whatever the screen's size (`Supersample.ts`) with 4096-pixel surfaces, clearer air and
 * everything drawn farther. It needs a strong graphics card, and is only ever chosen by hand.
 */

import type { LakeQuality } from '../../rackreel/world/LakeTier'
import type { PhotoTier } from '../surfaces/PhotoSurfaces'

export type DetailLevel = 'standard' | 'high' | '4k'
export const DETAIL_LEVELS: readonly DetailLevel[] = ['standard', 'high', '4k']
export const DETAIL_NAMES: Record<DetailLevel, string> = { standard: 'Standard', high: 'High', '4k': '4K' }

export interface DetailSettings {
  /** Most lines the frame is rendered at. */
  lines: number
  /** Where town cells and wood stands are switched off, metres. */
  cullReach: number
  /** Share of the grass's usual reach. */
  grass: number
  /** How far whole grass clumps reach before they thin out, as a share of the usual distance (`GrassField.setFullness`). */
  grassFull: number
  /** Trees swap to their low model and then out at these distances, metres. */
  treeLow: number
  treeOut: number
  bloom: boolean
  /** Multisampled edges: 4 on High (the blur filter is then off), 1 on Standard (the blur filter smooths edges instead). */
  msaa: number
  /** Cascaded sun shadows and the sunlit look that goes with them (`?shadows=off` leaves them out for one visit). */
  shadows: boolean
  /** Pixels across each photographed surface (asphalt, siding, grass; `surfaces/PhotoSurfaces.ts`), and how sharply they stay in focus at a slant. */
  surfaces: PhotoTier
  anisotropy: number
  /** Draws at `lines` even where the screen has fewer. */
  supersample: boolean
  /** Metres the surveyed country goes on past the town (`tello/world/Horizon.ts`). */
  horizon: number
  /** Sizes of the scanned sky, bark and leaves, and how trees thin with distance (`rackreel/world/LakeTier.ts`). */
  scans: LakeQuality
  /** How thick the daytime haze is, as a share of the lake country's. */
  haze: number
  /** Metres out that mown lawns stand in real blades, with fallen leaves among them (`tello/world/LawnGrass.ts`). */
  lawns: number
  /** Texture size other people's tailored clothes are painted at. */
  crowdCloth: number
}

export const DETAIL: Record<DetailLevel, DetailSettings> = {
  standard: { lines: 1080, cullReach: 700, grass: 0.7, grassFull: 1, treeLow: 80, treeOut: 520, bloom: false, msaa: 1, shadows: false, surfaces: 1024, anisotropy: 8, supersample: false, horizon: 1500, scans: 'low', haze: 1, lawns: 9, crowdCloth: 512 },
  high: { lines: 1440, cullReach: 860, grass: 1.4, grassFull: 1.6, treeLow: 200, treeOut: 820, bloom: true, msaa: 4, shadows: true, surfaces: 2048, anisotropy: 16, supersample: false, horizon: 2400, scans: 'high', haze: 0.7, lawns: 18, crowdCloth: 1024 },
  '4k': { lines: 2160, cullReach: 1400, grass: 1.6, grassFull: 1.9, treeLow: 260, treeOut: 1340, bloom: true, msaa: 4, shadows: true, surfaces: 4096, anisotropy: 16, supersample: true, horizon: 3400, scans: 'ultra', haze: 0.5, lawns: 26, crowdCloth: 1024 },
}

export const DEFAULT_DETAIL: DetailLevel = 'standard'
const KEY = 'tl-lifesim-detail'

/** The device's saved level; `?detail=standard`, `high` or `4k` overrides it for one visit. */
export function loadDetail(search = typeof location === 'undefined' ? '' : location.search): DetailLevel {
  const asked = new URLSearchParams(search).get('detail')
  const known = (level: string | null) => DETAIL_LEVELS.find((l) => l === level)
  const visit = known(asked)
  if (visit) return visit
  try {
    return known(localStorage.getItem(KEY)) ?? DEFAULT_DETAIL
  } catch {
    return DEFAULT_DETAIL
  }
}

export function saveDetail(level: DetailLevel): void {
  try {
    localStorage.setItem(KEY, level)
  } catch {
    return
  }
}
