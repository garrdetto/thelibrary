// Paints the AI field's real iconic schemes as paint sheets, on the owner's PC (Claude Code and Codex signed in):
//   node_modules/.bin/tsx modules-src/shorttrack/tools/field-skins.mts <outDir> [scheme ...]
// then tools/field-sheets.mts <outDir> publishes them into the module.
// For every car in FieldRefs.ts: Claude Code looks the real car up on the web and describes its paint, then (per paint
// layout, car and truck) Claude Code writes the art direction and ChatGPT (Codex) paints the layout sheet, which is
// squared up like any paint job. Sheets that already exist are skipped, so it can be run again after a stop.
import { spawn } from 'node:child_process'
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join, resolve } from 'node:path'
import sharp from 'sharp'
import { dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { FIELD_REFS } from '../shared/FieldRefs'
import { claudeArgs, codexArgs, parseClaudeOutput, parseCodexEvents } from '../../../scripts/pc-bridge/image-job.mjs'
import { briefPrompt, paintPrompt, parseBrief, squareUp } from '../../../scripts/pc-bridge/paint-job.mjs'

const [outArg, ...only] = process.argv.slice(2)
const outDir = resolve(outArg ?? 'field-sheets')
const work = join(outDir, '_work')
mkdirSync(work, { recursive: true })
const layoutsDir = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..', 'scripts', 'pc-bridge', 'paint-layouts')
const manifest = JSON.parse(readFileSync(join(layoutsDir, 'layouts.json'), 'utf8'))
const claude = join(homedir(), '.local', 'bin', 'claude.exe')
const codexEntry = join(process.env.APPDATA ?? '', 'npm', 'node_modules', '@openai', 'codex', 'bin', 'codex.js')
const logFile = join(outDir, 'field-skins.log')
const log = (line: string) => { const text = `${new Date().toISOString()} ${line}`; console.log(text); appendFileSync(logFile, text + '\n') }

function run(command: string, args: string[], input: string, timeoutMs: number): Promise<{ code: number | null; stdout: string; stderr: string; timedOut: boolean }> {
  return new Promise(done => {
    const child = spawn(command, args, { cwd: work, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'], env: { ...process.env, CLAUDE_CODE_ENTRYPOINT: 'pc-bridge' } })
    let stdout = '', stderr = '', timedOut = false
    child.stdout.on('data', chunk => { stdout += chunk })
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-3000) })
    const timer = setTimeout(() => { timedOut = true; spawn('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true }) }, timeoutMs)
    child.on('close', code => { clearTimeout(timer); done({ code, stdout, stderr, timedOut }) })
    child.on('error', error => { clearTimeout(timer); done({ code: -1, stdout, stderr: String(error), timedOut }) })
    child.stdin.end(input)
  })
}

const researchArgs = ['-p', '--output-format', 'json', '--model', 'sonnet', '--tools', 'WebSearch,WebFetch', '--allowedTools', 'WebSearch,WebFetch', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--no-session-persistence', '--max-turns', '14', '--strict-mcp-config']

async function research(ref: string): Promise<string> {
  const prompt = [
    `Look up this race car's paint scheme on the web (photos and descriptions): ${ref}.`,
    'Then describe the paint as a painter would need it to repaint the car exactly, in plain sentences:',
    '- the base colour and every other colour, each with a best-guess hex value;',
    '- every stripe, band, swoosh, flame and panel: where it starts and ends along the car (front bumper, front wheel, door, rear wheel, rear bumper), how high it sits (rocker, mid-door, beltline, roof), its shape, thickness and colour;',
    '- the hood, roof and rear deck seen from above: colours, stripes and what sits where;',
    '- the main sponsor: the exact wording of its logo, the logo\'s shape and colours, and every place it appears (hood, rear quarter panels, rear deck or bumper);',
    '- the four to eight most visible associate sponsor decals, each with its exact wording, colours and place;',
    '- the race number\'s colours (fill, outline, shadow) and whether it is slanted.',
    'Leave tobacco brands out: where the car carries one (a cigarette-brand series decal, for example), call it a plain racing series decal instead.',
    'Answer with the description only, 170 to 320 words. No links, no lists of sources, no code, no markup.',
  ].join('\n')
  const out = await run(claude, researchArgs, prompt, 6 * 60_000)
  const reply = parseClaudeOutput(out.stdout)
  return reply.reply.replace(/\s+\n/g, '\n').trim().slice(0, 2600)
}

async function direct(ref: string, notes: string, layout: 'car' | 'truck') {
  const prompt = [
    `Recreate exactly, as on the real car, the paint scheme of ${ref}${layout === 'truck' ? ', carried over to this race truck' : ''}.`,
    'Keep every real sponsor logo where the real car has it, in its real colours and lettering. Leave tobacco brands off (a plain racing series decal goes in their place). Do not paint the race number, and do not letter the driver\'s name.',
    notes ? `What the real car looks like:\n${notes}` : '',
  ].filter(Boolean).join('\n')
  const out = await run(claude, claudeArgs({ model: 'sonnet' }), briefPrompt({ prompt, layout }), 4 * 60_000)
  return parseBrief(parseClaudeOutput(out.stdout).reply)
}

async function paint(brief: NonNullable<ReturnType<typeof parseBrief>>, layout: 'car' | 'truck') {
  const out = await run(process.execPath, codexArgs({ entry: codexEntry, outDir: work, sourcePath: join(layoutsDir, `${layout}.png`) }), paintPrompt(brief, layout), 8 * 60_000)
  const events = parseCodexEvents(out.stdout)
  if (!events.threadId) return { error: out.timedOut ? 'timed out' : (events.error ?? out.stderr.split('\n').pop() ?? 'no thread') }
  const folder = join(homedir(), '.codex', 'generated_images', events.threadId)
  let names: string[] = []
  try { names = readdirSync(folder).filter(name => /\.(png|jpe?g|webp)$/i.test(name)) } catch {}
  if (!names.length) return { error: events.error ?? `no picture: ${events.reply.slice(0, 200)}` }
  const raw = join(work, `raw-${Date.now()}.png`)
  copyFileSync(join(folder, names.at(-1)!), raw)
  rmSync(folder, { recursive: true, force: true })
  return { raw }
}

const refs = FIELD_REFS.filter(ref => !only.length || only.includes(ref.scheme))
log(`painting ${refs.length} schemes into ${outDir}`)
let made = 0, failed = 0
for (const ref of refs) {
  const notesFile = join(outDir, `${ref.scheme}.notes.txt`)
  let notes = existsSync(notesFile) ? readFileSync(notesFile, 'utf8') : ''
  for (const layout of ['car', 'truck'] as const) {
    const file = join(outDir, `${ref.scheme}-${layout}.webp`)
    if (existsSync(file)) continue
    try {
      if (!notes) {
        notes = await research(ref.ref)
        if (notes.length > 120) writeFileSync(notesFile, notes)
        log(`${ref.scheme}: looked up (${notes.length} characters)`)
      }
      const brief = await direct(ref.ref, notes, layout)
      if (!brief || brief.refused) { failed++; log(`${ref.scheme}-${layout}: no art direction${brief?.refused ? ` (${brief.message})` : ''}`); continue }
      let done = false
      for (let attempt = 0; attempt < 2 && !done; attempt++) {
        const picture = await paint(brief, layout)
        if (!('raw' in picture) || !picture.raw) { log(`${ref.scheme}-${layout}: ${picture.error}`); continue }
        const squared = await squareUp(sharp, picture.raw, manifest, layout)
        if (!squared.kept) { log(`${ref.scheme}-${layout}: layout not kept (${JSON.stringify(squared.check)})`); continue }
        writeFileSync(file, squared.buffer)
        writeFileSync(join(outDir, `${ref.scheme}-${layout}.json`), JSON.stringify({ scheme: ref.scheme, layout, name: brief.name, primary: squared.body ?? brief.primary, secondary: brief.secondary, accent: brief.accent, num: brief.num, art: brief.art }, null, 2))
        done = true
      }
      if (done) { made++; log(`${ref.scheme}-${layout}: painted (${brief.name})`) } else failed++
    } catch (error) { failed++; log(`${ref.scheme}-${layout}: ${String((error as Error).stack ?? error).slice(0, 300)}`) }
  }
}
log(`finished: ${made} painted, ${failed} failed`)
