import { syntaxProblem } from './calc'
import { FUNCTIONS, FUNCTION_NAMES, type FunctionInfo } from './functions'
import { needsQuotes, tokenize } from './formula'

export type FormulaIssue = { level: 'error' | 'warning'; message: string }
export type AssistContext = { sheets: string[]; names: string[]; tables: string[] }

function stringRanges(text: string) {
  const ranges: [number, number][] = []
  for (let index = 0; index < text.length; index++) {
    if (text[index] !== '"') continue
    let end = index + 1
    while (end < text.length) { if (text[end] === '"') { if (text[end + 1] === '"') { end += 2; continue } break } end++ }
    ranges.push([index, end])
    index = end
  }
  return ranges
}

const inString = (text: string, at: number) => stringRanges(text).some(([start, end]) => at > start && at <= end)

export function checkFormula(input: string, context: AssistContext): FormulaIssue[] {
  const issues: FormulaIssue[] = []
  const text = input.trim().replace(/^=/, '')
  if (!text) return issues
  const quotes = stringRanges(text)
  if (quotes.some(([, end]) => end >= text.length)) issues.push({ level: 'error', message: 'A text value is missing its closing quote (").' })
  let depth = 0
  for (let index = 0; index < text.length; index++) {
    if (inString(text, index)) continue
    if (text[index] === '(') depth++
    if (text[index] === ')') { depth--; if (depth < 0) { issues.push({ level: 'error', message: `There is an extra ) at character ${index + 2}.` }); depth = 0 } }
  }
  if (depth > 0) issues.push({ level: 'error', message: `${depth} bracket${depth === 1 ? ' is' : 's are'} not closed.` })
  if (issues.length) return issues
  const problem = syntaxProblem(text)
  if (problem) issues.push({ level: 'error', message: problem })
  const sheets = new Set(context.sheets.map(name => name.toLowerCase()))
  const names = new Set(context.names.map(name => name.toLowerCase()))
  const tables = new Set(context.tables.map(name => name.toLowerCase()))
  const locals = new Set<string>()
  const tokens = tokenize(text).filter(token => token.type !== 'space')
  tokens.forEach((token, index) => { if (token.type === 'func' && /^(_xlfn\.)?(LET|LAMBDA)$/i.test(token.text)) for (const later of tokens.slice(index + 2)) if (later.type === 'name') locals.add(later.text.replace(/^_xlpm\./i, '').toLowerCase()) })
  for (const token of tokens) {
    if (token.type === 'func') {
      const bare = token.text.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, '')
      if (!FUNCTION_NAMES.has(bare) && !names.has(token.text.toLowerCase()) && !locals.has(token.text.toLowerCase())) issues.push({ level: 'warning', message: `${token.text} isn’t an Excel function or a LAMBDA name here (Excel would show #NAME?).` })
    }
    if (token.type === 'ref' && !token.book) for (const sheet of token.sheets) if (!sheets.has(sheet.toLowerCase())) issues.push({ level: 'error', message: `There is no sheet named “${sheet}”.` })
    if (token.type === 'name' && !/^(TRUE|FALSE)$/i.test(token.text) && !names.has(token.text.toLowerCase()) && !tables.has(token.text.toLowerCase()) && !locals.has(token.text.replace(/^_xlpm\./i, '').toLowerCase())) issues.push({ level: 'warning', message: `“${token.text}” isn’t a defined name or table (Excel would show #NAME?).` })
  }
  const last = tokens[tokens.length - 1]
  if (!problem && last && last.type === 'op' && /^[-+*/^&=<>,]$|^(<=|>=|<>)$/.test(last.text)) issues.push({ level: 'error', message: `The formula ends with “${last.text}”.` })
  return issues.filter((issue, index, list) => list.findIndex(other => other.message === issue.message) === index)
}

export type Completion = { label: string; insert: string; detail: string; kind: 'function' | 'name' | 'sheet' | 'table' }

export function completions(text: string, caret: number, context: AssistContext, limit = 12): { start: number; items: Completion[] } | null {
  if (!text.startsWith('=') || inString(text, caret)) return null
  let start = caret
  while (start > 1 && /[A-Za-z0-9_.\u00C0-\uFFFF]/.test(text[start - 1])) start--
  const prefix = text.slice(start, caret)
  if (!prefix || !/^[A-Za-z_\u00C0-\uFFFF]/.test(prefix)) return null
  const before = text[start - 1]
  if (before && !/[=(,+\-*/^&<>:;{ !]/.test(before)) return null
  if (before === '!') return null
  const lower = prefix.toLowerCase()
  const items: Completion[] = []
  for (const fn of FUNCTIONS) if (fn.name.toLowerCase().startsWith(lower)) items.push({ label: fn.name, insert: `${fn.name}(`, detail: fn.args ? `${fn.name}(${fn.args})${fn.about ? ` · ${fn.about}` : ''}` : fn.about, kind: 'function' })
  for (const name of context.names) if (name.toLowerCase().startsWith(lower) && !name.startsWith('_xlnm.')) items.push({ label: name, insert: name, detail: 'Defined name', kind: 'name' })
  for (const table of context.tables) if (table.toLowerCase().startsWith(lower)) items.push({ label: table, insert: `${table}[`, detail: 'Table', kind: 'table' })
  for (const sheet of context.sheets) if (sheet.toLowerCase().startsWith(lower)) items.push({ label: sheet, insert: `${needsQuotes(sheet) ? `'${sheet.replace(/'/g, "''")}'` : sheet}!`, detail: 'Sheet', kind: 'sheet' })
  const rank = (item: Completion) => item.label.toLowerCase() === lower ? 0 : item.kind === 'name' || item.kind === 'table' ? 1 : item.kind === 'sheet' ? 2 : FUNCTION_DETAIL.has(item.label) ? 3 : 4
  items.sort((a, b) => rank(a) - rank(b) || a.label.length - b.label.length || a.label.localeCompare(b.label))
  return items.length ? { start, items: items.slice(0, limit) } : null
}

const FUNCTION_DETAIL = new Set(FUNCTIONS.filter(fn => fn.args).map(fn => fn.name))

export function callAt(text: string, caret: number): { fn: FunctionInfo | null; name: string; arg: number } | null {
  let depth = 0, arg = 0
  for (let index = caret - 1; index >= 0; index--) {
    if (inString(text, index)) continue
    const char = text[index]
    if (char === ')') depth++
    else if (char === '(') {
      if (depth === 0) {
        let start = index
        while (start > 0 && /[A-Za-z0-9_.]/.test(text[start - 1])) start--
        const name = text.slice(start, index).toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, '')
        if (!name) return null
        return { fn: FUNCTIONS.find(item => item.name === name) ?? null, name, arg }
      }
      depth--
    } else if (char === ',' && depth === 0) arg++
  }
  return null
}

export function matchingBracket(text: string, caret: number): [number, number] | null {
  const at = text[caret] === '(' || text[caret] === ')' ? caret : text[caret - 1] === '(' || text[caret - 1] === ')' ? caret - 1 : -1
  if (at < 0 || inString(text, at)) return null
  const forward = text[at] === '('
  let depth = 0
  for (let index = at; forward ? index < text.length : index >= 0; index += forward ? 1 : -1) {
    if (inString(text, index)) continue
    if (text[index] === '(') depth += forward ? 1 : -1
    if (text[index] === ')') depth += forward ? -1 : 1
    if (depth === 0) return forward ? [at, index] : [index, at]
  }
  return null
}
