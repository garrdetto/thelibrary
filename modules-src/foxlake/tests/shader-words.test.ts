import test from 'node:test'
import assert from 'node:assert/strict'
import { glslOf } from '../surfaces/ShaderWords'

test('typed WGSL reads as GLSL', () => {
  const code = glslOf('fn far(p: vec2f, k: f32) -> vec3f { let a: vec2f = p * uniforms.wide; var b: f32 = a.x + fragmentInputs.vPuv.z; b += k; return vec3f(a, b); }')
  assert.equal(code, 'vec3 far(vec2 p, float k) { vec2 a = p * wide; float b = a.x + vPuv.z; b += k; return vec3(a, b); }')
})
