import { FenceFlag, ObjectKind, OpeningFlag, RoomFlag } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { PLANTINGS } from '../../shared/project'
import { axis, finish, flagBit, groupOptions, section, yaw } from './fields'
import type { ChoiceField, Field, NumberField } from './fields'
import type { FinishGroup } from './finishes'
import { BedFlag, GATE_WIDTH, RugFlag, StairFlag, StructureFlag, fenceSettings, fenceStyles, isPlaced, placedRecord, plantingLabels, stylesOf } from './placed'
import { distance, round } from './plan'

/** Shutters, flower box and header cap, outside; and the hinges' side for doors. */
export const openingExtras = (door: boolean): Field[] => [
  section('Outside details'),
  flagBit('Shutters', OpeningFlag.Shutters),
  ...(door ? [] : [flagBit('Flower box', OpeningFlag.Box)]),
  flagBit('Header cap', OpeningFlag.Cap),
  ...(door ? [flagBit('Hinges on the other side', OpeningFlag.Mirror)] : []),
  finish(door ? 'Shutter finish' : 'Shutters and box finish', 'finish2', 'door'),
]

/** Changing the style gives the object that style's own size, options and finishes. */
const styleField = (kind: number, label: string): ChoiceField => ({
  type: 'choice',
  label,
  options: stylesOf(kind).map((style, value) => ({ value, label: style.label })),
  get: (record) => record.style,
  set: (record, value) => {
    const { id, position, level, yaw: turned, model } = record
    Object.assign(record, placedRecord(kind, value, model), { id, position, level, yaw: turned })
  },
})

const place = [axis('X (m)', 'position', 0, 0.05), axis('Z (m)', 'position', 2, 0.05)]

const sized = (label: string, index: 0 | 1 | 2, kind: number, style: number): NumberField => {
  const made = stylesOf(kind)[style] ?? stylesOf(kind)[0]
  return axis(label, 'size', index, 0.05, made.lo[index], made.hi[index])
}

const stairFields = (style: number): Field[] => [
  section('Style'),
  styleField(ObjectKind.Stairs, 'Shape'),
  finish('Treads', 'finish', 'floor'),
  finish('Risers, sides and rails', 'finish2', 'trim'),
  section('Size and place'),
  sized(style === 3 ? 'Across (m)' : 'Width (m)', 0, ObjectKind.Stairs, style),
  ...(style === 3 ? [] : [sized('Length (m)', 2, ObjectKind.Stairs, style)]),
  ...place,
  yaw,
  section('Details'),
  flagBit('Railing on the left', StairFlag.RailLeft),
  flagBit('Railing on the right', StairFlag.RailRight),
  flagBit('Railing round the opening above', StairFlag.LandingRail),
  flagBit('Glass railings', StairFlag.Glass),
  flagBit('Open risers', StairFlag.OpenRisers),
  flagBit('Turn the other way', StairFlag.Mirror),
  flagBit('Carpet runner', StairFlag.Runner),
  finish('Runner', 'finish3', 'carpet'),
]

const bedFields = (style: number): Field[] => [
  section('Planting'),
  {
    type: 'choice',
    label: 'What grows here',
    options: PLANTINGS.map((key, value) => ({ value, label: plantingLabels[key] })),
    get: (record) => record.model,
    set: (record, value) => {
      record.model = value
    },
  },
  flagBit('Plant it densely', BedFlag.Dense),
  finish('Ground cover', 'finish', 'ground'),
  section('Shape and place'),
  styleField(ObjectKind.Bed, 'Shape'),
  sized('Length (m)', 0, ObjectKind.Bed, style),
  sized('Width (m)', 2, ObjectKind.Bed, style),
  ...place,
  yaw,
  section('Edging'),
  flagBit('Edging', BedFlag.Edging),
  finish('Edging finish', 'finish2', 'edging'),
]

const rugFields = (style: number): Field[] => [
  section('Style'),
  styleField(ObjectKind.Rug, 'Shape'),
  finish('Main colour', 'finish', 'carpet'),
  finish('Second colour', 'finish2', 'carpet'),
  flagBit('Border', RugFlag.Border),
  flagBit('Stripes', RugFlag.Stripes),
  flagBit('Medallion', RugFlag.Medallion),
  flagBit('Fringe', RugFlag.Fringe),
  section('Size and place'),
  sized('Width (m)', 0, ObjectKind.Rug, style),
  sized('Length (m)', 2, ObjectKind.Rug, style),
  ...place,
  yaw,
]

type StructureParts = { names: [string, FinishGroup][]; lights?: string; vines?: string }

const wood: FinishGroup = 'outdoor'
/** What each structure's finishes are, in order, and what its options do. */
const structureParts: Record<string, StructureParts> = {
  pergola: { names: [['Posts and beams', wood], ['Slats', wood], ['Vines', 'leaves']], lights: 'String lights', vines: 'Climbing vines' },
  arbor: { names: [['Frame', wood], ['Lattice', wood], ['Vines', 'leaves']], vines: 'Climbing vines' },
  gazebo: { names: [['Frame', wood], ['Roof', 'roofing'], ['Floor', 'outdoor']], lights: 'Lights' },
  pavilion: { names: [['Frame', wood], ['Roof', 'roofing'], ['Floor', 'coping']], lights: 'Lights' },
  trellis: { names: [['Frame', wood], ['Lattice', wood], ['Vines', 'leaves']], vines: 'Climbing vines' },
  'raised-planter': { names: [['Boards', wood], ['Soil', 'ground'], ['Plants', 'leaves']], vines: 'Planted' },
  'fire-pit': { names: [['Stone', 'masonry'], ['Cap', 'coping'], ['Bed', 'ground']], lights: 'Fire lit' },
  fireplace: { names: [['Stone', 'masonry'], ['Hearth and mantel', 'coping'], ['Firebox', 'masonry']], lights: 'Fire lit' },
  'outdoor-kitchen': { names: [['Base', 'masonry'], ['Counter', 'coping'], ['Grill', 'outdoor']] },
  pond: { names: [['Bed', 'ground'], ['Edge stones', 'masonry']] },
  fountain: { names: [['Stone', 'masonry'], ['Basin rim', 'masonry']] },
  birdbath: { names: [['Bowl', 'masonry'], ['Stand', 'masonry']] },
  'swing-set': { names: [['Frame', wood], ['Seats', 'door'], ['Chains', 'outdoor']] },
  sandbox: { names: [['Boards', wood], ['Sand', 'ground']] },
  'hot-tub': { names: [['Surround', wood], ['Shell', 'trim']], lights: 'Lights' },
  shed: { names: [['Walls', 'exterior'], ['Roof', 'roofing'], ['Trim', 'trim']] },
  greenhouse: { names: [['Frame', 'outdoor'], ['Low wall', 'masonry'], ['Floor', 'ground']] },
  woodpile: { names: [['Rack', 'outdoor']] },
  mailbox: { names: [['Post', wood], ['Box', 'trim'], ['Flag', 'trim']] },
  'lamp-post': { names: [['Post', 'outdoor'], ['Lantern', 'outdoor']], lights: 'Light' },
  'path-light': { names: [['Stake', 'outdoor'], ['Hood', 'outdoor']], lights: 'Light' },
  footbridge: { names: [['Deck boards', wood], ['Beams', wood], ['Railings', wood]] },
  hammock: { names: [['Frame', wood], ['Cloth', 'carpet'], ['Rings', 'outdoor']] },
  hoop: { names: [['Pole', 'outdoor'], ['Backboard', 'trim'], ['Rim', 'trim']] },
  clothesline: { names: [['Posts', 'outdoor'], ['Laundry', 'carpet'], ['More laundry', 'trim']] },
}

const slots = ['finish', 'finish2', 'finish3'] as const

function structureFields(style: number): Field[] {
  const made = stylesOf(ObjectKind.Structure)[style] ?? stylesOf(ObjectKind.Structure)[0]
  const parts = structureParts[made.key]
  const options: Field[] = [
    ...(parts.lights ? [flagBit(parts.lights, StructureFlag.Lights)] : []),
    ...(parts.vines ? [flagBit(parts.vines, StructureFlag.Vines)] : []),
  ]
  return [
    section('Style'),
    styleField(ObjectKind.Structure, 'Kind'),
    ...parts.names.map(([label, group], index) => finish(label, slots[index], group)),
    ...options,
    section('Size and place'),
    sized('Width (m)', 0, ObjectKind.Structure, style),
    sized('Depth (m)', 2, ObjectKind.Structure, style),
    sized('Height (m)', 1, ObjectKind.Structure, style),
    ...place,
    yaw,
  ]
}

const fenceLength: NumberField = {
  type: 'number',
  label: 'Length (m)',
  step: 0.05,
  min: 0.3,
  get: (record) => distance(record.a, record.b),
  set: (record, value) => {
    const length = distance(record.a, record.b)
    const dx = length > 1e-6 ? (record.b[0] - record.a[0]) / length : 1
    const dz = length > 1e-6 ? (record.b[1] - record.a[1]) / length : 0
    record.b = [round(record.a[0] + dx * value), round(record.a[1] + dz * value)]
  },
}

const fenceFields = (style: number, gate: boolean): Field[] => {
  const made = fenceStyles[style] ?? fenceStyles[0]
  return [
    section('Style'),
    {
      type: 'choice',
      label: 'Fence style',
      options: fenceStyles.map((entry, value) => ({ value, label: entry.label })),
      get: (record) => record.style,
      set: (record, value) => {
        const settings = fenceSettings(value)
        Object.assign(record, { style: value, finish: settings.finish, finish2: settings.posts })
        record.size[1] = settings.height
      },
    },
    finish('Fence', 'finish', made.key === 'hedge' ? 'leaves' : made.key === 'stone-wall' || made.key === 'gabion' ? 'masonry' : 'outdoor'),
    finish('Posts and caps', 'finish2', made.key === 'brick-piers' || made.key === 'stone-wall' ? 'masonry' : 'outdoor'),
    section('Size'),
    axis('Height (m)', 'size', 1, 0.05, made.lo, made.hi),
    fenceLength,
    section('Gate'),
    {
      ...flagBit('Gate', FenceFlag.Gate),
      set: (record, value) => {
        record.flags = value ? FenceFlag.Gate : 0
        if (!value || record.size[0] >= GATE_WIDTH.min) return
        record.size[0] = 1.1
        record.position[0] = round(distance(record.a, record.b) / 2)
      },
    },
    ...(gate ? [axis('Gate width (m)', 'size', 0, 0.05, GATE_WIDTH.min, GATE_WIDTH.max), axis('Gate from start (m)', 'position', 0, 0.05, 0)] : []),
  ]
}

const OWN = -1

const roomSurface = (label: string, which: 'finish' | 'finish2' | 'finish3', bit: number, group: FinishGroup, own: string): ChoiceField => ({
  type: 'choice',
  label,
  options: [{ value: OWN, label: own }, ...groupOptions(group)],
  get: (record) => (record.flags & bit ? record[which] : OWN),
  set: (record, value) => {
    record.flags = value === OWN ? record.flags & ~bit : record.flags | bit
    if (value !== OWN) record[which] = value
  },
})

const roomFields: Field[] = [
  roomSurface('Floor', 'finish', RoomFlag.Floor, 'floor', 'Maple, as built'),
  roomSurface('Walls', 'finish3', RoomFlag.Walls, 'interior', "Each wall's own inside finish"),
  roomSurface('Ceiling', 'finish2', RoomFlag.Ceiling, 'ceiling', 'White drywall'),
  flagBit('Open to the roof', RoomFlag.Vaulted),
]

const PREFIX = 'placed'

/** The key of the field list a fence, room, stairs, bed, structure or rug uses; null for every other kind. */
export function placedFieldKey(record: ObjectRecord): string | null {
  if (record.kind === ObjectKind.Room) return `${PREFIX}:${record.kind}:0:0`
  if (record.kind === ObjectKind.Fence) return `${PREFIX}:${record.kind}:${record.style}:${record.flags & FenceFlag.Gate}`
  return isPlaced(record) ? `${PREFIX}:${record.kind}:${record.style}:0` : null
}

export function placedFields(key: string): Field[] | null {
  const [prefix, kind, style, extra] = key.split(':')
  if (prefix !== PREFIX) return null
  const at = Number(style)
  switch (Number(kind)) {
    case ObjectKind.Fence: return fenceFields(at, extra !== '0')
    case ObjectKind.Room: return roomFields
    case ObjectKind.Stairs: return stairFields(at)
    case ObjectKind.Bed: return bedFields(at)
    case ObjectKind.Rug: return rugFields(at)
    default: return structureFields(at)
  }
}
