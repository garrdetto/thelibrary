import { test } from 'node:test'
import assert from 'node:assert/strict'
import { clampStrength, translateSlang } from '../../src/lib/slang/translate'
import { defaultStyleId, findStyle, slangStyles } from '../../src/lib/slang/styles'

const sample = "Hey friend, I'm really tired tonight. That party was honestly amazing! Do you want to hang out tomorrow? I don’t know what time."

test('Gen Z is the default and every style id is unique', () => {
  assert.equal(defaultStyleId, 'genz')
  assert.equal(findStyle('missing').id, slangStyles[0].id)
  assert.equal(new Set(slangStyles.map(style => style.id)).size, slangStyles.length)
})

test('every style changes the sample at full strength', () => {
  for (const style of slangStyles) {
    const result = translateSlang(sample, { style: style.id, strength: 5 })
    assert.notEqual(result, sample, style.id)
    assert.ok(result.trim().length > 0, style.id)
  }
})

test('the same text and settings always give the same translation', () => {
  for (const style of slangStyles) {
    assert.equal(translateSlang(sample, { style: style.id, strength: 4 }), translateSlang(sample, { style: style.id, strength: 4 }))
  }
})

test('earlier sentences stay put while the next one is typed', () => {
  const first = 'That party was amazing.'
  const done = translateSlang(first, { style: 'pirate', strength: 4 })
  const typing = translateSlang(`${first} Do you want to`, { style: 'pirate', strength: 4 })
  assert.ok(typing.startsWith(done), typing)
})

test('shuffle can pick other words', () => {
  const outputs = new Set(Array.from({ length: 12 }, (_, shuffle) => translateSlang(sample, { style: 'genz', strength: 4, shuffle })))
  assert.ok(outputs.size > 1)
})

test('matches whole words only, keeps case and handles curly apostrophes', () => {
  assert.match(translateSlang('Hello there', { style: 'cowboy', strength: 5 }), /howdy there/i)
  assert.match(translateSlang('shipshape', { style: 'pirate', strength: 5 }), /shipshape/i)
  assert.match(translateSlang('I don’t know.', { style: 'genz', strength: 5 }), /idk|idek/)
  assert.match(translateSlang('YES', { style: 'pirate', strength: 5 }), /AYE/)
})

test('empty text, line breaks and strength bounds', () => {
  assert.equal(translateSlang('', { style: 'genz', strength: 3 }), '')
  assert.equal(translateSlang('\n\n', { style: 'genz', strength: 3 }), '\n\n')
  assert.equal(translateSlang('hi\nbye', { style: 'robot', strength: 1 }).includes('\n'), true)
  assert.equal(clampStrength(0), 1)
  assert.equal(clampStrength(9), 5)
  assert.equal(clampStrength(Number.NaN), 3)
})
