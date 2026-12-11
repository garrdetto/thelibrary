import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { bridgeResearch, BRIDGE_RESEARCH_MAX_BYTES, restrictEvidence, sanitizeResearch, workerContract } from '../../src/lib/genealogy/bridge-schema'
import { classifySource, independentCount, publisherOf, textSimilarity } from '../../src/lib/genealogy/source-policy'
import { birthYearConflict, generationCheck, linkConfirmed, personVerification, researchStatus, survivorConflict } from '../../src/lib/genealogy/verify'
import { candidateYears, mergeCandidates, privateCandidate, researchCandidates, type SearchCandidate } from '../../src/lib/genealogy/candidates'
import { possibleMinor } from '../../src/lib/genealogy/living'
import { evidence, person, research } from './fixtures/bridge-family'

const YEAR = 2026

test('the research contract refuses every contact field, at every level', () => {
  for (const key of ['address', 'phone', 'email', 'social', 'workplace', 'school', 'residence', 'birthDate', 'birthMonth', 'birthDay']) {
    assert.equal(bridgeResearch.safeParse(research({ [key]: 'x' })).success, false, `top-level ${key}`)
    assert.equal(bridgeResearch.safeParse(research({ relatives: [{ ...person(), relationship: 'child', evidence: [evidence('https://www.findagrave.com/memorial/2')], [key]: 'x' }] })).success, false, `relative ${key}`)
    assert.equal(bridgeResearch.safeParse(research({ relatives: [{ ...person({ birthPlace: { city: 'Marrowby', county: null, state: null, country: null, street: '1 Elm' } }), relationship: 'child', evidence: [] }] })).success, false, 'place street')
  }
  assert.equal(bridgeResearch.safeParse(research()).success, true)
  assert.equal(bridgeResearch.safeParse(research({ relatives: [{ ...person(), relationship: 'child', evidence: [evidence('https://x.org/a', { excerpt: 'y'.repeat(301) })] }] })).success, false, 'excerpts stop at 300 characters')
})

test('the worker contract on disk matches the schema (regenerate with tsx scripts/pc-bridge/write-genealogy-contract.ts)', () => {
  const onDisk = JSON.parse(readFileSync(new URL('../pc-bridge/genealogy-contract.json', import.meta.url), 'utf8'))
  assert.deepEqual(onDisk, JSON.parse(JSON.stringify(workerContract())))
  assert.equal(onDisk.schema.additionalProperties, false)
  assert.equal(onDisk.sourceTypes.length, 13)
})

test('sanitizing drops denied evidence and its people, redacts contact text and cuts living dates to the year', () => {
  const input = research({
    relatives: [
      { ...person({ given: 'Dale', status: 'living', deathYear: null, birthYear: 1958 }), relationship: 'child', evidence: [evidence('https://www.legacy.com/obituaries/x', { excerpt: 'Dale, born March 3, 1958, of 14 Larch Lane, Marrowby, 555-201-0199', claim: 'Son Dale of 14 Larch Lane' })] },
      { ...person({ given: 'Spokey' }), relationship: 'child', evidence: [evidence('https://www.spokeo.com/Spokey-Quillfeather')] },
      { ...person({ given: 'Fay', birthPlace: { city: '22 Birch Road', county: null, state: 'Ohio', country: null } }), relationship: 'child', evidence: [evidence('https://www.findagrave.com/memorial/3')] },
    ],
    conflicts: [{ field: 'birthYear', values: ['1921', '1927'], evidence: [evidence('https://www.facebook.com/x')] }],
  })
  const result = sanitizeResearch(input, YEAR)
  assert.ok(result.ok)
  if (!result.ok) return
  assert.deepEqual(result.research.relatives.map(item => item.given), ['Dale', 'Fay'])
  assert.equal(result.report.droppedRelatives, 1)
  assert.equal(result.research.conflicts.length, 0)
  const text = JSON.stringify(result.research)
  for (const secret of ['Larch Lane', '555-201-0199', 'March 3', '22 Birch Road']) assert.ok(!text.includes(secret), secret)
  assert.equal(result.research.relatives[1].birthPlace?.state, 'Ohio')
  assert.equal(result.research.relatives[0].evidence[0].publisher, 'legacy.com')
})

test('oversized and malformed results are refused whole', () => {
  assert.equal(sanitizeResearch(research({ searchesRun: ['x'.repeat(199)].concat(Array(60).fill('y')) }), YEAR).ok, false)
  const huge = research({ relatives: Array.from({ length: 60 }, () => ({ ...person(), relationship: 'child', evidence: Array.from({ length: 12 }, () => evidence(`https://www.findagrave.com/memorial/${'9'.repeat(580)}`, { excerpt: 'z'.repeat(300), title: 't'.repeat(300), claim: 'c'.repeat(300) })) })) })
  assert.ok(JSON.stringify(huge).length > BRIDGE_RESEARCH_MAX_BYTES)
  assert.deepEqual(sanitizeResearch(huge, YEAR), { ok: false, error: 'research result is too large' })
  assert.equal(sanitizeResearch('not json at all', YEAR).ok, false)
  assert.equal(sanitizeResearch(null, YEAR).ok, false)
})

test('restricting evidence keeps only allowed links and drops people left with none', () => {
  const checked = sanitizeResearch(research({ relatives: [{ ...person(), relationship: 'child', evidence: [evidence('https://www.findagrave.com/memorial/4')] }, { ...person({ given: 'Ida' }), relationship: 'child', evidence: [evidence('https://marrowbyhistory.org/ida')] }] }), YEAR)
  assert.ok(checked.ok)
  if (!checked.ok) return
  const kept = restrictEvidence(checked.research, item => item.publisher === 'findagrave.com')
  assert.deepEqual(kept.relatives.map(item => item.given), ['Cora'])
})

test('the source policy denies people-search, social, login and non-public links, and names publishers', () => {
  for (const url of ['https://www.whitepages.com/name/x', 'https://truepeoplesearch.com/x', 'https://m.facebook.com/x', 'https://www.ancestry.com/genealogy/records/x', 'https://www.newspapers.com/clip/1', 'https://example.org/login?next=/obit', 'https://www.familysearch.org/ark:/61903/1:1:X', 'http://192.168.1.10/x', 'ftp://example.org/x', 'https://user:pw@example.org/x', 'https://localhost/x']) {
    assert.equal(classifySource(url).allowed, false, url)
  }
  for (const url of ['https://www.findagrave.com/memorial/1', 'https://www.familysearch.org/en/wiki/Ohio_Vital_Records', 'https://chroniclingamerica.loc.gov/lccn/x', 'https://www.wikitree.com/wiki/X-1']) assert.equal(classifySource(url).allowed, true, url)
  assert.equal(publisherOf('https://news.bbc.co.uk/x'), 'bbc.co.uk')
  assert.equal(publisherOf('www.nps.gov'), 'nps.gov')
})

test('syndicated copies of one obituary count once; different publishers count apart', () => {
  const obit = 'Cora Quillfeather, 69, of Marrowby died Tuesday at home surrounded by family. She was born in Marrowby to Abel and Rose Quillfeather and taught school for thirty years.'
  assert.ok(textSimilarity(obit, obit.replace('Tuesday', 'on Tuesday')) > 0.6)
  assert.equal(independentCount([{ url: 'https://www.legacy.com/a', excerpt: obit }, { url: 'https://www.tributearchive.com/b', excerpt: obit }]), 1)
  assert.equal(independentCount([{ url: 'https://www.legacy.com/a', excerpt: obit }, { url: 'https://www.legacy.com/b', excerpt: 'Different text entirely about a funeral.' }]), 1)
  assert.equal(independentCount([{ url: 'https://www.legacy.com/a', excerpt: obit }, { url: 'https://www.findagrave.com/memorial/9', excerpt: 'Cora Q. 1921 to 1990, Marrowby cemetery, plot 4' }]), 2)
})

test('a link is confirmed by cross-confirmation or two independent sources, never by one or a copy', () => {
  const obit = 'Survived by her daughter Cora Quillfeather of Marrowby and three grandchildren.'
  assert.equal(linkConfirmed([{ publisher: 'legacy.com', excerpt: obit }], false), false)
  assert.equal(linkConfirmed([{ publisher: 'legacy.com', excerpt: obit }, { publisher: 'echovita.com', excerpt: obit }], false), false)
  assert.equal(linkConfirmed([{ publisher: 'legacy.com', excerpt: obit }, { publisher: 'findagrave.com', excerpt: 'Children: Cora (1921-1990)' }], false), true)
  assert.equal(linkConfirmed([], true), true)
})

test('badges, research statuses and conflict checks', () => {
  assert.equal(personVerification('confirmed', 0), 'verified')
  assert.equal(personVerification('confirmed', 1), 'conflict')
  assert.equal(personVerification('candidate', 0), 'candidate')
  assert.equal(researchStatus([{ status: 'waiting', kind: 'bridge-person' }, { status: 'done', kind: 'wikitree-person' }], 0), 'waiting-pc')
  assert.equal(researchStatus([{ status: 'running', kind: 'web-person' }], 0), 'researching')
  assert.equal(researchStatus([{ status: 'done', kind: 'web-person' }], 0), 'no-records')
  assert.equal(researchStatus([{ status: 'done', kind: 'web-person' }], 2), 'verified')
  assert.deepEqual(birthYearConflict(1921, 1930), { field: 'birth year', values: ['1921', '1930'] })
  assert.equal(birthYearConflict(1921, 1924), null)
  assert.ok(survivorConflict(1980, 1990))
  assert.equal(survivorConflict(1990, 1980), null)
})

test('the generation check refuses impossible gaps and a child older than its grandparent', () => {
  const births: Record<string, number | null> = { gp: 1900, p: 1925, c: 1950, baby: 2020, young: 1958, old: 1880 }
  const parents: Record<string, string[]> = { p: ['gp'], c: ['p'] }
  const parentsOf = (id: string) => parents[id] ?? []
  const childrenOf = (id: string) => Object.entries(parents).filter(([, list]) => list.includes(id)).map(([child]) => child)
  const year = (id: string) => births[id] ?? null
  assert.equal(generationCheck('p', 'c', parentsOf, childrenOf, year).ok, true)
  assert.equal(generationCheck('c', 'baby', parentsOf, childrenOf, year).ok, true, 'a 70-year gap is allowed')
  assert.equal(generationCheck('c', 'young', parentsOf, childrenOf, year).ok, false, 'an 8-year gap is not')
  assert.equal(generationCheck('baby', 'gp', parentsOf, childrenOf, year).ok, false)
  assert.equal(generationCheck('c', 'old', parentsOf, childrenOf, year).ok, false)
})

test('possible minors: living and under 18, or no year with parents born within 50 years', () => {
  assert.equal(possibleMinor({ birthYear: 2012, living: true }, [], YEAR), true)
  assert.equal(possibleMinor({ birthYear: 1990, living: true }, [], YEAR), false)
  assert.equal(possibleMinor({ birthYear: null, living: true }, [1985], YEAR), true)
  assert.equal(possibleMinor({ birthYear: null, living: true }, [1950], YEAR), false)
  assert.equal(possibleMinor({ birthYear: 2012, deathYear: 2015, living: false }, [], YEAR), false)
})

const candidate = (extra: Partial<SearchCandidate> = {}): SearchCandidate => ({
  key: 'Quillfeather-1', name: 'Cora Quillfeather', given: 'Cora', middle: null, surname: 'Quillfeather', sex: 'F', birthYear: 1921, deathYear: 1990, living: false, possibleMinor: false,
  birthPlace: 'Marrowby, Ohio', deathPlace: 'Marrowby, Ohio', confidence: 0.7, sourceCount: 1, sourceTypes: ['public-tree'], links: [{ url: 'https://www.wikitree.com/wiki/Quillfeather-1', title: 'WikiTree' }], paths: ['wikitree'], hidden: false, ...extra,
})

test('candidate display rules: living keep the birth year only, possible minors keep the name and Living', () => {
  const living = privateCandidate(candidate({ deathYear: null, birthYear: 1962, deathPlace: 'Marrowby' }), YEAR)
  assert.equal(living.living, true)
  assert.equal(living.deathPlace, null)
  assert.equal(candidateYears(living), 'b. 1962 · Living')
  const minor = privateCandidate(candidate({ deathYear: null, birthYear: 2015 }), YEAR)
  assert.equal(minor.possibleMinor, true)
  assert.equal(minor.birthYear, null)
  assert.equal(minor.birthPlace, null)
  assert.deepEqual(minor.links, [])
  assert.equal(candidateYears(minor), 'Living')
  assert.equal(candidateYears(privateCandidate(candidate(), YEAR)), '1921–1990')
  assert.equal(privateCandidate(candidate({ deathYear: null, birthYear: 1880, living: false }), YEAR).living, false, 'over 100 years with no death is not living')
})

test('search results merge by the same-person score and keep minors apart', () => {
  const checked = sanitizeResearch({ ...research({ mode: 'search', subject: null }), candidates: [{ ...person(), matchConfidence: 0.8, evidence: [evidence('https://www.findagrave.com/memorial/5')] }, { ...person({ given: 'Rose', birthYear: 1898, deathYear: 1970 }), matchConfidence: 0.5, evidence: [evidence('https://marrowbyhistory.org/rose')] }] }, YEAR)
  assert.ok(checked.ok)
  if (!checked.ok) return
  const found = researchCandidates(checked.research, '00000000-0000-4000-8000-000000000001', 'bridge', YEAR)
  assert.deepEqual(found.map(item => item.key), ['bridge:00000000-0000-4000-8000-000000000001:0', 'bridge:00000000-0000-4000-8000-000000000001:1'])
  const merged = mergeCandidates([candidate()], found)
  assert.equal(merged.length, 2)
  const cora = merged.find(item => item.given === 'Cora')!
  assert.equal(cora.key, 'Quillfeather-1', 'the first key (WikiTree) is kept')
  assert.deepEqual(cora.paths.sort(), ['bridge', 'wikitree'])
  assert.equal(cora.confidence, 0.8)
  const namesake = mergeCandidates([candidate()], [candidate({ key: 'bridge:x:0', birthYear: 1962, deathYear: null, living: true })])
  assert.equal(namesake.length, 2, 'a shared name with different years never merges')
  const minors = mergeCandidates([candidate({ possibleMinor: true, birthYear: null, deathYear: null })], [candidate({ key: 'b', possibleMinor: true, birthYear: null, deathYear: null })])
  assert.equal(minors.length, 2)
})
