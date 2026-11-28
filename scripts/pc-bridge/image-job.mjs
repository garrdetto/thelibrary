import { readdir, readFile, stat } from 'node:fs/promises'
import { extname, join } from 'node:path'

export const imageToolName = 'mcp__ai-bridges__gemini_image'
const imageTypes = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp' }
export const maxImageBytes = 8 * 1024 * 1024

const clampCount = count => Math.max(1, Math.min(4, Math.round(Number(count) || 1)))
const quoted = prompt => ['The request, word for word:', '"""', String(prompt).replaceAll('"""', '"'), '"""']

/** Pixel size of a drawing for an aspect ratio, longest side 1600. */
export function canvasSize(aspect) {
  const [width, height] = String(aspect).split(':').map(Number)
  if (!width || !height) return { width: 1600, height: 1600 }
  return width >= height ? { width: 1600, height: Math.round(1600 * height / width) } : { width: Math.round(1600 * width / height), height: 1600 }
}

function drawPrompt(job, count) {
  const { width, height } = canvasSize(job.aspect)
  return [
    'You are an illustrator making pictures for the owner of a website, who typed the request below on their site.',
    `Draw exactly ${count} finished picture${count === 1 ? '' : 's'} for it as SVG.`,
    `Each picture is one complete <svg> element with xmlns="http://www.w3.org/2000/svg", viewBox="0 0 ${width} ${height}", width="${width}" and height="${height}".`,
    'Make it look polished and rich: a full background, layered shapes, gradients, shading and highlights, considered composition and colour. No placeholder boxes.',
    'Use only plain SVG: shapes, paths, gradients, patterns, filters, clip paths and <text>. No <script>, no <foreignObject>, no event attributes, no external links, fonts or images.',
    count > 1 ? 'Make each picture a different take on the request (angle, composition or mood), not copies.' : '',
    'Reply with the SVG elements one after another, then one plain sentence saying what you drew. Nothing else.',
    '',
    ...quoted(job.prompt),
  ].filter(line => line !== '').join('\n')
}

function paintPrompt(job, count, outDir) {
  return [
    'You make pictures for the owner of a website, who typed the request below on their site.',
    `Use the gemini_image tool to make exactly ${count} picture${count === 1 ? '' : 's'} for it, one tool call per picture.`,
    `Always pass out_dir "${outDir}" and aspect_ratio "${job.aspect}".`,
    'Before drawing, turn the request into a clear, detailed picture prompt (subject, setting, composition, lighting, style) that keeps exactly what the owner asked for and adds nothing they would not want.',
    count > 1 ? 'Make each picture a different take on the request (angle, composition or mood), not copies.' : '',
    'If the tool fails, try once more with a reworded prompt. Do not do anything else: no other tools, no questions.',
    'When you are done, reply with one or two plain sentences saying what you made.',
    '',
    ...quoted(job.prompt),
  ].filter(line => line !== '').join('\n')
}

/**
 * What Claude Code is told for one request. The owner's words are passed as quoted data. A drawing run has no tools at all;
 * a Gemini run has only the Gemini image tool, so a request can make pictures and nothing else.
 * @param {{ prompt: string, aspect: string, engine: string, count: number }} job
 * @param {string} outDir
 */
export function claudePrompt(job, outDir) {
  const count = clampCount(job.count)
  return job.engine === 'gemini' ? paintPrompt(job, count, outDir) : drawPrompt(job, count)
}

/**
 * The command line for one headless Claude Code run: no built-in tools, no user settings, plugins or hooks, no saved session.
 * A drawing run gets no MCP servers and one turn; a Gemini run gets only the ai-bridges server and permission for its image tool alone.
 * @param {{ engine: string, mcpConfig: string, model: string, maxTurns: number }} options
 */
export function claudeArgs({ engine, mcpConfig, model, maxTurns }) {
  const shared = ['-p', '--output-format', 'json', '--model', model, '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--no-session-persistence']
  if (engine !== 'gemini') return [...shared, '--max-turns', '1', '--strict-mcp-config']
  return [
    ...shared,
    '--max-turns', String(maxTurns),
    '--strict-mcp-config', '--mcp-config', mcpConfig,
    '--allowedTools', imageToolName,
    '--disallowedTools', 'mcp__ai-bridges__ask_chatgpt', 'mcp__ai-bridges__ask_gemini',
  ]
}

export function mcpConfigJson(serverPath) {
  return JSON.stringify({ mcpServers: { 'ai-bridges': { type: 'stdio', command: 'node', args: [serverPath] } } })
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

/** What is left of Claude's reply once the drawings are taken out: its short description. */
export function replyNote(reply) {
  const note = String(reply ?? '').replace(svgPattern, '').replace(/```[a-z]*/gi, '').replace(/\s+/g, ' ').trim()
  return note ? note.slice(0, 1_500) : null
}

/** The pictures Claude saved in the job folder, oldest first, at most `count`, each read as base64 for the upload. */
export async function collectImages(outDir, count) {
  let names = []
  try { names = await readdir(outDir) } catch { return [] }
  const files = []
  for (const name of names) {
    const type = imageTypes[extname(name).toLowerCase()]
    if (!type) continue
    const path = join(outDir, name)
    const info = await stat(path)
    if (!info.isFile() || info.size === 0 || info.size > maxImageBytes) continue
    files.push({ path, type, mtime: info.mtimeMs })
  }
  files.sort((left, right) => left.mtime - right.mtime)
  return Promise.all(files.slice(0, clampCount(count)).map(async file => ({ type: file.type, data: (await readFile(file.path)).toString('base64') })))
}
