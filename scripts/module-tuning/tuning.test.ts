import assert from 'node:assert/strict'
import test from 'node:test'
import { ACCESS_FIELDS, TUNED_MODULES, accessOf, applyTuning, changedTuning, clampTier, defaultTuning, graphicsBoundsOf, isClosedToPlayers, sanitizeTuning, tuningSpec, type ModuleTuningSpec, type TuningValues } from '../../engine/tuning/spec'
import { config as demoderby } from '../../modules-src/demoderby/config'
import { config as fairway } from '../../modules-src/fairway/config'
import { tuning as fairwayTuning } from '../../modules-src/fairway/tuning'
import { config as darts } from '../../modules-src/darts/config'
import { CPU_STEADINESS } from '../../modules-src/darts/shared/Cpu'
import { config as hood } from '../../modules-src/hood/config'
import { REEL_TUNING, SWAY_TUNING } from '../../modules-src/rackreel/systems/SkillCheckManager'
import { ATV_TUNING, BOAT_TUNING } from '../../modules-src/rackreel/systems/VehicleController'
import { DEFAULT_GRAPHICS } from '../../modules-src/rackreel/ui/PauseMenu'
import { START, allowedQuality, offeredQualities } from '../../modules-src/shorttrack/start-settings'

const roots: Record<string, Record<string, unknown>> = {
  demoderby: { config: demoderby },
  fairway: { config: fairway, tuning: fairwayTuning },
  darts: { config: darts, cpu: CPU_STEADINESS },
  hood: { config: hood },
  rackreel: { atv: ATV_TUNING, boat: BOAT_TUNING, reel: REEL_TUNING, sway: SWAY_TUNING, graphics: DEFAULT_GRAPHICS },
  quarry: {},
  shorttrack: { start: START },
}

const ENGINE_MODULES = ['darts', 'demoderby', 'fairway', 'hood']

function offDefault(spec: ModuleTuningSpec): TuningValues {
  const values: TuningValues = {}
  for (const field of spec.fields) {
    if (field.kind === 'number') values[field.key] = field.default === field.max ? field.min : field.max
    else if (field.kind === 'choice') values[field.key] = field.options.find(option => option.value !== field.default && option.set !== undefined)?.value ?? field.default
    else if (field.kind === 'toggle') values[field.key] = !field.default
    else values[field.key] = 'Closed for a moment.'
  }
  return values
}

function clone<T>(value: T): T {
  if (Array.isArray(value)) return value.map(clone) as T
  if (value && typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, clone(item)])) as T
  return value
}

function snapshot(value: unknown): unknown {
  return JSON.parse(JSON.stringify(value))
}

test('every tuned module has a spec with the access fields, and the engine modules the engine fields', () => {
  assert.deepEqual([...TUNED_MODULES].sort(), ['darts', 'demoderby', 'fairway', 'hood', 'quarry', 'rackreel', 'shorttrack'])
  for (const id of TUNED_MODULES) {
    const spec = tuningSpec(id)
    assert.equal(spec.engine, ENGINE_MODULES.includes(id), id)
    const keys = spec.fields.map(field => field.key)
    assert.equal(new Set(keys).size, keys.length, `${id} has duplicate keys`)
    for (const field of ACCESS_FIELDS) assert.ok(keys.includes(field.key))
    assert.ok(keys.includes('graphics.default') || id === 'rackreel', id)
    if (!spec.engine) assert.equal(keys.includes('display.exposure'), false, id)
  }
})

test('modules without tuning only get the access fields', () => {
  const spec = tuningSpec('arena')
  assert.equal(spec.engine, false)
  assert.deepEqual(spec.fields.map(field => field.key), ACCESS_FIELDS.map(field => field.key))
})

test('every field default matches the value the module is built with', () => {
  for (const id of TUNED_MODULES) {
    const spec = tuningSpec(id)
    const before = snapshot(roots[id])
    const report = applyTuning(spec, defaultTuning(spec), roots[id])
    assert.equal(report.applied, 0)
    assert.deepEqual(snapshot(roots[id]), before, `${id} changed with defaults`)
    for (const field of spec.fields) {
      if (field.kind !== 'number' || field.op !== 'set') continue
      for (const path of field.targets) {
        const parts = path.split('.')
        let node: unknown = roots[id][parts[0]]
        for (const part of parts.slice(1)) node = (node as Record<string, unknown>)[part]
        assert.equal(node, field.default, `${id} ${field.key} default ${field.default} but ${path} is ${String(node)}`)
      }
    }
  }
})

test('every target path exists and takes a changed value', () => {
  for (const id of TUNED_MODULES) {
    const spec = tuningSpec(id)
    const fresh = clone(roots[id])
    const values = sanitizeTuning(spec, offDefault(spec))
    const report = applyTuning(spec, values, fresh)
    assert.deepEqual(report.missing, [], `${id} has targets that do not exist`)
    if (id !== 'quarry') assert.ok(report.applied > 0, id)
  }
})

test('scaling multiplies the built value once, even through shared objects', () => {
  const spec = tuningSpec('demoderby')
  const fresh = clone(roots.demoderby) as { config: typeof demoderby }
  const power = fresh.config.vehicle.engineForce
  const shared = { a: { pixelRatioCap: 2 } }
  const tiers = { low: shared.a, medium: shared.a, high: shared.a, ultra: shared.a }
  ;(fresh.config.engine as { quality: { tiers: unknown } }).quality.tiers = tiers
  applyTuning(spec, sanitizeTuning(spec, { 'physics.power': 2, 'graphics.resolution': 0.5 }), fresh)
  assert.equal(fresh.config.vehicle.engineForce, power * 2)
  assert.equal(shared.a.pixelRatioCap, 1)
})

test('integer scaled targets stay whole numbers', () => {
  const spec = tuningSpec('demoderby')
  const fresh = clone(roots.demoderby) as { config: typeof demoderby }
  applyTuning(spec, sanitizeTuning(spec, { 'effects.particles': 0.33 }), fresh)
  assert.ok(Number.isInteger(fresh.config.dust.count))
  assert.equal(fresh.config.dust.count, Math.round(900 * 0.33))
})

test('caps only lower values and toggles only switch features off', () => {
  const spec = tuningSpec('demoderby')
  const fresh = clone(roots.demoderby) as { config: typeof demoderby }
  applyTuning(spec, sanitizeTuning(spec, { 'graphics.shadowCap': '2048', 'graphics.shadows': false }), fresh)
  const tiers = fresh.config.engine.quality.tiers
  assert.equal(tiers.low.shadowMapSize, 1024)
  assert.equal(tiers.ultra.shadowMapSize, 2048)
  assert.equal(tiers.medium.shadows, false)
  const again = clone(roots.demoderby) as { config: typeof demoderby }
  applyTuning(spec, sanitizeTuning(spec, { 'graphics.shadows': true }), again)
  assert.equal(again.config.engine.quality.tiers.low.shadows, true)
})

test('sanitizing clamps numbers, drops unknown keys and orders ranges', () => {
  const spec = tuningSpec('demoderby')
  const values = sanitizeTuning(spec, { 'physics.power': 99, nonsense: 4, 'graphics.min': 'ultra', 'graphics.max': 'medium', 'graphics.default': 'low', 'rules.minOpponents': 8, 'rules.maxOpponents': 2, 'rules.defaultOpponents': 9, 'access.message': '<b>Back soon</b>' })
  assert.equal(values['physics.power'], 2.5)
  assert.equal('nonsense' in values, false)
  assert.equal(values['graphics.min'], 'medium')
  assert.equal(values['graphics.max'], 'ultra')
  assert.equal(values['graphics.default'], 'medium')
  assert.equal(values['rules.minOpponents'], 2)
  assert.equal(values['rules.maxOpponents'], 8)
  assert.equal(values['rules.defaultOpponents'], 8)
  assert.equal(values['access.message'], 'bBack soon/b')
  assert.deepEqual(changedTuning(spec, defaultTuning(spec)), {})
  assert.deepEqual(Object.keys(changedTuning(spec, { 'physics.power': 1.5 })), ['physics.power'])
})

test('access and graphics bounds read from the values', () => {
  const spec = tuningSpec('fairway')
  const closed = accessOf(sanitizeTuning(spec, { 'access.enabled': false }))
  assert.equal(isClosedToPlayers(closed), true)
  assert.equal(isClosedToPlayers(accessOf(sanitizeTuning(spec, {}))), false)
  assert.equal(isClosedToPlayers(accessOf(sanitizeTuning(spec, { 'access.adminOnly': true }))), true)
  const bounds = graphicsBoundsOf(sanitizeTuning(spec, { 'graphics.min': 'medium', 'graphics.max': 'high', 'graphics.locked': true }))
  assert.deepEqual(bounds, { min: 'medium', max: 'high', locked: true, start: 'medium' })
  assert.equal(clampTier('ultra', bounds), 'high')
  assert.equal(clampTier('low', bounds), 'medium')
})

test('the starting tier is written into the quality config', () => {
  for (const id of ENGINE_MODULES) {
    const spec = tuningSpec(id)
    const fresh = clone(roots[id]) as { config: { engine: { quality: { requested: string } } } }
    applyTuning(spec, sanitizeTuning(spec, { 'graphics.default': 'high' }), fresh)
    assert.equal(fresh.config.engine.quality.requested, 'high', id)
  }
})

test('darts computer spread retunes the shared table', () => {
  const spec = tuningSpec('darts')
  const cpu = { ...CPU_STEADINESS }
  applyTuning(spec, sanitizeTuning(spec, { 'difficulty.pro': 0.2 }), { config: clone(darts), cpu })
  assert.equal(cpu.pro, 0.2)
  assert.equal(cpu.pub, CPU_STEADINESS.pub)
})

test('short track start settings follow the tuning and hold the quality to what is offered', () => {
  const spec = tuningSpec('shorttrack')
  const start = clone(START)
  applyTuning(spec, sanitizeTuning(spec, { 'rules.laps': '10', 'rules.ai': 5, 'difficulty.ai': 'hard', 'rules.night': true, 'camera.default': 'hood', 'graphics.max': 'med', 'graphics.default': 'high' }), { start })
  assert.deepEqual({ laps: start.laps, ai: start.ai, diff: start.diff, night: start.night, cam: start.cam, maxQuality: start.maxQuality, quality: start.quality }, { laps: 10, ai: 5, diff: 'hard', night: true, cam: 'hood', maxQuality: 'med', quality: 'med' })
  const saved = { ...START }
  try {
    Object.assign(START, { maxQuality: 'med', quality: 'low', lockQuality: false })
    assert.deepEqual(offeredQualities(), ['low', 'med'])
    assert.equal(allowedQuality('high'), 'med')
    assert.equal(allowedQuality('low'), 'low')
    Object.assign(START, { lockQuality: true })
    assert.deepEqual(offeredQualities(), ['low'])
    assert.equal(allowedQuality('med'), 'low')
  } finally {
    Object.assign(START, saved)
  }
})

test('rack and reel tuning reaches the vehicle, reel and sway tables', () => {
  const spec = tuningSpec('rackreel')
  const fresh = clone(roots.rackreel) as { atv: typeof ATV_TUNING; reel: typeof REEL_TUNING; sway: typeof SWAY_TUNING; graphics: typeof DEFAULT_GRAPHICS }
  applyTuning(spec, sanitizeTuning(spec, { 'physics.utvSpeed': 1.5, 'difficulty.lineWear': 0, 'difficulty.throwHook': 40, 'graphics.shadows': true }), fresh)
  assert.equal(fresh.atv.maxForward, ATV_TUNING.maxForward * 1.5)
  assert.equal(fresh.reel.strainFrictionPerPoint, 0)
  assert.equal(fresh.reel.idleLimit, 40)
  assert.equal(fresh.graphics.shadows, true)
})
