struct IblParams {
  sunDir: vec4f,
  size: vec4f,
  sky: SkyParams,
};

@group(0) @binding(0) var<uniform> params: IblParams;
@group(0) @binding(1) var source: texture_cube<f32>;
@group(0) @binding(2) var sourceSampler: sampler;
@group(0) @binding(3) var outputCube: texture_storage_2d_array<rgba16float, write>;
@group(0) @binding(4) var panorama: texture_2d<f32>;
@group(0) @binding(5) var panoramaSampler: sampler;

fn texelDirection(id: vec3u) -> vec3f {
  let size = params.size.x;
  let uv = (vec2f(id.xy) + 0.5) / size;
  return cubeDirection(id.z, uv);
}

@compute @workgroup_size(8, 8, 1)
fn environment(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= params.size.x || f32(id.y) >= params.size.x) { return; }
  let direction = texelDirection(id);
  let radiance = skyRadiance(panorama, panoramaSampler, direction, normalize(params.sunDir.xyz), params.sky, params.size.y);
  textureStore(outputCube, id.xy, id.z, vec4f(min(radiance, vec3f(64.0)), 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn irradiance(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= params.size.x || f32(id.y) >= params.size.x) { return; }
  let n = texelDirection(id);
  let basis = tangentBasis(n);
  var sum = vec3f(0.0);
  var count = 0.0;
  let steps = 48u;
  for (var i = 0u; i < steps; i++) {
    let phi = 2.0 * PI * (f32(i) + 0.5) / f32(steps);
    for (var j = 0u; j < steps / 2u; j++) {
      let theta = 0.5 * PI * (f32(j) + 0.5) / f32(steps / 2u);
      let local = vec3f(sin(theta) * cos(phi), sin(theta) * sin(phi), cos(theta));
      let sample = textureSampleLevel(source, sourceSampler, basis * local, params.size.z).rgb;
      sum += sample * cos(theta) * sin(theta);
      count += 1.0;
    }
  }
  textureStore(outputCube, id.xy, id.z, vec4f(PI * sum / count, 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn prefilter(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= params.size.x || f32(id.y) >= params.size.x) { return; }
  let n = texelDirection(id);
  let roughness = params.size.y;
  if (roughness < 0.01) {
    textureStore(outputCube, id.xy, id.z, vec4f(textureSampleLevel(source, sourceSampler, n, 0.0).rgb, 1.0));
    return;
  }
  let sampleCount = 192u;
  let sourceSize = params.size.w;
  var sum = vec3f(0.0);
  var weight = 0.0;
  for (var i = 0u; i < sampleCount; i++) {
    let h = importanceSampleGGX(hammersley(i, sampleCount), n, roughness);
    let l = normalize(2.0 * dot(n, h) * h - n);
    let nDotL = dot(n, l);
    if (nDotL > 0.0) {
      let nDotH = max(dot(n, h), 0.0);
      let pdf = distributionGGX(nDotH, roughness) * 0.25 + 1e-4;
      let texelSolidAngle = 4.0 * PI / (6.0 * sourceSize * sourceSize);
      let sampleSolidAngle = 1.0 / (f32(sampleCount) * pdf);
      let level = clamp(0.5 * log2(sampleSolidAngle / texelSolidAngle) + 1.0, 0.0, params.size.z);
      sum += textureSampleLevel(source, sourceSampler, l, level).rgb * nDotL;
      weight += nDotL;
    }
  }
  textureStore(outputCube, id.xy, id.z, vec4f(sum / max(weight, 1e-4), 1.0));
}

@compute @workgroup_size(8, 8, 1)
fn downsample(@builtin(global_invocation_id) id: vec3u) {
  if (f32(id.x) >= params.size.x || f32(id.y) >= params.size.x) { return; }
  let direction = texelDirection(id);
  textureStore(outputCube, id.xy, id.z, vec4f(textureSampleLevel(source, sourceSampler, direction, 0.0).rgb, 1.0));
}
