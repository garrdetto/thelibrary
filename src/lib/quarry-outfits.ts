import { z } from 'zod'

const id = z.string().regex(/^[a-z0-9-]{1,32}$/)
const color = z.string().regex(/^#[0-9a-f]{6}$/i)
const level = z.number().min(0).max(130)

export const quarryVestSchema = z.object({ id, name: z.string().trim().min(1).max(40), color, level, lockTrim: id.nullable() })
export const quarryTrimSchema = z.object({ id, name: z.string().trim().min(1).max(40), color, level, onlyWith: z.array(id).max(40) })

/** Quarry vest and reflective-trim schemes, unlocked by overall level (average skill level x multiplier). */
export const quarryOutfitsSchema = z.object({
  version: z.literal(1),
  multiplier: z.number().min(0.1).max(5),
  vests: z.array(quarryVestSchema).min(1).max(40),
  trims: z.array(quarryTrimSchema).min(1).max(40),
}).superRefine((value, ctx) => {
  const vestIds = new Set(value.vests.map(v => v.id))
  const trimIds = new Set(value.trims.map(t => t.id))
  if (vestIds.size !== value.vests.length) ctx.addIssue({ code: 'custom', message: 'Two vests share an id.' })
  if (trimIds.size !== value.trims.length) ctx.addIssue({ code: 'custom', message: 'Two trims share an id.' })
  if (!value.vests.some(v => v.level === 0)) ctx.addIssue({ code: 'custom', message: 'At least one vest must be available from level 0.' })
  for (const v of value.vests) {
    if (v.lockTrim && !trimIds.has(v.lockTrim)) ctx.addIssue({ code: 'custom', message: `${v.name} is locked to a trim that does not exist.` })
    if (!v.lockTrim && !value.trims.some(t => !t.onlyWith.length || t.onlyWith.includes(v.id))) ctx.addIssue({ code: 'custom', message: `${v.name} has no trim it can be worn with.` })
  }
  for (const t of value.trims) for (const vid of t.onlyWith) if (!vestIds.has(vid)) ctx.addIssue({ code: 'custom', message: `${t.name} lists a vest that does not exist.` })
})

export type QuarryOutfits = z.infer<typeof quarryOutfitsSchema>

export const defaultQuarryOutfits: QuarryOutfits = {
  version: 1,
  multiplier: 1.3,
  vests: [
    { id: 'safety-yellow', name: 'Safety Yellow', color: '#ccf21a', level: 0, lockTrim: null },
    { id: 'safety-orange', name: 'Safety Orange', color: '#ff6a13', level: 6, lockTrim: null },
    { id: 'quarry-green', name: 'Quarry Green', color: '#3f8f3a', level: 15, lockTrim: null },
    { id: 'blaster-red', name: 'Blaster Red', color: '#c8281e', level: 25, lockTrim: null },
    { id: 'surveyor-blue', name: 'Surveyor Blue', color: '#2f6fd0', level: 35, lockTrim: null },
    { id: 'night-shift', name: 'Night Shift Black', color: '#232427', level: 50, lockTrim: 'lime' },
    { id: 'pit-boss', name: 'Pit Boss Gold', color: '#d9a21b', level: 100, lockTrim: 'black' },
  ],
  trims: [
    { id: 'silver', name: 'Silver reflective', color: '#c8cbcf', level: 0, onlyWith: [] },
    { id: 'lime', name: 'Lime reflective', color: '#b6f23a', level: 10, onlyWith: [] },
    { id: 'orange', name: 'Orange reflective', color: '#ff8a2a', level: 20, onlyWith: [] },
    { id: 'black', name: 'Black', color: '#1c1c1e', level: 100, onlyWith: ['pit-boss'] },
  ],
}

/** Overall level: the average of all skill levels times the scheme multiplier. */
export function quarryOverallLevel(levels: number[], multiplier: number) {
  if (!levels.length) return 0
  return (levels.reduce((sum, value) => sum + value, 0) / levels.length) * multiplier
}
