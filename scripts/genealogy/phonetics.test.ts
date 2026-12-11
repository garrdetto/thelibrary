import { test } from 'node:test'
import assert from 'node:assert/strict'
import { daitchMokotoff, foldName, foldVariants, isNameCandidate, isNickname, jaroWinkler, nameCodes, rankCandidates } from '../../src/lib/genealogy/phonetics'

test('folding strips marks and gives both umlaut renderings', () => {
  assert.equal(foldName('Stögbauer'), 'stogbauer')
  assert.deepEqual(foldVariants('Stögbauer').sort(), ['stoegbauer', 'stogbauer'])
  assert.deepEqual(foldVariants('Müller-Groß').sort(), ['muellergross'.replace('gross', ' gross'), 'muller gross'].sort())
  assert.equal(foldName("O'Brien, Jr."), 'o brien jr')
})

test('Daitch–Mokotoff matches published codes', () => {
  assert.deepEqual(daitchMokotoff('Moskowitz'), ['645740'])
  assert.deepEqual(daitchMokotoff('Auerbach').sort(), ['097400', '097500'])
  assert.deepEqual(daitchMokotoff('Peters').sort(), ['734000', '739400'])
  assert.deepEqual(daitchMokotoff('Kleinman'), ['586660'])
})

test('Stoegbauer, Stegbauer, Steckbauer and Stögbauer are mutual candidates; Steinberg is not', () => {
  const family = ['Stoegbauer', 'Stegbauer', 'Steckbauer', 'Stögbauer']
  for (const left of family) for (const right of family) assert.ok(isNameCandidate(left, right), `${left} ~ ${right}`)
  assert.equal(isNameCandidate('Steinberg', 'Stoegbauer'), false)
  assert.ok(nameCodes('Stögbauer').dm.includes('257900'))
})

test('candidates rank by Jaro–Winkler on folded spellings', () => {
  const ranked = rankCandidates('Stögbauer', ['Steckbauer', 'Steinberg', 'Stegbauer', 'Stoegbauer'])
  assert.deepEqual(ranked.map(item => item.name), ['Stoegbauer', 'Stegbauer', 'Steckbauer'])
  assert.ok(jaroWinkler('martha', 'marhta') > 0.96 && jaroWinkler('martha', 'marhta') < 0.97)
})

test('nicknames', () => {
  assert.ok(isNickname('William', 'Bill'))
  assert.ok(isNickname('Johann', 'Hans'))
  assert.equal(isNickname('William', 'Robert'), false)
})
