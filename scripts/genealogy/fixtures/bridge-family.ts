import type { BridgeEvidence } from '../../../src/lib/genealogy/bridge-schema'

/** A fictional family (the Quillfeathers of Marrowby, Ohio) for bridge and privacy tests: no real person's data. */
export const evidence = (url: string, extra: Partial<BridgeEvidence> = {}): BridgeEvidence => ({ url, title: 'Obituary', publisher: null, sourceType: 'obituary', publishedYear: 1990, excerpt: 'Survived by her daughter Cora.', claim: 'Names Cora as daughter', ...extra })

export const person = (extra: Record<string, unknown> = {}) => ({
  given: 'Cora', middle: null, surname: 'Quillfeather', maidenName: null, otherSurnames: [], sex: 'F', birthYear: 1921, birthYearEstimated: false,
  deathYear: 1990, status: 'deceased', birthPlace: { city: 'Marrowby', county: null, state: 'Ohio', country: 'United States' }, deathPlace: null, ...extra,
})

export const research = (extra: Record<string, unknown> = {}) => ({ mode: 'person', subject: { matchConfidence: 0.9, identityEvidence: [evidence('https://www.findagrave.com/memorial/1')] }, candidates: [], relatives: [], conflicts: [], searchesRun: ['Quillfeather obituary'], ...extra })
