// Bloom: soft-threshold prefilter, 13-tap downsample chain, tent-filter upsample added back up the chain.
struct BloomParams {
  texel: vec4f,   // 1/width, 1/height of the source, threshold, knee
};

@group(0) @binding(0) var<uniform> bloom: BloomParams;
@group(0) @binding(1) var bloomSrc: texture_2d<f32>;
@group(0) @binding(2) var bloomSampler: sampler;

fn downsample13(uv: vec2f) -> vec3f {
  let t = bloom.texel.xy;
  let a = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(-2.0, -2.0), 0.0).rgb;
  let b = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(0.0, -2.0), 0.0).rgb;
  let c = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(2.0, -2.0), 0.0).rgb;
  let d = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(-2.0, 0.0), 0.0).rgb;
  let e = textureSampleLevel(bloomSrc, bloomSampler, uv, 0.0).rgb;
  let f = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(2.0, 0.0), 0.0).rgb;
  let g = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(-2.0, 2.0), 0.0).rgb;
  let h = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(0.0, 2.0), 0.0).rgb;
  let i = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(2.0, 2.0), 0.0).rgb;
  let j = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(-1.0, -1.0), 0.0).rgb;
  let k = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(1.0, -1.0), 0.0).rgb;
  let l = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(-1.0, 1.0), 0.0).rgb;
  let m = textureSampleLevel(bloomSrc, bloomSampler, uv + t * vec2f(1.0, 1.0), 0.0).rgb;
  return e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
}

@fragment
fn fs_bloom_prefilter(in: FullscreenOut) -> @location(0) vec4f {
  let c = downsample13(in.uv);
  let brightness = max(c.r, max(c.g, c.b));
  let knee = bloom.texel.w;
  var soft = brightness - bloom.texel.z + knee;
  soft = clamp(soft, 0.0, 2.0 * knee);
  soft = soft * soft / (4.0 * knee + 1e-4);
  let contrib = max(soft, brightness - bloom.texel.z) / max(brightness, 1e-4);
  // Clamp fireflies (sun glints on glass) before they spread.
  return vec4f(min(c * contrib, vec3f(64.0)), 1.0);
}

@fragment
fn fs_bloom_down(in: FullscreenOut) -> @location(0) vec4f {
  return vec4f(downsample13(in.uv), 1.0);
}

@fragment
fn fs_bloom_up(in: FullscreenOut) -> @location(0) vec4f {
  let t = bloom.texel.xy;
  var c = textureSampleLevel(bloomSrc, bloomSampler, in.uv, 0.0).rgb * 4.0;
  c += (textureSampleLevel(bloomSrc, bloomSampler, in.uv + vec2f(-t.x, 0.0), 0.0).rgb + textureSampleLevel(bloomSrc, bloomSampler, in.uv + vec2f(t.x, 0.0), 0.0).rgb +
        textureSampleLevel(bloomSrc, bloomSampler, in.uv + vec2f(0.0, -t.y), 0.0).rgb + textureSampleLevel(bloomSrc, bloomSampler, in.uv + vec2f(0.0, t.y), 0.0).rgb) * 2.0;
  c += textureSampleLevel(bloomSrc, bloomSampler, in.uv + t, 0.0).rgb + textureSampleLevel(bloomSrc, bloomSampler, in.uv - t, 0.0).rgb +
       textureSampleLevel(bloomSrc, bloomSampler, in.uv + vec2f(t.x, -t.y), 0.0).rgb + textureSampleLevel(bloomSrc, bloomSampler, in.uv + vec2f(-t.x, t.y), 0.0).rgb;
  return vec4f(c / 16.0, 1.0);
}
