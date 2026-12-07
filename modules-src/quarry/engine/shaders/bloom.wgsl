// Physically-based bloom: 13-tap downsample (Karis average on first level) + tent upsample.
@group(1) @binding(0) var tSrc: texture_2d<f32>;
@group(1) @binding(1) var sLin: sampler;
struct BP { texel: vec2f, firstLevel: f32, radius: f32 };
@group(1) @binding(2) var<uniform> P: BP;

@vertex fn vs(@builtin(vertex_index) vi: u32) -> FullscreenOut { return fullscreen(vi); }

fn s(uv: vec2f) -> vec3f { return textureSampleLevel(tSrc, sLin, uv, 0.0).rgb; }
fn karis(c: vec3f) -> f32 { return 1.0 / (1.0 + luminance(c)); }

@fragment fn fsDown(i: FullscreenOut) -> @location(0) vec4f {
  let t = P.texel; let uv = i.uv;
  let a = s(uv + t * vec2f(-2, -2)); let b = s(uv + t * vec2f(0, -2)); let c = s(uv + t * vec2f(2, -2));
  let d = s(uv + t * vec2f(-2, 0)); let e = s(uv); let f = s(uv + t * vec2f(2, 0));
  let g = s(uv + t * vec2f(-2, 2)); let h = s(uv + t * vec2f(0, 2)); let ii = s(uv + t * vec2f(2, 2));
  let j = s(uv + t * vec2f(-1, -1)); let k = s(uv + t * vec2f(1, -1)); let l = s(uv + t * vec2f(-1, 1)); let m = s(uv + t * vec2f(1, 1));
  var r: vec3f;
  if (P.firstLevel > 0.5) {
    let g0 = (a + b + d + e) * 0.25; let g1 = (b + c + e + f) * 0.25; let g2 = (d + e + g + h) * 0.25;
    let g3 = (e + f + h + ii) * 0.25; let g4 = (j + k + l + m) * 0.25;
    let w0 = karis(g0) * 0.125; let w1 = karis(g1) * 0.125; let w2 = karis(g2) * 0.125; let w3 = karis(g3) * 0.125; let w4 = karis(g4) * 0.5;
    r = (g0 * w0 + g1 * w1 + g2 * w2 + g3 * w3 + g4 * w4) / (w0 + w1 + w2 + w3 + w4);
  } else {
    r = e * 0.125 + (a + c + g + ii) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  return vec4f(max(r, vec3f(0.0)), 1.0);
}

@fragment fn fsUp(i: FullscreenOut) -> @location(0) vec4f {
  let t = P.texel * P.radius; let uv = i.uv;
  var r = s(uv) * 4.0;
  r += (s(uv + vec2f(-t.x, 0)) + s(uv + vec2f(t.x, 0)) + s(uv + vec2f(0, -t.y)) + s(uv + vec2f(0, t.y))) * 2.0;
  r += s(uv + vec2f(-t.x, -t.y)) + s(uv + vec2f(t.x, -t.y)) + s(uv + vec2f(-t.x, t.y)) + s(uv + vec2f(t.x, t.y));
  return vec4f(r / 16.0, 1.0);
}
