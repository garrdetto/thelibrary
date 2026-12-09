// Deferred lighting: sun (GGX + cascaded shadows) + image-based sky lighting + aerial fog + sky.
@group(1) @binding(0) var gAlbedo: texture_2d<f32>;
@group(1) @binding(1) var gNormal: texture_2d<f32>;
@group(1) @binding(2) var gMaterial: texture_2d<f32>;
@group(1) @binding(3) var gDepth: texture_depth_2d;
@group(1) @binding(4) var tAO: texture_2d<f32>;
@group(1) @binding(5) var tShadow: texture_depth_2d_array;
@group(1) @binding(6) var tSky: texture_2d<f32>;
@group(1) @binding(7) var sLinear: sampler;
@group(1) @binding(8) var sShadow: sampler_comparison;
@group(1) @binding(9) var tCover: texture_2d<f32>;   // cover.h: ground height over a cavity per 1 m column, -1000 in the open

// 0 in the open, 1 deep under rock: share of the 5 x 5 m around this point that has rock overhead
fn coverAt(wp: vec3f) -> f32 {
  let c = vec2i(floor(wp.xz + 256.0));
  if (any(c < vec2i(0)) || any(c > vec2i(511))) { return 0.0; }
  if (textureLoad(tCover, c, 0).r - wp.y < 0.75) { return 0.0; }
  var s = 0.0;
  for (var dz = -2; dz <= 2; dz++) {
    for (var dx = -2; dx <= 2; dx++) {
      let q = clamp(c + vec2i(dx, dz), vec2i(0), vec2i(511));
      s += select(0.0, 1.0, textureLoad(tCover, q, 0).r - wp.y >= 0.75);
    }
  }
  return s / 25.0;
}

@vertex fn vs(@builtin(vertex_index) vi: u32) -> FullscreenOut { return fullscreen(vi); }

fn skyRadiance(d: vec3f, lod: f32) -> vec3f {
  return textureSampleLevel(tSky, sLinear, dirToEquirect(d), lod).rgb * F.fog.w;
}

fn D_GGX(nh: f32, a: f32) -> f32 { let a2 = a * a; let d = nh * nh * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
fn V_Smith(nv: f32, nl: f32, a: f32) -> f32 {
  let a2 = a * a;
  let gv = nl * sqrt(nv * nv * (1.0 - a2) + a2);
  let gl = nv * sqrt(nl * nl * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
fn F_Schlick(f0: vec3f, vh: f32) -> vec3f { return f0 + (1.0 - f0) * pow(1.0 - vh, 5.0); }
fn envBRDFApprox(f0: vec3f, rough: f32, nv: f32) -> vec3f {   // Karis mobile approximation
  let c0 = vec4f(-1.0, -0.0275, -0.572, 0.022);
  let c1 = vec4f(1.0, 0.0425, 1.04, -0.04);
  let r = rough * c0 + c1;
  let a004 = min(r.x * r.x, exp2(-9.28 * nv)) * r.x + r.y;
  let ab = vec2f(-1.04, 1.04) * a004 + r.zw;
  return f0 * ab.x + ab.y;
}

const POISSON = array<vec2f, 16>(
  vec2f(-0.94201624, -0.39906216), vec2f(0.94558609, -0.76890725), vec2f(-0.094184101, -0.92938870), vec2f(0.34495938, 0.29387760),
  vec2f(-0.91588581, 0.45771432), vec2f(-0.81544232, -0.87912464), vec2f(-0.38277543, 0.27676845), vec2f(0.97484398, 0.75648379),
  vec2f(0.44323325, -0.97511554), vec2f(0.53742981, -0.47373420), vec2f(-0.26496911, -0.41893023), vec2f(0.79197514, 0.19090188),
  vec2f(-0.24188840, 0.99706507), vec2f(-0.81409955, 0.91437590), vec2f(0.19984126, 0.78641367), vec2f(0.14383161, -0.14100790));

fn shadowCascade(c: i32, wp: vec3f, rot: mat2x2f) -> f32 {
  let sp = F.shadowVP[c] * vec4f(wp, 1.0);
  let uv = sp.xy * vec2f(0.5, -0.5) + 0.5;
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || sp.z > 1.0) { return 1.0; }
  let texel = 1.0 / F.shadowParams.x;
  let radius = F.shadowParams.y * texel * (1.0 + f32(c) * 0.25) / (1.0 + f32(c));
  var s = 0.0;
  for (var k = 0; k < 16; k++) {
    let o = rot * POISSON[k] * radius;
    s += textureSampleCompareLevel(tShadow, sShadow, uv + o, c, sp.z);
  }
  return s / 16.0;
}

fn sunShadow(wp: vec3f, N: vec3f, viewDist: f32, px: vec2f) -> f32 {
  let L = F.sunDir.xyz;
  // normal offset scaled with cascade size
  var c = 0;
  for (var k = 0; k < 3; k++) { if (viewDist > F.cascadeSplits[k]) { c = k + 1; } }
  if (viewDist > F.cascadeSplits[3]) { return 1.0; }
  let nl = saturate(dot(N, L));
  let offset = N * (0.04 + 0.06 * f32(c)) * (1.0 + 2.0 * (1.0 - nl)) * (1.0 + f32(c));
  let ang = ign(px, F.params.z) * 2.0 * PI;
  let rot = mat2x2f(cos(ang), sin(ang), -sin(ang), cos(ang));
  var s = shadowCascade(c, wp + offset, rot);
  // blend into the next cascade near the edge
  let edge = F.cascadeSplits[c] * 0.9;
  if (c < 3 && viewDist > edge) {
    let t = (viewDist - edge) / (F.cascadeSplits[c] - edge);
    s = mix(s, shadowCascade(c + 1, wp + offset * 1.5, rot), t);
  }
  return s;
}

fn applyFog(col: vec3f, wp: vec3f, V: vec3f, dist: f32) -> vec3f {
  // exponential height fog with sun in-scattering (cheap aerial perspective)
  let dens = F.fog.x; let fall = F.fog.y;
  let h0 = F.camPos.y - F.fog.z;
  let dy = wp.y - F.camPos.y;
  var optical = dens * exp(-fall * h0) * dist;
  if (abs(dy) > 0.01) { optical *= (1.0 - exp(-fall * dy)) / (fall * dy); }
  let trans = exp(-optical);
  let cosT = dot(-V, F.sunDir.xyz);
  let g = 0.6;
  let phase = (1.0 - g * g) / (4.0 * PI * pow(1.0 + g * g - 2.0 * g * cosT, 1.5));
  let ambient = shIrradiance(vec3f(0.0, 1.0, 0.0)) / PI;
  let inscat = ambient * 0.9 + F.sunColor.rgb * F.sunDir.w * phase * 0.25;
  return col * trans + inscat * (1.0 - trans);
}

@fragment fn fs(i: FullscreenOut) -> @location(0) vec4f {
  let px = vec2i(i.pos.xy);
  let depth = textureLoad(gDepth, px, 0);
  let uv = i.uv;
  let wp = reconstructWorld(uv, select(depth, 1e-7, depth <= 0.0));
  let V = normalize(F.camPos.xyz - wp);
  if (i32(F.shadowParams.z) == 7) {
    let a0 = textureLoad(gAlbedo, px, 0);
    return vec4f(depth * 300.0, a0.r, f32(depth > 0.0), 1.0);
  }
  if (depth <= 0.0) {
    // sky: real HDRI including clouds and the sun disk
    let d = -V;
    var sky = skyRadiance(d, 0.0);
    // below the horizon: blend to fogged ground haze
    let haze = shIrradiance(vec3f(0, 1, 0)) / PI * 0.9;
    sky = mix(sky, haze, smoothstep(0.08, -0.05, d.y));
    if (i32(F.shadowParams.z) > 0) { return vec4f(0.2, 0.3, 0.5, 1.0); }
    return vec4f(sky, 1.0);
  }
  let g0 = textureLoad(gAlbedo, px, 0);
  let g1 = textureLoad(gNormal, px, 0);
  let g2 = textureLoad(gMaterial, px, 0);
  let albedo = g0.rgb; let matAO = g0.a;
  // gloss rule: g2.b is the share of normal gloss a surface may keep. 0 (ground, skin, hair, cloth, concrete, wood)
  // means no specular at all; metal and paint keep 15 %, read as roughness pulled 85 % of the way to fully rough.
  let glossShare = g2.b;
  let shiny = select(0.0, 1.0, glossShare > 0.001);
  let N = normalize(g1.xyz); let rough = 1.0 - glossShare * (1.0 - g1.w);
  let metal = g2.r * shiny;
  let ssao = textureSampleLevel(tAO, sLinear, uv, 0.0).r;
  let L = F.sunDir.xyz;
  let H = normalize(V + L);
  let nl = saturate(dot(N, L)); let nv = max(dot(N, V), 1e-4);
  let nh = saturate(dot(N, H)); let vh = saturate(dot(V, H));
  let a = rough * rough;
  let isTerrain = g2.a > 0.5;
  let f0 = mix(vec3f(select(0.04, 0.025, isTerrain)), albedo, metal);
  let dist = length(F.camPos.xyz - wp);
  var shadow = 1.0;
  if (nl > 0.0) { shadow = sunShadow(wp, N, dist, i.pos.xy); }
  // micro-shadowing from material AO (Chan 2018)
  let aoMicro = saturate(nl + 2.0 * matAO * matAO - 1.0);
  let Fv = F_Schlick(f0, vh) * shiny;
  let spec = D_GGX(nh, a) * V_Smith(nv, nl, a) * Fv;
  let diff = (1.0 - Fv) * (1.0 - metal) * albedo / PI;
  let sun = F.sunColor.rgb * F.sunDir.w;
  var col = (diff + spec) * sun * nl * shadow * aoMicro;
  // ambient: SH irradiance from the sky + bounce from the ground
  let ao = min(matAO, ssao);
  // under rock: the sky barely reaches in, so ambient and sky reflections fade with cover and only lamps light the drive
  let under = coverAt(wp);
  let skyVis = 1.0 - 0.985 * under;
  col *= 1.0 - under;
  let irr = shIrradiance(N) + shIrradiance(vec3f(0, 1, 0)) * 0.18 * saturate(-N.y * 0.5 + 0.5) * vec3f(0.9, 0.8, 0.7);
  col += irr * albedo * (1.0 - metal) / PI * ao * skyVis;
  // specular IBL from the sky mips (sun clamped out — it is handled analytically)
  let R = reflect(-V, N);
  let lod = rough * 8.0;
  var env = min(skyRadiance(R, lod), vec3f(F.fog.w * 6.0));
  let horizon = saturate(1.0 + dot(R, N));          // horizon occlusion
  env *= horizon * horizon;
  let specOcc = saturate(pow(nv + ao, exp2(-16.0 * a - 1.0)) - 1.0 + ao);
  // ground: dusty, porous surfaces scatter rather than mirror the sky
  col += env * envBRDFApprox(f0, rough, nv) * specOcc * select(1.0, 0.6, isTerrain) * shiny * skyVis;
  if (under > 0.0) {
    let n = i32(F.lightInfo.x);
    for (var k = 0; k < n; k++) {
      let lp = F.lights[k * 2]; let lc = F.lights[k * 2 + 1];
      let toL = lp.xyz - wp;
      let d2 = dot(toL, toL);
      if (d2 > lp.w * lp.w) { continue; }
      let Ld = toL * inverseSqrt(max(d2, 1e-4));
      let win = saturate(1.0 - pow(d2 / (lp.w * lp.w), 2.0));
      let atten = win * win / max(d2, 0.25);
      let nlL = saturate(dot(N, Ld));
      let HL = normalize(V + Ld);
      let specL = D_GGX(saturate(dot(N, HL)), a) * V_Smith(nv, nlL, a) * F_Schlick(f0, saturate(dot(V, HL))) * shiny;
      col += ((1.0 - metal) * albedo / PI + specL) * lc.rgb * lc.w * atten * nlL * under * mix(1.0, ssao, 0.5);
    }
  }
  // glowing surfaces (lamp lenses): material.g below 1 on meshes; terrain writes 1
  col += albedo * (1.0 - g2.g) * 60.0;
  let dbg = i32(F.shadowParams.z);
  if (dbg == 1) { return vec4f(albedo, 1.0); }
  if (dbg == 2) { return vec4f(N * 0.5 + 0.5, 1.0); }
  if (dbg == 3) { return vec4f(vec3f(ssao), 1.0); }
  if (dbg == 4) { return vec4f(vec3f(shadow), 1.0); }
  if (dbg == 5) { return vec4f(col, 1.0); }
  if (dbg == 6) { return vec4f(vec3f(rough, metal, matAO), 1.0); }
  col = applyFog(col, wp, V, dist);
  return vec4f(col, 1.0);
}
