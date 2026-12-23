import { BED_STYLES, FENCE_STYLES, PLANTINGS, RUG_STYLES, STAIR_STYLES, STRUCTURE_STYLES } from '../../shared/project'
import { FenceFlag, ObjectKind, emptyRecord } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { finishIndexOf } from './finishes'
import type { FinishKey } from './finishes'
import { snapPoint } from './plan'
import type { Plan, Point, Snap } from './plan'

type Triple = readonly [number, number, number]

/** One style of an object placed with a pose and a size: mirrors native doc/Placed.cpp (a test checks that they agree). */
export type PlacedStyle = {
  key: string
  label: string
  size: Triple
  lo: Triple
  hi: Triple
  finish: FinishKey
  finish2: FinishKey
  finish3: FinishKey
  options: number
}

export type FenceStyle = { key: string; label: string; height: number; lo: number; hi: number; finish: FinishKey; posts: FinishKey }

export const StairFlag = { RailLeft: 1 << 0, RailRight: 1 << 1, OpenRisers: 1 << 2, Glass: 1 << 3, Runner: 1 << 4, Mirror: 1 << 5, LandingRail: 1 << 6 } as const
export const BedFlag = { Edging: 1 << 0, Dense: 1 << 1 } as const
export const RugFlag = { Border: 1 << 0, Fringe: 1 << 1, Stripes: 1 << 2, Medallion: 1 << 3 } as const
export const StructureFlag = { Lights: 1 << 0, Vines: 1 << 1 } as const
/** Mirror doc::kMinGate and kMaxGate. */
export const GATE_WIDTH = { min: 0.7, max: 4 } as const

export const stairStyles: readonly PlacedStyle[] = [
  { key: 'straight', label: 'Straight stairs', size: [1, 0, 4.32], lo: [0.7, 0, 3.2], hi: [2.4, 0, 5.6], finish: 'oak-wide', finish2: 'trim-white', finish3: 'carpet-charcoal', options: 67 },
  { key: 'l-shape', label: 'L-shaped stairs', size: [1, 0, 2.96], lo: [0.7, 0, 2.1], hi: [1.8, 0, 4.4], finish: 'oak-wide', finish2: 'trim-white', finish3: 'carpet-charcoal', options: 67 },
  { key: 'u-shape', label: 'U-shaped stairs', size: [1, 0, 3.16], lo: [0.7, 0, 2.3], hi: [1.8, 0, 4.6], finish: 'oak-wide', finish2: 'trim-white', finish3: 'carpet-charcoal', options: 67 },
  { key: 'spiral', label: 'Spiral stairs', size: [1.9, 0, 1.9], lo: [1.4, 0, 1.4], hi: [3, 0, 3], finish: 'walnut-boards', finish2: 'metal-black', finish3: 'carpet-charcoal', options: 71 },
]

export const bedStyles: readonly PlacedStyle[] = [
  { key: 'rectangle', label: 'Rectangular bed', size: [3, 0, 1.2], lo: [0.4, 0, 0.4], hi: [30, 0, 20], finish: 'mulch', finish2: 'pavers-grey', finish3: 'drywall-white', options: 1 },
  { key: 'rounded', label: 'Rounded bed', size: [3, 0, 1.6], lo: [0.4, 0, 0.4], hi: [30, 0, 20], finish: 'mulch', finish2: 'pavers-grey', finish3: 'drywall-white', options: 1 },
  { key: 'oval', label: 'Oval bed', size: [2.6, 0, 1.8], lo: [0.4, 0, 0.4], hi: [30, 0, 20], finish: 'mulch', finish2: 'stacked-stone', finish3: 'drywall-white', options: 1 },
  { key: 'kidney', label: 'Kidney bed', size: [3.6, 0, 2], lo: [1, 0, 0.8], hi: [30, 0, 20], finish: 'mulch', finish2: 'stacked-stone', finish3: 'drywall-white', options: 1 },
  { key: 'corner', label: 'Corner bed', size: [2.4, 0, 2.4], lo: [0.8, 0, 0.8], hi: [20, 0, 20], finish: 'mulch', finish2: 'pavers-brick', finish3: 'drywall-white', options: 1 },
]

export const rugStyles: readonly PlacedStyle[] = [
  { key: 'rectangle', label: 'Rectangular rug', size: [2.4, 0, 1.7], lo: [0.5, 0, 0.4], hi: [8, 0, 8], finish: 'carpet-navy', finish2: 'carpet-cream', finish3: 'drywall-white', options: 1 },
  { key: 'round', label: 'Round rug', size: [2, 0, 2], lo: [0.6, 0, 0.6], hi: [6, 0, 6], finish: 'loop-oatmeal', finish2: 'carpet-charcoal', finish3: 'drywall-white', options: 1 },
  { key: 'oval', label: 'Oval rug', size: [2.4, 0, 1.6], lo: [0.6, 0, 0.5], hi: [8, 0, 6], finish: 'carpet-sage', finish2: 'carpet-cream', finish3: 'drywall-white', options: 1 },
  { key: 'runner', label: 'Runner', size: [0.8, 0, 3], lo: [0.5, 0, 1], hi: [1.5, 0, 8], finish: 'carpet-burgundy', finish2: 'carpet-cream', finish3: 'drywall-white', options: 3 },
  { key: 'octagon', label: 'Octagon rug', size: [2, 0, 2], lo: [0.6, 0, 0.6], hi: [6, 0, 6], finish: 'weave-natural', finish2: 'carpet-charcoal', finish3: 'drywall-white', options: 1 },
]

export const structureStyles: readonly PlacedStyle[] = [
  { key: 'pergola', label: 'Pergola', size: [3.6, 2.6, 3], lo: [1.8, 2.1, 1.8], hi: [10, 4, 8], finish: 'cedar-boards', finish2: 'cedar-boards', finish3: 'leaf-green', options: 0 },
  { key: 'arbor', label: 'Garden arbor', size: [1.4, 2.3, 0.7], lo: [1, 2, 0.4], hi: [3, 3.2, 2], finish: 'trim-white', finish2: 'trim-white', finish3: 'leaf-green', options: 2 },
  { key: 'gazebo', label: 'Gazebo', size: [3.6, 3.6, 3.6], lo: [2.4, 2.9, 2.4], hi: [7, 5.5, 7], finish: 'trim-white', finish2: 'roof-charcoal', finish3: 'deck-cedar', options: 0 },
  { key: 'pavilion', label: 'Pavilion', size: [5, 3.6, 4], lo: [2.6, 2.8, 2.4], hi: [12, 6, 9], finish: 'cedar-boards', finish2: 'roof-charcoal', finish3: 'bluestone', options: 1 },
  { key: 'trellis', label: 'Trellis', size: [1.2, 1.9, 0.1], lo: [0.4, 0.8, 0.06], hi: [4, 3, 0.3], finish: 'cedar-boards', finish2: 'cedar-boards', finish3: 'leaf-green', options: 2 },
  { key: 'raised-planter', label: 'Raised planter', size: [1.8, 0.45, 0.9], lo: [0.4, 0.2, 0.3], hi: [6, 1, 2.4], finish: 'cedar-boards', finish2: 'garden-soil', finish3: 'leaf-green', options: 2 },
  { key: 'fire-pit', label: 'Stone fire pit', size: [1.4, 0.4, 1.4], lo: [0.8, 0.25, 0.8], hi: [3, 0.7, 3], finish: 'stacked-stone', finish2: 'bluestone', finish3: 'gravel', options: 1 },
  { key: 'fireplace', label: 'Outdoor fireplace', size: [1.8, 2.6, 0.9], lo: [1.2, 1.8, 0.7], hi: [4, 5, 1.6], finish: 'stacked-stone', finish2: 'bluestone', finish3: 'brick-charcoal', options: 1 },
  { key: 'outdoor-kitchen', label: 'Outdoor kitchen', size: [3, 0.92, 0.75], lo: [1.6, 0.8, 0.6], hi: [6, 1.1, 1.2], finish: 'stacked-stone', finish2: 'bluestone', finish3: 'metal-steel', options: 0 },
  { key: 'pond', label: 'Garden pond', size: [3, 0.5, 2.2], lo: [1, 0.3, 0.8], hi: [10, 1.5, 8], finish: 'river-stones', finish2: 'stacked-stone', finish3: 'drywall-white', options: 0 },
  { key: 'fountain', label: 'Fountain', size: [1.8, 1.6, 1.8], lo: [0.8, 0.9, 0.8], hi: [5, 3.5, 5], finish: 'concrete-light', finish2: 'concrete-light', finish3: 'drywall-white', options: 0 },
  { key: 'birdbath', label: 'Birdbath', size: [0.6, 0.9, 0.6], lo: [0.4, 0.6, 0.4], hi: [1, 1.3, 1], finish: 'concrete-light', finish2: 'concrete-light', finish3: 'drywall-white', options: 0 },
  { key: 'swing-set', label: 'Swing set', size: [3.6, 2.3, 2], lo: [2.2, 1.8, 1.4], hi: [6, 3, 3], finish: 'cedar-boards', finish2: 'paint-red', finish3: 'metal-steel', options: 0 },
  { key: 'sandbox', label: 'Sandbox', size: [1.8, 0.3, 1.8], lo: [0.9, 0.2, 0.9], hi: [5, 0.5, 5], finish: 'cedar-boards', finish2: 'play-sand', finish3: 'drywall-white', options: 0 },
  { key: 'hot-tub', label: 'Hot tub', size: [2.1, 0.9, 2.1], lo: [1.4, 0.7, 1.4], hi: [3.2, 1.1, 3.2], finish: 'cedar-boards', finish2: 'paint-grey', finish3: 'drywall-white', options: 1 },
  { key: 'shed', label: 'Garden shed', size: [3, 2.8, 2.4], lo: [1.4, 2.1, 1.2], hi: [7, 4.5, 5], finish: 'siding-red', finish2: 'roof-charcoal', finish3: 'trim-white', options: 0 },
  { key: 'greenhouse', label: 'Greenhouse', size: [3, 2.6, 2.2], lo: [1.6, 2.1, 1.4], hi: [8, 4, 5], finish: 'metal-black', finish2: 'brick-red', finish3: 'gravel', options: 0 },
  { key: 'woodpile', label: 'Firewood rack', size: [1.8, 1.3, 0.5], lo: [0.8, 0.6, 0.4], hi: [5, 2, 0.9], finish: 'metal-black', finish2: 'bark', finish3: 'wood-cedar', options: 0 },
  { key: 'mailbox', label: 'Mailbox', size: [0.25, 1.2, 0.5], lo: [0.2, 1, 0.4], hi: [0.5, 1.6, 0.8], finish: 'trim-white', finish2: 'paint-black', finish3: 'paint-red', options: 0 },
  { key: 'lamp-post', label: 'Lamp post', size: [0.4, 2.6, 0.4], lo: [0.25, 1.6, 0.25], hi: [0.8, 4, 0.8], finish: 'metal-black', finish2: 'metal-black', finish3: 'drywall-white', options: 1 },
  { key: 'path-light', label: 'Path light', size: [0.16, 0.5, 0.16], lo: [0.1, 0.3, 0.1], hi: [0.4, 1, 0.4], finish: 'metal-bronze', finish2: 'metal-bronze', finish3: 'drywall-white', options: 1 },
  { key: 'footbridge', label: 'Footbridge', size: [1.2, 1.2, 3], lo: [0.8, 1, 1.6], hi: [2.4, 1.6, 8], finish: 'cedar-boards', finish2: 'cedar-boards', finish3: 'cedar-boards', options: 0 },
  { key: 'hammock', label: 'Hammock', size: [3.4, 1.4, 1.2], lo: [2.6, 1.1, 0.9], hi: [4.5, 1.8, 1.6], finish: 'cedar-boards', finish2: 'carpet-cream', finish3: 'metal-steel', options: 0 },
  { key: 'hoop', label: 'Basketball hoop', size: [1.8, 3.9, 1.5], lo: [1.2, 2.6, 1], hi: [1.8, 4, 2], finish: 'metal-black', finish2: 'paint-white', finish3: 'paint-red', options: 0 },
  { key: 'clothesline', label: 'Clothesline', size: [3, 2, 1.2], lo: [1.5, 1.6, 0.6], hi: [8, 2.4, 2], finish: 'metal-steel', finish2: 'carpet-cream', finish3: 'paint-sky', options: 0 },
]

export const fenceStyles: readonly FenceStyle[] = [
  { key: 'picket', label: 'White picket', height: 1.1, lo: 0.6, hi: 1.8, finish: 'trim-white', posts: 'trim-white' },
  { key: 'privacy', label: 'Cedar privacy', height: 1.8, lo: 1, hi: 3, finish: 'cedar-boards', posts: 'cedar-boards' },
  { key: 'shadowbox', label: 'Shadowbox', height: 1.8, lo: 1, hi: 3, finish: 'cedar-boards', posts: 'cedar-boards' },
  { key: 'horizontal', label: 'Modern horizontal', height: 1.8, lo: 0.8, hi: 3, finish: 'wood-cedar', posts: 'metal-black' },
  { key: 'split-rail', label: 'Split rail', height: 1.2, lo: 0.8, hi: 1.6, finish: 'grey-boards', posts: 'grey-boards' },
  { key: 'ranch', label: 'Ranch rail', height: 1.3, lo: 0.8, hi: 1.8, finish: 'trim-white', posts: 'trim-white' },
  { key: 'iron', label: 'Wrought iron', height: 1.4, lo: 0.8, hi: 2.6, finish: 'metal-black', posts: 'metal-black' },
  { key: 'chain-link', label: 'Chain link', height: 1.2, lo: 0.9, hi: 3, finish: 'metal-steel', posts: 'metal-steel' },
  { key: 'lattice-top', label: 'Lattice top', height: 1.8, lo: 1.2, hi: 2.6, finish: 'cedar-boards', posts: 'cedar-boards' },
  { key: 'vinyl', label: 'Vinyl privacy', height: 1.8, lo: 0.9, hi: 2.6, finish: 'trim-white', posts: 'trim-white' },
  { key: 'bamboo', label: 'Bamboo', height: 1.8, lo: 0.9, hi: 2.6, finish: 'bamboo', posts: 'wood-walnut' },
  { key: 'stone-wall', label: 'Stone wall', height: 0.8, lo: 0.3, hi: 2.4, finish: 'stacked-stone', posts: 'bluestone' },
  { key: 'brick-piers', label: 'Brick piers and iron', height: 1.4, lo: 0.8, hi: 2.4, finish: 'metal-black', posts: 'brick-red' },
  { key: 'hedge', label: 'Clipped hedge', height: 1.2, lo: 0.4, hi: 3, finish: 'leaf-green', posts: 'bark' },
  { key: 'cable', label: 'Steel cable', height: 1.1, lo: 0.8, hi: 1.6, finish: 'metal-steel', posts: 'metal-black' },
  { key: 'gabion', label: 'Gabion wall', height: 1, lo: 0.4, hi: 2.2, finish: 'river-stones', posts: 'metal-steel' },
]

export const plantingLabels: Record<(typeof PLANTINGS)[number], string> = {
  bare: 'Nothing yet',
  perennials: 'Perennials',
  cottage: 'Cottage garden',
  shrubs: 'Flowering shrubs',
  evergreens: 'Evergreens',
  grasses: 'Ornamental grasses',
  ferns: 'Ferns and shade plants',
  rockery: 'Rock garden',
  meadow: 'Wildflower meadow',
}

/** The snap for drawing fences: other fences' ends and lines, the ground floor's walls, angles, then the grid. */
export const snapFencePoint = (plan: Plan, raw: Point, options: { from?: Point; free?: boolean; exclude?: number[] } = {}): Snap =>
  snapPoint({ ...plan, walls: [...plan.walls.filter((wall) => wall.level === 0), ...plan.fences] }, 0, raw, options)

export const placedKinds = [ObjectKind.Stairs, ObjectKind.Bed, ObjectKind.Structure, ObjectKind.Rug] as const
export const isPlaced = (record: ObjectRecord) => (placedKinds as readonly number[]).includes(record.kind)
export const isFence = (record: ObjectRecord) => record.kind === ObjectKind.Fence

export function stylesOf(kind: number): readonly PlacedStyle[] {
  return kind === ObjectKind.Stairs ? stairStyles : kind === ObjectKind.Bed ? bedStyles : kind === ObjectKind.Rug ? rugStyles : structureStyles
}

export const placedStyle = (record: ObjectRecord) => stylesOf(record.kind)[record.style] ?? stylesOf(record.kind)[0]

/** A new object of this kind and style, as the engine would make it, at the middle of the lot. */
export function placedRecord(kind: number, style: number, planting = 1): ObjectRecord {
  const made = stylesOf(kind)[style] ?? stylesOf(kind)[0]
  return {
    ...emptyRecord(kind),
    style,
    size: [...made.size],
    finish: finishIndexOf(made.finish),
    finish2: finishIndexOf(made.finish2),
    finish3: finishIndexOf(made.finish3),
    flags: made.options,
    model: kind === ObjectKind.Bed ? planting : 0,
  }
}

/** What the next fence drawn is made of. */
export type FenceSettings = { style: number; height: number; finish: number; posts: number }

export function fenceSettings(style: number): FenceSettings {
  const made = fenceStyles[style] ?? fenceStyles[0]
  return { style, height: made.height, finish: finishIndexOf(made.finish), posts: finishIndexOf(made.posts) }
}

export const fenceSettingsOf = (record: ObjectRecord): FenceSettings => ({ style: record.style, height: record.size[1], finish: record.finish, posts: record.finish2 })

export const fenceRecord = (settings: FenceSettings, a: [number, number], b: [number, number]): ObjectRecord => ({
  ...emptyRecord(ObjectKind.Fence),
  a,
  b,
  size: [0, settings.height, 0],
  style: settings.style,
  finish: settings.finish,
  finish2: settings.posts,
})

const styleKeys: Record<string, readonly string[]> = { stairs: STAIR_STYLES, bed: BED_STYLES, structure: STRUCTURE_STYLES, rug: RUG_STYLES }
const kindOf: Record<string, number> = { stairs: ObjectKind.Stairs, bed: ObjectKind.Bed, structure: ObjectKind.Structure, rug: ObjectKind.Rug }

const num = (value: unknown, fallback = 0) => (typeof value === 'number' && Number.isFinite(value) ? value : fallback)
const pair = (value: unknown, fallback: [number, number] = [0, 0]): [number, number] => (Array.isArray(value) ? [num(value[0]), num(value[1])] : fallback)

/** Reads a fence, stairs, planting bed, structure or rug from the document JSON; null for any other kind. */
export function placedFromJson(raw: Record<string, unknown>, finishIndex: (key: unknown, fallback: FinishKey) => number): ObjectRecord | null {
  const id = num(raw.id)
  if (raw.kind === 'fence') {
    const style = Math.max(0, (FENCE_STYLES as readonly string[]).indexOf(raw.style as string))
    const made = fenceStyles[style]
    const gate = Array.isArray(raw.gate) ? pair(raw.gate) : null
    return {
      ...emptyRecord(ObjectKind.Fence),
      id,
      style,
      a: pair(raw.a),
      b: pair(raw.b),
      size: [gate ? gate[1] : 0, num(raw.height, made.height), 0],
      position: [gate ? gate[0] : 0, 0, 0],
      flags: gate ? FenceFlag.Gate : 0,
      finish: finishIndex(raw.finish, made.finish),
      finish2: finishIndex(raw.posts, made.posts),
    }
  }
  const kind = kindOf[raw.kind as string]
  if (kind === undefined) return null
  const style = Math.max(0, styleKeys[raw.kind as string].indexOf(raw.style as string))
  const made = stylesOf(kind)[style]
  const at = pair(raw.position)
  const size = Array.isArray(raw.size) ? raw.size.map((value) => num(value)) : [...made.size]
  return {
    ...placedRecord(kind, style),
    id,
    level: num(raw.level),
    position: [at[0], 0, at[1]],
    yaw: num(raw.yaw),
    size: [size[0] ?? 1, size[1] ?? 0, size[2] ?? 1],
    model: kind === ObjectKind.Bed ? Math.max(0, (PLANTINGS as readonly string[]).indexOf(raw.planting as string)) : 0,
    flags: num(raw.options, made.options),
    finish: finishIndex(raw.finish, made.finish),
    finish2: finishIndex(raw.edge, made.finish2),
    finish3: finishIndex(raw.accent, made.finish3),
  }
}
