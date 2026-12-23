/**
 * Small shader pieces written once, in WGSL with every type spelled out, and turned into GLSL for WebGL2. It covers what
 * the town's plugins use: typed `let`, `var` and `fn`, the vector types, varyings and uniforms.
 */
const TYPES: Record<string, string> = { f32: 'float', vec2f: 'vec2', vec3f: 'vec3', vec4f: 'vec4', bool: 'bool' }
const TYPE = '(f32|vec2f|vec3f|vec4f|bool)'

export function glslOf(wgsl: string): string {
  return wgsl
    .replace(new RegExp(`fn (\\w+)\\(([^)]*)\\) -> ${TYPE}`, 'g'), (_m, name: string, args: string, type: string) => `${type} ${name}(${args.replace(new RegExp(`(\\w+): ${TYPE}`, 'g'), '$2 $1')})`)
    .replace(new RegExp(`\\b(?:let|var) (\\w+): ${TYPE}`, 'g'), '$2 $1')
    .replace(/\bdpdx\(/g, 'dFdx(')
    .replace(/\bdpdy\(/g, 'dFdy(')
    .replace(/\batan2\(/g, 'atan(')
    .replace(/\bfragmentInputs\./g, '')
    .replace(/\buniforms\./g, '')
    .replace(/\bscene\.vEyePosition/g, 'vEyePosition')
    .replace(/\b(f32|vec2f|vec3f|vec4f)\b/g, (type) => TYPES[type])
}
