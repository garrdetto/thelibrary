import { VOLATILE, functionsOf, nestingDepth, patternKey, refsOf, type FormulaRef } from './formula'
import { MAX_COL, MAX_ROW, areaName, compressAreas, contains, overlaps, type Area } from './refs'
import { planMerges } from './edits'
import { resolveTableRef } from './tables'
import type { Cell, Sheet, Workbook } from './workbook'

export type Severity = 'high' | 'medium' | 'low' | 'info'
export type InsightCategory = 'errors' | 'consistency' | 'performance' | 'links' | 'formatting' | 'names' | 'macros' | 'ideas'
export type Insight = { id: string; severity: Severity; category: InsightCategory; title: string; detail: string; sheet: string | null; refs: string[]; fix?: 'merge-rules' | 'remove-names' }

export type FormulaPattern = { sheet: string; key: string; formula: string; first: string; areas: Area[]; range: string; count: number }
export type SheetLink = { from: string; to: string; count: number; kinds: string[] }
export type Analysis = {
  stats: { sheets: number; formulas: number; patterns: number; rules: number; validations: number; names: number; modules: number; crossSheet: number; external: number; errors: number; volatile: number }
  insights: Insight[]
  patterns: FormulaPattern[]
  links: SheetLink[]
  score: number
}

type Resolved = { sheet: string; area: Area; external: boolean }

export function nameMap(workbook: Workbook) {
  const map = new Map<string, string>()
  for (const name of workbook.names) map.set(`${(name.scope ?? '').toLowerCase()}|${name.name.toLowerCase()}`, name.refersTo)
  return map
}

export function resolveRefs(workbook: Workbook, hostSheet: string, refs: FormulaRef[], names = nameMap(workbook), depth = 0, hostRow = 0): Resolved[] {
  const out: Resolved[] = []
  for (const ref of refs) {
    if (ref.broken) continue
    if (ref.name) {
      if (depth > 4) continue
      const scoped = ref.sheets[0] ?? hostSheet
      const target = names.get(`${scoped.toLowerCase()}|${ref.name.toLowerCase()}`) ?? names.get(`|${ref.name.toLowerCase()}`)
      if (target) out.push(...resolveRefs(workbook, hostSheet, refsOf(target), names, depth + 1, hostRow))
      else { const table = resolveTableRef(workbook, ref.name, ref.struct ?? null, hostRow); if (table) out.push({ ...table, external: false }) }
      continue
    }
    if (!ref.area) continue
    if (ref.book) { out.push({ sheet: `[${ref.book}]${ref.sheets.join(':')}`, area: ref.area, external: true }); continue }
    if (ref.sheets.length === 2) {
      const start = workbook.sheets.findIndex(sheet => sheet.name.toLowerCase() === ref.sheets[0].toLowerCase())
      const end = workbook.sheets.findIndex(sheet => sheet.name.toLowerCase() === ref.sheets[1].toLowerCase())
      for (let index = Math.min(start, end); index >= 0 && index <= Math.max(start, end); index++) out.push({ sheet: workbook.sheets[index].name, area: ref.area, external: false })
      continue
    }
    const sheetName = ref.sheets[0] ? workbook.sheets.find(sheet => sheet.name.toLowerCase() === ref.sheets[0].toLowerCase())?.name ?? ref.sheets[0] : hostSheet
    out.push({ sheet: sheetName, area: ref.area, external: false })
  }
  return out
}

type IndexEntry = { cell: Cell; sheet: string; order: number }
type SheetIndex = { exact: Map<string, IndexEntry[]>; ranges: Map<string, { area: Area; entries: IndexEntry[] }> }
const indexes = new WeakMap<Workbook, Map<string, SheetIndex>>()

/** Which formulas read which cells: single cells by address, ranges grouped by their area so formulas sharing one are checked once. */
function refIndex(workbook: Workbook) {
  const cached = indexes.get(workbook)
  if (cached) return cached
  const names = nameMap(workbook)
  const index = new Map<string, SheetIndex>()
  let order = 0
  for (const sheet of workbook.sheets) for (const cell of sheet.formulaCells) {
    if (!cell.formula) continue
    const entry: IndexEntry = { cell, sheet: sheet.name, order: order++ }
    for (const ref of resolveRefs(workbook, sheet.name, refsOf(cell.formula), names, 0, cell.row)) {
      if (ref.external) continue
      const key = ref.sheet.toLowerCase()
      let target = index.get(key)
      if (!target) { target = { exact: new Map(), ranges: new Map() }; index.set(key, target) }
      const { area } = ref
      if (area.r1 === area.r2 && area.c1 === area.c2) {
        const list = target.exact.get(`${area.r1}:${area.c1}`)
        if (list) list.push(entry); else target.exact.set(`${area.r1}:${area.c1}`, [entry])
      } else {
        const areaKey = `${area.r1}:${area.c1}:${area.r2}:${area.c2}`
        const group = target.ranges.get(areaKey)
        if (group) group.entries.push(entry); else target.ranges.set(areaKey, { area, entries: [entry] })
      }
    }
  }
  indexes.set(workbook, index)
  return index
}

export function precedents(workbook: Workbook, sheet: Sheet, cell: Cell) {
  return cell.formula ? resolveRefs(workbook, sheet.name, refsOf(cell.formula), undefined, 0, cell.row) : []
}

const inOrder = (found: Set<IndexEntry>) => [...found].sort((a, b) => a.order - b.order).map(item => ({ sheet: item.sheet, cell: item.cell }))

export function dependents(workbook: Workbook, sheet: Sheet, row: number, col: number) {
  const index = refIndex(workbook).get(sheet.name.toLowerCase())
  if (!index) return []
  const found = new Set<IndexEntry>(index.exact.get(`${row}:${col}`))
  for (const group of index.ranges.values()) if (contains(group.area, row, col)) for (const entry of group.entries) found.add(entry)
  return inOrder(found)
}

/** Every formula that reads any cell of the areas directly. */
export function areaDependents(workbook: Workbook, sheet: Sheet, areas: Area[]) {
  const index = refIndex(workbook).get(sheet.name.toLowerCase())
  if (!index) return []
  const found = new Set<IndexEntry>()
  for (const [key, entries] of index.exact) {
    const colon = key.indexOf(':')
    const row = Number(key.slice(0, colon)), col = Number(key.slice(colon + 1))
    if (areas.some(area => contains(area, row, col))) for (const entry of entries) found.add(entry)
  }
  for (const group of index.ranges.values()) if (areas.some(area => overlaps(area, group.area))) for (const entry of group.entries) found.add(entry)
  return inOrder(found)
}

export function traceChain(workbook: Workbook, sheet: Sheet, cell: Cell, direction: 'up' | 'down', limit = 200) {
  const out: { sheet: string; ref: string; depth: number; formula: string | null }[] = []
  const seen = new Set<string>()
  const queue: { sheet: Sheet; cell: Cell; depth: number }[] = [{ sheet, cell, depth: 0 }]
  while (queue.length && out.length < limit) {
    const current = queue.shift()!
    if (direction === 'down') {
      for (const item of dependents(workbook, current.sheet, current.cell.row, current.cell.col)) {
        const key = `${item.sheet}!${item.cell.ref}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ sheet: item.sheet, ref: item.cell.ref, depth: current.depth + 1, formula: item.cell.formula })
        const target = workbook.sheets.find(entry => entry.name === item.sheet)
        if (target) queue.push({ sheet: target, cell: item.cell, depth: current.depth + 1 })
      }
    } else {
      for (const ref of precedents(workbook, current.sheet, current.cell)) {
        const target = workbook.sheets.find(entry => entry.name === ref.sheet)
        const key = `${ref.sheet}!${areaName(ref.area)}`
        if (seen.has(key)) continue
        seen.add(key)
        out.push({ sheet: ref.sheet, ref: areaName(ref.area), depth: current.depth + 1, formula: null })
        if (!target || ref.area.r2 - ref.area.r1 > 50 || ref.area.c2 - ref.area.c1 > 50) continue
        for (const next of target.formulaCells) if (contains(ref.area, next.row, next.col)) queue.push({ sheet: target, cell: next, depth: current.depth + 1 })
      }
    }
  }
  return out
}

export function formulaPatterns(sheet: Sheet): FormulaPattern[] {
  const groups = new Map<string, Cell[]>()
  for (const cell of sheet.formulaCells) {
    if (cell.formula === null) continue
    const key = patternKey(cell.formula, cell.row, cell.col)
    { const list = groups.get(key); if (list) list.push(cell); else groups.set(key, [cell]) }
  }
  return [...groups].map(([key, cells]) => {
    const areas = compressAreas(cells.map(cell => ({ r1: cell.row, c1: cell.col, r2: cell.row, c2: cell.col })))
    const first = cells.reduce((best, cell) => cell.row < best.row || (cell.row === best.row && cell.col < best.col) ? cell : best)
    return { sheet: sheet.name, key, formula: first.formula ?? '', first: first.ref, areas, range: areas.map(areaName).join(', '), count: cells.length }
  }).sort((a, b) => (a.areas[0]?.r1 ?? 0) - (b.areas[0]?.r1 ?? 0) || (a.areas[0]?.c1 ?? 0) - (b.areas[0]?.c1 ?? 0))
}

function inconsistent(sheet: Sheet) {
  const flagged: Cell[] = []
  const keyed = new Map<string, string>()
  for (const cell of sheet.formulaCells) if (cell.formula) keyed.set(`${cell.row}:${cell.col}`, patternKey(cell.formula, cell.row, cell.col))
  for (const cell of sheet.formulaCells) {
    const own = keyed.get(`${cell.row}:${cell.col}`)
    if (!own) continue
    const up = keyed.get(`${cell.row - 1}:${cell.col}`), down = keyed.get(`${cell.row + 1}:${cell.col}`)
    const left = keyed.get(`${cell.row}:${cell.col - 1}`), right = keyed.get(`${cell.row}:${cell.col + 1}`)
    if ((up && up === down && up !== own) || (left && left === right && left !== own)) flagged.push(cell)
  }
  return flagged
}

const wholeLine = (area: Area) => (area.r1 === 1 && area.r2 === MAX_ROW) || (area.c1 === 1 && area.c2 === MAX_COL)
const short = (items: string[], max = 8) => items.length > max ? [...items.slice(0, max), `+${items.length - max} more`] : items

export function analyze(workbook: Workbook): Analysis {
  const insights: Insight[] = []
  const names = nameMap(workbook)
  const linkMap = new Map<string, SheetLink>()
  const addLink = (from: string, to: string, kind: string) => {
    if (from === to) return
    const key = `${from}\u0000${to}`
    const link = linkMap.get(key) ?? { from, to, count: 0, kinds: [] }
    link.count++
    if (!link.kinds.includes(kind)) link.kinds.push(kind)
    linkMap.set(key, link)
  }
  const usedNames = new Set<string>()
  const markNames = (formula: string) => { for (const ref of refsOf(formula)) if (ref.name) usedNames.add(ref.name.toLowerCase()) }
  let formulas = 0, crossSheet = 0, external = 0, errors = 0, volatile = 0
  const patterns: FormulaPattern[] = []
  for (const sheet of workbook.sheets) {
    const errorCells: string[] = [], refErrors: string[] = [], volatileCells: string[] = [], wholeCells: string[] = [], deepCells: string[] = [], lookupCells: string[] = [], longCells: string[] = [], externalCells: string[] = []
    for (const cell of sheet.formulaCells) {
      if (!cell.formula) continue
      formulas++
      markNames(cell.formula)
      if (cell.error) errorCells.push(cell.ref)
      const refs = refsOf(cell.formula)
      if (refs.some(ref => ref.broken)) refErrors.push(cell.ref)
      const fns = functionsOf(cell.formula)
      if (fns.some(fn => VOLATILE.has(fn))) volatileCells.push(cell.ref)
      if (fns.some(fn => fn === 'VLOOKUP' || fn === 'HLOOKUP')) lookupCells.push(cell.ref)
      if (refs.some(ref => ref.area && wholeLine(ref.area)) && fns.some(fn => ['SUMPRODUCT', 'ARRAYFORMULA', 'MMULT', 'FILTER', 'SORT', 'UNIQUE', 'INDEX', 'MATCH', 'COUNTIFS', 'SUMIFS'].includes(fn))) wholeCells.push(cell.ref)
      if (nestingDepth(cell.formula) >= 6 || (cell.formula.match(/\bIF\(/gi) ?? []).length >= 4) deepCells.push(cell.ref)
      if (cell.formula.length > 400) longCells.push(cell.ref)
      for (const ref of resolveRefs(workbook, sheet.name, refs, names)) {
        if (ref.external) { external++; externalCells.push(cell.ref); continue }
        if (ref.sheet !== sheet.name) { crossSheet++; addLink(sheet.name, ref.sheet, 'formulas') }
      }
    }
    errors += errorCells.length
    volatile += volatileCells.length
    const sheetPatterns = formulaPatterns(sheet)
    patterns.push(...sheetPatterns)
    const add = (insight: Omit<Insight, 'id' | 'sheet'>) => insights.push({ ...insight, id: `${sheet.name}:${insight.title}`, sheet: sheet.name })
    if (refErrors.length) add({ severity: 'high', category: 'errors', title: 'Broken references (#REF!)', detail: 'These formulas point at cells or sheets that were deleted. They will keep returning #REF! until the reference is fixed.', refs: short(refErrors) })
    if (errorCells.length) add({ severity: 'high', category: 'errors', title: 'Formulas showing errors', detail: 'The last saved results of these formulas are errors (#N/A, #DIV/0!, #VALUE! and so on). Wrapping the cause, not the whole formula, in IFERROR or IFNA keeps real problems visible.', refs: short(errorCells) })
    const odd = inconsistent(sheet)
    if (odd.length) add({ severity: 'medium', category: 'consistency', title: 'Formulas that break the pattern', detail: 'Each of these differs from the formulas directly above and below (or left and right) of it, which is often a hard-coded change or a missed fill.', refs: short(odd.map(cell => cell.ref)) })
    if (volatileCells.length) add({ severity: volatileCells.length > 50 ? 'medium' : 'low', category: 'performance', title: 'Volatile functions', detail: 'INDIRECT, OFFSET, NOW, TODAY, RAND and CELL recalculate on every change anywhere in the workbook. INDEX ranges, XLOOKUP or a single helper cell for TODAY() are lighter.', refs: short(volatileCells) })
    if (wholeCells.length) add({ severity: 'medium', category: 'performance', title: 'Whole-column ranges in array-style functions', detail: 'Functions such as SUMPRODUCT, FILTER and MATCH over A:A work through about a million rows. A table reference or a bounded range is much faster.', refs: short(wholeCells) })
    if (deepCells.length) add({ severity: 'low', category: 'ideas', title: 'Deeply nested formulas', detail: 'IFS, SWITCH, LET or a small lookup table would make these easier to read and change.', refs: short(deepCells) })
    if (lookupCells.length) add({ severity: 'info', category: 'ideas', title: 'VLOOKUP and HLOOKUP', detail: 'XLOOKUP (or INDEX with MATCH) doesn’t break when a column is inserted, can look left and returns a clear not-found value.', refs: short(lookupCells) })
    if (longCells.length) add({ severity: 'info', category: 'ideas', title: 'Very long formulas', detail: 'LET can name the repeated parts so each one is calculated once.', refs: short(longCells) })
    if (externalCells.length) add({ severity: 'medium', category: 'links', title: 'Links to other workbooks', detail: 'These depend on files outside this workbook; they go stale or break when that file moves.', refs: short([...new Set(externalCells)]) })
    if (sheet.formulaCells.length > 200 && sheetPatterns.length / sheet.formulaCells.length > 0.5) add({ severity: 'info', category: 'consistency', title: 'Many one-off formulas', detail: `${sheetPatterns.length} different formulas in ${sheet.formulaCells.length} cells. Regions that share one formula are easier to audit.`, refs: [] })
    const rules = sheet.cf
    const brokenRules = rules.filter(rule => rule.formulas.some(formula => refsOf(formula).some(ref => ref.broken)))
    if (brokenRules.length) add({ severity: 'high', category: 'formatting', title: 'Conditional formats with #REF!', detail: 'These rules point at deleted cells and can never apply.', refs: short(brokenRules.map(rule => rule.sqref)) })
    for (const rule of rules) for (const formula of rule.formulas) {
      markNames(formula)
      for (const ref of resolveRefs(workbook, sheet.name, refsOf(formula), names)) if (!ref.external && ref.sheet !== sheet.name) addLink(sheet.name, ref.sheet, 'conditional formats')
    }
    const volatileRules = rules.filter(rule => rule.formulas.some(formula => functionsOf(formula).some(fn => VOLATILE.has(fn))))
    if (volatileRules.length) add({ severity: 'low', category: 'performance', title: 'Volatile conditional formats', detail: 'Conditional formats re-check whenever the screen redraws; volatile functions inside them slow scrolling.', refs: short(volatileRules.map(rule => rule.sqref)) })
    const overlapping = rules.filter((rule, index) => rules.some((other, otherIndex) => otherIndex !== index && other.stopIfTrue === false && rule.areas.some(a => other.areas.some(b => overlaps(a, b))) && rule.dxfId === other.dxfId && rule.type === other.type && JSON.stringify(rule.formulas) !== JSON.stringify(other.formulas)))
    if (overlapping.length > 3) add({ severity: 'info', category: 'formatting', title: 'Overlapping rules with the same format', detail: 'Several rules paint the same cells with the same format; one rule with OR(…) is easier to keep right.', refs: short(overlapping.map(rule => rule.sqref)) })
    if (rules.length > 100) add({ severity: 'medium', category: 'formatting', title: 'A lot of conditional format rules', detail: `${rules.length} rules on this sheet. Copying and pasting cells splits rules into fragments; merging them back makes the sheet faster and the rules manageable.`, refs: [] })
    for (const validation of sheet.validations) for (const formula of validation.formulas) {
      markNames(formula)
      for (const ref of resolveRefs(workbook, sheet.name, refsOf(formula), names)) if (!ref.external && ref.sheet !== sheet.name) addLink(sheet.name, ref.sheet, 'drop-downs')
    }
    if (sheet.x14Rules) add({ severity: 'info', category: 'formatting', title: 'Excel 2010+ rules kept as they are', detail: `${sheet.x14Rules} data bar, icon set or cross-sheet rules are stored in Excel’s extension format. They are kept untouched and renamed with the sheet, but are not edited here.`, refs: [] })
  }
  const merges = planMerges(workbook)
  for (const sheetName of new Set(merges.map(group => group.sheet))) {
    const mine = merges.filter(group => group.sheet === sheetName)
    const removed = mine.reduce((sum, group) => sum + group.before - 1, 0)
    insights.push({ id: `${sheetName}:merge`, severity: removed > 20 ? 'medium' : 'low', category: 'formatting', sheet: sheetName, title: 'Fragmented conditional formats', detail: `${removed + mine.length} rules are copies of ${mine.length} rule${mine.length === 1 ? '' : 's'} split across separate ranges. Merging them keeps exactly the same formatting with ${removed} fewer rules.`, refs: short(mine.map(group => group.sqref)), fix: 'merge-rules' })
  }
  for (const name of workbook.names) markNames(name.refersTo)
  const unused = workbook.names.filter(name => !name.name.startsWith('_xlnm.') && !name.hidden && !usedNames.has(name.name.toLowerCase()))
  if (unused.length) insights.push({ id: 'names:unused', severity: 'low', category: 'names', sheet: null, title: 'Names nothing uses', detail: 'No formula, conditional format, drop-down or other name refers to these names. (Macros may still use them.)', refs: short(unused.map(name => name.name)), fix: 'remove-names' })
  const brokenNames = workbook.names.filter(name => refsOf(name.refersTo).some(ref => ref.broken))
  if (brokenNames.length) insights.push({ id: 'names:broken', severity: 'medium', category: 'names', sheet: null, title: 'Names with #REF!', detail: 'These names point at deleted cells; every formula using them returns #REF!.', refs: short(brokenNames.map(name => name.name)) })
  for (const name of workbook.names) for (const ref of resolveRefs(workbook, name.scope ?? '', refsOf(name.refersTo), names)) if (ref.external) { insights.push({ id: `names:external:${name.name}`, severity: 'low', category: 'links', sheet: null, title: `Name ${name.name} points at another workbook`, detail: ref.sheet, refs: [] }); break }
  if (workbook.vbaError) insights.push({ id: 'vba:error', severity: 'medium', category: 'macros', sheet: null, title: 'Macros could not be read', detail: workbook.vbaError, refs: [] })
  if (workbook.vba && !workbook.macroEnabled) insights.push({ id: 'vba:type', severity: 'medium', category: 'macros', sheet: null, title: 'Macros in a non-macro file type', detail: 'This file has a macro project but is saved as a type that disables macros. Save it as .xlsm in Excel to run them.', refs: [] })
  if (workbook.vba) {
    const code = workbook.vba.modules.map(module => module.code).join('\n')
    if (/\.Select\b|\.Activate\b|Selection\./.test(code)) insights.push({ id: 'vba:select', severity: 'info', category: 'macros', sheet: null, title: 'Macros that Select and Activate', detail: 'Working with ranges directly (Worksheets("x").Range("A1").Value = …) is faster and doesn’t depend on what is on screen.', refs: workbook.vba.modules.filter(module => /\.Select\b|\.Activate\b|Selection\./.test(module.code)).map(module => module.name) })
    const noExplicit = workbook.vba.modules.filter(module => module.code.trim() && !/^\s*Option Explicit/im.test(module.code))
    if (noExplicit.length) insights.push({ id: 'vba:explicit', severity: 'low', category: 'macros', sheet: null, title: 'Modules without Option Explicit', detail: 'Option Explicit catches misspelled variable names before they cause silent bugs.', refs: noExplicit.map(module => module.name) })
    if (/Application\.ScreenUpdating\s*=\s*False/i.test(code) === false && /For\s+Each|For\s+\w+\s*=/i.test(code)) insights.push({ id: 'vba:screen', severity: 'info', category: 'macros', sheet: null, title: 'Loops without ScreenUpdating off', detail: 'Turning off ScreenUpdating (and setting Calculation to manual) during long loops can make macros many times faster.', refs: [] })
  }
  const order: Record<Severity, number> = { high: 0, medium: 1, low: 2, info: 3 }
  insights.sort((a, b) => order[a.severity] - order[b.severity])
  const penalty = insights.reduce((sum, insight) => sum + ({ high: 12, medium: 6, low: 2, info: 0 })[insight.severity], 0)
  return {
    stats: { sheets: workbook.sheets.length, formulas, patterns: patterns.length, rules: workbook.sheets.reduce((sum, sheet) => sum + sheet.cf.length, 0), validations: workbook.sheets.reduce((sum, sheet) => sum + sheet.validations.length, 0), names: workbook.names.length, modules: workbook.vba?.modules.length ?? 0, crossSheet, external, errors, volatile },
    insights, patterns, links: [...linkMap.values()].sort((a, b) => b.count - a.count), score: Math.max(0, 100 - penalty),
  }
}

export function rulesAt(sheet: Sheet, row: number, col: number) {
  return sheet.cf.filter(rule => rule.areas.some(area => contains(area, row, col))).sort((a, b) => a.priority - b.priority)
}

export function ruleCoverage(sheet: Sheet, window: Area) {
  const covered = new Map<string, number>()
  for (const rule of sheet.cf) for (const area of rule.areas) {
    if (!overlaps(area, window)) continue
    for (let row = Math.max(area.r1, window.r1); row <= Math.min(area.r2, window.r2); row++) for (let col = Math.max(area.c1, window.c1); col <= Math.min(area.c2, window.c2); col++) {
      const key = `${row}:${col}`
      covered.set(key, (covered.get(key) ?? 0) + 1)
    }
  }
  return covered
}
