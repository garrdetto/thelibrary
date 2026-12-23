import assert from 'node:assert/strict'
import test from 'node:test'
import { spine } from '../world/FishBend'

test('a swimming fish swings its tail far more than its head', () => {
  let head = 0, tail = 0
  for (let p = 0; p < 6.3; p += 0.1) {
    head = Math.max(head, Math.abs(spine(0, 0, 0.1, p)))
    tail = Math.max(tail, Math.abs(spine(1, 0, 0.1, p)))
  }
  assert.ok(tail > head * 6 && tail < 0.11)
})

test('a flopping fish bows both ends the same way, against its middle', () => {
  assert.ok(spine(0, 0.3, 0, 0) > 0 && spine(1, 0.3, 0, 0) > 0 && spine(0.42, 0.3, 0, 0) < 0)
})
