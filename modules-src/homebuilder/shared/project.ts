import { z } from 'zod'

export const PROJECT_SCHEMA_VERSION = 11
// Mirrors native/src/doc/Document.h (kMaxDocumentBytes, kMaxObjects, kMaxNameBytes); a test checks parity.
// Every valid document fits one D1 value as compact JSON; the engine tests serialise a worst case.
export const MAX_PROJECT_BYTES = 1_900_000
/** Mirrors doc::kMaxTerrainSamples: the most grading samples along either side of the lot. */
export const MAX_TERRAIN_SAMPLES = 129
/** Mirror doc::kTerrainCell, kMinLot and kMaxLot. */
export const TERRAIN_CELL = 0.5
export const MIN_LOT = 4
export const MAX_LOT = 400
/** Mirror doc::kMinGrassLength, kMaxGrassLength, kMinStripe and kMaxStripe (metres). */
export const LAWN_LIMITS = { length: [0.02, 0.4], stripe: [0.4, 4] } as const

/** The grading grid the engine uses for a lot (doc::terrainGrid, in the engine's 32-bit floats). */
export function terrainGrid(width: number, depth: number) {
  const f = Math.fround
  const w = f(Math.min(Math.max(f(width), MIN_LOT), MAX_LOT))
  const d = f(Math.min(Math.max(f(depth), MIN_LOT), MAX_LOT))
  const wanted = f(Math.max(w, d) / (MAX_TERRAIN_SAMPLES - 1))
  const cell = Math.max(TERRAIN_CELL, f(Math.ceil(f(f(wanted * 4) - 1e-4)) / 4))
  const samples = (side: number) => Math.min(Math.max(Math.ceil(f(f(side / cell) - 1e-4)) + 1, 2), MAX_TERRAIN_SAMPLES)
  return { cell, columns: samples(w), rows: samples(d) }
}

const atPrecision = (step: number) => (value: number) => Math.abs(value / step - Math.round(value / step)) < 1e-3

/** Export files and save requests wrap the document; this is the most that wrapper may add. */
export const PROJECT_ENVELOPE_BYTES = 4096
export const MAX_PROJECTS = 50
export const MAX_OBJECTS = 5000
export const MAX_NAME_BYTES = 80
/** Mirrors doc::kMaxOutlinePoints: traced deck corners in a whole document. */
export const MAX_OUTLINE_POINTS = 4000
export const PROJECT_FILE_KIND = 'thelibrary-homebuilder-project'

const finite = z.number().finite()
const encoder = new TextEncoder()
export const utf8Bytes = (text: string) => encoder.encode(text).length
// Same rule as the engine: at most 80 UTF-8 bytes and no control characters.
const name = z.string().refine((text) => utf8Bytes(text) <= MAX_NAME_BYTES && !/[\u0000-\u001f\u007f]/.test(text), 'Names are at most 80 bytes of plain text.')
const vec3 = z.tuple([finite, finite, finite])

const vec2 = z.tuple([finite, finite])
const objectId = z.number().int().min(1).max(4_294_967_294)
const finish = z.string().min(1).max(40)
// Storeys 0–3 (native kMaxLevel).
const level = z.number().int().min(0).max(3)

const deckSide = z.enum(['front', 'left', 'right', 'back'])

// Door and window styles (native kDoorStyles, kWindowStyles in Document.cpp).
export const DOOR_STYLES = [
  'flush', 'panel', 'half-glass', 'full-glass', 'french', 'sliding', 'dutch', 'barn', 'craftsman',
  'shaker', 'sidelights', 'bifold', 'modern-slot', 'louvered', 'arched', 'arched-panel', 'farmhouse', 'double-panel',
  'pivot', 'transom-entry', 'sidelights-transom', 'pocket', 'barn-glass', 'steel-glass', 'slider-wide', 'folding-wall', 'screen',
  'planks', 'porthole', 'garage-raised', 'garage-carriage', 'garage-flush', 'garage-glass', 'garage-ribbed', 'garage-windows', 'garage-board',
  'garage-plank', 'garage-long', 'garage-slat', 'garage-crossbuck',
] as const
export const WINDOW_STYLES = [
  'standard', 'picture', 'double-hung', 'colonial', 'casement', 'sliding', 'prairie', 'transom', 'awning',
  'single-hung', 'hopper', 'french-casement', 'craftsman', 'end-vent', 'glass-block', 'arched', 'gothic', 'round',
  'octagon', 'diamond', 'jalousie', 'bay', 'bow', 'greenhouse', 'steel-grid',
] as const
// Schema 11: fences, rooms' own surfaces, stairs, planting beds, garden structures and rugs (native doc/Placed.cpp).
export const FENCE_STYLES = [
  'picket', 'privacy', 'shadowbox', 'horizontal', 'split-rail', 'ranch', 'iron', 'chain-link', 'lattice-top',
  'vinyl', 'bamboo', 'stone-wall', 'brick-piers', 'hedge', 'cable', 'gabion',
] as const
export const STAIR_STYLES = ['straight', 'l-shape', 'u-shape', 'spiral'] as const
export const BED_STYLES = ['rectangle', 'rounded', 'oval', 'kidney', 'corner'] as const
export const RUG_STYLES = ['rectangle', 'round', 'oval', 'runner', 'octagon'] as const
export const STRUCTURE_STYLES = [
  'pergola', 'arbor', 'gazebo', 'pavilion', 'trellis', 'raised-planter', 'fire-pit', 'fireplace', 'outdoor-kitchen',
  'pond', 'fountain', 'birdbath', 'swing-set', 'sandbox', 'hot-tub', 'shed', 'greenhouse', 'woodpile',
  'mailbox', 'lamp-post', 'path-light', 'footbridge', 'hammock', 'hoop', 'clothesline',
] as const
export const PLANTINGS = ['bare', 'perennials', 'cottage', 'shrubs', 'evergreens', 'grasses', 'ferns', 'rockery', 'meadow'] as const
const options = z.number().int().min(0).max(255)
const placed = { id: objectId, position: vec2, yaw: finite, size: vec3, options, finish, edge: finish, accent: finish }
const openingStyle = z.enum([...new Set<string>([...DOOR_STYLES, ...WINDOW_STYLES])] as [string, ...string[]])

// One shape per kind, as the engine writes them (native/src/doc/Document.cpp toJson).
export const projectObjectSchema = z.discriminatedUnion('kind', [
  z.object({ id: objectId, kind: z.literal('block'), name: name.optional(), position: vec3, yaw: finite, size: vec3, finish }),
  z.object({
    id: objectId,
    kind: z.literal('wall'),
    level,
    a: vec2,
    b: vec2,
    height: finite,
    thickness: finite,
    finish,
    inside: finish,
    wainscot: z.object({ finish, height: finite }).optional(),
  }),
  z.object({ id: objectId, kind: z.enum(['door', 'window']), host: objectId, offset: finite, sill: finite, width: finite, height: finite, finish, style: openingStyle.optional(), options: options.optional(), accent: finish.optional() }),
  z.object({
    id: objectId,
    kind: z.literal('roof'),
    level,
    position: vec3,
    yaw: finite,
    length: finite,
    span: finite,
    style: z.enum(['gable', 'hip', 'shed', 'flat', 'gambrel', 'mansard', 'saltbox', 'dutch-gable', 'butterfly']),
    pitch: finite,
    overhang: finite,
    finish,
    gable: finish,
    // Schema 8: trim finish and features (doc::kRoofRidgeCaps…); older roofs have neither.
    trim: finish.optional(),
    features: z.array(z.enum(['ridge-caps', 'gutters', 'dormer', 'dormer-window'])).max(4).optional(),
  }),
  // Furniture and decor from the catalog (shared/assets.json models): free (level, position, yaw) or on a wall (host, offset, elevation, side).
  z.object({
    id: objectId,
    kind: z.literal('item'),
    model: z.string().min(1).max(40),
    size: vec3,
    level: level.optional(),
    position: vec3.optional(),
    yaw: finite.optional(),
    host: objectId.optional(),
    offset: finite.optional(),
    elevation: finite.optional(),
    side: z.union([z.literal(1), z.literal(-1)]).optional(),
  }).refine((item) => {
    const free = [item.level, item.position, item.yaw]
    const hosted = [item.host, item.offset, item.elevation, item.side]
    const all = (values: unknown[]) => values.every((value) => value !== undefined)
    const none = (values: unknown[]) => values.every((value) => value === undefined)
    return (all(free) && none(hosted)) || (all(hosted) && none(free))
  }, 'An item is either free (level, position, yaw) or on a wall (host, offset, elevation, side).'),
  // Decks: free (position, yaw) or attached by a ledger to a wall (host, offset, side).
  z.object({
    id: objectId,
    kind: z.literal('deck'),
    position: vec2.optional(),
    yaw: finite.optional(),
    host: objectId.optional(),
    offset: finite.optional(),
    side: z.union([z.literal(1), z.literal(-1)]).optional(),
    elevation: finite,
    width: finite,
    depth: finite,
    boards: finite,
    // Schema 9: a traced deck's corners in its own frame (doc::kMaxDeckOutline), and the edges that lie against the house.
    outline: z.array(vec2).min(3).max(32).optional(),
    house: z.array(z.number().int().min(0).max(31)).max(32).optional(),
    railings: z.array(z.enum(['front', 'left', 'right', 'back', 'open'])).max(4),
    stairs: z.object({ side: deckSide.optional(), edge: z.number().int().min(0).max(31).optional(), offset: finite, width: finite })
      .refine((stairs) => (stairs.side === undefined) !== (stairs.edge === undefined), 'Deck stairs name either a side or an edge.')
      .optional(),
    lights: z.array(z.enum(['posts', 'stairs'])).max(2),
    finish,
    railing: finish,
  }).refine((deck) => {
    const free = [deck.position, deck.yaw]
    const attached = [deck.host, deck.offset, deck.side]
    const all = (values: unknown[]) => values.every((value) => value !== undefined)
    const none = (values: unknown[]) => values.every((value) => value === undefined)
    return (all(free) && none(attached)) || (all(attached) && none(free))
  }, 'A deck is either free (position, yaw) or attached to a wall (host, offset, side).')
    .refine((deck) => deck.host === undefined || deck.stairs?.side !== 'back', 'A deck on a wall has no stairs at its back, which is the wall.')
    .refine((deck) => deck.outline === undefined || deck.host === undefined, 'Only a free-standing deck can be traced.'),
  // Driveways, walks and patios: a straight or arched centreline on the ground, with paving and an edging.
  z.object({
    id: objectId,
    kind: z.literal('path'),
    a: vec2,
    b: vec2,
    width: finite,
    bend: finite,
    finish,
    edging: z.enum(['none', 'border', 'curb']),
    edge: finish,
  }),
  // In-ground pools: a shape on the lot with a shallow and a deep end, coping round it and its waterline tile.
  z.object({
    id: objectId,
    kind: z.literal('pool'),
    position: vec2,
    yaw: finite,
    elevation: finite,
    shape: z.enum(['rectangle', 'rounded', 'oval', 'kidney']),
    length: finite,
    width: finite,
    corner: finite.optional(),
    shallow: finite,
    deep: finite,
    coping: finite,
    features: z.array(z.enum(['steps', 'lights', 'ladder'])).max(3),
    steps: finite.optional(),
    finish,
    edge: finish,
    tile: finish,
  }),
  z.object({
    id: objectId,
    kind: z.literal('fence'),
    style: z.enum(FENCE_STYLES),
    a: vec2,
    b: vec2,
    height: finite,
    finish,
    posts: finish,
    // The gate's middle along the fence and its width.
    gate: vec2.optional(),
  }),
  // The surfaces of the room the point lies in; whatever is left out keeps the house's own.
  z.object({
    id: objectId,
    kind: z.literal('room'),
    level,
    at: vec2,
    floor: finish.optional(),
    ceiling: finish.optional(),
    walls: finish.optional(),
    vaulted: z.literal(true).optional(),
  }),
  z.object({ ...placed, kind: z.literal('stairs'), style: z.enum(STAIR_STYLES), level }),
  z.object({ ...placed, kind: z.literal('rug'), style: z.enum(RUG_STYLES), level }),
  z.object({ ...placed, kind: z.literal('bed'), style: z.enum(BED_STYLES), planting: z.enum(PLANTINGS) }),
  z.object({ ...placed, kind: z.literal('structure'), style: z.enum(STRUCTURE_STYLES) }),
])

export type ProjectObject = z.infer<typeof projectObjectSchema>

export const projectDocumentSchema = z.object({
  schema: z.number().int().min(1).max(PROJECT_SCHEMA_VERSION),
  units: z.literal('m'),
  name,
  lot: z.object({
    width: finite,
    depth: finite,
    // Only values the engine keeps as they are: in range, to the millimetre (angles to a tenth of a degree).
    lawn: z
      .object({
        pattern: z.enum(['plain', 'stripes', 'diamonds', 'checker']),
        length: finite.min(LAWN_LIMITS.length[0]).max(LAWN_LIMITS.length[1]).refine(atPrecision(0.001), 'Grass length is kept to the millimetre.'),
        stripe: finite.min(LAWN_LIMITS.stripe[0]).max(LAWN_LIMITS.stripe[1]).refine(atPrecision(0.001), 'Stripe width is kept to the millimetre.'),
        angle: finite.gt(-90).max(90).refine(atPrecision(0.1), 'The mowing angle is kept to a tenth of a degree.'),
      })
      .optional(),
    terrain: z
      .object({
        columns: z.number().int().min(2).max(MAX_TERRAIN_SAMPLES),
        rows: z.number().int().min(2).max(MAX_TERRAIN_SAMPLES),
        heights: z.array(z.number().int().min(-8000).max(8000)).max(MAX_TERRAIN_SAMPLES * MAX_TERRAIN_SAMPLES),
      })
      .refine((terrain) => terrain.heights.length === terrain.columns * terrain.rows, 'The grading grid has the wrong number of heights.')
      .optional(),
  }).refine((lot) => {
    if (!lot.terrain) return true
    const grid = terrainGrid(lot.width, lot.depth)
    return lot.terrain.columns === grid.columns && lot.terrain.rows === grid.rows
  }, 'The grading grid does not fit the lot.'),
  nextId: z.number().int().min(1).max(4_294_967_295),
  objects: z.array(projectObjectSchema).max(MAX_OBJECTS).refine(
    (objects) => objects.reduce((sum, object) => sum + (object.kind === 'deck' ? object.outline?.length ?? 0 : 0), 0) <= MAX_OUTLINE_POINTS,
    'The project has too many traced deck corners.',
  ),
})

export type ProjectDocument = z.infer<typeof projectDocumentSchema>

export const projectIdSchema = z.string().regex(/^[0-9a-f]{32}$/)

export const projectFileSchema = z.object({
  kind: z.literal(PROJECT_FILE_KIND),
  exportedAt: z.string().max(40),
  document: projectDocumentSchema,
})

export type ProjectSummary = { id: string; name: string; updatedAt: number; objectCount: number }

export function projectFile(document: ProjectDocument) {
  return { kind: PROJECT_FILE_KIND, exportedAt: new Date().toISOString(), document }
}

export function parseProjectFile(text: string): { ok: true; document: ProjectDocument } | { ok: false; message: string } {
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch {
    return { ok: false, message: 'That file is not a Home Builder project.' }
  }
  const asFile = projectFileSchema.safeParse(raw)
  if (asFile.success) return { ok: true, document: asFile.data.document }
  const bare = projectDocumentSchema.safeParse(raw)
  if (bare.success) return { ok: true, document: bare.data }
  const schema = typeof raw === 'object' && raw && 'document' in raw ? (raw as { document?: { schema?: unknown } }).document?.schema : (raw as { schema?: unknown } | null)?.schema
  if (typeof schema === 'number' && schema > PROJECT_SCHEMA_VERSION) {
    return { ok: false, message: 'This project was saved by a newer Home Builder. Reload the page to update, then open it again.' }
  }
  return { ok: false, message: 'That file is not a Home Builder project, or it is damaged.' }
}
