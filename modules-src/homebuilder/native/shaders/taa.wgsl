struct TaaParams {
  /** x: 0 blend with clamped history, 1 start over, 2 accumulate evenly (capture); y: the current frame's weight when accumulating. */
  mode: vec4f,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var currentTexture: texture_2d<f32>;
@group(0) @binding(2) var historyTexture: texture_2d<f32>;
@group(0) @binding(3) var depthTexture: texture_depth_2d;
@group(0) @binding(4) var historySampler: sampler;
@group(0) @binding(5) var<uniform> taa: TaaParams;

fn toYCoCg(c: vec3f) -> vec3f {
  return vec3f(dot(c, vec3f(0.25, 0.5, 0.25)), dot(c, vec3f(0.5, 0.0, -0.5)), dot(c, vec3f(-0.25, 0.5, -0.25)));
}

fn fromYCoCg(c: vec3f) -> vec3f {
  return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z);
}

/** Compresses bright samples so one hot pixel cannot dominate the resolve (Karis). */
fn tonemapWeight(c: vec3f) -> f32 {
  return 1.0 / (1.0 + luminance(c));
}

fn loadCurrent(p: vec2i, size: vec2i) -> vec3f {
  return textureLoad(currentTexture, clamp(p, vec2i(0), size - 1), 0).rgb;
}

/** Five-tap Catmull-Rom history fetch: sharper than bilinear, so the image does not soften over frames. */
fn sampleHistory(uv: vec2f, size: vec2f) -> vec3f {
  let position = uv * size;
  let centre = floor(position - 0.5) + 0.5;
  let f = position - centre;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let offset12 = w2 / w12;
  let t0 = (centre - 1.0) / size;
  let t3 = (centre + 2.0) / size;
  let t12 = (centre + offset12) / size;
  var result = vec3f(0.0);
  result += textureSampleLevel(historyTexture, historySampler, vec2f(t12.x, t0.y), 0.0).rgb * w12.x * w0.y;
  result += textureSampleLevel(historyTexture, historySampler, vec2f(t0.x, t12.y), 0.0).rgb * w0.x * w12.y;
  result += textureSampleLevel(historyTexture, historySampler, vec2f(t12.x, t12.y), 0.0).rgb * w12.x * w12.y;
  result += textureSampleLevel(historyTexture, historySampler, vec2f(t3.x, t12.y), 0.0).rgb * w3.x * w12.y;
  result += textureSampleLevel(historyTexture, historySampler, vec2f(t12.x, t3.y), 0.0).rgb * w12.x * w3.y;
  let weight = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(result / weight, vec3f(0.0));
}

@fragment
fn fs_taa(in: FullscreenOut) -> @location(0) vec4f {
  let pixel = vec2i(in.position.xy);
  let size = vec2i(textureDimensions(currentTexture));
  let current = loadCurrent(pixel, size);
  if (taa.mode.x > 0.5 && taa.mode.x < 1.5) { return vec4f(current, 1.0); }

  var closestDepth = 1.0;
  var closest = pixel;
  var m1 = vec3f(0.0);
  var m2 = vec3f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let p = pixel + vec2i(x, y);
      let c = toYCoCg(loadCurrent(p, size));
      m1 += c;
      m2 += c * c;
      let d = textureLoad(depthTexture, clamp(p, vec2i(0), size - 1), 0);
      if (d < closestDepth) {
        closestDepth = d;
        closest = p;
      }
    }
  }
  let sizeF = vec2f(size);
  let uv = (vec2f(closest) + 0.5) / sizeF;
  let world = worldFromDepth(frame.invViewProj, uv, closestDepth);
  let previous = frame.prevViewProj * vec4f(world, 1.0);
  let previousNdc = previous.xy / previous.w;
  let unjitter = vec2f(frame.jitter.x * 0.5, -frame.jitter.y * 0.5);
  let reprojected = vec2f(previousNdc.x * 0.5 + 0.5, 0.5 - previousNdc.y * 0.5) + (in.position.xy - (vec2f(closest) + 0.5)) / sizeF + unjitter;
  if (any(reprojected < vec2f(0.0)) || any(reprojected > vec2f(1.0))) { return vec4f(current, 1.0); }
  var history = sampleHistory(reprojected, sizeF);

  if (taa.mode.x > 1.5) {
    return vec4f(mix(history, current, taa.mode.y), 1.0);
  }

  let mean = m1 / 9.0;
  let sigma = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
  let lo = mean - sigma * 1.25;
  let hi = mean + sigma * 1.25;
  let h = toYCoCg(history);
  let centre = (lo + hi) * 0.5;
  let extent = max((hi - lo) * 0.5, vec3f(1e-5));
  let offset = h - centre;
  let units = abs(offset / extent);
  let reach = max(units.x, max(units.y, units.z));
  if (reach > 1.0) { history = fromYCoCg(centre + offset / reach); }

  let motion = length((reprojected - (in.position.xy / sizeF)) * sizeF);
  let alpha = mix(0.07, 0.2, clamp(motion / 8.0, 0.0, 1.0));
  let wc = tonemapWeight(current) * alpha;
  let wh = tonemapWeight(history) * (1.0 - alpha);
  return vec4f((current * wc + history * wh) / max(wc + wh, 1e-5), 1.0);
}
