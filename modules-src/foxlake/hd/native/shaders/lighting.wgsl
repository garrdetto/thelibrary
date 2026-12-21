// Lighting helpers for the main pass (bind group 0 bindings 2..: shadow map, IBL, AO).
@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> materials: array<Material>;
@group(0) @binding(2) var shadowMap: texture_depth_2d_array;
@group(0) @binding(3) var shadowSampler: sampler_comparison;
@group(0) @binding(4) var irradianceMap: texture_cube<f32>;
@group(0) @binding(5) var specularMap: texture_cube<f32>;
@group(0) @binding(6) var brdfLut: texture_2d<f32>;
@group(0) @binding(7) var linearClamp: sampler;
@group(0) @binding(8) var aoMap: texture_2d<f32>;
@group(0) @binding(9) var splatMap: texture_2d<f32>;
@group(0) @binding(10) var albedoArray: texture_2d_array<f32>;
@group(0) @binding(11) var detailArray: texture_2d_array<f32>;
@group(0) @binding(12) var repeatSampler: sampler;

fn shadowFactor(world: vec3f, normal: vec3f, viewDepth: f32) -> f32 {
  let count = i32(frame.params.x);
  var cascade = count;
  for (var i = 0; i < count; i++) {
    if (viewDepth < frame.splits[i]) { cascade = i; break; }
  }
  if (cascade >= count) { return 1.0; }
  // Normal-offset bias scaled with the cascade's texel size.
  let texel = frame.cascadeTexel[cascade];
  let biased = world + normal * texel * 1.4;
  let p = frame.cascades[cascade] * vec4f(biased, 1.0);
  let uv = vec2f(p.x * 0.5 + 0.5, 0.5 - p.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || p.z > 1.0) { return 1.0; }
  let size = vec2f(textureDimensions(shadowMap));
  let step = 1.0 / size;
  let depth = p.z - 0.0008;
  var sum = 0.0;
  // 5×5 PCF with a rotated grid to avoid banding.
  let angle = hash12(uv * size) * 6.2831;
  let rot = mat2x2f(cos(angle), sin(angle), -sin(angle), cos(angle));
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let o = rot * (vec2f(f32(x), f32(y)) * 0.85) * step;
      sum += textureSampleCompareLevel(shadowMap, shadowSampler, uv + o, cascade, depth);
    }
  }
  var s = sum / 25.0;
  // Fade out at the edge of the last cascade.
  if (cascade == count - 1) {
    s = mix(s, 1.0, smoothstep(frame.splits[cascade] * 0.85, frame.splits[cascade], viewDepth));
  }
  return s;
}

fn distributionGGX(nh: f32, rough: f32) -> f32 {
  let a = rough * rough;
  let a2 = a * a;
  let d = nh * nh * (a2 - 1.0) + 1.0;
  return a2 / (PI * d * d);
}

fn visibilitySmith(nv: f32, nl: f32, rough: f32) -> f32 {
  let a = rough * rough;
  let gv = nl * sqrt(nv * nv * (1.0 - a * a) + a * a);
  let gl = nv * sqrt(nl * nl * (1.0 - a * a) + a * a);
  return 0.5 / max(gv + gl, 1e-5);
}

fn fresnelSchlick(cosT: f32, f0: vec3f) -> vec3f {
  return f0 + (1.0 - f0) * pow(1.0 - cosT, 5.0);
}

fn heightFog(world: vec3f, color: vec3f) -> vec3f {
  let cam = frame.cameraPos.xyz;
  let ray = world - cam;
  let dist = length(ray);
  let density = frame.fog.x;
  let falloff = frame.fog.y;
  let dy = ray.y;
  let base = exp(-falloff * (cam.y - frame.fog.z));
  var integral = base;
  if (abs(dy) > 0.01) {
    integral = base * (1.0 - exp(-falloff * dy)) / (falloff * dy);
  }
  let amount = min(1.0 - exp(-density * dist * integral), frame.fog.w);
  let v = ray / max(dist, 1e-3);
  let sunAmount = pow(max(dot(v, frame.sunDir.xyz), 0.0), 8.0) * frame.fogColor.w;
  let fogC = frame.fogColor.rgb + frame.sunColor.rgb * sunAmount;
  return mix(color, fogC, amount);
}
