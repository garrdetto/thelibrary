import { isBrokenRef, isNameRef, joinTokens, refText, shiftFormula, sheetPrefix, tokenize, type RefToken, type Token } from './formula'
import { toDisplay, toStored } from './functions'
import { anchorOf, areaName, parseSqref, sqrefText, type Area } from './refs'
import { addDxf, markRecalc, readWorkbookFrom, setFormulas, setNames, stripFormulaPrefix, validName, writeRuleList, type RuleStyle } from './edits'
import { applySplices, child, childrenOf, documentElement, escapeText, escapeXml, localName, openTag, parseXml, type Splice } from './xml'
import { findSheet, partText, type CfRule, type Parts, type Validation, type Workbook } from './workbook'

const insertBeforeValidations = ['hyperlinks', 'printOptions', 'pageMargins', 'pageSetup', 'headerFooter', 'rowBreaks', 'colBreaks', 'customProperties', 'cellWatches', 'ignoredErrors', 'smartTags', 'drawing', 'legacyDrawing', 'legacyDrawingHF', 'drawingHF', 'picture', 'oleObjects', 'controls', 'webPublishItems', 'tableParts', 'extLst']

export function copyRules(workbook: Workbook, ids: string[], targetSheet: string, target: { row: number; col: number }): Parts {
  const sources = workbook.sheets.flatMap(sheet => sheet.cf).filter(rule => ids.includes(rule.id))
  if (!sources.length) throw new Error('Pick the rules to copy first.')
  const sheet = findSheet(workbook, targetSheet)
  if (!sheet) throw new Error(`There is no sheet named ${targetSheet}.`)
  const origin = sources.flatMap(rule => rule.areas).reduce((best, area) => ({ row: Math.min(best.row, area.r1), col: Math.min(best.col, area.c1) }), { row: Infinity, col: Infinity })
  const dRow = target.row - origin.row, dCol = target.col - origin.col
  const copies: CfRule[] = sources.map((rule, index) => {
    const areas = rule.areas.map(area => ({ r1: area.r1 + dRow, r2: area.r2 + dRow, c1: area.c1 + dCol, c2: area.c2 + dCol }))
    if (areas.some(area => area.r1 < 1 || area.c1 < 1)) throw new Error('The copy would start above row 1 or left of column A.')
    return { ...rule, id: `copy${index}`, sheet: sheet.name, sqref: sqrefText(areas), areas, priority: -sources.length + index, attrs: { ...rule.attrs }, formulas: rule.formulas.map(formula => shiftFormula(formula, dRow, dCol)) }
  })
  const parts = new Map(workbook.parts)
  writeRuleList(parts, sheet, [...copies, ...sheet.cf.map(rule => ({ ...rule, attrs: { ...rule.attrs }, formulas: [...rule.formulas] }))])
  return parts
}

export type RuleTemplate = { id: string; name: string; type: string; operator: string | null; formulas: string[]; text: string | null; stopIfTrue: boolean; anchor: string; extras: string; style: RuleStyle }

export function templateFromRule(workbook: Workbook, rule: CfRule, name: string): RuleTemplate {
  const node = parseXml(rule.raw).children[0]
  const extras = node ? node.children.filter(item => ['colorScale', 'dataBar', 'iconSet'].includes(localName(item.name))).map(item => rule.raw.slice(item.start, item.end)).join('') : ''
  const dxf = rule.dxfId !== null ? workbook.dxfs[rule.dxfId] : undefined
  const anchor = anchorOf(rule.areas)
  return {
    id: crypto.randomUUID(), name: name.slice(0, 80), type: rule.type, operator: rule.operator, formulas: rule.formulas, text: rule.text, stopIfTrue: rule.stopIfTrue,
    anchor: areaName({ r1: anchor.row, c1: anchor.col, r2: anchor.row, c2: anchor.col }), extras,
    style: { fill: dxf?.fill ?? null, font: dxf?.font ?? null, bold: dxf?.bold, italic: dxf?.italic, underline: dxf?.underline, strike: dxf?.strike },
  }
}

export function applyTemplate(workbook: Workbook, sheetName: string, sqref: string, template: RuleTemplate): Parts {
  const sheet = findSheet(workbook, sheetName)
  if (!sheet) throw new Error(`There is no sheet named ${sheetName}.`)
  const areas = parseSqref(sqref)
  if (!areas.length) throw new Error('Enter the cells to format, like A2:D50.')
  const from = parseSqref(template.anchor)[0] ?? { r1: 1, c1: 1 }
  const dRow = areas[0].r1 - from.r1, dCol = areas[0].c1 - from.c1
  const parts = new Map(workbook.parts)
  const scale = ['colorScale', 'dataBar', 'iconSet'].includes(template.type)
  const attrs: Record<string, string> = { type: template.type, priority: '0' }
  if (!scale) attrs.dxfId = String(addDxf(parts, workbook, template.style))
  if (template.operator) attrs.operator = template.operator
  if (template.text) attrs.text = template.text
  if (template.stopIfTrue) attrs.stopIfTrue = '1'
  const rule: CfRule = { id: 'template', sheet: sheet.name, block: -1, index: 0, sqref: sqrefText(areas), areas, type: template.type, operator: template.operator, priority: -1, dxfId: null, stopIfTrue: template.stopIfTrue, formulas: template.formulas.map(formula => shiftFormula(formula, dRow, dCol)), text: template.text, attrs, hasExt: false, raw: `<cfRule>${template.extras}</cfRule>` }
  writeRuleList(parts, sheet, [rule, ...sheet.cf.map(item => ({ ...item, attrs: { ...item.attrs }, formulas: [...item.formulas] }))])
  return parts
}

export type ValidationInput = {
  sqref: string
  type: 'list' | 'whole' | 'decimal' | 'date' | 'time' | 'textLength' | 'custom' | 'none'
  operator: string | null
  formula1: string
  formula2: string
  allowBlank: boolean
  inCellDropdown: boolean
  promptTitle: string
  prompt: string
  errorStyle: 'stop' | 'warning' | 'information'
  errorTitle: string
  error: string
}

export function validationInput(validation: Validation): ValidationInput {
  const attrs = validation.attrs
  return {
    sqref: validation.sqref, type: (validation.type as ValidationInput['type']) || 'none', operator: validation.operator, formula1: validation.formulas[0] ?? '', formula2: validation.formulas[1] ?? '',
    allowBlank: attrs.allowBlank === '1', inCellDropdown: attrs.showDropDown !== '1', promptTitle: attrs.promptTitle ?? '', prompt: attrs.prompt ?? '',
    errorStyle: (attrs.errorStyle as ValidationInput['errorStyle']) ?? 'stop', errorTitle: attrs.errorTitle ?? '', error: attrs.error ?? '',
  }
}

function validationXml(input: ValidationInput) {
  const attrs: [string, string | null][] = [
    ['type', input.type === 'none' ? null : input.type],
    ['errorStyle', input.errorStyle === 'stop' ? null : input.errorStyle],
    ['operator', ['list', 'custom', 'none'].includes(input.type) || !input.operator || input.operator === 'between' ? null : input.operator],
    ['allowBlank', input.allowBlank ? '1' : null],
    ['showDropDown', input.type === 'list' && !input.inCellDropdown ? '1' : null],
    ['showInputMessage', input.prompt || input.promptTitle ? '1' : null],
    ['showErrorMessage', input.type === 'none' ? null : '1'],
    ['errorTitle', input.errorTitle || null], ['error', input.error || null], ['promptTitle', input.promptTitle || null], ['prompt', input.prompt || null],
    ['sqref', sqrefText(parseSqref(input.sqref))],
  ]
  const two = ['between', 'notBetween'].includes(input.operator ?? 'between') && !['list', 'custom', 'none'].includes(input.type)
  const formula = (text: string) => escapeText(stripFormulaPrefix(text))
  const body = input.type === 'none' ? '' : `<formula1>${formula(input.formula1)}</formula1>${two && input.formula2 ? `<formula2>${formula(input.formula2)}</formula2>` : ''}`
  return `<dataValidation${attrs.filter(([, value]) => value !== null).map(([name, value]) => ` ${name}="${escapeXml(value!)}"`).join('')}>${body}</dataValidation>`
}

export function validationProblem(input: ValidationInput) {
  if (!parseSqref(input.sqref).length) return 'Enter the cells, like B2:B200.'
  if (input.type === 'none') return null
  if (!input.formula1.trim()) return input.type === 'list' ? 'Enter the list: a range like =$H$2:$H$20, a name, or items like Yes,No,Maybe.' : 'Enter the value or formula to check against.'
  if ((input.promptTitle + input.errorTitle).length > 64) return 'Titles can be up to 32 characters.'
  if (input.prompt.length > 255 || input.error.length > 225) return 'Messages can be up to 255 characters.'
  if (input.type === 'list' && !input.formula1.trim().startsWith('=') && input.formula1.length > 255) return 'A typed list can be up to 255 characters; put longer lists in cells and point to them.'
  return null
}

/** Replaces one sheet's drop-downs and validation rules. Excel 2010 extension rules (in extLst) are left as they are. */
export function setValidations(workbook: Workbook, sheetName: string, list: ValidationInput[]): Parts {
  const sheet = findSheet(workbook, sheetName)
  if (!sheet) throw new Error(`There is no sheet named ${sheetName}.`)
  for (const item of list) { const problem = validationProblem(item); if (problem) throw new Error(problem) }
  const normalized = list.map(item => item.type === 'list' && !item.formula1.trim().startsWith('=') ? { ...item, formula1: `"${item.formula1.replace(/^"|"$/g, '')}"` } : item)
  const parts = new Map(workbook.parts)
  const xml = partText(parts, sheet.path) ?? ''
  const root = documentElement(xml)
  const existing = child(root, 'dataValidations')
  const body = normalized.length ? `<dataValidations count="${normalized.length}">${normalized.map(validationXml).join('')}</dataValidations>` : ''
  let next: string
  if (existing) next = xml.slice(0, existing.start) + body + xml.slice(existing.end)
  else {
    const follower = root.children.find(node => insertBeforeValidations.includes(localName(node.name)))
    const at = follower ? follower.start : root.innerEnd
    next = xml.slice(0, at) + body + xml.slice(at)
  }
  parts.set(sheet.path, next)
  return parts
}

function callArgs(tokens: Token[], open: number) {
  const args: Token[][] = [[]]
  let depth = 0
  for (let index = open + 1; index < tokens.length; index++) {
    const token = tokens[index]
    if (token.type === 'op' && (token.text === '(' || token.text === '{')) depth++
    if (token.type === 'op' && (token.text === ')' || token.text === '}')) { if (depth === 0) return { args, end: index }; depth-- }
    if (depth === 0 && token.type === 'op' && token.text === ',') { args.push([]); continue }
    args[args.length - 1].push(token)
  }
  return null
}

const trimmed = (list: Token[]) => list.filter(token => token.type !== 'space')

export type LookupStyle = 'xlookup' | 'index-match'

/** Rewrites VLOOKUP/HLOOKUP calls whose table is a plain range and whose column (or row) number is a constant. */
export function convertLookups(formula: string, style: LookupStyle) {
  let current = formula
  for (let pass = 0; pass < 20; pass++) {
    const tokens = tokenize(current)
    let changed = false
    for (let index = 0; index < tokens.length; index++) {
      const token = tokens[index]
      if (token.type !== 'func') continue
      const name = token.text.toUpperCase()
      if (name !== 'VLOOKUP' && name !== 'HLOOKUP') continue
      const call = callArgs(tokens, index + 1)
      if (!call || call.args.length < 3 || call.args.length > 4) continue
      const table = trimmed(call.args[1]), position = trimmed(call.args[2]), mode = trimmed(call.args[3] ?? [])
      if (table.length !== 1 || table[0].type !== 'ref' || isNameRef(table[0]) || isBrokenRef(table[0]) || position.length !== 1 || position[0].type !== 'number') continue
      const ref = table[0] as RefToken
      const offset = Number(position[0].text) - 1
      if (!Number.isInteger(offset) || offset < 0) continue
      const exact = mode.length === 1 && /^(FALSE|0)$/i.test(mode[0].text)
      const approximate = !mode.length || (mode.length === 1 && /^(TRUE|1)$/i.test(mode[0].text))
      if (!exact && !approximate) continue
      const vertical = name === 'VLOOKUP'
      const span = vertical ? ref.b.col - ref.a.col : ref.b.row - ref.a.row
      if (offset > span && ref.kind !== 'cols' && ref.kind !== 'rows') continue
      const slice = (at: number): RefToken => {
        const copy: RefToken = { ...ref, a: { ...ref.a }, b: { ...ref.b } }
        if (vertical) { copy.a.col = ref.a.col + at; copy.b.col = ref.a.col + at; copy.a.colAbs = ref.a.colAbs; copy.b.colAbs = ref.a.colAbs }
        else { copy.a.row = ref.a.row + at; copy.b.row = ref.a.row + at; copy.a.rowAbs = ref.a.rowAbs; copy.b.rowAbs = ref.a.rowAbs }
        if (copy.kind === 'cell') copy.kind = 'range'
        copy.text = refText(copy)
        return copy
      }
      const keys = refText(slice(0)), values = refText(slice(offset))
      const needle = joinTokens(call.args[0]).trim()
      const replacement = style === 'xlookup'
        ? `XLOOKUP(${needle},${keys},${values}${approximate ? ',,-1' : ''})`
        : `INDEX(${values},MATCH(${needle},${keys},${approximate ? 1 : 0}))`
      current = joinTokens(tokens.slice(0, index)) + replacement + joinTokens(tokens.slice(call.end + 1))
      changed = true
      break
    }
    if (!changed) break
  }
  return current
}

export type LookupChange = { sheet: string; row: number; col: number; at: string; before: string; after: string }

export function previewLookupConversion(workbook: Workbook, style: LookupStyle, sheets: string[] | null = null): LookupChange[] {
  const out: LookupChange[] = []
  for (const sheet of workbook.sheets) {
    if (sheets && !sheets.includes(sheet.name)) continue
    for (const cell of sheet.formulaCells) {
      if (!cell.formula || !/[VH]LOOKUP\(/i.test(cell.formula)) continue
      const after = convertLookups(cell.formula, style)
      if (after !== cell.formula) out.push({ sheet: sheet.name, row: cell.row, col: cell.col, at: cell.ref, before: cell.formula, after })
    }
  }
  return out
}

export function applyLookupConversion(workbook: Workbook, changes: LookupChange[]): Parts {
  let current = workbook
  for (const sheet of new Set(changes.map(change => change.sheet))) {
    current = readWorkbookFrom(setFormulas(current, sheet, changes.filter(change => change.sheet === sheet).map(change => ({ row: change.row, col: change.col, formula: change.after }))), current)
  }
  return current.parts
}

export type NameCandidate = { sheet: string; area: Area; text: string; count: number; where: string[] }

const fullyAbsolute = (token: RefToken) => token.kind === 'cols' ? token.a.colAbs && token.b.colAbs : token.kind === 'rows' ? token.a.rowAbs && token.b.rowAbs : token.a.colAbs && token.a.rowAbs && token.b.colAbs && token.b.rowAbs

function absoluteRefs(formula: string, host: string) {
  return tokenize(formula).filter((token): token is RefToken => token.type === 'ref' && !token.book && token.sheets.length <= 1 && !isNameRef(token) && !isBrokenRef(token) && fullyAbsolute(token))
    .map(token => ({ token, sheet: token.sheets[0] ?? host, area: { r1: Math.min(token.a.row, token.b.row), c1: Math.min(token.a.col, token.b.col), r2: Math.max(token.a.row, token.b.row), c2: Math.max(token.a.col, token.b.col) } }))
}

/** Fixed (absolute) ranges that many formulas repeat: good candidates for a named range. */
export function nameCandidates(workbook: Workbook, minimum = 3): NameCandidate[] {
  const found = new Map<string, NameCandidate>()
  const named = new Set(workbook.names.map(name => name.refersTo.replace(/\$/g, '').replace(/'/g, '').toLowerCase()))
  const visit = (formula: string, host: string, where: string) => {
    for (const ref of absoluteRefs(formula, host)) {
      if (ref.area.r1 === ref.area.r2 && ref.area.c1 === ref.area.c2) continue
      const sheetName = workbook.sheets.find(sheet => sheet.name.toLowerCase() === ref.sheet.toLowerCase())?.name ?? ref.sheet
      const key = `${sheetName.toLowerCase()}!${areaName(ref.area).toLowerCase()}`
      if (named.has(key)) continue
      const entry = found.get(key) ?? { sheet: sheetName, area: ref.area, text: `${sheetPrefix({ book: null, sheets: [sheetName], quoted: false })}${refText({ ...ref.token, sheets: [], book: null })}`, count: 0, where: [] }
      entry.count++
      if (entry.where.length < 6 && !entry.where.includes(where)) entry.where.push(where)
      found.set(key, entry)
    }
  }
  for (const sheet of workbook.sheets) {
    for (const cell of sheet.formulaCells) if (cell.formula) visit(cell.formula, sheet.name, `${sheet.name}!${cell.ref}`)
    for (const rule of sheet.cf) for (const formula of rule.formulas) visit(formula, sheet.name, `${sheet.name} rule ${rule.sqref}`)
    for (const item of sheet.validations) for (const formula of item.formulas) visit(formula, sheet.name, `${sheet.name} drop-down ${item.sqref}`)
  }
  return [...found.values()].filter(item => item.count >= minimum).sort((a, b) => b.count - a.count).slice(0, 60)
}

export function replaceRangeWithName(formula: string, host: string, sheet: string, area: Area, name: string) {
  const tokens = tokenize(formula)
  let changed = false
  for (const token of tokens) {
    if (token.type !== 'ref' || token.book || token.sheets.length > 1 || isNameRef(token) || isBrokenRef(token) || !fullyAbsolute(token)) continue
    const target = (token.sheets[0] ?? host).toLowerCase()
    const r1 = Math.min(token.a.row, token.b.row), c1 = Math.min(token.a.col, token.b.col), r2 = Math.max(token.a.row, token.b.row), c2 = Math.max(token.a.col, token.b.col)
    if (target !== sheet.toLowerCase() || r1 !== area.r1 || c1 !== area.c1 || r2 !== area.r2 || c2 !== area.c2) continue
    token.text = name
    changed = true
  }
  return changed ? joinTokens(tokens) : formula
}

/** Defines a name for a range and uses it in every formula, rule and drop-down that repeats that exact fixed range. */
export function nameRange(workbook: Workbook, candidate: Pick<NameCandidate, 'sheet' | 'area'>, name: string): Parts {
  const problem = validName(name)
  if (problem) throw new Error(problem)
  if (workbook.names.some(item => item.name.toLowerCase() === name.toLowerCase() && item.scope === null)) throw new Error(`The name ${name} is already used.`)
  const refersTo = `${sheetPrefix({ book: null, sheets: [candidate.sheet], quoted: false })}${areaName(candidate.area).replace(/([A-Z]+)(\d+)/g, '$$$1$$$2').replace(/^([A-Z]+):([A-Z]+)$/, '$$$1:$$$2').replace(/^(\d+):(\d+)$/, '$$$1:$$$2')}`
  let current = readWorkbookFrom(setNames(workbook, { upsert: [{ name, scope: null, refersTo }] }), workbook)
  for (const sheet of current.sheets) {
    const changes = sheet.formulaCells.filter(cell => cell.formula && replaceRangeWithName(cell.formula, sheet.name, candidate.sheet, candidate.area, name) !== cell.formula)
      .map(cell => ({ row: cell.row, col: cell.col, formula: replaceRangeWithName(cell.formula!, sheet.name, candidate.sheet, candidate.area, name) }))
    if (changes.length) current = readWorkbookFrom(setFormulas(current, sheet.name, changes), current)
    const target = findSheet(current, sheet.name)!
    const xml = partText(current.parts, target.path) ?? ''
    const rewrite = (stored: string) => { const shown = toDisplay(stored); const next = replaceRangeWithName(shown, sheet.name, candidate.sheet, candidate.area, name); return next === shown ? stored : toStored(next) }
    const root = documentElement(xml)
    const splices: Splice[] = []
    for (const block of [...childrenOf(root, 'conditionalFormatting'), ...childrenOf(child(root, 'dataValidations'), 'dataValidation')]) {
      for (const formula of block.children.flatMap(item => localName(item.name) === 'cfRule' ? childrenOf(item, 'formula') : [item]).filter(item => ['formula', 'formula1', 'formula2'].includes(localName(item.name)))) {
        const next = rewrite(formula.text)
        if (next !== formula.text) splices.push({ start: formula.start, end: formula.end, text: `${openTag(xml, formula)}${escapeText(next)}</${formula.name}>` })
      }
    }
    if (splices.length) { const parts = new Map(current.parts); parts.set(target.path, applySplices(xml, splices)); current = readWorkbookFrom(parts, current) }
  }
  const parts = new Map(current.parts)
  markRecalc(parts, current)
  return parts
}
