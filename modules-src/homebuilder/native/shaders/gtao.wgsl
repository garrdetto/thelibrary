@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var depthTexture: texture_depth_2d;
@group(0) @binding(2) var normalTexture: texture_2d<f32>;

const AO_RADIUS: f32 = 1.2;
const AO_STEPS: i32 = 6;

fn viewPosition(pixel: vec2f) -> vec3f {
  let size = vec2f(textureDimensions(depthTexture));
  let p = clamp(vec2i(pixel), vec2i(0), vec2i(size) - 1);
  let depth = textureLoad(depthTexture, p, 0);
  let uv = (vec2f(p) + 0.5) / size;
  let ndc = vec2f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0);
  let z = -frame.projection.w / (depth + frame.projection.z);
  return vec3f((ndc.x - frame.jitter.x) * -z / frame.projection.x, (ndc.y - frame.jitter.y) * -z / frame.projection.y, z);
}

fn fastAcos(x: f32) -> f32 {
  let ax = abs(x);
  var r = -0.156583 * ax + PI * 0.5;
  r *= sqrt(1.0 - ax);
  return select(PI - r, r, x >= 0.0);
}

@fragment
fn fs_gtao(in: FullscreenOut) -> @location(0) vec4f {
  let pixel = in.position.xy;
  let depth = textureLoad(depthTexture, vec2i(pixel), 0);
  if (depth >= 1.0) { return vec4f(1.0); }
  let p = viewPosition(pixel);
  let n = normalize(textureLoad(normalTexture, vec2i(pixel), 0).xyz);
  let viewDir = normalize(-p);
  let screenRadius = AO_RADIUS * frame.projection.y * 0.5 * frame.viewport.y / max(-p.z, 0.1);
  if (screenRadius < 1.5) { return vec4f(1.0); }
  let radiusPixels = min(screenRadius, 220.0);
  let noise = interleavedGradientNoise(pixel, frame.jitter.z);
  let noise2 = interleavedGradientNoise(pixel + vec2f(37.0, 11.0), frame.jitter.z);
  let slices = i32(frame.lighting.w);
  if (slices <= 0) { return vec4f(1.0); }
  var visibility = 0.0;
  for (var s = 0; s < slices; s++) {
    let phi = (f32(s) + noise) * PI / f32(slices);
    let dir = vec2f(cos(phi), sin(phi));
    let dir3 = vec3f(dir.x, -dir.y, 0.0);
    let ortho = dir3 - dot(dir3, viewDir) * viewDir;
    let axis = normalize(cross(ortho, viewDir));
    let projected = n - axis * dot(n, axis);
    let projectedLength = length(projected);
    let cosN = clamp(dot(projected / max(projectedLength, 1e-4), viewDir), -1.0, 1.0);
    let gamma = sign(dot(projected, ortho)) * fastAcos(cosN);
    var horizon0 = -1.0;
    var horizon1 = -1.0;
    for (var k = 0; k < AO_STEPS; k++) {
      let t = (f32(k) + noise2) / f32(AO_STEPS);
      let offset = dir * max(t * t * radiusPixels, 1.0 + f32(k));
      let a = viewPosition(pixel + offset) - p;
      let b = viewPosition(pixel - offset) - p;
      let la = length(a);
      let lb = length(b);
      let fa = clamp(1.0 - la * la / (AO_RADIUS * AO_RADIUS * 4.0), 0.0, 1.0);
      let fb = clamp(1.0 - lb * lb / (AO_RADIUS * AO_RADIUS * 4.0), 0.0, 1.0);
      horizon0 = max(horizon0, mix(-1.0, dot(a, viewDir) / max(la, 1e-4), fa));
      horizon1 = max(horizon1, mix(-1.0, dot(b, viewDir) / max(lb, 1e-4), fb));
    }
    let h0 = gamma + max(-fastAcos(horizon1) - gamma, -PI * 0.5);
    let h1 = gamma + min(fastAcos(horizon0) - gamma, PI * 0.5);
    let sinGamma = sin(gamma);
    let arc0 = -cos(2.0 * h0 - gamma) + cosN + 2.0 * h0 * sinGamma;
    let arc1 = -cos(2.0 * h1 - gamma) + cosN + 2.0 * h1 * sinGamma;
    visibility += projectedLength * 0.25 * (arc0 + arc1);
  }
  let ao = clamp(visibility / f32(max(slices, 1)), 0.0, 1.0);
  return vec4f(pow(ao, 1.6), 0.0, 0.0, 1.0);
}
