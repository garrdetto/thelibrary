import assert from 'node:assert/strict'
import test from 'node:test'
import { translator } from '../src/lib/slang.ts'
import { styles } from '../src/server/slang.ts'

test('presets are unique and zero strength always preserves the message', () => {
  assert.equal(styles[0].name, 'Ghetto')
  assert.equal(new Set(styles.map(s => s.name)).size, 10)
  for (const style of styles) {
    const source = 'Hey friend, what are you doing tonight?'
    assert.equal(translator(style, 0)(source), source)
    assert.notEqual(translator(style, 3)(source), source)
    assert.equal(translator(style, 4)('  '), '  ')
  }
})

test('longest phrases win and replacements are not translated twice', () => {
  const strong = translator(styles[0], 3)
  assert.equal(strong('Hey, do you want to hang out?'), 'Yo, you tryna kick it?')
  assert.equal(strong('I’m going to pick you up.'), "I'm finna come scoop you.")
  assert.equal(strong('Hey, the fucking car!'), 'Yo, the fuckin’ ride!')
  assert.equal(translator(styles.find(s => s.name === 'Chinese')!, 3)('eggroll'), 'egg woll')
})

test('keeps contact details and formatting intact', () => {
  const protectedText = 'https://example.org/roll?q=hi\n@user #roll hi@example.com 555-1234 👋'
  for (const style of styles) {
    assert.equal(translator(style, 4)(protectedText), protectedText)
  }
})
