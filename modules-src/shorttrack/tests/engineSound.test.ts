import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { ICONIC_FIELD } from '../iconic-schemes.js'
import { AI_LEVELS, TRACKS } from '../next/sim/config'
import type { TrackId } from '../next/sim/config'
import { rng } from '../next/sim/math'
import { beginRace, buildGrid, createWorld, simCarFactory, tick } from '../next/sim/race'
import { ENGINE_LOOPS, ENGINE_LOOPS_FILE } from '../render-three/engine-loops.js'
import { ENGINE_IDLE_RPM, ENGINE_LAUNCH_RPM, ENGINE_LIMIT_RPM, ENGINE_TOP_RPM, engineGearing, engineRpm, loopWeights } from '../render-three/engine-sample.js'
import { BASELINES } from './physicsRun'

type Loop = { name: string; load: string; rpm: number; start: number; length: number }
const LOOPS = ENGINE_LOOPS as Loop[]
const FIELD = ICONIC_FIELD.map((f: { number: string }) => String(f.number ?? '').replace(/\D/g, '').slice(0, 3))

/** Length of an MPEG-1 Layer III file in seconds, from its frame headers. */
function mp3Seconds(buf: Buffer): number {
  const rates = [0, 32, 40, 48, 56, 64, 80, 96, 112, 128, 160, 192, 224, 256, 320], hz = [44100, 48000, 32000]
  let at = 0, samples = 0, rate = 0
  while (at + 4 <= buf.length) {
    const h = buf.readUInt32BE(at)
    if ((h & 0xfffe0000) >>> 0 !== 0xfffa0000) { at += 1; continue }
    const kbps = rates[(h >>> 12) & 15], sr = hz[(h >>> 10) & 3]
    if (!kbps || !sr) { at += 1; continue }
    rate = sr
    samples += 1152
    at += Math.floor((144000 * kbps) / sr) + ((h >>> 9) & 1)
  }
  return rate ? samples / rate : 0
}

test('engine loops: the table matches the recording file', () => {
  const seconds = mp3Seconds(readFileSync(join(process.cwd(), 'public/modules', ENGINE_LOOPS_FILE as string)))
  assert.ok(seconds > 10, `${seconds} s of audio`)
  let end = 0
  for (const loop of LOOPS) {
    assert.ok(loop.load === 'on' || loop.load === 'off', loop.name)
    assert.ok(loop.length > 1.2, `${loop.name} is ${loop.length} s`)
    assert.ok(loop.start >= (end ? end + 0.3 : 0.15), `${loop.name} keeps its margins`)
    assert.ok(loop.rpm > 4000 && loop.rpm < 7500, `${loop.name} at ${loop.rpm} rpm`)
    end = loop.start + loop.length
  }
  assert.ok(end + 0.15 <= seconds, `the last loop ends at ${end} s of ${seconds} s`)
  for (const load of ['on', 'off']) {
    const rpms = LOOPS.filter((l) => l.load === load).map((l) => l.rpm)
    assert.ok(rpms.length >= 2, `${load} loops`)
    for (let i = 1; i < rpms.length; i++) assert.ok(rpms[i] / rpms[i - 1] > 1.05 && rpms[i] / rpms[i - 1] < 1.25, `${load} loops ${rpms[i - 1]} and ${rpms[i]} rpm`)
  }
})

test('engine loops: neighbours share an engine speed at equal power', () => {
  const rpms = LOOPS.filter((l) => l.load === 'on').map((l) => l.rpm).sort((a, b) => a - b)
  for (let rpm = 1500; rpm <= 9000; rpm += 37) {
    const w = loopWeights(rpms, rpm) as number[]
    assert.ok(Math.abs(w.reduce((a, b) => a + b * b, 0) - 1) < 1e-9, `power at ${rpm} rpm`)
    assert.ok(w.filter((x) => x > 0).length <= 2, `loops playing at ${rpm} rpm`)
    w.forEach((x, i) => { if (x > 0) assert.ok(rpm / rpms[i] > 0.3 && rpm / rpms[i] < 1.4, `${rpms[i]} rpm loop played at ${rpm} rpm`) })
  }
  rpms.forEach((rpm, i) => assert.equal((loopWeights(rpms, rpm) as number[])[i], 1))
  assert.deepEqual(loopWeights(rpms, 1000), rpms.map((_, i) => (i === 0 ? 1 : 0)))
  assert.deepEqual(loopWeights(rpms, 9000), rpms.map((_, i) => (i === rpms.length - 1 ? 1 : 0)))
  const mid = Math.sqrt(rpms[0] * rpms[1]), w = loopWeights(rpms, mid) as number[]
  assert.ok(Math.abs(w[0] - w[1]) < 1e-9, 'halfway between two loops both play alike')
})

test('engine speed: idle, launch revs and the limiter', () => {
  assert.equal(engineRpm(150, 0, 0), ENGINE_IDLE_RPM)
  assert.equal(engineRpm(150, 0, 1), ENGINE_LAUNCH_RPM)
  assert.equal(engineRpm(150, -40, 0), 6000)
  assert.equal(engineRpm(150, 40, 1), 6000)
  assert.equal(engineRpm(150, 90, 1), ENGINE_LIMIT_RPM)
})

for (const track of ['prison', 'dirt', 'parkoval'] as TrackId[]) {
  test(`engine speed: the gear suits ${TRACKS[track].name}`, () => {
    let clock = 1000
    const rand = rng(7)
    const w = createWorld(TRACKS[track], rand, () => clock, 'next')
    const base = BASELINES[track] ?? 14
    beginRace(w, buildGrid(rand, [{ id: 'host', number: '7' }], FIELD, { ai: 5, diff: 'hard' }, base, w.cfg.maxCars),
      { attack: false, laps: 5, mode: 'race', myId: 'host', host: true, make: simCarFactory(() => false) })
    const A = AI_LEVELS.hard, host = w.cars.get('host')!
    Object.assign(host, { isPlayer: false, ai: true, skill: A.sk[0] + A.sk[1] / 2, aiDecel: A.dc, passD: A.pass, gripB: A.gb, powB: A.pb, gripB0: A.gb, powB0: A.pb, laneCD: A.lc, aggr: A.ag, lapTgt: base * A.pace })
    const gearing = engineGearing(w.cfg) as number
    let lo = Infinity, hi = 0
    for (let n = 0; w.race.ph !== 'done' && n < 120 * 150; n++) {
      clock += 1 / 120
      tick(w, () => null, true)
      w.events.length = 0
      if (host.cross >= 3 && w.race.ph === 'green') {
        const rpm = engineRpm(gearing, host.vf, host.thr) as number
        lo = Math.min(lo, rpm)
        hi = Math.max(hi, rpm)
      }
    }
    assert.ok(hi > ENGINE_TOP_RPM - 800 && hi < ENGINE_LIMIT_RPM, `${Math.round(hi)} rpm at the end of the straight`)
    assert.ok(lo > 3300 && lo < 5200, `${Math.round(lo)} rpm in the turns`)
  })
}
