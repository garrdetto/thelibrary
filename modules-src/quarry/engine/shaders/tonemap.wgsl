// Final composite: exposure, bloom, AgX tonemapping, contrast-adaptive sharpening, grain, sRGB encode.
@group(1) @binding(0) var tHdr: texture_2d<f32>;
@group(1) @binding(1) var tBloom: texture_2d<f32>;
@group(1) @binding(2) var sLin: sampler;

@vertex fn vs(@builtin(vertex_index) vi: u32) -> FullscreenOut { return fullscreen(vi); }

// AgX (Sobotka), polynomial fit by Benjamin Wrensch
fn agxContrast(x: vec3f) -> vec3f {
  let x2 = x * x; let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}
fn agx(c: vec3f) -> vec3f {
  let m = mat3x3f(vec3f(0.842479062253094, 0.0423282422610123, 0.0423756549057051),
                  vec3f(0.0784335999999992, 0.878468636469772, 0.0784336),
                  vec3f(0.0792237451477643, 0.0791661274605434, 0.879142973793104));
  let minEv = -12.47393; let maxEv = 4.026069;
  var v = m * c;
  v = clamp(log2(max(v, vec3f(1e-10))), vec3f(minEv), vec3f(maxEv));
  v = (v - minEv) / (maxEv - minEv);
  return agxContrast(v);
}
fn agxEotf(c: vec3f) -> vec3f {
  let mi = mat3x3f(vec3f(1.19687900512017, -0.0528968517574562, -0.0529716355144438),
                   vec3f(-0.0980208811401368, 1.15190312990417, -0.0980434501171241),
                   vec3f(-0.0990297440797205, -0.0989611768448433, 1.15107367264116));
  return pow(max(mi * c, vec3f(0.0)), vec3f(2.2));   // back to linear
}
fn agxLook(c: vec3f) -> vec3f {   // "punchy" look: a little more saturation & contrast
  let l = luminance(c);
  let o = pow(c, vec3f(1.12));
  return l + 1.15 * (o - l);
}
fn srgbOetf(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

@fragment fn fs(i: FullscreenOut) -> @location(0) vec4f {
  let exposure = F.params.w;
  let t = 1.0 / vec2f(textureDimensions(tHdr));
  let uv = i.uv;
  // contrast-adaptive sharpening (AMD CAS-lite) to recover detail lost to TAA
  let c = textureSampleLevel(tHdr, sLin, uv, 0.0).rgb;
  let n = textureSampleLevel(tHdr, sLin, uv + vec2f(0, -t.y), 0.0).rgb;
  let s = textureSampleLevel(tHdr, sLin, uv + vec2f(0, t.y), 0.0).rgb;
  let e = textureSampleLevel(tHdr, sLin, uv + vec2f(t.x, 0), 0.0).rgb;
  let w = textureSampleLevel(tHdr, sLin, uv + vec2f(-t.x, 0), 0.0).rgb;
  let mn = min(c, min(min(n, s), min(e, w))); let mx = max(c, max(max(n, s), max(e, w)));
  let amp = sqrt(clamp(min(mn, 2.0 - mx) / max(mx, vec3f(1e-4)), vec3f(0.0), vec3f(1.0)));
  let wgt = -amp * 0.16;
  var col = (c + (n + s + e + w) * wgt) / (1.0 + 4.0 * wgt);
  col = max(col, vec3f(0.0));
  let bloom = textureSampleLevel(tBloom, sLin, uv, 0.0).rgb;
  col = mix(col, bloom, 0.045);
  col *= exposure;
  var o = agxEotf(agxLook(agx(col)));
  // vignette + subtle film grain (breaks banding at 8 bit)
  let vd = length((uv - 0.5) * vec2f(1.0, 0.8));
  o *= mix(1.0, 0.78, smoothstep(0.35, 0.95, vd));
  o = srgbOetf(clamp(o, vec3f(0.0), vec3f(1.0)));
  o += (hash21(i.pos.xy + fract(F.params.x) * 97.0) - 0.5) / 255.0;
  return vec4f(o, 1.0);
}
