import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { defaultQuarryOutfits, quarryOutfitsSchema, quarryOverallLevel } from '../src/lib/quarry-outfits'
import { cleanChat, fixtureLine, identitySchema, restoreLine } from '../src/server/quarry-world'

const site = join(import.meta.dirname, '..', 'public', 'modules', 'quarry')

test('built-in outfit schemes are valid and start everyone in safety yellow with silver trim', () => {
  assert.equal(quarryOutfitsSchema.safeParse(defaultQuarryOutfits).success, true)
  const start = defaultQuarryOutfits.vests.filter(v => v.level === 0)
  assert.deepEqual(start.map(v => v.id), ['safety-yellow'])
  assert.deepEqual(defaultQuarryOutfits.trims.filter(t => t.level === 0).map(t => t.id), ['silver'])
})

test('schemes that lock to a missing trim or leave a vest without any trim are refused', () => {
  const locked = structuredClone(defaultQuarryOutfits)
  locked.vests[0].lockTrim = 'gold'
  assert.equal(quarryOutfitsSchema.safeParse(locked).success, false)
  const stranded = structuredClone(defaultQuarryOutfits)
  for (const t of stranded.trims) t.onlyWith = ['pit-boss']
  assert.equal(quarryOutfitsSchema.safeParse(stranded).success, false)
})

test('overall level is the average skill level times the multiplier', () => {
  assert.equal(quarryOverallLevel(Array(12).fill(10), 1.3), 13)
  assert.ok(Math.abs(quarryOverallLevel([39, ...Array(11).fill(1)], 1.3) - (50 / 12) * 1.3) < 1e-9)
})

test('a saved machine line becomes a restore line with its body, payload, material and dirt', () => {
  const body = Array.from({ length: 13 }, (_, i) => String(i + 0.5))
  const joints = ['0.1', '0.2', '0.3', '0.4', '0.5', '0.6', '-1']
  const line = ['M', '7', ...body, ...joints, '12.5', '3', '0.42', '1', '0.9', '0'].join(' ')
  assert.equal(restoreLine(line), ['T', '7', ...body, '12.5', '3', '0.42'].join(' '))
  assert.equal(restoreLine('M 7 1 2 3'), null)
})

test('every split data file stitches back to its recorded size and SHA-256, and no served file is over 25 MiB', () => {
  const manifest = JSON.parse(readFileSync(join(site, 'data', 'parts.json'), 'utf8')) as Record<string, { size: number; parts: number; sha256: string }>
  assert.ok(Object.keys(manifest).length > 0)
  for (const [name, entry] of Object.entries(manifest)) {
    const hash = createHash('sha256')
    let size = 0
    for (let n = 0; n < entry.parts; n++) {
      const part = join(site, 'data', `${name}.p${n}`)
      assert.ok(existsSync(part), `${name}.p${n} is missing`)
      const bytes = readFileSync(part)
      size += bytes.byteLength
      hash.update(bytes)
    }
    assert.equal(size, entry.size, `${name} size`)
    assert.equal(hash.digest('hex'), entry.sha256, `${name} checksum`)
    assert.equal(existsSync(join(site, 'data', name)), false, `${name} should only ship as parts`)
  }
  for (const file of ['index.html', 'boot.js', 'ui.js', 'net.js', 'quarry.js', 'quarry.wasm']) {
    assert.ok(statSync(join(site, file)).size < 25 * 1024 * 1024, file)
  }
})

test('shared world accepts signed-in accounts (uuid ids) and guests', () => {
  assert.ok(identitySchema.safeParse({ key: 'member:01df4ee3-02d4-49b5-8488-bbbd0ec7e246', name: 'digger', member: true }).success)
  assert.ok(identitySchema.safeParse({ key: 'member:42', name: 'digger', member: true }).success)
  assert.ok(identitySchema.safeParse({ key: 'guest:abcdefABCDEF1234', name: 'Guest-abcde', member: false }).success)
  assert.ok(!identitySchema.safeParse({ key: 'member:bad id', name: 'x', member: true }).success)
  assert.ok(!identitySchema.safeParse({ key: 'admin:1', name: 'x', member: true }).success)
})

test('chat lines are one trimmed line of at most 200 characters', () => {
  assert.equal(cleanChat('  hello\n\tthere  '), 'hello there')
  assert.equal(cleanChat('‮abc'), 'abc')
  assert.equal(cleanChat('   '), null)
  assert.equal(cleanChat('x'.repeat(500))?.length, 200)
})

test('the plant works the most valuable feed first at its rate and only as far as twelve hours back', async () => {
  const { advance, deliver, newLedger, output, rate, MAX_CATCH_UP_MIN } = await import('../src/lib/quarry-plant')
  const t0 = Date.UTC(2026, 0, 5)
  const l = newLedger(t0)
  deliver(l, 1, 10)   // dirt
  deliver(l, 7, 2)    // copper ore
  assert.equal(rate(l), 1.5)
  assert.equal(advance(l, t0 + 60_000), 1.5)
  assert.equal(l.raw[7], 0.5)
  assert.equal(l.products.raw_ore, 1.5)
  assert.equal(l.raw[1], 10)
  advance(l, t0 + 2 * 60_000)
  assert.equal(l.raw[7], 0)
  assert.equal(l.raw[1], 9)
  const idle = newLedger(t0)
  deliver(idle, 2, 1e6)
  assert.equal(advance(idle, t0 + 48 * 3_600_000), MAX_CATCH_UP_MIN * 1.5)
  assert.deepEqual(output(4, ['jaw', 'wash']), { product: 'washed_gravel', yield: 1 })
  assert.deepEqual(output(5, ['jaw', 'screen']), { product: 'lime_agg', yield: 1.25 })
})

test('selling banks the day price, upgrades need the level and the cash, and prices stay within 15 %', async () => {
  const { buy, deliver, newLedger, advance, sell, price, PRODUCTS } = await import('../src/lib/quarry-plant')
  const t0 = Date.UTC(2026, 3, 1)
  const l = newLedger(t0)
  deliver(l, 3, 3)
  advance(l, t0 + 2 * 60_000)
  const value = sell(l, t0 + 2 * 60_000)
  assert.ok(Math.abs(value - 3 * price('granite_agg', t0)) < 0.02)
  assert.equal(l.bank, value)
  assert.deepEqual(l.products, {})
  assert.match(buy(l, 'cone', 4) ?? '', /level 5/)
  assert.match(buy(l, 'cone', 5) ?? '', /costs/)
  l.bank = 3000
  assert.equal(buy(l, 'cone', 5), null)
  assert.equal(l.bank, 500)
  assert.match(buy(l, 'cone', 9) ?? '', /already/)
  for (let d = 0; d < 60; d++) {
    const p = price('copper_conc', t0 + d * 86_400_000)
    assert.ok(p >= PRODUCTS.copper_conc.price * 0.85 - 0.01 && p <= PRODUCTS.copper_conc.price * 1.15 + 0.01)
  }
})

test('stored ledgers are checked and a broken one starts over', async () => {
  const { newLedger, parseLedger } = await import('../src/lib/quarry-plant')
  const good = newLedger(5)
  good.bank = 12.5
  assert.equal(parseLedger(JSON.stringify(good), 9).bank, 12.5)
  assert.equal(parseLedger('{"v":1,"raw":[1]}', 9).at, 9)
  assert.equal(parseLedger('not json', 9).bank, 0)
})

test('company names and tags are cleaned and checked, and the longest-serving member takes over', async () => {
  const { companyNameSchema, companyTagSchema, nextOwner } = await import('../src/lib/quarry-company')
  assert.equal(companyNameSchema.parse('  Granite   Ridge  '), 'Granite Ridge')
  assert.equal(companyNameSchema.safeParse('<b>').success, false)
  assert.equal(companyTagSchema.parse('grx'), 'GRX')
  assert.equal(companyTagSchema.safeParse('TOOLONG').success, false)
  const members = [
    { key: 'a', company: 1, role: 'owner' as const, joinedAt: 1, contributed: 0 },
    { key: 'c', company: 1, role: 'member' as const, joinedAt: 9, contributed: 0 },
    { key: 'b', company: 1, role: 'member' as const, joinedAt: 4, contributed: 0 },
  ]
  assert.equal(nextOwner(members, 'a')?.key, 'b')
  assert.equal(nextOwner([members[0]], 'a'), null)
})

test('tunnel fixtures are arches or lamps inside the world, one per spot', () => {
  const arch = fixtureLine('U 0 12.345 -3.5 40 1.5708')
  assert.deepEqual(arch, { key: '25,-7,80', line: 'U 0 12.35 -3.50 40.00 1.571' })
  assert.equal(fixtureLine('U 1 12.4 -3.4 40.1 0')?.key, '25,-7,80')
  assert.equal(fixtureLine('U 2 0 0 0 0'), null)
  assert.equal(fixtureLine('U 1 300 0 0 0'), null)
  assert.equal(fixtureLine('U 1 0 0 0'), null)
  assert.equal(fixtureLine('U 1 0 abc 0 0'), null)
})
