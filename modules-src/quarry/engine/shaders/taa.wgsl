// Temporal anti-aliasing: reprojected history, YCoCg variance clipping, Catmull-Rom history fetch.
@group(1) @binding(0) var tCur: texture_2d<f32>;
@group(1) @binding(1) var tHist: texture_2d<f32>;
@group(1) @binding(2) var tVel: texture_2d<f32>;
@group(1) @binding(3) var gDepth: texture_depth_2d;
@group(1) @binding(4) var sLin: sampler;

@vertex fn vs(@builtin(vertex_index) vi: u32) -> FullscreenOut { return fullscreen(vi); }

fn rgb2ycocg(c: vec3f) -> vec3f {
  return vec3f(0.25 * c.r + 0.5 * c.g + 0.25 * c.b, 0.5 * c.r - 0.5 * c.b, -0.25 * c.r + 0.5 * c.g - 0.25 * c.b);
}
fn ycocg2rgb(c: vec3f) -> vec3f { return vec3f(c.x + c.y - c.z, c.x + c.z, c.x - c.y - c.z); }
fn tonemapW(c: vec3f) -> vec3f { return c / (1.0 + luminance(c)); }
fn untonemapW(c: vec3f) -> vec3f { return c / max(1.0 - luminance(c), 1e-4); }

fn catmull(uv: vec2f) -> vec3f {
  let size = F.screen.xy;
  let sp = uv * size;
  let tc = floor(sp - 0.5) + 0.5;
  let f = sp - tc;
  let w0 = f * (-0.5 + f * (1.0 - 0.5 * f));
  let w1 = 1.0 + f * f * (-2.5 + 1.5 * f);
  let w2 = f * (0.5 + f * (2.0 - 1.5 * f));
  let w3 = f * f * (-0.5 + 0.5 * f);
  let w12 = w1 + w2;
  let tc0 = (tc - 1.0) / size; let tc3 = (tc + 2.0) / size;
  let tc12 = (tc + w2 / w12) / size;
  var r = textureSampleLevel(tHist, sLin, vec2f(tc12.x, tc0.y), 0.0).rgb * (w12.x * w0.y);
  r += textureSampleLevel(tHist, sLin, vec2f(tc0.x, tc12.y), 0.0).rgb * (w0.x * w12.y);
  r += textureSampleLevel(tHist, sLin, vec2f(tc12.x, tc12.y), 0.0).rgb * (w12.x * w12.y);
  r += textureSampleLevel(tHist, sLin, vec2f(tc3.x, tc12.y), 0.0).rgb * (w3.x * w12.y);
  r += textureSampleLevel(tHist, sLin, vec2f(tc12.x, tc3.y), 0.0).rgb * (w12.x * w3.y);
  let wsum = w12.x * w0.y + w0.x * w12.y + w12.x * w12.y + w3.x * w12.y + w12.x * w3.y;
  return max(r / wsum, vec3f(0.0));
}

@fragment fn fs(i: FullscreenOut) -> @location(0) vec4f {
  let px = vec2i(i.pos.xy);
  let maxp = vec2i(F.screen.xy) - 1;
  // velocity of the closest depth in 3x3 (keeps edges of moving objects clean)
  var best = vec2i(0); var bd = -1.0;
  var m1 = vec3f(0.0); var m2 = vec3f(0.0);
  var cur = vec3f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let q = clamp(px + vec2i(x, y), vec2i(0), maxp);
      let d = textureLoad(gDepth, q, 0);
      if (d > bd) { bd = d; best = q; }
      let c = rgb2ycocg(tonemapW(textureLoad(tCur, q, 0).rgb));
      m1 += c; m2 += c * c;
      if (x == 0 && y == 0) { cur = c; }
    }
  }
  let vel = textureLoad(tVel, best, 0).xy;
  let prevUV = i.uv - vel;
  if (F.params.z < 1.0 || any(prevUV < vec2f(0.0)) || any(prevUV > vec2f(1.0))) {
    return vec4f(untonemapW(ycocg2rgb(cur)), 1.0);
  }
  let mean = m1 / 9.0;
  let sd = sqrt(max(m2 / 9.0 - mean * mean, vec3f(0.0)));
  let gamma = 1.1;
  let mn = mean - gamma * sd; let mx = mean + gamma * sd;
  var hist = rgb2ycocg(tonemapW(catmull(prevUV)));
  // clip towards the mean (AABB clip)
  let c = 0.5 * (mx + mn); let e = 0.5 * (mx - mn) + 1e-4;
  let v = hist - c; let unit = abs(v / e);
  let ma = max(unit.x, max(unit.y, unit.z));
  if (ma > 1.0) { hist = c + v / ma; }
  // less history when moving fast (less smearing)
  let speed = length(vel * F.screen.xy);
  let alpha = mix(0.08, 0.25, saturate(speed / 20.0));
  let res = mix(hist, cur, alpha);
  return vec4f(untonemapW(ycocg2rgb(res)), 1.0);
}
