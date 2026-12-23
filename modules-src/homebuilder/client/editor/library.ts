import { FIRST_GARAGE_STYLE, ObjectKind, PoolShape } from '../wasm/Protocol'
import { BED_STYLES, PLANTINGS } from '../../shared/project'
import { catalog } from './catalog'
import { deckPresets } from './deck'
import type { ToolName } from './DrawTools'
import { finishGroups, finishIndexOf, finishes } from './finishes'
import type { FinishGroup, FinishKey } from './finishes'
import { doorStyleOptions, roofStyleOptions, windowStyleOptions } from './Inspector'
import type { PaintSurface } from './paint'
import { pathPresets } from './path'
import { fenceStyles, plantingLabels, rugStyles, stairStyles, structureStyles } from './placed'

export type TabName = 'build' | 'openings' | 'surfaces' | 'outdoors' | 'furnish' | 'view'

/** What choosing a card does. */
export type Choice =
  | { type: 'opening'; tool: 'door' | 'garage' | 'window'; style: number }
  | { type: 'roof'; style: number }
  | { type: 'place'; kind: number; style: number; planting?: number }
  | { type: 'item'; index: number }
  | { type: 'fence'; style: number }
  | { type: 'deck'; preset: number }
  | { type: 'path'; preset: number }
  | { type: 'pool'; shape: number }
  | { type: 'paint'; surface: PaintSurface; finish: number }

export type Entry = { id: string; label: string; words: string; choice: Choice }

/** A button in a tab: it may start a tool, do something at once, and list the cards that go with it. */
export type Section = {
  id: string
  tab: TabName
  label: string
  hint: string
  key?: string
  tool?: ToolName
  action?: 'block' | 'lot'
  entries: readonly Entry[]
}

export const tabNames: Record<TabName, string> = {
  build: 'Build',
  openings: 'Openings',
  surfaces: 'Surfaces',
  outdoors: 'Outdoors',
  furnish: 'Furnish',
  view: 'View',
}

const entry = (id: string, label: string, choice: Choice, words = ''): Entry => ({ id, label, choice, words: `${label} ${words}`.toLowerCase() })

const items = (...categories: string[]): Entry[] =>
  catalog.filter((model) => categories.includes(model.category)).map((model) => entry(`item:${model.key}`, model.label, { type: 'item', index: model.index }, `${model.category} ${model.mount}`))

const swatchKeys = (surface: PaintSurface, group: FinishGroup, only?: (key: FinishKey) => boolean): Entry[] =>
  finishGroups[group]
    .filter((key) => !only || only(key))
    .map((key) => {
      const index = finishIndexOf(key)
      return entry(`paint:${surface}:${key}`, finishes[index].label, { type: 'paint', surface, finish: index }, surface)
    })

const isCarpet = (key: FinishKey) => /^(carpet|loop|weave)-/.test(key)
const isBoards = (key: FinishKey) => /maple|oak|walnut|hickory|parquet|mahogany|boards/.test(key)

const deckFinishes: FinishKey[] = [
  'deck-cedar', 'deck-teak', 'deck-ipe', 'deck-grey', 'deck-composite', 'deck-charcoal', 'deck-redwood', 'deck-sand', 'lumber-treated', 'cedar-boards',
  'grey-boards', 'wood-walnut', 'porch-grey', 'porch-green', 'porch-white', 'porch-blue', 'porch-checker', 'patio-tile', 'bluestone', 'slate-tile', 'terracotta', 'concrete',
]
const pavingFinishes: FinishKey[] = [
  'concrete-light', 'concrete', 'asphalt', 'pavers-brick', 'brick-herringbone', 'pavers-grey', 'pavers-sand', 'hex-pavers', 'patio-tile', 'bluestone', 'flagstone',
  'cobbles', 'travertine', 'tile-travertine', 'terracotta', 'gravel', 'pea-gravel', 'river-stones', 'mulch', 'deck-cedar', 'grey-boards',
]
const swatches = (surface: PaintSurface, keys: readonly FinishKey[]): Entry[] =>
  keys.map((key) => entry(`paint:${surface}:${key}`, finishes[finishIndexOf(key)].label, { type: 'paint', surface, finish: finishIndexOf(key) }, surface))

/** The outline a new bed of each planting starts with. */
const bedShapes: Record<string, (typeof BED_STYLES)[number]> = {
  bare: 'rectangle', perennials: 'kidney', cottage: 'rectangle', shrubs: 'rounded', evergreens: 'rectangle', grasses: 'oval', ferns: 'corner', rockery: 'kidney', meadow: 'oval',
}

const structures = (...keys: string[]): Entry[] =>
  structureStyles.flatMap((style, index) => (keys.includes(style.key) ? [entry(`structure:${style.key}`, style.label, { type: 'place', kind: ObjectKind.Structure, style: index }, 'garden outdoor')] : []))

const shelters = ['pergola', 'arbor', 'gazebo', 'pavilion', 'trellis', 'shed', 'greenhouse', 'footbridge']
const water = ['pond', 'fountain', 'birdbath', 'hot-tub']
const lights = ['lamp-post', 'path-light']

export const sections: readonly Section[] = [
  { id: 'wall', tab: 'build', label: 'Wall', key: 'W', tool: 'wall', hint: 'Press and drag to draw one wall, or click corner by corner.', entries: [] },
  { id: 'room', tab: 'build', label: 'Room', key: 'M', tool: 'room', hint: 'Drag from one corner to the opposite one for four walls at once.', entries: [] },
  {
    id: 'stairs', tab: 'build', label: 'Stairs', key: 'T', hint: 'Choose a shape, then click the floor. The stairs climb one storey and open the floor above.',
    entries: stairStyles.map((style, index) => entry(`stairs:${style.key}`, style.label, { type: 'place', kind: ObjectKind.Stairs, style: index }, 'stairs steps')),
  },
  {
    id: 'roof', tab: 'build', label: 'Roof', hint: "Choose a shape to roof the floor you are on. It replaces that floor's roofs and keeps dormers.",
    entries: roofStyleOptions.map((option) => entry(`roof:${option.value}`, option.label, { type: 'roof', style: option.value }, 'roof')),
  },
  { id: 'dormer', tab: 'build', label: 'Dormer', key: 'O', tool: 'dormer', hint: "Click a roof slope where the dormer's front wall should stand.", entries: [] },
  { id: 'block', tab: 'build', label: 'Block', key: 'B', action: 'block', hint: 'A plain block at the middle of the view, for anything you want to mock up.', entries: [] },

  {
    id: 'door', tab: 'openings', label: 'Doors', key: 'D', tool: 'door', hint: 'Choose a style, then click a wall.',
    entries: doorStyleOptions.filter((option) => option.value < FIRST_GARAGE_STYLE).map((option) => entry(`door:${option.value}`, option.label, { type: 'opening', tool: 'door', style: option.value }, 'door')),
  },
  {
    id: 'garage', tab: 'openings', label: 'Garage doors', key: 'G', tool: 'garage', hint: 'Choose a style, then click a wall.',
    entries: doorStyleOptions.filter((option) => option.value >= FIRST_GARAGE_STYLE).map((option) => entry(`door:${option.value}`, option.label.replace(/^Garage, /, '').replace(/^./, (letter) => letter.toUpperCase()), { type: 'opening', tool: 'garage', style: option.value }, 'garage door')),
  },
  {
    id: 'window', tab: 'openings', label: 'Windows', key: 'N', tool: 'window', hint: 'Choose a style, then click a wall.',
    entries: windowStyleOptions.map((option) => entry(`window:${option.value}`, option.label, { type: 'opening', tool: 'window', style: option.value }, 'window')),
  },

  { id: 'floor-wood', tab: 'surfaces', label: 'Wood floors', hint: "Choose a floor, then click a room. Shift-click lays it in every room on this floor.", entries: swatchKeys('floor', 'floor', isBoards) },
  { id: 'floor-tile', tab: 'surfaces', label: 'Tile and stone', hint: 'Choose a floor, then click a room. Shift-click lays it in every room on this floor.', entries: swatchKeys('floor', 'floor', (key) => !isBoards(key) && !isCarpet(key)) },
  { id: 'floor-carpet', tab: 'surfaces', label: 'Carpet', hint: 'Choose a carpet, then click a room. Shift-click lays it in every room on this floor.', entries: swatchKeys('floor', 'carpet') },
  { id: 'walls-inside', tab: 'surfaces', label: 'Inside walls', hint: 'Choose a finish, then click a room. Shift-click does every room on this floor.', entries: swatchKeys('walls', 'interior') },
  { id: 'ceiling', tab: 'surfaces', label: 'Ceilings', hint: 'Choose a finish, then click a room. Shift-click does every room on this floor.', entries: swatchKeys('ceiling', 'ceiling') },
  { id: 'walls-outside', tab: 'surfaces', label: 'Outside walls', hint: 'Choose a finish, then click a wall. Shift-click does the whole floor.', entries: swatchKeys('exterior', 'exterior') },
  { id: 'roofing', tab: 'surfaces', label: 'Roofing', hint: 'Choose a roofing, then click a roof. Shift-click does every roof.', entries: swatchKeys('roof', 'roofing') },
  { id: 'porch', tab: 'surfaces', label: 'Decks and porches', hint: 'Choose a surface, then click a deck or stairs. Shift-click does every deck.', entries: swatches('deck', deckFinishes) },
  { id: 'paving', tab: 'surfaces', label: 'Paths and patios', hint: 'Choose a paving, then click a path, drive or patio.', entries: swatches('paving', pavingFinishes) },

  {
    id: 'deck', tab: 'outdoors', label: 'Decks', key: 'K', tool: 'deck', hint: 'Trace a deck corner by corner, or drag a rectangle.',
    entries: deckPresets.map((preset, index) => entry(`deck:${index}`, preset.label, { type: 'deck', preset: index }, 'deck porch')),
  },
  {
    id: 'path', tab: 'outdoors', label: 'Paths and drives', key: 'P', tool: 'path', hint: 'Click to start, click at each turn, Enter to finish.',
    entries: pathPresets.map((preset, index) => entry(`path:${index}`, preset.label, { type: 'path', preset: index }, 'path drive walk patio')),
  },
  {
    id: 'pool', tab: 'outdoors', label: 'Pools', key: 'Q', tool: 'pool', hint: 'Drag across open ground from the shallow end to the far corner.',
    entries: [['Rectangle', PoolShape.Rectangle], ['Rounded corners', PoolShape.Rounded], ['Oval', PoolShape.Oval], ['Kidney', PoolShape.Kidney]].map(([label, shape]) =>
      entry(`pool:${shape}`, String(label), { type: 'pool', shape: Number(shape) }, 'pool swimming water')),
  },
  {
    id: 'fence', tab: 'outdoors', label: 'Fences and hedges', key: 'E', tool: 'fence', hint: 'Click to start, click at each corner, Enter to finish. Add a gate in the panel.',
    entries: fenceStyles.map((style, index) => entry(`fence:${style.key}`, style.label, { type: 'fence', style: index }, 'fence hedge wall')),
  },
  {
    id: 'bed', tab: 'outdoors', label: 'Garden beds', hint: 'Choose a planting, then click the ground. Shape and edging are in the panel.',
    entries: PLANTINGS.map((key, planting) => entry(`bed:${key}`, key === 'bare' ? 'Bare bed' : plantingLabels[key], { type: 'place', kind: ObjectKind.Bed, style: BED_STYLES.indexOf(bedShapes[key]), planting }, 'garden bed plants flowers')),
  },
  { id: 'trees', tab: 'outdoors', label: 'Trees', hint: 'Click the ground to plant. Shift-click keeps planting. R turns.', entries: items('Trees') },
  { id: 'plants', tab: 'outdoors', label: 'Shrubs and flowers', hint: 'Click the ground to plant. Shift-click keeps planting. R turns.', entries: items('Shrubs', 'Flowers') },
  { id: 'rocks', tab: 'outdoors', label: 'Rocks and decor', hint: 'Click the ground to place. Shift-click places more.', entries: [...items('Rocks'), ...items('Garden')] },
  { id: 'shelters', tab: 'outdoors', label: 'Garden buildings', hint: 'Click the ground to place. R turns it.', entries: structures(...shelters) },
  { id: 'water', tab: 'outdoors', label: 'Water and spa', hint: 'Click the ground to place. R turns it.', entries: structures(...water) },
  { id: 'patio', tab: 'outdoors', label: 'Patio and yard', hint: 'Click the ground or a deck to place. R turns it.', entries: [...items('Patio'), ...structures(...structureStyles.map((style) => style.key).filter((key) => ![...shelters, ...water, ...lights].includes(key)))] },
  { id: 'outdoor-lights', tab: 'outdoors', label: 'Outdoor lights', hint: 'Lamps come on as the sun goes down.', entries: [...structures(...lights), ...items('Lighting').filter((card) => /street|lantern|caged/.test(card.id))] },
  { id: 'lot', tab: 'outdoors', label: 'Ground and lawn', key: 'L', action: 'lot', hint: 'Grade the ground and choose how the lawn is mown.', entries: [] },

  { id: 'living', tab: 'furnish', label: 'Living room', key: 'F', hint: 'Click the floor to place. R turns it, Shift-click places more.', entries: items('Living') },
  { id: 'dining', tab: 'furnish', label: 'Kitchen and dining', hint: 'Click the floor to place. R turns it, Shift-click places more.', entries: items('Kitchen', 'Dining') },
  { id: 'bedroom', tab: 'furnish', label: 'Bedroom', hint: 'Click the floor to place. R turns it.', entries: items('Bedroom') },
  { id: 'storage', tab: 'furnish', label: 'Office and storage', hint: 'Click the floor to place. R turns it.', entries: items('Office', 'Storage') },
  { id: 'lighting', tab: 'furnish', label: 'Lighting', hint: 'Lamps light the room around them. Place them on tables, walls or ceilings.', entries: items('Lighting') },
  { id: 'decor', tab: 'furnish', label: 'Decor', hint: 'Pictures and mirrors go on a wall; the rest on a floor or table.', entries: items('Decor') },
  {
    id: 'rug', tab: 'furnish', label: 'Rugs', hint: 'Click the floor to lay one. Colours and pattern are in the panel.',
    entries: rugStyles.map((style, index) => entry(`rug:${style.key}`, style.label, { type: 'place', kind: ObjectKind.Rug, style: index }, 'rug carpet')),
  },
]

const byId = new Map(sections.flatMap((section) => section.entries.map((card) => [card.id, card] as const)))

export const entryById = (id: string) => byId.get(id) ?? null

/** Every card whose words hold all the words searched for, once each, in the order of the tabs. */
export function searchLibrary(query: string): Entry[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) return []
  return [...byId.values()].filter((card) => words.every((word) => card.words.includes(word)))
}
