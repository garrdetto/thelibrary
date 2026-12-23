import assert from 'node:assert/strict'
import test from 'node:test'
import { HANDS_FOLLOW, STEERING, handAt, steeringAngle, turned } from '../systems/Steering'

test('steering right carries the top of every wheel and bar to the right', () => {
  for (const [name, spec] of Object.entries(STEERING)) {
    const up = name === 'quad' ? [0, 0, 1] as const : [0, 1, 0] as const
    assert.ok(turned(up, spec.axis, steeringAngle(spec, 0.4))[0] > 0.05, name)
  }
})

test('the hands stay on the rim and stop following past their reach', () => {
  for (const spec of Object.values(STEERING)) {
    const size = Math.hypot(...spec.right)
    for (const steer of [-1, -0.3, 0, 0.3, 1]) {
      const p = handAt(spec, 'right', steer)
      assert.ok(Math.abs(Math.hypot(p[0] - spec.at[0], p[1] - spec.at[1], p[2] - spec.at[2]) - size) < 1e-6)
    }
    const past = HANDS_FOLLOW / spec.turn + 0.1
    assert.deepEqual(handAt(spec, 'left', past), handAt(spec, 'left', past + 1))
    assert.ok(Math.abs(Math.hypot(...spec.axis) - 1) < 1e-3)
  }
})
