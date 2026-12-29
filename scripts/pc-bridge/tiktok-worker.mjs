import { execFile, spawn } from 'node:child_process'
import { createServer } from 'node:net'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, open, readFile, rename, rm, stat } from 'node:fs/promises'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { fileURLToPath } from 'node:url'
import { readHostSettings } from '../axiom-tracker/host-link.mjs'
import { browserPlaces, isMp4, maxWatchBytes, numbersOnly, pieceBytes, pieces, videoFileName } from './tiktok-job.mjs'
import { PostProblem, postVideo, readNumbers, renderVideo, signedInName, tiktokHome } from './tiktok-browser.mjs'

/**
 * The TikTok studio's half on the owner's PC. The Site changes bridge
 * (scripts/site-changes/bridge.mjs) or image-worker.mjs starts it, whichever runs first, and it stops with it.
 * It renders maps in a hidden Chrome, posts from a Chrome profile of its own that the owner signs in to once,
 * and reads the numbers of the account's posts. It signs in to the site with the key of whichever started it.
 */
const version = '1.1.0'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const home = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'pc-bridge')
const videosFolder = process.env.TIKTOK_VIDEOS ?? join(homedir(), 'Videos', 'Map TikToks')
const logFile = join(home, 'tiktok-worker.log')
const lockPort = Number(process.env.TIKTOK_WORKER_PORT ?? 8798)
const loginMs = Number(process.env.TIKTOK_LOGIN_MS ?? 10 * 60_000)
const sleep = ms => new Promise(next => setTimeout(next, ms))

async function log(line) {
  const stamp = new Date().toISOString()
  try {
    await mkdir(home, { recursive: true })
    if ((await stat(logFile).catch(() => null))?.size > 2_000_000) await rename(logFile, `${logFile}.old`).catch(() => {})
    await appendFile(logFile, `${stamp} ${line}\n`)
  } catch {}
  if (process.stdout.isTTY) console.log(`${stamp} ${line}`)
}

const state = { busy: null, browser: null, signedIn: false, username: null, problem: null, statsAt: null, watching: false, siteName: null }
let settings, playwright, channel

const holdLock = () => new Promise(done => {
  const server = createServer(socket => socket.end(`tiktok worker ${version}\n`))
  server.once('error', () => done(false))
  server.listen(lockPort, '127.0.0.1', () => done(true))
})

/** Chrome first, then Edge: both encode H.264 and AAC, which the bundled Chromium cannot always do. */
async function findBrowser() {
  try { ({ chromium: playwright } = await import('playwright')) } catch { state.problem = 'The PC is missing Playwright. Run "pnpm install" in its copy of the site.'; return }
  for (const [name, label] of [['chrome', 'Chrome'], ['msedge', 'Edge'], [undefined, 'Chromium']]) {
    try { const probe = await playwright.launch({ channel: name, headless: true }); await probe.close(); channel = name; state.browser = label; return } catch {}
  }
  state.problem = 'No browser could be started on the PC. Install Google Chrome.'
}

async function call(method, query, body, timeout = 20_000) {
  const raw = body instanceof Uint8Array
  const response = await fetch(`${settings.origin}/api/tiktok/sync${query}`, {
    method, headers: { Authorization: `Bearer ${settings.token}`, ...(body ? { 'Content-Type': raw ? 'application/octet-stream' : 'application/json' } : {}) },
    ...(body ? { body: raw ? body : JSON.stringify(body) } : {}), signal: AbortSignal.timeout(timeout),
  })
  if (!response.ok) throw new Error((await response.json().catch(() => ({}))).error ?? `HTTP ${response.status}`)
  return response
}

async function sync(extra = {}) {
  const report = { host: hostname().slice(0, 80), version, browser: state.browser, signedIn: state.signedIn, username: state.username?.slice(0, 40) ?? null, problem: state.problem, statsAt: state.statsAt, busy: state.busy }
  const answer = await (await call('POST', '', { report, wantJob: false, ...extra }, 60_000)).json()
  state.watching = answer.watching
  state.siteName = answer.username
  return answer
}

async function again(task, what) {
  for (let attempt = 0; ; attempt++) {
    try { return await task() } catch (error) {
      if (attempt >= 4) throw error
      await log(`${what} failed (attempt ${attempt + 1}): ${error.message}`)
      await sleep(3_000 * (attempt + 1))
    }
  }
}

async function sendVideo(id, path) {
  const { size } = await stat(path)
  if (!size || size > maxWatchBytes) throw new Error('the copy for the site is too large')
  const file = await open(path)
  try {
    for (const [index, [from, to]] of pieces(size).entries()) {
      const bytes = new Uint8Array(to - from)
      await file.read(bytes, 0, to - from, from)
      await again(() => call('PUT', `?video=${id}&piece=${index}&bytes=${size}`, bytes, 180_000), `sending piece ${index + 1}`)
    }
  } finally { await file.close() }
}
const sendPicture = (query, bytes) => again(() => call('PUT', query, new Uint8Array(bytes), 60_000), 'sending a picture')

/* One Chrome profile holds the TikTok sign-in, so only one task may use it at a time. */
let profile = null, queue = Promise.resolve(), usedAt = 0, statsHidden = true, shownAt = 0
function withProfile(hidden, task) {
  const turn = queue.then(async () => {
    if (profile && (profile.hidden !== hidden || profile.closed)) await closeProfile()
    if (!profile) {
      const context = await playwright.launchPersistentContext(join(home, 'tiktok-profile'), { channel, headless: hidden, viewport: hidden ? { width: 1400, height: 1000 } : null, args: hidden ? [] : ['--start-maximized'] })
      const opened = profile = { context, hidden, closed: false }
      context.on('close', () => { opened.closed = true })
    }
    try { return await task(profile.context) } finally { usedAt = Date.now() }
  })
  queue = turn.catch(() => {})
  return turn
}
async function closeProfile() { const old = profile; profile = null; await old?.context.close().catch(() => {}) }
const hasSession = async context => (await context.cookies(tiktokHome)).some(cookie => cookie.name === 'sessionid' && cookie.value)

async function render(job) {
  const { project, projectId } = job.payload, video = randomUUID(), folder = join(home, 'tiktok-jobs', job.id), file = videoFileName(project.title, video)
  await mkdir(folder, { recursive: true }); await mkdir(videosFolder, { recursive: true })
  let last = { step: 'Opening the map', progress: 0 }, cancelled = false
  const saved = await (await call('GET', `?route=${projectId}`, null, 60_000)).json()
  const track = project.sound.kind === 'track' && project.sound.trackId ? Buffer.from(await (await call('GET', `?track=${project.sound.trackId}`, null, 120_000)).arrayBuffer()).toString('base64') : null
  const context = await playwright.launchPersistentContext(join(home, 'render-profile'), { channel, headless: true, acceptDownloads: true, viewport: { width: 540, height: 960 } })
  try {
    const page = await context.newPage(), paths = { video: join(folder, 'video.mp4'), watch: join(folder, 'watch.mp4'), cover: join(folder, 'cover.jpg') }
    const info = await renderVideo(page, {
      origin: settings.origin, project, route: saved.route ?? null, trackBase64: track, paths,
      onProgress: (step, progress) => { last = { step: String(step).slice(0, 120), progress: Math.min(1, Math.max(0, Number(progress) || 0)) } },
      keepGoing: async () => { const { keepGoing } = await sync({ progress: { id: job.id, ...last } }); cancelled ||= !keepGoing; return keepGoing },
    })
    await context.close()
    await rename(paths.video, join(videosFolder, file)).catch(async error => { if (error.code !== 'EXDEV') throw error; const { copyFile } = await import('node:fs/promises'); await copyFile(paths.video, join(videosFolder, file)) })
    await log(`rendered ${file}: ${info.seconds.toFixed(1)}s, ${info.width}x${info.height}, ${info.fps} fps, ${info.mbps} Mbps, ${info.audio ?? 'no sound'}`)
    return {
      result: { status: 'done', error: null, note: `Saved on your PC in Videos\\Map TikToks as ${file}`, video: { id: video, file, seconds: info.seconds, width: info.width, height: info.height, fps: info.fps, mbps: info.mbps, bytes: info.bytes } },
      after: async () => { await sendPicture(`?cover=${video}`, await readFile(paths.cover)); await sendVideo(video, paths.watch); await rm(folder, { recursive: true, force: true }) },
    }
  } catch (error) {
    await rm(folder, { recursive: true, force: true }).catch(() => {})
    if (cancelled) return { result: null }
    throw error
  } finally { await context.close().catch(() => {}) }
}

async function post(job) {
  const file = join(videosFolder, basename(job.payload.file))
  if (!existsSync(file)) throw new PostProblem('The video file is no longer in Videos\\Map TikToks on your PC. Make it again.')
  let last = { step: 'Opening TikTok', progress: 0 }
  const beat = setInterval(() => { void sync({ progress: { id: job.id, ...last } }).catch(() => {}) }, 5_000)
  try {
    const { sentAt } = await withProfile(false, async context => {
      if (!await hasSession(context)) { state.signedIn = false; throw new PostProblem('Your PC is not signed in to TikTok. Use "Sign in on my PC" first.') }
      const page = await context.newPage()
      try { return await postVideo(page, { ...job.payload, file, say: (step, progress) => { last = { step, progress } } }) }
      finally {
        const shot = await page.screenshot({ type: 'jpeg', quality: 60, timeout: 10_000 }).catch(() => null)
        if (shot) await sendPicture(`?shot=${job.id}`, shot).catch(() => {})
        await page.close().catch(() => {})
      }
    })
    nextStats = Date.now() + 20_000
    return { result: { status: 'done', error: null, note: 'Posted. Its numbers show up here once TikTok has processed it.', sentAt } }
  } finally { clearInterval(beat) }
}

/**
 * Signs in through an ordinary browser window on the TikTok profile, not one this worker controls: Google and others refuse
 * to sign anyone in inside a controlled window. The profile is in use until the owner closes that window, so the sign-in is read afterwards.
 */
async function login(job) {
  let step = 'Opening TikTok on the PC'
  const beat = setInterval(() => { void sync({ progress: { id: job.id, step, progress: 0.5 } }).catch(() => {}) }, 5_000)
  try {
    const app = browserPlaces(channel, process.env).find(path => existsSync(path))
    if (!app) throw new PostProblem('Google Chrome was not found on the PC. Install it, then try again.')
    const had = await withProfile(true, hasSession)
    step = 'On your PC: sign in to TikTok, then close that window'
    const timedOut = await withClosedProfile(() => ownWindow(app, had ? tiktokHome : `${tiktokHome}/login`))
    step = 'Checking the sign-in'
    return await withProfile(true, async context => {
      if (!await hasSession(context)) {
        state.signedIn = false
        throw new PostProblem(timedOut ? 'Nobody signed in within 10 minutes. Try again when you are at the PC.' : 'The TikTok window was closed before you were signed in. Try again, and close it only when you see your own account.')
      }
      const page = await context.newPage()
      state.signedIn = true; state.problem = null; state.username = await signedInName(page).catch(() => null) ?? state.username; nextStats = 0
      await page.close().catch(() => {})
      return { result: { status: 'done', error: null, note: `Signed in${state.username ? ` as @${state.username}` : ''}.` } }
    })
  } finally { clearInterval(beat) }
}

/** Takes the profile's turn with no controlled browser on it, so an ordinary window can use it. */
function withClosedProfile(task) {
  const turn = queue.then(async () => { await closeProfile(); return task() })
  queue = turn.catch(() => {})
  return turn
}

/** Resolves when the owner closes the window; true when it had to be closed after 10 minutes. */
function ownWindow(app, address) {
  return new Promise((done, failed) => {
    const child = spawn(app, [`--user-data-dir=${join(home, 'tiktok-profile')}`, '--no-first-run', '--no-default-browser-check', '--disable-background-mode', '--new-window', address], { stdio: 'ignore' })
    let timedOut = false
    const close = hard => process.platform === 'win32' ? execFile('taskkill', ['/PID', String(child.pid), '/T', ...(hard ? ['/F'] : [])], { windowsHide: true }, () => {}) : child.kill(hard ? 'SIGKILL' : 'SIGTERM')
    const limit = setTimeout(() => { timedOut = true; close(false); setTimeout(() => { if (child.exitCode === null) close(true) }, 8_000) }, loginMs)
    child.once('error', error => { clearTimeout(limit); failed(error) })
    child.once('exit', () => { clearTimeout(limit); setTimeout(() => done(timedOut), 1_500) })
  })
}

let nextStats = 0
const tried = new Map()
async function numbers() {
  const read = await withProfile(statsHidden, async context => {
    if (!await hasSession(context)) return { signedIn: false, posts: [] }
    const page = context.pages()[0] ?? await context.newPage()
    const found = await readNumbers(page, { username: state.username ?? state.siteName })
    state.signedIn = found.signedIn
    if (!found.signedIn) return found
    if (!found.posts.length) return found
    state.statsAt = Date.now(); state.problem = null
    const { missing = [] } = await sync({ posts: found.posts.slice(0, 200).map(numbersOnly) })
    const next = missing.find(item => Date.now() - (tried.get(item.tiktokId) ?? 0) > 3_600_000 && found.posts.some(post => post.id === item.tiktokId && post.play))
    if (next) {
      tried.set(next.tiktokId, Date.now())
      await copyFromTikTok(context, next, found.posts.find(item => item.id === next.tiktokId)).catch(error => log(`copying post ${next.tiktokId} failed: ${error.message}`))
    }
    return { ...found, more: missing.length > 1 }
  })
  state.signedIn = read.signedIn
  if (read.signedIn && !read.posts.length) {
    state.problem = read.puzzle ? 'TikTok is asking for a puzzle check. Use "Sign in on my PC" and solve it there.' : 'TikTok showed no posts to read. If you have posts, type your TikTok username on the page.'
    if (statsHidden && Date.now() - shownAt > 3_600_000) { statsHidden = false; shownAt = Date.now() } else statsHidden = true
  } else statsHidden = true
  return read
}

/** Fetches the account's own video so it can play on the site, where TikTok links cannot be opened. */
async function copyFromTikTok(context, item, post) {
  const get = async url => (await context.request.get(url, { headers: { referer: `${tiktokHome}/` }, timeout: 120_000 })).body()
  if (item.cover && post.cover) {
    const sharp = (await import('sharp')).default
    await sendPicture(`?cover=${item.id}`, await sharp(await get(post.cover)).resize(720, 1280, { fit: 'cover' }).jpeg({ quality: 84 }).toBuffer())
  }
  const bytes = await get(post.play)
  if (!isMp4(bytes) || bytes.length > maxWatchBytes) throw new Error('TikTok did not send a playable file')
  for (const [index, [from, to]] of pieces(bytes.length).entries()) await again(() => call('PUT', `?video=${item.id}&piece=${index}&bytes=${bytes.length}`, new Uint8Array(bytes.subarray(from, to)), 180_000), `sending piece ${index + 1}`)
  await log(`copied post ${item.tiktokId} (${Math.ceil(bytes.length / pieceBytes)} pieces)`)
}

async function watchNumbers() {
  for (;;) {
    await sleep(3_000)
    if (profile && !state.watching && Date.now() - usedAt > 5 * 60_000) await withProfile(profile.hidden, async () => {}).then(closeProfile).catch(() => {})
    if (Date.now() < nextStats || !existsSync(join(home, 'tiktok-profile'))) {
      if (state.watching && state.signedIn && nextStats - Date.now() > 60_000) nextStats = Date.now()
      continue
    }
    nextStats = Date.now() + 60_000
    try {
      const read = await numbers()
      nextStats = Date.now() + (!read.signedIn ? 10 * 60_000 : read.more ? 10_000 : state.watching ? 60_000 : 30 * 60_000)
    } catch (error) { await log(`reading the numbers failed: ${error.message}`); nextStats = Date.now() + 3 * 60_000 }
  }
}

const tasks = { render, post, login, refresh: async () => { const read = await numbers(); if (!read.signedIn) throw new PostProblem('Your PC is not signed in to TikTok.'); return { result: { status: 'done', error: null, note: `${read.posts.length} posts read.` } } } }

async function main() {
  if (!await holdLock()) return
  settings = process.env.TIKTOK_SITE_KEY ? { token: process.env.TIKTOK_SITE_KEY, origin: process.env.TIKTOK_SITE } : readHostSettings(process.env.PC_BRIDGE_ROOT ?? root)
  if (!settings) { await log('no site token; stopping'); return process.exit(1) }
  await findBrowser()
  await log(`tiktok worker ${version} started (${state.browser ?? state.problem}, site ${settings.origin})`)
  if (state.browser) void watchNumbers()
  else setTimeout(() => process.exit(1), 2 * 60_000)
  for (let failures = 0; ;) {
    try {
      const { job } = await sync({ wantJob: Boolean(state.browser) })
      failures = 0
      if (job) {
        state.busy = job.id; process.send?.({ busy: true })
        await log(`starting ${job.kind} ${job.id}`)
        let done
        try { done = await tasks[job.kind](job) } catch (error) {
          await log(`${job.kind} ${job.id} failed: ${error.stack ?? error.message}`)
          done = { result: { status: 'failed', note: null, error: error instanceof PostProblem ? error.message : `The PC hit a problem: ${String(error.message).split('\n')[0].slice(0, 400)}`, ...(error.sentAt ? { sentAt: error.sentAt } : {}) } }
        }
        if (done.result) await again(() => sync({ result: { id: job.id, ...done.result } }), 'sending the result').catch(error => log(error.message))
        state.busy = null
        if (done.after) await done.after().catch(error => log(`sending the copy for the site failed: ${error.message}`))
        process.send?.({ busy: false })
        continue
      }
    } catch (error) { if (++failures === 1 || failures % 30 === 0) await log(`site check-in failed (${failures} in a row): ${error.message}`) }
    await sleep(failures ? Math.min(60_000, 4_000 * 2 ** Math.min(failures, 4)) : 4_000)
  }
}

process.on('disconnect', () => process.exit(0))
process.on('unhandledRejection', error => { void log(`unhandled: ${error?.stack ?? error}`) })
await main()
