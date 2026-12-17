import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openWorkbook, readWorkbook, getCell, findSheet, partText, displayValue, type Workbook, type Parts } from '../../src/lib/excel/workbook'
import { saveWorkbook, setFormulas, setVba } from '../../src/lib/excel/edits'
import { toDisplay, toStored, spills } from '../../src/lib/excel/functions'
import { changeStructure, deleteSheet, impactOf, shiftStructure } from '../../src/lib/excel/structure'
import { engineFor } from '../../src/lib/excel/calc'
import { conditionalLooks } from '../../src/lib/excel/cf-render'
import { formatNumber } from '../../src/lib/excel/styles'
import { compareWorkbooks, diffLines } from '../../src/lib/excel/compare'
import { applyLookupConversion, applyTemplate, convertLookups, copyRules, nameCandidates, nameRange, previewLookupConversion, setValidations, templateFromRule, validationInput } from '../../src/lib/excel/refactor'
import { callAt, checkFormula, completions, matchingBracket } from '../../src/lib/excel/assist'
import { highlightLine, lintVba, outline } from '../../src/lib/excel/vba-tools'
import { workbookDocument } from '../../src/lib/excel/document'
import { analyze } from '../../src/lib/excel/analyze'
import { buildOutline } from '../../src/lib/excel/outline'

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))
const book = () => openWorkbook(fixture('book.xlsm'), 'book.xlsm')
const reopen = (workbook: Workbook, parts: Parts) => openWorkbook(saveWorkbook(parts), workbook.fileName)
const step = (workbook: Workbook, parts: Parts) => readWorkbook(parts, workbook.fileName, workbook)

test('newer functions are stored with Excel’s prefixes and shown without them', () => {
  assert.equal(toStored('XLOOKUP(A1,B:B,C:C)+IFS(A1>1,2)'), '_xlfn.XLOOKUP(A1,B:B,C:C)+_xlfn.IFS(A1>1,2)')
  assert.equal(toStored('FILTER(A1:A9,B1:B9>2)'), '_xlfn._xlws.FILTER(A1:A9,B1:B9>2)')
  assert.equal(toStored('LET(total,SUM(A1:A3),total*2)'), '_xlfn.LET(_xlpm.total,SUM(A1:A3),_xlpm.total*2)')
  assert.equal(toDisplay('_xlfn.LET(_xlpm.total,SUM(A1:A3),_xlpm.total*2)'), 'LET(total,SUM(A1:A3),total*2)')
  assert.equal(toStored('SUM(A1)+VLOOKUP(1,A:B,2,0)'), 'SUM(A1)+VLOOKUP(1,A:B,2,0)')
  assert.ok(spills('UNIQUE(A1:A9)'))
  const workbook = book()
  const next = reopen(workbook, setFormulas(workbook, 'Calc Sheet', [{ row: 8, col: 2, formula: 'XLOOKUP("Item 3",Data!A2:A11,Data!D2:D11)' }, { row: 9, col: 2, formula: 'UNIQUE(Data!B2:B11)' }]))
  const xml = partText(next.parts, findSheet(next, 'Calc Sheet')!.path)!
  assert.match(xml, /<f>_xlfn\.XLOOKUP\(/)
  assert.match(xml, /<c r="B9" cm="1"><f t="array" ref="B9">_xlfn\.UNIQUE\(/)
  assert.ok(next.parts.has('xl/metadata.xml'))
  assert.equal(getCell(findSheet(next, 'Calc Sheet')!, 8, 2)?.formula, 'XLOOKUP("Item 3",Data!A2:A11,Data!D2:D11)')
})

test('inserting rows moves cells and every reference across the workbook', () => {
  const workbook = book()
  const next = reopen(workbook, changeStructure(workbook, { sheet: 'Data', axis: 'rows', kind: 'insert', at: 5, count: 2 }))
  const data = findSheet(next, 'Data')!
  assert.equal(getCell(data, 7, 1)?.value, 'Item 5')
  assert.equal(getCell(data, 14, 4)?.formula, 'SUM(D2:D13)')
  assert.equal(getCell(findSheet(next, 'Calc Sheet')!, 1, 2)?.formula, 'Data!D14')
  assert.equal(getCell(findSheet(next, 'Calc Sheet')!, 2, 2)?.formula, 'SUM(Data!B2:B13)')
  assert.equal(next.names.find(name => name.name === 'Totals')?.refersTo, 'Data!$D$2:$D$13')
  assert.ok(data.cf.some(rule => rule.sqref === 'B2:B13' && rule.formulas[0] === '$B2>20'))
  assert.equal(data.validations[0].sqref, 'B2:B13')
})

test('deleting rows shrinks ranges, breaks references to deleted cells and keeps rules anchored', () => {
  const workbook = book()
  const next = reopen(workbook, changeStructure(workbook, { sheet: 'Data', axis: 'rows', kind: 'delete', at: 2, count: 3 }))
  const data = findSheet(next, 'Data')!
  assert.equal(getCell(data, 9, 4)?.formula, 'SUM(D2:D8)')
  assert.equal(getCell(findSheet(next, 'Calc Sheet')!, 5, 2)?.formula, 'Data!#REF!*TaxRate')
  const rule = data.cf.find(item => item.type === 'expression')!
  assert.equal(rule.sqref, 'B2:B8')
  assert.equal(rule.formulas[0], '$B2>20')
  assert.equal(data.cf.filter(item => item.type === 'cellIs').length, 7)
  assert.equal(shiftStructure('SUM(A1:A10)', 'S', { sheet: 'S', axis: 'rows', kind: 'delete', at: 3, count: 2 }, ['S']), 'SUM(A1:A8)')
  assert.equal(shiftStructure('B4', 'T', { sheet: 'S', axis: 'rows', kind: 'delete', at: 3, count: 2 }, ['S', 'T']), 'B4')
})

test('deleting a column and a sheet', () => {
  const workbook = book()
  const noB = reopen(workbook, changeStructure(workbook, { sheet: 'Data', axis: 'cols', kind: 'delete', at: 2, count: 1 }))
  assert.equal(getCell(findSheet(noB, 'Data')!, 2, 3)?.formula, '#REF!*B2')
  assert.equal(findSheet(noB, 'Data')!.validations.length, 0)
  const removed = reopen(workbook, deleteSheet(workbook, 'Calc Sheet'))
  assert.deepEqual(removed.sheets.map(sheet => sheet.name), ['Data', 'Summary'])
  assert.equal(getCell(findSheet(removed, 'Summary')!, 1, 1)?.formula, '#REF!')
  assert.ok(!removed.vba?.modules.some(module => module.name === 'Sheet2'))
  assert.throws(() => deleteSheet(readWorkbook(deleteSheet(removed, 'Data'), 'x'), 'Summary'))
})

test('the what-breaks check lists what a delete would break, shrink or remove', () => {
  const workbook = book()
  const items = impactOf(workbook, { kind: 'structure', op: { sheet: 'Data', axis: 'rows', kind: 'delete', at: 2, count: 3 } })
  assert.ok(items.some(item => item.severity === 'removed' && item.where === 'data'))
  assert.ok(items.some(item => item.severity === 'breaks' && item.sheet === 'Calc Sheet' && item.at === 'B5'))
  assert.ok(items.some(item => item.severity === 'shrinks' && item.where === 'name' && item.at === 'Totals'))
  assert.ok(!items.some(item => item.severity === 'breaks' && item.where === 'rule'))
  const sheetItems = impactOf(workbook, { kind: 'sheet', sheet: 'Calc Sheet' })
  assert.deepEqual(sheetItems.filter(item => item.severity === 'breaks').map(item => item.at).sort(), ['A1', 'A2'])
  const nameItems = impactOf(workbook, { kind: 'name', name: 'TaxRate', scope: null })
  assert.ok(nameItems.some(item => item.at === 'B5' && item.severity === 'breaks'))
})

test('the formula engine recalculates edited cells and their dependents', () => {
  const workbook = book()
  const next = step(workbook, setFormulas(workbook, 'Data', [{ row: 7, col: 4, formula: 'B7*C7' }, { row: 12, col: 4, formula: 'SUM(D2:D11)' }, { row: 2, col: 6, formula: 'XLOOKUP("Item 5",A2:A11,D2:D11)' }, { row: 3, col: 6, formula: 'LET(x,B2*2,x+1)' }, { row: 4, col: 6, formula: 'SUMIFS(D2:D11,B2:B11,">20")' }, { row: 5, col: 6, formula: 'TEXT(DATE(2024,1,15),"yyyy-mm-dd")&" "&IFERROR(1/0,"none")' }, { row: 6, col: 6, formula: 'SUMPRODUCT((B2:B11>15)*C2:C11)' }, { row: 7, col: 6, formula: 'INDEX(A2:A11,MATCH(30,B2:B11,0))' }, { row: 8, col: 6, formula: 'Data!$C$2*TaxRate' }]))
  const engine = engineFor(next)
  assert.equal(engine.cell('Data', 7, 4), 220.5)
  assert.equal(engine.cell('Data', 12, 4), 2272.5)
  assert.equal(engine.cell('Calc Sheet', 1, 2), 2272.5)
  assert.ok(engine.recalculated('Calc Sheet', 1, 2))
  assert.deepEqual([2, 3, 4, 5, 6, 7].map(row => engine.cell('Data', row, 6)), [112.5, 13, 1867.5, '2024-01-15 none', 76.5, 'Item 10'])
  assert.ok(Math.abs((engine.cell('Data', 8, 6) as number) - 0.21) < 1e-9)
})

test('conditional formats paint like Excel: priority, colour scales, data bars, icons, duplicates and top N', () => {
  const workbook = openWorkbook(fixture('rules.xlsx'), 'rules.xlsx')
  const sheet = findSheet(workbook, 'Scores')!
  const looks = conditionalLooks(workbook, sheet, { r1: 1, c1: 1, r2: 10, c2: 5 })
  assert.equal(looks.get('10:1')?.fill?.toUpperCase(), '#F8696B')
  assert.equal(looks.get('9:1')?.fill?.toUpperCase(), '#63BE7B')
  assert.equal(looks.get('9:2')?.bar?.pct, 100)
  assert.match(looks.get('1:3')?.icon ?? '', /#d9534f/)
  assert.match(looks.get('7:3')?.icon ?? '', /#5cb85c/)
  assert.equal(looks.get('2:4')?.fill, '#C6EFCE')
  assert.equal(looks.get('8:4')?.fill, '#C6EFCE')
  assert.equal(looks.get('3:4'), undefined)
  assert.deepEqual([7, 9].map(row => looks.get(`${row}:5`)?.fill), ['#C6EFCE', '#C6EFCE'])
  assert.equal(looks.get('6:5'), undefined)
  assert.equal(displayValue(workbook, getCell(sheet, 9, 5)), '1,155.00')
  assert.equal(workbook.xfs[getCell(sheet, 1, 5)!.s].fill, '#DDEBF7')
  const data = book()
  const dataLooks = conditionalLooks(data, findSheet(data, 'Data')!, { r1: 1, c1: 1, r2: 12, c2: 5 })
  assert.equal(dataLooks.get('5:4')?.fill, '#FFC7CE')
  assert.equal(dataLooks.get('4:4'), undefined)
  assert.equal(dataLooks.get('7:2')?.font, '#9C0006')
})

test('number formats render like Excel', () => {
  assert.equal(formatNumber(1234.5, '#,##0.00', false), '1,234.50')
  assert.equal(formatNumber(-1234.5, '#,##0.00;(#,##0.00)', false), '(1,234.50)')
  assert.equal(formatNumber(0.256, '0.0%', false), '25.6%')
  assert.equal(formatNumber(1500, '[$$-409]#,##0.00', false), '$1,500.00')
  assert.equal(formatNumber(45000, 'yyyy-mm-dd', false), '2023-03-15')
  assert.equal(formatNumber(12345678, '0.00E+00', false), '1.23E+07')
})

test('comparing two versions finds formula, rule, name and macro changes', () => {
  const left = book()
  let right = step(left, setFormulas(left, 'Data', [{ row: 7, col: 4, formula: 'B7*C7' }]))
  right = step(right, setVba(right, [{ kind: 'update', name: 'Module1', code: 'Sub say_hello()\n    MsgBox "Hi"\nEnd Sub' }]))
  const result = compareWorkbooks(left, right)
  assert.equal(result.counts.formula, 1)
  assert.equal(result.items.find(item => item.kind === 'formula')?.after, '=B7*C7')
  assert.equal(result.modules[0].name, 'Module1')
  assert.deepEqual(diffLines(['a', 'b', 'c'], ['a', 'x', 'c']).map(line => `${line.op}${line.text}`), [' a', '-b', '+x', ' c'])
  assert.equal(compareWorkbooks(left, book()).items.length, 0)
})

test('rules copy to another place and saved rule styles apply anywhere', () => {
  const workbook = book()
  const rule = findSheet(workbook, 'Data')!.cf.find(item => item.type === 'expression')!
  const copied = reopen(workbook, copyRules(workbook, [rule.id], 'Summary', { row: 5, col: 3 }))
  assert.deepEqual(findSheet(copied, 'Summary')!.cf.map(item => `${item.sqref} ${item.formulas[0]}`), ['C5:C14 $B5>20'])
  const rules = openWorkbook(fixture('rules.xlsx'), 'rules.xlsx')
  const template = templateFromRule(rules, findSheet(rules, 'Scores')!.cf.find(item => item.type === 'dataBar')!, 'Bars')
  const applied = reopen(workbook, applyTemplate(workbook, 'Data', 'C2:C11', template))
  assert.ok(findSheet(applied, 'Data')!.cf.some(item => item.type === 'dataBar' && item.sqref === 'C2:C11' && item.raw.includes('<dataBar')))
})

test('drop-downs can be added and edited', () => {
  const workbook = book()
  const current = findSheet(workbook, 'Data')!.validations.map(validationInput)
  const next = reopen(workbook, setValidations(workbook, 'Data', [{ ...current[0], formula2: '500' }, { ...current[0], sqref: 'A2:A11', type: 'list', operator: null, formula1: 'Yes,No', formula2: '', prompt: 'Pick one', promptTitle: 'Status' }]))
  const list = findSheet(next, 'Data')!.validations
  assert.deepEqual(list.map(item => `${item.sqref} ${item.type} ${item.formulas.join('|')}`), ['B2:B11 whole 0|500', 'A2:A11 list "Yes,No"'])
  assert.equal(list[1].attrs.prompt, 'Pick one')
  assert.throws(() => setValidations(workbook, 'Data', [{ ...current[0], formula1: '' }]))
})

test('lookups convert to XLOOKUP or INDEX/MATCH and repeated ranges become names', () => {
  assert.equal(convertLookups('VLOOKUP(A2,$H$2:$K$50,3,FALSE)', 'xlookup'), 'XLOOKUP(A2,$H$2:$H$50,$J$2:$J$50)')
  assert.equal(convertLookups('VLOOKUP(A2,$H$2:$K$50,3)', 'xlookup'), 'XLOOKUP(A2,$H$2:$H$50,$J$2:$J$50,,-1)')
  assert.equal(convertLookups('HLOOKUP(B1,S!$A$1:$Z$3,2,0)', 'index-match'), 'INDEX(S!$A$2:$Z$2,MATCH(B1,S!$A$1:$Z$1,0))')
  assert.equal(convertLookups('VLOOKUP(A2,Tbl,2,FALSE)', 'xlookup'), 'VLOOKUP(A2,Tbl,2,FALSE)')
  const workbook = book()
  const converted = reopen(workbook, applyLookupConversion(workbook, previewLookupConversion(workbook, 'xlookup')))
  assert.equal(getCell(findSheet(converted, 'Summary')!, 3, 1)?.formula, 'XLOOKUP("Item 3",Data!A:A,Data!D:D)')
  const repeated = step(workbook, setFormulas(workbook, 'Calc Sheet', [{ row: 6, col: 2, formula: 'SUM(Data!$C$2:$C$11)' }, { row: 7, col: 2, formula: 'MAX(Data!$C$2:$C$11)' }, { row: 8, col: 2, formula: 'MIN(Data!$C$2:$C$11)' }]))
  const candidate = nameCandidates(repeated).find(item => item.text === 'Data!$C$2:$C$11')
  assert.equal(candidate?.count, 3)
  const named = reopen(repeated, nameRange(repeated, candidate!, 'Prices'))
  assert.deepEqual([6, 7, 8].map(row => getCell(findSheet(named, 'Calc Sheet')!, row, 2)?.formula), ['SUM(Prices)', 'MAX(Prices)', 'MIN(Prices)'])
  assert.equal(named.names.find(name => name.name === 'Prices')?.refersTo, 'Data!$C$2:$C$11')
})

test('formula checks, autocomplete, argument hints and bracket matching', () => {
  const context = { sheets: ['Data', 'Calc Sheet'], names: ['TaxRate'], tables: ['Sales'] }
  assert.match(checkFormula('=SUM(A1:A5', context)[0].message, /not closed/)
  assert.equal(checkFormula('=SUMM(A1)', context)[0].level, 'warning')
  assert.match(checkFormula("='Calc Shet'!A1", context)[0].message, /no sheet/)
  assert.deepEqual(checkFormula('=LET(x,2,x*3)+TaxRate', context), [])
  assert.deepEqual(checkFormula('=XLOOKUP(A1,Sales[Key],Sales[Val])', context), [])
  assert.equal(completions('=SUM(xl', 7, context)?.items[0].insert, 'XLOOKUP(')
  assert.equal(completions('=Ta', 3, context)?.items[0].insert, 'TaxRate')
  assert.ok(completions('=Ca', 3, context)?.items.some(item => item.insert === "'Calc Sheet'!"))
  assert.equal(callAt('=IF(A1>0,SUM(B1,', 16)?.name, 'SUM')
  assert.deepEqual(matchingBracket('=IF(A1>0,SUM(B1))', 3), [3, 16])
})

test('macro outline, checks and colouring', () => {
  const code = 'Option Explicit\nPublic Sub Fill()\n    Dim i As Long\n    For i = 1 To 3\n        total = total + i\n    Next i\n    With Range("A1")\nEnd Sub\nPrivate Function Twice(x)\n    Twice = x * 2\nEnd Function'
  assert.deepEqual(outline(code).map(proc => `${proc.kind} ${proc.name} ${proc.line}`), ['Sub Fill 2', 'Function Twice 9'])
  const issues = lintVba(code)
  assert.ok(issues.some(issue => issue.line === 5 && /total/.test(issue.message)))
  assert.ok(issues.some(issue => issue.line === 7 && /With/.test(issue.message)))
  assert.ok(!issues.some(issue => /Twice/.test(issue.message)))
  assert.ok(lintVba('Sub A()\nEnd Sub').some(issue => /Option Explicit/.test(issue.message)))
  assert.deepEqual(highlightLine('If x Then MsgBox "a" \' note').map(span => span.kind), ['keyword', 'plain', 'keyword', 'plain', 'string', 'plain', 'comment'])
})

test('the documentation export describes structure without cell values', () => {
  const workbook = book()
  const result = analyze(workbook)
  for (const format of ['html', 'md'] as const) {
    const text = workbookDocument(workbook, result, format)
    assert.ok(text.includes('B2*C2'))
    assert.ok(text.includes('say_hello'))
    assert.ok(text.includes('Calc Sheet'))
    for (const value of ['Item 4', 'Item 11', '544.5', 'Grand']) assert.ok(!text.includes(value), `${value} leaked into ${format}`)
  }
  const outline = JSON.stringify(buildOutline(workbook, { includeCode: false }))
  assert.ok(!outline.includes('_xlfn'))
})
