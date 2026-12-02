import assert from 'node:assert/strict'
import { test } from 'node:test'
import * as THREE from 'three'
import { COCKPIT_FITS, STEER_RATIO, WHEEL_MAX, createCockpit, scaledFit, steeringWheelAngle } from '../cockpit'

test('each body’s fit seats the driver inside the cabin, behind the windshield and on the left', () => {
  for (const [name, f] of Object.entries(COCKPIT_FITS)) {
    const [x, y, z] = f.eye
    assert.ok(x > 0.2 && x < f.wide - 0.3, `${name}: on the left, clear of the door`)
    assert.ok(y < f.roof - 0.12 && y > f.belt + 0.1, `${name}: eye between the window sill and the roof`)
    assert.ok(z < f.header.z - 0.25 && z > f.back + 0.3, `${name}: behind the windshield, ahead of the rear bulkhead`)
    const up = Math.atan2(f.header.y - y, f.header.z - z), down = Math.atan2(y - f.cowl.y, f.cowl.z - z)
    assert.ok(up > 0.2 && down > 0.15, `${name}: the windshield opens above and below eye level (${up.toFixed(2)} up, ${down.toFixed(2)} down)`)
    assert.ok(f.header.y > f.cowl.y + 0.25 && f.header.z < f.cowl.z, `${name}: the windshield leans back`)
  }
})

test('the steering wheel follows the road wheels: left is positive, a turn of the wheel per tenth at the road, never past its stop', () => {
  assert.ok(Math.abs(steeringWheelAngle(0.05) - 0.05 * STEER_RATIO) < 1e-12)
  assert.equal(steeringWheelAngle(-0.05), -steeringWheelAngle(0.05))
  assert.equal(steeringWheelAngle(1), WHEEL_MAX)
  assert.equal(steeringWheelAngle(-1), -WHEEL_MAX)
  assert.equal(steeringWheelAngle(0), 0)
})

test('the cockpit builds without a page, turns its wheel toward the steering and puts the camera at the driver’s eye', () => {
  const fit = COCKPIT_FITS.car, c = createCockpit(fit)
  let meshes = 0
  c.root.traverse((o) => { if ((o as THREE.Mesh).isMesh) meshes++ })
  assert.ok(meshes >= 12 && meshes < 60, `a few merged parts, not one per piece (${meshes})`)
  assert.equal(c.wheelAngle(), 0)
  c.update(0.6, 6000, 1 / 60)
  const first = c.wheelAngle()
  assert.ok(first > 0.1 && first < 0.6, `the hands take a moment to get there (${first.toFixed(2)})`)
  for (let i = 0; i < 60; i++) c.update(0.6, 6000, 1 / 60)
  assert.ok(Math.abs(c.wheelAngle() - 0.6) < 1e-3, 'and then hold the wheel where the steering is')
  c.update(99, 0, 10)
  assert.ok(Math.abs(c.wheelAngle() - WHEEL_MAX) < 1e-6, 'never past the wheel’s stop')

  const car = new THREE.Group()
  car.position.set(10, 2, -5)
  car.rotation.y = Math.PI / 2
  car.add(c.root)
  car.updateMatrixWorld(true)
  const pos = new THREE.Vector3(), look = new THREE.Vector3(), up = new THREE.Vector3()
  c.pose(pos, look, up)
  const eye = new THREE.Vector3(...fit.eye).applyMatrix4(car.matrixWorld)
  assert.ok(pos.distanceTo(eye) < 1e-6, 'the camera sits at the fit’s eye, wherever the car is')
  const ahead = new THREE.Vector3(0, 0, 1).applyQuaternion(car.quaternion), dir = look.clone().sub(pos).normalize()
  assert.ok(dir.dot(ahead) > 0.99, 'looking down the road')
  assert.ok(dir.y < 0 && dir.y > -0.1, 'a touch below level')
  assert.ok(Math.abs(up.y - 1) < 1e-6, 'upright with the car')
  c.dispose()
  assert.equal(c.root.parent, null)
})

test('a smaller body gets the same cockpit scaled down', () => {
  const half = scaledFit(COCKPIT_FITS.car, 0.5)
  assert.deepEqual(half.eye, COCKPIT_FITS.car.eye.map((v) => v * 0.5))
  assert.equal(half.roof, COCKPIT_FITS.car.roof * 0.5)
  assert.equal(half.cowl.w, COCKPIT_FITS.car.cowl.w * 0.5)
  const c = createCockpit(half, 0.5), pos = new THREE.Vector3()
  c.pose(pos, new THREE.Vector3(), new THREE.Vector3())
  assert.ok(pos.distanceTo(new THREE.Vector3(...half.eye)) < 1e-9)
})
