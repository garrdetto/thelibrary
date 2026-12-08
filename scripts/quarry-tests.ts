import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { existsSync, readFileSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { defaultQuarryOutfits, quarryOutfitsSchema, quarryOverallLevel } from '../src/lib/quarry-outfits'
import { cleanChat, identitySchema, restoreLine } from '../src/server/quarry-world'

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
