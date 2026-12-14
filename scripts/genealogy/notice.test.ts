import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureGenealogyTables } from '../../src/server/genealogy/schema'
import { createTree, requireTree, treeSnapshot } from '../../src/server/genealogy/store'
import { makeLimiters } from '../../src/server/genealogy/limiter'
import { runDueJobs, type ResearchDeps } from '../../src/server/genealogy/research'
import { startFromCandidate } from '../../src/server/genealogy/person-research'
import { namedOnPage, noticeWindow, pageText } from '../../src/server/genealogy/notice-reader'
import { sanitizeResearch } from '../../src/lib/genealogy/bridge-schema'
import { relationshipsFrom, KinGraph } from '../../src/lib/genealogy/kinship'
import type { JsonModel } from '../../src/server/genealogy/model'
import { testEnv } from './d1'

const YEAR = 2026
const URL_ = 'https://www.marrowbyfuneral.com/obituaries/ada-quillfeather'

const OBITUARY = `<html><head><title>Ada Quillfeather Obituary</title><script>var tracking = 1</script></head><body>
<h1>Ada Mae Quillfeather</h1><p>Ada Mae Quillfeather, 81, of Marrowby passed away in 2025.</p>
<p>She is survived by her children, Rowan (Tess) Quillfeather Jr. and Lark (Bram) Hollins; nine grandchildren,
Mia, Jonah and Pip Quillfeather, and Fern and Ivo Hollins.</p><p>She was preceded in death by her husband, Edwin Quillfeather.</p>
<p>Call 555-201-0199 for details.</p></body></html>`

const ev = (excerpt: string, claim: string) => ({ url: URL_, title: 'Ada Quillfeather Obituary', publisher: null, sourceType: 'funeral-home', publishedYear: 2025, excerpt, claim })
const rel = (given: string, surname: string, relationship: string, extra: Record<string, unknown> = {}) => ({
  given, middle: null, surname, maidenName: null, otherSurnames: [], sex: 'U', birthYear: null, birthYearEstimated: false, deathYear: null, status: 'living',
  birthPlace: null, deathPlace: null, relationship, evidence: [ev(`${given} ${surname}`, `Named as ${relationship}`)], ...extra,
})

/** What a model reading the obituary for Mia returns: her family relative to her, and Ada's family relative to Ada. */
const reading = {
  deceased: { given: 'Ada', middle: 'Mae', surname: 'Quillfeather', maidenName: null, birthYear: 1944, deathYear: 2025 },
  aboutPerson: {
    mode: 'person', subject: { matchConfidence: 0.9, identityEvidence: [ev('Mia, Jonah and Pip Quillfeather', 'Mia is a grandchild')] }, candidates: [], conflicts: [], searchesRun: [],
    relatives: [
      rel('Ada', 'Quillfeather', 'grandparent', { status: 'deceased', deathYear: 2025, sex: 'F', birthYear: 1944 }),
      rel('Rowan', 'Quillfeather', 'parent', { sex: 'M' }),
      rel('Jonah', 'Quillfeather', 'sibling'),
      rel('Pip', 'Quillfeather', 'sibling'),
      rel('Zed', 'Nobody', 'sibling'),
    ],
  },
  aboutDeceased: {
    mode: 'person', subject: null, candidates: [], conflicts: [], searchesRun: [],
    relatives: [
      rel('Rowan', 'Quillfeather', 'child', { sex: 'M' }),
      rel('Lark', 'Hollins', 'child', { sex: 'F' }),
      rel('Fern', 'Hollins', 'grandchild'),
      rel('Ivo', 'Hollins', 'grandchild'),
      rel('Edwin', 'Quillfeather', 'spouse', { sex: 'M', status: 'deceased' }),
    ],
  },
}

test('page text drops scripts and tags, a window centres on the surname, and names must be on the page', () => {
  const text = pageText(OBITUARY)
  assert.ok(!text.includes('tracking') && !text.includes('<p>'))
  assert.match(text, /survived by her children, Rowan \(Tess\) Quillfeather Jr\./)
  assert.ok(namedOnPage(text, 'Jonah', 'Quillfeather'))
  assert.ok(!namedOnPage(text, 'Zed', 'Nobody'))
  const long = `${'x '.repeat(20_000)}Quillfeather family${' y'.repeat(20_000)}`
  assert.match(noticeWindow(long, 'Quillfeather'), /Quillfeather family/)
})

test("a grandparent's obituary found by the search fills in the whole family around a living person", async () => {
  const { env } = await testEnv()
  await ensureGenealogyTables(env)
  const tree = await createTree(env, 'u-owner', 'Quillfeather')
  const prompts: string[] = []
  const model: JsonModel = async (_system, prompt) => { prompts.push(prompt); return reading }
  const fetched: string[] = []
  const deps: ResearchDeps = {
    context: { fetch: async (url: string) => { fetched.push(url); return url === URL_ ? new Response(OBITUARY, { headers: { 'content-type': 'text/html' } }) : new Response('no', { status: 404 }) }, limiters: makeLimiters(), kv: env.FILES },
    model, currentYear: YEAR, bridge: false, web: [],
  }
  const found = sanitizeResearch({ mode: 'search', subject: null, conflicts: [], relatives: [], searchesRun: [], candidates: [{
    given: 'Mia', middle: null, surname: 'Quillfeather', maidenName: null, otherSurnames: [], sex: 'F', birthYear: 1998, birthYearEstimated: true, deathYear: null, status: 'living',
    birthPlace: null, deathPlace: null, matchConfidence: 0.85, evidence: [ev('nine grandchildren, Mia, Jonah and Pip Quillfeather', 'Mia is a grandchild of Ada')],
  }] }, YEAR)
  assert.ok(found.ok)
  const miaId = await startFromCandidate(env, { currentYear: YEAR, crawlLimit: 3000 }, tree.id, found.research, 0, 'bridge')
  assert.ok(miaId)
  const queued = await env.DB.prepare("SELECT kind FROM gen_jobs WHERE person_id = ? AND kind LIKE 'read-notice:%'").bind(miaId).all<{ kind: string }>()
  assert.equal(queued.results.length, 1, 'the obituary behind the search result is queued to be read')

  for (let round = 0; round < 6; round++) await runDueJobs(env, deps, tree.id, 50)
  assert.ok(fetched.includes(URL_), 'the page itself is read')
  assert.ok(!prompts.some(prompt => prompt.includes('555-201-0199')), 'contact details never reach the model')

  const snapshot = await treeSnapshot(env, await requireTree(env, 'u-owner', tree.id), null, YEAR)
  const nameOf = new Map(snapshot.persons.map(person => [person.id, `${person.names[0]?.given ?? ''} ${person.names[0]?.surname ?? ''}`.trim()]))
  const names = [...nameOf.values()]
  for (const expected of ['Mia Quillfeather', 'Ada Quillfeather', 'Rowan Quillfeather', 'Jonah Quillfeather', 'Pip Quillfeather', 'Lark Hollins', 'Fern Hollins', 'Ivo Hollins']) assert.ok(names.includes(expected), `${expected} is in the tree: ${names.join(', ')}`)
  assert.ok(!names.includes('Zed Nobody'), 'someone not named on the page is never added')


  const graph = new KinGraph(snapshot.persons.map(person => ({ id: person.id, sex: person.sex })), snapshot.edges)
  const relations = relationshipsFrom(graph, miaId!)
  const label = (name: string) => relations.get([...nameOf].find(([, value]) => value === name)![0])?.label
  assert.equal(label('Ada Quillfeather'), 'grandmother')
  assert.equal(label('Rowan Quillfeather'), 'father')
  assert.equal(label('Jonah Quillfeather'), 'sibling')
  assert.equal(label('Lark Hollins'), 'aunt')
  assert.match(label('Fern Hollins') ?? '', /cousin/)
})
