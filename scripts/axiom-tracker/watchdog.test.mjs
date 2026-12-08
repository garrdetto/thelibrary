import assert from 'node:assert/strict'
import { test } from 'node:test'
import { commandSteps } from './host-link.mjs'
import { parseApps, planAction, settleMs, strikesBeforeRestart, trackerName } from './watchdog.mjs'

const running = { name: trackerName, status: 'online', uptimeMs: settleMs + 1 }
const bot = { name: 'axiom-paper-bot', status: 'online', uptimeMs: settleMs + 1 }

test('nothing in PM2 brings back the saved list', () => {
  assert.equal(planAction({ apps: [], probeAnswered: false, strikes: 0 }).action, 'resurrect')
})

test('a missing tracker is started even when the bot is running', () => {
  assert.equal(planAction({ apps: [bot], probeAnswered: false, strikes: 0 }).action, 'start-tracker')
})

test('a tracker PM2 gave up on is restarted', () => {
  assert.equal(planAction({ apps: [{ ...running, status: 'errored' }], probeAnswered: false, strikes: 0 }).action, 'restart-tracker')
})

test('a tracker stopped on purpose is left alone', () => {
  assert.equal(planAction({ apps: [{ ...running, status: 'stopped' }], probeAnswered: false, strikes: 1 }).action, 'none')
})

test('a healthy tracker clears its strikes', () => {
  assert.deepEqual(planAction({ apps: [running, bot], probeAnswered: true, strikes: 1 }), { action: 'none', strikes: 0, reason: 'The tracker is running' })
})

test('a silent tracker is restarted only after two checks in a row', () => {
  const first = planAction({ apps: [running], probeAnswered: false, strikes: 0 })
  assert.deepEqual([first.action, first.strikes], ['none', 1])
  const second = planAction({ apps: [running], probeAnswered: false, strikes: first.strikes })
  assert.deepEqual([second.action, second.strikes], ['restart-tracker', 0])
  assert.equal(strikesBeforeRestart, 2)
})

test('a tracker that only just started is given time to open its port', () => {
  assert.deepEqual(planAction({ apps: [{ ...running, uptimeMs: 20_000 }], probeAnswered: false, strikes: 1 }).action, 'none')
})

test('reads the PM2 list past its own notices', () => {
  const now = 1_800_000_000_000
  const output = `[PM2] Spawning PM2 daemon with pm2_home=C:\\Users\\someone\\.pm2\n[PM2] PM2 Successfully daemonized\n${JSON.stringify([{ name: trackerName, pm2_env: { status: 'online', pm_uptime: now - 5_000, restart_time: 3 }, monit: { memory: 98_600_000 } }])}`
  assert.deepEqual(parseApps(output, now), [{ name: trackerName, status: 'online', uptimeMs: 5_000, restarts: 3, memoryMb: 99 }])
  assert.deepEqual(parseApps('[PM2] Spawning PM2 daemon\n[]', now), [])
  assert.deepEqual(parseApps('not a list', now), [])
})

test('Turn on from the site leaves a running tracker alone and starts a stopped one', () => {
  assert.deepEqual(commandSteps({ action: 'start', openPulse: false }, [running, bot], trackerName), [])
  assert.deepEqual(commandSteps({ action: 'start', openPulse: false }, [{ ...running, status: 'stopped' }], trackerName), ['restart-tracker'])
  assert.deepEqual(commandSteps({ action: 'start', openPulse: true }, [bot], trackerName), ['start-tracker', 'open-pulse'])
  assert.deepEqual(commandSteps({ action: 'start', openPulse: false }, [], trackerName), ['resurrect'])
})

test('Restart from the site always restarts, and Open Pulse touches nothing in PM2', () => {
  assert.deepEqual(commandSteps({ action: 'restart', openPulse: false }, [running], trackerName), ['restart-tracker'])
  assert.deepEqual(commandSteps({ action: 'restart', openPulse: false }, [bot], trackerName), ['start-tracker'])
  assert.deepEqual(commandSteps({ action: 'open-pulse', openPulse: true }, [], trackerName), ['open-pulse'])
})

test('a hung PM2 is told apart by its jlist answer, and only its leftovers are stopped', async () => {
  const { leftoverIds, pm2Answered } = await import('./watchdog.mjs')
  assert.equal(pm2Answered({ ok: true, output: '[PM2] notice\n[{"name":"axiom-worker"}]' }), true)
  assert.equal(pm2Answered({ ok: false, output: '' }), false)
  const windows = (line) => line.replaceAll('/', String.fromCharCode(92))
  const ids = leftoverIds([
    { id: 1, commandLine: windows('"C:/Program Files/nodejs/node.exe" C:/Users/me/AppData/Roaming/npm/node_modules/pm2/lib/Daemon.js') },
    { id: 2, commandLine: windows('node C:/Users/me/AppData/Roaming/npm/node_modules/pm2/lib/ProcessContainerFork.js') },
    { id: 3, commandLine: windows('node node_modules/tsx/dist/cli.mjs scripts/axiom-tracker/index.ts') },
    { id: 4, commandLine: windows('python C:/dev/thelibrary-axiom-bot/scripts/axiom-paper-bot/run.py run') },
    { id: 5, commandLine: windows('"C:/Program Files/nodejs/node.exe" "scripts/axiom-tracker/watchdog.mjs"') },
    { id: 6, commandLine: windows('node C:/dev/other/server.mjs') },
    { id: 7, commandLine: 'chrome.exe --type=renderer' },
  ])
  assert.deepEqual(ids, [1, 2, 3, 4])
})
