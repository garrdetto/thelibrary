import assert from 'node:assert/strict'
import { test } from 'node:test'
import { PROTOCOL_VERSION, RACE_CAMERAS, cameraLocked, helloAccepted, hostVehicle, raceCamera } from '../next/net/protocol'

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
