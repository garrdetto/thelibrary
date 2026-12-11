import { test } from 'node:test'
import assert from 'node:assert/strict'
import { cityLevelPlace, isLiving, looksLikeStreetAddress, toLivingPlaceholder } from '../../src/lib/genealogy/living'
import { addEvent, addSource, createPerson, createTree, refreshLiving, setKnownFor, treeSnapshot, requireTree } from '../../src/server/genealogy/store'
import { ensureGenealogyTables } from '../../src/server/genealogy/schema'
import { enqueueResearch } from '../../src/server/genealogy/jobs'
import { handleApi } from '../../src/server/api'
import { setGenealogyEnabled } from '../../src/server/genealogy/flag'
import { request, testEnv } from './d1'

const YEAR = 2026

async function seeded() {
  const { env, cookies } = await testEnv()
  await ensureGenealogyTables(env)
  const tree = await createTree(env, 'u-owner', 'Test')
  return { env, cookies, tree }
}

test('rule 1: living means no death record and a birth year unknown or within 100 years', () => {
  assert.equal(isLiving({ birthYear: null }, [], YEAR), true)
  assert.equal(isLiving({ birthYear: 1950 }, [], YEAR), true)
  assert.equal(isLiving({ birthYear: 1927 }, [], YEAR), true)
  assert.equal(isLiving({ birthYear: 1926 }, [], YEAR), false)
  assert.equal(isLiving({ birthYear: 1880 }, [], YEAR), false)
  assert.equal(isLiving({ birthYear: 1990, deathYear: 2010 }, [], YEAR), false)
  assert.equal(isLiving({ birthYear: 1990 }, [{ kind: 'death', year: null }], YEAR), false)
  assert.equal(isLiving({ birthYear: null }, [{ kind: 'burial', year: 1999 }], YEAR), true)
})

test('rule 2: no research job is ever created for a living person', async () => {
  const { env, tree } = await seeded()
  const living = await createPerson(env, tree.id, { sex: 'F', birthYear: 1960, names: [{ kind: 'birth', given: 'Ann', surname: 'Stoegbauer' }] }, YEAR)
  const unknown = await createPerson(env, tree.id, { sex: 'M', birthYear: null, names: [{ kind: 'birth', given: 'Joe', surname: 'Stoegbauer' }] }, YEAR)
  const deceased = await createPerson(env, tree.id, { sex: 'M', birthYear: 1880, deathYear: 1950, names: [{ kind: 'birth', given: 'Johann', surname: 'Stoegbauer' }] }, YEAR)
  assert.equal(await enqueueResearch(env, tree.id, living, undefined, Date.now(), YEAR), 0)
  assert.equal(await enqueueResearch(env, tree.id, unknown, undefined, Date.now(), YEAR), 0)
  assert.ok(await enqueueResearch(env, tree.id, deceased, undefined, Date.now(), YEAR) > 0)
  const rows = env.DB.raw.prepare('SELECT DISTINCT person_id FROM gen_jobs').all() as { person_id: string }[]
  assert.deepEqual(rows.map(row => row.person_id), [deceased])
})

test('rule 3: living people keep only names, sex, relationship and source', async () => {
  const placeholder = toLivingPlaceholder({ given: 'Mary', middle: 'A', surname: 'Smith', sex: 'F', relationship: 'daughter', sourceId: 'src_1', city: 'Madison', birthYear: 1970, occupation: 'teacher', photoUrl: 'https://x/y.jpg', organizations: ['club'] })
  assert.deepEqual(Object.keys(placeholder).sort(), ['given', 'middle', 'relationship', 'sex', 'sourceId', 'surname'])
  const { env, tree } = await seeded()
  const living = await createPerson(env, tree.id, { sex: 'F', birthYear: 1970, names: [{ kind: 'birth', given: 'Mary', surname: 'Smith' }] }, YEAR)
  const source = await addSource(env, { provider: 'locgov', externalId: 'obit-1', title: 'Obituary' })
  const stored = await addEvent(env, tree.id, living, { kind: 'residence', year: 1999, place: { city: 'Madison', state: 'Wisconsin' }, detail: 'teacher', sourceId: source }, YEAR)
  assert.equal(stored, null)
  assert.equal((env.DB.raw.prepare('SELECT COUNT(*) AS n FROM gen_events').get() as { n: number }).n, 0)
  assert.throws(() => env.DB.raw.prepare('INSERT INTO gen_events (id, person_id, kind, year, source_id) VALUES (?, ?, ?, ?, ?)').run('ev_x', living, 'residence', 1999, source), /living person/)
  const userSource = await addSource(env, { provider: 'user', title: 'Family knowledge' })
  assert.ok(await addEvent(env, tree.id, living, { kind: 'birth', year: 1970, sourceId: userSource }, YEAR))
})

test('rule 4: known_for is null while living, in code and in the database', async () => {
  const { env, tree } = await seeded()
  const living = await createPerson(env, tree.id, { sex: 'M', birthYear: 1955, names: [{ kind: 'birth', given: 'Tom', surname: 'Smith' }] }, YEAR)
  const deceased = await createPerson(env, tree.id, { sex: 'M', birthYear: 1850, deathYear: 1920, names: [{ kind: 'birth', given: 'Old', surname: 'Smith' }] }, YEAR)
  await assert.rejects(setKnownFor(env, living, 'Something'), /Living people/)
  assert.throws(() => env.DB.raw.prepare('UPDATE gen_persons SET known_for = ? WHERE id = ?').run('Leak', living), /living person/)
  assert.throws(() => env.DB.raw.prepare('INSERT INTO gen_persons (id, tree_id, sex, living, status, known_for, created_at, updated_at) VALUES (?, ?, ?, 1, ?, ?, 0, 0)').run('p_leak', tree.id, 'M', 'confirmed', 'Leak'), /living person/)
  await setKnownFor(env, deceased, 'Farmed in Dodge County.')
  env.DB.raw.prepare('UPDATE gen_persons SET death_year = NULL, birth_year = 1990 WHERE id = ?').run(deceased)
  assert.throws(() => env.DB.raw.prepare('UPDATE gen_persons SET living = 1 WHERE id = ?').run(deceased), /living person/)
  await refreshLiving(env, deceased, YEAR)
  const row = env.DB.raw.prepare('SELECT living, known_for FROM gen_persons WHERE id = ?').get(deceased) as { living: number; known_for: string | null }
  assert.deepEqual({ ...row }, { living: 1, known_for: null })
  const snapshot = await treeSnapshot(env, await requireTree(env, 'u-owner', tree.id))
  assert.ok(snapshot.persons.filter(person => person.living).every(person => person.knownFor === null))
})

test('rule 7: places are city level only; street addresses are refused or dropped', async () => {
  for (const value of ['123 Main St', '45 Oak Avenue', 'PO Box 12', '53703', 'Apt 4']) assert.equal(looksLikeStreetAddress(value), true, value)
  for (const value of ['Madison', 'Dodge', 'Wisconsin', 'St. Louis', 'Fond du Lac', 'Germany']) assert.equal(looksLikeStreetAddress(value), false, value)
  assert.deepEqual(cityLevelPlace({ city: '12 Elm Street', county: 'Dodge', state: 'Wisconsin', country: 'USA', street: '12 Elm Street', zip: '53703' }), { city: null, county: 'Dodge', state: 'Wisconsin', country: 'USA' })
  const { env, cookies, tree } = await seeded()
  await setGenealogyEnabled(env, true)
  const person = await createPerson(env, tree.id, { sex: 'M', birthYear: 1850, deathYear: 1920, names: [{ kind: 'birth', given: 'Old', surname: 'Smith' }] }, YEAR)
  const refused = await handleApi(request('/api/genealogy/action', { cookie: cookies.owner, body: { action: 'add-event', treeId: tree.id, personId: person, kind: 'residence', year: 1900, place: { city: '12 Elm Street' } } }), env)
  assert.equal(refused.status, 400)
  const accepted = await handleApi(request('/api/genealogy/action', { cookie: cookies.owner, body: { action: 'add-event', treeId: tree.id, personId: person, kind: 'residence', year: 1900, place: { city: 'Beaver Dam', county: 'Dodge', state: 'Wisconsin', country: 'USA', street: '12 Elm' } } }), env)
  assert.equal(accepted.status, 200)
  const columns = (env.DB.raw.prepare('PRAGMA table_info(gen_places)').all() as { name: string }[]).map(column => column.name)
  assert.deepEqual(columns, ['id', 'city', 'county', 'state', 'country', 'lat', 'lon', 'geonames_id'])
})

test('trees belong to their owner', async () => {
  const { env, cookies, tree } = await seeded()
  await setGenealogyEnabled(env, true)
  const other = await handleApi(request(`/api/genealogy/tree?id=${tree.id}`, { cookie: cookies.admin }), env)
  assert.equal(other.status, 404)
  const own = await handleApi(request(`/api/genealogy/tree?id=${tree.id}`, { cookie: cookies.owner }), env)
  assert.equal(own.status, 200)
})
