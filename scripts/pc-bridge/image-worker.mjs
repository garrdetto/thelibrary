import { spawn, execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, rm, stat, rename } from 'node:fs/promises'
import { createServer } from 'node:net'
import { homedir, hostname } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readHostSettings } from '../axiom-tracker/host-link.mjs'
import { canvasSize, claudeArgs, claudePrompt, collectImages, extractSvgs, mcpConfigJson, parseClaudeOutput, replyNote } from './image-job.mjs'

const version = '1.0.0'
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
const home = join(process.env.LOCALAPPDATA ?? join(homedir(), 'AppData', 'Local'), 'pc-bridge')
const logFile = join(home, 'image-worker.log')
const lockPort = Number(process.env.PC_BRIDGE_PORT ?? 8797)
const aiBridges = process.env.PC_BRIDGE_AI_BRIDGES ?? 'C:/dev/ai-bridges/server.mjs'
const model = process.env.PC_BRIDGE_MODEL ?? 'sonnet'
const idleMs = 4_000
const busyMs = 5_000
const jobTimeoutMs = 8 * 60_000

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

function claudeCommand() {
  const local = join(homedir(), '.local', 'bin', process.platform === 'win32' ? 'claude.exe' : 'claude')
  return process.env.PC_BRIDGE_CLAUDE ?? (existsSync(local) ? local : 'claude')
}

function claudeVersion() {
  return new Promise(done => execFile(claudeCommand(), ['--version'], { timeout: 30_000, windowsHide: true }, (error, stdout) => done(error ? null : String(stdout).trim().slice(0, 60))))
}

async function loadSharp() {
  try { return (await import('sharp')).default } catch { return null }
}

function killTree(child) {
  if (!child.pid) return
  if (process.platform === 'win32') execFile('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }, () => {})
  else child.kill('SIGKILL')
}

function runClaude(job, outDir, onTick) {
  return new Promise(done => {
    const args = claudeArgs({ engine: job.engine, mcpConfig: mcpConfigJson(aiBridges), model, maxTurns: 6 + job.count * 3 })
    const child = spawn(claudeCommand(), args, { cwd: outDir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'pc-bridge' } })
    let stdout = ''
    let stderr = ''
    let stopped = null
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4_000) })
    const stop = reason => { if (!stopped) { stopped = reason; killTree(child) } }
    const timer = setTimeout(() => stop('timeout'), jobTimeoutMs)
    const ticker = setInterval(() => { void onTick().then(keep => { if (!keep) stop('cancelled') }).catch(() => {}) }, busyMs)
    child.once('error', error => { clearTimeout(timer); clearInterval(ticker); done({ stdout, stderr: error.message, stopped, code: -1 }) })
    child.once('close', code => { clearTimeout(timer); clearInterval(ticker); done({ stdout, stderr, stopped, code }) })
    child.stdin.end(claudePrompt(job, outDir))
  })
}

async function renderDrawings(sharp, reply, job, outDir) {
  if (!sharp) return 0
  const { width, height } = canvasSize(job.aspect)
  let made = 0
  for (const [index, svg] of extractSvgs(reply, job.count).entries()) {
    try {
      await sharp(Buffer.from(svg), { density: 96, limitInputPixels: 40_000_000 })
        .resize(width, height, { fit: 'contain', background: '#ffffff' })
        .flatten({ background: '#ffffff' })
        .png({ compressionLevel: 9 })
        .toFile(join(outDir, `drawing-${index + 1}.png`))
      made++
    } catch (error) {
      await log(`drawing ${index + 1} for ${job.id} could not be rendered: ${error.message}`)
    }
  }
  return made
}

async function makePictures(job, state, sync) {
  const outDir = join(home, 'jobs', job.id)
  await mkdir(outDir, { recursive: true })
  await log(`starting ${job.id} (${job.engine}, ${job.count} x ${job.aspect}): ${job.prompt.slice(0, 120)}`)
  const run = await runClaude(job, outDir, async () => (await sync({ wantJob: false })).keepGoing !== false)
  if (run.stopped === 'cancelled') { await log(`${job.id} was cancelled on the site`); return null }
  const output = parseClaudeOutput(run.stdout)
  let images = []
  let note = null
  if (job.engine === 'gemini') {
    images = await collectImages(outDir, job.count)
    note = replyNote(output.reply)
  } else {
    await renderDrawings(state.sharp, output.reply, job, outDir)
    images = await collectImages(outDir, job.count)
    note = replyNote(output.reply)
  }
  let error = null
  if (!images.length) {
    if (run.stopped === 'timeout') error = 'Claude took longer than 8 minutes, so the PC stopped it.'
    else if (run.code !== 0 && !output.reply) error = `Claude Code could not run on the PC${run.stderr ? `: ${run.stderr.trim().split('\n').pop().slice(0, 300)}` : '.'}`
    else if (job.engine === 'gemini' && !process.env.GEMINI_API_KEY && !process.env.GOOGLE_API_KEY) error = 'The PC has no GEMINI_API_KEY user variable, so Gemini could not paint. Add one, or choose "Claude draws it".'
    else error = note ? `No picture came back. Claude said: ${note.slice(0, 400)}` : 'No picture came back from Claude.'
  }
  await log(`${job.id} finished: ${images.length} picture(s)${error ? `, ${error}` : ''}${output.costUsd ? `, $${output.costUsd.toFixed(3)}` : ''}`)
  const result = { id: job.id, status: images.length ? 'done' : 'failed', note, error, costUsd: output.costUsd, images }
  if (images.length) setTimeout(() => { void rm(outDir, { recursive: true, force: true }) }, 60_000)
  return result
}

async function main() {
  if (!await holdLock()) { if (process.stdout.isTTY) console.log('The image worker is already running on this PC.'); return }
  const settings = readHostSettings(process.env.PC_BRIDGE_ROOT ?? root)
  if (!settings) { await log(`no AXIOM_RADAR_TOKEN in ${root}\\.env or the environment; stopping`); process.exit(1) }
  const state = { busy: null, claude: await claudeVersion(), sharp: await loadSharp(), lastReport: 0 }
  const engines = () => [state.claude && state.sharp ? 'claude' : null, state.claude && existsSync(aiBridges) && (process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY) ? 'gemini' : null].filter(Boolean)
  await log(`image worker ${version} started (pid ${process.pid}, ${state.claude ?? 'Claude Code not found'}, engines: ${engines().join(', ') || 'none'}, site ${settings.origin})`)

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
      const { job } = await sync({ wantJob: Boolean(state.claude) })
      failures = 0
      if (job) {
        state.busy = job.id
        let result = null
        try { result = await makePictures(job, state, sync) }
        catch (error) { result = { id: job.id, status: 'failed', note: null, error: `The PC hit an error: ${String(error.message).slice(0, 300)}`, costUsd: null, images: [] }; await log(`${job.id} crashed: ${error.stack ?? error.message}`) }
        state.busy = null
        if (result) {
          for (let attempt = 0; attempt < 3; attempt++) {
            try { await sync({ wantJob: false, result }); break }
            catch (error) { await log(`sending ${job.id} failed (attempt ${attempt + 1}): ${error.message}`); await new Promise(next => setTimeout(next, 5_000)) }
          }
        }
        continue
      }
    } catch (error) {
      failures++
      if (failures === 1 || failures % 30 === 0) await log(`site check-in failed (${failures} in a row): ${error.message}`)
    }
    await new Promise(next => setTimeout(next, failures ? Math.min(60_000, idleMs * 2 ** Math.min(failures, 4)) : idleMs))
    if (Date.now() - state.lastReport > 10 * 60_000) { state.lastReport = Date.now(); state.claude = await claudeVersion() ?? state.claude }
  }
}

process.on('unhandledRejection', error => { void log(`unhandled: ${error?.stack ?? error}`) })
await main()
