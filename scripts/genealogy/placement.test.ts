import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ensureGenealogyTables } from '../../src/server/genealogy/schema'
import { createPerson, createTree, insertEdge, setRoot } from '../../src/server/genealogy/store'
import { facts, noticeRelation } from '../../src/server/genealogy/research'
import { applyResearch, type PersonResearchDeps } from '../../src/server/genealogy/person-research'
import { resolvePlaceholders } from '../../src/server/genealogy/placement'
import { sanitizeResearch } from '../../src/lib/genealogy/bridge-schema'
import { setGenealogyEnabled } from '../../src/server/genealogy/flag'
import { handleApi } from '../../src/server/api'
import { request, testEnv } from './d1'
import { evidence, person, research } from './fixtures/bridge-family'

const YEAR = 2026
const deps: PersonResearchDeps = { currentYear: YEAR, crawlLimit: 3000 }

async function setup() {
  const { env, cookies } = await testEnv()
  await ensureGenealogyTables(env)
  await setGenealogyEnabled(env, true)
  const tree = await createTree(env, 'u-owner', 'Quillfeather')
  return { env, cookies, tree }
}

type Env = Awaited<ReturnType<typeof setup>>['env']

const clean = (input: unknown) => {
  const checked = sanitizeResearch(input, YEAR)
  assert.ok(checked.ok, 'fixture research passes the contract')
  return checked.research
}

const named = (env: Env, given: string) => env.DB.raw.prepare("SELECT p.id FROM gen_names n JOIN gen_persons p ON p.id = n.person_id WHERE n.given = ? AND n.kind = 'birth'").all(given) as { id: string }[]
const parentsOf = (env: Env, id: string) => (env.DB.raw.prepare("SELECT from_id FROM gen_edges WHERE kind = 'parent_of' AND to_id = ? AND status <> 'rejected'").all(id) as { from_id: string }[]).map(row => row.from_id)
const placeholders = (env: Env, treeId: string) => (env.DB.raw.prepare('SELECT id FROM gen_persons p WHERE tree_id = ? AND NOT EXISTS (SELECT 1 FROM gen_names n WHERE n.person_id = p.id)').all(treeId) as { id: string }[]).map(row => row.id)

const living = (extra: Record<string, unknown>) => person({ birthYear: null, deathYear: null, status: 'living', birthPlace: null, ...extra })
const obituary = evidence('https://www.marrowbyledger.com/obits/1990/cora', { sourceType: 'newspaper', excerpt: 'Cora Quillfeather is survived by her son Abel and grandchildren Bram and Dale Quillfeather.', claim: 'Names Bram as a grandchild' })

test('a grandparent and a sibling of someone with no known parents connect through one unnamed parent', async () => {
  const { env, tree } = await setup()
  const bram = await createPerson(env, tree.id, { sex: 'M', status: 'confirmed', names: [{ kind: 'birth', given: 'Bram', surname: 'Quillfeather' }] }, YEAR)
  await setRoot(env, tree.id, bram)
  const note = await applyResearch(env, deps, (await facts(env, bram))!, clean(research({
    relatives: [
      { ...person({ given: 'Cora', sex: 'F' }), relationship: 'grandparent', evidence: [obituary] },
      { ...living({ given: 'Dale', sex: 'M' }), relationship: 'sibling', evidence: [obituary] },
    ],
  })), 'bridge')
  assert.match(note, /2 relatives checked: 2 added/)
  const [stand] = placeholders(env, tree.id)
  assert.ok(stand, 'one unnamed parent stands in')
  assert.equal(placeholders(env, tree.id).length, 1)
  const [cora] = named(env, 'Cora'), [dale] = named(env, 'Dale')
  assert.deepEqual(parentsOf(env, bram), [stand])
  assert.deepEqual(parentsOf(env, dale.id), [stand], 'the sibling shares the unnamed parent')
  assert.deepEqual(parentsOf(env, stand), [cora.id], 'the grandparent is the unnamed parent\'s parent')
  const queued = env.DB.raw.prepare("SELECT COUNT(*) AS n FROM gen_jobs WHERE person_id = ?").get(stand) as { n: number }
  assert.equal(queued.n, 0, 'nobody researches a person with no name')
})

test('the grandparent\'s own research names the parent, and the unnamed parent becomes that person', async () => {
  const { env, tree } = await setup()
  const bram = await createPerson(env, tree.id, { sex: 'M', status: 'confirmed', names: [{ kind: 'birth', given: 'Bram', surname: 'Quillfeather' }] }, YEAR)
  await setRoot(env, tree.id, bram)
  await applyResearch(env, deps, (await facts(env, bram))!, clean(research({
    relatives: [
      { ...person({ given: 'Cora', sex: 'F' }), relationship: 'grandparent', evidence: [obituary] },
      { ...living({ given: 'Dale', sex: 'M' }), relationship: 'sibling', evidence: [obituary] },
    ],
  })), 'bridge')
  const [cora] = named(env, 'Cora')
  const note = await applyResearch(env, deps, (await facts(env, cora.id))!, clean(research({
    relatives: [
      { ...person({ given: 'Abel', sex: 'M', birthYear: 1950, deathYear: null, status: 'living' }), relationship: 'child', evidence: [obituary] },
      { ...living({ given: 'Bram', sex: 'M' }), relationship: 'grandchild', evidence: [obituary] },
    ],
  })), 'bridge')
  const [abel] = named(env, 'Abel'), [dale] = named(env, 'Dale')
  assert.deepEqual(placeholders(env, tree.id), [], 'no unnamed parent is left')
  assert.deepEqual(parentsOf(env, bram), [abel.id], 'Bram hangs from Abel')
  assert.deepEqual(parentsOf(env, dale.id), [abel.id], 'and so does his sibling')
  assert.deepEqual(parentsOf(env, abel.id), [cora.id])
  assert.equal(named(env, 'Bram').length, 1, 'no second Bram')
  assert.match(note, /1 matched/)
})

test('an unnamed parent that ends up with the same parent and child as a named person is merged into them', async () => {
  const { env, tree } = await setup()
  const cora = await createPerson(env, tree.id, { sex: 'F', birthYear: 1921, deathYear: 1990, status: 'confirmed', names: [{ kind: 'birth', given: 'Cora', surname: 'Quillfeather' }] }, YEAR)
  const abel = await createPerson(env, tree.id, { sex: 'M', birthYear: 1950, status: 'candidate', names: [{ kind: 'birth', given: 'Abel', surname: 'Quillfeather' }] }, YEAR)
  const bram = await createPerson(env, tree.id, { sex: 'M', status: 'confirmed', names: [{ kind: 'birth', given: 'Bram', surname: 'Quillfeather' }] }, YEAR)
  const stand = await createPerson(env, tree.id, { sex: 'U', status: 'candidate', names: [] }, YEAR)
  for (const [from, to] of [[cora, stand], [stand, bram], [cora, abel], [abel, bram]]) await insertEdge(env, tree.id, from, to, 'parent_of', 0.6, 'candidate')
  assert.equal(await resolvePlaceholders(env, tree.id), 1)
  assert.deepEqual(placeholders(env, tree.id), [])
  assert.deepEqual(parentsOf(env, bram), [abel])
})

test('relatives that could sit in more than one place are named in the research log with the reason', async () => {
  const { env, tree, cookies } = await setup()
  const bram = await createPerson(env, tree.id, { sex: 'M', status: 'confirmed', names: [{ kind: 'birth', given: 'Bram', surname: 'Quillfeather' }] }, YEAR)
  const abel = await createPerson(env, tree.id, { sex: 'M', birthYear: 1950, status: 'confirmed', names: [{ kind: 'birth', given: 'Abel', surname: 'Quillfeather' }] }, YEAR)
  const ida = await createPerson(env, tree.id, { sex: 'F', birthYear: 1952, status: 'confirmed', names: [{ kind: 'birth', given: 'Ida', surname: 'Marrow' }] }, YEAR)
  for (const parent of [abel, ida]) await insertEdge(env, tree.id, parent, bram, 'parent_of', 0.9, 'confirmed')
  const note = await applyResearch(env, deps, (await facts(env, bram))!, clean(research({
    relatives: [{ ...living({ given: 'Wren', surname: 'Hollis', sex: 'F' }), relationship: 'half-sibling', evidence: [obituary] }],
  })), 'bridge')
  assert.match(note, /not placed: half-sibling Wren Hollis \(could not tell which parent a half-sibling shares\)/)
  assert.equal(named(env, 'Wren').length, 0)

  env.DB.raw.prepare("INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES ('job_a', ?, ?, 'bridge-person', 'done', 0, 1, ?), ('job_b', ?, ?, 'locgov-obituary', 'failed', 5, 2, 'D1_ERROR: internal detail'), ('job_c', ?, ?, 'web-person', 'queued', 2, 3, 'model unavailable')").run(tree.id, bram, note, tree.id, bram, tree.id, bram)
  const response = await handleApi(request(`/api/genealogy/research-log?tree=${tree.id}&person=${bram}`, { cookie: cookies.owner }), env)
  assert.equal(response.status, 200)
  const { entries } = await response.json() as { entries: { kind: string; status: string; note: string | null }[] }
  assert.equal(entries.find(entry => entry.kind === 'bridge-person')?.note, note)
  assert.equal(entries.find(entry => entry.kind === 'locgov-obituary')?.note, 'failed after 5 tries', 'a raw error is never shown')
  assert.equal(entries.find(entry => entry.kind === 'web-person')?.note, 'retrying (try 3): model unavailable', 'the site\'s own plain reason is shown')
  assert.equal((await handleApi(request(`/api/genealogy/research-log?tree=${tree.id}&person=p_missing`, { cookie: cookies.owner }), env)).status, 404)
  assert.equal((await handleApi(request(`/api/genealogy/research-log?tree=${tree.id}&person=${bram}`, { cookie: cookies.member }), env)).status, 404, 'members get a plain 404')
})

test('a notice\'s own relationship words decide where a survivor goes, and in-laws and cousins are left out', () => {
  const cases: [string | null, string | null | undefined][] = [
    ['son', 'child'], ['daughters', 'child'], ['grandson', 'grandchild'], ['granddaughter', 'grandchild'], ['grandchildren', 'grandchild'],
    ['grandmother', 'grandparent'], ['brother', 'sibling'], ['sisters', 'sibling'], ['half-sister', 'half-sibling'], ['stepson', 'step-child'],
    ['step-father', 'step-parent'], ['wife', 'spouse'], ['father', 'parent'], ['son-in-law', null], ['mother-in-law', null], ['sisters-in-law', null],
    ['great-grandson', null], ['nephew', null], ['special friend', null], [null, undefined], ['companion', undefined],
  ]
  for (const [label, expected] of cases) assert.equal(noticeRelation(label), expected, String(label))
})

test('"Research this person" asks again when earlier WikiTree or PC research found nothing, and leaves useful results alone', async () => {
  const { env, tree, cookies } = await setup()
  const bram = await createPerson(env, tree.id, { sex: 'M', status: 'confirmed', names: [{ kind: 'birth', given: 'Bram', surname: 'Quillfeather' }] }, YEAR)
  const insert = env.DB.raw.prepare("INSERT INTO gen_jobs (id, tree_id, person_id, kind, status, attempts, next_run_at, last_error) VALUES (?, ?, ?, ?, 'done', 0, 1, ?)")
  insert.run('job_1', tree.id, bram, 'bridge-person', '0 relatives checked: 0 added, 0 matched, 0 to review, 0 conflicts, 0 refused')
  insert.run('job_2', tree.id, bram, 'wikitree-person', 'no matching public profile')
  insert.run('job_3', tree.id, bram, 'wikitree-relatives', '3 relatives added')
  insert.run('job_4', tree.id, bram, 'locgov-obituary', '0 newspaper pages')
  const response = await handleApi(request('/api/genealogy/action', { cookie: cookies.owner, origin: 'https://thelibrary.test', body: { action: 'research', treeId: tree.id, personId: bram } }), env)
  assert.equal(response.status, 200, await response.clone().text())
  const status = (id: string) => (env.DB.raw.prepare('SELECT status FROM gen_jobs WHERE id = ?').get(id) as { status: string }).status
  assert.equal(status('job_1'), 'queued', 'empty PC research runs again')
  assert.equal(status('job_2'), 'queued', 'a missing WikiTree profile is looked up again')
  assert.equal(status('job_3'), 'done', 'research that found people is kept')
  assert.equal(status('job_4'), 'done', 'kinds outside the retry list are kept')
  assert.match((await response.json() as { message: string }).message, /Queued/)
})
