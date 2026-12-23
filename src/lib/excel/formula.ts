import { MAX_COL, MAX_ROW, colToIndex, indexToCol, type Area } from './refs'

export type RefPart = { col: number; row: number; colAbs: boolean; rowAbs: boolean }
export type RefKind = 'cell' | 'range' | 'cols' | 'rows'
export type RefToken = {
  type: 'ref'
  text: string
  book: string | null
  sheets: string[]
  quoted: boolean
  kind: RefKind
  a: RefPart
  b: RefPart
}
export type Token =
  | RefToken
  | { type: 'string' | 'number' | 'error' | 'func' | 'name' | 'op' | 'space' | 'struct' | 'other'; text: string }

const ERRORS = ['#NULL!', '#DIV/0!', '#VALUE!', '#REF!', '#NAME?', '#NUM!', '#N/A', '#GETTING_DATA', '#SPILL!', '#CALC!', '#FIELD!', '#BLOCKED!', '#CONNECT!', '#BUSY!', '#UNKNOWN!']
const wordChar = /[A-Za-z0-9_.\\$?\u00A0-\uFFFF]/
const cellWord = /^(\$?)([A-Za-z]{1,3})(\$?)(\d{1,7})$/
const colWord = /^(\$?)([A-Za-z]{1,3})$/
const rowWord = /^(\$?)(\d{1,7})$/

function cellPart(word: string): RefPart | null {
  const match = cellWord.exec(word)
  if (!match) return null
  const col = colToIndex(match[2]), row = Number(match[4])
  if (col > MAX_COL || row < 1 || row > MAX_ROW) return null
  return { col, row, colAbs: match[1] === '$', rowAbs: match[3] === '$' }
}

function colPart(word: string): RefPart | null {
  const match = colWord.exec(word)
  if (!match) return null
  const col = colToIndex(match[2])
  return col <= MAX_COL ? { col, row: 1, colAbs: match[1] === '$', rowAbs: true } : null
}

function rowPart(word: string): RefPart | null {
  const match = rowWord.exec(word)
  if (!match) return null
  const row = Number(match[2])
  return row >= 1 && row <= MAX_ROW ? { col: 1, row, colAbs: true, rowAbs: match[1] === '$' } : null
}

function readWord(text: string, start: number) {
  let end = start
  while (end < text.length && wordChar.test(text[end])) end++
  return text.slice(start, end)
}

function readBracket(text: string, start: number) {
  let depth = 0
  for (let index = start; index < text.length; index++) {
    if (text[index] === '[') depth++
    else if (text[index] === ']') { depth--; if (depth === 0) return index + 1 }
    else if (text[index] === "'" && text[index + 1]) index++
  }
  return text.length
}

function readArea(text: string, start: number): { end: number; kind: RefKind; a: RefPart; b: RefPart } | null {
  const first = readWord(text, start)
  if (!first) return null
  let end = start + first.length
  const cell = cellPart(first)
  if (text[end] === ':') {
    const second = readWord(text, end + 1)
    const cellB = cellPart(second)
    if (cell && cellB) return { end: end + 1 + second.length, kind: 'range', a: cell, b: cellB }
    const colA = colPart(first), colB = colPart(second)
    if (colA && colB) return { end: end + 1 + second.length, kind: 'cols', a: colA, b: { ...colB, row: MAX_ROW } }
    const rowA = rowPart(first), rowB = rowPart(second)
    if (rowA && rowB) return { end: end + 1 + second.length, kind: 'rows', a: rowA, b: { ...rowB, col: MAX_COL } }
  }
  if (cell && text[end] !== '(' && text[end] !== '[') return { end, kind: 'cell', a: cell, b: cell }
  end = start
  return null
}

export function tokenize(formula: string): Token[] {
  const tokens: Token[] = []
  const text = formula
  let index = 0
  const push = (token: Token) => { tokens.push(token); return token }
  const lastSignificant = () => { for (let back = tokens.length - 1; back >= 0; back--) if (tokens[back].type !== 'space') return tokens[back]; return null }
  while (index < text.length) {
    const char = text[index]
    if (char === '"') {
      let end = index + 1
      while (end < text.length) { if (text[end] === '"') { if (text[end + 1] === '"') { end += 2; continue } end++; break } end++ }
      push({ type: 'string', text: text.slice(index, end) })
      index = end
      continue
    }
    if (/\s/.test(char)) {
      let end = index
      while (end < text.length && /\s/.test(text[end])) end++
      push({ type: 'space', text: text.slice(index, end) })
      index = end
      continue
    }
    if (char === '#') {
      const error = ERRORS.find(item => text.slice(index, index + item.length).toUpperCase() === item)
      if (error) { push({ type: 'error', text: text.slice(index, index + error.length) }); index += error.length; continue }
      push({ type: 'op', text: '#' })
      index++
      continue
    }
    if (char === "'" || char === '[' || wordChar.test(char)) {
      const ref = readQualified(text, index)
      if (ref) { push(ref.token); index = ref.end; continue }
      if (char === '[') {
        const end = readBracket(text, index)
        const previous = lastSignificant()
        push({ type: previous && (previous.type === 'name' || previous.type === 'struct') ? 'struct' : 'other', text: text.slice(index, end) })
        index = end
        continue
      }
      if (char === "'") { push({ type: 'other', text: char }); index++; continue }
      const area = readArea(text, index)
      if (area) {
        push({ type: 'ref', text: text.slice(index, area.end), book: null, sheets: [], quoted: false, kind: area.kind, a: area.a, b: area.b })
        index = area.end
        continue
      }
      const number = /^(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?/.exec(text.slice(index))
      if (number && !/^[A-Za-z_]/.test(text.slice(index + number[0].length))) { push({ type: 'number', text: number[0] }); index += number[0].length; continue }
      const word = readWord(text, index)
      if (!word) { push({ type: 'other', text: char }); index++; continue }
      push({ type: text[index + word.length] === '(' ? 'func' : 'name', text: word })
      index += word.length
      continue
    }
    if ('<>'.includes(char) && (text[index + 1] === '=' || (char === '<' && text[index + 1] === '>'))) { push({ type: 'op', text: text.slice(index, index + 2) }); index += 2; continue }
    push({ type: 'op', text: char })
    index++
  }
  return tokens
}

function readQualified(text: string, start: number): { token: RefToken; end: number } | null {
  let index = start
  let book: string | null = null
  let sheetText = ''
  let quoted = false
  if (text[index] === "'") {
    let end = index + 1
    while (end < text.length) { if (text[end] === "'") { if (text[end + 1] === "'") { end += 2; continue } break } end++ }
    if (text[end] !== "'" || text[end + 1] !== '!') return null
    sheetText = text.slice(index + 1, end).replace(/''/g, "'")
    quoted = true
    index = end + 2
  } else {
    if (text[index] === '[') {
      const close = readBracket(text, index)
      const inner = text.slice(index, close)
      if (!/^\[[^\]]+\]$/.test(inner)) return null
      book = inner.slice(1, -1)
      index = close
    }
    let end = index
    while (end < text.length && (wordChar.test(text[end]) || text[end] === ':')) end++
    if (text[end] !== '!') return null
    sheetText = text.slice(index, end)
    if (!sheetText && !book) return null
    index = end + 1
  }
  if (quoted) {
    const bookMatch = /^(.*)\[([^\]]+)\](.*)$/.exec(sheetText)
    if (bookMatch) { book = `${bookMatch[1]}[${bookMatch[2]}]`; sheetText = bookMatch[3] }
  }
  const sheets = sheetText ? sheetText.split(':') : []
  if (text.slice(index, index + 5).toUpperCase() === '#REF!') {
    return { token: { type: 'ref', text: text.slice(start, index + 5), book, sheets, quoted, kind: 'cell', a: { col: 0, row: 0, colAbs: true, rowAbs: true }, b: { col: 0, row: 0, colAbs: true, rowAbs: true } }, end: index + 5 }
  }
  const area = readArea(text, index)
  if (!area) {
    const name = readWord(text, index)
    if (!name) return null
    return { token: { type: 'ref', text: text.slice(start, index + name.length), book, sheets, quoted, kind: 'cell', a: { col: -1, row: -1, colAbs: true, rowAbs: true }, b: { col: -1, row: -1, colAbs: true, rowAbs: true } }, end: index + name.length }
  }
  return { token: { type: 'ref', text: text.slice(start, area.end), book, sheets, quoted, kind: area.kind, a: area.a, b: area.b }, end: area.end }
}

export const isNameRef = (token: RefToken) => token.a.col === -1
export const isBrokenRef = (token: RefToken) => token.a.col === 0

export function needsQuotes(sheet: string) {
  if (!/^[A-Za-z_\u00A0-\uFFFF][A-Za-z0-9_.\u00A0-\uFFFF]*$/.test(sheet)) return true
  if (cellWord.test(sheet) || /^R\d*C\d*$/i.test(sheet) || /^(R|C)$/i.test(sheet)) return true
  return /^(TRUE|FALSE)$/i.test(sheet)
}

export function sheetPrefix(token: Pick<RefToken, 'book' | 'sheets' | 'quoted'>) {
  if (!token.sheets.length && !token.book) return ''
  const sheets = token.sheets.join(':')
  const quote = token.quoted || token.sheets.some(needsQuotes) || Boolean(token.book && /[\\/ ]/.test(token.book))
  if (token.book && !quote) return `[${token.book}]${sheets}!`
  const inner = `${token.book ? (token.book.includes('[') ? token.book : `[${token.book}]`) : ''}${sheets}`
  return quote ? `'${inner.replace(/'/g, "''")}'!` : `${inner}!`
}

function partText(part: RefPart, kind: RefKind, which: 'a' | 'b') {
  if (kind === 'cols') return `${part.colAbs ? '$' : ''}${indexToCol(part.col)}`
  if (kind === 'rows') return `${part.rowAbs ? '$' : ''}${part.row}`
  void which
  return `${part.colAbs ? '$' : ''}${indexToCol(part.col)}${part.rowAbs ? '$' : ''}${part.row}`
}

export function refText(token: RefToken) {
  if (isNameRef(token) || isBrokenRef(token)) return token.text
  const area = token.kind === 'cell' ? partText(token.a, 'cell', 'a') : `${partText(token.a, token.kind, 'a')}:${partText(token.b, token.kind, 'b')}`
  return `${sheetPrefix(token)}${area}`
}

export function joinTokens(tokens: Token[]) {
  return tokens.map(token => token.text).join('')
}

export function shiftFormula(formula: string, dRow: number, dCol: number) {
  if (!dRow && !dCol) return formula
  const tokens = tokenize(formula)
  let changed = false
  for (const token of tokens) {
    if (token.type !== 'ref' || isNameRef(token) || isBrokenRef(token)) continue
    const move = (part: RefPart, kind: RefKind): RefPart | null => {
      const next = { ...part }
      if (kind !== 'rows' && !part.colAbs) next.col += dCol
      if (kind !== 'cols' && !part.rowAbs) next.row += dRow
      if (next.col < 1 || next.col > MAX_COL || next.row < 1 || next.row > MAX_ROW) return null
      return next
    }
    const a = move(token.a, token.kind), b = move(token.b, token.kind)
    const prefix = sheetPrefix(token)
    if (!a || !b) { token.text = `${prefix}#REF!`; changed = true; continue }
    if (a.col === token.a.col && a.row === token.a.row && b.col === token.b.col && b.row === token.b.row) continue
    token.a = a
    token.b = b
    token.text = refText(token)
    changed = true
  }
  return changed ? joinTokens(tokens) : formula
}

export function patternKey(formula: string, row: number, col: number) {
  return tokenize(formula).map(token => {
    if (token.type === 'space') return ''
    if (token.type !== 'ref' || isNameRef(token) || isBrokenRef(token)) return token.type === 'func' || token.type === 'name' ? token.text.toUpperCase() : token.text
    const part = (value: RefPart) => `R${value.rowAbs || token.kind === 'cols' ? value.row : `[${value.row - row}]`}C${value.colAbs || token.kind === 'rows' ? value.col : `[${value.col - col}]`}`
    return `${sheetPrefix(token).toUpperCase()}${part(token.a)}${token.kind === 'cell' ? '' : `:${part(token.b)}`}`
  }).join('')
}

export type FormulaRef = { book: string | null; sheets: string[]; area: Area | null; name: string | null; broken: boolean; struct?: string }

export function refsOf(formula: string): FormulaRef[] {
  const refs: FormulaRef[] = []
  const tokens = tokenize(formula)
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'name') { if (!/^(TRUE|FALSE)$/i.test(token.text)) refs.push({ book: null, sheets: [], area: null, name: token.text, broken: false, ...(tokens[index + 1]?.type === 'struct' ? { struct: tokens[index + 1].text } : {}) }); continue }
    if (token.type === 'error' && token.text.toUpperCase() === '#REF!') { refs.push({ book: null, sheets: [], area: null, name: null, broken: true }); continue }
    if (token.type !== 'ref') continue
    if (isBrokenRef(token)) { refs.push({ book: token.book, sheets: token.sheets, area: null, name: null, broken: true }); continue }
    if (isNameRef(token)) { refs.push({ book: token.book, sheets: token.sheets, area: null, name: token.text.slice(token.text.lastIndexOf('!') + 1), broken: false }); continue }
    refs.push({ book: token.book, sheets: token.sheets, area: { r1: Math.min(token.a.row, token.b.row), c1: Math.min(token.a.col, token.b.col), r2: Math.max(token.a.row, token.b.row), c2: Math.max(token.a.col, token.b.col) }, name: null, broken: false })
  }
  return refs
}

export function functionsOf(formula: string) {
  return tokenize(formula).filter(token => token.type === 'func').map(token => token.text.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, '').replace(/^_XLL\./, ''))
}

export function renameSheetInFormula(formula: string, from: string, to: string) {
  if (!formula.toLowerCase().includes(from.toLowerCase().replace(/'/g, "''")) && !formula.toLowerCase().includes(from.toLowerCase())) return formula
  const tokens = tokenize(formula)
  let changed = false
  for (const token of tokens) {
    if (token.type !== 'ref' || token.book || !token.sheets.some(sheet => sheet.toLowerCase() === from.toLowerCase())) continue
    token.sheets = token.sheets.map(sheet => sheet.toLowerCase() === from.toLowerCase() ? to : sheet)
    token.quoted = token.sheets.some(needsQuotes)
    const rest = token.text.slice(token.text.lastIndexOf('!') + 1)
    token.text = `${sheetPrefix(token)}${rest}`
    changed = true
  }
  return changed ? joinTokens(tokens) : formula
}

export const VOLATILE = new Set(['INDIRECT', 'OFFSET', 'NOW', 'TODAY', 'RAND', 'RANDBETWEEN', 'RANDARRAY', 'CELL', 'INFO'])

export function nestingDepth(formula: string) {
  let depth = 0, max = 0
  for (const token of tokenize(formula)) {
    if (token.type === 'op' && token.text === '(') max = Math.max(max, ++depth)
    else if (token.type === 'op' && token.text === ')') depth--
  }
  return max
}

export function prettyFormula(formula: string, indent = '  ') {
  const tokens = tokenize(formula)
  let depth = 0
  let output = ''
  for (const [index, token] of tokens.entries()) {
    if (token.type === 'space') { if (keepSpace(tokens, index)) output += ' '; continue }
    if (token.type === 'op' && token.text === '(') { depth++; output += `(\n${indent.repeat(depth)}`; continue }
    if (token.type === 'op' && token.text === ')') { depth = Math.max(0, depth - 1); output += `\n${indent.repeat(depth)})`; continue }
    if (token.type === 'op' && token.text === ',' && depth > 0) { output += `,\n${indent.repeat(depth)}`; continue }
    output += token.text
  }
  return output.replace(/\(\n\s*\n\s*\)/g, '()').replace(/\(\n\s+\)/g, '()')
}

function keepSpace(tokens: Token[], index: number) {
  const before = tokens[index - 1], after = tokens[index + 1]
  const operand = (token: Token | undefined, side: 'before' | 'after') => Boolean(token && (token.type === 'ref' || token.type === 'name' || (side === 'before' && token.text === ')') || (side === 'after' && (token.type === 'func' || token.text === '('))))
  return operand(before, 'before') && operand(after, 'after')
}

export function minifyFormula(formula: string) {
  const tokens = tokenize(formula)
  return tokens.map((token, index) => token.type === 'space' ? (keepSpace(tokens, index) ? ' ' : '') : token.text).join('')
}
