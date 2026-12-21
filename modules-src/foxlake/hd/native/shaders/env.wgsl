// Image-based lighting from the analytic sky: an HDR environment cube, its cosine-convolved irradiance cube, a GGX
// prefiltered specular cube (one roughness per mip) and the split-sum BRDF lookup table.
struct EnvParams {
  sun: vec4f,
  face: u32,
  roughness: f32,
  size: f32,
  pad: f32,
};

@group(0) @binding(0) var<uniform> env: EnvParams;
@group(0) @binding(1) var envCube: texture_cube<f32>;
@group(0) @binding(2) var envSampler: sampler;

fn cubeDir(face: u32, uv: vec2f) -> vec3f {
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

fn radicalInverse(bitsIn: u32) -> f32 {
  var bits = bitsIn;
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return f32(bits) * 2.3283064365386963e-10;
}

fn hammersley(i: u32, n: u32) -> vec2f { return vec2f(f32(i) / f32(n), radicalInverse(i)); }

fn basis(n: vec3f) -> mat3x3f {
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.y) < 0.999);
  let t = normalize(cross(up, n));
  let b = cross(n, t);
  return mat3x3f(t, b, n);
}

@fragment
fn fs_env(in: FullscreenOut) -> @location(0) vec4f {
  return vec4f(skyRadiance(cubeDir(env.face, in.uv), env.sun.xyz, false), 1.0);
}

@fragment
fn fs_irradiance(in: FullscreenOut) -> @location(0) vec4f {
  let n = cubeDir(env.face, in.uv);
  let tbn = basis(n);
  var sum = vec3f(0.0);
  let count = 128u;
  for (var i = 0u; i < count; i++) {
    let xi = hammersley(i, count);
    let phi = 2.0 * PI * xi.x;
    let r = sqrt(xi.y);
    let local = vec3f(r * cos(phi), r * sin(phi), sqrt(max(0.0, 1.0 - xi.y)));
    sum += textureSampleLevel(envCube, envSampler, tbn * local, 4.0).rgb;
  }
  return vec4f(sum / f32(count), 1.0);
}

fn importanceGGX(xi: vec2f, n: vec3f, rough: f32) -> vec3f {
  let a = rough * rough;
  let phi = 2.0 * PI * xi.x;
  let cosT = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
  let sinT = sqrt(1.0 - cosT * cosT);
  return basis(n) * vec3f(sinT * cos(phi), sinT * sin(phi), cosT);
}

@fragment
fn fs_prefilter(in: FullscreenOut) -> @location(0) vec4f {
  let n = cubeDir(env.face, in.uv);
  let v = n;
  var sum = vec3f(0.0);
  var weight = 0.0;
  let count = 64u;
  let rough = max(env.roughness, 0.02);
  for (var i = 0u; i < count; i++) {
    let h = importanceGGX(hammersley(i, count), n, rough);
    let l = normalize(2.0 * dot(v, h) * h - v);
    let nl = dot(n, l);
    if (nl > 0.0) {
      // Sample a blurrier mip for rarer directions (pre-filtered importance sampling).
      let nh = max(dot(n, h), 0.0);
      let a = rough * rough;
      let d = (nh * nh * (a * a - 1.0) + 1.0);
      let pdf = (a * a / (PI * d * d)) * 0.25 + 1e-4;
      let saTexel = 4.0 * PI / (6.0 * env.size * env.size);
      let saSample = 1.0 / (f32(count) * pdf);
      let lod = select(0.5 * log2(saSample / saTexel) + 1.0, 0.0, rough < 0.03);
      sum += textureSampleLevel(envCube, envSampler, l, lod).rgb * nl;
      weight += nl;
    }
  }
  return vec4f(sum / max(weight, 1e-4), 1.0);
}

@fragment
fn fs_brdf(in: FullscreenOut) -> @location(0) vec4f {
  let nv = max(in.uv.x, 1e-3);
  let rough = 1.0 - in.uv.y;
  let v = vec3f(sqrt(1.0 - nv * nv), 0.0, nv);
  let n = vec3f(0.0, 0.0, 1.0);
  var a = 0.0;
  var b = 0.0;
  let count = 256u;
  for (var i = 0u; i < count; i++) {
    let h = importanceGGX(hammersley(i, count), n, rough);
    let l = normalize(2.0 * dot(v, h) * h - v);
    let nl = max(l.z, 0.0);
    let nh = max(h.z, 0.0);
    let vh = max(dot(v, h), 0.0);
    if (nl > 0.0) {
      let k = rough * rough / 2.0;
      let gv = nv / (nv * (1.0 - k) + k);
      let gl = nl / (nl * (1.0 - k) + k);
      let gvis = gv * gl * vh / (nh * nv);
      let fc = pow(1.0 - vh, 5.0);
      a += (1.0 - fc) * gvis;
      b += fc * gvis;
    }
  }
  return vec4f(a / f32(count), b / f32(count), 0.0, 1.0);
}
