import assert from 'node:assert/strict'
import { test } from 'node:test'
import { aiConsts, aiPaceApply, NEXT_SHIFT, NEXT_SIDE } from '../next/sim/ai'
import { AI_LEARN, CHASE_LAPS, CHASE_MAX, CHASE_SHARE, MARK_MAX, MARK_MIN, MARK_START, aiChaseLap, aiLearnLap, marksShare, newAiLearn, raceLearner } from '../next/sim/aiLearn'
import type { AiMarks } from '../next/sim/aiLearn'
import { adoptPractice, aiPractice } from '../next/sim/aiPractice'
import { createCar } from '../next/sim/car'
import { AI_LEVELS, TRACKS } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { NEXT_PACE_LAP, beginRace, buildGrid, createWorld, formV, tick } from '../next/sim/race'

const TARGET = 11.666 * AI_LEVELS.hard.pace
const practised = (() => {
  const p = aiPractice(TRACKS.prison, 'next', 'hard', TARGET, { laps: 50 })
  while (!p.done) p.run(1000)
  return p.result()
})()

test('a practice lap keeps a change that was quicker and takes back one that was not', () => {
  const L = newAiLearn()
  aiLearnLap(L, null)
  assert.equal(L.trial, null, 'nothing is tried before the car has a lap time')
  aiLearnLap(L, 12)
  assert.equal(L.best, 12)
  assert.deepEqual(L.trial, { key: 'bk', prev: 1 }, 'the first push: braking later')
  assert.ok(L.m.bk > 1)
  const later = L.m.bk
  aiLearnLap(L, 11.9)
  assert.equal(L.m.bk, later, 'a quicker lap keeps it')
  assert.equal(L.best, 11.9)
  assert.equal(L.gains, 1)
  assert.deepEqual(L.trial, { key: 'en', prev: 1 }, 'and the next mark is tried straight away')
  aiLearnLap(L, 12.2)
  assert.equal(L.m.en, 1, 'a slower lap takes it back')
  assert.equal(L.trial, null)
  assert.equal(L.timing, true, 'and the next lap only times the car again')
  aiLearnLap(L, 11.95)
  assert.equal(L.best, 11.95, 'the timing lap is the new measure')
  assert.equal(L.trial?.key, 'md')
  L.dirty = true
  aiLearnLap(L, 11.5)
  assert.equal(L.m.md, 1, 'a lap with a hit in it proves nothing: the change is taken back')
  assert.equal(L.best, 11.95)
  assert.equal(L.miss.md, 0, 'and not held against that mark')
})

test('practice learns a tidy lap: no quicker by sliding or running wide, the same way every time', () => {
  const r = practised
  assert.ok(r.gains >= 5, `${r.gains} changes kept`)
  for (const k of ['bk', 'en', 'md', 'pk', 'ex'] as const) assert.ok(r.found[k] >= MARK_MIN[k] && r.found[k] <= MARK_MAX[k], `${k} ${r.found[k]} inside its range`)
  assert.ok(r.found.bk <= 1.3, `it does not learn to dive in on the brakes (${r.found.bk.toFixed(2)})`)
  assert.ok(r.found.pk < MARK_START.pk, `it goes back to the throttle sooner (${r.found.pk.toFixed(2)})`)
  assert.ok(r.lap < r.lap0 + 0.5, `the tidy lap costs little or nothing (${r.lap.toFixed(2)} s against ${r.lap0.toFixed(2)} s on the plan of the level, which slides)`)
  assert.equal(r.share, 1, 'the hard level races on all of it')
  assert.ok(r.paceK > 1 && r.paceK <= CHASE_MAX, `and a pace trim makes up the rest of its lap target (${r.paceK.toFixed(3)})`)
  const again = aiPractice(TRACKS.prison, 'next', 'hard', TARGET, { laps: 50 })
  while (!again.done) again.run(1000)
  assert.deepEqual(again.result(), r)
})

test('a level with no record laps to aim at starts on its own share and no trim', () => {
  const none = aiPractice(TRACKS.prison, 'next', 'easy', null, { laps: 12 })
  while (!none.done) none.run(1000)
  assert.equal(none.result().share, AI_LEARN.easy.share)
  assert.equal(none.result().paceK, 1)
  assert.equal(none.result().target, null)
})

function race(human: boolean, laps: number) {
  let clock = 1000
  const rand = rng(11), w = createWorld(TRACKS.prison, rand, () => clock, 'next')
  const grid = buildGrid(rand, [{ id: 'host', number: '7' }], Array.from({ length: 20 }, (_x, i) => String(i + 10)), { ai: 7, diff: 'hard' }, 11.666, w.cfg.maxCars)
  beginRace(w, grid, { attack: false, laps, mode: 'race', myId: 'host', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: true }) })
  const adopted = adoptPractice(w, practised), host = w.cars.get('host')!
  if (!human) host.vis = false
  else {
    const A = AI_LEVELS.hard
    Object.assign(host, { skill: A.sk[0], aiDecel: A.dc, passD: A.pass, laneCD: A.lc, aggr: A.ag, gripB0: A.gb, powB0: A.pb, paceK: CHASE_MAX })
    aiPaceApply(host)
    host.learn = raceLearner(practised.found, 1, 1, 0)
  }
  const ai = [...w.cars.values()].filter((c) => c.ai), start = ai.map((c) => ({ share: c.learn?.share ?? -1, k: c.paceK }))
  let n = 0
  while (w.race.ph !== 'done' && n++ < 120 * 60 * 6) {
    clock += 1 / 120
    tick(w, () => null, true)
    w.events.length = 0
  }
  return { w, ai, adopted, start, host }
}

test('the field races on what practice found, at the lap of its level, and stays there with no driver to race', () => {
  const r = race(false, 8)
  assert.equal(r.adopted, 7)
  assert.equal(r.w.race.ph, 'done')
  for (const c of r.ai) assert.ok(c.learn?.found, 'every AI car carries the practice')
  assert.ok(r.start.every((s) => s.share >= 0 && s.share <= 1 && s.k === practised.paceK))
  assert.ok(Math.max(...r.start.map((s) => s.share)) - Math.min(...r.start.map((s) => s.share)) > 0.005, 'each car a little off the share of its level, as its lap target is')
  assert.deepEqual(r.ai.map((c) => ({ share: c.learn?.share, k: c.paceK })), r.start, 'nobody steps up')
  const best = Math.min(...r.ai.map((c) => c.bestLap ?? 99))
  assert.ok(best < TARGET * 1.01 && best > TARGET * 0.9, `quickest AI lap ${best.toFixed(2)} s around the ${TARGET.toFixed(2)} s of the level`)
})

test('a quicker driver makes the field step up', () => {
  const r = race(true, 16), steps = r.ai.reduce((n, c) => n + (c.learn?.gains ?? 0), 0)
  assert.ok(r.host.bestLap != null && r.host.bestLap < TARGET, `the driver laps ${r.host.bestLap?.toFixed(2)} s`)
  assert.ok(steps >= 3, `${steps} steps up across the field`)
  assert.ok(r.ai.every((c) => (c.learn?.share ?? 0) <= 1 && (c.paceK || 1) <= CHASE_MAX + 1e-9))
  assert.ok(r.ai.some((c, i) => (c.learn?.share ?? 0) > r.start[i].share || (c.paceK || 1) > r.start[i].k))
})

test('stepping up: enough share to close the gap, then a little pace trim, and only on laps that count', () => {
  const found: AiMarks = { bk: 0.8, en: 1.1, md: 1.02, pk: 0.3, ex: 2.5 }, car = createCar('ai0', { ai: true, local: true }), apply = () => {}
  const L = raceLearner(found, 0.3, 2, 1)
  assert.deepEqual(L.m, marksShare(found, 0.3))
  assert.deepEqual(marksShare(found, 0), MARK_START)
  const laps = (times: number[], quickest: number) => times.map((t) => aiChaseLap(L, car, t, quickest, apply))
  assert.deepEqual(laps([12, 12, 12], Infinity), [false, false, false], 'no driver has a lap yet')
  L.own = Infinity
  L.seen = 0
  assert.equal(CHASE_LAPS, 3)
  assert.deepEqual(laps([12.4, 11.8, 12.1], 11.7), [false, false, true], 'it judges itself on the best of three laps: a tenth slower than the driver')
  assert.ok(Math.abs(L.share - (0.3 + 0.1 / 2)) < 1e-9, 'takes the share a tenth is worth')
  assert.deepEqual(L.m, marksShare(found, L.share))
  assert.deepEqual(laps([11.9, 11.71, 12], 11.7), [false, false, false], 'close enough: it stays')
  L.own = Infinity
  L.seen = 0
  L.dirty = true
  assert.deepEqual(laps([11, 13, 13], 11.7), [false, false, false], 'a lap with a hit or a caution in it does not count')
  assert.equal(aiChaseLap(L, car, 13, 11.7, apply), true)
  assert.ok(Math.abs(L.share - (0.35 + CHASE_SHARE[1])) < 1e-9, 'at most a quarter of what it learned at a time')
  laps(Array(12).fill(13), 11.7)
  assert.equal(L.share, 1)
  assert.ok((car.paceK || 1) > 1 && (car.paceK || 1) <= CHASE_MAX, 'then it leans on a little pace trim')
  laps(Array(60).fill(13), 11.7)
  assert.equal(car.paceK, CHASE_MAX)
  const easy = raceLearner(found, 0.2, 2, AI_LEARN.easy.chase)
  assert.deepEqual([12, 12, 12].map((t) => aiChaseLap(easy, car, t, 11.7, apply)), [false, false, false], 'an easy car is content three percent off the driver')
})

test('on asphalt the cars race tight and move across the track smoothly; the pace lap is a quarter quicker', () => {
  const next = createWorld(TRACKS.prison, rng(1), () => 0, 'next'), classic = createWorld(TRACKS.prison, rng(1), () => 0, 'classic')
  const a = aiConsts(next), b = aiConsts(classic)
  assert.equal(a.AI_SHIFT, NEXT_SHIFT)
  assert.ok(a.AI_SHIFT < b.AI_SHIFT * 0.7, 'lane changes are slower')
  assert.equal(a.SIDE_SHIFT, NEXT_SIDE.shift)
  assert.ok(a.SIDE_SHIFT < b.SIDE_SHIFT * 0.5, 'and a car alongside is answered with a drift across, not a swerve')
  assert.ok(Math.abs(a.SIDE_TIGHT - (a.AI_TOUCH + NEXT_SIDE.tight)) < 1e-9 && a.SIDE_TIGHT < b.SIDE_TIGHT - 0.4, 'side by side they run about a foot apart before either moves')
  assert.ok(a.SIDE_ROOM < b.SIDE_ROOM * 0.5, 'and giving room is a little, not a lane')
  assert.equal(NEXT_PACE_LAP, 1.25)
  assert.ok(formV(next) > formV(classic) * 1.05 && formV(next) <= next.cfg.aiPaceSpeed * NEXT_PACE_LAP + 1e-9, `the field comes to the green at ${formV(next).toFixed(1)} m/s against ${formV(classic).toFixed(1)} m/s`)
})
