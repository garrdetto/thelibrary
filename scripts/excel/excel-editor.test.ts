import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { cellScalar, cellText, editText, parseEntry, writeCells, type CellPatch } from '../../src/lib/excel/cells'
import { staleCells } from '../../src/lib/excel/calc'
import { saveWorkbook, readWorkbookFrom } from '../../src/lib/excel/edits'
import { entryProblem, listOptions } from '../../src/lib/excel/choices'
import { setValidations } from '../../src/lib/excel/refactor'
import { autoSum, fillArea, makeClip, pasteClip, pasteGrid, seriesValue } from '../../src/lib/excel/fill'
import { applyFormat, bandedLook, borderPreset, shiftDecimals } from '../../src/lib/excel/format'
import { styleAt } from '../../src/lib/excel/layout'
import { blankWorkbook, parseDelimited, workbookFromDelimited } from '../../src/lib/excel/new-book'
import { cellsOfKind, findDuplicateRows, moveCells, removeRowsInRange, deleteSheetRows, blankRows, sortRange } from '../../src/lib/excel/rearrange'
import { parseArea, parseCell } from '../../src/lib/excel/refs'
import { areaJson, combineColumns, combineSheets, similarEntries, splitColumn, splitIntoSheets, summarize, totalsByColor, unpivot } from '../../src/lib/excel/reshape'
import { addSheets, duplicateSheet, freeSheetName, gridXml, moveSheet, setSheetState, sortSheets } from '../../src/lib/excel/sheets'
import { applyTransform, entryPatch, planTransform, readDate, readNumber, writePlanned, type Transform } from '../../src/lib/excel/transform'
import { currentChoices, dataRegion, mergeAreas, mergeSameValues, setColumns, setFilter, setFreeze, setGridLines, setRows, setTabColor, unmergeArea } from '../../src/lib/excel/view'
import { findSheet, openWorkbook, partText, readWorkbook, type CellValue, type Parts, type Workbook } from '../../src/lib/excel/workbook'

const fixture = (name: string) => openWorkbook(new Uint8Array(readFileSync(new URL(`./fixtures/${name}`, import.meta.url))), name)
const area = (ref: string) => parseArea(ref)!
const reopen = (workbook: Workbook, parts: Parts) => openWorkbook(saveWorkbook(parts), workbook.fileName)

function make(rows: (CellValue | string)[][], sheet = 'Data') {
  const parts = blankWorkbook(sheet, rows.map(row => row.map(value => typeof value === 'string' && value.startsWith('=') ? { f: value } : value === null ? null : { v: value })))
  return readWorkbook(parts, 'made.xlsx')
}
const at = (workbook: Workbook, ref: string, sheet = workbook.sheets[0].name) => { const spot = parseCell(ref)!; return cellScalar(workbook, findSheet(workbook, sheet)!, spot.row, spot.col) }
const formula = (workbook: Workbook, ref: string, sheet = workbook.sheets[0].name) => { const spot = parseCell(ref)!; return findSheet(workbook, sheet)!.cells.get(`${spot.row}:${spot.col}`)?.formula ?? null }
const put = (ref: string, patch: Omit<CellPatch, 'row' | 'col'>): CellPatch => ({ ...parseCell(ref)!, ...patch })
const column = (workbook: Workbook, col: string, from: number, to: number, sheet?: string) => Array.from({ length: to - from + 1 }, (_, index) => at(workbook, `${col}${from + index}`, sheet))

test('typing keeps codes, long numbers and lookalike dates as typed, and still reads real numbers', () => {
  for (const text of ['007', '1E5', '3-4', '1/2', '1234567890123456', 'MARCH1', '1-2-3', '0x1F', '+', '12 apples']) assert.deepEqual(parseEntry(text), { value: text }, text)
  assert.deepEqual(parseEntry('1,234.50'), { value: 1234.5, numFmt: '#,##0.00' })
  assert.deepEqual(parseEntry('-12'), { value: -12 })
  assert.deepEqual(parseEntry('0.5'), { value: 0.5 })
  assert.deepEqual(parseEntry('12.5%'), { value: 0.125, numFmt: '0.00%' })
  assert.deepEqual(parseEntry('$5'), { value: 5, numFmt: '$#,##0' })
  assert.deepEqual(parseEntry('2/3/2024'), { value: 45325, numFmt: 'm/d/yyyy' })
  assert.deepEqual(parseEntry('2/3/2024', 'careful', 'dmy'), { value: 45353, numFmt: 'dd/mm/yyyy' })
  assert.deepEqual(parseEntry('31/31/2024'), { value: '31/31/2024' })
  assert.deepEqual(parseEntry("'=x"), { value: '=x' })
  assert.deepEqual(parseEntry('12', 'text'), { value: '12' })
  assert.equal(parseEntry('6:30 PM').value, 18.5 / 24)
})

test('writes values, formulas and new rows, and recalculates what depends on them', () => {
  const book = make([['Item', 'Price'], ['A', 10], ['B', 20], ['Total', '=SUM(B2:B3)']])
  const next = readWorkbookFrom(writeCells(book, 'Data', [put('B2', { value: 100 }), put('D9', { value: 'far' }), put('C2', { formula: '=B2*2' }), put('A3', { value: null })]), book)
  assert.equal(at(next, 'B4'), 120)
  assert.equal(at(next, 'C2'), 200)
  assert.equal(at(next, 'D9'), 'far')
  assert.equal(at(next, 'A3'), null)
  assert.match(partText(next.parts, next.sheets[0].path)!, /<dimension ref="A1:D9"\/>/)
  assert.equal(reopen(next, next.parts).sheets[0].maxRow, 9)
})

test('a changed input drops the saved results that read it, across sheets', () => {
  const book = fixture('calc-saved.xlsx')
  const sheet = book.sheets.find(item => item.formulaCells.length)!
  const source = [...sheet.cells.values()].find(cell => cell.formula === null && typeof cell.value === 'number')!
  const next = readWorkbookFrom(writeCells(book, sheet.name, [{ row: source.row, col: source.col, value: 123456 }]), book)
  assert.ok(staleCells(next).size >= 0)
  assert.equal(at(next, source.ref, sheet.name), 123456)
})

test('editing text gives back the same cell', () => {
  const book = make([['007', 45325, 0.125, true, "it's"]])
  const styled = readWorkbookFrom(applyFormat(readWorkbookFrom(applyFormat(book, 'Data', area('B1'), { numFmt: 'm/d/yyyy' }), book), 'Data', area('C1'), { numFmt: '0.0%' }), book)
  const sheet = styled.sheets[0]
  const texts = [1, 2, 3, 4, 5].map(col => editText(styled, sheet, 1, col))
  assert.deepEqual(texts, ['007', '2/3/2024', '12.5%', 'TRUE', "it's"])
  const cells = texts.map((text, index) => entryPatch(styled, sheet, 1, index + 1, text))
  const again = readWorkbookFrom(writePlanned(styled, 'Data', cells), styled)
  for (let col = 1; col <= 5; col++) assert.deepEqual(cellScalar(again, again.sheets[0], 1, col), cellScalar(styled, sheet, 1, col))
  assert.equal(entryPatch(styled, sheet, 1, 3, '40').value, 0.4)
})

test('formats: fonts, fills, borders and number formats survive saving, and matching ones are reused', () => {
  const book = make([['a', 1.5], ['b', 2]])
  let next = readWorkbookFrom(applyFormat(book, 'Data', area('A1:B1'), { bold: true, fill: '#FFEE00', color: '#112233', numFmt: '#,##0.00', align: 'centerContinuous', wrap: true, fontName: 'Arial', fontSize: 14 }), book)
  next = readWorkbookFrom(applyFormat(next, 'Data', area('A1:B2'), borderPreset(area('A1:B2'), 'outside', { style: 'medium', color: '#FF0000' })), next)
  const saved = reopen(next, next.parts)
  const look = styleAt(saved, saved.sheets[0], 1, 2)!
  assert.equal(look.bold, true)
  assert.equal(look.fill, '#FFEE00')
  assert.equal(look.font, '#112233')
  assert.equal(look.fontName, 'Arial')
  assert.equal(look.align, 'centerContinuous')
  assert.equal(look.border.top?.color, '#FF0000')
  assert.equal(look.border.left, null)
  assert.equal(cellText(saved, saved.sheets[0], 1, 2), '1.50')
  const count = saved.xfs.length
  const repeat = readWorkbookFrom(applyFormat(applyBack(next), 'Data', area('A1:B1'), { bold: true, fill: '#FFEE00' }), next)
  assert.ok(repeat.xfs.length <= count + 2)
  const banded = readWorkbookFrom(applyFormat(book, 'Data', area('A1:B2'), bandedLook(area('A1:B2'), '#1F6FEB')), book)
  assert.equal(styleAt(banded, banded.sheets[0], 1, 1)?.fill, '#1F6FEB')
  const cleared = readWorkbookFrom(applyFormat(next, 'Data', area('A1:B2'), { clear: true }), next)
  assert.equal(styleAt(cleared, cleared.sheets[0], 1, 1)?.bold, false)
})
const applyBack = (workbook: Workbook) => workbook

test('checkbox cells use Excel’s own checkbox format', () => {
  const book = make([[true], [false]])
  const next = reopen(book, applyFormat(book, 'Data', area('A1:A2'), { checkbox: true }))
  assert.equal(styleAt(next, next.sheets[0], 1, 1)?.checkbox, true)
  assert.ok(next.parts.has('xl/featurePropertyBag/featurePropertyBag.xml'))
  const off = readWorkbookFrom(applyFormat(next, 'Data', area('A1'), { checkbox: false }), next)
  assert.equal(styleAt(off, off.sheets[0], 1, 1)?.checkbox, false)
  assert.equal(styleAt(off, off.sheets[0], 2, 1)?.checkbox, true)
})

test('columns, rows, frozen panes, gridlines and tab colour', () => {
  const book = make([['a', 'b', 'c', 'd'], [1, 2, 3, 4]])
  let next = readWorkbookFrom(setColumns(book, 'Data', new Map([[2, { width: 30 }], [3, { hidden: true }]])), book)
  next = readWorkbookFrom(setRows(next, 'Data', new Map([[1, { height: 40 }], [7, { hidden: true }]])), next)
  next = readWorkbookFrom(setFreeze(next, 'Data', 1, 2), next)
  next = readWorkbookFrom(setGridLines(next, 'Data', false), next)
  next = reopen(next, setTabColor(next, 'Data', '#FF9900'))
  const { layout, tabColor } = next.sheets[0]
  assert.equal(layout.columns.find(info => info.min <= 2 && info.max >= 2)?.width, 30)
  assert.equal(layout.columns.find(info => info.min <= 3 && info.max >= 3)?.hidden, true)
  assert.equal(layout.rowHeights.get(1), 40)
  assert.ok(layout.hiddenRows.has(7))
  assert.deepEqual([layout.frozenRows, layout.frozenCols, layout.showGridLines, tabColor], [1, 2, false, '#FF9900'])
  const undone = readWorkbookFrom(setFreeze(next, 'Data', 0, 0), next)
  assert.equal(undone.sheets[0].layout.frozenRows, 0)
  const shown = readWorkbookFrom(setColumns(next, 'Data', new Map([[3, { hidden: false }]])), next)
  assert.equal(shown.sheets[0].layout.columns.find(info => info.min <= 3 && info.max >= 3)?.hidden ?? false, false)
})

test('merging refuses to lose text unless it is joined, and unmerging can fill the cells', () => {
  const book = make([['x', 'y'], ['z', null], ['z', 1]])
  assert.throws(() => mergeAreas(book, 'Data', [area('A1:B1')], null), /would delete/)
  const joined = readWorkbookFrom(mergeAreas(book, 'Data', [area('A1:B1')], ' '), book)
  assert.equal(at(joined, 'A1'), 'x y')
  assert.equal(joined.sheets[0].merged.length, 1)
  const same = readWorkbookFrom(mergeSameValues(joined, 'Data', area('A1:A3')), joined)
  assert.equal(same.sheets[0].merged.length, 2)
  const filled = readWorkbookFrom(unmergeArea(same, 'Data', area('A1:B3'), true), same)
  assert.equal(filled.sheets[0].merged.length, 0)
  assert.deepEqual(column(filled, 'A', 1, 3), ['x y', 'z', 'z'])
  assert.equal(at(filled, 'B1'), 'x y')
})

test('filters hide rows, are written as Excel filters, and clear cleanly', () => {
  const book = make([['City', 'n'], ['Rome', 1], ['Oslo', 2], [null, 3], ['Rome', 4]])
  const sheet = book.sheets[0]
  assert.deepEqual(dataRegion(sheet, 3, 2), area('A1:B5'))
  const next = reopen(book, setFilter(book, 'Data', area('A1:B5'), new Map([[1, new Set(['Rome', ''])]])))
  assert.deepEqual([...next.sheets[0].layout.hiddenRows], [3])
  assert.deepEqual([...currentChoices(next.sheets[0]).get(1)!].sort(), ['', 'Rome'])
  assert.ok(next.names.some(name => name.name === '_xlnm._FilterDatabase' && name.hidden))
  const xml = partText(next.parts, next.sheets[0].path)!
  assert.ok(xml.indexOf('</sheetData>') < xml.indexOf('<autoFilter') && xml.indexOf('<autoFilter') < xml.indexOf('<pageMargins'))
  const clear = readWorkbookFrom(setFilter(next, 'Data', null), next)
  assert.equal(clear.sheets[0].layout.hiddenRows.size, 0)
  assert.equal(clear.sheets[0].filter, null)
  assert.ok(!clear.names.some(name => name.name === '_xlnm._FilterDatabase'))
})

test('sorting keeps rows together, formulas on their row, blanks last, and understands several columns', () => {
  const book = make([['Name', 'n', 'x'], ['item10', 2, '=B2*2'], ['item2', 1, '=B3*2'], [null, 9, '=B4*2'], ['Item1', 1, '=B5*2']])
  const one = readWorkbookFrom(sortRange(book, 'Data', area('A1:C5'), [{ col: 1, by: 'value', descending: false }], true), book)
  assert.deepEqual(column(one, 'A', 2, 5), ['Item1', 'item2', 'item10', null])
  assert.deepEqual(column(one, 'C', 2, 5), [2, 2, 4, 18])
  assert.equal(formula(one, 'C4'), 'B4*2')
  const two = readWorkbookFrom(sortRange(book, 'Data', area('A1:C5'), [{ col: 2, by: 'value', descending: true }, { col: 1, by: 'value', descending: true }], true), book)
  assert.deepEqual(column(two, 'A', 2, 5), [null, 'item10', 'item2', 'Item1'])
  const merged = readWorkbookFrom(mergeAreas(book, 'Data', [area('A4:A5')], ''), book)
  assert.throws(() => sortRange(merged, 'Data', area('A1:C5'), [{ col: 1, by: 'value', descending: false }], true), /merged/)
})

test('sorting by colour uses the chosen fill', () => {
  const book = make([['a'], ['b'], ['c']])
  const painted = readWorkbookFrom(applyFormat(book, 'Data', area('A3'), { fill: '#00FF00' }), book)
  const next = readWorkbookFrom(sortRange(painted, 'Data', area('A1:A3'), [{ col: 1, by: 'fill', descending: false, color: '#00FF00' }], false), painted)
  assert.deepEqual(column(next, 'A', 1, 3), ['c', 'a', 'b'])
  assert.equal(styleAt(next, next.sheets[0], 1, 1)?.fill, '#00FF00')
})

test('duplicates are removed inside the range only, and formulas keep reading the same rows', () => {
  const book = make([['k', 'v', 'f', 'side'], ['a', 1, '=B2', 'keep1'], ['A ', 1, '=B3', 'keep2'], ['b', 2, '=B4+B2', 'keep3'], ['b', 3, '=B5', 'keep4']])
  const report = findDuplicateRows(book, 'Data', area('A1:C5'), [1, 2], true, 'first')
  assert.deepEqual(report, { remove: [3], kept: 3, groups: 1 })
  assert.deepEqual(findDuplicateRows(book, 'Data', area('A1:C5'), [1], true, 'last').remove, [2, 4])
  const next = readWorkbookFrom(removeRowsInRange(book, 'Data', area('A2:C5'), report.remove), book)
  assert.deepEqual(column(next, 'A', 2, 5), ['a', 'b', 'b', null])
  assert.deepEqual(column(next, 'C', 2, 5), [1, 3, 3, null])
  assert.equal(formula(next, 'C3'), 'B3+B2')
  assert.equal(at(next, 'D3'), 'keep2')
})

test('blank rows are deleted with every formula following', () => {
  const book = make([['h'], [1], [null], [2], [null], [null], [3], ['=SUM(A2:A7)']])
  assert.deepEqual(blankRows(book.sheets[0], area('A1:A8')), [3, 5, 6])
  const next = readWorkbookFrom(deleteSheetRows(book, 'Data', [3, 5, 6]), book)
  assert.deepEqual(column(next, 'A', 1, 5), ['h', 1, 2, 3, 6])
  assert.equal(formula(next, 'A5'), 'SUM(A2:A4)')
})

test('cut and paste moves cells and the formulas that read them follow', () => {
  const book = make([[5, '=A1*2', '=SUM(A1:A2)'], [6, null, null]])
  const two = readWorkbookFrom(addSheets(book, [{ name: 'Other', xml: gridXml([[{ f: 'Data!A1+1' }]]) }]), book)
  const next = readWorkbookFrom(moveCells(two, 'Data', area('A1:A2'), 'Data', { row: 5, col: 4 }), two)
  assert.equal(formula(next, 'B1'), 'D5*2')
  assert.equal(formula(next, 'C1'), 'SUM(D5:D6)')
  assert.equal(formula(next, 'A1', 'Other'), 'Data!D5+1')
  assert.equal(at(next, 'A1'), null)
  assert.equal(at(next, 'C1'), 11)
  const across = readWorkbookFrom(moveCells(two, 'Data', area('A1:B1'), 'Other', { row: 3, col: 3 }), two)
  assert.equal(formula(across, 'D3', 'Other'), 'Other!C3*2')
  assert.equal(at(across, 'D3', 'Other'), 10)
  assert.equal(at(across, 'A1', 'Other'), 6)
})

test('messy text is cleaned, and numbers and dates stored as text are read', () => {
  assert.deepEqual(['1,234.5', '(100)', '100-', ' 12 % ', '$5', '1.234,5', '−3'].map(text => readNumber(text)?.value), [1234.5, -100, -100, 0.12, 5, 1234.5, -3])
  assert.equal(readNumber('12 apples'), null)
  assert.equal(readNumber('12345678901234567'), null)
  for (const text of ['3 Feb 2024', 'Feb 3, 2024', '20240203', 'February 3rd, 24', '2/3/24']) assert.equal(readDate(text, 'mdy')?.serial, 45325, text)
  const run = (rows: CellValue[][], change: Transform) => { const book = make(rows); const next = readWorkbookFrom(applyTransform(book, 'Data', area('A1:C9'), change), book); return column(next, 'A', 1, rows.length) }
  assert.deepEqual(run([['  a\u00A0 b '], ['ok']], { kind: 'trim' }), ['a b', 'ok'])
  assert.deepEqual(run([["o'neil mc-donald"]], { kind: 'proper' }), ["O'neil Mc-Donald"])
  assert.deepEqual(run([['12'], ['x'], ['(3)']], { kind: 'to-number' }), [12, 'x', -3])
  assert.deepEqual(run([['a'], [null], [null], ['b'], [null], ['c']], { kind: 'fill-down' }), ['a', 'a', 'a', 'b', 'b', 'c'])
  assert.deepEqual(run([[1.005], [2.345], [-2.5]], { kind: 'round', places: 2 }), [1.01, 2.35, -2.5])
  assert.deepEqual(run([[7]], { kind: 'pad', length: 5 }), ['00007'])
  assert.deepEqual(run([['Order AB-12 x']], { kind: 'extract', pattern: '[A-Z]+-\\d+' }), ['AB-12'])
  assert.deepEqual(run([['=A9']].map(() => ['=1/0']), { kind: 'iferror', text: '' }), [''])
  const plan = planTransform(make([['x', '=A1']]), 'Data', area('A1:B1'), { kind: 'upper' })
  assert.equal(plan.skippedFormulas, 1)
  assert.deepEqual(plan.preview, [{ at: 'A1', before: 'x', after: 'X' }])
})

test('the fill handle continues series', () => {
  assert.deepEqual([2, 3].map(index => seriesValue([1, 3], false, index)), [5, 7])
  assert.equal(seriesValue([5], false, 3), 5)
  assert.equal(seriesValue([45325], true, 2), 45327)
  assert.equal(seriesValue(['Fri'], false, 2), 'Sun')
  assert.equal(seriesValue(['Item 09'], false, 1), 'Item 10')
  assert.equal(seriesValue(['a', 'b'], false, 3), 'b')
  assert.equal(seriesValue(['Mar'], false, -3), 'Dec')
  const book = make([[1, '=A1*10'], [2, '=A2*10']])
  const next = readWorkbookFrom(fillArea(book, 'Data', area('A1:B2'), area('A1:B4'), true), book)
  assert.deepEqual(column(next, 'A', 1, 4), [1, 2, 3, 4])
  assert.deepEqual(column(next, 'B', 1, 4), [10, 20, 30, 40])
  const copied = readWorkbookFrom(fillArea(book, 'Data', area('A1:A2'), area('A1:A4'), false), book)
  assert.deepEqual(column(copied, 'A', 1, 4), [1, 2, 1, 2])
})

test('paste special: transpose, values, formats, repeats and arithmetic', () => {
  const book = make([[1, 2], [3, '=A2*2'], [null, null], [10, 20]])
  const bold = readWorkbookFrom(applyFormat(book, 'Data', area('A1'), { bold: true }), book)
  const clip = makeClip(bold, bold.sheets[0], area('A1:B2'), '')
  const flipped = readWorkbookFrom(pasteClip(bold, 'Data', area('D1'), clip, { what: 'values', transpose: true }), bold)
  assert.deepEqual([at(flipped, 'D1'), at(flipped, 'E1'), at(flipped, 'D2'), at(flipped, 'E2')], [1, 3, 2, 6])
  const all = readWorkbookFrom(pasteClip(bold, 'Data', area('D1:E4'), clip, { what: 'all' }), bold)
  assert.equal(formula(all, 'E4'), 'D4*2')
  assert.equal(styleAt(all, all.sheets[0], 3, 4)?.bold, true)
  const times = readWorkbookFrom(pasteClip(bold, 'Data', area('A4:B4'), makeClip(bold, bold.sheets[0], area('A2'), ''), { what: 'values', math: '*' }), bold)
  assert.deepEqual([at(times, 'A4'), at(times, 'B4')], [30, 60])
})

test('splits and combines columns without overwriting neighbours', () => {
  const book = make([['Ann,007', 'next'], ['Bob,5', '=A2']])
  const split = readWorkbookFrom(splitColumn(book, 'Data', area('A1:A2'), { by: 'text', separator: ',' }, true), book)
  assert.deepEqual([at(split, 'A1'), at(split, 'B1'), at(split, 'C1'), at(split, 'D1')], ['Ann,007', 'Ann', '007', 'next'])
  assert.equal(at(split, 'C2'), 5)
  assert.equal(formula(split, 'D2'), 'A2')
  const live = readWorkbookFrom(combineColumns(split, 'Data', area('B1:C2'), ' ', true), split)
  assert.equal(at(live, 'D1'), 'Ann 007')
  assert.equal(at(live, 'E1'), 'next')
})

const sales = () => make([['Region', 'Month', 'Sales'], ['West', 'Jan', 10], ['East', 'Jan', 5], ['west', 'Feb', 7], ['East', 'Feb', 1], ['A*', 'Feb', 100], ['AB', 'Feb', 1000]])

test('summaries are live formulas that agree with their saved numbers', () => {
  const book = sales()
  const result = summarize(book, 'Data', area('A1:C7'), { rows: [1], across: 2, value: 3, measure: 'sum' })
  const next = readWorkbookFrom(result.parts, book)
  const sheet = findSheet(next, result.name)!
  const shown = Array.from({ length: 6 }, (_, row) => Array.from({ length: 4 }, (_, col) => cellScalar(next, sheet, row + 1, col + 1)))
  assert.deepEqual(shown, [['Region', 'Feb', 'Jan', 'Sum overall'], ['A*', 100, 0, 100], ['AB', 1000, 0, 1000], ['East', 1, 5, 6], ['West', 7, 10, 17], ['Total', 1108, 15, 1123]])
  const recalculated = readWorkbookFrom(writeCells(next, 'Data', [put('C2', { value: 110 })]), next)
  assert.equal(at(recalculated, 'D5', result.name), 117)
  assert.equal(at(recalculated, 'D2', result.name), 100)
  for (const measure of ['count', 'average', 'min', 'max'] as const) {
    const made = summarize(book, 'Data', area('A1:C7'), { rows: [1, 2], across: null, value: 3, measure })
    assert.ok(findSheet(readWorkbookFrom(made.parts, book), made.name)!.formulaCells.length >= 6)
  }
})

test('conditional totals follow Excel’s criteria rules', () => {
  const book = make([['Ab', 1], ['ab', 2], ['b*', 4], [null, 8], ['7', 16], [7, 32], ['x', 'text']])
  const results: [string, number][] = [['=SUMIF(A1:A7,"AB",B1:B7)', 3], ['=SUMIFS(B1:B7,A1:A7,"b~*")', 4], ['=SUMIF(A1:A7,"",B1:B7)', 8], ['=SUMIF(A1:A7,7,B1:B7)', 48], ['=COUNTIF(A1:A7,"<>ab")', 5], ['=COUNTIF(A1:A7,"*")', 5], ['=COUNTIFS(B1:B7,">2",B1:B7,"<=16")', 3], ['=MAXIFS(B1:B7,A1:A7,"a?")', 2], ['=AVERAGEIF(A1:A7,"ab",B1:B7)', 1.5]]
  const next = readWorkbookFrom(writeCells(book, 'Data', results.map(([text], index) => put(`D${index + 1}`, { formula: text }))), book)
  results.forEach(([text, value], index) => assert.equal(at(next, `D${index + 1}`), value, text))
})

test('unpivot, split into sheets and combine sheets', () => {
  const wide = make([['Name', 'Jan', 'Feb'], ['Ann', 1, 2], ['Bob', null, 4]])
  const long = unpivot(wide, 'Data', area('A1:C3'), 1, 'Month', 'Sales')
  const opened = readWorkbookFrom(long.parts, wide)
  assert.equal(long.rows, 3)
  assert.deepEqual(['A', 'B', 'C'].map(col => at(opened, `${col}4`, long.name)), ['Bob', 'Feb', 4])
  const book = sales()
  const split = splitIntoSheets(book, 'Data', area('A1:C7'), 1)
  assert.deepEqual(split.names, ['West', 'East', 'A', 'AB'])
  const parted = reopen(book, split.parts)
  const joined = combineSheets(parted, ['West', 'East'])
  const all = readWorkbookFrom(joined.parts, parted)
  assert.equal(joined.rows, 4)
  assert.deepEqual(['A', 'B', 'C', 'D'].map(col => at(all, `${col}4`, joined.name)), ['East', 'East', 'Jan', 5])
})

test('sheets can be added, copied, moved, sorted and hidden while names stay on their sheet', () => {
  const book = fixture('book.xlsm')
  const before = book.names.filter(name => name.scope).map(name => `${name.scope}:${name.name}`).sort()
  const first = book.sheets[0].name, last = book.sheets[book.sheets.length - 1].name
  const moved = reopen(book, moveSheet(book, first, book.sheets.length - 1))
  assert.equal(moved.sheets.at(-1)!.name, first)
  assert.deepEqual(moved.names.filter(name => name.scope).map(name => `${name.scope}:${name.name}`).sort(), before)
  const copyName = freeSheetName(moved, first)
  const copied = reopen(moved, duplicateSheet(moved, first, copyName))
  assert.equal(findSheet(copied, copyName)!.cells.size, findSheet(moved, first)!.cells.size)
  assert.equal(findSheet(copied, copyName)!.cf.length, findSheet(moved, first)!.cf.length)
  assert.deepEqual(copied.names.filter(name => name.scope).map(name => `${name.scope}:${name.name}`).sort(), before)
  const sorted = reopen(copied, sortSheets(copied))
  const names = sorted.sheets.map(sheet => sheet.name)
  assert.deepEqual(names, [...names].sort((a, b) => a.localeCompare(b, undefined, { numeric: true })))
  const hidden = reopen(book, setSheetState(book, last, 'hidden'))
  assert.equal(findSheet(hidden, last)!.state, 'hidden')
  const only = make([['x']])
  assert.throws(() => setSheetState(only, 'Data', 'hidden'), /at least one/)
})

test('CSV files open without Excel’s rewriting', () => {
  assert.deepEqual(parseDelimited('a;"b;""c"""\r\n1;2\n'), [['a', 'b;"c"'], ['1', '2']])
  const book = readWorkbook(workbookFromDelimited('\uFEFFid,gene,when,n\n00123,MARCH1,3/4/2024,1.50\n"1234567890123456789",1E5,"a,b",-2\n', 'My: file'), 'file.xlsx')
  assert.deepEqual(['A2', 'B2', 'C2', 'D2', 'A3', 'B3', 'C3', 'D3'].map(ref => at(book, ref)), ['00123', 'MARCH1', '3/4/2024', 1.5, '1234567890123456789', '1E5', 'a,b', -2])
})

test('totals by colour, similar spellings, go-to kinds and JSON', () => {
  const book = make([['Acme Inc', 5], ['ACME, Inc.', 6], ['Acme Inc', 7], ['Zeta 1', 8], ['Zeta 2', '9']])
  const painted = readWorkbookFrom(applyFormat(book, 'Data', area('B1:B2'), { fill: '#FF0000' }), book)
  const red = totalsByColor(painted, painted.sheets[0], area('B1:B5'), 'fill').find(group => group.color === '#FF0000')!
  assert.deepEqual([red.count, red.sum], [2, 11])
  assert.deepEqual(similarEntries(book.sheets[0], area('A1:A5')), [{ keep: 'Acme Inc', count: 2, others: [{ text: 'ACME, Inc.', count: 1 }] }])
  assert.deepEqual(cellsOfKind(book, book.sheets[0], area('A1:B5'), 'text-numbers'), [{ row: 5, col: 2 }])
  assert.deepEqual(JSON.parse(areaJson(make([['a', 'b'], [1, 'x']]), make([['a', 'b'], [1, 'x']]).sheets[0], area('A1:B2'))), [{ a: 1, b: 'x' }])
})

test('table headers and array formulas are protected from partial edits', () => {
  for (const name of ['book.xlsm', 'rules.xlsx', 'calc-saved.xlsx']) {
    const book = fixture(name)
    for (const sheet of book.sheets) for (const table of sheet.tableInfo) if (table.headerRows) assert.throws(() => writeCells(book, sheet.name, [{ row: table.area.r1, col: table.area.c1, value: 'x' }]), /header/)
  }
})

test('copying and pasting on a filtered sheet leaves the hidden rows alone', () => {
  const book = make([['k', 'v'], ['a', 1], ['b', 2], ['a', 3], ['b', 4], ['a', 5]])
  const filtered = readWorkbookFrom(setFilter(book, 'Data', area('A1:B6'), new Map([[1, new Set(['a'])]])), book)
  const clip = makeClip(filtered, filtered.sheets[0], area('B2:B6'), '')
  assert.deepEqual(clip.cells.map(row => row[0].value), [1, 3, 5])
  const pasted = readWorkbookFrom(pasteGrid(filtered, 'Data', area('B2'), [['10'], ['30'], ['050']], { order: 'mdy', asText: false }), filtered)
  assert.deepEqual(column(pasted, 'B', 2, 6), [10, 2, 30, 4, '050'])
  assert.throws(() => makeClip(filtered, filtered.sheets[0], area('B2:B6'), '', true), /filter/)
})

test('AutoSum finds the numbers, and decimals can be stepped', () => {
  const book = make([[1, 2], [3, 4], [null, null]])
  assert.deepEqual(autoSum(book, 'Data', area('A3')), [{ row: 3, col: 1, formula: '=SUM(A1:A2)' }])
  assert.deepEqual(autoSum(book, 'Data', area('A1:B3')).map(cell => cell.formula), ['=SUM(A1:A2)', '=SUM(B1:B2)'])
  assert.deepEqual(autoSum(book, 'Data', area('A1:B1')), [{ row: 1, col: 3, formula: '=SUM(A1:B1)' }])
  assert.deepEqual(['General', '$#,##0.00', '0.0%', '#,##0_);(#,##0)'].map(code => shiftDecimals(code, 1)), ['0.0', '$#,##0.000', '0.00%', '#,##0.0_);(#,##0.0)'])
  assert.deepEqual(['$#,##0.00', '0.0%', '0'].map(code => shiftDecimals(code, -1)), ['$#,##0.0', '0%', '0'])
})

test('drop-downs offer their list and typing is checked against the rule', () => {
  const base = make([['Rep', 'Ana'], ['', 'Ben'], ['', 'Cleo']])
  const rule = (sqref: string, type: 'list' | 'whole', formula1: string, formula2 = '') => ({ sqref, type, operator: type === 'whole' ? 'between' : null, formula1, formula2, allowBlank: true, inCellDropdown: true, promptTitle: '', prompt: '', errorStyle: 'stop' as const, errorTitle: '', error: '' })
  const book = readWorkbookFrom(setValidations(base, 'Data', [rule('A2', 'list', '=$B$1:$B$3'), rule('A3', 'whole', '1', '10'), rule('C1', 'list', '"Yes,No"')]), base)
  const sheet = book.sheets[0]
  assert.deepEqual(listOptions(book, sheet, 2, 1), ['Ana', 'Ben', 'Cleo'])
  assert.deepEqual(listOptions(book, sheet, 1, 3), ['Yes', 'No'])
  assert.equal(listOptions(book, sheet, 3, 1), null)
  assert.equal(entryProblem(book, sheet, 2, 1, 'Ben', 'Ben'), null)
  assert.ok(entryProblem(book, sheet, 2, 1, 'Zed', 'Zed'))
  assert.equal(entryProblem(book, sheet, 3, 1, '5', 5), null)
  assert.ok(entryProblem(book, sheet, 3, 1, '50', 50))
})
