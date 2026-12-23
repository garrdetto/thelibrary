import test from 'node:test'
import assert from 'node:assert/strict'
import { NullEngine } from '@babylonjs/core/Engines/nullEngine'
import { Scene } from '@babylonjs/core/scene'
import { Mats } from '../fp/core/Tex'

test('a lamp made after dark is lit, though the hour has not moved since', () => {
  const mats = new Mats(new Scene(new NullEngine()))
  mats.setNight(1)
  const lamp = mats.glow('late-lamp', 0xffd9a0, 7)
  assert.equal(lamp.emissiveIntensity, 0)
  mats.setNight(1)
  assert.equal(lamp.emissiveIntensity, 7)
  mats.setNight(0)
  assert.equal(lamp.emissiveIntensity, 0)
})
