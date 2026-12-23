import { test } from 'node:test'
import assert from 'node:assert/strict'
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore'
import { SOFT_CSM_GLSL, SOFT_CSM_WGSL, replaceLookup, softenCascadeShadows } from '../core/SoftCascades'

test('the soft cascade lookup replaces Babylon’s unfiltered one in both shader languages', () => {
  assert.equal(softenCascadeShadows(), true)
  const glsl = ShaderStore.IncludesShadersStore.shadowsFragmentFunctions
  const wgsl = ShaderStore.IncludesShadersStoreWGSL.shadowsFragmentFunctions
  assert.ok(glsl.includes(SOFT_CSM_GLSL))
  assert.ok(wgsl.includes(SOFT_CSM_WGSL))
  // Only one copy of each function, and the other lookups are still there.
  assert.equal(glsl.split('float computeShadowCSM(').length, 2)
  assert.equal(wgsl.split('fn computeShadowCSM(').length, 2)
  assert.ok(glsl.includes('computeShadowWithCSMPCF1'))
  assert.ok(wgsl.includes('fn computeShadow('))
  assert.equal(softenCascadeShadows(), true)
})

test('replaceLookup leaves text alone when the function isn’t there', () => {
  assert.equal(replaceLookup('nothing here', 'fn a(', '}', 'fn a(){}'), null)
  assert.equal(replaceLookup('x fn a(b){c} y', 'fn a(', '{c}', 'fn a(){d}'), 'x fn a(){d} y')
})
