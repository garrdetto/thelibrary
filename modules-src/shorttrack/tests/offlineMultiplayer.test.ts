import { strict as assert } from 'node:assert'
import { test } from 'node:test'
import { decodePayload, encodePayload, endpointName, isNativeApp, ownCarSync, packCar, parseEndpointName, unpackCar } from '../offline-multiplayer.js'

test('offline multiplayer stays off outside the Android app', () => {
  assert.equal(isNativeApp(), false)
})

test('payloads survive the base64 trip, names included', () => {
  const msg = { t: 'chat', n: 'Zoë 🏁', m: 'x'.repeat(70000) }
  assert.deepEqual(decodePayload(encodePayload(msg)), msg)
  assert.equal(decodePayload('not base64 json'), null)
})

test('the advertised name carries the track and the driver', () => {
  const name = endpointName('dells', 'Big~Al')
  assert.deepEqual(parseEndpointName(name), { track: 'dells', driver: 'BigAl' })
  assert.equal(parseEndpointName('someone else'), null)
})

test('a car packet holds position, angle, speed, lap and checkpoint', () => {
  const car = { id: 'ai3', x: 12.3456, z: -40.111, h: 1.23456, vx: 3, vz: 4, cross: 4, sp: 210.555, steer: -0.5, thr: 1, brk: 0, vis: true, fin: false, dmg: { f: 10.4, r: 0, l: 55.6, rt: 1 }, bestLap: 17.2, lastLap: 17.9 }
  const a = packCar(car, 9, 33)
  assert.deepEqual(a.slice(0, 7), ['ai3', 12.35, -40.11, 1.235, 5, 4, 210.56])
  const s = unpackCar(JSON.parse(JSON.stringify(a)))
  assert.ok(s)
  assert.equal(s.i, 'ai3')
  assert.equal(s.c, 4)
  assert.equal(s.th, 1)
  assert.equal(s.b, 0)
  assert.equal(s.v, 1)
  assert.equal(s.f, 0)
  assert.deepEqual(s.dm, [10, 0, 56, 1])
  assert.equal(s.q, 9)
  assert.equal(s.qa, 33)
  assert.equal(unpackCar(['short']), null)
})

/** A guest car driving straight at 30 m/s; the host's copy runs the same path `lag` ms behind and `off` metres to the side. */
function drive(lag: number, off: number, frames = 240) {
  const sync = ownCarSync(), me = { x: 0, z: 0, h: 0, vx: 0, vz: 30, cross: 2, fin: false, bestLap: null, lastLap: null, dmg: { f: 0, r: 0, l: 0, rt: 0 } }
  const dt = 1 / 60
  let t = 1000, seq = 0
  const sentAt = new Map<number, number>()
  for (let i = 0; i < frames; i++) {
    t += dt * 1000
    me.z += me.vz * dt
    sync.frame(me, dt, t)
    if (i % 2 === 0) { seq++; sync.sent(seq, t); sentAt.set(seq, t) }
    if (i % 2 === 1 && seq > 3) {
      const q = seq - 2, applied = sentAt.get(q)! + lag, qa = t - applied
      const hostZ = ((sentAt.get(q)! + qa - 1000) / 1000) * 30
      sync.host(me, { i: 'x', x: off, z: hostZ, h: 0, vx: 0, vz: 30, c: 2, f: 0, dm: [0, 0, 0, 0], bl: null, ll: null, q, qa, sp: 0, st: 0, th: 1, b: 0, v: 1, sl: 0, speed: 30 } as never, t)
    }
  }
  return me
}

test('a guest whose car matches the host is left where it drives', () => {
  const me = drive(40, 0)
  assert.ok(Math.abs(me.x) < 1e-6)
  assert.ok(Math.abs(me.z - 30 * 4) < 0.6, `z ${me.z}`)
})

test('a guest off the host line is eased onto it, not snapped', () => {
  const me = drive(40, 1.5)
  assert.ok(Math.abs(me.x - 1.5) < 0.05, `x ${me.x}`)
})

test('a large gap from the host is closed at once', () => {
  const sync = ownCarSync(), me = { x: 0, z: 0, h: 0, vx: 0, vz: 0, cross: 2, fin: false, bestLap: null, lastLap: null, dmg: { f: 0, r: 0, l: 0, rt: 0 } }
  sync.frame(me, 1 / 60, 1000)
  sync.sent(1, 1000)
  sync.host(me, { x: 20, z: 0, h: 0.5, vx: 2, vz: 0, c: 3, f: 1, dm: [5, 0, 0, 0], bl: 16.1, ll: 16.4, q: 1, qa: 0 } as never, 1010)
  assert.equal(me.x, 20)
  assert.equal(me.vx, 2)
  assert.equal(me.cross, 3)
  assert.equal(me.fin, true)
  assert.equal(me.bestLap, 16.1)
  assert.equal(me.dmg.f, 5)
})
