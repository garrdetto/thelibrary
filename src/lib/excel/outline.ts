import { formulaPatterns } from './analyze'
import { areaName, cellName } from './refs'
import type { ExcelFocus, ExcelOutline } from './ai'
import type { Sheet, Workbook } from './workbook'

function used(sheet: Sheet) {
  return sheet.maxRow && sheet.maxCol ? areaName({ r1: 1, c1: 1, r2: sheet.maxRow, c2: sheet.maxCol }) : 'empty'
}

const cap = <T,>(items: T[], max: number) => items.slice(0, max)

/**
 * The only description of a workbook that ever leaves the browser: sheet names and sizes, formulas (grouped where a
 * region shares one), conditional format and drop-down rules, defined names and, for macro questions, macro code.
 * Cell values, cached results and shared strings are never read here.
 */
export function buildOutline(workbook: Workbook, options: { includeCode: boolean; focusModule?: string | null }): ExcelOutline {
  const patterns = workbook.sheets.flatMap(sheet => formulaPatterns(sheet).map(pattern => ({ sheet: sheet.name, range: pattern.range.slice(0, 400), formula: pattern.formula.slice(0, 8_192) })))
  return {
    sheets: cap(workbook.sheets, 250).map(sheet => ({ name: sheet.name, used: used(sheet), formulas: sheet.formulaCells.length, rules: sheet.cf.length, tables: cap(sheet.tables, 50), hidden: sheet.state !== 'visible' })),
    patterns: cap(patterns, 400),
    names: cap(workbook.names.filter(name => !name.name.startsWith('_xlnm._FilterDatabase')), 300).map(name => ({ name: name.name, scope: name.scope, refersTo: name.refersTo.slice(0, 8_192) })),
    rules: cap(workbook.sheets.flatMap(sheet => sheet.cf.map(rule => ({ sheet: sheet.name, sqref: rule.sqref.slice(0, 2_000), type: rule.type, operator: rule.operator, formulas: rule.formulas.slice(0, 3) }))), 200),
    validations: cap(workbook.sheets.flatMap(sheet => sheet.validations.map(validation => ({ sheet: sheet.name, sqref: validation.sqref.slice(0, 2_000), type: validation.type, formulas: validation.formulas.slice(0, 2) }))), 100),
    modules: cap(workbook.vba?.modules ?? [], 80).map(module => ({ name: module.name, kind: module.kind, code: options.includeCode && (!options.focusModule || options.focusModule === module.name) ? module.code.slice(0, 60_000) : null })),
  }
}

export function focusForCell(sheet: Sheet, row: number, col: number): ExcelFocus {
  const cell = sheet.cells.get(`${row}:${col}`)
  return { kind: 'cell', sheet: sheet.name, cell: cellName(row, col), formula: cell?.formula ?? null }
}

