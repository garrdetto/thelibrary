import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { handleApi } from '../../src/server/api'
import { setGenealogyEnabled, genealogyEnabled, GENEALOGY_FLAG_KEY } from '../../src/server/genealogy/flag'
import { GEN_JOBS_WAITING_REBUILD, GENEALOGY_BRIDGE_SCHEMA, GENEALOGY_SCHEMA } from '../../src/server/genealogy/schema'
import { request, testEnv } from './d1'

const paths = ['/api/genealogy', '/api/genealogy/access', '/api/genealogy/trees', '/api/genealogy/tree?id=tree_abc', '/api/genealogy/anything/else']

async function unknownRoute(env: Awaited<ReturnType<typeof testEnv>>['env']) {
  const response = await handleApi(request('/api/definitely-not-a-route'), env)
  return { status: response.status, body: await response.text() }
}

test('flag is off when the key is missing, and only "1" turns it on', async () => {
  const { env } = await testEnv()
  assert.equal(await genealogyEnabled(env), false)
  env.DB.raw.exec('CREATE TABLE IF NOT EXISTS library_settings (key TEXT PRIMARY KEY NOT NULL, value TEXT NOT NULL, updated_at INTEGER NOT NULL)')
  env.DB.raw.prepare('INSERT INTO library_settings (key, value, updated_at) VALUES (?, ?, 0)').run(GENEALOGY_FLAG_KEY, 'true')
  assert.equal(await genealogyEnabled(env), false)
  await setGenealogyEnabled(env, true)
  assert.equal(await genealogyEnabled(env), true)
  await setGenealogyEnabled(env, false)
  assert.equal(await genealogyEnabled(env), false)
})

test('flag off: every genealogy path is a plain 404 identical to an unknown route, for admin and non-admin', async () => {
  const { env, cookies } = await testEnv()
  const expected = await unknownRoute(env)
  assert.equal(expected.status, 404)
  for (const cookie of [cookies.owner, cookies.admin, cookies.member, undefined]) {
    for (const path of paths) {
      const response = await handleApi(request(path, { cookie }), env)
      assert.equal(response.status, 404, `${path} with ${cookie ?? 'no session'}`)
      assert.equal(await response.text(), expected.body)
    }
    const post = await handleApi(request('/api/genealogy/action', { cookie, body: { action: 'create-tree', name: 'x' } }), env)
    assert.equal(post.status, 404)
    assert.equal(await post.text(), expected.body)
  }
})

test('flag on: non-admins get the same 404 and admins get 200', async () => {
  const { env, cookies } = await testEnv()
  await setGenealogyEnabled(env, true)
  const expected = await unknownRoute(env)
  for (const cookie of [cookies.member, undefined]) {
    const response = await handleApi(request('/api/genealogy/access', { cookie }), env)
    assert.equal(response.status, 404)
    assert.equal(await response.text(), expected.body)
  }
  for (const cookie of [cookies.owner, cookies.admin]) {
    const response = await handleApi(request('/api/genealogy/access', { cookie }), env)
    assert.equal(response.status, 200)
    const trees = await handleApi(request('/api/genealogy/trees', { cookie }), env)
    assert.equal(trees.status, 200)
  }
})

test('the switch endpoint answers only the owner while off, and only the owner can change it', async () => {
  const { env, cookies } = await testEnv()
  assert.equal((await handleApi(request('/api/genealogy-flag', { cookie: cookies.admin }), env)).status, 404)
  assert.equal((await handleApi(request('/api/genealogy-flag', { cookie: cookies.member }), env)).status, 404)
  assert.equal((await handleApi(request('/api/genealogy-flag', { cookie: cookies.owner }), env)).status, 200)
  assert.equal((await handleApi(request('/api/genealogy-flag', { cookie: cookies.admin, body: { enabled: true } }), env)).status, 404)
  assert.equal(await genealogyEnabled(env), false)
  assert.equal((await handleApi(request('/api/genealogy-flag', { cookie: cookies.owner, body: { enabled: true }, origin: 'https://evil.test' }), env)).status, 403)
  assert.equal((await handleApi(request('/api/genealogy-flag', { cookie: cookies.owner, body: { enabled: true } }), env)).status, 200)
  assert.equal(await genealogyEnabled(env), true)
  const adminView = await handleApi(request('/api/genealogy-flag', { cookie: cookies.admin }), env)
  assert.deepEqual(await adminView.json(), { enabled: true, owner: false })
})

test('non-GET genealogy requests from another origin are refused', async () => {
  const { env, cookies } = await testEnv()
  await setGenealogyEnabled(env, true)
  const response = await handleApi(request('/api/genealogy/action', { cookie: cookies.owner, body: { action: 'create-tree', name: 'x' }, origin: 'https://evil.test' }), env)
  assert.equal(response.status, 403)
})

test('first-use schema matches the migration', () => {
  const lines = (file: string, prefix: string) => readFileSync(new URL(`../../migrations/${file}`, import.meta.url), 'utf8').split(/\r?\n/).filter(line => line.startsWith(prefix)).map(line => line.replace(/;$/, ''))
  const created = lines('0059_genealogy.sql', 'CREATE').filter(line => !line.includes('TRIGGER IF NOT EXISTS gen_living_'))
  assert.deepEqual(GENEALOGY_SCHEMA.filter(line => line.startsWith('CREATE')), created)
  assert.deepEqual(GENEALOGY_SCHEMA.filter(line => line.startsWith('DROP')), lines('0062_genealogy_living.sql', 'DROP'))
})

test('bridge schema and the gen_jobs rebuild match migration 0063', () => {
  const statements = readFileSync(new URL('../../migrations/0063_genealogy_bridge.sql', import.meta.url), 'utf8').split(/\r?\n/).map(line => line.trim().replace(/;$/, '')).filter(Boolean)
  assert.equal(statements[0], 'ALTER TABLE pc_image_jobs ADD COLUMN research TEXT')
  assert.deepEqual(statements.slice(1), [...GENEALOGY_BRIDGE_SCHEMA, ...GEN_JOBS_WAITING_REBUILD])
})
