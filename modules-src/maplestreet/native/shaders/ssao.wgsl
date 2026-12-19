// Screen-space ambient occlusion from the depth prepass: view positions rebuilt from reverse-Z depth, normals from
// neighbouring depths, a 12-sample hemisphere with a range check, then a depth-aware blur in two directions.
struct AoParams {
  invProj: mat4x4f,
  proj: mat4x4f,
  size: vec4f,    // width, height, 1/width, 1/height of the AO target
  params: vec4f,  // radius (m), intensity, blur direction x, blur direction y
};

@group(0) @binding(0) var<uniform> ao: AoParams;
@group(0) @binding(1) var depthTex: texture_depth_2d;
@group(0) @binding(2) var aoTex: texture_2d<f32>;

fn viewPos(px: vec2i) -> vec3f {
  let dims = vec2i(textureDimensions(depthTex));
  let p = clamp(px, vec2i(0), dims - 1);
  let d = textureLoad(depthTex, p, 0);
  let uv = (vec2f(p) + 0.5) / vec2f(dims);
  let ndc = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, d, 1.0);
  let v = ao.invProj * ndc;
  return v.xyz / v.w;
}

@fragment
fn fs_ssao(in: FullscreenOut) -> @location(0) vec4f {
  let dims = vec2f(textureDimensions(depthTex));
  let px = vec2i(in.uv * dims);
  let depth = textureLoad(depthTex, clamp(px, vec2i(0), vec2i(dims) - 1), 0);
  if (depth <= 0.0) { return vec4f(1.0); }
  let p = viewPos(px);
  // Pick the smaller depth step on each axis for crisp normals at edges.
  let r = viewPos(px + vec2i(1, 0)) - p;
  let l = p - viewPos(px - vec2i(1, 0));
  let u = viewPos(px + vec2i(0, 1)) - p;
  let d = p - viewPos(px - vec2i(0, 1));
  let dx = select(l, r, abs(r.z) < abs(l.z));
  let dy = select(d, u, abs(u.z) < abs(d.z));
  let n = normalize(cross(dy, dx));
  let radius = ao.params.x;
  let up = select(vec3f(1.0, 0.0, 0.0), vec3f(0.0, 1.0, 0.0), abs(n.y) < 0.99);
  let angle = hash12(vec2f(px)) * 6.2831;
  let t0 = normalize(cross(up, n));
  let b0 = cross(n, t0);
  let t = t0 * cos(angle) + b0 * sin(angle);
  let b = cross(n, t);
  var occlusion = 0.0;
  let count = 12;
  for (var i = 0; i < count; i++) {
    let fi = f32(i);
    let z = fract(fi * 0.618034 + 0.13);
    let phi = fi * 2.39996;
    let rr = sqrt(1.0 - z * z);
    var s = vec3f(rr * cos(phi), rr * sin(phi), z);
    let scale = mix(0.15, 1.0, (fi / f32(count)) * (fi / f32(count)));
    s = (t * s.x + b * s.y + n * s.z) * radius * scale;
    let q = p + s;
    let clip = ao.proj * vec4f(q, 1.0);
    let suv = vec2f(clip.x / clip.w * 0.5 + 0.5, 0.5 - clip.y / clip.w * 0.5);
    if (any(suv < vec2f(0.0)) || any(suv > vec2f(1.0))) { continue; }
    let scene = viewPos(vec2i(suv * dims));
    let range = smoothstep(0.0, 1.0, radius / max(abs(p.z - scene.z), 1e-3));
    occlusion += select(0.0, 1.0, scene.z >= q.z + 0.03) * range;
  }
  let a = 1.0 - occlusion / f32(count) * ao.params.y;
  return vec4f(clamp(a, 0.0, 1.0), 0.0, 0.0, 1.0);
}

@fragment
fn fs_blur(in: FullscreenOut) -> @location(0) vec4f {
  let dims = vec2f(textureDimensions(aoTex));
  let px = vec2i(in.uv * dims);
  let dir = vec2i(i32(ao.params.z), i32(ao.params.w));
  let centre = viewPos(px).z;
  var sum = 0.0;
  var weight = 0.0;
  for (var i = -3; i <= 3; i++) {
    let q = clamp(px + dir * i, vec2i(0), vec2i(dims) - 1);
    let z = viewPos(q).z;
    let w = exp(-f32(i * i) / 8.0) * exp(-abs(z - centre) * 4.0);
    sum += textureLoad(aoTex, q, 0).r * w;
    weight += w;
  }
  return vec4f(sum / max(weight, 1e-4), 0.0, 0.0, 1.0);
}
