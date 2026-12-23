const PI: f32 = 3.14159265359;

struct SkyParams {
  control: vec4f,
  logLo: vec4f,
  logHi: vec4f,
  ground: vec4f,
};

// A point light: position and range, then colour times intensity and the room it lights (0: outdoors).
struct Lamp {
  position: vec4f,
  colour: vec4f,
};

struct Frame {
  viewProj: mat4x4f,
  invViewProj: mat4x4f,
  view: mat4x4f,
  prevViewProj: mat4x4f,
  cameraPos: vec4f,
  sunDir: vec4f,
  sunColor: vec4f,
  cascadeSplits: vec4f,
  cascadeTexel: vec4f,
  cascadeViewProj: array<mat4x4f, 4>,
  shadowParams: vec4f,
  viewport: vec4f,
  lighting: vec4f,
  jitter: vec4f,
  projection: vec4f,
  lot: vec4f,
  grass: vec4f,
  lawn: vec4f,
  terrain: vec4f,
  dig: vec4f,
  mow: vec4f,
  overlay: vec4f,
  sky: SkyParams,
  // Light indoors (IndoorLight::Uniforms).
  probeOrigin: vec4f,
  probeCell: vec4f,
  probeSize: vec4f,
  roomRect: vec4f,
  roomFloors: vec4f,
  // x: how many lamps are lit this frame; y: how far on they are (a dusk sensor: off in daylight).
  lampState: vec4f,
  lamps: array<Lamp, 24>,
};

fn luminance(c: vec3f) -> f32 {
  return dot(c, vec3f(0.2126, 0.7152, 0.0722));
}

fn cubeDirection(face: u32, uv: vec2f) -> vec3f {
  let a = uv * 2.0 - 1.0;
  switch face {
    case 0u: { return normalize(vec3f(1.0, -a.y, -a.x)); }
    case 1u: { return normalize(vec3f(-1.0, -a.y, a.x)); }
    case 2u: { return normalize(vec3f(a.x, 1.0, a.y)); }
    case 3u: { return normalize(vec3f(a.x, -1.0, -a.y)); }
    case 4u: { return normalize(vec3f(a.x, -a.y, 1.0)); }
    default: { return normalize(vec3f(-a.x, -a.y, -1.0)); }
  }
}

fn hammersley(i: u32, n: u32) -> vec2f {
  var bits = i;
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return vec2f(f32(i) / f32(n), f32(bits) * 2.3283064365386963e-10);
}

fn tangentBasis(n: vec3f) -> mat3x3f {
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 0.0, 1.0), abs(n.z) < 0.999);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  return mat3x3f(t, b, n);
}

fn importanceSampleGGX(xi: vec2f, n: vec3f, roughness: f32) -> vec3f {
  let a = roughness * roughness;
  let phi = 2.0 * PI * xi.x;
  let cosTheta = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
  let sinTheta = sqrt(1.0 - cosTheta * cosTheta);
  let h = vec3f(cos(phi) * sinTheta, sin(phi) * sinTheta, cosTheta);
  return normalize(tangentBasis(n) * h);
}

fn visibilitySmithGGXCorrelated(nDotV: f32, nDotL: f32, roughness: f32) -> f32 {
  let a2 = roughness * roughness * roughness * roughness;
  let ggxV = nDotL * sqrt(nDotV * nDotV * (1.0 - a2) + a2);
  let ggxL = nDotV * sqrt(nDotL * nDotL * (1.0 - a2) + a2);
  return 0.5 / max(ggxV + ggxL, 1e-5);
}

fn distributionGGX(nDotH: f32, roughness: f32) -> f32 {
  let a = roughness * roughness;
  let a2 = a * a;
  let d = nDotH * nDotH * (a2 - 1.0) + 1.0;
  return a2 / max(PI * d * d, 1e-7);
}

fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}

fn hash22(p: vec2f) -> vec2f {
  var p3 = fract(vec3f(p.x, p.y, p.x) * vec3f(0.1031, 0.1030, 0.0973));
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.xx + p3.yz) * p3.zy);
}

fn valueNoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  let a = hash12(i);
  let b = hash12(i + vec2f(1.0, 0.0));
  let c = hash12(i + vec2f(0.0, 1.0));
  let d = hash12(i + vec2f(1.0, 1.0));
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}

fn fbm(p: vec2f) -> f32 {
  var sum = 0.0;
  var amplitude = 0.5;
  var q = p;
  for (var i = 0; i < 4; i++) {
    sum += valueNoise(q) * amplitude;
    q = q * 2.03 + vec2f(17.1, 9.7);
    amplitude *= 0.5;
  }
  return sum;
}

fn interleavedGradientNoise(pixel: vec2f, frame: f32) -> f32 {
  let p = pixel + 5.588238 * (frame % 64.0);
  return fract(52.9829189 * fract(dot(p, vec2f(0.06711056, 0.00583715))));
}
