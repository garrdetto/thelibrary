import { test } from 'node:test'
import assert from 'node:assert/strict'
import { handleApi } from '../../src/server/api'
import { setGenealogyEnabled } from '../../src/server/genealogy/flag'
import { request, testEnv } from './d1'
import type { TreeSnapshot } from '../../src/lib/genealogy/types'

async function setup() {
  const { env, cookies } = await testEnv()
  await setGenealogyEnabled(env, true)
  const post = async (body: Record<string, unknown>) => {
    const response = await handleApi(request('/api/genealogy/action', { cookie: cookies.owner, body }), env)
    return { status: response.status, body: await response.json() as { snapshot: TreeSnapshot; personId?: string; tree?: { id: string }; warnings?: string[]; message?: string; error?: string } }
  }
  const created = await post({ action: 'create-tree', name: 'Merge test' })
  const treeId = created.body.tree!.id
  const person = async (given: string, surname: string, sex: 'M' | 'F', birthYear: number | null, deathYear: number | null = null) =>
    (await post({ action: 'add-person', treeId, person: { sex, birthYear, deathYear, names: [{ kind: 'birth', given, surname }] } })).body.personId!
  return { env, post, treeId, person }
}

test('scanning merges a clear duplicate with two independent sources and queues a weaker one', async () => {
  const { post, treeId, person, env } = await setup()
  const dad = await person('Michael', 'Stoegbauer', 'M', 1840, 1910)
  const a = await person('Johann', 'Stögbauer', 'M', 1872, 1950)
  const b = await person('Johann', 'Stoegbauer', 'M', 1872, 1950)
  await post({ action: 'add-relationship', treeId, kind: 'parent', personId: dad, otherId: a })
  await post({ action: 'add-relationship', treeId, kind: 'parent', personId: dad, otherId: b })
  const place = { city: 'Beaver Dam', county: 'Dodge', state: 'Wisconsin', country: 'USA' }
  await post({ action: 'add-event', treeId, personId: a, kind: 'birth', year: 1872, place, source: { title: 'Baptism register' } })
  await post({ action: 'add-event', treeId, personId: b, kind: 'birth', year: 1872, place, source: { title: '1880 census' } })
  const c = await person('J', 'Steckbauer', 'M', 1873, null)
  const scan = await post({ action: 'scan-duplicates', treeId })
  assert.equal(scan.status, 200)
  const ids = scan.body.snapshot.persons.map(item => item.id)
  assert.equal(ids.includes(a) !== ids.includes(b), true, 'one of the duplicates was merged away')
  const kept = ids.includes(a) ? a : b
  assert.equal(scan.body.snapshot.events.filter(event => event.personId === kept).length, 2)
  assert.equal(scan.body.snapshot.edges.filter(edge => edge.kind === 'parent_of' && edge.toId === kept).length, 1)
  assert.ok(scan.body.snapshot.matches.some(match => [match.personA, match.personB].includes(c)))
  const match = scan.body.snapshot.matches.find(item => [item.personA, item.personB].includes(c))!
  const rejected = await post({ action: 'resolve-match', treeId, matchId: match.id, status: 'rejected' })
  assert.equal(rejected.body.snapshot.matches.length, 0)
  assert.equal((env.DB.raw.prepare('SELECT COUNT(*) AS n FROM gen_persons').get() as { n: number }).n, 3)
})

test('links that break a hard rule are refused, soft flags come back as warnings', async () => {
  const { post, treeId, person } = await setup()
  const grandpa = await person('Old', 'Smith', 'M', 1820, 1890)
  const dad = await person('Mid', 'Smith', 'M', 1850, 1920)
  const kid = await person('Young', 'Smith', 'F', 1880, 1950)
  assert.equal((await post({ action: 'add-relationship', treeId, kind: 'parent', personId: grandpa, otherId: dad })).status, 200)
  assert.equal((await post({ action: 'add-relationship', treeId, kind: 'parent', personId: dad, otherId: kid })).status, 200)
  const cycle = await post({ action: 'add-relationship', treeId, kind: 'parent', personId: kid, otherId: grandpa })
  assert.equal(cycle.status, 400)
  const backwards = await post({ action: 'add-relationship', treeId, kind: 'child', personId: grandpa, otherId: kid })
  assert.equal(backwards.status, 400)
  assert.match(backwards.body.error ?? '', /breaks a rule/)
  const youngMom = await post({ action: 'add-person', treeId, person: { sex: 'F', birthYear: 1872, names: [{ kind: 'birth', given: 'Too', surname: 'Young' }] }, relation: { kind: 'parent', personId: kid } })
  assert.equal(youngMom.status, 400)
  const after = await post({ action: 'scan-duplicates', treeId })
  assert.equal(after.body.snapshot.persons.length, 3, 'the refused new person was not kept')
  const oldWife = await person('Much', 'Younger', 'F', 1880, 1960)
  const flagged = await post({ action: 'add-relationship', treeId, kind: 'spouse', personId: grandpa, otherId: oldWife })
  assert.equal(flagged.status, 200)
  assert.deepEqual(flagged.body.warnings, ['spouses more than 25 years apart in age'])
})
