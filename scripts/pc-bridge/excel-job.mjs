import { join } from 'node:path'
import { finalJson, parseResearchEvents } from './genealogy-job.mjs'
import { parseClaudeOutput } from './image-job.mjs'

export const excelTimeoutMs = 6 * 60_000

/** Claude Code for an Excel question: no tools, no MCP servers, no user settings or saved session, one turn; the prompt (workbook structure only) arrives on stdin. */
export function excelClaudeArgs({ model }) {
  return ['-p', '--output-format', 'json', '--model', model, '--tools', '', '--permission-mode', 'dontAsk', '--setting-sources', 'project', '--no-session-persistence', '--max-turns', '1', '--strict-mcp-config']
}

/** Codex for an Excel question: read-only sandbox, no saved session, no user config, no web search, answer held to the schema. */
export function excelCodexArgs({ entry, jobDir }) {
  return [entry, 'exec', '--skip-git-repo-check', '--ephemeral', '--ignore-user-config', '--sandbox', 'read-only', '--json', '--output-schema', join(jobDir, 'schema.json'), '-C', jobDir, '-']
}

const tail = 'Answer with only the JSON object (no Markdown fences, no other text). Do not run commands, read or write files, or browse; everything you need is above.'

export function excelPrompt(job) {
  return `${String(job?.excel?.prompt ?? '')}\n\n${tail}`
}

/** The answer object, or null when it isn't a summary plus a suggestions list. */
export function readExcelAnswer(text) {
  const value = finalJson(text)
  if (!value || typeof value !== 'object' || typeof value.summary !== 'string' || !Array.isArray(value.suggestions)) return null
  return { summary: value.summary.slice(0, 6_000), suggestions: value.suggestions.slice(0, 20) }
}

/** Claude Code's reply: the answer, what it cost, or why it failed. */
export function claudeExcelResult(stdout, stderr = '', code = 0) {
  const output = parseClaudeOutput(stdout)
  const answer = readExcelAnswer(output.reply)
  if (answer) return { answer, costUsd: output.costUsd, error: null }
  const reason = !output.reply && code !== 0 ? `Claude Code could not run on the PC${stderr ? `: ${String(stderr).trim().split('\n').pop().slice(0, 200)}` : '.'}` : 'Claude Code’s answer could not be read. Try again.'
  return { answer: null, costUsd: output.costUsd, error: reason }
}

/** Codex's reply: the answer, a usage limit, a sign-in problem, or an unreadable answer. */
export function codexExcelResult(stdout, stderr = '') {
  const events = parseResearchEvents(stdout)
  if (events.usageLimit) return { answer: null, error: 'ChatGPT usage limit reached. Try Claude Code or Gemini, or wait a while.' }
  const answer = readExcelAnswer(events.final)
  if (answer) return { answer, error: null }
  if (/login|auth|sign in/i.test(`${events.error ?? ''} ${stderr}`)) return { answer: null, error: 'Codex is not signed in on the PC. Run codex login and sign in with ChatGPT.' }
  return { answer: null, error: events.error ? `ChatGPT could not answer: ${events.error.slice(0, 200)}` : 'ChatGPT’s answer could not be read. Try again.' }
}
