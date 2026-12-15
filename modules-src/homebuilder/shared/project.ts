import { z } from 'zod'

export const PROJECT_SCHEMA_VERSION = 1
export const MAX_PROJECT_BYTES = 1_000_000
export const MAX_PROJECTS = 50
export const MAX_OBJECTS = 20_000
export const PROJECT_FILE_KIND = 'thelibrary-homebuilder-project'

const finite = z.number().finite()
const vec3 = z.tuple([finite, finite, finite])

export const projectObjectSchema = z.object({
  id: z.number().int().min(1).max(4_294_967_294),
  kind: z.literal('block'),
  name: z.string().max(80).optional(),
  position: vec3,
  yaw: finite,
  size: vec3,
  finish: z.string().min(1).max(40),
})

export const projectDocumentSchema = z.object({
  schema: z.number().int().min(1).max(PROJECT_SCHEMA_VERSION),
  units: z.literal('m'),
  name: z.string().max(80),
  lot: z.object({ width: finite, depth: finite }),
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
