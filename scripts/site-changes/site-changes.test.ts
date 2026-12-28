import assert from 'node:assert/strict'
import test from 'node:test'
import { handleApi } from '../../src/server/api'
import { connectCode } from '../../src/server/routes/squad-studio'
import { siteChangeRun } from '../../src/server/site-change-token'
import { request, testEnv } from '../genealogy/d1'

const API = '/api/site-changes', KEY = 'k'.repeat(64), SITE = 'https://thelibrary.test'
type Env = Parameters<typeof handleApi>[1]
type Message = { id: string; threadId: string; status: string; runner: string; account: string; reply: string | null; progress: string | null }

const asPc = (env: Env, path: string, body?: object, key = KEY) => handleApi(new Request(`${SITE}${path}`, { method: body ? 'POST' : 'GET', headers: { authorization: `Bearer ${key}`, 'content-type': 'application/json' }, body: body ? JSON.stringify(body) : undefined }), env)
const sync = (env: Env, body: object = {}, key = KEY) => asPc(env, `${API}/sync`, { host: 'PC', signedIn: true, job: null, ...body }, key)
const post = (env: Env, cookie: string, body: object) => handleApi(request(API, { cookie, origin: SITE, body }), env)
const next = async (env: Env, body: object = {}) => await (await sync(env, body)).json() as { job: string | null; stop: boolean }

async function connected() {
  const made = await testEnv()
  made.env.SITE_CHANGES_SECRET = 'site-secret'
  assert.equal((await post(made.env, made.cookies.owner, { action: 'connect-pc', code: await connectCode(KEY) })).status, 200)
  await sync(made.env)
  const send = async (text = 'Make it blue', cookie = made.cookies.owner) => (await (await post(made.env, cookie, { action: 'send', text, autoMerge: true, runner: 'laptop', account: 'second' })).json()) as { message: Message; notice: string | null }
  const read = async (message: Message) => ((await (await handleApi(request(`${API}?thread=${message.threadId}`, { cookie: made.cookies.owner }), made.env)).json()) as { messages: Message[] }).messages.find(item => item.id === message.id)!
  return { ...made, send, read }
}

test('only the owner can connect a PC, with the code that PC shows', async () => {
  const { env, cookies } = await testEnv(), code = await connectCode(KEY)
  assert.equal((await sync(env)).status, 401)
  for (const cookie of [cookies.admin, cookies.member]) assert.equal((await post(env, cookie, { action: 'connect-pc', code })).status, 403)
  assert.equal((await post(env, cookies.owner, { action: 'connect-pc', code: 'nope' })).status, 400)
  assert.equal((await post(env, cookies.owner, { action: 'connect-pc', code: code.toLowerCase().replace(/(.{4})(?=.)/g, '$1-') })).status, 200)
  assert.equal((await sync(env, {}, 'x'.repeat(64))).status, 401)
  assert.equal((await sync(env)).status, 200)
  const pc = async (cookie: string) => (await (await handleApi(request(API, { cookie }), env)).json() as { pc: { online: boolean; signedIn: boolean; host: string } | null }).pc
  assert.deepEqual([(await pc(cookies.owner))?.online, (await pc(cookies.owner))?.signedIn, (await pc(cookies.owner))?.host], [true, true, 'PC'])
  assert.equal(await pc(cookies.admin), null)
  assert.equal((await post(env, cookies.admin, { action: 'disconnect-pc' })).status, 403)
  await post(env, cookies.owner, { action: 'disconnect-pc' })
  assert.equal((await sync(env)).status, 401)
})

test('a request goes to the PC, runs once and reports back', async () => {
  const { env, send, read } = await connected(), { message, notice } = await send()
  assert.deepEqual([message.runner, message.status, message.account, notice], ['pc', 'queued', 'main', null])
  assert.deepEqual(await next(env), { job: message.id, stop: false })
  assert.deepEqual(await next(env), { job: message.id, stop: false }, 'offered again when the first answer was lost')
  assert.deepEqual(await next(env, { job: message.id }), { job: null, stop: false })
  assert.equal((await read(message)).status, 'running')

  const job = await (await asPc(env, `${API}?job=${message.id}`)).json() as { request: string; meshyToken: string }
  assert.equal(job.request, 'Make it blue')
  assert.deepEqual(await siteChangeRun(new Request(SITE, { headers: { authorization: `Bearer ${job.meshyToken}` } }), env), { id: `site-change:${message.id}` })
  assert.equal((await asPc(env, API, { action: 'report', id: message.id, status: 'answered', reply: 'Done.' })).status, 200)
  assert.deepEqual([(await read(message)).status, (await read(message)).reply], ['answered', 'Done.'])
  assert.deepEqual(await next(env), { job: null, stop: false })
})

test('several requests are done one after another, oldest first', async () => {
  const { env, send } = await connected(), first = await send('one'), second = await send('two')
  env.DB.raw.prepare('UPDATE site_changes SET created_at = created_at - 5000 WHERE id = ?').run(first.message.id)
  assert.equal((await next(env)).job, first.message.id)
  assert.equal((await next(env, { job: first.message.id })).job, null)
  await asPc(env, API, { action: 'report', id: first.message.id, status: 'answered', reply: 'ok' })
  assert.equal((await next(env)).job, second.message.id)
})

test('the PC key reaches only requests meant for the PC', async () => {
  const { env, cookies } = await connected()
  const { message } = await (await post(env, cookies.owner, { action: 'send', text: 'On GitHub', autoMerge: true, runner: 'github' })).json() as { message: Message }
  assert.equal((await asPc(env, `${API}?job=${message.id}`)).status, 404)
  assert.equal((await asPc(env, API, { action: 'report', id: message.id, status: 'merged' })).status, 404)
  assert.equal((await asPc(env, `${API}?job=${message.id}`, undefined, 'x'.repeat(64))).status, 403)
  assert.equal((await next(env)).job, null)
})

test('stopping tells the PC, and a late progress report does not bring the request back', async () => {
  const { env, cookies, send, read } = await connected(), { message } = await send()
  await next(env, { job: message.id })
  await post(env, cookies.owner, { action: 'stop', id: message.id })
  await asPc(env, API, { action: 'report', id: message.id, status: 'running', progress: 'Reading' })
  assert.equal((await read(message)).status, 'failed')
  assert.deepEqual(await next(env, { job: message.id }), { job: null, stop: true })
})

test('a request the PC dropped is closed instead of waiting forever', async () => {
  const { env, cookies, send, read } = await connected(), { message } = await send()
  await next(env, { job: message.id })
  assert.equal((await next(env)).job, null)
  assert.equal((await read(message)).status, 'failed')
  const waiting = await send('again')
  await post(env, cookies.owner, { action: 'disconnect-pc' })
  assert.equal((await read(waiting.message)).status, 'failed')
})

test('a PC that is off or signed out is skipped, and other administrators never reach it', async after => {
  const { env, cookies, send } = await connected(), realFetch = globalThis.fetch
  env.SITE_CHANGES_GITHUB_TOKEN = 'github-token'
  globalThis.fetch = async () => new Response(null, { status: 204 })
  after.after(() => { globalThis.fetch = realFetch })
  const admin = await send('hello', cookies.admin)
  assert.equal(admin.message.runner, 'github')
  assert.match(admin.notice ?? '', /owner/)
  await sync(env, { signedIn: false })
  const signedOut = await send()
  assert.equal(signedOut.message.runner, 'github')
  assert.match(signedOut.notice ?? '', /not signed in/)
  await sync(env)
  assert.equal((await send()).message.runner, 'pc')
  env.DB.raw.prepare("UPDATE site_change_settings SET updated_at = updated_at - 120000 WHERE key = 'pc'").run()
  assert.equal((await send()).message.runner, 'github')
})
