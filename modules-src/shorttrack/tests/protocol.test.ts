import assert from 'node:assert/strict'
import { test } from 'node:test'
import { AWAY_MS, LOAD_HOLD_MS, PROTOCOL_VERSION, RACE_CAMERAS, awayExpired, cameraLocked, cleanSid, helloAccepted, holdOver, hostVehicle, raceCamera, stillLoading } from '../next/net/protocol'

test('hello: the host accepts only its own protocol version', () => {
  assert.equal(helloAccepted({ t: 'hello', lv: {}, pv: PROTOCOL_VERSION }), true)
  assert.equal(helloAccepted({ t: 'hello', lv: {} }), false)
  assert.equal(helloAccepted({ t: 'hello', lv: {}, pv: PROTOCOL_VERSION + 1 }), false)
  assert.equal(helloAccepted({ t: 'hello', pv: String(PROTOCOL_VERSION) }), false)
  assert.equal(helloAccepted(null), false)
})

test('hello: the host refuses a guest on the other vehicle model', () => {
  assert.equal(helloAccepted({ t: 'hello', pv: PROTOCOL_VERSION }, 'classic'), true)
  assert.equal(helloAccepted({ t: 'hello', pv: PROTOCOL_VERSION, ph: 'classic' }, 'classic'), true)
  assert.equal(helloAccepted({ t: 'hello', pv: PROTOCOL_VERSION }, 'next'), false)
  assert.equal(helloAccepted({ t: 'hello', pv: PROTOCOL_VERSION, ph: 'next' }, 'classic'), false)
  assert.equal(helloAccepted({ t: 'hello', pv: PROTOCOL_VERSION, ph: 'next' }, 'next'), true)
})

test('a race runs on the host’s choices: every car is the host’s vehicle and every driver races from the host’s camera', () => {
  const guest = { veh: 'truck', number: '24', name: 'Guest', primary: '#123456' }
  assert.deepEqual(hostVehicle(guest, 'car'), { veh: 'car', number: '24', name: 'Guest', primary: '#123456' }, 'the guest keeps its paint, name and number')
  assert.equal(guest.veh, 'truck', 'the guest’s own Garage choice is left alone')
  assert.equal(hostVehicle({ number: '3' }, 'car').veh, 'car', 'AI cars too')
  assert.equal(raceCamera('incar', 'chase', false), 'incar', 'a race starts from the host’s camera')
  assert.equal(raceCamera('incar', 'chase', true), 'chase', 'time attack is the driver’s own session')
  assert.equal(raceCamera(undefined, 'hood', false), 'hood', 'no host camera: the driver’s own')
  assert.equal(raceCamera('drone', 'far', false), 'far', 'an unknown camera is ignored')
  assert.deepEqual([...RACE_CAMERAS], ['chase', 'far', 'hood', 'incar'])
  assert.equal(cameraLocked('multiplayer', true), true, 'online, the host’s camera is everyone’s')
  assert.equal(cameraLocked('race', false), false, 'a solo race leaves the camera to the driver')
  assert.equal(cameraLocked('time-attack', false), false)
})

test('START waits for every driver whose page is still loading', () => {
  const drivers = [{ id: 'host', rd: true }, { id: 'a', rd: 1 }, { id: 'b', rd: 0 }, { id: 'c' }, { id: 'd', rd: false, away: 5 }]
  assert.deepEqual(stillLoading(drivers).map((d) => d.id), ['b', 'c', 'd'])
  assert.deepEqual(stillLoading([{ id: 'host', rd: true }]), [])
  assert.deepEqual(stillLoading(new Map([['x', { id: 'x', rd: true }]]).values()), [])
})

test('the field leaves the grid when everyone has built the race, or when the wait runs out', () => {
  assert.equal(holdOver(0, 0), true)
  assert.equal(holdOver(2, 1000), false)
  assert.equal(holdOver(2, LOAD_HOLD_MS - 1), false)
  assert.equal(holdOver(2, LOAD_HOLD_MS), true)
})

test('a driver who left to load the track keeps their place for a while', () => {
  assert.equal(awayExpired(null, 1e9), false)
  assert.equal(awayExpired(undefined, 1e9), false)
  assert.equal(awayExpired(1000, 1000 + AWAY_MS - 1), false)
  assert.equal(awayExpired(1000, 1000 + AWAY_MS), true)
})

test('a visit id is plain and bounded', () => {
  assert.equal(cleanSid('0f6a1c2e-9b3d-4e5f-8a7b-1c2d3e4f5a6b'), '0f6a1c2e-9b3d-4e5f-8a7b-1c2d3e4f5a6b')
  assert.equal(cleanSid('short'), '')
  assert.equal(cleanSid('x'.repeat(41)), '')
  assert.equal(cleanSid('has space in it'), '')
  assert.equal(cleanSid(12345678), '')
})
