import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareRewrite, translator } from '../src/lib/slang.ts'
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

test('Max rewrites entire phrases, including informal apostrophes and repeated spaces', () => {
  const max = translator(styles[0], 4)
  assert.equal(max('Do you want me to pick you up?'), 'U want me to slide n scoop yo ass?')
  assert.equal(max('What are you doing tonight? Do you want to come over and get something to eat?'), 'Whatchu on tn? U tryna slide thru n grab sum grub?')
  assert.equal(max('I dont know what  youre talking about'), 'Ion kno wtf u talkin bout')
  assert.equal(max('I’m going to pick you up when you’re ready.'), 'Ima slide n scoop yo ass when u ready.')
  assert.equal(max('I don’t want to come over'), 'I ain’t tryna slide thru')
  assert.equal(max('I am thinking'), 'Im thinkin')
  for (const style of styles) {
    const message = 'Do you want to hang out tonight?'
    assert.notEqual(translator(style, 4)(message), translator(style, 3)(message))
  }
})

test('AI masking keeps contact details local and rejects missing or reordered tokens', () => {
  const source = 'Call +1 (555) 123-4567 at 6:30\n@user https://example.org/x or me@example.org'
  const { masked, restore } = prepareRewrite(source)
  assert.equal(masked, 'Call [[1]] at [[2]][[3]][[4]] [[5]] or [[6]]')
  assert.equal(restore(masked), source)
  assert.equal(restore(masked.replace('[[2]]', '')), null)
  assert.equal(restore(masked.replace('[[2]]', '[[3]]')), null)
})
