import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { openWorkbook, readWorkbook, getCell, displayValue, findSheet, partText, type Workbook, type Parts } from '../../src/lib/excel/workbook'
import { tokenize, shiftFormula, patternKey, renameSheetInFormula, refsOf, minifyFormula } from '../../src/lib/excel/formula'
import { compressAreas, parseSqref, sqrefText } from '../../src/lib/excel/refs'
import { addRule, applyMerges, applyReplace, deleteRules, fillFormula, planMerges, previewReplace, renameSheet, saveWorkbook, setFormulas, setNames, setVba, updateRule, moveRule, validSheetName } from '../../src/lib/excel/edits'
import { analyze, dependents, precedents, traceChain } from '../../src/lib/excel/analyze'
import { buildOutline } from '../../src/lib/excel/outline'
import { answerSchema, excelUserPrompt, readAnswer } from '../../src/lib/excel/ai'
import { compress, decompress, readVbaProject } from '../../src/lib/excel/vba'

const fixture = (name: string) => new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url)))
const book = () => openWorkbook(fixture('book.xlsm'), 'book.xlsm')
const reopen = (workbook: Workbook, parts: Parts) => openWorkbook(saveWorkbook(parts), workbook.fileName)

test('reads sheets, formulas, rules, names and macros', () => {
  const workbook = book()
  assert.deepEqual(workbook.sheets.map(sheet => sheet.name), ['Data', 'Calc Sheet', 'Summary'])
  const data = findSheet(workbook, 'Data')!
  assert.equal(getCell(data, 2, 4)?.formula, 'B2*C2')
  assert.equal(displayValue(workbook, getCell(data, 1, 1)), 'Item')
  assert.equal(data.cf.length, 11)
  assert.equal(data.validations.length, 1)
  assert.deepEqual(workbook.names.map(name => name.name).sort(), ['TaxRate', 'Totals'])
  assert.ok(workbook.vba)
  assert.ok(workbook.vba.modules.some(module => module.name === 'Module1' && module.code.includes('say_hello')))
  assert.equal(workbook.macroEnabled, true)
})

test('tokenizes sheet-qualified, external, whole-column and function references', () => {
  const kinds = (formula: string) => tokenize(formula).filter(token => token.type === 'ref').map(token => token.type === 'ref' ? `${token.kind}:${token.sheets.join(':')}:${token.book ?? ''}` : '')
  assert.deepEqual(kinds("'Calc Sheet'!B1+Data!A:D+[1]Other!A1+SUM(1:3)+LOG10(A1)"), ['cell:Calc Sheet:', 'cols:Data:', 'cell:Other:1', 'rows::', 'cell::'])
  assert.equal(shiftFormula('B2*C2+$A$1+Data!B$3', 3, 1), 'C5*D5+$A$1+Data!C$3')
  assert.equal(shiftFormula('A1', -1, 0), '#REF!')
  assert.equal(patternKey('B2*C2', 2, 4), patternKey('B9*C9', 9, 4))
  assert.equal(renameSheetInFormula("'Calc Sheet'!B1+Calc!A1", 'Calc Sheet', 'Totals'), 'Totals!B1+Calc!A1')
  assert.equal(renameSheetInFormula('Data!A1', 'Data', 'My Data'), "'My Data'!A1")
  assert.equal(refsOf('TaxRate*#REF!').map(ref => ref.name ?? (ref.broken ? 'broken' : '')).join(','), 'TaxRate,broken')
  assert.equal(minifyFormula('SUM( A1:A5  A3:B3 ) + 1'), 'SUM(A1:A5 A3:B3)+1')
  assert.equal(tokenize('"a""b"&C1').length, 3)
})

test('compresses ranges', () => {
  assert.equal(sqrefText(compressAreas(parseSqref('D2 D3 D4 D6 D5 E2:E6'))), 'D2:E6')
  assert.equal(sqrefText(compressAreas(parseSqref('A1 C1'))), 'A1 C1')
})

test('edits formulas, adds cells and rows, keeps other parts byte-for-byte', () => {
  const workbook = book()
  const parts = setFormulas(workbook, 'Data', [{ row: 7, col: 4, formula: '=B7*C7' }, { row: 2, col: 5, formula: 'D2*TaxRate' }, { row: 20, col: 1, formula: 'COUNTA(A2:A11)' }, { row: 3, col: 6, formula: 'F2+1' }, { row: 3, col: 5, formula: 'E2+1' }, { row: 20, col: 3, formula: 'A20' }])
  assert.equal(parts.get('xl/vbaProject.bin'), workbook.parts.get('xl/vbaProject.bin'))
  assert.equal(parts.get('xl/styles.xml'), workbook.parts.get('xl/styles.xml'))
  const next = reopen(workbook, parts)
  const data = findSheet(next, 'Data')!
  assert.equal(getCell(data, 7, 4)?.formula, 'B7*C7')
  assert.equal(getCell(data, 2, 5)?.formula, 'D2*TaxRate')
  assert.equal(getCell(data, 20, 1)?.formula, 'COUNTA(A2:A11)')
  assert.equal(getCell(data, 2, 2)?.value, 6)
  assert.match(partText(next.parts, data.path) ?? '', /<c r="D3">[\s\S]*?<c r="E3">[\s\S]*?<c r="F3">/)
  assert.match(partText(next.parts, data.path) ?? '', /<row r="20"><c r="A20">[^]*?<c r="C20">/)
  assert.match(partText(next.parts, 'xl/workbook.xml') ?? '', /fullCalcOnLoad="1"/)
  assert.ok(analyze(next).insights.every(insight => insight.title !== 'Formulas that break the pattern' || insight.sheet !== 'Data'))
})

test('fills a formula down a range relatively', () => {
  const changes = fillFormula('=B2*C2', { row: 2, col: 6 }, { r1: 2, c1: 6, r2: 4, c2: 6 })
  assert.deepEqual(changes.map(change => change.formula), ['B2*C2', 'B3*C3', 'B4*C4'])
})

test('unshares a shared formula group when one member changes', () => {
  const workbook = book()
  const data = findSheet(workbook, 'Data')!
  let xml = partText(workbook.parts, data.path)!
  xml = xml.replace('<f>B2*C2</f>', '<f t="shared" ref="D2:D6" si="0">B2*C2</f>')
  for (const row of [3, 4, 5, 6]) xml = xml.replace(`<f>B${row}*C${row}</f>`, '<f t="shared" si="0"/>')
  const parts = new Map(workbook.parts)
  parts.set(data.path, xml)
  const shared = readWorkbook(parts, 'shared.xlsx')
  const sheet = findSheet(shared, 'Data')!
  assert.equal(getCell(sheet, 5, 4)?.formula, 'B5*C5')
  const edited = reopen(shared, setFormulas(shared, 'Data', [{ row: 4, col: 4, formula: 'B4*C4*2' }]))
  const after = findSheet(edited, 'Data')!
  assert.deepEqual([2, 3, 4, 5, 6].map(row => getCell(after, row, 4)?.formula), ['B2*C2', 'B3*C3', 'B4*C4*2', 'B5*C5', 'B6*C6'])
  assert.ok(!/t="shared"/.test(partText(edited.parts, after.path)!))
})

test('renames a sheet everywhere it is referenced', () => {
  const workbook = book()
  assert.ok(validSheetName('Bad/Name', workbook))
  const next = reopen(workbook, renameSheet(workbook, 'Calc Sheet', 'Calc'))
  assert.deepEqual(next.sheets.map(sheet => sheet.name), ['Data', 'Calc', 'Summary'])
  const summary = findSheet(next, 'Summary')!
  assert.equal(getCell(summary, 1, 1)?.formula, 'Calc!B1')
  assert.equal(getCell(summary, 2, 1)?.formula, 'Calc!B3*2')
  const renamedData = reopen(next, renameSheet(next, 'Data', 'Raw Data'))
  assert.equal(getCell(findSheet(renamedData, 'Calc')!, 1, 2)?.formula, "'Raw Data'!D12")
  assert.equal(renamedData.names.find(name => name.name === 'Totals')?.refersTo, "'Raw Data'!$D$2:$D$11")
})

test('merges fragmented conditional formats without changing what they do', () => {
  const workbook = book()
  const plan = planMerges(workbook)
  assert.equal(plan.length, 1)
  assert.equal(plan[0].sqref, 'D2:D11')
  assert.equal(plan[0].before, 10)
  const next = reopen(workbook, applyMerges(workbook, plan))
  const data = findSheet(next, 'Data')!
  assert.equal(data.cf.length, 2)
  assert.deepEqual(data.cf.map(rule => rule.priority).sort(), [1, 2])
  assert.ok(data.cf.some(rule => rule.sqref === 'D2:D11' && rule.formulas[0] === '100'))
})

test('adds, edits, moves and deletes conditional format rules', () => {
  const workbook = book()
  const added = reopen(workbook, addRule(workbook, 'Data', { sqref: 'A2:A11', type: 'expression', formulas: ['=$B2>25'], style: { fill: '#C6EFCE', font: '#006100', bold: true } }))
  const rule = findSheet(added, 'Data')!.cf.find(item => item.sqref === 'A2:A11')!
  assert.equal(rule.priority, 1)
  assert.equal(added.dxfs.at(-1)?.fill, '#C6EFCE')
  assert.equal(added.dxfs.at(-1)?.bold, true)
  const moved = reopen(added, updateRule(added, rule.id, { sqref: 'A5:A20' }))
  const shiftedRule = findSheet(moved, 'Data')!.cf.find(item => item.sqref === 'A5:A20')!
  assert.equal(shiftedRule.formulas[0], '$B5>25')
  const lower = reopen(moved, moveRule(moved, shiftedRule.id, 1))
  assert.equal(findSheet(lower, 'Data')!.cf.find(item => item.sqref === 'A5:A20')!.priority, 2)
  const removed = reopen(lower, deleteRules(lower, [findSheet(lower, 'Data')!.cf.find(item => item.sqref === 'A5:A20')!.id]))
  assert.equal(findSheet(removed, 'Data')!.cf.length, 11)
})

test('finds and replaces across formulas, rules, drop-downs and names', () => {
  const workbook = book()
  const options = { find: 'Data!', replace: 'Data!', regex: false, matchCase: true, sheets: null, cells: true, rules: true, validations: true, names: true }
  assert.ok(previewReplace(workbook, { ...options, replace: 'DATA!' }).length >= 4)
  const next = reopen(workbook, applyReplace(workbook, { ...options, find: 'IFERROR(B1/B2,0)', replace: 'IFERROR(B1/B2,"")' }))
  assert.equal(getCell(findSheet(next, 'Calc Sheet')!, 3, 2)?.formula, 'IFERROR(B1/B2,"")')
  const ruled = reopen(workbook, applyReplace(workbook, { ...options, find: '>20', replace: '>30', cells: false, names: false, validations: false }))
  assert.ok(findSheet(ruled, 'Data')!.cf.some(rule => rule.formulas[0] === '$B2>30'))
})

test('adds, changes and removes defined names', () => {
  const workbook = book()
  const next = reopen(workbook, setNames(workbook, { upsert: [{ name: 'Prices', scope: null, refersTo: '=Data!$C$2:$C$11' }, { name: 'TaxRate', scope: null, refersTo: '0.08' }], remove: [{ name: 'Totals', scope: null }] }))
  assert.deepEqual(next.names.map(name => `${name.name}=${name.refersTo}`).sort(), ['Prices=Data!$C$2:$C$11', 'TaxRate=0.08'])
  assert.throws(() => setNames(workbook, { upsert: [{ name: 'A1', scope: null, refersTo: '1' }] }))
})

test('rewrites macro modules inside the workbook', () => {
  const workbook = book()
  const next = reopen(workbook, setVba(workbook, [{ kind: 'update', name: 'Module1', code: 'Option Explicit\nSub say_hello()\n    MsgBox "Hi"\nEnd Sub' }, { kind: 'add', name: 'Tools', code: 'Sub Nothing()\nEnd Sub' }]))
  assert.equal(next.vba?.modules.find(module => module.name === 'Module1')?.code, 'Option Explicit\r\nSub say_hello()\r\n    MsgBox "Hi"\r\nEnd Sub')
  assert.ok(next.vba?.modules.some(module => module.name === 'Tools'))
  const project = readVbaProject(next.parts.get('xl/vbaProject.bin') as Uint8Array)
  assert.equal(project.modules.length, 6)
  const text = new TextEncoder().encode('Sub A()\r\n' + 'x = x + 1\r\n'.repeat(1_000))
  assert.deepEqual(decompress(compress(text)), text)
})

test('analysis finds the planted problems', () => {
  const workbook = book()
  const result = analyze(workbook)
  const titles = result.insights.map(insight => `${insight.sheet}:${insight.title}`)
  assert.ok(titles.includes('Data:Formulas that break the pattern'))
  assert.ok(titles.includes('Calc Sheet:Volatile functions'))
  assert.ok(titles.includes('Summary:Links to other workbooks'))
  assert.ok(titles.includes('Summary:VLOOKUP and HLOOKUP'))
  assert.ok(titles.includes('Data:Fragmented conditional formats'))
  assert.ok(result.links.some(link => link.from === 'Summary' && link.to === 'Calc Sheet'))
  assert.ok(result.links.some(link => link.from === 'Calc Sheet' && link.to === 'Data'))
  const data = findSheet(workbook, 'Data')!
  const used = dependents(workbook, data, 12, 4).map(item => `${item.sheet}!${item.cell.ref}`)
  assert.ok(used.includes('Calc Sheet!B1'))
  const calc = findSheet(workbook, 'Calc Sheet')!
  assert.ok(precedents(workbook, calc, getCell(calc, 5, 2)!).some(ref => ref.sheet === 'Data'))
  assert.ok(traceChain(workbook, data, getCell(data, 12, 4)!, 'down').some(item => item.sheet === 'Summary'))
})

test('the AI outline carries formulas and rules but never cell values', () => {
  const workbook = book()
  const outline = buildOutline(workbook, { includeCode: true })
  const sent = excelUserPrompt({ task: 'ideas', instruction: '', focus: { kind: 'workbook' }, outline })
  for (const value of ['Item 4', 'Item 11', '"Grand"', 'Grand', '16.5', '544.5', 'Price']) assert.ok(!sent.includes(value), `${value} leaked`)
  assert.ok(sent.includes('B2*C2'))
  assert.ok(sent.includes('say_hello'))
  assert.ok(buildOutline(workbook, { includeCode: false }).modules.every(module => module.code === null))
})

test('reads AI answers strictly and recovers loose ones', () => {
  const good = { summary: 'ok', suggestions: [{ title: 't', detail: 'd', kind: 'formula', sheet: 'Data', target: 'D7', formula: 'B7*C7', code: null, module: null, rule: null }] }
  assert.ok(answerSchema.safeParse(good).success)
  const loose = readAnswer({ summary: 'x', suggestions: [{ title: 'only a title', kind: 'weird' }] })
  assert.equal(loose?.suggestions[0].kind, 'note')
})
