import { z } from 'zod'

export const PROJECT_SCHEMA_VERSION = 4
// Mirrors native/src/doc/Document.h (kMaxDocumentBytes, kMaxObjects, kMaxNameBytes); a test checks parity.
// Every valid document fits one D1 value as compact JSON; the engine tests serialise a worst case.
export const MAX_PROJECT_BYTES = 1_900_000
/** Mirrors doc::kMaxTerrainSamples: the most grading samples along either side of the lot. */
export const MAX_TERRAIN_SAMPLES = 129
/** Export files and save requests wrap the document; this is the most that wrapper may add. */
export const PROJECT_ENVELOPE_BYTES = 4096
export const MAX_PROJECTS = 50
export const MAX_OBJECTS = 5000
export const MAX_NAME_BYTES = 80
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

// One shape per kind, as the engine writes them (native/src/doc/Document.cpp toJson).
export const projectObjectSchema = z.discriminatedUnion('kind', [
  z.object({ id: objectId, kind: z.literal('block'), name: name.optional(), position: vec3, yaw: finite, size: vec3, finish }),
  z.object({ id: objectId, kind: z.literal('wall'), level, a: vec2, b: vec2, height: finite, thickness: finite, finish, inside: finish }),
  z.object({ id: objectId, kind: z.enum(['door', 'window']), host: objectId, offset: finite, sill: finite, width: finite, height: finite, finish }),
  z.object({
    id: objectId,
    kind: z.literal('roof'),
    level,
    position: vec3,
    yaw: finite,
    length: finite,
    span: finite,
    style: z.enum(['gable', 'hip', 'shed', 'flat']),
    pitch: finite,
    overhang: finite,
    finish,
    gable: finish,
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
])

export type ProjectObject = z.infer<typeof projectObjectSchema>

export const projectDocumentSchema = z.object({
  schema: z.number().int().min(1).max(PROJECT_SCHEMA_VERSION),
  units: z.literal('m'),
  name,
  lot: z.object({
    width: finite,
    depth: finite,
    lawn: z
      .object({
        pattern: z.enum(['plain', 'stripes', 'diamonds', 'checker']),
        length: finite,
        stripe: finite,
        angle: finite,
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
  }),
  nextId: z.number().int().min(1).max(4_294_967_295),
  objects: z.array(projectObjectSchema).max(MAX_OBJECTS),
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
