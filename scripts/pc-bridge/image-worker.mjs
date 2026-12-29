import { fork, spawn, execFile, execSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, copyFile, mkdir, readdir, readFile, rename, rm, stat, writeFile } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir, hostname } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readHostSettings } from '../axiom-tracker/host-link.mjs'
import {
  antigravityPrompt, canvasSize, claudeArgs, codexArgs, codexPrompt, collectImages, drawPrompt, extractSvgs, imageFiles,
  parseAgentApi, parseClaudeOutput, parseCodexEvents, pickHub, replyNote,
} from './image-job.mjs'
import { PAINT_REFUSAL, briefPrompt, paintPrompt, parseBrief, squareUp } from './paint-job.mjs'
import { codexSupportsResearch, contract, finalJson, genealogyArgs, parseResearchEvents, researchPrompt, researchTimeoutMs, sanitizeLocal } from './genealogy-job.mjs'
import { claudeExcelResult, codexExcelResult, excelClaudeArgs, excelCodexArgs, excelPrompt, excelTimeoutMs } from './excel-job.mjs'

const version = '1.4.0'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const localAppData = process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local')
const home = join(localAppData, 'pc-bridge')
const logFile = join(home, 'image-worker.log')
const lockPort = Number(process.env.PC_BRIDGE_PORT ?? 8797)
const claudeModel = process.env.PC_BRIDGE_MODEL ?? 'sonnet'
const antigravityModel = process.env.PC_BRIDGE_ANTIGRAVITY_MODEL ?? 'flash'
const codexImages = join(homedir(), '.codex', 'generated_images')
const paintLayouts = join(root, 'scripts', 'pc-bridge', 'paint-layouts')
const antigravityData = join(homedir(), '.gemini', 'antigravity')
const antigravityApp = process.env.PC_BRIDGE_ANTIGRAVITY ?? join(process.env.USER_LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'Programs', 'antigravity')
const idleMs = 4_000
const busyMs = 5_000
const jobTimeoutMs = 8 * 60_000
const codeFiles = ['image-worker.mjs', 'image-job.mjs', 'paint-job.mjs', 'genealogy-job.mjs', 'genealogy-contract.json', 'excel-job.mjs', 'tiktok-worker.mjs', 'tiktok-browser.mjs', 'tiktok-job.mjs'].map(name => join(root, 'scripts', 'pc-bridge', name))
const codeStamp = async () => (await Promise.all(codeFiles.map(file => stat(file).then(info => info.mtimeMs, () => 0)))).join(',')

async function log(line) {
  const stamp = new Date().toISOString()
  try {
    await mkdir(home, { recursive: true })
    const info = await stat(logFile).catch(() => null)
    if (info && info.size > 2_000_000) await rename(logFile, `${logFile}.old`).catch(() => {})
    await appendFile(logFile, `${stamp} ${line}\n`)
  } catch {}
  if (process.stdout.isTTY) console.log(`${stamp} ${line}`)
}

/** One worker per PC: holding a local port is the lock, and it is freed the moment the process ends however it ends. */
function holdLock() {
  return new Promise(done => {
    const server = createServer(socket => socket.end(`pc-bridge image worker ${version}\n`))
    server.once('error', () => done(false))
    server.listen(lockPort, '127.0.0.1', () => done(true))
  })
}

const sleep = ms => new Promise(next => setTimeout(next, ms))

function isAlive(pid) {
  try { process.kill(pid, 0); return true } catch (error) { return error.code === 'EPERM' }
}

function killTree(child) {
  if (!child.pid) return
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {})
  else child.kill('SIGKILL')
}

function claudeCommand() {
  const local = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude')
  return process.env.PC_BRIDGE_CLAUDE ?? (existsSync(local) ? local : 'claude')
}

function claudeVersion() {
  return new Promise(done => execFile(claudeCommand(), ['--version'], { timeout: 30_000, windowsHide: true }, (error, stdout) => done(error ? null : String(stdout).trim().slice(0, 60))))
}

let codexEntryCache
function codexEntry() {
  if (codexEntryCache !== undefined) return codexEntryCache
  codexEntryCache = null
  if (process.env.PC_BRIDGE_CODEX_JS && existsSync(process.env.PC_BRIDGE_CODEX_JS)) return (codexEntryCache = process.env.PC_BRIDGE_CODEX_JS)
  try {
    const entry = join(execSync('npm root -g', { encoding: 'utf8', windowsHide: true, timeout: 30_000 }).trim(), '@openai', 'codex', 'bin', 'codex.js')
    if (existsSync(entry)) codexEntryCache = entry
  } catch {}
  return codexEntryCache
}

function codexVersion() {
  const entry = codexEntry()
  if (!entry) return Promise.resolve(null)
  return new Promise(done => execFile(process.execPath, [entry, '--version'], { timeout: 30_000, windowsHide: true }, (error, stdout) => done(error ? null : String(stdout).trim().slice(0, 60))))
}

const languageServer = () => join(antigravityApp, 'resources', 'bin', process.platform === 'win32' ? 'language_server.exe' : 'language_server')

async function loadSharp() {
  try { return (await import('sharp')).default } catch { return null }
}

/** Runs a program, feeding `input` on stdin; asks `onTick` every few seconds whether to keep going. */
function run(command, args, { cwd, input = '', env, onTick, timeoutMs = jobTimeoutMs }) {
  return new Promise(done => {
    const child = spawn(command, args, { cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, ...env } })
    let stdout = ''
    let stderr = ''
    let stopped = null
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4_000) })
    const stop = reason => { if (!stopped) { stopped = reason; killTree(child) } }
    const timer = setTimeout(() => stop('timeout'), timeoutMs)
    const ticker = onTick ? setInterval(() => { void onTick().then(keep => { if (!keep) stop('cancelled') }).catch(() => {}) }, busyMs) : null
    const finish = (code, extra) => { clearTimeout(timer); if (ticker) clearInterval(ticker); done({ stdout, stderr: extra ?? stderr, stopped, code }) }
    child.once('error', error => finish(-1, error.message))
    child.once('close', code => finish(code))
    child.stdin.end(input)
  })
}

const lastLine = text => String(text ?? '').trim().split('\n').pop()?.slice(0, 300) ?? ''

async function claudeDraw(job, outDir, state, onTick) {
  const result = await run(claudeCommand(), claudeArgs({ model: claudeModel }), { cwd: outDir, input: drawPrompt(job), env: { CLAUDE_CODE_ENTRYPOINT: 'pc-bridge' }, onTick })
  if (result.stopped) return { stopped: result.stopped }
  const output = parseClaudeOutput(result.stdout)
  const { width, height } = canvasSize(job.aspect)
  for (const [index, svg] of extractSvgs(output.reply, job.count).entries()) {
    try {
      await state.sharp(Buffer.from(svg), { density: 96, limitInputPixels: 40_000_000 })
        .resize(width, height, { fit: 'contain', background: '#ffffff' }).flatten({ background: '#ffffff' }).png({ compressionLevel: 9 })
        .toFile(join(outDir, `drawing-${index + 1}.png`))
    } catch (error) { await log(`drawing ${index + 1} for ${job.id} could not be rendered: ${error.message}`) }
  }
  const failure = result.code !== 0 && !output.reply ? `Claude Code could not run on the PC${result.stderr ? `: ${lastLine(result.stderr)}` : '.'}` : null
  return { note: replyNote(output.reply), costUsd: output.costUsd, failure }
}

async function chatgptMake(job, outDir, sourcePath, onTick) {
  const entry = codexEntry()
  if (!entry) return { failure: 'Codex is not installed on the PC (npm install -g @openai/codex, then codex login).' }
  const result = await run(process.execPath, codexArgs({ entry, outDir, sourcePath }), { cwd: outDir, input: codexPrompt(job, Boolean(sourcePath)), onTick })
  if (result.stopped) return { stopped: result.stopped }
  const events = parseCodexEvents(result.stdout)
  if (events.threadId) {
    const folder = join(codexImages, events.threadId)
    for (const file of await imageFiles(folder)) await copyFile(file.path, join(outDir, `chatgpt-${basename(file.path)}`))
    await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
  let failure = null
  if (result.code !== 0 || events.error) failure = /login|auth|sign in/i.test(`${events.error} ${result.stderr}`) ? 'Codex is not signed in on the PC. Run codex login and sign in with ChatGPT.' : `ChatGPT could not make it${events.error ? `: ${events.error.slice(0, 300)}` : result.stderr ? `: ${lastLine(result.stderr)}` : '.'}`
  return { note: replyNote(events.reply), costUsd: null, failure }
}

async function antigravityHubs() {
  const folder = join(antigravityData, 'daemon')
  let names = []
  try { names = (await readdir(folder)).filter(name => /^hub_\d+\.json$/.test(name)) } catch { return [] }
  const hubs = []
  for (const name of names) {
    try {
      const path = join(folder, name)
      hubs.push({ ...JSON.parse(await readFile(path, 'utf8')), mtime: (await stat(path)).mtimeMs })
    } catch {}
  }
  return hubs
}

/** The running Antigravity hub, opening Antigravity first when it is closed (its agent only runs inside the app). */
async function antigravityHub() {
  let hub = pickHub(await antigravityHubs(), isAlive)
  if (hub) return hub
  const app = join(antigravityApp, process.platform === 'win32' ? 'Antigravity.exe' : 'antigravity')
  if (!existsSync(app)) return null
  await log('opening Antigravity for a Gemini picture')
  spawn(app, [], { detached: true, stdio: 'ignore', windowsHide: false }).unref()
  for (let waited = 0; waited < 120_000 && !hub; waited += 2_000) {
    await sleep(2_000)
    hub = pickHub(await antigravityHubs(), isAlive)
  }
  if (hub) await sleep(5_000)
  return hub
}

async function geminiMake(job, outDir, sourcePath, onTick) {
  if (!existsSync(languageServer())) return { failure: 'Antigravity is not installed on the PC.' }
  const hub = await antigravityHub()
  if (!hub) return { failure: 'Antigravity did not start on the PC. Open it once and sign in with Google.' }
  const env = { ANTIGRAVITY_LS_ADDRESS: `127.0.0.1:${hub.httpPort}`, ANTIGRAVITY_CSRF_TOKEN: hub.csrfToken }
  const started = await run(languageServer(), ['agentapi', 'new-conversation', `--model=${antigravityModel}`, '--title=the library picture', antigravityPrompt(job, sourcePath)], { cwd: outDir, env, timeoutMs: 90_000 })
  const { conversationId, error } = parseAgentApi(started.stdout)
  if (!conversationId) return { failure: `Antigravity could not start: ${(error ?? lastLine(started.stderr)) || 'no answer'}` }
  const brain = join(antigravityData, 'brain', conversationId)
  const deadline = Date.now() + jobTimeoutMs
  let lastCount = 0
  let steadySince = Date.now()
  let lastTick = 0
  while (Date.now() < deadline) {
    await sleep(2_000)
    if (Date.now() - lastTick >= busyMs) { lastTick = Date.now(); if (!await onTick().catch(() => true)) return { stopped: 'cancelled' } }
    const files = await imageFiles(brain)
    if (files.length !== lastCount) { lastCount = files.length; steadySince = Date.now() }
    if (lastCount >= job.count && Date.now() - steadySince > 4_000) break
    if (lastCount > 0 && Date.now() - steadySince > 90_000) break
  }
  for (const file of await imageFiles(brain)) await copyFile(file.path, join(outDir, `gemini-${basename(file.path)}`))
  return { note: null, costUsd: null, failure: lastCount ? null : 'Gemini did not make a picture within 8 minutes. Check the Antigravity window on the PC.' }
}

async function fetchSource(settings, job, outDir) {
  const response = await fetch(`${settings.origin}/api/pc-images/sync?source=${job.id}`, { headers: { Authorization: `Bearer ${settings.token}` }, signal: AbortSignal.timeout(60_000) })
  if (!response.ok) return null
  const type = response.headers.get('content-type') ?? 'image/png'
  const path = join(outDir, `source.${type.includes('jpeg') ? 'jpg' : type.includes('webp') ? 'webp' : 'png'}`)
  await writeFile(path, Buffer.from(await response.arrayBuffer()))
  return path
}

async function makePictures(job, state, settings, sync) {
  const outDir = join(home, 'jobs', job.id)
  const picturesDir = join(outDir, 'out')
  await mkdir(picturesDir, { recursive: true })
  await log(`starting ${job.id} (${job.engine}, ${job.count} x ${job.aspect}${job.source ? ', edit' : ''}): ${job.prompt.slice(0, 120)}`)
  const onTick = async () => (await sync({ wantJob: false })).keepGoing !== false
  const sourcePath = job.source && job.engine !== 'claude' ? await fetchSource(settings, job, outDir) : null
  const made = job.engine === 'chatgpt' ? await chatgptMake(job, picturesDir, sourcePath, onTick)
    : job.engine === 'gemini' ? await geminiMake(job, picturesDir, sourcePath, onTick)
      : await claudeDraw(job, picturesDir, state, onTick)
  if (made.stopped === 'cancelled') { await log(`${job.id} was cancelled on the site`); return null }
  const images = await collectImages(picturesDir, job.count)
  let error = null
  if (!images.length) error = made.stopped === 'timeout' ? 'It took longer than 8 minutes, so the PC stopped it.' : made.failure ?? (made.note ? `No picture came back. It said: ${made.note.slice(0, 400)}` : 'No picture came back.')
  await log(`${job.id} finished: ${images.length} picture(s)${error ? `, ${error}` : ''}${made.costUsd ? `, $${made.costUsd.toFixed(3)}` : ''}`)
  setTimeout(() => { void rm(outDir, { recursive: true, force: true }) }, 60_000)
  return { id: job.id, status: images.length ? 'done' : 'failed', note: made.note ?? null, error, costUsd: made.costUsd ?? null, images }
}

/** Codex paints one picture from a prompt and a picture to work from; returns the newest picture it made, or why not. */
async function codexPicture(prompt, sourcePath, outDir, onTick) {
  const entry = codexEntry()
  if (!entry) return { failure: 'Codex is not installed on the PC (npm install -g @openai/codex, then codex login).' }
  const result = await run(process.execPath, codexArgs({ entry, outDir, sourcePath }), { cwd: outDir, input: prompt, onTick })
  if (result.stopped) return { stopped: result.stopped }
  const events = parseCodexEvents(result.stdout)
  let file = null
  if (events.threadId) {
    const folder = join(codexImages, events.threadId)
    const made = await imageFiles(folder)
    if (made.length) { file = join(outDir, `painted-${Date.now()}-${basename(made.at(-1).path)}`); await copyFile(made.at(-1).path, file) }
    await rm(folder, { recursive: true, force: true }).catch(() => {})
  }
  if (file) return { file }
  if (result.code !== 0 || events.error) return { failure: /login|auth|sign in/i.test(`${events.error} ${result.stderr}`) ? 'Codex is not signed in on the PC. Run codex login and sign in with ChatGPT.' : `ChatGPT could not paint it${events.error ? `: ${events.error.slice(0, 300)}` : result.stderr ? `: ${lastLine(result.stderr)}` : '.'}` }
  return { failure: events.reply ? `No picture came back. It said: ${events.reply.slice(0, 300)}` : 'No picture came back.' }
}

/**
 * A Short Track Showdown paint job: Claude Code writes the art direction for the driver's words (or refuses what is
 * not about paint), ChatGPT paints it on the vehicle's layout sheet, and the painted panels are squared up to the layout.
 */
async function makePaint(job, state, sync) {
  const outDir = join(home, 'jobs', job.id)
  await mkdir(outDir, { recursive: true })
  const layout = job.layout === 'truck' ? 'truck' : 'car'
  await log(`starting paint ${job.id} (${layout}): ${job.prompt.slice(0, 120)}`)
  const onTick = async () => (await sync({ wantJob: false })).keepGoing !== false
  const done = result => { setTimeout(() => { void rm(outDir, { recursive: true, force: true }) }, 60_000); return { id: job.id, note: null, error: null, costUsd: null, images: [], ...result } }
  const failed = async error => { await log(`paint ${job.id} failed: ${error}`); return done({ status: 'failed', error }) }
  if (!state.sharp) return failed('The PC is missing its picture tools (sharp).')
  let manifest
  try { manifest = JSON.parse(await readFile(join(paintLayouts, 'layouts.json'), 'utf8')) } catch { return failed('The PC has no paint layouts yet. Update its copy of the site.') }
  const sheet = join(paintLayouts, `${layout}.png`)
  if (!existsSync(sheet)) return failed('The PC has no paint layout for this vehicle yet. Update its copy of the site.')

  const asked = await run(claudeCommand(), claudeArgs({ model: claudeModel }), { cwd: outDir, input: briefPrompt({ prompt: job.prompt, layout }), env: { CLAUDE_CODE_ENTRYPOINT: 'pc-bridge' }, onTick, timeoutMs: 4 * 60_000 })
  if (asked.stopped === 'cancelled') { await log(`paint ${job.id} was cancelled on the site`); return null }
  const director = parseClaudeOutput(asked.stdout), brief = parseBrief(director.reply)
  if (!brief) return failed(asked.stopped === 'timeout' ? 'Claude Code took too long to write the art direction.' : `Claude Code could not write the art direction${asked.stderr ? `: ${lastLine(asked.stderr)}` : '.'}`)
  if (brief.refused) {
    await log(`paint ${job.id} refused: ${brief.message}`)
    return done({ status: 'failed', error: brief.message || PAINT_REFUSAL, costUsd: director.costUsd, paint: { refused: true, message: brief.message || PAINT_REFUSAL } })
  }

  let painted = null, problem = null, body = null
  for (let attempt = 0; attempt < 2 && !painted; attempt++) {
    const picture = await codexPicture(paintPrompt(brief, layout), sheet, outDir, onTick)
    if (picture.stopped === 'cancelled') { await log(`paint ${job.id} was cancelled on the site`); return null }
    if (picture.stopped === 'timeout') { problem = 'ChatGPT took longer than 8 minutes, so the PC stopped it.'; break }
    if (!picture.file) { problem = picture.failure; break }
    const squared = await squareUp(state.sharp, picture.file, manifest, layout)
    if (squared.kept) { painted = squared.buffer; body = squared.body }
    else { problem = 'The painter did not keep to the paint layout.'; await log(`paint ${job.id}: layout not kept (sheet ${squared.check.gutter.toFixed(2)}, painted ${squared.check.painted}), ${attempt ? 'giving up' : 'painting again'}`) }
  }
  if (!painted) return failed(problem ?? 'No picture came back.')
  await log(`paint ${job.id} finished: ${brief.name}, ${Math.round(painted.length / 1024)} KB${director.costUsd ? `, $${director.costUsd.toFixed(3)}` : ''}`)
  return done({
    status: 'done', note: brief.message || null, costUsd: director.costUsd,
    images: [{ type: 'image/webp', data: painted.toString('base64') }],
    paint: { refused: false, name: brief.name, message: brief.message, primary: body ?? brief.primary, secondary: brief.secondary, accent: brief.accent, num: brief.num },
  })
}

/**
 * A genealogy research job: Codex (ChatGPT) searches the web read-only in its own folder under
 * %LOCALAPPDATA%\pc-bridge\jobs, deleted as soon as it ends. The answer is checked here (denied or unseen sites dropped,
 * contact details stripped) before it goes to the site, which checks it again. Only the job id and mode are logged.
 */
async function makeResearch(job, sync) {
  const entry = codexEntry()
  const base = { id: job.id, note: null, costUsd: null, images: [] }
  if (!entry) return { ...base, status: 'failed', error: 'Codex is not installed on the PC (npm install -g @openai/codex, then codex login).' }
  const jobDir = join(home, 'jobs', job.id)
  await mkdir(jobDir, { recursive: true })
  await log(`starting research ${job.id} (${job.research?.mode === 'search' ? 'search' : 'person'})`)
  const onTick = async () => (await sync({ wantJob: false })).keepGoing !== false
  let result
  try {
    await writeFile(join(jobDir, 'schema.json'), JSON.stringify(contract.schema))
    result = await run(process.execPath, genealogyArgs({ entry, jobDir }), { cwd: jobDir, input: researchPrompt(job.research ?? {}), onTick, timeoutMs: Math.min(Number(job.timeoutMs) || researchTimeoutMs, researchTimeoutMs) })
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => {})
  }
  if (result.stopped === 'cancelled') { await log(`research ${job.id} was cancelled on the site`); return null }
  if (result.stopped === 'timeout') { await log(`research ${job.id} timed out`); return { ...base, status: 'failed', error: 'The research took longer than 15 minutes, so the PC stopped it.' } }
  const events = parseResearchEvents(result.stdout)
  if (events.usageLimit) { await log(`research ${job.id} hit the ChatGPT usage limit`); return { ...base, status: 'failed', error: 'ChatGPT usage limit reached.', usageLimit: { retryAfterMs: Math.round(events.retryAfterMs ?? 3_600_000) } } }
  const research = sanitizeLocal(finalJson(events.final), { seenDomains: events.seenDomains })
  if (!research) {
    const signedOut = /login|auth|sign in/i.test(`${events.error ?? ''} ${result.stderr}`)
    await log(`research ${job.id} returned no usable answer`)
    return { ...base, status: 'failed', error: signedOut ? 'Codex is not signed in on the PC. Run codex login and sign in with ChatGPT.' : 'The research returned no usable answer.' }
  }
  await log(`research ${job.id} finished (${events.searches.length} searches)`)
  return { ...base, status: 'done', error: null, research }
}

/**
 * An Excel workbench question: Claude Code (no tools) or Codex (read-only, no web search) answers from the workbook
 * structure the site sent (formulas, rules, names, macro code; never cell values), in a folder deleted when it ends.
 * Only the job id and engine are logged.
 */
async function makeExcel(job, sync) {
  const base = { id: job.id, note: null, costUsd: null, images: [] }
  const jobDir = join(home, 'jobs', job.id)
  await mkdir(jobDir, { recursive: true })
  await log(`starting excel ${job.id} (${job.engine})`)
  const onTick = async () => (await sync({ wantJob: false })).keepGoing !== false
  try {
    if (job.engine === 'chatgpt') {
      const entry = codexEntry()
      if (!entry) return { ...base, status: 'failed', error: 'Codex is not installed on the PC (npm install -g @openai/codex, then codex login).' }
      await writeFile(join(jobDir, 'schema.json'), JSON.stringify(job.excel?.schema ?? {}))
      const result = await run(process.execPath, excelCodexArgs({ entry, jobDir }), { cwd: jobDir, input: excelPrompt(job), onTick, timeoutMs: excelTimeoutMs })
      if (result.stopped === 'cancelled') { await log(`excel ${job.id} was cancelled on the site`); return null }
      if (result.stopped === 'timeout') return { ...base, status: 'failed', error: 'ChatGPT took longer than 6 minutes, so the PC stopped it.' }
      const read = codexExcelResult(result.stdout, result.stderr)
      await log(`excel ${job.id} finished${read.error ? `: ${read.error}` : ''}`)
      return read.answer ? { ...base, status: 'done', error: null, excel: read.answer } : { ...base, status: 'failed', error: read.error }
    }
    const result = await run(claudeCommand(), excelClaudeArgs({ model: claudeModel }), { cwd: jobDir, input: excelPrompt(job), env: { CLAUDE_CODE_ENTRYPOINT: 'pc-bridge' }, onTick, timeoutMs: excelTimeoutMs })
    if (result.stopped === 'cancelled') { await log(`excel ${job.id} was cancelled on the site`); return null }
    if (result.stopped === 'timeout') return { ...base, status: 'failed', error: 'Claude Code took longer than 6 minutes, so the PC stopped it.' }
    const read = claudeExcelResult(result.stdout, result.stderr, result.code)
    await log(`excel ${job.id} finished${read.error ? `: ${read.error}` : ''}`)
    return read.answer ? { ...base, status: 'done', error: null, costUsd: read.costUsd, excel: read.answer } : { ...base, status: 'failed', costUsd: read.costUsd, error: read.error }
  } finally {
    await rm(jobDir, { recursive: true, force: true }).catch(() => {})
  }
}

/** Keeps the TikTok studio's worker running next to this one. It ends when this process ends. */
const tiktok = { busy: false }
function startTikTokWorker() {
  const child = fork(join(root, 'scripts', 'pc-bridge', 'tiktok-worker.mjs'), [], { windowsHide: true, stdio: ['ignore', 'ignore', 'ignore', 'ipc'] })
  child.on('message', message => { tiktok.busy = Boolean(message?.busy) })
  child.on('error', error => { void log(`TikTok worker: ${error.message}`) })
  child.on('exit', code => { tiktok.busy = false; void log(`TikTok worker stopped (${code}); starting it again in a minute`); setTimeout(startTikTokWorker, 60_000) })
}

async function main() {
  if (!await holdLock()) { if (process.stdout.isTTY) console.log('The image worker is already running on this PC.'); return }
  const settings = readHostSettings(process.env.PC_BRIDGE_ROOT ?? root)
  if (!settings) { await log(`no AXIOM_RADAR_TOKEN in ${root}\\.env or the environment; stopping`); process.exit(1) }
  const state = { busy: null, claude: await claudeVersion(), sharp: await loadSharp(), codex: await codexVersion(), lastCheck: Date.now(), code: await codeStamp(), codeCheck: Date.now() }
  const engines = () => [
    state.claude && state.sharp ? 'claude' : null,
    codexEntry() && existsSync(join(homedir(), '.codex', 'auth.json')) ? 'chatgpt' : null,
    existsSync(languageServer()) && existsSync(join(homedir(), '.gemini', 'oauth_creds.json')) ? 'gemini' : null,
    codexEntry() && existsSync(join(homedir(), '.codex', 'auth.json')) && codexSupportsResearch(state.codex) ? 'genealogy' : null,
    state.claude || (codexEntry() && existsSync(join(homedir(), '.codex', 'auth.json'))) ? 'excel' : null,
  ].filter(Boolean)
  await log(`image worker ${version} started (pid ${process.pid}, ${state.claude ?? 'Claude Code not found'}, engines: ${engines().join(', ') || 'none'}, site ${settings.origin})`)

  startTikTokWorker()

  const sync = async ({ wantJob, result }) => {
    const report = { host: hostname().slice(0, 80), version, claude: state.claude, engines: engines(), busy: state.busy }
    const response = await fetch(`${settings.origin}/api/pc-images/sync`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${settings.token}` },
      body: JSON.stringify({ report, ...(result ? { result } : {}), wantJob }),
      signal: AbortSignal.timeout(result ? 120_000 : 20_000),
    })
    const body = await response.json().catch(() => ({}))
    if (!response.ok) throw new Error(body.error ?? `HTTP ${response.status}`)
    return body
  }

  let failures = 0
  for (;;) {
    try {
      const { job } = await sync({ wantJob: engines().length > 0 })
      failures = 0
      if (job) {
        state.busy = job.id
        let result = null
        try { result = job.kind === 'excel' ? await makeExcel(job, sync) : job.kind === 'genealogy' ? await makeResearch(job, sync) : job.kind === 'paint' ? await makePaint(job, state, sync) : await makePictures(job, state, settings, sync) }
        catch (error) { result = { id: job.id, status: 'failed', note: null, error: `The PC hit an error: ${String(error.message).slice(0, 300)}`, costUsd: null, images: [] }; await log(`${job.id} crashed: ${error.stack ?? error.message}`) }
        state.busy = null
        if (result) {
          for (let attempt = 0; attempt < 3; attempt++) {
            try { await sync({ wantJob: false, result }); break }
            catch (error) { await log(`sending ${job.id} failed (attempt ${attempt + 1}): ${error.message}`); await sleep(5_000) }
          }
        }
        continue
      }
    } catch (error) {
      failures++
      if (failures === 1 || failures % 30 === 0) await log(`site check-in failed (${failures} in a row): ${error.message}`)
    }
    await sleep(failures ? Math.min(60_000, idleMs * 2 ** Math.min(failures, 4)) : idleMs)
    if (Date.now() - state.lastCheck > 10 * 60_000) { state.lastCheck = Date.now(); state.claude = await claudeVersion() ?? state.claude; codexEntryCache = undefined; state.codex = await codexVersion() ?? state.codex }
    if (!state.busy && !tiktok.busy && Date.now() - state.codeCheck > 60_000) {
      state.codeCheck = Date.now()
      if (await codeStamp() !== state.code) { await log(`worker files changed on disk; stopping so the scheduled task starts the new version`); process.exit(0) }
    }
  }
}

process.on('unhandledRejection', error => { void log(`unhandled: ${error?.stack ?? error}`) })
await main()
