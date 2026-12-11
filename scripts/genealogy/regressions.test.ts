import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureGenealogyTables } from '../../src/server/genealogy/schema'
import { addSource, createPerson, createTree, insertEdge, treeSnapshot } from '../../src/server/genealogy/store'
import { makeLimiters } from '../../src/server/genealogy/limiter'
import { runDueJobs, STALE_RUNNING_MS } from '../../src/server/genealogy/research'
import { expandAround } from '../../src/server/genealogy/expand'
import { placeRelative } from '../../src/server/genealogy/apply'
import { searchAll, searchPerson, WikiTreeRefused } from '../../src/server/genealogy/sources/wikitree'
import { pcWorkerEngineLabel } from '../../src/lib/pc-images'
import { testEnv } from './d1'

const YEAR = 2026

async function setup() {
  const { env } = await testEnv()
  await ensureGenealogyTables(env)
  const tree = await createTree(env, 'u-owner', 'Quillfeather')
  return { env, tree }
}

const answer = (body: unknown) => new Response(JSON.stringify(body), { headers: { 'content-type': 'application/json' } })

test('defect 1: WikiTree is never sent a death year after 1940, and older death years are sent', async () => {
  const { env } = await setup()
  const sent: URLSearchParams[] = []
  const context = { fetch: async (url: string) => { sent.push(new URL(url).searchParams); return answer([{ status: 0, matches: [] }]) }, limiters: makeLimiters(), kv: env.FILES }
  await searchPerson(context, { lastName: 'Quillfeather', deathYear: 1990 })
  assert.equal(sent.at(-1)!.get('DeathDate'), null)
  await searchPerson(context, { lastName: 'Quillfeather', deathYear: 1931 })
  assert.equal(sent.at(-1)!.get('DeathDate'), '1931')
})

test('defect 2: a search pages through every result, 100 at a time', async () => {
  const { env } = await setup()
  const starts: (string | null)[] = []
  const context = {
    fetch: async (url: string) => {
      const start = new URL(url).searchParams.get('start')
      starts.push(start)
      const from = Number(start ?? 0)
      const matches = Array.from({ length: Math.min(100, 250 - from) }, (_, index) => ({ Id: from + index + 1, Name: `Quillfeather-${from + index + 1}`, LastNameAtBirth: 'Quillfeather' }))
      return answer([{ status: 0, total: 250, matches }])
    },
    limiters: makeLimiters(), kv: env.FILES,
  }
  const result = await searchAll(context, { lastName: 'Quillfeather' }, 1000)
  assert.deepEqual(starts, [null, '100', '200'])
  assert.equal(result.people.length, 250)
})

test('defect 4: a WikiTree refusal is thrown and never cached; a normal answer is', async () => {
  const { env } = await setup()
  let refuse = true
  const context = { fetch: async () => answer(refuse ? [{ status: 'Too many requests from your address.' }] : [{ status: 0, matches: [] }]), limiters: makeLimiters(), kv: env.FILES }
  await assert.rejects(searchPerson(context, { lastName: 'Quillfeather' }), WikiTreeRefused)
  assert.equal(env.FILES.store.size, 0, 'the refusal is not kept')
  refuse = false
  await searchPerson(context, { lastName: 'Quillfeather' })
  assert.equal(env.FILES.store.size, 1)
})

test('defect 3: pivoting to a person asks their failed WikiTree and PC research again', async () => {
  const { env, tree } = await setup()
  const rose = await createPerson(env, tree.id, { sex: 'F', birthYear: 1921, deathYear: 1990, status: 'confirmed', names: [{ kind: 'birth', given: 'Rose', surname: 'Quillfeather' }] }, YEAR)
  await env.DB.prepare("INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES ('j_fail', ?, ?, 'wikitree-relatives', 'failed', 5, 0, 'down')").bind(tree.id, rose).run()
  await expandAround(env, tree.id, rose)
  const job = await env.DB.prepare("SELECT status, attempts FROM gen_jobs WHERE id = 'j_fail'").first<{ status: string; attempts: number }>()
  assert.deepEqual({ ...job }, { status: 'queued', attempts: 0 })
})

test('defect 11: a research run only requeues jobs left running past the stale limit, not ones another page is running', async () => {
  const { env, tree } = await setup()
  const rose = await createPerson(env, tree.id, { sex: 'F', birthYear: 1921, deathYear: 1990, status: 'confirmed', names: [{ kind: 'birth', given: 'Rose', surname: 'Quillfeather' }] }, YEAR)
  const now = Date.now()
  await env.DB.prepare("INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at) VALUES ('j_fresh', ?, ?, 'wikitree-person', 'running', 0, ?), ('j_stale', ?, ?, 'wikitree-relatives', 'running', 0, ?)").bind(tree.id, rose, now - 1000, tree.id, rose, now - STALE_RUNNING_MS - 1000).run()
  await runDueJobs(env, { context: { fetch: async () => answer([]), limiters: makeLimiters(), kv: env.FILES }, model: null, currentYear: YEAR }, tree.id, 0)
  const rows = await env.DB.prepare("SELECT id, status FROM gen_jobs WHERE id IN ('j_fresh', 'j_stale') ORDER BY id").all<{ id: string; status: string }>()
  assert.deepEqual(rows.results.map(row => `${row.id}:${row.status}`), ['j_fresh:running', 'j_stale:queued'])
})

test('defect 13: the PC images tab labels any engine a worker reports, known or not', () => {
  assert.equal(pcWorkerEngineLabel('genealogy'), 'Genealogy research')
  assert.equal(pcWorkerEngineLabel('something-new'), 'something-new')
  assert.ok(pcWorkerEngineLabel('claude').length > 0)
})

test('defect 15: an undated survivor is never merged onto a same-named person, and a dated one with clashing years is not either', async () => {
  const { env, tree } = await setup()
  const rose = await createPerson(env, tree.id, { sex: 'F', birthYear: 1950, deathYear: 2020, status: 'confirmed', names: [{ kind: 'birth', given: 'Rose', surname: 'Quillfeather' }] }, YEAR)
  const elder = await createPerson(env, tree.id, { sex: 'M', birthYear: 1880, deathYear: 1950, status: 'confirmed', names: [{ kind: 'birth', given: 'Abel', surname: 'Quillfeather' }] }, YEAR)
  const oldChild = await createPerson(env, tree.id, { sex: 'M', birthYear: 1972, deathYear: null, status: 'candidate', names: [{ kind: 'birth', given: 'Dale', surname: 'Quillfeather' }] }, YEAR)
  await insertEdge(env, tree.id, rose, oldChild, 'parent_of', 0.8, 'candidate')
  const source = await addSource(env, { provider: 'user', url: 'https://www.findagrave.com/memorial/48213', title: 'Rose Quillfeather memorial' })
  const evidence = [{ sourceId: source, field: 'link', value: 'survived by her son Abel', weight: 1 }]
  const undated = await placeRelative(env, tree.id, rose, 'child', { given: 'Abel', middle: null, surname: 'Quillfeather', sex: 'M', birthYear: null, deathYear: null }, evidence, { confidence: 0.8, currentYear: YEAR })
  assert.ok(undated.personId && undated.personId !== elder, 'the survivor is a new person, not the 1880 Abel')
  const clash = await placeRelative(env, tree.id, rose, 'child', { given: 'Dale', middle: null, surname: 'Quillfeather', sex: 'M', birthYear: 1990, deathYear: null }, evidence, { confidence: 0.8, currentYear: YEAR })
  assert.notEqual(clash.personId, oldChild, 'a child born 1990 is not the child born 1972')
  const snapshot = await treeSnapshot(env, tree, null, YEAR)
  assert.ok(snapshot.persons.some(person => person.id === elder && person.birthYear === 1880))
})
