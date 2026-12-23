/**
 * Life Sim's two detail levels. Everyone starts on Standard, a lighter picture that runs smoother on most computers;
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
 */

export type DetailLevel = 'standard' | 'high'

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
  /** Texture size other people's tailored clothes are painted at. */
  crowdCloth: number
}

export const DETAIL: Record<DetailLevel, DetailSettings> = {
  standard: { lines: 1080, cullReach: 700, grass: 0.7, grassFull: 1, treeLow: 80, treeOut: 520, bloom: false, msaa: 1, shadows: false, crowdCloth: 512 },
  high: { lines: 1440, cullReach: 860, grass: 1.4, grassFull: 1.6, treeLow: 200, treeOut: 820, bloom: true, msaa: 4, shadows: true, crowdCloth: 1024 },
}

export const DEFAULT_DETAIL: DetailLevel = 'standard'
const KEY = 'tl-lifesim-detail'

/** The device's saved level; `?detail=high` or `?detail=standard` overrides it for one visit. */
export function loadDetail(search = typeof location === 'undefined' ? '' : location.search): DetailLevel {
  const asked = new URLSearchParams(search).get('detail')
  if (asked === 'high' || asked === 'standard') return asked
  try {
    const saved = localStorage.getItem(KEY)
    return saved === 'high' ? 'high' : DEFAULT_DETAIL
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
