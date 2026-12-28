import assert from 'node:assert/strict'
import { gunzipSync, gzipSync } from 'node:zlib'
import test from 'node:test'
import { handleApi } from '../../src/server/api'
import { connectCode } from '../../src/server/routes/squad-studio'
import { isSquadStudio, serveSquadStudio } from '../../src/server/squad-studio'
import { request, testEnv } from '../genealogy/d1'

const API = '/api/squad-studio', KEY = 'k'.repeat(64)
const bytes = (text: string) => new Uint8Array(new TextEncoder().encode(text))

async function studio() {
  const made = await testEnv(), page = '<!doctype html><title>Studio</title>'
  made.env.FILES.store.set('squad-studio/manifest', bytes(JSON.stringify({ version: 1, builtAt: '', files: {
    'index.html': { sha: 'aa', type: 'text/html; charset=utf-8', size: page.length, gzip: true },
    'assets/characters/hd/Ell Walk.glb': { sha: 'bb', type: 'model/gltf-binary', size: 3 },
  } })))
  made.env.FILES.store.set('squad-studio/file/aa', new Uint8Array(gzipSync(page)))
  made.env.FILES.store.set('squad-studio/file/bb', bytes('glb'))
  return { ...made, page }
}

const sync = (env: Parameters<typeof handleApi>[1], body: object, key = KEY) => handleApi(new Request(`https://thelibrary.test${API}/sync`, { method: 'POST', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: JSON.stringify({ host: 'PC', listening: true, through: 0, replies: [], ...body }) }), env)

test('only the owner can open the studio or any of its files', async () => {
  const { env, cookies, page } = await studio()
  for (const path of ['/squad-studio', '/squad-studio/', '/squad-studio/index.html', '/squad-studio/assets/characters/hd/Ell%20Walk.glb']) {
    assert.ok(isSquadStudio(path))
    assert.equal((await serveSquadStudio(request(path, { cookie: cookies.member }), env)).status, 404)
    assert.equal((await serveSquadStudio(request(path, { cookie: cookies.admin }), env)).status, 404)
    const out = await serveSquadStudio(request(path), env)
    assert.ok(out.status === 302 || out.status === 401)
    assert.equal(await out.text() === page, false)
  }
  assert.equal((await serveSquadStudio(request('/squad-studio/'), env)).headers.get('location'), '/#admin/squad-studio')
  assert.equal(isSquadStudio('/squad-studios'), false)
})

test('the owner gets the page, files with spaces, and quick answers for files already on the device', async () => {
  const { env, cookies, page } = await studio(), cookie = cookies.owner
  assert.equal((await serveSquadStudio(request('/squad-studio', { cookie }), env)).headers.get('location'), '/squad-studio/')
  const home = await serveSquadStudio(request('/squad-studio/', { cookie }), env)
  assert.equal(home.status, 200)
  assert.equal(home.headers.get('content-encoding'), 'gzip')
  assert.match(home.headers.get('cache-control') ?? '', /private/)
  assert.equal(gunzipSync(new Uint8Array(await home.arrayBuffer())).toString(), page)
  assert.equal(await (await serveSquadStudio(request('/squad-studio/assets/characters/hd/Ell%20Walk.glb', { cookie }), env)).text(), 'glb')
  const again = request('/squad-studio/', { cookie })
  again.headers.set('if-none-match', 'W/"aa"')
  assert.equal((await serveSquadStudio(again, env)).status, 304)
  for (const path of ['/squad-studio/nothing.js', '/squad-studio/constructor', '/squad-studio/..%2Fmanifest', '/squad-studio/%E0%A4%A']) assert.equal((await serveSquadStudio(request(path, { cookie }), env)).status, 404)
})

test('a message goes to the connected PC once, and its answer and scene come back', async () => {
  const { env, cookies } = await testEnv(), owner = { cookie: cookies.owner, origin: 'https://thelibrary.test' }
  assert.equal((await handleApi(request(API, { ...owner, body: { action: 'send', text: 'Evvy flies a kite' } }), env)).status, 200)
  assert.equal((await sync(env, {})).status, 401, 'a PC that was not allowed gets nothing')

  const code = await connectCode(KEY)
  assert.match(code, /^[A-Z2-7]{16}$/)
  assert.equal((await handleApi(request(API, { ...owner, body: { action: 'connect', code: 'not a code' } }), env)).status, 400)
  assert.equal((await handleApi(request(API, { ...owner, body: { action: 'connect', code: ` ${code.toLowerCase().replace(/(.{4})(?=.)/g, '$1-')} ` } }), env)).status, 200)
  assert.equal((await sync(env, {}, 'x'.repeat(64))).status, 401)

  const first = await (await sync(env, {})).json() as { messages: { id: number; text: string }[] }
  assert.deepEqual(first.messages.map(message => message.text), ['Evvy flies a kite'])
  const id = first.messages[0].id
  let seen = await (await handleApi(request(API, { cookie: cookies.owner }), env)).json() as { pc: { online: boolean; listening: boolean }; messages: { id: number; from: string; text: string; scene: boolean; delivered: boolean }[] }
  assert.equal(seen.messages[0].delivered, false, 'not delivered until the PC says so')
  assert.deepEqual([seen.pc.online, seen.pc.listening], [true, true])

  const reply = { key: 'r1', text: 'Here is your kite scene.', scene: { format: 'silly-squad-episode/1', title: 'Kite' } }
  for (let time = 0; time < 2; time++) assert.deepEqual((await (await sync(env, { through: id, replies: [reply] })).json() as { messages: unknown[] }).messages, [])
  seen = await (await handleApi(request(API, { cookie: cookies.owner }), env)).json() as typeof seen
  assert.deepEqual(seen.messages.map(message => [message.from, message.scene, message.delivered]), [['you', false, true], ['claude', true, true]], 'an answer sent twice shows once')
  assert.deepEqual(await (await handleApi(request(`${API}?scene=${seen.messages[1].id}`, { cookie: cookies.owner }), env)).json(), reply.scene)
  assert.equal(((await (await handleApi(request(`${API}?after=${seen.messages[1].id}`, { cookie: cookies.owner }), env)).json()) as typeof seen).messages.length, 0)

  await handleApi(request(API, { ...owner, body: { action: 'disconnect' } }), env)
  assert.equal((await sync(env, {})).status, 401)
})

test('nobody but the owner can read, write or connect, also not from another site', async () => {
  const { env, cookies } = await testEnv(), body = { action: 'send', text: 'hello' }
  assert.equal((await handleApi(request(API), env)).status, 401)
  for (const cookie of [cookies.admin, cookies.member]) for (const extra of [{}, { body }, { body: { action: 'connect', code: 'A'.repeat(16) } }]) assert.equal((await handleApi(request(API, { cookie, ...extra }), env)).status, 403)
  assert.equal((await handleApi(request(API, { cookie: cookies.owner, origin: 'https://elsewhere.test', body }), env)).status, 403)
  assert.equal((await handleApi(request(API, { cookie: cookies.owner, body: { action: 'send', text: '   ' } }), env)).status, 400)
})

test('the owner names clips, and only the owner', async () => {
  const { env, cookies } = await testEnv(), cookie = cookies.owner
  const name = (file: string, value: string, as = cookie) => handleApi(request(API, { cookie: as, body: { action: 'name-clip', file, name: value } }), env)
  const names = async () => (await (await handleApi(request(`${API}?clips`, { cookie }), env)).json() as { names: Record<string, string> }).names
  assert.deepEqual(await names(), {})
  assert.equal((await name('baseball.mp4', '  Play   ball!  ')).status, 200)
  assert.equal((await name('tag-game.mp4', 'Tag <b>')).status, 200)
  assert.deepEqual(await names(), { 'baseball.mp4': 'Play ball!', 'tag-game.mp4': 'Tag <b>' })
  assert.equal((await name('baseball.mp4', '')).status, 200)
  assert.deepEqual(await names(), { 'tag-game.mp4': 'Tag <b>' }, 'an empty name brings back the first one')
  for (const [file, value] of [['../manifest', 'x'], ['a/b.mp4', 'x'], ['list.json', 'x'], ['baseball.mp4', 'x'.repeat(81)]]) assert.equal((await name(file, value)).status, 400)
  for (const as of [cookies.admin, cookies.member]) {
    assert.equal((await name('baseball.mp4', 'mine', as)).status, 403)
    assert.equal((await handleApi(request(`${API}?clips`, { cookie: as }), env)).status, 403)
  }
  assert.equal((await handleApi(request(API, { cookie, origin: 'https://elsewhere.test', body: { action: 'name-clip', file: 'baseball.mp4', name: 'x' } }), env)).status, 403)
  assert.deepEqual(await names(), { 'tag-game.mp4': 'Tag <b>' })
})

test('messages wait for a sleeping PC, but not without end', async () => {
  const { env, cookies } = await testEnv()
  const send = () => handleApi(request(API, { cookie: cookies.owner, body: { action: 'send', text: 'hi' } }), env)
  for (let index = 0; index < 20; index++) assert.equal((await send()).status, 200)
  assert.equal((await send()).status, 429)
})
