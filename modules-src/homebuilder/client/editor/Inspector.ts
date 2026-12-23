import { DeckSide, DeckStyle, DoorStyle, FIRST_GARAGE_STYLE, ObjectKind, POOL_LIMITS, PoolFlag, PoolShape, RoofFlag, RoofStyle, copyRecord } from '../wasm/Protocol'
import type { ObjectRecord } from '../wasm/Protocol'
import { catalogModel } from './catalog'
import { finishGroups, finishIndexOf, finishes } from './finishes'
import type { FinishGroup, FinishKey } from './finishes'
import { PATH_WIDTH, pathPresets, presetOf, presetSettings } from './path'
import { deckPresetOf, deckPresetSettings, deckPresets, deckSettingsOf } from './deck'
import { doorWidth, round, wallLength } from './plan'
import { deepestFor, fitPool, poolMinimum, poolShapeNames } from './pool'

type NumberField = {
  type: 'number'
  label: string
  step: number
  min?: number
  max?: number
  get: (record: ObjectRecord) => number
  set: (record: ObjectRecord, value: number) => void
}

type ChoiceField = {
  type: 'choice'
  label: string
  options: readonly { value: number; label: string }[]
  get: (record: ObjectRecord) => number
  set: (record: ObjectRecord, value: number) => void
}

/** A heading that opens a collapsible group of the fields after it. */
type SectionField = { type: 'section'; label: string; closed?: boolean }

type Field = NumberField | ChoiceField | SectionField
type ValueField = NumberField | ChoiceField

const section = (label: string, closed = false): SectionField => ({ type: 'section', label, closed })

const finishOptions = finishes.map((finish, index) => ({ value: index, label: finish.label }))
export const roofStyleOptions = [
  { value: RoofStyle.Gable, label: 'Gable' },
  { value: RoofStyle.Hip, label: 'Hip' },
  { value: RoofStyle.DutchGable, label: 'Dutch gable' },
  { value: RoofStyle.Gambrel, label: 'Gambrel (barn)' },
  { value: RoofStyle.Mansard, label: 'Mansard' },
  { value: RoofStyle.Saltbox, label: 'Saltbox' },
  { value: RoofStyle.Shed, label: 'Shed' },
  { value: RoofStyle.Butterfly, label: 'Butterfly' },
  { value: RoofStyle.Flat, label: 'Flat' },
] as const

const kindNames: Record<number, string> = {
  [ObjectKind.Block]: 'Block',
  [ObjectKind.Wall]: 'Wall',
  [ObjectKind.Door]: 'Door',
  [ObjectKind.Window]: 'Window',
  [ObjectKind.Roof]: 'Roof',
  [ObjectKind.Item]: 'Item',
  [ObjectKind.Deck]: 'Deck',
  [ObjectKind.Path]: 'Path',
  [ObjectKind.Pool]: 'Pool',
}

export const kindName = (kind: number) => kindNames[kind] ?? 'Object'

/** What to call a record in messages and the panel title: the catalog name for items, the kind for the rest. */
export const recordName = (record: ObjectRecord) => (record.kind === ObjectKind.Item ? catalogModel(record.model).label : kindName(record.kind))

const groupOptions = (group: FinishGroup) => finishGroups[group].map((key) => ({ value: finishIndexOf(key), label: finishes[finishIndexOf(key)].label }))

const finish = (label: string, which: 'finish' | 'finish2' | 'finish3', group?: FinishGroup): ChoiceField => ({
  type: 'choice',
  label,
  options: group ? groupOptions(group) : finishOptions,
  get: (record) => record[which],
  set: (record, value) => {
    record[which] = value
  },
})

const axis = (label: string, part: 'position' | 'size', index: number, step: number, min?: number, max?: number): NumberField => ({
  type: 'number',
  label,
  step,
  min,
  max,
  get: (record) => record[part][index],
  set: (record, value) => {
    record[part][index] = value
  },
})

const yaw: NumberField = {
  type: 'number',
  label: 'Rotation (°)',
  step: 5,
  get: (record) => record.yaw,
  set: (record, value) => {
    record.yaw = value
  },
}

/** Changing a wall's length keeps its start and direction and moves its end. */
const wallLengthField: NumberField = {
  type: 'number',
  label: 'Length (m)',
  step: 0.05,
  min: 0.1,
  get: (record) => wallLength(record),
  set: (record, value) => {
    const length = wallLength(record)
    const dx = length > 1e-6 ? (record.b[0] - record.a[0]) / length : 1
    const dz = length > 1e-6 ? (record.b[1] - record.a[1]) / length : 0
    record.b = [round(record.a[0] + dx * value), round(record.a[1] + dz * value)]
  },
}

/** How high a wainscot starts out when one is first chosen: a common brick-to-siding line. */
const DEFAULT_WAINSCOT = 0.9

type Scheme = { label: string; main: FinishKey; lower: FinishKey | null; height?: number }

/** Ready-made outside colour schemes: brick or stone below, siding above (or one finish all the way up). */
export const exteriorSchemes: readonly Scheme[] = [
  { label: 'Grey brick, white siding', main: 'siding-white', lower: 'brick-grey' },
  { label: 'Light grey brick, charcoal siding', main: 'siding-charcoal', lower: 'brick-light' },
  { label: 'White brick, navy siding', main: 'siding-navy', lower: 'brick-white' },
  { label: 'White brick, grey siding', main: 'siding-grey', lower: 'brick-white' },
  { label: 'Charcoal brick, white siding', main: 'siding-white', lower: 'brick-charcoal' },
  { label: 'Red brick, cream siding', main: 'siding-cream', lower: 'brick-red' },
  { label: 'Buff brick, sage siding', main: 'siding-sage', lower: 'brick-buff' },
  { label: 'Tan brick, slate blue siding', main: 'siding-blue', lower: 'brick-tan' },
  { label: 'Chocolate brick, tan siding', main: 'siding-tan', lower: 'brick-brown' },
  { label: 'Fieldstone, charcoal siding', main: 'siding-charcoal', lower: 'stone-grey' },
  { label: 'Ledgestone, cream siding', main: 'siding-cream', lower: 'stone-buff' },
  { label: 'Siding only, white', main: 'siding-white', lower: null },
  { label: 'Brick all the way up, grey', main: 'brick-grey', lower: null },
  { label: 'Brick all the way up, white', main: 'brick-white', lower: null },
]

const schemeMatches = (scheme: Scheme, record: ObjectRecord) =>
  record.finish === finishIndexOf(scheme.main) && (scheme.lower ? record.overhang > 0 && record.style === finishIndexOf(scheme.lower) : record.overhang <= 0)

export function applyScheme(scheme: Scheme, record: ObjectRecord) {
  record.finish = finishIndexOf(scheme.main)
  if (!scheme.lower) {
    record.overhang = 0
    record.style = 0
    return
  }
  record.style = finishIndexOf(scheme.lower)
  if (record.overhang <= 0) record.overhang = Math.min(scheme.height ?? DEFAULT_WAINSCOT, record.size[1])
}

const doorStyleLabels: Record<number, string> = {
  [DoorStyle.Flush]: 'Flush slab',
  [DoorStyle.Panel]: 'Six-panel',
  [DoorStyle.HalfGlass]: 'Half glass',
  [DoorStyle.FullGlass]: 'Full glass, divided lites',
  [DoorStyle.French]: 'French doors (pair)',
  [DoorStyle.Sliding]: 'Sliding patio door',
  [DoorStyle.Dutch]: 'Dutch door',
  [DoorStyle.Barn]: 'Plank barn door',
  [DoorStyle.Craftsman]: 'Craftsman (lites over panels)',
  [DoorStyle.Shaker]: 'Shaker five-panel',
  [DoorStyle.Sidelights]: 'Entry with sidelights',
  [DoorStyle.Bifold]: 'Bi-fold closet doors',
  [DoorStyle.ModernSlot]: 'Modern, glass slot',
  [DoorStyle.Louvered]: 'Louvered',
  [DoorStyle.GarageRaised]: 'Garage, raised panel',
  [DoorStyle.GarageCarriage]: 'Garage, carriage house',
  [DoorStyle.GarageFlush]: 'Garage, flush panel',
  [DoorStyle.GarageGlass]: 'Garage, full-view glass',
  [DoorStyle.GarageRibbed]: 'Garage, ribbed steel',
  [DoorStyle.GarageWindows]: 'Garage, raised panel with windows',
  [DoorStyle.GarageBoard]: 'Garage, board and batten',
  [DoorStyle.GaragePlank]: 'Garage, modern horizontal plank',
}

export const doorStyleOptions = Object.entries(doorStyleLabels).map(([value, label]) => ({ value: Number(value), label }))

export const windowStyleOptions = [
  { value: 0, label: 'Standard' },
  { value: 1, label: 'Picture (one pane)' },
  { value: 2, label: 'Double-hung' },
  { value: 3, label: 'Colonial grid' },
  { value: 4, label: 'Casement' },
  { value: 5, label: 'Sliding' },
  { value: 6, label: 'Prairie' },
  { value: 7, label: 'With transom' },
  { value: 8, label: 'Awning' },
  { value: 9, label: 'Single-hung' },
  { value: 10, label: 'Hopper' },
  { value: 11, label: 'French casement (pair)' },
  { value: 12, label: 'Craftsman (lites over one)' },
  { value: 13, label: 'End-vent slider' },
  { value: 14, label: 'Glass block' },
] as const

const isGarage = (record: ObjectRecord) => record.kind === ObjectKind.Door && record.style >= FIRST_GARAGE_STYLE

/** Switching between an entry door and a garage door also gives it that kind of door's size and finish. */
const doorStyleField: ChoiceField = {
  type: 'choice',
  label: 'Door style',
  options: doorStyleOptions,
  get: (record) => record.style,
  set: (record, value) => {
    const wasGarage = isGarage(record)
    record.style = value
    const garage = isGarage(record)
    if (garage && !wasGarage) {
      record.size = [Math.max(record.size[0], 2.75), Math.max(record.size[1], 2.15), 0]
      record.finish = finishIndexOf('trim-white')
    } else if (!garage && wasGarage) {
      record.size = [doorWidth(value), 2.1, 0]
      record.finish = finishIndexOf('wood-oak')
    } else if (!garage && doorWidth(value) > 1.2 && record.size[0] < 1.2) {
      record.size = [doorWidth(value), record.size[1], 0]
    }
  },
}

const GARAGE = 'garage'

const itemSize = [axis('Width (m)', 'size', 0, 0.05, 0.05, 10), axis('Depth (m)', 'size', 2, 0.05, 0.01, 10), axis('Height (m)', 'size', 1, 0.05, 0.05, 10)]

const ITEM_ON_WALL = 'item-wall'
const DECK_ON_WALL = 'deck-wall'
const POOL_ROUNDED = 'pool-rounded'

const yesNo = [
  { value: 1, label: 'Yes' },
  { value: 0, label: 'No' },
] as const

const styleBit = (label: string, bit: number): ChoiceField => ({
  type: 'choice',
  label,
  options: yesNo,
  get: (record) => (record.style & bit ? 1 : 0),
  set: (record, value) => {
    record.style = value ? record.style | bit : record.style & ~bit
  },
})

const roofFlag = (label: string, bit: number): ChoiceField => ({
  type: 'choice',
  label,
  options: yesNo,
  get: (record) => (record.flags & bit ? 1 : 0),
  set: (record, value) => {
    record.flags = value ? record.flags | bit : record.flags & ~bit
  },
})

const deckPresetField: ChoiceField = {
  type: 'choice',
  label: 'Style',
  options: [{ value: -1, label: 'Custom' }, ...deckPresets.map((preset, index) => ({ value: index, label: preset.label }))],
  get: (record) => deckPresetOf(deckSettingsOf(record)),
  set: (record, value) => {
    const preset = deckPresets[value]
    if (!preset) return
    const settings = deckPresetSettings(preset)
    record.finish = settings.finish
    record.finish2 = settings.finish2
    record.pitch = settings.pitch
  },
}

const deckFields = (onWall: boolean): Field[] => [
  deckPresetField,
  axis('Deck height (m)', 'position', 1, 0.05, 0.05, 6),
  axis('Width (m)', 'size', 0, 0.1, 0.6, 30),
  axis('Depth (m)', 'size', 2, 0.1, 0.6, 20),
  {
    type: 'number',
    label: 'Board angle (°)',
    step: 15,
    min: 0,
    max: 179,
    get: (record) => record.pitch,
    set: (record, value) => {
      record.pitch = value
    },
  },
  styleBit('Railing at the front', 1 << DeckSide.Front),
  styleBit('Railing on the left', 1 << DeckSide.Left),
  styleBit('Railing on the right', 1 << DeckSide.Right),
  ...(onWall ? [] : [styleBit('Railing at the back', 1 << DeckSide.Back)]),
  {
    type: 'choice',
    label: 'Stairs',
    options: [
      { value: 0, label: 'None' },
      { value: DeckSide.Front + 1, label: 'Front' },
      { value: DeckSide.Left + 1, label: 'Left' },
      { value: DeckSide.Right + 1, label: 'Right' },
      ...(onWall ? [] : [{ value: DeckSide.Back + 1, label: 'Back' }]),
    ],
    get: (record) => record.model,
    set: (record, value) => {
      record.model = value
      if (value && record.a[1] < 0.6) record.a = [0, 1.2]
    },
  },
  {
    type: 'number',
    label: 'Stair width (m)',
    step: 0.1,
    min: 0.6,
    max: 4,
    get: (record) => record.a[1],
    set: (record, value) => {
      record.a = [record.a[0], value]
    },
  },
  {
    type: 'number',
    label: 'Stairs from middle (m)',
    step: 0.1,
    get: (record) => record.a[0],
    set: (record, value) => {
      record.a = [value, record.a[1]]
    },
  },
  styleBit('Post-cap lights', DeckStyle.PostLights),
  styleBit('Step lights', DeckStyle.StairLights),
  finish('Decking', 'finish'),
  finish('Railings and fascia', 'finish2'),
]

const TRACED_DECK = 'deck-traced-'

/** A traced deck: its outline is drawn, not typed, so it has no width or depth; railings run along every edge off the house. */
const tracedDeckFields = (edges: number): Field[] => [
  axis('X (m)', 'position', 0, 0.05),
  axis('Z (m)', 'position', 2, 0.05),
  yaw,
  deckPresetField,
  axis('Deck height (m)', 'position', 1, 0.05, 0.05, 6),
  {
    type: 'number',
    label: 'Board angle (°)',
    step: 15,
    min: 0,
    max: 179,
    get: (record) => record.pitch,
    set: (record, value) => {
      record.pitch = value
    },
  },
  styleBit('Railings on the open sides', 1),
  {
    type: 'choice',
    label: 'Stairs',
    options: [{ value: 0, label: 'None' }, ...Array.from({ length: edges }, (_, index) => ({ value: index + 1, label: `Side ${index + 1}` }))],
    get: (record) => record.model,
    set: (record, value) => {
      record.model = value
      if (value && record.a[1] < 0.6) record.a = [0, 1.2]
    },
  },
  {
    type: 'number',
    label: 'Stair width (m)',
    step: 0.1,
    min: 0.6,
    max: 4,
    get: (record) => record.a[1],
    set: (record, value) => {
      record.a = [record.a[0], value]
    },
  },
  {
    type: 'number',
    label: 'Stairs from middle (m)',
    step: 0.1,
    get: (record) => record.a[0],
    set: (record, value) => {
      record.a = [value, record.a[1]]
    },
  },
  styleBit('Post-cap lights', DeckStyle.PostLights),
  styleBit('Step lights', DeckStyle.StairLights),
  finish('Decking', 'finish'),
  finish('Railings and fascia', 'finish2'),
]

const pathFields: Field[] = [
  {
    type: 'choice',
    label: 'Preset',
    options: [{ value: -1, label: 'Custom' }, ...pathPresets.map((preset, index) => ({ value: index, label: preset.label }))],
    get: (record) => presetOf(record),
    set: (record, value) => {
      const preset = pathPresets[value]
      if (!preset) return
      const settings = presetSettings(preset)
      record.thickness = settings.width
      record.finish = settings.finish
      record.style = settings.edging
      record.finish2 = settings.edge
    },
  },
  {
    type: 'number',
    label: 'Width (m)',
    step: 0.1,
    min: PATH_WIDTH.min,
    max: PATH_WIDTH.max,
    get: (record) => record.thickness,
    set: (record, value) => {
      record.thickness = value
    },
  },
  {
    type: 'number',
    label: 'Curve (m)',
    step: 0.1,
    get: (record) => record.pitch,
    set: (record, value) => {
      record.pitch = value
    },
  },
  wallLengthField,
  finish('Paving', 'finish'),
  {
    type: 'choice',
    label: 'Edging',
    options: [
      { value: 0, label: 'None' },
      { value: 1, label: 'Flush border' },
      { value: 2, label: 'Raised curb' },
    ],
    get: (record) => record.style,
    set: (record, value) => {
      record.style = value
    },
  },
  finish('Edging finish', 'finish2'),
]

const poolNumber = (label: string, step: number, min: number, max: number, get: (record: ObjectRecord) => number, set: (record: ObjectRecord, value: number) => void): NumberField => ({
  type: 'number',
  label,
  step,
  min,
  max,
  get,
  set: (record, value) => {
    set(record, value)
    Object.assign(record, fitPool(record))
  },
})

const poolFields: Field[] = [
  section('Shape and place'),
  {
    type: 'choice',
    label: 'Shape',
    options: [PoolShape.Rectangle, PoolShape.Rounded, PoolShape.Oval, PoolShape.Kidney].map((value) => ({
      value,
      label: poolShapeNames[value].charAt(0).toUpperCase() + poolShapeNames[value].slice(1),
    })),
    get: (record) => record.style,
    set: (record, value) => {
      record.style = value
      const min = poolMinimum(value)
      record.size = [Math.max(record.size[0], min.length), 0, Math.max(record.size[2], min.width)]
      Object.assign(record, fitPool(record))
    },
  },
  axis('X (m)', 'position', 0, 0.05),
  axis('Z (m)', 'position', 2, 0.05),
  yaw,
  poolNumber('Length (m)', 0.1, POOL_LIMITS.length[0], POOL_LIMITS.length[1], (record) => record.size[0], (record, value) => {
    record.size[0] = value
  }),
  poolNumber('Width (m)', 0.1, POOL_LIMITS.width[0], POOL_LIMITS.width[1], (record) => record.size[2], (record, value) => {
    record.size[2] = value
  }),
  axis('Coping top (m)', 'position', 1, 0.01, POOL_LIMITS.elevation[0], POOL_LIMITS.elevation[1]),
  section('Depth'),
  poolNumber('Shallow end (m)', 0.05, POOL_LIMITS.depth[0], POOL_LIMITS.depth[1], (record) => record.thickness, (record, value) => {
    record.thickness = value
  }),
  {
    type: 'number',
    label: 'Deep end (m)',
    step: 0.05,
    min: POOL_LIMITS.depth[0],
    max: POOL_LIMITS.depth[1],
    get: (record) => record.pitch,
    set: (record, value) => {
      record.pitch = Math.min(value, deepestFor(record.thickness, record.size[0]))
      Object.assign(record, fitPool(record))
    },
  },
  section('Features'),
  roofFlag('Entry steps', PoolFlag.Steps),
  poolNumber('Steps width (m)', 0.1, POOL_LIMITS.steps, POOL_LIMITS.width[1], (record) => record.a[1], (record, value) => {
    record.a = [record.a[0], value]
  }),
  roofFlag('Underwater lights', PoolFlag.Lights),
  roofFlag('Ladder at the deep end', PoolFlag.Ladder),
  section('Finishes'),
  finish('Interior', 'finish', 'poolInterior'),
  finish('Waterline tile', 'finish3', 'poolTile'),
  poolNumber('Coping width (m)', 0.05, POOL_LIMITS.coping[0], POOL_LIMITS.coping[1], (record) => record.overhang, (record, value) => {
    record.overhang = value
  }),
  finish('Coping', 'finish2', 'coping'),
]

const fieldsByKind: Record<string, Field[]> = {
  [ObjectKind.Path]: pathFields,
  [ObjectKind.Pool]: poolFields,
  [POOL_ROUNDED]: [
    ...poolFields.slice(0, 7),
    poolNumber('Corner radius (m)', 0.1, POOL_LIMITS.corner, POOL_LIMITS.width[1] / 2, (record) => record.a[0], (record, value) => {
      record.a = [value, record.a[1]]
    }),
    ...poolFields.slice(7),
  ],
  [ObjectKind.Item]: [axis('X (m)', 'position', 0, 0.05), axis('Z (m)', 'position', 2, 0.05), axis('Above floor (m)', 'position', 1, 0.05, 0, 20), yaw, ...itemSize],
  [ITEM_ON_WALL]: [
    axis('From wall start (m)', 'position', 0, 0.05, 0),
    axis('Above floor (m)', 'position', 1, 0.05, 0, 8),
    {
      type: 'choice',
      label: 'Side of the wall',
      options: [
        { value: 1, label: 'Left, looking from the start' },
        { value: -1, label: 'Right, looking from the start' },
      ],
      get: (record) => (record.position[2] < 0 ? -1 : 1),
      set: (record, value) => {
        record.position[2] = value < 0 ? -1 : 1
      },
    },
    ...itemSize,
  ],
  [ObjectKind.Deck]: [axis('X (m)', 'position', 0, 0.05), axis('Z (m)', 'position', 2, 0.05), yaw, ...deckFields(false)],
  [DECK_ON_WALL]: [
    axis('From wall start (m)', 'position', 0, 0.05, 0),
    {
      type: 'choice',
      label: 'Side of the wall',
      options: [
        { value: 1, label: 'Left, looking from the start' },
        { value: -1, label: 'Right, looking from the start' },
      ],
      get: (record) => (record.position[2] < 0 ? -1 : 1),
      set: (record, value) => {
        record.position[2] = value < 0 ? -1 : 1
      },
    },
    ...deckFields(true),
  ],
  [ObjectKind.Block]: [
    axis('X (m)', 'position', 0, 0.05),
    axis('Z (m)', 'position', 2, 0.05),
    axis('Elevation (m)', 'position', 1, 0.05),
    yaw,
    axis('Width (m)', 'size', 0, 0.05, 0.05, 100),
    axis('Depth (m)', 'size', 2, 0.05, 0.05, 100),
    axis('Height (m)', 'size', 1, 0.05, 0.05, 100),
    finish('Finish', 'finish'),
  ],
  [ObjectKind.Wall]: [
    section('Size'),
    wallLengthField,
    axis('Height (m)', 'size', 1, 0.05, 0.3, 8),
    {
      type: 'number',
      label: 'Thickness (m)',
      step: 0.01,
      min: 0.05,
      max: 1,
      get: (record) => record.thickness,
      set: (record, value) => {
        record.thickness = value
      },
    },
    section('Outside'),
    {
      type: 'choice',
      label: 'Colour scheme',
      options: [{ value: -1, label: 'Custom' }, ...exteriorSchemes.map((scheme, index) => ({ value: index, label: scheme.label }))],
      get: (record) => exteriorSchemes.findIndex((scheme) => schemeMatches(scheme, record)),
      set: (record, value) => {
        const scheme = exteriorSchemes[value]
        if (scheme) applyScheme(scheme, record)
      },
    },
    finish('Main finish (upper)', 'finish', 'exterior'),
    {
      type: 'choice',
      label: 'Brick or stone below',
      options: [{ value: -1, label: 'None' }, ...groupOptions('wainscot')],
      get: (record) => (record.overhang > 0 ? record.style : -1),
      set: (record, value) => {
        if (value < 0) {
          record.overhang = 0
          record.style = 0
          return
        }
        record.style = value
        if (record.overhang <= 0) record.overhang = Math.min(DEFAULT_WAINSCOT, record.size[1])
      },
    },
    {
      type: 'number',
      label: 'Brick height (m)',
      step: 0.05,
      min: 0,
      max: 8,
      get: (record) => record.overhang,
      set: (record, value) => {
        if (value > 0 && record.overhang <= 0) record.style = finishIndexOf('brick-grey')
        record.overhang = value
      },
    },
    section('Inside'),
    finish('Inside finish', 'finish2', 'interior'),
  ],
  [ObjectKind.Door]: [
    section('Style'),
    doorStyleField,
    finish('Door finish', 'finish', 'door'),
    section('Size and place'),
    axis('Width (m)', 'size', 0, 0.05, 0.2, 6),
    axis('Height (m)', 'size', 1, 0.05, 0.2, 4),
    axis('From wall start (m)', 'position', 0, 0.05, 0),
  ],
  [GARAGE]: [
    section('Style'),
    doorStyleField,
    finish('Door finish', 'finish', 'garage'),
    section('Size and place'),
    axis('Width (m)', 'size', 0, 0.05, 0.2, 6),
    axis('Height (m)', 'size', 1, 0.05, 0.2, 4),
    axis('From wall start (m)', 'position', 0, 0.05, 0),
  ],
  [ObjectKind.Window]: [
    section('Style'),
    {
      type: 'choice',
      label: 'Window style',
      options: windowStyleOptions,
      get: (record) => record.style,
      set: (record, value) => {
        record.style = value
      },
    },
    finish('Frame', 'finish', 'frame'),
    section('Size and place'),
    axis('Width (m)', 'size', 0, 0.05, 0.2, 6),
    axis('Height (m)', 'size', 1, 0.05, 0.2, 4),
    axis('Sill (m)', 'position', 1, 0.05, 0, 4),
    axis('From wall start (m)', 'position', 0, 0.05, 0),
  ],
  [ObjectKind.Roof]: [
    section('Style'),
    {
      type: 'choice',
      label: 'Style',
      options: roofStyleOptions,
      get: (record) => record.style,
      set: (record, value) => {
        record.style = value
      },
    },
    {
      type: 'number',
      label: 'Pitch (°)',
      step: 1,
      min: 0,
      max: 60,
      get: (record) => record.pitch,
      set: (record, value) => {
        record.pitch = value
      },
    },
    {
      type: 'number',
      label: 'Overhang (m)',
      step: 0.05,
      min: 0,
      max: 1.5,
      get: (record) => record.overhang,
      set: (record, value) => {
        record.overhang = value
      },
    },
    section('Size and place'),
    axis('Length (m)', 'size', 0, 0.05, 0.5, 120),
    axis('Span (m)', 'size', 2, 0.05, 0.5, 120),
    axis('X (m)', 'position', 0, 0.05),
    axis('Z (m)', 'position', 2, 0.05),
    axis('Eave height (m)', 'position', 1, 0.05),
    yaw,
    section('Finishes'),
    finish('Roofing', 'finish', 'roofing'),
    finish('Gable ends and dormer walls', 'finish2', 'exterior'),
    finish('Trim and gutters', 'finish3', 'trim'),
    section('Details'),
    roofFlag('Ridge and hip caps', RoofFlag.RidgeCaps),
    roofFlag('Gutters', RoofFlag.Gutters),
    {
      type: 'choice',
      label: 'Dormer (walls down to the roof below)',
      options: yesNo,
      get: (record) => (record.flags & RoofFlag.Dormer ? 1 : 0),
      set: (record, value) => {
        record.flags = value ? record.flags | RoofFlag.Dormer | RoofFlag.DormerWindow : record.flags & ~(RoofFlag.Dormer | RoofFlag.DormerWindow)
      },
    },
    roofFlag('Dormer window', RoofFlag.DormerWindow),
  ],
}

/** The selection panel: one field per property of the selected kind, applied to the engine on change. */
const fieldKey = (record: ObjectRecord) =>
  record.kind === ObjectKind.Deck && record.outline?.length
    ? `${TRACED_DECK}${record.outline.length}`
    : record.kind === ObjectKind.Item && record.host
    ? ITEM_ON_WALL
    : record.kind === ObjectKind.Deck && record.host
      ? DECK_ON_WALL
      : isGarage(record)
        ? GARAGE
        : record.kind === ObjectKind.Pool && record.style === PoolShape.Rounded
          ? POOL_ROUNDED
          : String(record.kind)

/** The panel title: garage doors are named as such. */
const titleOf = (record: ObjectRecord) => (isGarage(record) ? 'Garage door' : recordName(record))

export class Inspector {
  private key = ''
  private controls: { field: ValueField; element: HTMLInputElement | HTMLSelectElement }[] = []
  /** Which sections the user has folded away, by label, kept while they work. */
  private readonly folded = new Set<string>()
  private record: ObjectRecord | null = null

  constructor(
    private readonly container: HTMLElement,
    private readonly title: HTMLElement,
    private readonly apply: (record: ObjectRecord) => void,
  ) {}

  show(record: ObjectRecord) {
    this.record = record
    const key = fieldKey(record)
    if (key !== this.key) this.build(key)
    this.title.textContent = `${titleOf(record)} #${record.id}`
    for (const { field, element } of this.controls) {
      if (document.activeElement === element) continue
      const value = String(field.type === 'number' ? round(field.get(record)) : field.get(record))
      // A finish chosen elsewhere (or in an older project) that is not in this part's list still shows by name.
      if (element instanceof HTMLSelectElement && ![...element.options].some((option) => option.value === value)) {
        const known = finishes[Number(value)]
        if (field.type === 'choice' && field.options === finishOptions) continue
        if (known && field.label !== 'Colour scheme') element.append(new Option(known.label, value))
      }
      element.value = value
    }
  }

  private build(key: string) {
    this.key = key
    this.controls = []
    this.container.replaceChildren()
    const fields = fieldsByKind[key] ?? (key.startsWith(TRACED_DECK) ? tracedDeckFields(Number(key.slice(TRACED_DECK.length))) : [])
    let row: HTMLDivElement | null = null
    let parent: HTMLElement = this.container
    for (const field of fields) {
      if (field.type === 'section') {
        const details = document.createElement('details')
        details.className = 'section'
        details.open = !this.folded.has(field.label) && !field.closed
        const summary = document.createElement('summary')
        summary.textContent = field.label
        details.append(summary)
        details.addEventListener('toggle', () => {
          if (details.open) this.folded.delete(field.label)
          else this.folded.add(field.label)
        })
        this.container.append(details)
        parent = details
        row = null
        continue
      }
      const label = document.createElement('label')
      label.className = 'field'
      const caption = document.createElement('span')
      caption.textContent = field.label
      label.append(caption)
      let element: HTMLInputElement | HTMLSelectElement
      if (field.type === 'number') {
        const input = document.createElement('input')
        input.type = 'number'
        input.step = String(field.step)
        if (field.min !== undefined) input.min = String(field.min)
        if (field.max !== undefined) input.max = String(field.max)
        input.addEventListener('keydown', (event) => {
          if (event.key !== 'Escape') return
          event.preventDefault()
          // Put the committed value back before blurring, so the blur fires no change with the typed value.
          if (this.record) input.value = String(round(field.get(this.record)))
          input.blur()
        })
        element = input
      } else {
        const select = document.createElement('select')
        for (const option of field.options) select.append(new Option(option.label, String(option.value)))
        element = select
      }
      element.dataset.label = field.label
      element.addEventListener('change', () => this.commit(field, element))
      label.append(element)
      this.controls.push({ field, element })
      if (field.type === 'choice') {
        parent.append(label)
        row = null
        continue
      }
      if (!row) {
        row = document.createElement('div')
        row.className = 'row'
        parent.append(row)
        row.append(label)
      } else {
        row.append(label)
        row = null
      }
    }
  }

  private commit(field: ValueField, element: HTMLInputElement | HTMLSelectElement) {
    const record = this.record
    if (!record) return
    const value = Number(element.value)
    if (element.value.trim() === '' || !Number.isFinite(value)) {
      element.value = String(field.get(record))
      return
    }
    const next = copyRecord(record)
    field.set(next, value)
    this.apply(next)
    // The engine may clamp the value; show what it kept once the update has round-tripped.
    requestAnimationFrame(() => {
      if (this.record && element.value === String(value) && document.activeElement !== element) {
        element.value = String(field.type === 'number' ? round(field.get(this.record)) : field.get(this.record))
      }
    })
  }
}
