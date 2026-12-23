import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { test } from 'node:test'
import { packRows } from '../modules-src/homebuilder/client/capture/Capture'
import { finishes } from '../modules-src/homebuilder/client/editor/finishes'
import {
  CommandType,
  DeckSide,
  DeckStyle,
  EventType,
  GradeMode,
  LAWN_PATTERNS,
  OBJECT_RECORD_BYTES,
  ObjectKind,
  PROTOCOL_VERSION,
  POOL_LIMITS,
  PathEdging,
  PickKind,
  PoolFlag,
  PoolShape,
  RoofFlag,
  RoofStyle,
  WallView,
  drainEvents,
  emptyRecord,
  encode,
  readObjectRecord,
  writeObjectRecord,
} from '../modules-src/homebuilder/client/wasm/Protocol'
import type { ObjectRecord } from '../modules-src/homebuilder/client/wasm/Protocol'
import {
  defaultWall,
  endsAt,
  fitOpeningOffset,
  parsePlan,
  projectToScreen,
  dormerOn,
  snapPoint,
} from '../modules-src/homebuilder/client/editor/plan'
import { MAX_ITEM_SCALE, MIN_ITEM_SCALE, catalog, catalogIndex, searchCatalog } from '../modules-src/homebuilder/client/editor/catalog'
import { ceilingHeight, itemPlaceable, onWall } from '../modules-src/homebuilder/client/editor/ItemPlacer'
import { DECK_LIMITS, GUARD_HEIGHT, freeDeck, ledgerDeck, ledgerHeight, wallSide } from '../modules-src/homebuilder/client/editor/deck'
import { exportText } from '../modules-src/homebuilder/client/save/ProjectStore'
import { COPING_RISE, copingHeight, defaultPool, fitPool, poolBetween, poolCorners } from '../modules-src/homebuilder/client/editor/pool'
import { finishGroups } from '../modules-src/homebuilder/client/editor/finishes'
import { PATH_WIDTH, defaultPath, maxBend, pathChain, pathEndsAt, pathPresets, presetOf, presetSettings, projectOnPath, smoothBends, snapPathPoint } from '../modules-src/homebuilder/client/editor/path'
import {
  MAX_NAME_BYTES,
  MAX_OBJECTS,
  MAX_PROJECT_BYTES,
  MAX_TERRAIN_SAMPLES,
  TERRAIN_CELL,
  MIN_LOT,
  MAX_LOT,
  LAWN_LIMITS,
  terrainGrid,
  PROJECT_ENVELOPE_BYTES,
  PROJECT_FILE_KIND,
  PROJECT_SCHEMA_VERSION,
  parseProjectFile,
  projectFile,
  projectObjectSchema,
} from '../modules-src/homebuilder/shared/project'

const root = resolve(import.meta.dirname, '..')
const native = (path: string) => readFileSync(join(root, 'modules-src/homebuilder/native', path), 'utf8')

function cppEnum(source: string, name: string): Record<string, number> {
  const body = source.match(new RegExp(`enum class ${name} : \\w+ \\{([^}]*)\\}`))?.[1]
  assert.ok(body, `enum ${name} not found`)
  return Object.fromEntries([...body.matchAll(/(\w+) = (\d+)/g)].map((match) => [match[1], Number(match[2])]))
}

test('command and event numbers match native/src/core/Protocol.h', () => {
  const header = native('src/core/Protocol.h')
  assert.deepEqual(cppEnum(header, 'CommandType'), { ...CommandType })
  assert.deepEqual(cppEnum(header, 'EventType'), { ...EventType })
  assert.equal(Number(header.match(/kProtocolVersion = (\d+)/)?.[1]), PROTOCOL_VERSION)
  assert.equal(Number(header.match(/sizeof\(ObjectRecord\) == (\d+)/)?.[1]), OBJECT_RECORD_BYTES)
})

test('object kinds, roof styles, pick kinds and wall views match the engine', () => {
  assert.deepEqual(cppEnum(native('src/doc/Document.h'), 'ObjectKind'), { ...ObjectKind })
  assert.deepEqual(cppEnum(native('src/doc/Document.h'), 'RoofStyle'), { ...RoofStyle })
  assert.deepEqual(cppEnum(native('src/doc/Pick.h'), 'PickKind'), { ...PickKind })
  assert.deepEqual(cppEnum(native('src/scene/Scene.h'), 'WallView'), { ...WallView })
})

test('finish keys and order match the C++ finish table', () => {
  const source = native('src/doc/Document.cpp')
  const keys = [...source.matchAll(/\{"([a-z-]+)", "[^"]+", (?:recoloured\()?\{\{/g)].map((match) => match[1])
  assert.deepEqual(keys, finishes.map((finish) => finish.key))
})

test('object records round-trip through the 96-byte layout', () => {
  const view = new DataView(new ArrayBuffer(OBJECT_RECORD_BYTES))
  const object = {
    ...emptyRecord(ObjectKind.Roof),
    id: 7,
    finish: 3,
    position: [1.5, 3, -2.25] as [number, number, number],
    yaw: 90,
    size: [8, 0, 6] as [number, number, number],
    finish2: 4,
    level: 2,
    host: 0,
    style: RoofStyle.Hip,
    a: [0.5, -1] as [number, number],
    b: [4, 2.5] as [number, number],
    thickness: 0.25,
    pitch: 35,
    overhang: 0.5,
    model: 12,
    finish3: 5,
    flags: RoofFlag.RidgeCaps | RoofFlag.Gutters,
  }
  assert.equal(OBJECT_RECORD_BYTES, 96)
  writeObjectRecord(view, 0, object)
  assert.deepEqual(readObjectRecord(view, 0), object)
})

test('event decoder stops at truncated records and clears the buffer', () => {
  const heap = new Uint8Array(256)
  const view = new DataView(heap.buffer)
  view.setUint32(4, 200, true)
  view.setUint16(16, EventType.Created, true)
  view.setUint16(18, 8, true)
  view.setUint32(20, 11, true)
  view.setUint32(24, 42, true)
  view.setUint16(28, EventType.DocChanged, true)
  view.setUint16(30, 200, true)
  view.setUint32(0, 16, true)
  const events = drainEvents(heap, 0)
  assert.deepEqual(events, [{ type: 'created', tag: 11, id: 42 }])
  assert.equal(view.getUint32(0, true), 0)
})

const sample = {
  schema: 1,
  units: 'm',
  name: 'Test',
  lot: { width: 30, depth: 24 },
  nextId: 3,
  objects: [
    { id: 1, kind: 'block', position: [0, 0, 0], yaw: 0, size: [1, 1, 1], finish: 'drywall-white' },
    { id: 2, kind: 'block', name: 'Shed', position: [2, 0, 1], yaw: 45, size: [2, 2.4, 3], finish: 'siding-grey' },
  ],
}

const house = {
  schema: 2,
  units: 'm',
  name: 'House',
  lot: { width: 30, depth: 24 },
  nextId: 7,
  objects: [
    { id: 1, kind: 'wall', level: 0, a: [-4, -3], b: [4, -3], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 2, kind: 'wall', level: 0, a: [4, -3], b: [4, 3], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 3, kind: 'wall', level: 0, a: [4, 3], b: [-4, 3], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 4, kind: 'wall', level: 0, a: [-4, 3], b: [-4, -3], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 5, kind: 'door', host: 1, offset: 4, sill: 0, width: 0.9, height: 2.1, finish: 'wood-oak' },
    { id: 6, kind: 'roof', level: 0, position: [0, 3, 0], yaw: 0, length: 8.2, span: 6.2, style: 'gable', pitch: 30, overhang: 0.4, finish: 'roof-charcoal', gable: 'siding-grey' },
  ],
}

test('schema 2 projects with walls, openings and roofs parse; bad kinds do not', () => {
  const parsed = parseProjectFile(JSON.stringify(house))
  assert.ok(parsed.ok)
  assert.deepEqual(parsed.document, house)
  assert.ok(!parseProjectFile(JSON.stringify({ ...house, objects: [{ ...house.objects[5], style: 'dome' }] })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...house, objects: [{ ...house.objects[0], level: 9 }] })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...house, objects: [{ id: 9, kind: 'stair' }] })).ok)
})

test('the plan helpers snap to wall ends, walls, angles and the grid', () => {
  const plan = parsePlan(JSON.stringify(house))
  assert.ok(plan)
  assert.equal(plan.walls.length, 4)
  assert.equal(plan.openings.length, 1)
  assert.deepEqual(plan.records.find((record) => record.id === 6)?.size, [8.2, 0, 6.2])
  assert.deepEqual(snapPoint(plan, 0, [3.9, -2.9]), { point: [4, -3], kind: 'end' })
  const onWall = snapPoint(plan, 0, [1.02, -2.9])
  assert.equal(onWall.kind, 'wall')
  assert.equal(onWall.wall, 1)
  assert.deepEqual(onWall.point, [1, -3])
  assert.deepEqual(snapPoint(plan, 0, [1.03, 1.02]), { point: [1.05, 1], kind: 'grid' })
  const angled = snapPoint(plan, 0, [2.02, 1.97], { from: [0, 0] })
  assert.equal(angled.kind, 'angle')
  assert.ok(Math.abs(angled.point[0] - angled.point[1]) < 1e-3)
  assert.equal(snapPoint(plan, 0, [1.234, 0.5], { free: true }).kind, 'free')
  assert.deepEqual(snapPoint(plan, 1, [3.9, -2.9]).kind, 'grid')
  assert.deepEqual(endsAt(plan, 0, [4, -3]), [{ id: 1, end: 'b' }, { id: 2, end: 'a' }])
  const wall = defaultWall(0, [0, 0], [3, 0])
  assert.equal(fitOpeningOffset(wall, 0.1, 0.9), 0.5)
  assert.equal(fitOpeningOffset(wall, 1.5, 0.9), 1.5)
  assert.equal(fitOpeningOffset(wall, 9, 0.9), 2.5)
  const identity = [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1]
  assert.deepEqual(projectToScreen(identity, 0, 0, 0, 200, 100), [100, 50])
})

test('project files: wrapped, bare, newer and damaged', () => {
  const wrapped = parseProjectFile(JSON.stringify(projectFile(sample as never)))
  assert.ok(wrapped.ok)
  assert.equal(JSON.parse(JSON.stringify(projectFile(sample as never))).kind, PROJECT_FILE_KIND)
  assert.ok(parseProjectFile(JSON.stringify(sample)).ok)
  const newer = parseProjectFile(JSON.stringify({ ...sample, schema: PROJECT_SCHEMA_VERSION + 1 }))
  assert.ok(!newer.ok && newer.message.includes('newer'))
  assert.ok(!parseProjectFile('{').ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...sample, objects: [{ ...sample.objects[0], position: [0, 0] }] })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...sample, units: 'ft' })).ok)
})

test('capture rows drop padding, swap BGRA and force opaque alpha', () => {
  const width = 2
  const height = 2
  const bytesPerRow = 256
  const source = new Uint8Array(bytesPerRow * height)
  source.set([10, 20, 30, 0, 40, 50, 60, 7], 0)
  source.set([1, 2, 3, 4, 5, 6, 7, 8], bytesPerRow)
  const bgra = packRows(source, width, height, bytesPerRow, true)
  assert.deepEqual([...bgra], [30, 20, 10, 255, 60, 50, 40, 255, 3, 2, 1, 255, 7, 6, 5, 255])
  const rgba = packRows(source, width, height, bytesPerRow, false)
  assert.deepEqual([...rgba], [10, 20, 30, 255, 40, 50, 60, 255, 1, 2, 3, 255, 5, 6, 7, 255])
})

const furnished = {
  ...house,
  schema: 3,
  nextId: 10,
  objects: [
    ...house.objects,
    { id: 7, kind: 'item', model: 'sofa-carved', size: [2.7312, 1.1183, 0.9251], level: 0, position: [0, 0, 1.5], yaw: 180 },
    { id: 8, kind: 'item', model: 'picture-landscape', size: [0.75, 0.5, 0.03], host: 3, offset: 4, elevation: 1.2, side: -1 },
    { id: 9, kind: 'item', model: 'vase', size: [0.2, 0.4, 0.2], level: 0, position: [0, 0.4, -1], yaw: 0 },
  ],
}

test('schema 3 items parse, become plan records, and keep to the catalog', () => {
  const parsed = parseProjectFile(JSON.stringify(furnished))
  assert.ok(parsed.ok)
  assert.deepEqual(parsed.document, furnished)
  assert.ok(!parseProjectFile(JSON.stringify({ ...furnished, objects: [{ ...furnished.objects[7], side: 0 }] })).ok)
  const plan = parsePlan(JSON.stringify(furnished))
  assert.ok(plan)
  assert.equal(plan.items.length, 3)
  const picture = plan.items.find((item) => item.id === 8)
  assert.deepEqual(picture?.position, [4, 1.2, -1])
  assert.equal(picture?.host, 3)
  assert.equal(picture?.model, catalogIndex('picture-landscape'))
  const unknown = parsePlan(JSON.stringify({ ...furnished, objects: [{ id: 1, kind: 'item', model: 'spaceship', size: [1, 1, 1] }] }))
  assert.equal(unknown?.items.length, 0)
})

test('the page catalog matches the engine table, model for model', () => {
  const source = native('src/doc/Catalog.inc')
  const keys = [...source.matchAll(/^\s*\{"([a-z0-9-]+)", ModelMount::(\w+),/gm)].map((match) => [match[1], match[2].toLowerCase()])
  assert.deepEqual(keys, catalog.map((model) => [model.key, model.mount]))
  const header = native('src/doc/Catalog.h')
  assert.equal(Number(header.match(/kMinItemScale = ([\d.]+)f/)?.[1]), MIN_ITEM_SCALE)
  assert.equal(Number(header.match(/kMaxItemScale = ([\d.]+)f/)?.[1]), MAX_ITEM_SCALE)
  assert.equal(Number(native('src/doc/Document.h').match(/kSchemaVersion = (\d+)/)?.[1]), PROJECT_SCHEMA_VERSION)
  assert.ok(searchCatalog('chair', '').every((model) => model.label.toLowerCase().includes('chair')))
  assert.ok(searchCatalog('', 'Lighting').every((model) => model.category === 'Lighting'))
})

test('wall items land on the face the pointer is on, inside the wall', () => {
  const wall = defaultWall(1, [0, 0], [4, 0])
  wall.id = 5
  const picture = itemPlaceable(catalogIndex('picture-landscape')!)
  const left = onWall(wall, picture, [...picture.size], [3.9, 3 + 1.5, 0.1], [0, 1])
  assert.equal(left.host, 5)
  assert.equal(left.position[2], 1)
  assert.equal(left.position[0], Math.round((4 - picture.size[0] / 2) * 1000) / 1000)
  assert.equal(left.position[1], Math.round((1.5 - picture.size[1] / 2) * 1000) / 1000)
  assert.equal(onWall(wall, picture, [...picture.size], [1, 3 + 1.5, -0.1], [0, -1]).position[2], -1)
  assert.equal(onWall(wall, picture, [...picture.size], [1, 3 + 9, 0], [0, 1]).position[1], wall.size[1] - picture.size[1])
  const plan = parsePlan(JSON.stringify(furnished))!
  assert.equal(ceilingHeight(plan, 0), 3)
  assert.equal(ceilingHeight(plan, 2), 3)
  assert.equal(ceilingHeight(plan, 0, 2.7), 2.7)
})

test('item records are either free or on a wall, never neither or both', () => {
  const valid = (record: object) => projectObjectSchema.safeParse({ id: 1, kind: 'item', model: 'sofa-carved', size: [2, 1, 1], ...record }).success
  assert.equal(valid({ level: 0, position: [0, 0, 0], yaw: 0 }), true)
  assert.equal(valid({ host: 2, offset: 1, elevation: 1.2, side: -1 }), true)
  assert.equal(valid({}), false)
  assert.equal(valid({ level: 0, position: [0, 0, 0] }), false)
  assert.equal(valid({ host: 2, offset: 1, elevation: 1.2 }), false)
  assert.equal(valid({ level: 0, position: [0, 0, 0], yaw: 0, host: 2, offset: 1, elevation: 1, side: 1 }), false)
  assert.equal(valid({ host: 2, offset: 1, elevation: 1, side: 1, yaw: 0 }), false)
})

test('document limits match native/src/doc/Document.h', () => {
  const header = native('src/doc/Document.h')
  const constant = (name: string) => Number(header.match(new RegExp(`constexpr size_t ${name} = (\\d+);`))?.[1])
  assert.equal(constant('kMaxObjects'), MAX_OBJECTS)
  assert.equal(constant('kMaxDocumentBytes'), MAX_PROJECT_BYTES)
  assert.equal(constant('kMaxNameBytes'), MAX_NAME_BYTES)
  // A D1 value holds at most 2,000,000 bytes; the save request and export file add at most the envelope.
  assert.ok(MAX_PROJECT_BYTES + PROJECT_ENVELOPE_BYTES <= 2_000_000)
})

test('the lot keeps its lawn and grading; schema 3 files without them still open', () => {
  const heights = Array.from({ length: 9 * 10 }, (_, i) => [0, 120, -350, 8000, -8000][i % 5])
  const lot = {
    width: 4,
    depth: 4.5,
    lawn: { pattern: 'diamonds' as const, length: 0.05, stripe: 1.5, angle: 30 },
    terrain: { columns: 9, rows: 10, heights },
  }
  const graded = parseProjectFile(JSON.stringify({ ...house, schema: PROJECT_SCHEMA_VERSION, lot }))
  assert.ok(graded.ok)
  assert.deepEqual(graded.document.lot, lot)
  assert.ok(parseProjectFile(JSON.stringify({ ...house, schema: 3 })).ok)
  const refused = (change: object) => !parseProjectFile(JSON.stringify({ ...house, lot: { ...lot, ...change } })).ok
  const withHeight = (value: number) => ({ terrain: { ...lot.terrain, heights: heights.map((h, i) => (i === 1 ? value : h)) } })
  assert.ok(refused({ terrain: { ...lot.terrain, heights: heights.slice(1) } }), 'heights must fill the grid')
  assert.ok(refused(withHeight(1.5)), 'heights are whole millimetres')
  assert.ok(refused(withHeight(8001)), 'grading stops at 8 m')
  assert.ok(refused({ terrain: { columns: MAX_TERRAIN_SAMPLES + 1, rows: 1, heights: [] } }))
  // The engine would clear a grid that does not fit the lot, so it is refused rather than saved.
  assert.ok(refused({ width: 30, depth: 24 }), 'the grid must fit the lot')
  assert.ok(refused({ terrain: { columns: 2, rows: 2, heights: [10, 20, 30, 40] } }), 'a 2 × 2 grid does not fit a 4 × 4.5 m lot')
  assert.ok(refused({ lawn: { ...lot.lawn, pattern: 'spirals' } }))
  // Lawn values the engine would change on load are refused too.
  assert.ok(refused({ lawn: { ...lot.lawn, length: 0.5 } }), 'grass is at most 40 cm')
  assert.ok(refused({ lawn: { ...lot.lawn, length: 0.0505 } }), 'grass length is kept to the millimetre')
  assert.ok(refused({ lawn: { ...lot.lawn, stripe: 0.3 } }), 'stripes are at least 40 cm')
  assert.ok(refused({ lawn: { ...lot.lawn, angle: -90 } }), 'the angle runs from just over -90 to 90')
  assert.ok(refused({ lawn: { ...lot.lawn, angle: 17.35 } }), 'the angle is kept to a tenth of a degree')
  assert.ok(!refused({ lawn: { ...lot.lawn, length: 0.4, stripe: 0.4, angle: 90 } }))
})

test('the grading grid of a lot matches the engine', () => {
  const header = native('src/doc/Document.h')
  const constant = (name: string) => Number(header.match(new RegExp(`constexpr float ${name} = ([\\d.]+)f;`))?.[1])
  assert.equal(constant('kTerrainCell'), TERRAIN_CELL)
  assert.equal(constant('kMinLot'), MIN_LOT)
  assert.equal(constant('kMaxLot'), MAX_LOT)
  assert.deepEqual([constant('kMinGrassLength'), constant('kMaxGrassLength')], [...LAWN_LIMITS.length])
  assert.deepEqual([constant('kMinStripe'), constant('kMaxStripe')], [...LAWN_LIMITS.stripe])
  // The same sizes the engine tests use, worked by hand from doc::terrainGrid.
  assert.deepEqual(terrainGrid(30, 24), { cell: 0.5, columns: 61, rows: 49 })
  assert.deepEqual(terrainGrid(30.25, 24.3), { cell: 0.5, columns: 62, rows: 50 })
  assert.deepEqual(terrainGrid(64, 64), { cell: 0.5, columns: 129, rows: 129 })
  assert.deepEqual(terrainGrid(64.5, 10), { cell: 0.75, columns: 87, rows: 15 })
  assert.deepEqual(terrainGrid(400, 400), { cell: 3.25, columns: 125, rows: 125 })
  assert.deepEqual(terrainGrid(1, 1000), terrainGrid(4, 400))
})

test('lawn patterns, grading modes and grading limits match the engine', () => {
  const header = native('src/doc/Document.h')
  assert.equal(Number(header.match(/constexpr uint32_t kMaxTerrainSamples = (\d+);/)?.[1]), MAX_TERRAIN_SAMPLES)
  assert.equal(Number(header.match(/constexpr float kMaxGrade = ([\d.]+)f;/)?.[1]) * 1000, 8000)
  assert.equal(Number(header.match(/constexpr float kMinGrade = (-[\d.]+)f;/)?.[1]) * 1000, -8000)
  const patterns = cppEnum(header, 'LawnPattern')
  assert.deepEqual(Object.values(patterns), LAWN_PATTERNS.map((_, index) => index))
  assert.deepEqual(Object.keys(patterns).map((key) => key.toLowerCase()), [...LAWN_PATTERNS])
  assert.deepEqual(cppEnum(native('src/doc/Terrain.h'), 'GradeMode'), GradeMode)
})

test('a worst-case full document exports compactly and imports again', () => {
  const quotes = '"'.repeat(MAX_NAME_BYTES)
  const document = {
    schema: PROJECT_SCHEMA_VERSION,
    units: 'm' as const,
    name: quotes,
    lot: {
      width: 64,
      depth: 64,
      lawn: { pattern: 'diamonds' as const, length: 0.123, stripe: 1.234, angle: -89.9 },
      terrain: {
        columns: MAX_TERRAIN_SAMPLES,
        rows: MAX_TERRAIN_SAMPLES,
        heights: Array.from({ length: MAX_TERRAIN_SAMPLES * MAX_TERRAIN_SAMPLES }, (_, i) => (i % 2 ? -7999 : 7999)),
      },
    },
    nextId: 4_294_967_294,
    objects: Array.from({ length: MAX_OBJECTS }, (_, i) => ({
      id: 4_294_967_293 - i,
      kind: 'block' as const,
      name: quotes,
      position: [-1.1754944e-38, -19.876543, 1.1754944e-38] as [number, number, number],
      yaw: 1.1754944e-38,
      size: [12.345679, 59.876543, 0.050000004] as [number, number, number],
      finish: 'roof-charcoal',
    })),
  }
  const text = exportText(document)
  assert.ok(Buffer.byteLength(text) <= MAX_PROJECT_BYTES + PROJECT_ENVELOPE_BYTES, `${Buffer.byteLength(text)} bytes`)
  assert.ok(Buffer.byteLength(JSON.stringify(document)) <= MAX_PROJECT_BYTES)
  const back = parseProjectFile(text)
  assert.ok(back.ok)
  assert.deepEqual(back.document, document)
  // One object over the cap, and names the engine would not accept, are refused.
  assert.ok(!parseProjectFile(JSON.stringify({ ...document, objects: [...document.objects, document.objects[0]] })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...document, name: 'é'.repeat(41) })).ok)
  assert.ok(!parseProjectFile(JSON.stringify({ ...document, name: 'tab\there' })).ok)
})

test('decks: the file shape, plan records, engine limits and the ledger tool', () => {
  const header = native('src/doc/Document.h')
  const constant = (name: string) => Number(header.match(new RegExp(`${name} = ([\\d.x]+)`))?.[1])
  assert.equal(constant('kMinDeckSide'), DECK_LIMITS.minSide)
  assert.equal(constant('kMaxDeckWidth'), DECK_LIMITS.maxWidth)
  assert.equal(constant('kMaxDeckDepth'), DECK_LIMITS.maxDepth)
  assert.equal(constant('kMinDeckElevation'), DECK_LIMITS.minElevation)
  assert.equal(constant('kMaxDeckElevation'), DECK_LIMITS.maxElevation)
  assert.equal(constant('kMinStairWidth'), DECK_LIMITS.minStair)
  assert.equal(constant('kMaxStairWidth'), DECK_LIMITS.maxStair)
  assert.deepEqual(cppEnum(header, 'DeckSide'), { ...DeckSide })
  assert.equal(Number(header.match(/kDeckRailingMask = (0x[0-9A-F]+)u/i)?.[1]), DeckStyle.Railings)
  assert.equal(Number(header.match(/kDeckPostLights = 1u << (\d+)/)?.[1]), Math.log2(DeckStyle.PostLights))
  assert.equal(Number(header.match(/kDeckStairLights = 1u << (\d+)/)?.[1]), Math.log2(DeckStyle.StairLights))
  assert.equal(Number(native('src/doc/Deck.h').match(/kGuardHeight = ([\d.]+)f/)?.[1]), GUARD_HEIGHT)

  const attached = {
    id: 3, kind: 'deck', host: 1, offset: 2.5, side: -1, elevation: 0.9, width: 4, depth: 3, boards: 45,
    railings: ['front', 'left', 'right'], stairs: { side: 'front', offset: 0.4, width: 1.2 }, lights: ['posts', 'stairs'],
    finish: 'deck-ipe', railing: 'trim-white',
  }
  const free = { id: 4, kind: 'deck', position: [6, 5], yaw: 30, elevation: 0.45, width: 3, depth: 2.5, boards: 0, railings: [], lights: [], finish: 'deck-cedar', railing: 'trim-white' }
  assert.ok(projectObjectSchema.safeParse(attached).success)
  assert.ok(projectObjectSchema.safeParse(free).success)
  assert.ok(!projectObjectSchema.safeParse({ ...free, host: 1 }).success, 'a deck is not both free and attached')
  assert.ok(!projectObjectSchema.safeParse({ ...attached, railings: ['top'] }).success)
  const wall = { id: 1, kind: 'wall', level: 0, a: [0, 0], b: [8, 0], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' }
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [wall, attached, free] }))
  assert.equal(plan?.decks.length, 2)
  const [onLedger, standing] = plan!.decks
  assert.equal(onLedger.kind, ObjectKind.Deck)
  assert.equal(onLedger.host, 1)
  assert.deepEqual(onLedger.position, [2.5, 0.9, -1])
  assert.equal(onLedger.style, 0b0111 | DeckStyle.PostLights | DeckStyle.StairLights)
  assert.equal(onLedger.model, DeckSide.Front + 1)
  assert.deepEqual(onLedger.a, [0.4, 1.2])
  assert.equal(onLedger.finish, finishes.findIndex((finish) => finish.key === 'deck-ipe'))
  assert.deepEqual(standing.position, [6, 0.45, 5])
  assert.equal(standing.yaw, 30)

  // The ledger tool: the side is the one the first click was on, width runs along the wall, depth out from its face.
  const host = plan!.walls[0]
  assert.equal(wallSide(host, [3, 2]), 1)
  assert.equal(wallSide(host, [3, -2]), -1)
  const deck = ledgerDeck(host, 1, 1, [5, 3.1])
  assert.equal(deck.host, 1)
  assert.deepEqual(deck.position, [3, ledgerHeight(0), 1])
  assert.equal(deck.size[0], 4)
  assert.equal(deck.size[2], 3)
  // Past the wall's end the depth is still measured square to the wall, not to the wall's end.
  const past: [number, number] = [host.b[0] + (host.b[0] - host.a[0]) * 0.5, 3.1]
  assert.equal(ledgerDeck(host, 1, 1, past).size[2], 3)
  // Dragging back across the wall keeps the deck on its side, at its least depth.
  assert.equal(ledgerDeck(host, 1, 1, [5, -2]).size[2], DECK_LIMITS.minSide)
  // A ledger high on an upper floor gets railings, posts lit and stairs; a low free deck has no railing.
  const upper = ledgerDeck({ ...host, level: 1 }, 1, 1, [5, 3.1])
  assert.ok(upper.position[1] > GUARD_HEIGHT)
  assert.equal(upper.style & DeckStyle.Railings, 0b0111)
  assert.ok(upper.style & DeckStyle.PostLights)
  assert.equal(upper.model, DeckSide.Front + 1)
  const low = freeDeck([0, 0], [-3, 2])
  assert.equal(low.style & DeckStyle.Railings, 0)
  assert.deepEqual(low.position, [-1.5, 0.45, 1])
})

test('paths: the file shape, plan records, engine limits, presets, joins and smooth curves', () => {
  const header = native('src/doc/Document.h')
  const constant = (name: string) => Number(header.match(new RegExp(`${name} = ([\\d.]+)`))?.[1])
  assert.equal(constant('kMinPathWidth'), PATH_WIDTH.min)
  assert.equal(constant('kMaxPathWidth'), PATH_WIDTH.max)
  assert.deepEqual(cppEnum(header, 'PathEdging'), { ...PathEdging })

  const drive = { id: 1, kind: 'path', a: [-12, -10], b: [-2, -4], width: 3.6, bend: 2.5, finish: 'asphalt', edging: 'curb', edge: 'concrete-light' }
  const walk = { id: 2, kind: 'path', a: [-2, -4], b: [3, -4], width: 1.2, bend: 0, finish: 'flagstone', edging: 'none', edge: 'concrete' }
  assert.ok(projectObjectSchema.safeParse(drive).success)
  assert.ok(!projectObjectSchema.safeParse({ ...drive, edging: 'fence' }).success)
  assert.ok(!projectObjectSchema.safeParse({ ...drive, bend: undefined }).success)
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [drive, walk, { ...walk, id: 3, a: [10, 10], b: [12, 10] }] }))!
  assert.equal(plan.paths.length, 3)
  const [first] = plan.paths
  assert.equal(first.kind, ObjectKind.Path)
  assert.deepEqual(first.a, [-12, -10])
  assert.equal(first.thickness, 3.6)
  assert.equal(first.pitch, 2.5)
  assert.equal(first.style, PathEdging.Curb)
  assert.equal(first.finish, finishes.findIndex((finish) => finish.key === 'asphalt'))
  assert.equal(first.finish2, finishes.findIndex((finish) => finish.key === 'concrete-light'))

  // Joined ends move together, and a change to one segment's paving reaches the whole joined path.
  assert.deepEqual(pathEndsAt(plan, [-2, -4]).map((end) => `${end.id}${end.end}`).sort(), ['1b', '2a'])
  assert.deepEqual(pathChain(plan, 2).map((path) => path.id).sort(), [1, 2])
  assert.deepEqual(pathChain(plan, 3).map((path) => path.id), [3])
  assert.deepEqual(snapPathPoint(plan, [-2.1, -3.9]), { point: [-2, -4], kind: 'end' })
  assert.equal(snapPathPoint(plan, [5.02, 5.01]).kind, 'grid')
  // Near another path's side, a new path starts on its edge: on the near side, half its width from the centreline.
  const walkEdge = snapPathPoint(plan, [0.5, -3.5])
  assert.equal(walkEdge.kind, 'edge')
  assert.deepEqual(walkEdge.point, [0.5, -3.4])
  // On an arc the edge is measured from the arc, as the engine draws it: the bulge of a bent segment's middle.
  const arc = defaultPath(presetSettings(pathPresets[0]), [0, 0], [8, 0], 2)
  const middle = projectOnPath(arc, [4, 5])
  assert.ok(Math.abs(middle.point[0] - 4) < 1e-9 && Math.abs(middle.point[1] - 2) < 1e-9)
  assert.ok(Math.abs(middle.t - 0.5) < 1e-9)
  assert.ok(Math.abs(middle.tangent[0] - 1) < 1e-9 && Math.abs(middle.tangent[1]) < 1e-9)
  assert.ok(projectOnPath(arc, [-3, 0]).t < 0)

  // Every preset uses real finishes and limits, and a path made from one is recognised as it.
  for (const preset of pathPresets) {
    for (const key of [preset.finish, preset.edge]) assert.ok(finishes.some((finish) => finish.key === key), key)
    assert.ok(preset.width >= PATH_WIDTH.min && preset.width <= PATH_WIDTH.max)
  }
  const fromPreset = defaultPath(presetSettings(pathPresets[3]), [0, 0], [5, 0])
  assert.equal(presetOf(fromPreset), 3)
  assert.equal(presetOf({ ...fromPreset, thickness: 2.2 }), -1)

  // The engine's bend limit: a half circle, tighter for a short, wide segment so its inside never folds.
  const bendLimit = native('src/doc/Path.cpp').match(/float maxBend\(float length, float width\) \{[\s\S]*?\n\}/)?.[0] ?? ''
  assert.ok(bendLimit.includes('minRadius - std::sqrt'))
  assert.equal(maxBend(8, 2), 4)
  assert.ok(Math.abs(maxBend(2, 6) - (3 - Math.sqrt(8))) < 1e-9)

  // Smooth curves: a straight chain stays straight, a symmetric bend gets mirrored arcs that turn the same way.
  assert.deepEqual(smoothBends([[0, 0], [5, 0], [10, 0]]), [0, 0])
  // Up to a peak and down again: both arcs bulge outward, to the left of their chords, by the same amount.
  const [left, right] = smoothBends([[0, 0], [5, 5], [10, 0]])
  assert.ok(left > 0 && right > 0)
  assert.equal(left, right)
  // A left quarter turn through one corner: the path passes the corner heading at 45°, so the arcs swing out to the right
  // before it and leave the corner 45° off each chord.
  const [before, after] = smoothBends([[0, 0], [5, 0], [5, 5]])
  assert.ok(Math.abs(before + 2.5 * Math.tan(Math.PI / 8)) < 2e-3)
  assert.equal(after, before)
  // An uneven chain is smooth at every corner: the arc arriving and the arc leaving head the same way there.
  const chain: [number, number][] = [[0, 0], [4, 0], [4, 4], [4, 8]]
  const chainBends = smoothBends(chain)
  for (let k = 1; k + 1 < chain.length; k++) {
    const arriving = projectOnPath({ ...defaultPath(presetSettings(pathPresets[0]), chain[k - 1], chain[k]), pitch: chainBends[k - 1] }, chain[k]).tangent
    const leaving = projectOnPath({ ...defaultPath(presetSettings(pathPresets[0]), chain[k], chain[k + 1]), pitch: chainBends[k] }, chain[k]).tangent
    assert.ok(Math.abs(Math.atan2(arriving[0] * leaving[1] - arriving[1] * leaving[0], arriving[0] * leaving[0] + arriving[1] * leaving[1])) < 0.01, `corner ${k}`)
  }
  // A half circle bulges to the side its sign says.
  const semicircle = defaultPath(presetSettings(pathPresets[0]), [0, 0], [8, 0])
  assert.deepEqual(projectOnPath({ ...semicircle, pitch: 4 }, [4, 9]).point.map((v) => Math.round(v * 1e6) / 1e6), [4, 4])
  assert.deepEqual(projectOnPath({ ...semicircle, pitch: -4 }, [4, -9]).point.map((v) => Math.round(v * 1e6) / 1e6), [4, -4])
  // A bend never exceeds a half circle.
  for (const bend of smoothBends([[0, 0], [1, 0], [1, 0.01], [0, 0.02]])) assert.ok(Math.abs(bend) <= 0.5 + 1e-9)
})

test('door, garage and window styles and wall wainscots: file shape, plan records and engine keys agree', async () => {
  const { DOOR_STYLES, WINDOW_STYLES } = await import('../modules-src/homebuilder/shared/project')
  const { DoorStyle, FIRST_GARAGE_STYLE, WindowStyle } = await import('../modules-src/homebuilder/client/wasm/Protocol')
  const source = native('src/doc/Document.cpp')
  const list = (name: string) => [...(source.match(new RegExp(`${name}\\[\\] = \\{([^}]+)\\}`))?.[1] ?? '').matchAll(/"([a-z-]+)"/g)].map((match) => match[1])
  assert.deepEqual(list('kDoorStyles'), [...DOOR_STYLES])
  assert.deepEqual(list('kWindowStyles'), [...WINDOW_STYLES])
  assert.equal(Object.keys(DoorStyle).length, DOOR_STYLES.length)
  assert.equal(Object.keys(WindowStyle).length, WINDOW_STYLES.length)
  assert.equal(DOOR_STYLES[FIRST_GARAGE_STYLE], 'garage-raised')
  assert.match(native('src/doc/Document.h'), new RegExp(`kFirstGarageStyle = ${FIRST_GARAGE_STYLE};`))

  const objects = [
    { id: 1, kind: 'wall', level: 0, a: [0, 0], b: [6, 0], height: 3, thickness: 0.2, finish: 'siding-white', inside: 'drywall-white', wainscot: { finish: 'brick-grey', height: 0.9 } },
    { id: 2, kind: 'door', host: 1, offset: 3, sill: 0, width: 2.75, height: 2.15, finish: 'trim-white', style: 'garage-carriage' },
    { id: 3, kind: 'window', host: 1, offset: 1, sill: 0.9, width: 0.8, height: 1.2, finish: 'trim-white', style: 'colonial' },
  ]
  for (const object of objects) assert.ok(projectObjectSchema.safeParse(object).success, object.kind)
  assert.ok(!projectObjectSchema.safeParse({ ...objects[1], style: 'portcullis' }).success)
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects }))!
  assert.equal(plan.walls[0].overhang, 0.9)
  assert.equal(finishes[plan.walls[0].style].key, 'brick-grey')
  assert.equal(plan.openings[0].style, DoorStyle.GarageCarriage)
  assert.equal(plan.openings[1].style, WindowStyle.Colonial)
})

test('wall drawing lines corners up with other corners, matches lengths and measures the turn', async () => {
  const { turnFrom, wallEndingAt } = await import('../modules-src/homebuilder/client/editor/plan')
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [
    { id: 1, kind: 'wall', level: 0, a: [0, 0], b: [4, 0], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 2, kind: 'wall', level: 0, a: [4, 0], b: [4, 3.2], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
  ] }))!
  // Drawing up from (0, 0): the end lines up across from the corner at (4, 3.2).
  const aligned = snapPoint(plan, 0, [0.03, 3.1], { from: [0, 0] })
  assert.equal(aligned.kind, 'align')
  assert.deepEqual(aligned.point, [0, 3.2])
  assert.deepEqual(aligned.guides, [[4, 3.2]])
  // Along an empty direction, a length close to an existing wall's snaps to it.
  const matched = snapPoint(plan, 0, [-3.9, -6.1], { from: [-4, -2] })
  assert.equal(matched.kind, 'length')
  assert.equal(matched.match, 4)
  assert.ok(Math.abs(Math.hypot(matched.point[0] + 4, matched.point[1] + 2) - 4) < 0.002)
  // With no angle lock, a point lines up with corners on both axes.
  const free = snapPoint(plan, 0, [3.9, 7.1])
  assert.equal(free.kind, 'align')
  assert.deepEqual(free.point, [4, 7.1])
  assert.equal(turnFrom([0, 0], [4, 0], [4, 3]), 90)
  assert.equal(turnFrom([0, 0], [4, 0], [7, 3]), 45)
  assert.equal(turnFrom(null, [4, 0], [7, 3]), null)
  assert.deepEqual(wallEndingAt(plan, 0, [4, 3.2]), [4, 0])
})

test('decks line up with angled walls and are trimmed to stay out of the house', async () => {
  const { deckCorners, deckHitsHouse, fitDeck, yawAlong } = await import('../modules-src/homebuilder/client/editor/deck')
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [
    { id: 1, kind: 'wall', level: 0, a: [0, 0], b: [6, 0], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 2, kind: 'wall', level: 0, a: [6, 0], b: [6, 6], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 3, kind: 'wall', level: 0, a: [0, 0], b: [4, -4], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
  ] }))!
  const angled = plan.walls[2]
  const yaw = yawAlong(angled)
  assert.equal(yaw, 45)
  const deck = freeDeck([1, -2], [4, -5], undefined, yaw)
  const corners = deckCorners(deck, plan)!
  const side = Math.atan2(corners[1][1] - corners[0][1], corners[1][0] - corners[0][0])
  assert.ok(Math.abs(Math.abs(Math.sin(side)) - Math.SQRT1_2) < 1e-3)
  const noRooms = () => false
  // A deck on wall 1's outside face that would run through wall 2 is trimmed back to wall 2's face.
  const fits = (record: ObjectRecord) => !deckHitsHouse(deckCorners(record, plan)!, plan, 0, record.host, noRooms)
  const wall = plan.walls[0]
  assert.ok(!fits(ledgerDeck(wall, 2, 1, [8, 3])))
  const { record, trimmed } = fitDeck((fu, fw) => ledgerDeck(wall, 2, 1, [8, 3], fu, fw), fits)
  assert.ok(trimmed)
  assert.ok(fits(record))
  const far = deckCorners(record, plan)!.reduce((most, point) => Math.max(most, point[0]), -Infinity)
  assert.ok(far <= 5.92, `deck reaches ${far}`)
  assert.ok(record.size[0] * record.size[2] > 3)
  // Rooms count as the house too.
  assert.ok(deckHitsHouse(deckCorners(freeDeck([10, 10], [12, 12]), plan)!, plan, 0, 0, () => true))
})

test('roof features parse and dormers sit on the slope below the ridge', () => {
  const plan = parsePlan(JSON.stringify({
    schema: 8,
    objects: [
      { id: 1, kind: 'roof', level: 0, position: [0, 3, 0], yaw: 0, length: 10, span: 8, pitch: 35, overhang: 0.5, style: 'gable', finish: 'roof-slate', gable: 'siding-white', trim: 'trim-white', features: ['gutters'] },
      { id: 2, kind: 'roof', level: 0, position: [20, 3, 0], yaw: 0, length: 6, span: 6, pitch: 30, style: 'hip' },
    ],
  }))
  const gable = plan?.records.find((object) => object.id === 1)
  const hip = plan?.records.find((object) => object.id === 2)
  assert.ok(gable && hip)
  assert.equal(gable.flags, RoofFlag.Gutters)
  assert.equal(hip.flags, RoofFlag.RidgeCaps)
  assert.equal(hip.style, RoofStyle.Hip)
  const rise = Math.tan((35 * Math.PI) / 180)
  const normal: [number, number, number] = [0, 1, rise]
  const dormer = dormerOn(gable, [1, 3.7, 3], normal)
  assert.ok(dormer)
  assert.equal(dormer.style, RoofStyle.Gable)
  assert.equal(dormer.flags & RoofFlag.Dormer, RoofFlag.Dormer)
  assert.equal(dormer.flags & RoofFlag.DormerWindow, RoofFlag.DormerWindow)
  assert.equal(dormer.flags & RoofFlag.Gutters, RoofFlag.Gutters)
  assert.equal(dormer.finish3, gable.finish3)
  assert.ok(dormer.position[2] < 3)
  assert.equal(dormerOn(gable, [1, 5.45, 0.5], normal), null)
  assert.equal(dormerOn(gable, [1, 3.7, 3], [0, 1, 0]), null)
})

test('pools: the file shape, plan records, engine limits, and the pool drawn between two corners', () => {
  const header = native('src/doc/Document.h')
  const constant = (source: string, name: string) => Number(source.match(new RegExp(`${name} = (-?[\\d.]+)`))?.[1])
  assert.deepEqual(cppEnum(header, 'PoolShape'), { ...PoolShape })
  assert.equal(constant(header, 'kMinPoolLength'), POOL_LIMITS.length[0])
  assert.equal(constant(header, 'kMaxPoolLength'), POOL_LIMITS.length[1])
  assert.equal(constant(header, 'kMinPoolWidth'), POOL_LIMITS.width[0])
  assert.equal(constant(header, 'kMaxPoolWidth'), POOL_LIMITS.width[1])
  assert.equal(constant(header, 'kMinKidneyLength'), POOL_LIMITS.kidneyLength)
  assert.equal(constant(header, 'kMinKidneyWidth'), POOL_LIMITS.kidneyWidth)
  assert.equal(constant(header, 'kMinPoolDepth'), POOL_LIMITS.depth[0])
  assert.equal(constant(header, 'kMaxPoolDepth'), POOL_LIMITS.depth[1])
  assert.equal(constant(header, 'kPoolSlopeShare'), POOL_LIMITS.slopeShare)
  assert.equal(constant(header, 'kMinCoping'), POOL_LIMITS.coping[0])
  assert.equal(constant(header, 'kMaxCoping'), POOL_LIMITS.coping[1])
  assert.equal(constant(header, 'kMinPoolCorner'), POOL_LIMITS.corner)
  assert.equal(constant(header, 'kMinPoolElevation'), POOL_LIMITS.elevation[0])
  assert.equal(constant(header, 'kMaxPoolElevation'), POOL_LIMITS.elevation[1])
  assert.equal(constant(header, 'kMinPoolSteps'), POOL_LIMITS.steps)
  assert.equal(constant(native('src/doc/Pool.h'), 'kWaterDrop'), POOL_LIMITS.waterDrop)
  for (const [name, bit] of [['kPoolSteps', PoolFlag.Steps], ['kPoolLights', PoolFlag.Lights], ['kPoolLadder', PoolFlag.Ladder]] as const) {
    assert.equal(1 << Number(header.match(new RegExp(`${name} = 1u << (\\d+)`))?.[1]), bit, name)
  }
  for (const group of ['poolInterior', 'coping', 'poolTile'] as const) {
    for (const key of finishGroups[group]) assert.ok(finishes.some((finish) => finish.key === key), key)
  }

  const pool = {
    id: 4, kind: 'pool', position: [3, -2], yaw: 30, elevation: 0.08, shape: 'rounded', length: 9, width: 4.5, corner: 1.2,
    shallow: 1.1, deep: 2.2, coping: 0.35, features: ['steps', 'lights'], steps: 2, finish: 'pebble-blue', edge: 'travertine', tile: 'tile-aqua',
  }
  assert.ok(projectObjectSchema.safeParse(pool).success)
  assert.ok(projectObjectSchema.safeParse({ ...pool, shape: 'oval', corner: undefined, features: [], steps: undefined }).success)
  assert.ok(!projectObjectSchema.safeParse({ ...pool, shape: 'star' }).success)
  assert.ok(!projectObjectSchema.safeParse({ ...pool, features: ['slide'] }).success)
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [pool] }))!
  assert.equal(plan.pools.length, 1)
  const [record] = plan.pools
  assert.equal(record.kind, ObjectKind.Pool)
  assert.deepEqual(record.position, [3, 0.08, -2])
  assert.equal(record.style, PoolShape.Rounded)
  assert.deepEqual(record.size, [9, 0, 4.5])
  assert.deepEqual(record.a, [1.2, 2])
  assert.equal(record.thickness, 1.1)
  assert.equal(record.pitch, 2.2)
  assert.equal(record.overhang, 0.35)
  assert.equal(record.flags, PoolFlag.Steps | PoolFlag.Lights)
  assert.equal(record.finish, finishes.findIndex((finish) => finish.key === 'pebble-blue'))
  assert.equal(record.finish3, finishes.findIndex((finish) => finish.key === 'tile-aqua'))

  // Limits: as the engine clamps, so the preview is what is kept.
  const fitted = fitPool({ ...defaultPool(PoolShape.Kidney), size: [3, 0, 9], thickness: 0.2, pitch: 9 })
  assert.deepEqual(fitted.size, [4, 0, 4])
  assert.equal(fitted.thickness, 0.6)
  assert.equal(fitted.pitch, 1.6)
  assert.equal(fitted.a[0], 0)

  // Drawn from the shallow end's corner: the length runs along the longer side, the shallow end (−x) toward the first corner.
  const across = poolBetween([0, 0], [10, 4], PoolShape.Rectangle)
  assert.deepEqual(across.size, [10, 0, 4])
  assert.deepEqual([across.position[0], across.position[2]], [5, 2])
  assert.equal(across.yaw, 0)
  const down = poolBetween([2, 10], [6, 0], PoolShape.Oval)
  assert.deepEqual(down.size, [10, 0, 4])
  assert.deepEqual([down.position[0], down.position[2]], [4, 5])
  const x = [Math.cos((down.yaw * Math.PI) / 180), -Math.sin((down.yaw * Math.PI) / 180)]
  assert.ok(Math.abs(x[0]) < 1e-9 && Math.abs(x[1] + 1) < 1e-9, 'the deep end is at −z, away from the first corner')
  const corners = poolCorners(across, 0.5)
  assert.deepEqual(corners[0], [-0.5, -0.5])
  assert.deepEqual(corners[2], [10.5, 4.5])
  // The coping sits just above the highest ground under its rim.
  const sloped = copingHeight(across, ([px]) => px * 0.1)
  assert.ok(Math.abs(sloped - ((10 + across.overhang) * 0.1 + COPING_RISE)) < 1e-9)
})

test('overlapping walls on one line merge into one wall and keep what they hold', async () => {
  const { mergeOverlaps, wallsOverlap } = await import('../modules-src/homebuilder/client/editor/plan')
  const wall = (id: number, a: number[], b: number[]) => ({ id, kind: 'wall', level: 0, a, b, height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' })
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [
    wall(1, [0, 0], [6, 0]),
    wall(2, [8, 0.03], [4, 0.03]),
    wall(3, [6, 0], [6, 4]),
    wall(4, [0, 1], [6, 1]),
    { id: 5, kind: 'window', host: 2, offset: 1, sill: 0.9, width: 1, height: 1.2, finish: 'trim-white', style: 'casement' },
  ] }))!
  const [first, second, corner, parallel] = plan.walls
  assert.ok(wallsOverlap(first, second))
  assert.ok(!wallsOverlap(first, corner))
  assert.ok(!wallsOverlap(first, parallel))
  // Touching end to end is a joint, not an overlap.
  assert.ok(!wallsOverlap(first, { ...second, a: [6, 0], b: [9, 0] }))
  const merge = mergeOverlaps(plan, 2)!
  assert.equal(merge.keep.id, 1)
  assert.deepEqual(merge.keep.a, [0, 0])
  assert.deepEqual(merge.keep.b, [8, 0])
  assert.deepEqual(merge.remove, [2])
  // The window stood 1 m from wall 2's start at x = 8, so it stays at x = 7 on the merged wall.
  assert.equal(merge.moved.length, 1)
  assert.equal(merge.moved[0].host, 1)
  assert.equal(merge.moved[0].position[0], 7)
  assert.equal(mergeOverlaps(plan, 3), null)
})

test('wall ends snap from farther away, but never back to the corner being drawn from', async () => {
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [
    { id: 1, kind: 'wall', level: 0, a: [0, 0], b: [4, 0], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
  ] }))!
  const near = snapPoint(plan, 0, [4.45, 0.3])
  assert.equal(near.kind, 'end')
  assert.deepEqual(near.point, [4, 0])
  const short = snapPoint(plan, 0, [4, 0.4], { from: [4, 0] })
  assert.notEqual(short.kind, 'end')
  assert.ok(Math.hypot(short.point[0] - 4, short.point[1]) > 0.3)
})

test('traced decks: they fill the outline outside the house, sit flush on its walls and snap to its outside', async () => {
  const { snapDeckPoint, traceDeck, rectangleCorners, ringArea } = await import('../modules-src/homebuilder/client/editor/deckTrace')
  const { defaultDeckSettings, deckCorners } = await import('../modules-src/homebuilder/client/editor/deck')
  const wall = (id: number, a: [number, number], b: [number, number]) => ({ id, kind: 'wall', level: 0, a, b, height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' })
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [wall(1, [-3, -2.5], [3, -2.5]), wall(2, [3, -2.5], [3, 2.5]), wall(3, [3, 2.5], [-3, 2.5]), wall(4, [-3, 2.5], [-3, -2.5])] }))!
  const inRoom = (point: [number, number]) => Math.abs(point[0]) < 2.9 && Math.abs(point[1]) < 2.4
  const context = { plan, level: 0, inRoom, settings: defaultDeckSettings() }
  // The house's outer corner and its faces snap first, from a little farther off than before.
  const corner = snapDeckPoint(plan, 0, [3.6, 3.0])
  assert.equal(corner.kind, 'corner')
  assert.deepEqual(corner.point, [3.1, 2.6])
  const face = snapDeckPoint(plan, 0, [3.5, 0.52])
  assert.equal(face.kind, 'face')
  assert.deepEqual(face.point, [3.1, 0.5])
  assert.equal(snapDeckPoint(plan, 0, [6.3, 4.9], { first: [6.5, 5], corners: 3 }).kind, 'close')
  // A rectangle dragged over the house's corner becomes an L flush against both walls.
  const result = traceDeck(rectangleCorners([1, 1], [6, 5], 0), context)
  assert.ok(result.ok)
  const record = result.record
  assert.ok(result.trimmed)
  assert.equal(record.outline?.length, 6)
  assert.ok(Math.abs(result.area - (20 - 2.1 * 1.6)) < 1e-6, `area ${result.area}`)
  const world = deckCorners(record, plan)!
  assert.ok(Math.abs(Math.abs(ringArea(world)) - result.area) < 0.01)
  for (const [x, z] of world) assert.ok(!inRoom([x, z]) && !(x > -3.1 && x < 3.1 && z > -2.6 && z < 2.6 && (x < 3.099 && z < 2.599)), `corner ${x}, ${z} is in the house`)
  let houseEdges = 0
  for (let i = 0; i < 6; i++) if (record.flags & (1 << i)) houseEdges++
  assert.equal(houseEdges, 2)
  assert.ok(record.model > 0 && !(record.flags & (1 << (record.model - 1))), 'stairs leave from an open edge')
  // Traced by hand around the corner, against the faces, the deck keeps exactly that outline.
  const traced = traceDeck([[3.1, -1], [6, -1], [6, 5], [-1, 5], [-1, 2.6], [3.1, 2.6]], context)
  assert.ok(traced.ok && !traced.trimmed && traced.record.outline?.length === 6)
  // Drawn wholly inside, or around the whole house, it is refused with a reason.
  assert.ok(!traceDeck(rectangleCorners([-2, -2], [2, 2], 0), context).ok)
  assert.ok(!traceDeck(rectangleCorners([-5, -5], [5, 5], 0), context).ok)
  assert.ok(!traceDeck([[0, 5], [4, 9], [4, 5], [0, 9]], context).ok, 'a crossed outline')
  // The file shape and plan records carry the outline, the house edges and edge stairs.
  const json = {
    id: 9, kind: 'deck', position: [record.position[0], record.position[2]], yaw: record.yaw, outline: record.outline, house: [1, 2],
    elevation: 0.45, width: record.size[0], depth: record.size[2], boards: 0, railings: ['open'], stairs: { edge: 4, offset: 0, width: 1.2 }, lights: [], finish: 'deck-cedar', railing: 'trim-white',
  }
  assert.ok(projectObjectSchema.safeParse(json).success)
  assert.ok(!projectObjectSchema.safeParse({ ...json, position: undefined, yaw: undefined, host: 1, offset: 0, side: 1 }).success, 'only free decks are traced')
  const parsed = parsePlan(JSON.stringify({ objects: [json] }))!.decks[0]
  assert.deepEqual(parsed.outline, record.outline)
  assert.equal(parsed.flags, 0b110)
  assert.equal(parsed.style & 1, 1)
  assert.equal(parsed.model, 5)
  const round = readObjectRecord(new DataView(encode.update(parsed)), 0)
  assert.equal(round.kind, ObjectKind.Deck)
})
test('stairs, beds, rugs, structures and fences: styles, sizes and finishes agree with the engine', async () => {
  const placed = await import('../modules-src/homebuilder/client/editor/placed')
  const project = await import('../modules-src/homebuilder/shared/project')
  const source = native('src/doc/Placed.cpp')
  const header = native('src/doc/Placed.h')
  const bits = new Map([...header.matchAll(/constexpr uint32_t (k\w+) = 1u << (\d+);/g)].map((match) => [match[1], 1 << Number(match[2])]))
  const table = (name: string) => source.match(new RegExp(`${name}\\[\\] = \\{\\r?\\n([\\s\\S]*?)\\r?\\n\\};`))![1].split(/\r?\n/)
  const numbers = (text: string) => text.split(',').map((part) => Number(part.trim().replace(/f$/, '')))
  const kinds = [
    ['kStairStyles', placed.stairStyles, project.STAIR_STYLES],
    ['kBedStyles', placed.bedStyles, project.BED_STYLES],
    ['kRugStyles', placed.rugStyles, project.RUG_STYLES],
    ['kStructureStyles', placed.structureStyles, project.STRUCTURE_STYLES],
  ] as const
  for (const [name, styles, keys] of kinds) {
    assert.deepEqual(styles.map((style) => style.key), [...keys], name)
    const rows = table(name)
    assert.equal(rows.length, styles.length, name)
    rows.forEach((row, index) => {
      const match = row.match(/\{"([^"]+)", \{(.*?)\}, \{(.*?)\}, \{(.*?)\}, "([^"]+)", "([^"]+)", "([^"]+)", (.*?)\},/)!
      const style = styles[index]
      const options = match[8].split('|').reduce((all, name) => all | (bits.get(name.trim()) ?? Number(name.trim().replace(/u$/, ''))), 0)
      assert.deepEqual([style.key, [...style.size], [...style.lo], [...style.hi], style.finish, style.finish2, style.finish3, style.options],
        [match[1], numbers(match[2]), numbers(match[3]), numbers(match[4]), match[5], match[6], match[7], options])
      for (const key of [style.finish, style.finish2, style.finish3]) assert.ok(finishes.some((finish) => finish.key === key), key)
    })
  }
  const fences = table('kFenceStyles').map((row) => row.match(/\{"([^"]+)", ([\d.]+)f, ([\d.]+)f, ([\d.]+)f, "([^"]+)", "([^"]+)"\}/)!)
  assert.deepEqual(placed.fenceStyles.map((style) => [style.key, style.height, style.lo, style.hi, style.finish, style.posts]), fences.map((m) => [m[1], Number(m[2]), Number(m[3]), Number(m[4]), m[5], m[6]]))
  assert.deepEqual(placed.fenceStyles.map((style) => style.key), [...project.FENCE_STYLES])
})

test('fences, room surfaces, stairs, beds, rugs and structures read back from a project file', () => {
  const objects = [
    { id: 1, kind: 'fence', style: 'ranch', a: [0, 0], b: [6, 0], height: 1.2, finish: 'cedar-boards', posts: 'cedar-boards', gate: [3, 1.2] },
    { id: 2, kind: 'room', level: 1, at: [2, 3], floor: 'tile-white', vaulted: true },
    { id: 3, kind: 'stairs', style: 'u-shape', level: 0, position: [1, 2], yaw: 90, size: [2.1, 3, 2.6], options: 3, finish: 'wood-oak', edge: 'trim-white', accent: 'carpet-cream' },
    { id: 4, kind: 'bed', style: 'kidney', position: [5, 5], yaw: 0, size: [3, 0, 2], planting: 'ferns', options: 1, finish: 'mulch', edge: 'brick-red', accent: 'mulch' },
    { id: 5, kind: 'rug', style: 'round', level: 0, position: [0, 0], yaw: 0, size: [2, 0, 2], options: 1, finish: 'carpet-cream', edge: 'carpet-cream', accent: 'carpet-cream' },
    { id: 6, kind: 'structure', style: 'gazebo', position: [-5, 5], yaw: 30, size: [3.6, 3.4, 3.6], options: 1, finish: 'trim-white', edge: 'roof-charcoal', accent: 'deck-grey' },
  ]
  for (const object of objects) assert.ok(projectObjectSchema.safeParse(object).success, object.kind)
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects }))!
  assert.equal(plan.records.length, objects.length)
  assert.deepEqual([plan.fences[0].flags, plan.fences[0].position[0], plan.fences[0].size], [1, 3, [1.2, 1.2, 0]])
  assert.deepEqual([plan.rooms[0].flags, plan.rooms[0].level, plan.rooms[0].position], [9, 1, [2, 0, 3]])
  const [stairs, bed, rug, structure] = plan.records.slice(2)
  assert.deepEqual([stairs.style, stairs.yaw, stairs.flags, stairs.size], [2, 90, 3, [2.1, 3, 2.6]])
  assert.deepEqual([bed.style, bed.model], [3, 6])
  assert.deepEqual([rug.style, rug.kind], [1, 15])
  assert.deepEqual([structure.style, structure.yaw], [2, 30])
})

test('the library lists every style and catalog item once, and every finish it offers exists', async () => {
  const { entryById, searchLibrary, sections } = await import('../modules-src/homebuilder/client/editor/library')
  const { DOOR_STYLES, STRUCTURE_STYLES, WINDOW_STYLES } = await import('../modules-src/homebuilder/shared/project')
  const cards = sections.flatMap((section) => section.entries)
  assert.ok(sections.every((section) => section.entries.length > 0 || section.tool || section.action), 'every section has cards or does something')
  for (let style = 0; style < DOOR_STYLES.length; style++) assert.ok(entryById(`door:${style}`), DOOR_STYLES[style])
  for (let style = 0; style < WINDOW_STYLES.length; style++) assert.ok(entryById(`window:${style}`), WINDOW_STYLES[style])
  for (const style of STRUCTURE_STYLES) assert.equal(cards.filter((card) => card.id === `structure:${style}`).length, 1, style)
  for (const model of catalog) assert.ok(entryById(`item:${model.key}`), model.key)
  for (const card of cards) if (card.choice.type === 'paint') assert.ok(card.choice.finish > 0 || card.id.endsWith(finishes[0].key), card.id)
  assert.equal(searchLibrary('gazebo').length, 1)
  assert.ok(searchLibrary('carpet').length > 5)
})

test('a finish goes on the room, wall, roof, deck or path that was clicked', async () => {
  const { paint } = await import('../modules-src/homebuilder/client/editor/paint')
  const plan = parsePlan(JSON.stringify({ lot: { width: 30, depth: 24 }, objects: [
    { id: 1, kind: 'wall', level: 0, a: [0, 0], b: [4, 0], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 2, kind: 'wall', level: 0, a: [4, 0], b: [4, 4], height: 3, thickness: 0.2, finish: 'siding-grey', inside: 'drywall-white' },
    { id: 3, kind: 'room', level: 0, at: [1, 1], floor: 'tile-white' },
    { id: 4, kind: 'path', a: [0, 8], b: [4, 8], width: 1.2, finish: 'concrete', edging: 'none', edge: 'concrete' },
    { id: 5, kind: 'path', a: [4, 8], b: [8, 8], width: 1.2, finish: 'concrete', edging: 'none', edge: 'concrete' },
  ] }))!
  const host = {
    plan: () => plan,
    rooms: () => [{ level: 0, x: 2, z: 2 }, { level: 0, x: 10, z: 2 }],
    roomAt: (_level: number, point: [number, number]) => (point[1] < 0 || point[1] > 4 ? null : point[0] > 0 && point[0] < 4 ? 0 : point[0] > 8 && point[0] < 12 ? 1 : null),
  }
  const at = (kind: number, id: number, point: [number, number, number], normal: [number, number, number] = [0, 1, 0]) => ({ kind, id, point, normal }) as never
  const wall = paint(host, 'walls', 7, at(2, 1, [2, 1, 0.1], [0, 0, 1]))
  assert.ok('changes' in wall && wall.changes.length === 1 && wall.changes[0].id === 3 && wall.changes[0].finish3 === 7 && wall.changes[0].flags === 5)
  const other = paint(host, 'floor', 9, at(3, 0, [10, 0, 2]))
  assert.ok('changes' in other && other.changes[0].id === 0 && other.changes[0].finish === 9 && other.changes[0].position[0] === 10)
  const every = paint(host, 'floor', 9, at(3, 0, [10, 0, 2]), true)
  assert.ok('changes' in every && every.changes.length === 2)
  const outside = paint(host, 'exterior', 4, at(2, 1, [2, 1, -0.1]), true)
  assert.ok('changes' in outside && outside.changes.length === 2)
  const path = paint(host, 'paving', 4, at(2, 4, [2, 0, 8]))
  assert.ok('changes' in path && path.changes.length === 2)
  assert.ok('message' in paint(host, 'roof', 4, at(1, 0, [9, 0, 9])))
  assert.ok('message' in paint(host, 'floor', 4, at(1, 0, [20, 0, 20])))
})
