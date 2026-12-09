// ---- shared by every shader (prepended at build time) ----
struct Frame {
  viewProj: mat4x4f,
  view: mat4x4f,
  proj: mat4x4f,
  invViewProj: mat4x4f,
  prevViewProj: mat4x4f,       // previous frame, unjittered
  viewProjNoJitter: mat4x4f,
  invProj: mat4x4f,
  shadowVP: array<mat4x4f, 4>,
  camPos: vec4f,
  sunDir: vec4f,               // xyz towards sun, w = sun illuminance
  sunColor: vec4f,
  jitter: vec4f,               // xy current jitter (uv), zw previous
  screen: vec4f,               // w, h, 1/w, 1/h (internal render resolution)
  params: vec4f,               // time, dt, frame index, exposure
  cascadeSplits: vec4f,        // view distance of each cascade far plane
  fog: vec4f,                  // density, height falloff, fog base height, sky intensity
  shadowParams: vec4f,         // texel size of each cascade (world metres) packed? x: map size, y: pcf radius
  sh: array<vec4f, 9>,         // sky irradiance, 3rd order SH (already convolved, rgb)
  lights: array<vec4f, 48>,    // point lights: pos + range, colour + intensity (24 lights)
  lightInfo: vec4f,            // x: light count
};
@group(0) @binding(0) var<uniform> F: Frame;

const PI = 3.14159265359;

fn saturate(x: f32) -> f32 { return clamp(x, 0.0, 1.0); }
fn luminance(c: vec3f) -> f32 { return dot(c, vec3f(0.2126, 0.7152, 0.0722)); }

fn shIrradiance(n: vec3f) -> vec3f {
  let s = F.sh;
  var r = s[0].rgb * 0.282095;
  r += s[1].rgb * 0.488603 * n.y + s[2].rgb * 0.488603 * n.z + s[3].rgb * 0.488603 * n.x;
  r += s[4].rgb * 1.092548 * n.x * n.y + s[5].rgb * 1.092548 * n.y * n.z;
  r += s[6].rgb * 0.315392 * (3.0 * n.z * n.z - 1.0);
  r += s[7].rgb * 1.092548 * n.x * n.z + s[8].rgb * 0.546274 * (n.x * n.x - n.y * n.y);
  return max(r, vec3f(0.0));
}

// equirect direction -> uv (matches the CPU sun extraction)
fn dirToEquirect(d: vec3f) -> vec2f {
  let u = atan2(d.x, -d.z) / (2.0 * PI) + 0.5;
  let v = acos(clamp(d.y, -1.0, 1.0)) / PI;
  return vec2f(u, v);
}

// interleaved gradient noise (Jimenez)
fn ign(p: vec2f, frame: f32) -> f32 {
  let q = p + 5.588238 * (frame % 64.0);
  return fract(52.9829189 * fract(dot(q, vec2f(0.06711056, 0.00583715))));
}

fn hash21(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.xyx) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p); let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash21(i), hash21(i + vec2f(1, 0)), u.x), mix(hash21(i + vec2f(0, 1)), hash21(i + vec2f(1, 1)), u.x), u.y);
}
fn fbm2(p0: vec2f) -> f32 {
  var p = p0; var s = 0.0; var a = 0.5;
  for (var i = 0; i < 4; i++) { s += a * vnoise(p); p = p * 2.03 + vec2f(1.7, 9.2); a *= 0.5; }
  return s;
}

// octahedral normal encoding isn't needed (rgba16f normals), kept simple

struct FullscreenOut { @builtin(position) pos: vec4f, @location(0) uv: vec2f };
fn fullscreen(vi: u32) -> FullscreenOut {
  var o: FullscreenOut;
  let uv = vec2f(f32((vi << 1u) & 2u), f32(vi & 2u));
  o.pos = vec4f(uv * vec2f(2.0, -2.0) + vec2f(-1.0, 1.0), 0.0, 1.0);
  o.uv = uv;
  return o;
}

fn reconstructWorld(uv: vec2f, depth: f32) -> vec3f {
  let ndc = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
  let w = F.invViewProj * ndc;
  return w.xyz / w.w;
}
