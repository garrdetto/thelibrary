/**
 * AI paint sheets. A driver's painted scheme is one picture, the sheet, holding three flat panels of the vehicle's
 * paint: its left side (nose to the left), its right side (nose to the right) and its top (nose to the right, the
 * driver's left at the top). Every sheet has the same size and the panels sit at the places listed here, so the
 * layout drawn for the picture maker (`tools/skin-layouts.mts`), the PC worker that squares its answer up
 * (`scripts/pc-bridge/paint-job.mjs`) and the livery painters in the page all agree.
 *
 * There are two layouts: `car` (the Super Late Model, which every admin-made body also wears through the livery
 * wrap) and `truck`. A sheet painted for one still goes on the other: each panel is stretched onto the same part.
 */

export type SkinLayoutId = 'car' | 'truck'
export type SkinPanelName = 'L' | 'R' | 'T'
export type SkinPanel = { x: number; y: number; w: number; h: number }
export type SkinZone = { panel: SkinPanelName; x: number; y: number; w: number; h: number }

export type SkinLayout = {
  /** What the side panels cover, metres in the vehicle's frame: x along the vehicle (nose positive), y up. */
  side: { x0: number; x1: number; y0: number; y1: number }
  /** What the top panel covers: x along the vehicle, z across it (the driver's left negative). */
  top: { x0: number; x1: number; z0: number; z1: number }
  panels: Record<SkinPanelName, SkinPanel>
  /** Where the race numbers go, in metres on their panel (side: x, y of the centre; top: x, z), kept clear of lettering. */
  numbers: { door: { x: number; y: number; w: number; h: number }; roof: { x: number; z: number; w: number; h: number } }
}

export const SKIN_SHEET = { width: 1536, height: 1024 } as const
export const SKIN_LAYOUT_IDS: SkinLayoutId[] = ['car', 'truck']

const SIDE_WIDTH = 1000
const TOP_HEIGHT = 420
const GUTTER = 46
const MARGIN = 14

function panels(side: SkinLayout['side'], top: SkinLayout['top']): SkinLayout['panels'] {
  const sideH = Math.round(SIDE_WIDTH * (side.y1 - side.y0) / (side.x1 - side.x0))
  const topW = Math.min(SKIN_SHEET.width - 2 * MARGIN, Math.round(TOP_HEIGHT * (top.x1 - top.x0) / (top.z1 - top.z0)))
  const sideX = Math.round((SKIN_SHEET.width - SIDE_WIDTH) / 2)
  return {
    L: { x: sideX, y: GUTTER, w: SIDE_WIDTH, h: sideH },
    R: { x: sideX, y: GUTTER * 2 + sideH, w: SIDE_WIDTH, h: sideH },
    T: { x: Math.round((SKIN_SHEET.width - topW) / 2), y: SKIN_SHEET.height - MARGIN - TOP_HEIGHT, w: topW, h: TOP_HEIGHT },
  }
}

const CAR_SIDE = { x0: -2.7352, x1: 2.5727, y0: 0.0031, y1: 1.222 }
const CAR_TOP = { x0: -2.7352, x1: 2.5727, z0: -1.0952, z1: 1.0959 }
const TRUCK_SIDE = { x0: -2.8, x1: 2.38, y0: 0.17, y1: 1.2 }
const TRUCK_TOP = { x0: -2.85, x1: 2.665, z0: -1, z1: 1 }

export const SKIN_LAYOUTS: Record<SkinLayoutId, SkinLayout> = {
  car: {
    side: CAR_SIDE, top: CAR_TOP, panels: panels(CAR_SIDE, CAR_TOP),
    numbers: { door: { x: -0.05, y: 0.52, w: 1.5, h: 0.52 }, roof: { x: -0.62, z: 0, w: 0.86, h: 1.2 } },
  },
  truck: {
    side: TRUCK_SIDE, top: TRUCK_TOP, panels: panels(TRUCK_SIDE, TRUCK_TOP),
    numbers: { door: { x: 0.05, y: 0.67, w: 1.7, h: 0.6 }, roof: { x: -0.165, z: 0, w: 0.72, h: 1.1 } },
  },
}

export const isSkinLayout = (v: unknown): v is SkinLayoutId => v === 'car' || v === 'truck'

/** Which layout a vehicle's paint uses: the truck has its own, every other body wears the car's. */
export const skinLayoutFor = (veh: string): SkinLayoutId => (veh === 'truck' ? 'truck' : 'car')

export const SKIN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/

export type SkinRef = { id: string; layout: SkinLayoutId; name: string }

/** A clean reference to a stored paint sheet, or null. Liveries carry it as `skin` while `pattern` is `skin`. */
export function cleanSkinRef(raw: unknown): SkinRef | null {
  if (!raw || typeof raw !== 'object') return null
  const r = raw as Record<string, unknown>
  if (typeof r.id !== 'string' || !SKIN_ID.test(r.id) || !isSkinLayout(r.layout)) return null
  const name = typeof r.name === 'string' ? r.name.replace(/[<>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 32) : ''
  return { id: r.id, layout: r.layout, name: name || 'AI paint' }
}

/** The part of the sheet that holds a stretch of a side panel (metres), as [sx, sy, sw, sh] sheet pixels. */
export function sidePixels(layout: SkinLayoutId, panel: 'L' | 'R', xa: number, xb: number, ya: number, yb: number): [number, number, number, number] {
  const L = SKIN_LAYOUTS[layout], p = L.panels[panel], s = L.side
  const u = (x: number) => (panel === 'L' ? (s.x1 - x) : (x - s.x0)) / (s.x1 - s.x0)
  const v = (y: number) => (s.y1 - y) / (s.y1 - s.y0)
  const u0 = Math.min(u(xa), u(xb)), u1 = Math.max(u(xa), u(xb)), v0 = Math.min(v(ya), v(yb)), v1 = Math.max(v(ya), v(yb))
  return [p.x + u0 * p.w, p.y + v0 * p.h, (u1 - u0) * p.w, (v1 - v0) * p.h]
}

/** The part of the sheet that holds a stretch of the top panel (metres), as [sx, sy, sw, sh] sheet pixels. */
export function topPixels(layout: SkinLayoutId, xa: number, xb: number, za: number, zb: number): [number, number, number, number] {
  const L = SKIN_LAYOUTS[layout], p = L.panels.T, t = L.top
  const u = (x: number) => (x - t.x0) / (t.x1 - t.x0), v = (z: number) => (z - t.z0) / (t.z1 - t.z0)
  const u0 = Math.min(u(xa), u(xb)), u1 = Math.max(u(xa), u(xb)), v0 = Math.min(v(za), v(zb)), v1 = Math.max(v(za), v(zb))
  return [p.x + u0 * p.w, p.y + v0 * p.h, (u1 - u0) * p.w, (v1 - v0) * p.h]
}

/**
 * The same stretch of a panel on a sheet painted for another layout: lengths are matched by their share of the
 * panel, so a car sheet goes on the truck (and the other way) nose to tail and rocker to roof.
 */
export function crossLayout(from: SkinLayoutId, to: SkinLayoutId, rect: [number, number, number, number], panel: SkinPanelName): [number, number, number, number] {
  if (from === to) return rect
  const a = SKIN_LAYOUTS[to].panels[panel], b = SKIN_LAYOUTS[from].panels[panel]
  return [b.x + (rect[0] - a.x) / a.w * b.w, b.y + (rect[1] - a.y) / a.h * b.h, rect[2] / a.w * b.w, rect[3] / a.h * b.h]
}
