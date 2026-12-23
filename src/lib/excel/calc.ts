import * as formulajs from '@formulajs/formulajs'
import { isBrokenRef, isNameRef, tokenize, type RefToken, type Token } from './formula'
import { MAX_COL, MAX_ROW, cellName, parseArea, type Area } from './refs'
import { dependents, precedents } from './analyze'
import { resolveTableRef } from './tables'
import type { Cell, Sheet, Workbook } from './workbook'
import { formatNumber } from './styles'
import { conditionalTotal, wildcard } from './conditional'

export type ExcelError = { error: string; unsupported?: string }
export type Scalar = number | string | boolean | null | ExcelError
export type Matrix = Scalar[][]
export type RefValue = { kind: 'ref'; sheet: string; area: Area }
export type Value = Scalar | Matrix | RefValue

type Node =
  | { t: 'num'; v: number } | { t: 'str'; v: string } | { t: 'bool'; v: boolean } | { t: 'err'; v: string }
  | { t: 'ref'; token: RefToken } | { t: 'name'; name: string; sheet: string | null } | { t: 'table'; name: string; spec: string }
  | { t: 'fn'; name: string; args: Array<Node | null> }
  | { t: 'un'; op: string; a: Node } | { t: 'pct'; a: Node } | { t: 'bin'; op: string; a: Node; b: Node }
  | { t: 'arr'; rows: Node[][] } | { t: 'bad'; why: string; valid?: boolean }

export const isError = (value: unknown): value is ExcelError => Boolean(value && typeof value === 'object' && 'error' in (value as object))
const isRef = (value: unknown): value is RefValue => Boolean(value && typeof value === 'object' && (value as RefValue).kind === 'ref')
const err = (code: string, unsupported?: string): ExcelError => unsupported ? { error: code, unsupported } : { error: code }

function parse(formula: string): Node {
  const tokens = tokenize(formula).filter(token => token.type !== 'space')
  let index = 0
  const peek = () => tokens[index]
  const take = () => tokens[index++]
  const isOp = (token: Token | undefined, ...ops: string[]) => Boolean(token && token.type === 'op' && ops.includes(token.text))
  const expression = (): Node => compare()
  const binary = (next: () => Node, ops: string[]) => () => {
    let left = next()
    while (isOp(peek(), ...ops)) {
      const op = take().text
      left = { t: 'bin', op, a: left, b: next() }
    }
    return left
  }
  const primary = (): Node => {
    const token = take()
    if (!token) return { t: 'bad', why: 'The formula ends too early.' }
    if (token.type === 'number') return { t: 'num', v: Number(token.text) }
    if (token.type === 'string') return { t: 'str', v: token.text.slice(1, -1).replace(/""/g, '"') }
    if (token.type === 'error') return { t: 'err', v: token.text.toUpperCase() }
    if (token.type === 'ref') {
      if (isOp(peek(), '#')) { take(); return { t: 'bad', why: 'Spill references (A1#)', valid: true } }
      if (isNameRef(token)) return { t: 'name', name: token.text.slice(token.text.lastIndexOf('!') + 1), sheet: token.sheets[0] ?? null }
      return { t: 'ref', token }
    }
    if (token.type === 'name') {
      if (/^TRUE$/i.test(token.text)) return { t: 'bool', v: true }
      if (/^FALSE$/i.test(token.text)) return { t: 'bool', v: false }
      if (peek()?.type === 'struct') return { t: 'table', name: token.text, spec: take().text }
      return { t: 'name', name: token.text, sheet: null }
    }
    if (token.type === 'func') {
      take()
      const args: Array<Node | null> = []
      if (isOp(peek(), ')')) { take(); return { t: 'fn', name: token.text.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, '').replace(/^_XLL\./, ''), args } }
      for (;;) {
        if (isOp(peek(), ',') || isOp(peek(), ')')) args.push(null)
        else args.push(expression())
        const next = take()
        if (!next || isOp(next, ')')) break
        if (!isOp(next, ',')) return { t: 'bad', why: 'Unexpected text in the arguments.' }
      }
      return { t: 'fn', name: token.text.toUpperCase().replace(/^_XLFN\.(_XLWS\.)?/, '').replace(/^_XLL\./, ''), args }
    }
    if (isOp(token, '(')) { const inner = expression(); take(); return inner }
    if (isOp(token, '{')) {
      const rows: Node[][] = [[]]
      while (peek() && !isOp(peek(), '}')) {
        if (isOp(peek(), ',')) { take(); continue }
        if (isOp(peek(), ';')) { take(); rows.push([]); continue }
        rows[rows.length - 1].push(unary())
      }
      take()
      return { t: 'arr', rows }
    }
    return { t: 'bad', why: `Unexpected “${token.text}”.` }
  }
  const postfix = (): Node => { let node = primary(); while (isOp(peek(), '%')) { take(); node = { t: 'pct', a: node } } return node }
  const unary = (): Node => isOp(peek(), '-', '+') ? { t: 'un', op: take().text, a: unary() } : postfix()
  const power = binary(unary, ['^'])
  const term = binary(power, ['*', '/'])
  const additive = binary(term, ['+', '-'])
  const concat = binary(additive, ['&'])
  const compare = binary(concat, ['=', '<>', '<', '>', '<=', '>='])
  const node = expression()
  return index < tokens.length ? { t: 'bad', why: `Unexpected “${tokens[index].text}”.` } : node
}

/** The first syntax problem in a formula (without its leading =), or null. */
export function syntaxProblem(formula: string): string | null {
  const walk = (node: Node | null): string | null => {
    if (!node) return null
    if (node.t === 'bad') return node.valid ? null : node.why
    if (node.t === 'fn') { for (const arg of node.args) { const found = walk(arg); if (found) return found } return null }
    if (node.t === 'un' || node.t === 'pct') return walk(node.a)
    if (node.t === 'bin') return walk(node.a) ?? walk(node.b)
    if (node.t === 'arr') { for (const row of node.rows) for (const item of row) { const found = walk(item); if (found) return found } }
    return null
  }
  return walk(parse(formula))
}

type Ctx = { sheet: string; row: number; col: number; dRow: number; dCol: number; locals: Map<string, Value> | null }

const toSerial = (date: Date) => (Date.UTC(date.getFullYear(), date.getMonth(), date.getDate(), date.getHours(), date.getMinutes(), date.getSeconds()) - Date.UTC(1899, 11, 30)) / 86_400_000
const fromLib = (value: unknown): Value => {
  if (value instanceof Error) return err(value.message || '#VALUE!')
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? err('#VALUE!') : toSerial(value)
  if (Array.isArray(value)) return (Array.isArray(value[0]) ? value : [value]).map(row => (row as unknown[]).map(item => fromLib(item) as Scalar))
  if (value === undefined) return null
  if (typeof value === 'number' && !Number.isFinite(value)) return err('#NUM!')
  return value as Scalar
}
const toLib = (value: Scalar | Matrix): unknown => Array.isArray(value) ? value.map(row => row.map(item => toLib(item))) : isError(value) ? new Error(value.error) : value

export class Engine {
  readonly workbook: Workbook
  private asts = new Map<string, Node>()
  private overrides = new Map<string, Scalar>()
  private active = new Set<string>()
  readonly stale: Set<string>
  private names = new Map<string, string>()
  private sheets = new Map<string, Sheet>()

  constructor(workbook: Workbook) {
    this.workbook = workbook
    for (const sheet of workbook.sheets) this.sheets.set(sheet.name.toLowerCase(), sheet)
    for (const name of workbook.names) this.names.set(`${(name.scope ?? '').toLowerCase()}|${name.name.toLowerCase()}`, name.refersTo)
    this.stale = staleCells(workbook)
  }

  ast(formula: string) {
    let node = this.asts.get(formula)
    if (!node) { node = parse(formula); this.asts.set(formula, node) }
    return node
  }

  cell(sheetName: string, row: number, col: number): Scalar {
    const sheet = this.sheets.get(sheetName.toLowerCase())
    if (!sheet) return err('#REF!')
    const key = `${sheet.name}!${row}:${col}`
    const known = this.overrides.get(key)
    if (known !== undefined) return known
    const cell = sheet.cells.get(`${row}:${col}`)
    if (!cell) return null
    if (cell.formula !== null && this.stale.has(key)) {
      if (this.active.has(key)) return 0
      if (!this.preparing) {
        this.prepare(sheet, cell)
        const ready = this.overrides.get(key)
        if (ready !== undefined) return ready
      }
      this.active.add(key)
      const value = this.scalar(this.evaluate(this.ast(cell.formula), { sheet: sheet.name, row, col, dRow: 0, dCol: 0, locals: null }), row, col)
      this.active.delete(key)
      this.overrides.set(key, value)
      return value
    }
    if (cell.error) return err(cell.error)
    return cell.value
  }

  private preparing = false

  /** Works out everything a stale cell needs first, deepest first, so long chains (running balances) don't overflow the stack. */
  private prepare(sheet: Sheet, cell: Cell) {
    this.preparing = true
    const seen = new Set<string>()
    const stack: { sheet: Sheet; cell: Cell; open: boolean }[] = [{ sheet, cell, open: false }]
    try {
      while (stack.length) {
        const top = stack[stack.length - 1]
        const key = `${top.sheet.name}!${top.cell.row}:${top.cell.col}`
        if (this.overrides.has(key)) { stack.pop(); continue }
        if (top.open) { this.cell(top.sheet.name, top.cell.row, top.cell.col); stack.pop(); continue }
        top.open = true
        seen.add(key)
        for (const ref of precedents(this.workbook, top.sheet, top.cell)) {
          const target = ref.external ? undefined : this.sheets.get(ref.sheet.toLowerCase())
          if (!target) continue
          const visit = (next: Cell | undefined) => {
            if (!next || next.formula === null) return
            const nextKey = `${target.name}!${next.row}:${next.col}`
            if (this.stale.has(nextKey) && !this.overrides.has(nextKey) && !seen.has(nextKey)) stack.push({ sheet: target, cell: next, open: false })
          }
          const { r1, r2, c1, c2 } = ref.area
          if ((r2 - r1 + 1) * (c2 - c1 + 1) <= target.formulaCells.length) { for (let row = r1; row <= r2; row++) for (let col = c1; col <= c2; col++) visit(target.cells.get(`${row}:${col}`)) }
          else for (const next of target.formulaCells) if (next.row >= r1 && next.row <= r2 && next.col >= c1 && next.col <= c2) visit(next)
        }
      }
    } finally { this.preparing = false }
  }

  recalculated(sheet: string, row: number, col: number) {
    return this.stale.has(`${sheet}!${row}:${col}`)
  }

  /** Evaluates a formula as if it sat in a cell; dRow/dCol move its relative references (conditional formats use them). */
  formula(formula: string, sheet: string, row: number, col: number, dRow = 0, dCol = 0): Scalar {
    return this.scalar(this.evaluate(this.ast(formula), { sheet, row, col, dRow, dCol, locals: null }), row, col)
  }

  /** Every value of a formula that gives a range or an array, or the range itself. */
  list(formula: string, sheet: string, row: number, col: number, dRow = 0, dCol = 0): RefValue | Scalar[] {
    const value = this.evaluate(this.ast(formula), { sheet, row, col, dRow, dCol, locals: null })
    if (isRef(value)) return value
    return Array.isArray(value) ? value.flat() : [value as Scalar]
  }

  private scalar(value: Value, row: number, col: number): Scalar {
    if (isRef(value)) {
      const { area } = value
      if (area.r1 === area.r2 && area.c1 === area.c2) return this.cell(value.sheet, area.r1, area.c1)
      if (area.c1 === area.c2 && row >= area.r1 && row <= area.r2) return this.cell(value.sheet, row, area.c1)
      if (area.r1 === area.r2 && col >= area.c1 && col <= area.c2) return this.cell(value.sheet, area.r1, col)
      return this.cell(value.sheet, area.r1, area.c1)
    }
    if (Array.isArray(value)) return value[0]?.[0] ?? null
    return value
  }

  private matrix(value: Value): Matrix | Scalar {
    if (!isRef(value)) return value
    const sheet = this.sheets.get(value.sheet.toLowerCase())
    if (!sheet) return err('#REF!')
    const area = value.area
    const r2 = Math.min(area.r2, Math.max(sheet.maxRow, area.r1)), c2 = Math.min(area.c2, Math.max(sheet.maxCol, area.c1))
    if ((r2 - area.r1 + 1) * (c2 - area.c1 + 1) > 2_000_000) return err('#VALUE!', 'Ranges over two million cells')
    const rows: Matrix = []
    for (let row = area.r1; row <= r2; row++) {
      const line: Scalar[] = []
      for (let col = area.c1; col <= c2; col++) line.push(this.cell(sheet.name, row, col))
      rows.push(line)
    }
    return rows
  }

  private resolve(token: RefToken, ctx: Ctx): Value {
    if (isBrokenRef(token)) return err('#REF!')
    if (token.book) return err('#REF!', 'Links to other workbooks')
    if (token.sheets.length > 1) return err('#VALUE!', '3-D references')
    const move = (value: number, absolute: boolean, delta: number) => absolute ? value : value + delta
    const r1 = token.kind === 'cols' ? 1 : move(token.a.row, token.a.rowAbs, ctx.dRow)
    const r2 = token.kind === 'cols' ? MAX_ROW : move(token.b.row, token.b.rowAbs, ctx.dRow)
    const c1 = token.kind === 'rows' ? 1 : move(token.a.col, token.a.colAbs, ctx.dCol)
    const c2 = token.kind === 'rows' ? MAX_COL : move(token.b.col, token.b.colAbs, ctx.dCol)
    if (Math.min(r1, r2) < 1 || Math.min(c1, c2) < 1 || Math.max(r1, r2) > MAX_ROW || Math.max(c1, c2) > MAX_COL) return err('#REF!')
    const sheet = token.sheets[0] ? this.sheets.get(token.sheets[0].toLowerCase())?.name ?? token.sheets[0] : ctx.sheet
    return { kind: 'ref', sheet, area: { r1: Math.min(r1, r2), c1: Math.min(c1, c2), r2: Math.max(r1, r2), c2: Math.max(c1, c2) } }
  }

  private evaluate(node: Node, ctx: Ctx): Value {
    switch (node.t) {
      case 'num': return node.v
      case 'str': return node.v
      case 'bool': return node.v
      case 'err': return err(node.v)
      case 'bad': return err('#VALUE!', node.why)
      case 'ref': return this.resolve(node.token, ctx)
      case 'arr': return node.rows.map(row => row.map(item => this.scalar(this.evaluate(item, ctx), ctx.row, ctx.col)))
      case 'name': {
        const local = ctx.locals?.get(node.name.toLowerCase())
        if (local !== undefined) return local
        const scope = (node.sheet ?? ctx.sheet).toLowerCase()
        const target = this.names.get(`${scope}|${node.name.toLowerCase()}`) ?? this.names.get(`|${node.name.toLowerCase()}`)
        if (target === undefined) {
          const table = resolveTableRef(this.workbook, node.name, null, ctx.row)
          return table ? { kind: 'ref', sheet: table.sheet, area: table.area } : err('#NAME?')
        }
        if (this.active.has(`name:${node.name}`)) return err('#REF!')
        this.active.add(`name:${node.name}`)
        const value = this.evaluate(this.ast(target), { ...ctx, dRow: 0, dCol: 0, locals: null })
        this.active.delete(`name:${node.name}`)
        return value
      }
      case 'table': {
        const target = resolveTableRef(this.workbook, node.name, node.spec, ctx.row + ctx.dRow)
        return target ? { kind: 'ref', sheet: target.sheet, area: target.area } : err('#REF!')
      }
      case 'un': {
        const value = this.evaluate(node.a, ctx)
        return this.map1(value, item => node.op === '-' ? -this.num(item) : this.num(item), ctx)
      }
      case 'pct': return this.map1(this.evaluate(node.a, ctx), item => this.num(item) / 100, ctx)
      case 'bin': return this.binary(node.op, this.evaluate(node.a, ctx), this.evaluate(node.b, ctx), ctx)
      case 'fn': return this.call(node, ctx)
    }
  }

  private num(value: Scalar): number {
    if (typeof value === 'number') return value
    if (typeof value === 'boolean') return value ? 1 : 0
    if (value === null || value === '') return 0
    if (typeof value === 'string') {
      const parsed = Number(value.replace(/,/g, '').trim().replace(/%$/, ''))
      if (Number.isNaN(parsed)) throw err('#VALUE!')
      return value.trim().endsWith('%') ? parsed / 100 : parsed
    }
    throw value
  }

  private map1(value: Value, fn: (item: Scalar) => Scalar, ctx: Ctx): Value {
    const data = this.matrix(value)
    const one = (item: Scalar): Scalar => { if (isError(item)) return item; try { return fn(item) } catch (failure) { return isError(failure) ? failure : err('#VALUE!') } }
    return Array.isArray(data) ? data.map(row => row.map(one)) : one(isRef(value) ? this.scalar(value, ctx.row, ctx.col) : data)
  }

  private binary(op: string, left: Value, right: Value, ctx: Ctx): Value {
    const a = this.matrix(left), b = this.matrix(right)
    const one = (x: Scalar, y: Scalar): Scalar => {
      if (isError(x)) return x
      if (isError(y)) return y
      try {
        switch (op) {
          case '+': return this.num(x) + this.num(y)
          case '-': return this.num(x) - this.num(y)
          case '*': return this.num(x) * this.num(y)
          case '/': { const d = this.num(y); return d === 0 ? err('#DIV/0!') : this.num(x) / d }
          case '^': { const r = Math.pow(this.num(x), this.num(y)); return Number.isFinite(r) ? r : err('#NUM!') }
          case '&': return `${this.text(x)}${this.text(y)}`
          default: return compareValues(x, y, op)
        }
      } catch (failure) { return isError(failure) ? failure : err('#VALUE!') }
    }
    if (!Array.isArray(a) && !Array.isArray(b)) return one(a, b)
    const rows = Math.max(Array.isArray(a) ? a.length : 1, Array.isArray(b) ? b.length : 1)
    const cols = Math.max(Array.isArray(a) ? a[0]?.length ?? 0 : 1, Array.isArray(b) ? b[0]?.length ?? 0 : 1)
    const at = (m: Matrix | Scalar, r: number, c: number): Scalar => Array.isArray(m) ? (m[m.length === 1 ? 0 : r]?.[m[0]?.length === 1 ? 0 : c] ?? err('#N/A')) : m
    void ctx
    return Array.from({ length: rows }, (_, r) => Array.from({ length: cols }, (_, c) => one(at(a, r, c), at(b, r, c))))
  }

  private text(value: Scalar): string {
    if (value === null) return ''
    if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
    if (typeof value === 'number') return String(+value.toPrecision(15))
    if (isError(value)) throw value
    return value
  }

  private truthy(value: Scalar): boolean {
    if (isError(value)) throw value
    if (typeof value === 'string') { if (/^true$/i.test(value)) return true; if (/^false$/i.test(value)) return false; throw err('#VALUE!') }
    return Boolean(value)
  }

  private arg(node: Node | null, ctx: Ctx): Value {
    return node ? this.evaluate(node, ctx) : null
  }

  private call(node: Extract<Node, { t: 'fn' }>, ctx: Ctx): Value {
    const { name, args } = node
    const scalarArg = (index: number) => this.scalar(this.arg(args[index] ?? null, ctx), ctx.row, ctx.col)
    try {
      switch (name) {
        case 'IF': {
          const test = this.arg(args[0], ctx)
          if (Array.isArray(this.matrix(test))) {
            const data = this.matrix(test) as Matrix
            const yes = this.matrix(this.arg(args[1] ?? null, ctx)), no = args.length > 2 ? this.matrix(this.arg(args[2], ctx)) : false
            const pick = (m: Matrix | Scalar, r: number, c: number) => Array.isArray(m) ? m[m.length === 1 ? 0 : r]?.[m[0].length === 1 ? 0 : c] ?? null : m
            return data.map((row, r) => row.map((item, c) => isError(item) ? item : this.truthy(item) ? pick(yes, r, c) : pick(no, r, c)))
          }
          const value = this.scalar(test, ctx.row, ctx.col)
          if (isError(value)) return value
          return this.truthy(value) ? this.arg(args[1] ?? null, ctx) ?? 0 : args.length > 2 ? this.arg(args[2], ctx) ?? 0 : false
        }
        case 'IFERROR': case 'IFNA': {
          const value = this.arg(args[0], ctx)
          const data = this.matrix(value)
          const bad = (item: Scalar) => isError(item) && (name === 'IFERROR' || item.error === '#N/A')
          if (Array.isArray(data)) { const fallback = this.scalar(this.arg(args[1] ?? null, ctx), ctx.row, ctx.col); return data.map(row => row.map(item => bad(item) ? fallback : item)) }
          return bad(isRef(value) ? this.scalar(value, ctx.row, ctx.col) : data) ? this.arg(args[1] ?? null, ctx) : value
        }
        case 'IFS': {
          for (let index = 0; index + 1 < args.length; index += 2) { const test = scalarArg(index); if (isError(test)) return test; if (this.truthy(test)) return this.arg(args[index + 1], ctx) }
          return err('#N/A')
        }
        case 'SWITCH': {
          const subject = scalarArg(0)
          let index = 1
          for (; index + 1 < args.length; index += 2) if (compareValues(subject, scalarArg(index), '=') === true) return this.arg(args[index + 1], ctx)
          return index < args.length ? this.arg(args[index], ctx) : err('#N/A')
        }
        case 'CHOOSE': { const pick = Math.trunc(this.num(scalarArg(0))); return pick >= 1 && pick < args.length ? this.arg(args[pick], ctx) : err('#VALUE!') }
        case 'AND': case 'OR': case 'XOR': {
          const values: boolean[] = []
          for (const item of args) {
            const data = this.matrix(this.arg(item, ctx))
            for (const value of Array.isArray(data) ? data.flat() : [data]) {
              if (isError(value)) return value
              if (value === null || (typeof value === 'string' && Array.isArray(data))) continue
              values.push(this.truthy(value))
            }
          }
          if (!values.length) return err('#VALUE!')
          return name === 'AND' ? values.every(Boolean) : name === 'OR' ? values.some(Boolean) : values.filter(Boolean).length % 2 === 1
        }
        case 'NOT': return this.map1(this.arg(args[0], ctx), item => !this.truthy(item), ctx)
        case 'LET': {
          const locals = new Map(ctx.locals ?? [])
          const inner = { ...ctx, locals }
          for (let index = 0; index + 1 < args.length; index += 2) {
            const label = args[index]
            if (!label || label.t !== 'name') return err('#VALUE!')
            locals.set(label.name.replace(/^_xlpm\./i, '').toLowerCase(), this.arg(args[index + 1], inner))
          }
          return this.arg(args[args.length - 1] ?? null, inner)
        }
        case 'ROW': case 'COLUMN': {
          if (!args.length || !args[0]) return name === 'ROW' ? ctx.row : ctx.col
          const ref = this.arg(args[0], ctx)
          return isRef(ref) ? (name === 'ROW' ? ref.area.r1 : ref.area.c1) : err('#VALUE!')
        }
        case 'ROWS': case 'COLUMNS': {
          const ref = this.arg(args[0], ctx)
          if (isRef(ref)) return name === 'ROWS' ? ref.area.r2 - ref.area.r1 + 1 : ref.area.c2 - ref.area.c1 + 1
          const data = this.matrix(ref)
          return Array.isArray(data) ? (name === 'ROWS' ? data.length : data[0]?.length ?? 0) : 1
        }
        case 'ISBLANK': { const value = scalarArg(0); return value === null }
        case 'ISFORMULA': { const ref = this.arg(args[0], ctx); return isRef(ref) ? Boolean(this.sheets.get(ref.sheet.toLowerCase())?.cells.get(`${ref.area.r1}:${ref.area.c1}`)?.formula) : false }
        case 'INDIRECT': {
          const text = this.text(scalarArg(0))
          const bang = text.lastIndexOf('!')
          const sheet = bang >= 0 ? text.slice(0, bang).replace(/^'|'$/g, '').replace(/''/g, "'") : ctx.sheet
          const area = parseArea(bang >= 0 ? text.slice(bang + 1) : text)
          if (!area) { const target = this.names.get(`|${text.toLowerCase()}`); return target ? this.evaluate(this.ast(target), { ...ctx, dRow: 0, dCol: 0 }) : err('#REF!') }
          return { kind: 'ref', sheet, area }
        }
        case 'OFFSET': {
          const base = this.arg(args[0], ctx)
          if (!isRef(base)) return err('#VALUE!')
          const rows = Math.trunc(this.num(scalarArg(1))), cols = Math.trunc(this.num(scalarArg(2)))
          const height = args[3] ? Math.trunc(this.num(scalarArg(3))) : base.area.r2 - base.area.r1 + 1
          const width = args[4] ? Math.trunc(this.num(scalarArg(4))) : base.area.c2 - base.area.c1 + 1
          const r1 = base.area.r1 + rows, c1 = base.area.c1 + cols
          if (r1 < 1 || c1 < 1 || height < 1 || width < 1) return err('#REF!')
          return { kind: 'ref', sheet: base.sheet, area: { r1, c1, r2: r1 + height - 1, c2: c1 + width - 1 } }
        }
        case 'INDEX': {
          const source = this.arg(args[0], ctx)
          const row = args[1] ? Math.trunc(this.num(scalarArg(1))) : 0, col = args[2] ? Math.trunc(this.num(scalarArg(2))) : 0
          if (isRef(source)) {
            const { area } = source
            const single = area.r1 === area.r2 ? 'row' : area.c1 === area.c2 ? 'col' : null
            const r = single === 'row' && !col ? area.r1 : row ? area.r1 + row - 1 : null
            const c = single === 'row' && !col ? area.c1 + row - 1 : single === 'col' && !col ? area.c1 : col ? area.c1 + col - 1 : null
            if ((r !== null && r > area.r2) || (c !== null && c > area.c2)) return err('#REF!')
            return { kind: 'ref', sheet: source.sheet, area: { r1: r ?? area.r1, r2: r ?? area.r2, c1: c ?? area.c1, c2: c ?? area.c2 } }
          }
          const data = this.matrix(source)
          if (!Array.isArray(data)) return data
          const r = data.length === 1 && !col ? 1 : row, c = data.length === 1 && !col ? row : col || 1
          return data[(r || 1) - 1]?.[(c || 1) - 1] ?? err('#REF!')
        }
        case 'XLOOKUP': case 'XMATCH': {
          const needle = scalarArg(0)
          const haystack = this.matrix(this.arg(args[1] ?? null, ctx))
          const list = Array.isArray(haystack) ? (haystack.length === 1 ? haystack[0] : haystack.map(row => row[0])) : [haystack]
          const byRow = Array.isArray(haystack) && haystack.length === 1 && haystack[0].length > 1
          const modeIndex = name === 'XLOOKUP' ? 4 : 2
          const mode = args[modeIndex] ? this.num(scalarArg(modeIndex)) : 0
          const search = args[modeIndex + 1] ? this.num(scalarArg(modeIndex + 1)) : 1
          const position = lookup(needle, list, mode, search)
          if (name === 'XMATCH') return position < 0 ? err('#N/A') : position + 1
          if (position < 0) return args[3] ? this.arg(args[3], ctx) : err('#N/A')
          const result = this.arg(args[2] ?? null, ctx)
          if (isRef(result)) {
            const { area } = result
            return byRow ? { kind: 'ref', sheet: result.sheet, area: { r1: area.r1, r2: area.r2, c1: area.c1 + position, c2: area.c1 + position } } : { kind: 'ref', sheet: result.sheet, area: { r1: area.r1 + position, r2: area.r1 + position, c1: area.c1, c2: area.c2 } }
          }
          const data = this.matrix(result)
          if (!Array.isArray(data)) return data
          return byRow ? data.map(row => [row[position] ?? err('#N/A')]) : [data[position] ?? [err('#N/A')]]
        }
        case 'FILTER': {
          const data = this.matrix(this.arg(args[0], ctx))
          const include = this.matrix(this.arg(args[1] ?? null, ctx))
          if (!Array.isArray(data) || !Array.isArray(include)) return err('#VALUE!')
          const byRows = include.length === data.length && include[0]?.length === 1
          const keep = (item: Scalar) => !isError(item) && item !== null && item !== false && item !== 0 && item !== ''
          const out = byRows ? data.filter((_, index) => keep(include[index][0])) : data.map(row => row.filter((_, index) => keep(include[0]?.[index] ?? null)))
          return out.length && out[0].length ? out : args[2] ? this.arg(args[2], ctx) : err('#CALC!')
        }
        case 'SUMIF': case 'COUNTIF': case 'AVERAGEIF': case 'SUMIFS': case 'COUNTIFS': case 'AVERAGEIFS': case 'MINIFS': case 'MAXIFS': return conditionalTotal(name, args.map(item => this.matrix(this.arg(item, ctx)) as Matrix | Scalar))
        case 'TEXT': {
          const value = scalarArg(0)
          if (isError(value)) return value
          const code = this.text(scalarArg(1))
          if (typeof value === 'string' && Number.isNaN(Number(value))) return value
          return formatNumber(this.num(value), code, this.workbook.date1904)
        }
        case 'LAMBDA': case 'MAP': case 'REDUCE': case 'SCAN': case 'BYROW': case 'BYCOL': case 'MAKEARRAY': case 'GROUPBY': case 'PIVOTBY':
          return err('#VALUE!', `${name} isn’t calculated in the browser`)
      }
      const fn = (formulajs as unknown as Record<string, ((...input: unknown[]) => unknown) | undefined>)[name] ?? (formulajs as unknown as Record<string, Record<string, (...input: unknown[]) => unknown>>)[name.split('.')[0]]?.[name.split('.').slice(1).join('.')]
      if (typeof fn !== 'function') return err('#NAME?', `${name} isn’t calculated in the browser`)
      const values = args.map(item => {
        const value = this.arg(item, ctx)
        return item ? toLib(this.matrix(value) as Scalar | Matrix) : undefined
      })
      return fromLib(fn(...values))
    } catch (failure) {
      return isError(failure) ? failure : err('#VALUE!')
    }
  }
}

function lookup(needle: Scalar, list: Scalar[], mode: number, search: number) {
  const order = search < 0 ? list.map((_, index) => list.length - 1 - index) : list.map((_, index) => index)
  if (mode === 2 && typeof needle === 'string') { const pattern = wildcard(needle); return order.find(index => typeof list[index] === 'string' && pattern.test(list[index] as string)) ?? -1 }
  for (const index of order) if (compareValues(list[index], needle, '=') === true) return index
  if (mode === -1 || mode === 1) {
    let best = -1
    for (const index of order) {
      const item = list[index]
      if (item === null || typeof item !== typeof needle) continue
      const smaller = compareValues(item, needle, '<') === true
      if (mode === -1 ? !smaller : smaller) continue
      if (best < 0 || compareValues(item, list[best], mode === -1 ? '>' : '<') === true) best = index
    }
    return best
  }
  return -1
}

function rank(value: Scalar) {
  if (value === null || typeof value === 'number') return 0
  if (typeof value === 'string') return 1
  return 2
}

export function compareValues(x: Scalar, y: Scalar, op: string): Scalar {
  if (isError(x)) return x
  if (isError(y)) return y
  let a: Scalar = x, b: Scalar = y
  if (a === null) a = typeof b === 'string' ? '' : typeof b === 'boolean' ? false : 0
  if (b === null) b = typeof a === 'string' ? '' : typeof a === 'boolean' ? false : 0
  let order: number
  if (rank(a) !== rank(b)) order = rank(a) - rank(b)
  else if (typeof a === 'string') order = a.toLowerCase().localeCompare((b as string).toLowerCase())
  else order = Number(a) - Number(b)
  switch (op) {
    case '=': return order === 0
    case '<>': return order !== 0
    case '<': return order < 0
    case '>': return order > 0
    case '<=': return order <= 0
    case '>=': return order >= 0
  }
  return err('#VALUE!')
}

const engines = new WeakMap<Workbook, Engine>()
export function engineFor(workbook: Workbook) {
  let engine = engines.get(workbook)
  if (!engine) { engine = new Engine(workbook); engines.set(workbook, engine) }
  return engine
}

/** Formula cells whose saved result is missing (edited here) and every formula that depends on them: these are recalculated in the browser. */
export function staleCells(workbook: Workbook, limit = 50_000) {
  const stale = new Set<string>()
  const queue: { sheet: Sheet; row: number; col: number }[] = []
  for (const sheet of workbook.sheets) for (const cell of sheet.formulaCells) {
    if (cell.value !== null || cell.error) continue
    const key = `${sheet.name}!${cell.row}:${cell.col}`
    stale.add(key)
    queue.push({ sheet, row: cell.row, col: cell.col })
  }
  for (let at = 0; at < queue.length && stale.size < limit; at++) {
    const current = queue[at]
    for (const item of dependents(workbook, current.sheet, current.row, current.col)) {
      const key = `${item.sheet}!${item.cell.row}:${item.cell.col}`
      if (stale.has(key)) continue
      stale.add(key)
      const sheet = workbook.sheets.find(entry => entry.name === item.sheet)
      if (sheet) queue.push({ sheet, row: item.cell.row, col: item.cell.col })
    }
  }
  return stale
}

export function showScalar(value: Scalar) {
  if (value === null) return ''
  if (isError(value)) return value.error
  if (typeof value === 'boolean') return value ? 'TRUE' : 'FALSE'
  return value
}

export const cellKey = (sheet: string, row: number, col: number) => `${sheet}!${cellName(row, col)}`
