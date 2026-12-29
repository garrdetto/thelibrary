// Connects Admin → Site changes with Claude Code on the owner's PC.
//
//   Start Site Changes Bridge.cmd               run it with no window, now and at every sign-in (autostart.ps1)
//   Stop Site Changes Bridge.cmd                turn it off
//   node scripts/site-changes/bridge.mjs run    keep the connection open in this window, for troubleshooting
//   node scripts/site-changes/bridge.mjs login  sign Claude Code in on this PC (once)
//   node scripts/site-changes/bridge.mjs code   show the key to paste on Site changes
//
// Each request opens a new Claude Code chat in its own copy of the repository and goes through the
// same steps as on GitHub (.github/site-changes/run.mjs). The private key stays in ~/.site-changes;
// only its short code goes on the site.
import { execFile, fork, spawn } from 'node:child_process'
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { homedir, hostname } from 'node:os'
import { delimiter, dirname, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const SITE = (process.env.SITE_CHANGES_SITE ?? 'https://thelibrary.garrdetto.workers.dev').replace(/\/$/, '')
const REPO = 'garrdetto/thelibrary'
const HOME = process.env.SITE_CHANGES_HOME ?? join(homedir(), '.site-changes')
const CHECKOUT = process.env.SITE_CHANGES_CHECKOUT ?? join(homedir(), 'Projects', 'thelibrary-site-changes')
const MARKER = 'site-changes-checkout'
const LOCK_PORT = 48623
const JOB_LIMIT_MS = 2 * 60 * 60 * 1000
const WINDOWS = process.platform === 'win32'
const HERE = dirname(fileURLToPath(import.meta.url))
const TIKTOK_WORKER = join(HERE, '..', 'pc-bridge', 'tiktok-worker.mjs')
/** What a running bridge has loaded. When a request brings newer copies of these, the bridge restarts itself. */
const CODE = [join(HERE, 'bridge.mjs'), TIKTOK_WORKER, ...['tiktok-browser.mjs', 'tiktok-job.mjs'].map(name => join(HERE, '..', 'pc-bridge', name))]

export function codeStamp(files = CODE) {
  const hash = createHash('sha256')
  for (const file of files) hash.update(existsSync(file) ? readFileSync(file) : '-')
  return hash.digest('hex')
}

/** The short code for a private key: 80 bits of its hash in base 32, the same as `connectCode` on the site. */
export function connectCode(key) {
  const letters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567'
  let bits = BigInt(`0x${createHash('sha256').update(key).digest('hex').slice(0, 20)}`), code = ''
  for (let index = 0; index < 16; index++) { code = letters[Number(bits & 31n)] + code; bits >>= 5n }
  return code
}

export function loadKey(home = HOME) {
  const file = join(home, 'bridge.json')
  if (existsSync(file)) return JSON.parse(readFileSync(file, 'utf8')).key
  const key = randomBytes(32).toString('hex')
  mkdirSync(home, { recursive: true })
  writeFileSync(`${file}.new`, JSON.stringify({ key }), { mode: 0o600 })
  renameSync(`${file}.new`, file)
  return key
}

/** The environment for git, pnpm and Claude: Claude Code uses its own sign-in, and git uses the GitHub CLI's. */
export function childEnv(source = process.env, home = homedir()) {
  const env = {}
  let path = ''
  for (const [name, value] of Object.entries(source)) {
    if (/^path$/i.test(name)) path = value
    else if (!/^(CLAUDE|ANTHROPIC|SITE_CHANGES|GIT_CONFIG|GH_TOKEN|GITHUB_TOKEN)/i.test(name)) env[name] = value
  }
  env.PATH = [join(home, '.local', 'bin'), join(home, '.local', 'pnpm'), path].join(delimiter)
  return {
    ...env, CI: 'true', GIT_TERMINAL_PROMPT: '0', GIT_CONFIG_COUNT: '2',
    GIT_CONFIG_KEY_0: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_0: '',
    GIT_CONFIG_KEY_1: 'credential.https://github.com.helper', GIT_CONFIG_VALUE_1: '!gh auth git-credential',
  }
}

/** Every request resets this folder, so it must be the bridge's own copy and never a folder someone works in. */
export function ownCheckout(folder = CHECKOUT) {
  if (!existsSync(folder)) return false
  if (!existsSync(join(folder, '.git', MARKER))) throw new Error(`${folder} is not the bridge's own copy of the site, so it was left alone.`)
  return true
}

/**
 * One request at a time: `tick` checks in, starts the next request and stops one the owner stopped.
 * `sync(job)` answers { job, stop }, or null when the site no longer accepts this PC; `start(job)` returns { done, stop }.
 */
export function createBridge({ sync, start, say = () => {} }) {
  let current = null
  return {
    get busy() { return current?.id ?? null },
    async tick() {
      const asked = current
      const answer = await sync(asked?.id ?? null)
      if (asked) {
        if ((!answer || answer.stop) && current === asked && !asked.stopped) { asked.stopped = true; say(`Stopping request ${asked.id}.`); asked.work.stop() }
        return
      }
      if (!answer?.job) return
      const mine = { id: answer.job, stopped: false, work: start(answer.job) }
      current = mine
      say(`Started request ${mine.id}.`)
      mine.work.done.catch(error => say(`Request ${mine.id}: ${error.message}`)).finally(() => { current = null; say(`Finished request ${mine.id}.`) })
    },
  }
}

const log = text => { try { appendFileSync(join(HOME, 'bridge.log'), text) } catch { /* the log is only a convenience */ } }
/** Selecting text in a Windows console pauses whatever prints to it, so the log is written before the window. */
export const createSay = ({ write, print }) => text => { write(`[${new Date().toISOString()}] ${text}\n`); print(text) }
const say = createSay({ write: log, print: text => console.log(text) })

function startJob(id, key) {
  let child = null, stopped = false
  const temp = join(HOME, 'jobs', id)
  const stop = () => {
    stopped = true
    if (!child?.pid) return
    if (WINDOWS) execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], () => {})
    else child.kill('SIGTERM')
  }
  const env = {
    ...childEnv(), JOB_ID: id, CALLBACK_URL: `${SITE}/api/site-changes`, SITE_CHANGES_SECRET: key, SITE_CHANGES_LOCAL_LOGIN: '1', SITE_CHANGES_PC: '1', SITE_CHANGES_BRIDGE: '2',
    GITHUB_REPOSITORY: REPO, RUNNER_TEMP: temp,
  }
  const run = (command, args, { cwd = CHECKOUT, tolerate = false } = {}) => new Promise((resolve, reject) => {
    if (stopped) { reject(new Error('Stopped.')); return }
    child = spawn(command, args, { cwd, env, windowsHide: true, shell: WINDOWS && command === 'pnpm', stdio: ['ignore', 'pipe', 'pipe'] })
    let tail = ''
    const keep = chunk => { tail = (tail + chunk).slice(-1500); log(String(chunk)) }
    child.stdout.on('data', keep)
    child.stderr.on('data', keep)
    child.on('error', reject)
    child.on('close', code => {
      if (stopped) reject(new Error('Stopped.'))
      else if (code === 0 || tolerate) resolve()
      else reject(new Error(`${command} ${args[0]} failed.\n\n${tail.trim()}`))
    })
  })

  async function work() {
    mkdirSync(temp, { recursive: true })
    try {
      if (!ownCheckout()) {
        await run('git', ['clone', '-c', 'core.autocrlf=false', `https://github.com/${REPO}.git`, CHECKOUT], { cwd: homedir() })
        writeFileSync(join(CHECKOUT, '.git', MARKER), '')
      }
      await run('git', ['fetch', '--prune', 'origin'])
      for (const unfinished of ['merge', 'rebase', 'revert']) await run('git', [unfinished, '--abort'], { tolerate: true })
      await run('git', ['checkout', '--force', '-B', 'main', 'origin/main'])
      await run('git', ['clean', '-fd'])
      await run('pnpm', ['install', '--no-frozen-lockfile'])
      await run('git', ['checkout', '--', 'pnpm-lock.yaml'])
    } catch (error) {
      if (!stopped) {
        await fetch(env.CALLBACK_URL, {
          method: 'POST', headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'report', id, status: 'failed', reply: `Your PC could not get the site's code ready, so nothing was published. ${error.message}`.slice(0, 3000) }),
        }).catch(() => {})
      }
      throw error
    }
    try {
      await run('node', ['.github/site-changes/run.mjs', 'claude'])
      await run('node', ['.github/site-changes/run.mjs', 'publish'])
    } catch (error) {
      if (!stopped) await run('node', ['.github/site-changes/run.mjs', 'failed'], { tolerate: true })
      throw error
    }
  }
  const limit = setTimeout(stop, JOB_LIMIT_MS)
  return { stop, done: work().finally(() => { clearTimeout(limit); rmSync(temp, { recursive: true, force: true }) }) }
}

/** The TikTok studio's worker runs next to the bridge and uses the same key. It ends when the bridge ends. */
function startTikTok(key) {
  const tiktok = { busy: false, stop: () => {} }
  const begin = () => {
    const child = fork(TIKTOK_WORKER, [], { cwd: homedir(), env: { ...childEnv(), TIKTOK_SITE_KEY: key, TIKTOK_SITE: SITE }, windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
    tiktok.stop = () => { child.removeAllListeners('exit'); if (child.connected) child.disconnect() }
    child.on('message', message => { tiktok.busy = Boolean(message?.busy) })
    child.on('error', error => log(`TikTok worker: ${error.message}\n`))
    child.on('exit', code => { tiktok.busy = false; log(`TikTok worker stopped (${code}).\n`); setTimeout(begin, 60_000) })
  }
  begin()
  return tiktok
}

/** Run once by run.mjs when the bridge that started it is too old to restart itself: waits for that request to end, then starts the new code. */
async function refresh() {
  for (let attempt = 0; attempt < 30; attempt++) {
    await new Promise(resolve => setTimeout(resolve, 10_000))
    const output = await new Promise(resolve => execFile('powershell', ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', join(HERE, 'autostart.ps1')], { env: childEnv(), windowsHide: true, timeout: 90_000 }, (error, text) => resolve(error ? `failed: ${error.message}` : String(text))))
    if (/working on a request/.test(output)) continue
    say(/^failed/.test(output) ? `Restart with the new code ${output}` : 'Restarted with the new code.')
    return
  }
}

const signedIn = () => new Promise(resolve => execFile('claude', ['auth', 'status'], { env: childEnv(), windowsHide: true, timeout: 30_000 }, (error, output) => {
  try { resolve(JSON.parse(output).loggedIn === true) } catch { resolve(false) }
}))

async function main() {
  mkdirSync(HOME, { recursive: true })
  const key = loadKey(), code = connectCode(key).match(/.{4}/g).join('-')
  if (process.argv[2] === 'code') { console.log(code); return }
  if (process.argv[2] === 'login') { spawn('claude', ['auth', 'login'], { env: childEnv(), stdio: 'inherit' }).on('close', status => { process.exitCode = status ?? 1 }); return }
  if (process.argv[2] === 'refresh') return refresh()
  if (process.argv[2] !== 'run') { console.log('Use "run" to keep the connection open, "code" to show the key for the site, or "login" to sign Claude Code in.'); process.exitCode = 1; return }
  await new Promise((resolve, reject) => {
    const lock = createServer()
    lock.once('error', () => reject(new Error('The bridge is already running.')))
    lock.listen(LOCK_PORT, '127.0.0.1', () => { lock.unref(); resolve() })
  })
  ownCheckout()
  say(`Site: ${SITE}`)
  let ready = false, checkedAt = 0, told = ''
  const tell = text => { if (text !== told) { told = text; say(text) } }
  const bridge = createBridge({
    say,
    start: id => startJob(id, key),
    async sync(job) {
      const response = await fetch(`${SITE}/api/site-changes/sync`, {
        method: 'POST', signal: AbortSignal.timeout(30_000),
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json', 'User-Agent': 'site-changes-bridge/1' },
        body: JSON.stringify({ host: hostname().slice(0, 80), signedIn: ready, job }),
      })
      if (response.status === 401) { tell(`Waiting to be connected. Paste this key on Admin → Site changes: ${code}`); return null }
      if (!response.ok) throw new Error(`the site answered ${response.status}`)
      tell(ready ? 'Connected.' : 'Connected, but Claude Code is not signed in on this PC. Run this bridge with "login" instead of "run" once.')
      return response.json()
    },
  })
  const loaded = codeStamp(), tiktok = startTikTok(key)
  while (true) {
    if (!bridge.busy && !tiktok.busy && codeStamp() !== loaded) {
      say('Newer code arrived. Restarting within five minutes.')
      tiktok.stop()
      process.exit(0)
    }
    if (!bridge.busy && Date.now() - checkedAt > (ready ? 600_000 : 15_000)) { ready = await signedIn(); checkedAt = Date.now() }
    try { await bridge.tick() } catch (error) { tell(`No connection to the site (${error.message}).`) }
    await new Promise(resolve => setTimeout(resolve, 5000))
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error.message); process.exit(1) })
