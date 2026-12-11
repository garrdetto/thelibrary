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

test('rule 2: living people are researched like everyone else', async () => {
  const { env, tree } = await seeded()
  const living = await createPerson(env, tree.id, { sex: 'F', birthYear: 1960, names: [{ kind: 'birth', given: 'Ann', surname: 'Stoegbauer' }] }, YEAR)
  const unknown = await createPerson(env, tree.id, { sex: 'M', birthYear: null, names: [{ kind: 'birth', given: 'Joe', surname: 'Stoegbauer' }] }, YEAR)
  const deceased = await createPerson(env, tree.id, { sex: 'M', birthYear: 1880, deathYear: 1950, names: [{ kind: 'birth', given: 'Johann', surname: 'Stoegbauer' }] }, YEAR)
  for (const id of [living, unknown, deceased]) assert.ok(await enqueueResearch(env, tree.id, id, undefined, Date.now(), YEAR) > 0)
  const rows = env.DB.raw.prepare('SELECT DISTINCT person_id FROM gen_jobs ORDER BY person_id').all() as { person_id: string }[]
  assert.deepEqual(rows.map(row => row.person_id), [living, unknown, deceased].sort())
})

test('rule 3: records about living people are kept at city level, with no residence, full birth date or contact detail', async () => {
  const placeholder = toLivingPlaceholder({ given: 'Mary', middle: 'A', surname: 'Smith', sex: 'F', relationship: 'daughter', sourceId: 'src_1', city: 'Madison', photoUrl: 'https://x/y.jpg' })
  assert.deepEqual(Object.keys(placeholder).sort(), ['given', 'middle', 'relationship', 'sex', 'sourceId', 'surname'])
  const { env, tree } = await seeded()
  const living = await createPerson(env, tree.id, { sex: 'F', birthYear: 1970, names: [{ kind: 'birth', given: 'Mary', surname: 'Smith' }] }, YEAR)
  const source = await addSource(env, { provider: 'locgov', externalId: 'obit-1', title: 'Obituary' })
  assert.equal(await addEvent(env, tree.id, living, { kind: 'residence', year: 1999, place: { city: 'Madison', state: 'Wisconsin' }, detail: 'teacher', sourceId: source }, YEAR), null)
  assert.ok(await addEvent(env, tree.id, living, { kind: 'birth', year: 1970, dateText: '12 March 1970', place: { city: '12 Elm Street', state: 'Wisconsin' }, detail: 'call 608-555-0142', sourceId: source }, YEAR))
  const place = env.DB.raw.prepare('SELECT city, state FROM gen_places').get() as { city: string | null; state: string | null }
  assert.deepEqual({ ...place }, { city: null, state: 'Wisconsin' })
  const snapshot = await treeSnapshot(env, await requireTree(env, 'u-owner', tree.id))
  const events = snapshot.events.filter(event => event.personId === living)
  assert.deepEqual(events.map(event => event.kind), ['birth'])
  assert.equal(events[0].dateText, null)
  assert.ok(!JSON.stringify(snapshot).includes('555-0142'))
})

test('rule 3b: someone who turns out to be living loses residences and full birth dates already stored', async () => {
  const { env, tree } = await seeded()
  const person = await createPerson(env, tree.id, { sex: 'M', birthYear: 1880, deathYear: 1950, names: [{ kind: 'birth', given: 'Carl', surname: 'Smith' }] }, YEAR)
  await addEvent(env, tree.id, person, { kind: 'residence', year: 1900, place: { city: 'Madison', state: 'Wisconsin' } }, YEAR)
  await addEvent(env, tree.id, person, { kind: 'birth', year: 1880, dateText: '2 May 1880' }, YEAR)
  env.DB.raw.prepare('UPDATE gen_persons SET birth_year = 1970, death_year = NULL WHERE id = ?').run(person)
  env.DB.raw.prepare("DELETE FROM gen_events WHERE person_id = ? AND kind = 'death'").run(person)
  await refreshLiving(env, person, YEAR)
  const rows = env.DB.raw.prepare('SELECT kind, date_text FROM gen_events WHERE person_id = ?').all(person) as { kind: string; date_text: string | null }[]
  assert.deepEqual(rows.map(row => ({ ...row })), [{ kind: 'birth', date_text: null }])
})

test('rule 4: living people get summaries but never pictures', async () => {
  const { env, cookies, tree } = await seeded()
  await setGenealogyEnabled(env, true)
  const living = await createPerson(env, tree.id, { sex: 'M', birthYear: 1955, names: [{ kind: 'birth', given: 'Tom', surname: 'Smith' }] }, YEAR)
  await setKnownFor(env, living, 'Taught school in Madison.')
  await refreshLiving(env, living, YEAR)
  env.DB.raw.prepare('UPDATE gen_persons SET photo_key = ? WHERE id = ?').run('genealogy-photo/x', living)
  const snapshot = await treeSnapshot(env, await requireTree(env, 'u-owner', tree.id))
  const person = snapshot.persons.find(item => item.id === living)!
  assert.equal(person.knownFor, 'Taught school in Madison.')
  assert.equal(person.photoKey, null)
  const png = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0, 0, 0])
  const upload = await handleApi(new Request(`https://thelibrary.test/api/genealogy/photo?tree=${tree.id}&person=${living}`, { method: 'POST', body: png, headers: { cookie: cookies.owner, 'content-type': 'image/png', origin: 'https://thelibrary.test' } }), env)
  assert.equal(upload.status, 409)
  const view = await handleApi(new Request(`https://thelibrary.test/api/genealogy/photo?tree=${tree.id}&person=${living}`, { headers: { cookie: cookies.owner } }), env)
  assert.equal(view.status, 404)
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
