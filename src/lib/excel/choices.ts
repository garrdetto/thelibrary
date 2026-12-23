import { cellText, isBlank } from './cells'
import { engineFor, isError } from './calc'
import { anchorOf, contains } from './refs'
import type { Sheet, Validation, Workbook } from './workbook'

export function validationAt(sheet: Sheet, row: number, col: number): Validation | null {
  return sheet.validations.find(rule => rule.areas.some(area => contains(area, row, col))) ?? null
}

/** The choices of a drop-down list cell, as shown text, or null when the cell has no list. */
export function listOptions(workbook: Workbook, sheet: Sheet, row: number, col: number, limit = 5_000): string[] | null {
  const rule = validationAt(sheet, row, col)
  if (rule?.type !== 'list' || !rule.formulas[0]) return null
  const source = rule.formulas[0].trim()
  if (/^"[\s\S]*"$/.test(source)) return source.slice(1, -1).replace(/""/g, '"').split(',').map(item => item.trim()).filter(Boolean)
  const anchor = anchorOf(rule.areas)
  try {
    const found = engineFor(workbook).list(source, sheet.name, row, col, row - anchor.row, col - anchor.col)
    if (Array.isArray(found)) return found.filter(value => value !== null && value !== '' && !isError(value)).map(String).slice(0, limit)
    const target = workbook.sheets.find(item => item.name.toLowerCase() === found.sheet.toLowerCase())
    if (!target) return []
    const options: string[] = []
    for (let r = found.area.r1; r <= Math.min(found.area.r2, target.maxRow) && options.length < limit; r++) for (let c = found.area.c1; c <= Math.min(found.area.c2, target.maxCol); c++) if (!isBlank(target, r, c)) options.push(cellText(workbook, target, r, c))
    return options
  } catch { return [] }
}

/** Why typed text isn't allowed by the cell's rule, or null. Only rules that Excel would enforce with a stop message count. */
export function entryProblem(workbook: Workbook, sheet: Sheet, row: number, col: number, text: string, value: string | number | boolean | null): string | null {
  const rule = validationAt(sheet, row, col)
  if (!rule || text.startsWith('=') || rule.attrs.showErrorMessage !== '1' || (rule.attrs.errorStyle ?? 'stop') !== 'stop') return null
  if (value === null || value === '') return null
  const own = rule.attrs.error ? ` ${rule.attrs.error}` : ''
  if (rule.type === 'list') {
    const options = listOptions(workbook, sheet, row, col)
    if (!options?.length || options.some(option => option.toLowerCase() === text.trim().toLowerCase())) return null
    return `“${text}” isn’t in this cell’s list.${own}`
  }
  if (!['whole', 'decimal', 'date', 'time', 'textLength'].includes(rule.type)) return null
  const measured = rule.type === 'textLength' ? text.length : value
  if (typeof measured !== 'number' || (rule.type === 'whole' && !Number.isInteger(measured))) return `This cell only takes ${rule.type === 'whole' ? 'whole numbers' : rule.type === 'date' ? 'dates' : rule.type === 'time' ? 'times' : 'numbers'}.${own}`
  const anchor = anchorOf(rule.areas)
  const limits = rule.formulas.map(formula => engineFor(workbook).formula(formula, sheet.name, row, col, row - anchor.row, col - anchor.col))
  if (limits.some(limit => typeof limit !== 'number')) return null
  const [low, high] = limits as number[]
  const operator = rule.operator ?? 'between'
  const allowed = operator === 'between' ? measured >= low && measured <= high : operator === 'notBetween' ? measured < low || measured > high : operator === 'equal' ? measured === low : operator === 'notEqual' ? measured !== low
    : operator === 'greaterThan' ? measured > low : operator === 'lessThan' ? measured < low : operator === 'greaterThanOrEqual' ? measured >= low : measured <= low
  return allowed ? null : `That entry breaks this cell’s rule.${own}`
}
