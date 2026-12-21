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
  assert.match(buy(l, 'cone', 7) ?? '', /level 8/)
  assert.match(buy(l, 'cone', 8) ?? '', /costs/)
  l.bank = 3000
  assert.equal(buy(l, 'cone', 8), null)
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

test('owner settings: the defaults are valid, gaps fill from them, and bad values are refused', async () => {
  const { defaultQuarryTuning, normalizeQuarryTuning, tuningLines, xpForLevel, GATES } = await import('../src/lib/quarry-tuning')
  assert.equal(normalizeQuarryTuning(defaultQuarryTuning).success, true)
  const partial = normalizeQuarryTuning({ v: 1, xp: { global: 2 }, gates: { excavator: { skill: 'exc', level: 40 } } })
  assert.equal(partial.success, true)
  if (!partial.success) return
  assert.equal(partial.data.xp.global, 2)
  assert.equal(partial.data.xp.manual, defaultQuarryTuning.xp.manual)
  assert.deepEqual(partial.data.gates.excavator, { skill: 'exc', level: 40, needs: defaultQuarryTuning.gates.excavator.needs })
  assert.deepEqual(partial.data.gates.tunnel, defaultQuarryTuning.gates.tunnel)
  assert.equal(normalizeQuarryTuning({ gates: { excavator: { skill: 'exc', level: 120 } } }).success, false)
  assert.equal(normalizeQuarryTuning({ work: { barrow_cap: 99 } }).success, false)
  assert.equal(normalizeQuarryTuning({ tools: { shovel: { level: 5, speed: 1, hardness: 1 } } }).success, false)
  assert.equal(normalizeQuarryTuning({ ui: { colors: { accent: 'red' } } }).success, false)
  const lines = tuningLines(partial.data).split('\n')
  assert.ok(lines.includes('gate excavator exc 40 load 20 safety 15'))
  assert.ok(lines.includes('gate a_helper hand 4'))
  const chained = normalizeQuarryTuning({ gates: { drill_rig: { skill: 'hand', level: 50, needs: [{ skill: 'survey', level: 30 }] } } })
  assert.equal(chained.success, true)
  if (chained.success) assert.ok(tuningLines(chained.data).split('\n').includes('gate drill_rig hand 50 survey 30'))
  assert.equal(normalizeQuarryTuning({ gates: { drill_rig: { skill: 'hand', level: 50, needs: [{ skill: 'survey', level: 0 }] } } }).success, false)
  for (const g of GATES) if (g.id !== 'a_helper' && g.id !== '2nd_helper') {
    const v = defaultQuarryTuning.gates[g.id]
    const hand = v.skill === 'hand' ? v.level : v.needs.find(n => n.skill === 'hand')?.level ?? 0
    assert.ok(hand >= 10 || v.needs.length > 0, `${g.id} builds on Hand Digging or another skill`)
  }
  assert.ok(lines.includes('xp.global 2'))
  assert.equal(lines.filter(l => l.startsWith('gate ')).length, GATES.length)
  assert.ok(lines.every(l => /^[a-z_.]+( [-#a-z0-9_.]+)+$/.test(l)))
  assert.equal(xpForLevel(defaultQuarryTuning, 1), 0)
  assert.equal(xpForLevel(defaultQuarryTuning, 10), Math.floor(60 * 9 + 7 * Math.pow(9, 2.47)))
})

test('skill icons: the HD set is the default, settings saved before it existed get it, and the classic set can be chosen', async () => {
  const { defaultQuarryTuning, normalizeQuarryTuning, ICON_SETS } = await import('../src/lib/quarry-tuning')
  const { existsSync } = await import('node:fs')
  assert.equal(defaultQuarryTuning.ui.iconSet, 'hd')
  assert.equal(defaultQuarryTuning.ui.iconChoice, true)
  const old = normalizeQuarryTuning({ v: 1, ui: { colors: { accent: '#ff0000' }, panelAlpha: 0.6 } })
  assert.equal(old.success, true)
  if (old.success) { assert.equal(old.data.ui.iconSet, 'hd'); assert.equal(old.data.ui.panelAlpha, 0.6); assert.equal(old.data.ui.colors.accent, '#ff0000') }
  const classic = normalizeQuarryTuning({ ui: { iconSet: 'classic', iconChoice: false } })
  assert.equal(classic.success && classic.data.ui.iconSet, 'classic')
  assert.equal(normalizeQuarryTuning({ ui: { iconSet: 'neon' } }).success, false)
  for (const set of ICON_SETS) for (let i = 0; i < 13; i++) {
    assert.ok(existsSync(`public/modules/quarry/img/${set.file(i)}`), `${set.id} icon ${i}`)
    assert.ok(existsSync(`modules-src/quarry/web/img/${set.file(i)}`), `${set.id} icon ${i} (source)`)
  }
})

test('the plant follows the owner economy', async () => {
  const { advance, buy, deliver, newLedger, price, rate } = await import('../src/lib/quarry-plant')
  const { defaultQuarryTuning, economyOf } = await import('../src/lib/quarry-tuning')
  const t = structuredClone(defaultQuarryTuning)
  t.economy.baseRate = 3
  t.economy.drift = 0
  t.economy.prices.granite_agg = 100
  t.economy.units.cone = { cost: 10, level: 2 }
  const eco = economyOf(t)
  const t0 = Date.UTC(2026, 5, 1)
  const l = newLedger(t0)
  assert.equal(rate(l, eco), 3)
  assert.equal(price('granite_agg', t0, eco), 100)
  deliver(l, 3, 10)
  assert.equal(advance(l, t0 + 60_000, eco), 3)
  l.bank = 10
  assert.equal(buy(l, 'cone', 2, eco), null)
  assert.equal(rate(l, eco), 6)
})

test('quarry world keeps terrain bricks queued when a save fails, and accepts a batch that overdraws the rate budget', async () => {
  const { deflateRawSync } = await import('node:zlib')
  const { QuarryWorld } = await import('../src/server/quarry-world')
  const saved = new Map<number, number>()
  let failNext = false
  const statement = (sql: string, args: unknown[] = []) => ({
    sql, args,
    bind: (...a: unknown[]) => statement(sql, a),
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({}),
  })
  const DB = {
    prepare: (sql: string) => statement(sql),
    batch: async (list: Array<{ sql: string; args: unknown[] }>) => {
      if (failNext) { failNext = false; throw new Error('D1 unavailable') }
      for (const s of list) if (s.sql.startsWith('INSERT INTO quarry_bricks')) saved.set(s.args[0] as number, s.args[2] as number)
      return []
    },
  }
  const world = new QuarryWorld({ blockConcurrencyWhile: (f: () => Promise<void>) => f() } as never, { DB } as never)
  const w = world as unknown as {
    loaded: Promise<void>; dirtyBricks: Set<number>; bricks: Map<number, Uint8Array>; flushTimer: ReturnType<typeof setTimeout> | null
    flush(): Promise<void>; onBricks(player: unknown, packet: Uint8Array): Promise<void>
  }
  await w.loaded
  const record = new Uint8Array(1028)
  new DataView(record.buffer).setUint32(0, 4242, true)
  record[4] = 7
  const player = { key: 'u:1', tokens: 0.5, refilled: Date.now(), socket: { send() {} } }
  await w.onBricks(player, new Uint8Array(deflateRawSync(record)))
  assert.equal(w.bricks.get(4242)?.[0], 7, 'a batch is applied while any budget is left')
  assert.ok(w.dirtyBricks.has(4242))
  if (w.flushTimer) { clearTimeout(w.flushTimer); w.flushTimer = null }
  failNext = true
  await w.flush()
  assert.ok(w.dirtyBricks.has(4242), 'a failed save keeps the brick for the next flush')
  if (w.flushTimer) { clearTimeout(w.flushTimer); w.flushTimer = null }
  await w.flush()
  assert.ok(saved.has(4242), 'the retry saves it')
  assert.equal(w.dirtyBricks.size, 0)
})

test('quarry world stores, forwards and replays imprint tiles, and turns away malformed ones', async () => {
  const { deflateRawSync } = await import('node:zlib')
  const { QuarryWorld, imprintTiles } = await import('../src/server/quarry-world')
  const saved = new Map<number, number>()
  const statement = (sql: string, args: unknown[] = []) => ({
    sql, args,
    bind: (...a: unknown[]) => statement(sql, a),
    all: async () => ({ results: [] }),
    first: async () => null,
    run: async () => ({}),
  })
  const DB = {
    prepare: (sql: string) => statement(sql),
    batch: async (list: Array<{ sql: string; args: unknown[] }>) => {
      for (const s of list) if (s.sql.startsWith('INSERT INTO quarry_imprints')) saved.set(s.args[0] as number, (s.args[1] as ArrayBuffer).byteLength)
      return []
    },
  }
  const world = new QuarryWorld({ blockConcurrencyWhile: (f: () => Promise<void>) => f() } as never, { DB } as never)
  const w = world as unknown as {
    loaded: Promise<void>; imprints: Map<number, Uint8Array>; dirtyImprints: Set<number>; players: Map<string, unknown>
    flushTimer: ReturnType<typeof setTimeout> | null
    flush(): Promise<void>; onImprints(player: unknown, text: string): Promise<void>; sendImprints(player: unknown): Promise<void>
  }
  await w.loaded
  const tile = new Uint8Array(64 * 64 * 2)
  for (let i = 0; i < tile.length; i += 2) tile[i] = 128
  tile[200] = 90
  tile[201] = 140
  const packet = (idx: number, raw: Uint8Array) => {
    const z = new Uint8Array(deflateRawSync(raw))
    const out = new Uint8Array(8 + z.length)
    new DataView(out.buffer).setUint32(0, idx, true)
    new DataView(out.buffer).setUint32(4, z.length, true)
    out.set(z, 8)
    return Buffer.from(out).toString('base64')
  }
  const sent: Record<string, string[]> = { a: [], b: [] }
  const player = (key: string) => ({ key, imprints: 80, imprintsAt: Date.now(), socket: { send: (text: string) => sent[key].push(text) } })
  const a = player('a'), b = player('b')
  w.players.set('a', a)
  w.players.set('b', b)

  assert.equal(await imprintTiles(new Uint8Array(Buffer.from(packet(4096, tile), 'base64'))), null, 'a tile past the site is refused')
  assert.equal(await imprintTiles(new Uint8Array(Buffer.from(packet(3, tile.subarray(0, 100)), 'base64'))), null, 'a short tile is refused')

  await w.onImprints(a, packet(1234, tile))
  assert.ok(w.imprints.has(1234))
  assert.ok(w.dirtyImprints.has(1234))
  assert.equal(sent.a.length, 0, 'the sender does not get its own tiles back')
  assert.equal(JSON.parse(sent.b[0]).t, 'i', 'everyone else does')

  if (w.flushTimer) { clearTimeout(w.flushTimer); w.flushTimer = null }
  await w.flush()
  assert.ok(saved.has(1234), 'the tile is saved')

  sent.b.length = 0
  await w.sendImprints(b)
  const replay = await imprintTiles(new Uint8Array(Buffer.from(JSON.parse(sent.b[0]).d, 'base64')))
  assert.equal(replay?.[0]?.[0], 1234, 'a joining player gets the saved tiles')
})
