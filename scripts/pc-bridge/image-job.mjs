import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'

const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
export const maxImageBytes = 8 * 1024 * 1024

const clampCount = count => Math.max(1, Math.min(4, Math.round(Number(count) || 1)))
const quoted = prompt => ['The request, word for word:', '"""', String(prompt).replaceAll('"""', '"'), '"""']
const plural = count => `${count} picture${count === 1 ? '' : 's'}`

export function shapeWords(aspect) {
  const [width, height] = String(aspect).split(':').map(Number)
  if (!width || !height || width === height) return `${aspect} (square)`
  return `${aspect} (${width > height ? 'landscape, wider than tall' : 'portrait, taller than wide'})`
}

/** Pixel size of a drawing for an aspect ratio, longest side 1600. */
export function canvasSize(aspect) {
  const [width, height] = String(aspect).split(':').map(Number)
  if (!width || !height) return { width: 1600, height: 1600 }
  return width >= height ? { width: 1600, height: Math.round(1600 * height / width) } : { width: Math.round(1600 * width / height), height: 1600 }
}

/** What Claude Code is told for a drawing: SVG only, no tools. */
export function drawPrompt(job) {
  const count = clampCount(job.count)
  const { width, height } = canvasSize(job.aspect)
  return [
    'You are an illustrator making pictures for the owner of a website, who typed the request below on their site.',
    `Draw exactly ${plural(count)} for it as SVG.`,
    `Each picture is one complete <svg> element with xmlns="http://www.w3.org/2000/svg", viewBox="0 0 ${width} ${height}", width="${width}" and height="${height}".`,
    'Make it look polished and rich: a full background, layered shapes, gradients, shading and highlights, considered composition and colour. No placeholder boxes.',
    'Use only plain SVG: shapes, paths, gradients, patterns, filters, clip paths and <text>. No <script>, no <foreignObject>, no event attributes, no external links, fonts or images.',
    count > 1 ? 'Make each picture a different take on the request (angle, composition or mood), not copies.' : '',
    'Reply with the SVG elements one after another, then one plain sentence saying what you drew. Nothing else.',
    '',
    ...quoted(job.prompt),
  ].filter(line => line !== '').join('\n')
}

/** What Codex (ChatGPT) is told: make the pictures with its image tool and nothing else. */
export function codexPrompt(job, hasSource) {
  const count = clampCount(job.count)
  return [
    `Make exactly ${plural(count)} with your image generation tool for the request below, one image per picture. Shape: ${shapeWords(job.aspect)}.`,
    hasSource ? 'The attached image is the picture to change: edit it as the request says and keep everything the request does not mention the same.' : '',
    count > 1 ? 'Make each picture a different take on the request, not copies.' : '',
    'Do not run commands, read or change files, or do anything other than make the pictures. When done, reply with one plain sentence saying what you made.',
    '',
    ...quoted(job.prompt),
  ].filter(line => line !== '').join('\n')
}

/** What the Antigravity agent (Gemini) is told: use its image generation subagent and nothing else. */
export function antigravityPrompt(job, sourcePath) {
  const count = clampCount(job.count)
  return [
    `Use your image generation subagent to make exactly ${plural(count)} for the request below. Shape: ${shapeWords(job.aspect)}.`,
    sourcePath ? `The picture to change is the file ${sourcePath}: give it to the image generator as the reference and keep everything the request does not mention the same.` : '',
    count > 1 ? 'Make each picture a different take on the request, not copies.' : '',
    'Do not run commands, change files, browse or do anything other than make the pictures. When done, reply with one plain sentence saying what you made.',
    '',
    ...quoted(job.prompt),
  ].filter(line => line !== '').join('\n')
}

/** Claude Code's command line for a drawing: no tools at all, no MCP servers, no user settings, plugins or hooks, one turn. */
export function claudeArgs({ model }) {
  return ['-p', '--output-format', 'json', '--model', model, '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--no-session-persistence', '--max-turns', '1', '--strict-mcp-config']
}

/** Codex's command line: read-only sandbox, no saved session, events as JSON lines, prompt on stdin. */
export function codexArgs({ entry, outDir, sourcePath }) {
  return [entry, 'exec', '--skip-git-repo-check', '--ephemeral', '--sandbox', 'read-only', '--json', '-C', outDir, ...(sourcePath ? [`--image=${sourcePath}`] : []), '-']
}

/** Reads Claude Code's `--output-format json` reply: its final words, what it cost and whether it reported an error. */
export function parseClaudeOutput(stdout) {
  const text = String(stdout ?? '').trim()
  const start = text.lastIndexOf('\n{') >= 0 ? text.lastIndexOf('\n{') + 1 : text.indexOf('{')
  try {
    const data = JSON.parse(start >= 0 ? text.slice(start) : text)
    return {
      ok: data.is_error !== true && data.subtype === 'success',
      reply: typeof data.result === 'string' ? data.result : '',
      costUsd: typeof data.total_cost_usd === 'number' && Number.isFinite(data.total_cost_usd) ? data.total_cost_usd : null,
      subtype: typeof data.subtype === 'string' ? data.subtype : null,
    }
  } catch {
    return { ok: false, reply: '', costUsd: null, subtype: null }
  }
}

/** Reads Codex's JSON-lines events: the thread (whose folder holds the pictures), its last message and any error. */
export function parseCodexEvents(stdout) {
  let threadId = null
  let reply = ''
  let error = null
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    if (!line.startsWith('{')) continue
    let event
    try { event = JSON.parse(line) } catch { continue }
    if (event.type === 'thread.started' && typeof event.thread_id === 'string') threadId = event.thread_id
    if (event.type === 'item.completed' && event.item?.type === 'agent_message' && typeof event.item.text === 'string') reply = event.item.text
    if ((event.type === 'error' || event.type === 'turn.failed') && !error) error = String(event.message ?? event.error?.message ?? 'Codex reported an error.')
  }
  return { threadId, reply, error }
}

/** The conversation id from `agentapi new-conversation`, or its error. */
export function parseAgentApi(stdout) {
  try {
    const data = JSON.parse(String(stdout ?? '').trim())
    return { conversationId: data.response?.newConversation?.conversationId ?? null, error: data.error ? String(data.error) : null }
  } catch {
    return { conversationId: null, error: 'Antigravity did not answer.' }
  }
}

/** Picks the running Antigravity hub from its discovery files: the newest one whose process is alive. */
export function pickHub(hubs, isAlive) {
  return hubs
    .filter(hub => Number.isInteger(hub.pid) && Number.isInteger(hub.httpPort) && typeof hub.csrfToken === 'string' && isAlive(hub.pid))
    .sort((left, right) => (right.mtime ?? 0) - (left.mtime ?? 0))[0] ?? null
}

const svgPattern = /<svg\b[\s\S]*?<\/svg>/gi

/** The SVG drawings in Claude's reply, made safe to render: no scripts, event handlers, foreign content or links outside the drawing. */
export function extractSvgs(reply, count) {
  const found = String(reply ?? '').match(svgPattern) ?? []
  return found.slice(0, clampCount(count)).map(svg => svg
    .replace(/<script\b[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject\b[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<(?:image|use)\b[^>]*\b(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')[^>]*\/?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*')/gi, '')
    .replace(/\s(?:xlink:)?href\s*=\s*("(?!#)[^"]*"|'(?!#)[^']*')/gi, '')
    .replace(/url\(\s*(?!['"]?#)[^)]*\)/gi, 'none')
    .replace(/@import[^;]*;?/gi, ''))
}

/** What is left of a reply once drawings and file paths are taken out: its short description. */
export function replyNote(reply) {
  const note = String(reply ?? '').replace(svgPattern, '').replace(/```[a-z]*/gi, '').replace(/`?[A-Za-z]:\\[^\s`]+`?/g, '').replace(/\s+/g, ' ').trim()
  return note ? note.slice(0, 1_500) : null
}

/** Picture files directly in a folder, oldest first. */
export async function imageFiles(dir) {
  let names = []
  try { names = await readdir(dir) } catch { return [] }
  const files = []
  for (const name of names) {
    const type = imageTypes[extname(name).toLowerCase()]
    if (!type) continue
    const path = join(dir, name)
    const info = await stat(path).catch(() => null)
    if (!info?.isFile() || info.size === 0 || info.size > maxImageBytes) continue
    files.push({ path, type, size: info.size, mtime: info.mtimeMs })
  }
  return files.sort((left, right) => left.mtime - right.mtime)
}

/** The pictures in a folder, oldest first, at most `count`, each read as base64 for the upload. */
export async function collectImages(dir, count) {
  const files = (await imageFiles(dir)).slice(0, clampCount(count))
  return Promise.all(files.map(async file => ({ type: file.type, data: (await readFile(file.path)).toString('base64') })))
}
