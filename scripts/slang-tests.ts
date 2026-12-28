import banks, { examples } from '../src/server/slang-library.ts'
import { lookup } from '../src/lib/slang.ts'
import assert from 'node:assert/strict'
import test from 'node:test'
import { prepareRewrite, translator } from '../src/lib/slang.ts'
import { alternatives } from '../src/lib/slang-variants.ts'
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

test('Light includes the former Max dictionary and leaves Original intact', () => {
  const light = translator(styles[0], 1)
  assert.equal(light('Hey, do you want to hang out?'), 'Ayy, u tryna link up?')
  assert.equal(light('I’m going to pick you up.'), 'Ima slide n scoop yo ass.')
  assert.equal(light('Hey, the fucking car!'), 'Ayy, da fuckin whip!')
  assert.equal(translator(styles.find(s => s.name === 'Chinese')!, 3)('eggroll'), 'egg woll')
})

test('keeps contact details and formatting intact', () => {
  const protectedText = 'https://example.org/roll?q=hi\n@user #roll hi@example.com 555-1234 👋'
  for (const style of styles) {
    assert.equal(translator(style, 4)(protectedText), protectedText)
  }
})

test('Baseline rewrites entire phrases, including informal apostrophes and repeated spaces', () => {
  const max = translator(styles[0], 1)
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

test('each voice remixes complete messages and stays stable between renders', () => {
  for (const style of styles) {
    for (const source of ['Do you want me to pick you up?', 'Do you want to hang out tonight?', 'What are you doing tonight?', 'Text me when you get home.']) {
      const options = new Set(Array.from({ length: 8 }, (_, i) => translator(style, 4, i)(source)))
      assert.ok(options.size >= 4, style.name + ' ' + source)
      const render = translator(style, 4, 2)
      assert.equal(render(source), render(source))
    }
  }
})

test('sentence rewrite handles questions, refusals and timing', () => {
  const rewrite = translator(styles[0], 4)
  assert.equal(rewrite('What are you doing tonight? Do you want to hang out?'), 'Wtf u gettin into tn? U tryna kick it or u bullshittin?')
  assert.match(rewrite('I do not want to come over'), /don’t|ain’t|ion/)
  assert.match(rewrite('Can you come over at 5:30?'), /5:30/)
  assert.equal(rewrite('Text me when you get home'), 'Text my ass when u make it back 2 da crib')
})

test('rejects repeated AI candidates and changed placeholders', () => {
  const candidates = ['Hey call me later [[1]]', 'Hit my line [[1]]', 'HIT my line! [[1]]', 'Ring me [[2]]', 'Can you call [[1]]', 'Buzz me [[1]]']
  assert.deepEqual(alternatives('Call me later [[1]]', candidates, ['Buzz me [[1]]']), ['Hit my line [[1]]', 'Can you call [[1]]'])
})

test('library resolves four distinct choices for every frame and action in every voice', () => {
  for (const [name, bank] of Object.entries(banks)) {
    assert.ok(bank.actions.length >= 100)
    for (const [sources, choices] of [...bank.frames, ...bank.replies]) {
      assert.equal(new Set(choices).size, 4, name + sources[0])
      assert.ok(choices.every(Boolean))
    }
    for (const [starts] of bank.frames) for (const [actions] of bank.actions) {
      const source = starts[0] + ' ' + actions[0]
      const results = new Set([0,1,2,3].map(i => lookup(bank, source, i, 4)))
      assert.equal(results.size, 4, name + source)
      assert.ok(!results.has(undefined))
    }
    assert.ok(!examples(name, 'do you want to get food at PRIVATE_TOKEN', 4).includes('PRIVATE_TOKEN'))
  }
})

test('compound replies preserve time, refusal and opaque details', () => {
  const render = translator(styles[0], 4)
  const result = render("I'm broke, but I don't want to go home at 6:30.\n@Garrett")
  assert.match(result, /broke as fuck, but I ain’t tryna head back to the crib at 6:30\.\n@Garrett/)
  assert.equal(render('do u wanna get food'), render('do you want to grab a bite'))
  assert.equal(lookup(banks.Ghetto, 'I cannot go home with Nina', 0, 4), undefined)
})

test('AI retrieves contiguous examples without reversing intent or leaking unmatched details', () => {
  assert.deepEqual(JSON.parse(examples('Ghetto', 'I don’t want to go home until after the game', 4)), [
    ["i don't want to go home", "hell nah, I ain’t bout to head back to the crib"],
  ])
  assert.equal(examples('Fruity', 'The game is at my house', 3), '[]')
  assert.equal(JSON.parse(examples('Pro', 'Can u call me back at [[1]]?', 2))[0][0], 'can you call me back')
})

test('whole replies keep read receipts distinct from intent and preserve participation polarity', () => {
  const messages = ['you left me on read', "i'm not ignoring you", 'count me in', 'count me out']
  const authored = new Set<string>()
  for (const [name, bank] of Object.entries(banks)) {
    for (const source of messages) {
      const [aliases, outputs] = bank.replies.find(([keys]) => keys.includes(source))!
      for (const alias of aliases) {
        for (let level = 1; level <= 4; level++) {
          assert.equal(lookup(bank, alias, 0, level), outputs[level - 1])
          assert.deepEqual(JSON.parse(examples(name, alias, level)), [[source, outputs[level - 1]]])
        }
      }
      for (const value of outputs) {
        const key = value.toLowerCase().replace(/[^a-z0-9]/g, '')
        assert.ok(!authored.has(key), name + ' repeats ' + value)
        authored.add(key)
      }
    }
  }
  for (const style of styles) {
    const render = translator(style, 4)
    assert.equal(render('You read my message, but didn’t reply.'), render('You left me on read.'))
    assert.notEqual(render('Count me in'), render('Count me out'))
    assert.match(render("I'm not ignoring you.\n@Alex"), /\n@Alex$/)
  }
  assert.equal(translator(styles[0], 4)('Count me out!'), 'Hell nah, leave my ass out of it!')
  assert.equal(examples('Pro', 'Count me in seconds', 4), '[]')
  assert.equal(lookup(banks.Pro, "don't count me out", 0, 4), undefined)
})
