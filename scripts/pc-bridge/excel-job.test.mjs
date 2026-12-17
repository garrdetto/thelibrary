import { test } from 'node:test'
import assert from 'node:assert/strict'
import { claudeExcelResult, codexExcelResult, excelClaudeArgs, excelCodexArgs, excelPrompt, readExcelAnswer } from './excel-job.mjs'

const answer = { summary: 'Done', suggestions: [{ title: 'Use XLOOKUP', detail: 'Safer', kind: 'formula', sheet: 'Data', target: 'E2', formula: 'XLOOKUP(A2,B:B,C:C)', code: null, module: null, rule: null }] }

test('Claude Code answers Excel questions with no tools, no session and one turn', () => {
  const args = excelClaudeArgs({ model: 'sonnet' })
  assert.equal(args[args.indexOf('--tools') + 1], '')
  assert.equal(args[args.indexOf('--max-turns') + 1], '1')
  assert.ok(args.includes('--no-session-persistence'))
  assert.ok(args.includes('--strict-mcp-config'))
})

test('Codex answers read-only, ephemeral, without web search, held to the schema', () => {
  const args = excelCodexArgs({ entry: 'codex.js', jobDir: 'C:/job' })
  assert.equal(args[args.indexOf('--sandbox') + 1], 'read-only')
  assert.ok(args.includes('--ephemeral'))
  assert.ok(args.includes('--ignore-user-config'))
  assert.ok(args[args.indexOf('--output-schema') + 1].endsWith('schema.json'))
  assert.ok(!args.some(arg => /web_search/.test(arg)))
  assert.equal(args.at(-1), '-')
})

test('the prompt is the site prompt plus a JSON-only reminder', () => {
  const prompt = excelPrompt({ excel: { prompt: 'OUTLINE: {}' } })
  assert.ok(prompt.startsWith('OUTLINE: {}'))
  assert.match(prompt, /only the JSON object/)
})

test('answers are read from fenced or bare JSON and rejected when malformed', () => {
  assert.deepEqual(readExcelAnswer('```json\n' + JSON.stringify(answer) + '\n```'), answer)
  assert.equal(readExcelAnswer('{"summary": 3}'), null)
  assert.equal(readExcelAnswer('no json'), null)
})

test('Claude Code and Codex outputs become answers or plain errors', () => {
  const claude = claudeExcelResult(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: JSON.stringify(answer), total_cost_usd: 0.01 }))
  assert.deepEqual(claude.answer, answer)
  assert.equal(claude.costUsd, 0.01)
  assert.match(claudeExcelResult('', 'boom', 1).error, /could not run/)
  const events = [{ type: 'thread.started', thread_id: 't' }, { type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(answer) } }].map(event => JSON.stringify(event)).join('\n')
  assert.deepEqual(codexExcelResult(events).answer, answer)
  assert.match(codexExcelResult(JSON.stringify({ type: 'error', message: 'usage_limit_reached' })).error, /usage limit/)
  assert.match(codexExcelResult('', 'please run codex login').error, /not signed in/)
})
