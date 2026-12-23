import { readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import assert from 'node:assert/strict'
import { glslOf } from '../surfaces/ShaderWords'

test('typed WGSL reads as GLSL', () => {
  const code = glslOf('fn far(p: vec2f, k: f32) -> vec3f { let a: vec2f = p * uniforms.wide; var b: f32 = a.x + fragmentInputs.vPuv.z; b += k; return vec3f(a, b); }')
  assert.equal(code, 'vec3 far(vec2 p, float k) { vec2 a = p * wide; float b = a.x + vPuv.z; b += k; return vec3(a, b); }')
})

test('no shader names a variable with a word GLSL keeps for itself', () => {
  const kept = ['half', 'input', 'output', 'filter', 'sample', 'common', 'partition', 'active', 'fixed', 'flat', 'patch', 'superp', 'using', 'cast', 'noise1']
  const folder = join(process.cwd(), 'modules-src/foxlake/surfaces')
  for (const file of readdirSync(folder)) {
    const code = readFileSync(join(folder, file), 'utf8')
    for (const [, name] of code.matchAll(/\b(?:let|var) (\w+): (?:f32|vec[234]f|bool)\b/g)) assert.ok(!kept.includes(name), `${file}: ${name}`)
  }
})
