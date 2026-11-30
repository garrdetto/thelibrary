/**
 * Dells Raceway Park's setting for the Setup Lab's test track (rough draft from the owner's photos, 2026-11-30).
 * Everything is placed in track coordinates: `s` is the distance along the centreline from the start of the front
 * stretch (exit of turn 4), `lat` the distance out from the centreline (outside of the track is positive).
 * Turns are named by quarter: turn 1 is the first half of the first bend, turn 2 the second half, turns 3 and 4 the
 * second bend. All sizes are metres, angles degrees. Kept as plain data so a scenery editor can change it later.
 */
export type DellsLayout = {
  /** Hillside outside the track: the grade, how far up it climbs, the flat top and the gentle back slope. */
  hill: { gradeDeg: number; climb: number; top: number; back: number; fade: number; from: number; to: number }
  /** Wooden plank bleachers pegged into the hill: from the start of the front stretch to the middle of turns 1–2. */
  boards: { rows: number; pitch: number; firstRow: number; seat: number; pegEvery: number; from: number; to: number }
  /** The big metal grandstand on top of the hill in turn 1. */
  metal: { at: number; width: number; height: number; rows: number; depth: number; setBack: number }
  /** Pit lot behind the back stretch (`lot`), the entrance chute off turn 2 (`entry`) and the exit onto the back stretch. */
  pits: { entry: [number, number]; lot: [number, number]; exit: [number, number]; inner: number; outer: number }
}

/** The track's measures the layout is placed against. */
export type Bends = { L: number; TURN: number; P: number; HW: number }

export const DELLS_LAYOUT: DellsLayout = {
  hill: { gradeDeg: 30, climb: 20, top: 34, back: 60, fade: 25, from: 3.5, to: 1.75 },
  boards: { rows: 14, pitch: 1.0, firstRow: 1.6, seat: 0.45, pegEvery: 2.4, from: 0, to: 1.5 },
  metal: { at: 1.25, width: 40, height: 20, rows: 26, depth: 0.85, setBack: 1.5 },
  pits: { entry: [1.8, 2], lot: [2, 2.88], exit: [2.55, 2.8], inner: 7, outer: 52 },
}

/** `s` of a point given in quarters of the lap from the start of the front stretch: 0–1 front stretch, 1–1.5 turn 1,
 * 1.5–2 turn 2, 2–3 back stretch, 3–3.5 turn 3, 3.5–4 turn 4 (each share of its own leg's length). */
export function quarterS(q: number, b: Bends): number {
  const { L, TURN, P } = b
  const leg = Math.floor(q), f = q - leg
  const starts = [0, L, L + TURN, 2 * L + TURN, P]
  const lens = [L, TURN, L, TURN]
  const k = ((leg % 4) + 4) % 4
  return starts[k] + f * lens[k] + Math.floor(q / 4) * P
}

const smooth = (t: number) => { const x = Math.min(1, Math.max(0, t)); return x * x * (3 - 2 * x) }
const mod = (a: number, n: number) => ((a % n) + n) % n

/** Where the hill starts (the outer edge of the walkway behind the wall). */
export const hillFoot = (b: Bends) => b.HW + 3

/** Hill start and length along the lap (the hill runs from turn 4 through the front stretch and turns 1 and 2). */
export function hillSpan(layout: DellsLayout, b: Bends): { s0: number; span: number } {
  const s0 = quarterS(layout.hill.from, b), s1 = quarterS(layout.hill.to + 4, b)
  return { s0, span: mod(s1 - s0, b.P) || b.P }
}

/** How much of the full hill stands at `s` (0 off the hill, 1 on it, eased at both ends). */
export function hillWeight(s: number, layout: DellsLayout, b: Bends): number {
  const { s0, span } = hillSpan(layout, b), u = mod(s - s0, b.P)
  if (u > span) return 0
  const f = layout.hill.fade
  return smooth(u / f) * smooth((span - u) / f)
}

/** Height of the hill above the ground at a lateral distance past its foot (before the weight along the lap). */
export function hillProfile(d: number, layout: DellsLayout): number {
  const h = layout.hill, rise = Math.tan((h.gradeDeg * Math.PI) / 180) * h.climb
  if (d <= 0) return 0
  if (d <= h.climb) return d * Math.tan((h.gradeDeg * Math.PI) / 180)
  if (d <= h.climb + h.top) return rise
  return rise * (1 - smooth((d - h.climb - h.top) / h.back))
}

/** Ground height at (s, lat): the hill above `base` (the wall-top walkway height) where it stands, else 0. */
export function hillY(s: number, lat: number, base: number, layout: DellsLayout, b: Bends): number {
  const w = hillWeight(s, layout, b)
  if (w <= 0) return 0
  const d = lat - hillFoot(b)
  if (d < 0) return 0
  const top = layout.hill.climb + layout.hill.top + layout.hill.back
  const groundAtFoot = d >= top ? 0 : base * (1 - smooth(d / top))
  return w * (groundAtFoot + hillProfile(d, layout))
}

/** True inside the pit lot or its lanes (keeps trees and towers out of it). */
export function inPits(s: number, lat: number, layout: DellsLayout, b: Bends): boolean {
  const s0 = quarterS(layout.pits.entry[0], b), s1 = quarterS(layout.pits.lot[1], b)
  return mod(s - s0, b.P) <= mod(s1 - s0, b.P) && lat > b.HW && lat < b.HW + layout.pits.outer + 4
}
