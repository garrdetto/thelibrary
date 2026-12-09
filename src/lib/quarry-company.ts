import { z } from 'zod'

/** Quarry Works companies: a crew of signed-in players who share one stockpile, plant and bank. */
export const COMPANY_MAX_MEMBERS = 12

export const companyNameSchema = z
  .string()
  .transform(s => s.replace(/\s+/g, ' ').trim())
  .pipe(z.string().min(3).max(24).regex(/^[A-Za-z0-9][A-Za-z0-9 &'.-]*$/))
export const companyTagSchema = z
  .string()
  .transform(s => s.trim().toUpperCase())
  .pipe(z.string().regex(/^[A-Z0-9]{2,4}$/))

export const companyMessage = z.discriminatedUnion('op', [
  z.object({ t: z.literal('co'), op: z.literal('create'), name: z.string().max(60), tag: z.string().max(10) }),
  z.object({ t: z.literal('co'), op: z.literal('join'), tag: z.string().max(10) }),
  z.object({ t: z.literal('co'), op: z.literal('leave') }),
  z.object({ t: z.literal('co'), op: z.literal('kick'), key: z.string().max(80) }),
  z.object({ t: z.literal('co'), op: z.literal('list') }),
])

export type CompanyRow = { id: number; name: string; tag: string; owner: string; createdAt: number; earned: number }
export type MemberRow = { key: string; company: number; role: 'owner' | 'member'; joinedAt: number; contributed: number }

/** Who leads next when the owner leaves: the member who joined first. */
export function nextOwner(members: MemberRow[], leaving: string) {
  return members.filter(m => m.key !== leaving).sort((a, b) => a.joinedAt - b.joinedAt)[0] ?? null
}
