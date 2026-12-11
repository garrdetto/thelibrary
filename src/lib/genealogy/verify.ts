import { independentCount, type EvidenceRef } from './source-policy'
import type { Edge } from './types'

export const MIN_GENERATION_GAP = 13
export const MAX_GENERATION_GAP = 80
export const SOFT_MIN_GAP = 16
export const SOFT_MAX_GAP = 60

export type GenerationCheck = { ok: boolean; rejects: string[]; flags: string[] }

type Years = (id: string) => number | null

/**
 * The generation check for a new parent link: every known ancestor of the parent (and the parent) against every known
 * descendant of the child (and the child), up to five generations each way. A gap of n generations must be at least
 * 13·n and at most 80·n years (hard rule); outside 16·n to 60·n is a soft flag.
 */
export function generationCheck(parentId: string, childId: string, parentsOf: (id: string) => readonly string[], childrenOf: (id: string) => readonly string[], birthYear: Years, depth = 5): GenerationCheck {
  const walk = (start: string, next: (id: string) => readonly string[]) => {
    const out: { id: string; generations: number }[] = [{ id: start, generations: 0 }]
    const seen = new Set([start])
    for (let index = 0; index < out.length; index++) {
      const { id, generations } = out[index]
      if (generations >= depth) continue
      for (const other of next(id)) if (!seen.has(other)) { seen.add(other); out.push({ id: other, generations: generations + 1 }) }
    }
    return out
  }
  const above = walk(parentId, parentsOf)
  const below = walk(childId, childrenOf)
  const rejects: string[] = []
  const flags: string[] = []
  for (const older of above) {
    const olderYear = birthYear(older.id)
    if (olderYear == null) continue
    for (const younger of below) {
      const youngerYear = birthYear(younger.id)
      if (youngerYear == null) continue
      const generations = older.generations + younger.generations + 1
      const gap = youngerYear - olderYear
      const label = generations === 1 ? 'parent and child' : `${generations} generations`
      if (gap < MIN_GENERATION_GAP * generations || gap > MAX_GENERATION_GAP * generations) rejects.push(`${label} born ${gap} years apart`)
      else if (gap < SOFT_MIN_GAP * generations || gap > SOFT_MAX_GAP * generations) flags.push(`${label} born ${gap} years apart`)
    }
  }
  return { ok: rejects.length === 0, rejects: [...new Set(rejects)].slice(0, 4), flags: [...new Set(flags)].slice(0, 4) }
}

export const CONFIRMING_SOURCES = 2

/**
 * A link is confirmed when both people's own research lists it (cross-confirmed), or when at least two independent
 * sources support it. Everything else stays a dashed candidate.
 */
export function linkConfirmed(evidence: readonly EvidenceRef[], crossConfirmed: boolean) {
  return crossConfirmed || independentCount(evidence) >= CONFIRMING_SOURCES
}

export type Verification = 'verified' | 'candidate' | 'conflict'

export const VERIFICATION_LABELS: Record<Verification, string> = { verified: 'Verified', candidate: 'Candidate', conflict: 'Conflict' }

/** A person's badge: Conflict while a review item is open, Verified once confirmed, otherwise Candidate. */
export function personVerification(status: 'confirmed' | 'candidate', openConflicts: number): Verification {
  if (openConflicts > 0) return 'conflict'
  return status === 'confirmed' ? 'verified' : 'candidate'
}

export function edgeVerification(edge: Pick<Edge, 'status'>, openConflicts: number): Verification {
  if (openConflicts > 0) return 'conflict'
  return edge.status === 'confirmed' ? 'verified' : 'candidate'
}

export const RESEARCH_STATUS_LABELS = { queued: 'Queued', researching: 'Researching', verified: 'Verified', 'no-records': 'No records found', 'waiting-pc': 'Waiting for PC' } as const
export type ResearchStatus = keyof typeof RESEARCH_STATUS_LABELS

/** A person's research status from their jobs and whether any source backs them. */
export function researchStatus(jobs: readonly { status: string; kind: string }[], sourceCount: number): ResearchStatus {
  if (jobs.some(job => job.status === 'running')) return 'researching'
  if (jobs.some(job => job.status === 'waiting')) return 'waiting-pc'
  if (jobs.some(job => job.status === 'queued')) return 'queued'
  return sourceCount > 0 ? 'verified' : 'no-records'
}

export type ConflictCheck = { field: string; values: string[] }

/** Conflicts between what the tree holds and what a new record says: birth years 6 or more apart, a death before a later survivor listing. */
export function birthYearConflict(held: number | null, found: number | null): ConflictCheck | null {
  if (held == null || found == null || Math.abs(held - found) < 6) return null
  return { field: 'birth year', values: [String(held), String(found)] }
}

export function survivorConflict(deathYear: number | null, survivorInNoticeYear: number | null): ConflictCheck | null {
  if (deathYear == null || survivorInNoticeYear == null || survivorInNoticeYear <= deathYear) return null
  return { field: 'death', values: [`died ${deathYear}`, `listed as a survivor in ${survivorInNoticeYear}`] }
}
