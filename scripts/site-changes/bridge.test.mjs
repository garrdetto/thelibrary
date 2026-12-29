import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { childEnv, codeStamp, connectCode, createBridge, createSay, loadKey, ownCheckout } from './bridge.mjs'

const settled = () => new Promise(resolve => setImmediate(resolve))

test('the key is made once and its code matches the one the site works out', () => {
  const home = mkdtempSync(join(tmpdir(), 'bridge-'))
  try {
    const key = loadKey(home)
    assert.match(key, /^[0-9a-f]{64}$/)
    assert.equal(loadKey(home), key)
    assert.match(connectCode(key), /^[A-Z2-7]{16}$/)
  } finally { rmSync(home, { recursive: true, force: true }) }
})

test('Claude Code runs on its own sign-in, never on one passed down to the bridge', () => {
  const env = childEnv({ Path: 'C:\\Windows', ANTHROPIC_API_KEY: 'a', CLAUDE_CODE_OAUTH_TOKEN: 'b', CLAUDECODE: '1', SITE_CHANGES_SECRET: 'c', GH_TOKEN: 'd', USERPROFILE: 'u' }, 'home')
  for (const name of ['ANTHROPIC_API_KEY', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDECODE', 'SITE_CHANGES_SECRET', 'GH_TOKEN', 'Path']) assert.equal(name in env, false, name)
  assert.equal(env.USERPROFILE, 'u')
  assert.ok(env.PATH.endsWith('C:\\Windows'))
})

test("a folder that is not the bridge's own copy is never touched", () => {
  const folder = mkdtempSync(join(tmpdir(), 'bridge-'))
  try {
    assert.equal(ownCheckout(join(folder, 'missing')), false)
    assert.throws(() => ownCheckout(folder), /left alone/)
    mkdirSync(join(folder, '.git'))
    writeFileSync(join(folder, '.git', 'site-changes-checkout'), '')
    assert.equal(ownCheckout(folder), true)
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('news reaches the log before the window, which Windows can pause', () => {
  const order = []
  createSay({ write: text => order.push(['log', text.replace(/^\[[^\]]+\] /, '')]), print: text => order.push(['window', text]) })('Connected.')
  assert.deepEqual(order, [['log', 'Connected.\n'], ['window', 'Connected.']])
})

test('newer code changes the stamp the bridge restarts on', () => {
  const folder = mkdtempSync(join(tmpdir(), 'bridge-')), file = join(folder, 'code.mjs')
  try {
    const missing = codeStamp([file])
    writeFileSync(file, 'one')
    const first = codeStamp([file])
    assert.notEqual(first, missing)
    assert.equal(codeStamp([file]), first)
    writeFileSync(file, 'two')
    assert.notEqual(codeStamp([file]), first)
  } finally { rmSync(folder, { recursive: true, force: true }) }
})

test('the TikTok worker next to the bridge does not make it look busy', () => {
  assert.match(readFileSync(new URL('autostart.ps1', import.meta.url), 'utf8'), /-notmatch 'tiktok-worker\\\.mjs'/)
})

test('the start file runs the bridge with no window', () => {
  const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
  assert.match(read('Start%20Site%20Changes%20Bridge.cmd'), /autostart\.ps1"\s*$/m)
  assert.doesNotMatch(read('Start%20Site%20Changes%20Bridge.cmd'), /bridge\.mjs/)
  assert.match(read('autostart.ps1'), /bridge-hidden\.vbs/)
  assert.match(read('bridge-hidden.vbs'), /bridge\.mjs"" run", 0, False/)
})

test('requests run one at a time, and one the owner stops is stopped once', async () => {
  const asked = [], started = [], stops = []
  let answer = { job: 'a', stop: false }, finish
  const bridge = createBridge({
    sync: async job => { asked.push(job); return answer },
    start: id => { started.push(id); return { stop: () => stops.push(id), done: new Promise(resolve => { finish = resolve }) } },
  })
  await bridge.tick()
  assert.equal(bridge.busy, 'a')
  answer = { job: 'b', stop: false }
  await bridge.tick()
  assert.deepEqual(started, ['a'])
  answer = { job: null, stop: true }
  await bridge.tick(); await bridge.tick()
  assert.deepEqual(stops, ['a'])
  finish(); await settled(); await settled()
  assert.equal(bridge.busy, null)
  answer = { job: 'b', stop: false }
  await bridge.tick()
  assert.deepEqual([started, asked], [['a', 'b'], [null, 'a', 'a', 'a', null]])
})

test('work stops when the site disconnects this PC, but not when the connection drops', async () => {
  const stops = []
  let sync = async () => ({ job: 'a', stop: false })
  const bridge = createBridge({ sync: job => sync(job), start: id => ({ stop: () => stops.push(id), done: new Promise(() => {}) }) })
  await bridge.tick()
  sync = async () => { throw new Error('offline') }
  await assert.rejects(bridge.tick())
  assert.deepEqual(stops, [])
  sync = async () => null
  await bridge.tick()
  assert.deepEqual(stops, ['a'])
})
