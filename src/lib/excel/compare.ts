import { displayValue, type Sheet, type Workbook } from './workbook'
import { patternKey } from './formula'
import { cellName } from './refs'

export type DiffChange = 'added' | 'removed' | 'changed'
export type DiffItem = { kind: 'sheet' | 'row' | 'formula' | 'value' | 'rule' | 'validation' | 'name' | 'macro'; change: DiffChange; sheet: string | null; at: string; before: string | null; after: string | null }
export type LineOp = { op: ' ' | '-' | '+'; text: string }
export type ModuleDiff = { name: string; change: DiffChange; lines: LineOp[] }
export type Comparison = { items: DiffItem[]; modules: ModuleDiff[]; counts: Record<DiffItem['kind'], number>; truncated: boolean }

/** Myers' O(ND) line diff. */
export function diffLines(before: string[], after: string[]): LineOp[] {
  const n = before.length, m = after.length, max = n + m
  const v = new Map<number, number>([[1, 0]])
  const trace: Map<number, number>[] = []
  outer: for (let d = 0; d <= max; d++) {
    trace.push(new Map(v))
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && (v.get(k - 1) ?? -1) < (v.get(k + 1) ?? -1)) ? v.get(k + 1) ?? 0 : (v.get(k - 1) ?? 0) + 1
      let y = x - k
      while (x < n && y < m && before[x] === after[y]) { x++; y++ }
      v.set(k, x)
      if (x >= n && y >= m) break outer
    }
    if (d > 4000) return [...before.map(text => ({ op: '-' as const, text })), ...after.map(text => ({ op: '+' as const, text }))]
  }
  const ops: LineOp[] = []
  let x = n, y = m
  for (let d = trace.length - 1; d >= 0; d--) {
    const state = trace[d]
    const k = x - y
    const prevK = k === -d || (k !== d && (state.get(k - 1) ?? -1) < (state.get(k + 1) ?? -1)) ? k + 1 : k - 1
    const prevX = state.get(prevK) ?? 0, prevY = prevX - prevK
    while (x > prevX && y > prevY) { ops.push({ op: ' ', text: before[x - 1] }); x--; y-- }
    if (d > 0) { if (x === prevX) ops.push({ op: '+', text: after[y - 1] }); else ops.push({ op: '-', text: before[x - 1] }) }
    x = prevX; y = prevY
  }
  return ops.reverse()
}

function summarizeRow(row: Map<number, string> | undefined) {
  if (!row) return 'empty row'
  const text = [...row.entries()].sort((x, y) => x[0] - y[0]).map(([, value]) => value.startsWith('=') ? 'formula' : value).join(' · ')
  return text.length > 120 ? `${text.slice(0, 120)}…` : text
}

export function compareWorkbooks(left: Workbook, right: Workbook, options: { values: boolean; limit?: number } = { values: true }): Comparison {
  const limit = options.limit ?? 5000
  const items: DiffItem[] = []
  let truncated = false
  const push = (item: DiffItem) => { if (items.length >= limit) { truncated = true; return } items.push(item) }
  const leftSheets = new Map(left.sheets.map(sheet => [sheet.name.toLowerCase(), sheet]))
  const rightSheets = new Map(right.sheets.map(sheet => [sheet.name.toLowerCase(), sheet]))
  for (const sheet of left.sheets) if (!rightSheets.has(sheet.name.toLowerCase())) push({ kind: 'sheet', change: 'removed', sheet: sheet.name, at: sheet.name, before: `${sheet.cells.size} cells`, after: null })
  for (const sheet of right.sheets) if (!leftSheets.has(sheet.name.toLowerCase())) push({ kind: 'sheet', change: 'added', sheet: sheet.name, at: sheet.name, before: null, after: `${sheet.cells.size} cells` })
  for (const [key, a] of leftSheets) {
    const b = rightSheets.get(key)
    if (!b) continue
    const rowsOf = (workbook: Workbook, sheet: Sheet) => {
      const rows = new Map<number, Map<number, string>>()
      for (const cell of sheet.cells.values()) {
        const text = cell.formula !== null ? `=${patternKey(cell.formula, cell.row, cell.col)}` : options.values ? displayValue(workbook, cell) : ''
        if (!text) continue
        const row = rows.get(cell.row) ?? new Map<number, string>()
        row.set(cell.col, text)
        rows.set(cell.row, row)
      }
      const last = Math.max(0, ...rows.keys())
      return { rows, signatures: Array.from({ length: last }, (_, index) => [...(rows.get(index + 1) ?? new Map()).entries()].sort((x, y) => x[0] - y[0]).map(([col, text]) => `${col}\u0001${text}`).join('\u0002')) }
    }
    const before = rowsOf(left, a), after = rowsOf(right, b)
    const compareRow = (oldRow: number, newRow: number) => {
      const cols = new Set([...(before.rows.get(oldRow)?.keys() ?? []), ...(after.rows.get(newRow)?.keys() ?? [])])
      for (const col of [...cols].sort((x, y) => x - y)) {
        const oldCell = a.cells.get(`${oldRow}:${col}`) ?? null, newCell = b.cells.get(`${newRow}:${col}`) ?? null
        const at = cellName(newRow, col)
        const fa = oldCell?.formula ?? null, fb = newCell?.formula ?? null
        if ((fa === null) !== (fb === null) || (fa !== null && fb !== null && patternKey(fa, oldRow, col) !== patternKey(fb, newRow, col))) {
          push({ kind: 'formula', change: fa === null ? 'added' : fb === null ? 'removed' : 'changed', sheet: b.name, at, before: fa === null ? null : `=${fa}`, after: fb === null ? null : `=${fb}` })
          continue
        }
        if (!options.values || fa !== null) continue
        const va = displayValue(left, oldCell), vb = displayValue(right, newCell)
        if (va !== vb) push({ kind: 'value', change: !va ? 'added' : !vb ? 'removed' : 'changed', sheet: b.name, at, before: va || null, after: vb || null })
      }
    }
    const ops = before.signatures.length + after.signatures.length > 40_000 ? null : diffLines(before.signatures, after.signatures)
    if (!ops) {
      for (let row = 1; row <= Math.max(before.signatures.length, after.signatures.length); row++) compareRow(row, row)
    } else {
      let oldRow = 0, newRow = 0
      const pending: { op: '-' | '+'; row: number }[] = []
      const flush = () => {
        const removed = pending.filter(item => item.op === '-'), added = pending.filter(item => item.op === '+')
        const pairs = Math.min(removed.length, added.length)
        for (let index = 0; index < pairs; index++) compareRow(removed[index].row, added[index].row)
        for (const item of removed.slice(pairs)) if (before.signatures[item.row - 1]) push({ kind: 'row', change: 'removed', sheet: b.name, at: `row ${item.row}`, before: summarizeRow(before.rows.get(item.row)), after: null })
        for (const item of added.slice(pairs)) if (after.signatures[item.row - 1]) push({ kind: 'row', change: 'added', sheet: b.name, at: `row ${item.row}`, before: null, after: summarizeRow(after.rows.get(item.row)) })
        pending.length = 0
      }
      for (const op of ops) {
        if (op.op === ' ') { flush(); oldRow++; newRow++; continue }
        if (op.op === '-') pending.push({ op: '-', row: ++oldRow })
        else pending.push({ op: '+', row: ++newRow })
      }
      flush()
    }
    const ruleKey = (workbook: Workbook, rule: (typeof a.cf)[number]) => {
      const dxf = rule.dxfId !== null ? workbook.dxfs[rule.dxfId] : undefined
      return `${rule.sqref}|${rule.type}|${rule.operator ?? ''}|${rule.formulas.join('|')}|${rule.text ?? ''}|${rule.stopIfTrue}|${dxf ? `${dxf.fill}${dxf.font}${dxf.bold}` : rule.raw.replace(/priority="\d+"/, '').replace(/dxfId="\d+"/, '')}`
    }
    const describeRule = (rule: (typeof a.cf)[number]) => `${rule.type}${rule.operator ? ` ${rule.operator}` : ''}${rule.formulas.length ? ` =${rule.formulas.join(' , =')}` : ''}`
    const leftRules = new Map<string, number>(), rightRules = new Map<string, number>()
    for (const rule of a.cf) { const k = ruleKey(left, rule); leftRules.set(k, (leftRules.get(k) ?? 0) + 1) }
    for (const rule of b.cf) { const k = ruleKey(right, rule); rightRules.set(k, (rightRules.get(k) ?? 0) + 1) }
    for (const rule of a.cf) { const k = ruleKey(left, rule); const count = rightRules.get(k) ?? 0; if (count > 0) rightRules.set(k, count - 1); else push({ kind: 'rule', change: 'removed', sheet: b.name, at: rule.sqref, before: describeRule(rule), after: null }) }
    for (const rule of b.cf) { const k = ruleKey(right, rule); const count = leftRules.get(k) ?? 0; if (count > 0) leftRules.set(k, count - 1); else push({ kind: 'rule', change: 'added', sheet: b.name, at: rule.sqref, before: null, after: describeRule(rule) }) }
    const validationKey = (item: (typeof a.validations)[number]) => `${item.sqref}|${item.type}|${item.operator ?? ''}|${item.formulas.join('|')}`
    const leftValidations = new Set(a.validations.map(validationKey)), rightValidations = new Set(b.validations.map(validationKey))
    for (const item of a.validations) if (!rightValidations.has(validationKey(item))) push({ kind: 'validation', change: 'removed', sheet: b.name, at: item.sqref, before: `${item.type} ${item.formulas.map(formula => `=${formula}`).join(' , ')}`, after: null })
    for (const item of b.validations) if (!leftValidations.has(validationKey(item))) push({ kind: 'validation', change: 'added', sheet: b.name, at: item.sqref, before: null, after: `${item.type} ${item.formulas.map(formula => `=${formula}`).join(' , ')}` })
  }
  const nameKey = (name: Workbook['names'][number]) => `${name.scope ?? ''}|${name.name.toLowerCase()}`
  const leftNames = new Map(left.names.map(name => [nameKey(name), name])), rightNames = new Map(right.names.map(name => [nameKey(name), name]))
  for (const [key, name] of leftNames) {
    const other = rightNames.get(key)
    if (!other) push({ kind: 'name', change: 'removed', sheet: name.scope, at: name.name, before: `=${name.refersTo}`, after: null })
    else if (other.refersTo !== name.refersTo) push({ kind: 'name', change: 'changed', sheet: name.scope, at: name.name, before: `=${name.refersTo}`, after: `=${other.refersTo}` })
  }
  for (const [key, name] of rightNames) if (!leftNames.has(key)) push({ kind: 'name', change: 'added', sheet: name.scope, at: name.name, before: null, after: `=${name.refersTo}` })
  const modules: ModuleDiff[] = []
  const leftModules = new Map((left.vba?.modules ?? []).map(module => [module.name.toLowerCase(), module]))
  const rightModules = new Map((right.vba?.modules ?? []).map(module => [module.name.toLowerCase(), module]))
  for (const [key, module] of leftModules) {
    const other = rightModules.get(key)
    if (!other) { modules.push({ name: module.name, change: 'removed', lines: module.code.split(/\r?\n/).map(text => ({ op: '-', text })) }); continue }
    if (other.code !== module.code) modules.push({ name: module.name, change: 'changed', lines: diffLines(module.code.split(/\r?\n/), other.code.split(/\r?\n/)) })
  }
  for (const [key, module] of rightModules) if (!leftModules.has(key)) modules.push({ name: module.name, change: 'added', lines: module.code.split(/\r?\n/).map(text => ({ op: '+', text })) })
  for (const module of modules) push({ kind: 'macro', change: module.change, sheet: null, at: module.name, before: null, after: `${module.lines.filter(line => line.op === '+').length} added, ${module.lines.filter(line => line.op === '-').length} removed lines` })
  const counts = { sheet: 0, row: 0, formula: 0, value: 0, rule: 0, validation: 0, name: 0, macro: 0 }
  for (const item of items) counts[item.kind]++
  return { items, modules, counts, truncated }
}
