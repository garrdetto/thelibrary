import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AI_LEARN, CHASE_LAPS, CHASE_MAX, CHASE_SHARE, CHASE_TOP, MARK_START, START_TOP, aiChaseLap, aiLearnLap, marksShare, newAiLearn, raceLearner } from '../next/sim/aiLearn'
import type { AiMarks } from '../next/sim/aiLearn'
import { adoptPractice, aiPractice } from '../next/sim/aiPractice'
import { createCar } from '../next/sim/car'
import { AI_LEVELS, TRACKS } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { beginRace, buildGrid, createWorld, tick } from '../next/sim/race'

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

test('practice finds a much quicker lap on the same car the drivers have, the same way every time', () => {
  const r = practised
  assert.ok(r.lap < r.lap0 * 0.93, `learned ${r.lap.toFixed(2)} s against ${r.lap0.toFixed(2)} s on the plan of the level`)
  assert.ok(r.gains >= 10, `${r.gains} changes kept`)
  assert.ok(r.found.bk > 1.2 && r.found.md > 1.08 && r.found.pk < 0.5, `brakes later, carries more speed, back to the throttle sooner (${JSON.stringify(r.found)})`)
  assert.ok(r.share > 0.15 && r.share <= START_TOP, `the hard level starts on part of it (${r.share.toFixed(2)})`)
  assert.ok(r.paceK >= 1 && r.paceK < 1.06, `with little or no pace trim (${r.paceK.toFixed(3)})`)
  const again = aiPractice(TRACKS.prison, 'next', 'hard', TARGET, { laps: 50 })
  while (!again.done) again.run(1000)
  assert.deepEqual(again.result(), r)
})

test('a level with no record laps to aim at starts on its own share; a target nobody can drive gets all of it and a trim', () => {
  const none = aiPractice(TRACKS.prison, 'next', 'easy', null, { laps: 12 })
  while (!none.done) none.run(1000)
  assert.equal(none.result().share, AI_LEARN.easy.share)
  assert.equal(none.result().paceK, 1)
  const far = aiPractice(TRACKS.prison, 'next', 'hard', 9.5, { laps: 12 })
  while (!far.done) far.run(1000)
  assert.equal(far.result().share, START_TOP)
  assert.ok(far.result().paceK > 1.02, `pace trim ${far.result().paceK.toFixed(3)}`)
})

function race(human: number | null, laps: number) {
  let clock = 1000
  const rand = rng(11), w = createWorld(TRACKS.prison, rand, () => clock, 'next')
  const grid = buildGrid(rand, [{ id: 'host', number: '7' }], Array.from({ length: 20 }, (_x, i) => String(i + 10)), { ai: 7, diff: 'hard' }, 11.666, w.cfg.maxCars)
  beginRace(w, grid, { attack: false, laps, mode: 'race', myId: 'host', host: true, make: (e, f) => createCar(e.id, { ...f, stockCar: true }) })
  const adopted = adoptPractice(w, practised), host = w.cars.get('host')!
  if (human == null) host.vis = false
  else {
    const A = AI_LEVELS.hard
    Object.assign(host, { skill: A.sk[0], aiDecel: A.dc, passD: A.pass, laneCD: A.lc, aggr: A.ag })
    host.learn = raceLearner(practised.found, human, 1, 0)
  }
  const ai = [...w.cars.values()].filter((c) => c.ai), start = ai.map((c) => c.learn?.share ?? -1)
  let n = 0
  while (w.race.ph !== 'done' && n++ < 120 * 60 * 6) {
    clock += 1 / 120
    tick(w, () => null, true)
    w.events.length = 0
  }
  return { w, ai, adopted, start, host }
}

test('the field races on what practice found, in the same car as the drivers, at the lap of its level', () => {
  const r = race(null, 8)
  assert.equal(r.adopted, 7)
  assert.equal(r.w.race.ph, 'done')
  for (const c of r.ai) {
    assert.ok(c.learn?.found, 'every AI car carries the practice')
    assert.equal(c.gripB0, 1, 'no extra grip')
    assert.equal(c.powB0, 1, 'no extra power')
  }
  assert.ok(Math.max(...r.start) - Math.min(...r.start) > 0.005 && Math.abs(r.start.reduce((a, b) => a + b, 0) / 7 - practised.share) < 0.06, 'each car a little off the share of its level, as its lap target is')
  assert.deepEqual(r.ai.map((c) => c.learn?.share), r.start, 'with no driver to race, nobody steps up')
  const best = Math.min(...r.ai.map((c) => c.bestLap ?? 99))
  assert.ok(best < TARGET * 1.01 && best > TARGET * 0.9, `quickest AI lap ${best.toFixed(2)} s around the ${TARGET.toFixed(2)} s of the level`)
})

test('a quicker driver makes the field step up within a few laps, never past the share it keeps for traffic', () => {
  const r = race(1, 16), shares = r.ai.map((c) => c.learn?.share ?? 0), mean = shares.reduce((a, b) => a + b, 0) / shares.length
  assert.ok(r.host.bestLap != null && r.host.bestLap < TARGET, `the driver laps ${r.host.bestLap?.toFixed(2)} s`)
  assert.ok(mean > practised.share + 0.08, `the field went from ${practised.share.toFixed(2)} to ${mean.toFixed(2)} of what it learned`)
  assert.ok(Math.max(...shares) <= CHASE_TOP + 1e-9)
})

test('stepping up: enough share to close the gap, then a little pace trim, and only on a lap that counts', () => {
  const found: AiMarks = { bk: 2, en: 1.2, md: 1.2, pk: 0.25, ex: 5 }, car = createCar('ai0', { ai: true, local: true }), apply = () => {}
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
  assert.ok(Math.abs(L.share - (0.35 + CHASE_SHARE[1])) < 1e-9, 'at most a fifth of what it learned at a time')
  laps(Array(12).fill(13), 11.7)
  assert.equal(L.share, CHASE_TOP)
  assert.ok((car.paceK || 1) > 1 && (car.paceK || 1) <= CHASE_MAX, 'then it leans on a little pace trim')
  laps(Array(60).fill(13), 11.7)
  assert.equal(car.paceK, CHASE_MAX)
  const easy = raceLearner(found, 0.2, 2, AI_LEARN.easy.chase)
  assert.deepEqual([12, 12, 12].map((t) => aiChaseLap(easy, car, t, 11.7, apply)), [false, false, false], 'an easy car is content three percent off the driver')
})
