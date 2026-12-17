import { compareValues, engineFor, isError, type Engine, type Scalar } from './calc'
import { anchorOf, overlaps, type Area } from './refs'
import { colorOf } from './styles'
import { child, childrenOf, parseXml, type XmlNode } from './xml'
import type { CfRule, Sheet, Workbook } from './workbook'

export type Look = { fill?: string | null; font?: string | null; bold?: boolean; italic?: boolean; underline?: boolean; strike?: boolean; bar?: { pct: number; color: string }; icon?: string; unknown?: boolean }

const iconSets: Record<string, string[]> = {
  '3Arrows': ['↓', '→', '↑'], '3ArrowsGray': ['↓', '→', '↑'], '3Flags': ['⚑', '⚑', '⚑'], '3TrafficLights1': ['●', '●', '●'], '3TrafficLights2': ['●', '●', '●'], '3Signs': ['◆', '▲', '●'],
  '3Symbols': ['✖', '!', '✔'], '3Symbols2': ['✖', '!', '✔'], '3Stars': ['☆', '⯪', '★'], '3Triangles': ['▼', '▬', '▲'],
  '4Arrows': ['↓', '↘', '↗', '↑'], '4ArrowsGray': ['↓', '↘', '↗', '↑'], '4RedToBlack': ['●', '●', '●', '●'], '4Rating': ['◔', '◑', '◕', '●'], '4TrafficLights': ['●', '●', '●', '●'],
  '5Arrows': ['↓', '↘', '→', '↗', '↑'], '5ArrowsGray': ['↓', '↘', '→', '↗', '↑'], '5Rating': ['○', '◔', '◑', '◕', '●'], '5Quarters': ['○', '◔', '◑', '◕', '●'], '5Boxes': ['□', '▤', '▥', '▦', '■'],
}
const iconColors = ['#d9534f', '#f0ad4e', '#5cb85c']

type Prepared = { rule: CfRule; node: XmlNode | undefined; anchor: { row: number; col: number }; numbers?: number[]; counts?: Map<string, number>; threshold?: (value: number) => boolean; scale?: (value: number) => Look }

const numeric = (value: Scalar) => typeof value === 'number' ? value : null
const textOf = (value: Scalar) => value === null ? '' : isError(value) ? value.error : String(value)

function collect(engine: Engine, sheet: Sheet, areas: Area[], cap = 200_000) {
  const values: Scalar[] = []
  for (const area of areas) {
    const r2 = Math.min(area.r2, Math.max(sheet.maxRow, area.r1)), c2 = Math.min(area.c2, Math.max(sheet.maxCol, area.c1))
    for (let row = area.r1; row <= r2; row++) for (let col = area.c1; col <= c2; col++) {
      values.push(engine.cell(sheet.name, row, col))
      if (values.length >= cap) return values
    }
  }
  return values
}

function cfvoValue(engine: Engine, sheet: Sheet, node: XmlNode | undefined, numbers: number[], fallback: 'min' | 'max') {
  const sorted = numbers
  const type = node?.attrs.type ?? fallback
  const val = node?.attrs.val ?? ''
  const min = sorted[0] ?? 0, max = sorted[sorted.length - 1] ?? 0
  if (type === 'min' || type === 'autoMin') return min
  if (type === 'max' || type === 'autoMax') return max
  const number = Number(val)
  const parsed = Number.isFinite(number) && val !== '' ? number : numeric(engine.formula(val.replace(/^=/, ''), sheet.name, 1, 1)) ?? 0
  if (type === 'percent') return min + (max - min) * parsed / 100
  if (type === 'percentile') {
    if (!sorted.length) return 0
    const position = (sorted.length - 1) * parsed / 100
    const low = Math.floor(position), high = Math.ceil(position)
    return sorted[low] + (sorted[high] - sorted[low]) * (position - low)
  }
  return parsed
}

function mix(a: string, b: string, t: number) {
  const one = (hex: string, at: number) => parseInt(hex.slice(1 + at, 3 + at), 16)
  return `#${[0, 2, 4].map(at => Math.round(one(a, at) + (one(b, at) - one(a, at)) * Math.max(0, Math.min(1, t))).toString(16).padStart(2, '0')).join('')}`
}

function prepare(workbook: Workbook, engine: Engine, sheet: Sheet, rule: CfRule): Prepared {
  const node = parseXml(rule.raw).children[0]
  const prepared: Prepared = { rule, node, anchor: anchorOf(rule.areas) }
  const rangeTypes = ['duplicateValues', 'uniqueValues', 'top10', 'aboveAverage', 'colorScale', 'dataBar', 'iconSet']
  if (!rangeTypes.includes(rule.type)) return prepared
  const values = collect(engine, sheet, rule.areas)
  if (rule.type === 'duplicateValues' || rule.type === 'uniqueValues') {
    const counts = new Map<string, number>()
    for (const value of values) if (value !== null && value !== '') counts.set(textOf(value).toLowerCase(), (counts.get(textOf(value).toLowerCase()) ?? 0) + 1)
    prepared.counts = counts
    return prepared
  }
  const numbers = values.map(numeric).filter((value): value is number => value !== null).sort((a, b) => a - b)
  prepared.numbers = numbers
  if (rule.type === 'top10') {
    const rank = Number(rule.attrs.rank ?? 10)
    const count = rule.attrs.percent === '1' ? Math.max(1, Math.floor(numbers.length * rank / 100)) : rank
    const bottom = rule.attrs.bottom === '1'
    const cut = bottom ? numbers[Math.min(numbers.length, count) - 1] : numbers[Math.max(0, numbers.length - count)]
    prepared.threshold = value => cut !== undefined && (bottom ? value <= cut : value >= cut)
  }
  if (rule.type === 'aboveAverage') {
    const mean = numbers.reduce((sum, value) => sum + value, 0) / (numbers.length || 1)
    const deviation = Math.sqrt(numbers.reduce((sum, value) => sum + (value - mean) ** 2, 0) / Math.max(1, numbers.length - 1))
    const above = rule.attrs.aboveAverage !== '0', equal = rule.attrs.equalAverage === '1', sd = Number(rule.attrs.stdDev ?? 0)
    const bar = mean + (above ? 1 : -1) * sd * deviation
    prepared.threshold = value => above ? (equal ? value >= bar : value > bar) : (equal ? value <= bar : value < bar)
  }
  if (rule.type === 'colorScale') {
    const scale = child(node, 'colorScale')
    const stops = childrenOf(scale, 'cfvo').map((cfvo, index, list) => cfvoValue(engine, sheet, cfvo, numbers, index === 0 ? 'min' : index === list.length - 1 ? 'max' : 'min'))
    const colors = childrenOf(scale, 'color').map(color => colorOf(color, workbook.theme) ?? '#ffffff')
    prepared.scale = value => {
      if (stops.length < 2) return {}
      if (value <= stops[0]) return { fill: colors[0] }
      for (let index = 1; index < stops.length; index++) if (value <= stops[index]) return { fill: mix(colors[index - 1], colors[index], (value - stops[index - 1]) / ((stops[index] - stops[index - 1]) || 1)) }
      return { fill: colors[colors.length - 1] }
    }
  }
  if (rule.type === 'dataBar') {
    const bar = child(node, 'dataBar')
    const cfvos = childrenOf(bar, 'cfvo')
    const low = cfvoValue(engine, sheet, cfvos[0], numbers, 'min'), high = cfvoValue(engine, sheet, cfvos[1], numbers, 'max')
    const color = colorOf(child(bar, 'color'), workbook.theme) ?? '#638ec6'
    prepared.scale = value => ({ bar: { pct: Math.max(4, Math.min(100, ((value - low) / ((high - low) || 1)) * 100)), color } })
  }
  if (rule.type === 'iconSet') {
    const set = child(node, 'iconSet')
    const icons = iconSets[set?.attrs.iconSet ?? '3TrafficLights1'] ?? iconSets['3TrafficLights1']
    const cfvos = childrenOf(set, 'cfvo')
    const thresholds = cfvos.map(cfvo => ({ value: cfvoValue(engine, sheet, cfvo, numbers, 'min'), gte: cfvo.attrs.gte !== '0' }))
    const reverse = set?.attrs.reverse === '1'
    prepared.scale = value => {
      let level = 0
      thresholds.forEach((item, index) => { if (index > 0 && (item.gte ? value >= item.value : value > item.value)) level = index })
      const picked = reverse ? icons.length - 1 - level : level
      return { icon: `${icons[picked] ?? '●'}|${iconColors[Math.round(picked * 2 / Math.max(1, icons.length - 1))]}` }
    }
  }
  return prepared
}

function matches(engine: Engine, sheet: Sheet, prepared: Prepared, row: number, col: number): boolean | Look | null {
  const { rule } = prepared
  const value = engine.cell(sheet.name, row, col)
  const dRow = row - prepared.anchor.row, dCol = col - prepared.anchor.col
  const evaluate = (formula: string) => engine.formula(formula, sheet.name, row, col, dRow, dCol)
  const truthy = (result: Scalar) => isError(result) ? (result.unsupported ? null : false) : result === true || (typeof result === 'number' && result !== 0) || (typeof result === 'string' && /^true$/i.test(result))
  switch (rule.type) {
    case 'cellIs': {
      const operands = rule.formulas.map(evaluate)
      if (operands.some(item => isError(item) && item.unsupported)) return null
      const op = rule.operator ?? 'equal'
      const test = (sign: string, operand: Scalar) => compareValues(value, operand, sign) === true
      if (op === 'between' || op === 'notBetween') {
        const [a, b] = operands
        const low = compareValues(a, b, '<=') === true ? a : b, high = low === a ? b : a
        const inside = test('>=', low) && test('<=', high)
        return op === 'between' ? inside : !inside
      }
      const signs: Record<string, string> = { equal: '=', notEqual: '<>', greaterThan: '>', lessThan: '<', greaterThanOrEqual: '>=', lessThanOrEqual: '<=' }
      return test(signs[op] ?? '=', operands[0] ?? null)
    }
    case 'duplicateValues': case 'uniqueValues': {
      if (value === null || value === '') return false
      const count = prepared.counts?.get(textOf(value).toLowerCase()) ?? 0
      return rule.type === 'duplicateValues' ? count > 1 : count === 1
    }
    case 'top10': case 'aboveAverage': return typeof value === 'number' && Boolean(prepared.threshold?.(value))
    case 'colorScale': case 'dataBar': case 'iconSet': return typeof value === 'number' && prepared.scale ? prepared.scale(value) : false
  }
  if (rule.formulas.length) return truthy(evaluate(rule.formulas[0]))
  const text = textOf(value).toLowerCase(), needle = (rule.text ?? '').toLowerCase()
  switch (rule.type) {
    case 'containsText': return text.includes(needle)
    case 'notContainsText': return !text.includes(needle)
    case 'beginsWith': return text.startsWith(needle)
    case 'endsWith': return text.endsWith(needle)
    case 'containsBlanks': return !text.trim()
    case 'notContainsBlanks': return Boolean(text.trim())
    case 'containsErrors': return isError(value)
    case 'notContainsErrors': return !isError(value)
  }
  return null
}

/** How conditional formats paint each cell in a window, following priority and Stop If True like Excel. */
export function conditionalLooks(workbook: Workbook, sheet: Sheet, window: Area) {
  const engine = engineFor(workbook)
  const looks = new Map<string, Look>()
  const stopped = new Set<string>()
  const rules = [...sheet.cf].filter(rule => rule.areas.some(area => overlaps(area, window))).sort((a, b) => a.priority - b.priority)
  for (const rule of rules) {
    const prepared = prepare(workbook, engine, sheet, rule)
    const dxf = rule.dxfId !== null ? workbook.dxfs[rule.dxfId] : undefined
    for (const area of rule.areas) {
      if (!overlaps(area, window)) continue
      for (let row = Math.max(area.r1, window.r1); row <= Math.min(area.r2, window.r2); row++) for (let col = Math.max(area.c1, window.c1); col <= Math.min(area.c2, window.c2); col++) {
        const key = `${row}:${col}`
        if (stopped.has(key)) continue
        const result = matches(engine, sheet, prepared, row, col)
        const look = looks.get(key) ?? {}
        if (result === null) { look.unknown = true; looks.set(key, look); continue }
        if (!result) continue
        const add = typeof result === 'object' ? result : dxf ? { fill: dxf.fill, font: dxf.font, bold: dxf.bold || undefined, italic: dxf.italic || undefined, underline: dxf.underline || undefined, strike: dxf.strike || undefined } : {}
        for (const [name, item] of Object.entries(add) as [keyof Look, Look[keyof Look]][]) if (item !== undefined && item !== null && look[name] === undefined) (look as Record<string, unknown>)[name] = item
        looks.set(key, look)
        if (rule.stopIfTrue) stopped.add(key)
      }
    }
  }
  return looks
}
