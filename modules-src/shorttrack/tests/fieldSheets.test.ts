import { test } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { FIELD_SHEETS, fieldSheetFor, fieldSheetPath } from '../shared/FieldSheets'
import { FIELD_REFS } from '../shared/FieldRefs'
import { SKIN_LAYOUT_IDS } from '../shared/SkinLayout'

const HEX = /^#[0-9a-f]{6}$/
const dir = 'public/modules/shorttrack/field'

test('every painted sheet belongs to an AI field car and its picture is published', () => {
  for (const [scheme, sheets] of Object.entries(FIELD_SHEETS)) {
    assert.ok(FIELD_REFS.some(ref => ref.scheme === scheme), `${scheme} is an AI field scheme`)
    const layouts = Object.keys(sheets)
    assert.ok(layouts.length > 0, `${scheme} has a sheet`)
    for (const layout of layouts) {
      assert.ok((SKIN_LAYOUT_IDS as string[]).includes(layout), `${scheme} ${layout}`)
      const file = `public/modules/${fieldSheetPath(scheme, layout as 'car' | 'truck')}`
      assert.ok(existsSync(file), `${file} is published`)
      const bytes = readFileSync(file)
      assert.equal(bytes.subarray(0, 4).toString('latin1'), 'RIFF', `${file} is a WebP picture`)
      assert.equal(bytes.subarray(8, 12).toString('latin1'), 'WEBP', `${file} is a WebP picture`)
      assert.ok(bytes.length > 10_000 && bytes.length < 600_000, `${file} is a sensible size`)
    }
  }
})

test('no picture is published without being listed', () => {
  const listed = new Set(Object.entries(FIELD_SHEETS).flatMap(([scheme, sheets]) => Object.keys(sheets).map(layout => `${scheme}-${layout}.webp`)))
  const files = existsSync(dir) ? readdirSync(dir) : []
  for (const file of files) assert.ok(listed.has(file), `${file} is listed in FieldSheets.ts`)
})

test('a sheet carries the colours its car is finished in', () => {
  for (const sheets of Object.values(FIELD_SHEETS)) for (const sheet of Object.values(sheets)) {
    assert.ok(sheet.name.length > 0 && sheet.name.length <= 32)
    for (const colour of [sheet.primary, sheet.secondary, sheet.accent, sheet.num.fill, sheet.num.outline, sheet.num.accent]) assert.match(colour, HEX)
    assert.equal(typeof sheet.num.slant, 'boolean')
  }
})

test('a car wears the sheet painted for its vehicle, or the other layout’s when that is all there is', () => {
  const [scheme, sheets] = Object.entries(FIELD_SHEETS)[0] ?? []
  if (scheme && sheets) {
    const own = sheets.car ? 'car' : 'truck', other = own === 'car' ? 'truck' : 'car'
    assert.equal(fieldSheetFor(scheme, own)!.layout, own)
    assert.equal(fieldSheetFor(scheme, other)!.layout, sheets[other] ? other : own)
  }
  assert.equal(fieldSheetFor('not-a-scheme', 'car'), null)
  assert.equal(fieldSheetFor('constructor', 'car'), null)
  assert.equal(fieldSheetFor(undefined, 'truck'), null)
})
