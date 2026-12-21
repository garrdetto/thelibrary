// Shared by every pass. Frame mirrors render/Renderer.h FrameUniforms.
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  proj: mat4x4f,
  invViewProj: mat4x4f,
  invProj: mat4x4f,
  cascades: array<mat4x4f, 4>,
  cameraPos: vec4f,   // xyz, w = time (s)
  sunDir: vec4f,      // toward the sun, w = sun illuminance
  sunColor: vec4f,    // rgb, w = exposure
  fog: vec4f,         // density, height falloff, base height, max opacity
  fogColor: vec4f,    // rgb, w = sun in-scatter strength
  splits: vec4f,      // far view distance of each cascade
  cascadeTexel: vec4f, // world size of one shadow texel in each cascade
  screen: vec4f,      // width, height, 1/width, 1/height
  params: vec4f,      // cascade count, shadow texel (world, cascade 0), AO strength, night (0..1)
  ambient: vec4f,     // rgb sky light scale, w = emissive boost at night
  texReady: vec4u,    // albedo layers ready (bitmask), detail layers ready, texture format flags, terrain splat from vertex colour (1)
};

struct Material {
  albedo: i32,
  detail: i32,
  scale: f32,
  rough: f32,
  metal: f32,
  spec: f32,
  mode: u32,
  emissive: f32,
  tint: vec4f,
};

const PI: f32 = 3.14159265;
const MODE_STANDARD: u32 = 0u;
const MODE_ROAD: u32 = 1u;
const MODE_GLASS: u32 = 2u;
const MODE_EMISSIVE: u32 = 3u;
const MODE_FOLIAGE: u32 = 4u;
const MODE_TERRAIN: u32 = 5u;
const MODE_SLABS: u32 = 6u;
const MODE_PAINT: u32 = 7u;
const MODE_WATER: u32 = 8u;

fn srgbToLinear(c: vec3f) -> vec3f {
  return select(pow((c + 0.055) / 1.055, vec3f(2.4)), c / 12.92, c <= vec3f(0.04045));
}

fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn valueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2f(1, 0)), u.x), mix(hash12(i + vec2f(0, 1)), hash12(i + vec2f(1, 1)), u.x), u.y);
}

fn rotateY(v: vec3f, a: f32) -> vec3f {
  let c = cos(a);
  let s = sin(a);
  return vec3f(c * v.x + s * v.z, v.y, -s * v.x + c * v.z);
}

// Wind on foliage: canopies sway a little, more toward the top. Shared by the shadow, depth and main passes.
fn sway(local: vec3f, world: vec3f, phase: f32, time: f32, mat: u32) -> vec3f {
  if (mat != 20u && mat != 21u) { return vec3f(0.0); }
  let h = clamp((local.y - 2.0) / 6.0, 0.0, 1.0);
  let t = time * 1.3 + phase * 6.2831 + world.x * 0.05 + world.z * 0.04;
  return vec3f(sin(t), 0.0, cos(t * 0.8)) * (0.09 * h * h);
}
