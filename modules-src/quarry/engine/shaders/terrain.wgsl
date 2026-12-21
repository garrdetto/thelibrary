// Terrain G-buffer pass: triplanar + height-blended scanned materials.
@group(1) @binding(0) var tAlbedo: texture_2d_array<f32>;   // rgb albedo, a = height
@group(1) @binding(1) var tNormal: texture_2d_array<f32>;   // BC5 rg
@group(1) @binding(2) var tArm: texture_2d_array<f32>;      // ao, rough, metal
@group(1) @binding(3) var sAniso: sampler;
@group(1) @binding(4) var tImprint: texture_2d<f32>;      // r: tyre / track ruts, 128 = undisturbed, +-0.1 m; g: compaction
@group(1) @binding(5) var sClamp: sampler;

struct VIn { @location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) w0: vec4f, @location(3) w1: vec4f };
struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) wpos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) w0: vec4f,
  @location(3) w1: vec4f,
  @location(4) cur: vec4f,
  @location(5) prev: vec4f,
};

@vertex fn vs(v: VIn) -> VOut {
  var o: VOut;
  o.clip = F.viewProj * vec4f(v.pos, 1.0);
  o.wpos = v.pos; o.nrm = v.nrm; o.w0 = v.w0; o.w1 = v.w1;
  o.cur = F.viewProjNoJitter * vec4f(v.pos, 1.0);
  o.prev = F.prevViewProj * vec4f(v.pos, 1.0);
  return o;
}

struct GOut {
  @location(0) albedo: vec4f,    // rgb albedo, a = material AO
  @location(1) normal: vec4f,    // xyz world normal, w = roughness
  @location(2) material: vec4f,  // r metal, g specular occlusion, b unused, a = 1 terrain flag
  @location(3) velocity: vec2f,
};

// how readily each material takes an imprint (grass, dirt, limestone, granite, gravel, rubble, marble, copper ore)
const SOFT = array<f32, 8>(0.75, 1.0, 0.12, 0.04, 0.9, 0.45, 0.1, 0.04);
// roughness floor per material: soils and gravel are matte, rock faces may keep a little sheen
const ROUGH_MIN = array<f32, 8>(0.82, 0.8, 0.62, 0.55, 0.78, 0.7, 0.6, 0.58);
// texture layer each material samples: marble reuses the limestone scan, copper ore the granite one
const TEXL = array<i32, 8>(0, 1, 2, 3, 4, 5, 2, 3);

fn imprintH(p: vec2f) -> f32 {
  let uv = (p + 256.0) / 512.0;
  return (textureSampleLevel(tImprint, sClamp, uv, 0.0).r - 0.50196) * 0.2;
}
// how many passes have ironed the ground here: 0 loose, about 0.2 after one pass, 0.8 after eight
fn imprintC(p: vec2f) -> f32 {
  let uv = (p + 256.0) / 512.0;
  return textureSampleLevel(tImprint, sClamp, uv, 0.0).g;
}

// cellular grit: pebbles / clods (F1 distance -> dome height, per-cell tint)
fn grit(p: vec2f) -> vec3f {
  let i = floor(p); let f = fract(p);
  var best = 9.0; var cell = vec2f(0.0);
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      let h = vec2f(hash21(i + o), hash21(i + o + 17.3));
      let d = length(o + h - f);
      if (d < best) { best = d; cell = i + o; }
    }
  }
  let size = 0.35 + 0.4 * hash21(cell + 3.7);
  let dome = sqrt(max(0.0, 1.0 - (best / size) * (best / size)));
  return vec3f(dome, hash21(cell + 9.1), best);
}

// metres per texture repeat for each material (grass, dirt, quarry wall, rock face, gravel, rubble)
const TILE = array<f32, 8>(5.0, 3.5, 7.0, 6.0, 4.0, 4.5, 5.0, 5.5);

struct Mat { albedo: vec3f, height: f32, n: vec3f, ao: f32, rough: f32 };

fn sampleMat(mid: i32, p: vec3f, N: vec3f, bw: vec3f, dpx: vec3f, dpy: vec3f) -> Mat {
  let s = 1.0 / TILE[mid];
  let id = TEXL[mid];
  // rotate each projection a bit per material to avoid aligned seams
  var m: Mat;
  m.albedo = vec3f(0.0); m.height = 0.0; m.ao = 0.0; m.rough = 0.0;
  var nsum = vec3f(0.0);
  let axisSign = sign(N);
  if (bw.x > 0.01) {
    let uv = p.zy * s;
    let a = textureSampleGrad(tAlbedo, sAniso, uv, id, dpx.zy * s, dpy.zy * s);
    var tn = textureSampleGrad(tNormal, sAniso, uv, id, dpx.zy * s, dpy.zy * s).xy * 2.0 - 1.0;
    let r = textureSampleGrad(tArm, sAniso, uv, id, dpx.zy * s, dpy.zy * s);
    tn.x *= axisSign.x;
    let tz = sqrt(saturate(1.0 - dot(tn, tn)));
    nsum += vec3f(tn.xy + N.zy, abs(tz) * N.x).zyx * bw.x;
    m.albedo += a.rgb * bw.x; m.height += a.a * bw.x; m.ao += r.r * bw.x; m.rough += r.g * bw.x;
  }
  if (bw.y > 0.01) {
    let uv = p.xz * s;
    let a = textureSampleGrad(tAlbedo, sAniso, uv, id, dpx.xz * s, dpy.xz * s);
    var tn = textureSampleGrad(tNormal, sAniso, uv, id, dpx.xz * s, dpy.xz * s).xy * 2.0 - 1.0;
    let r = textureSampleGrad(tArm, sAniso, uv, id, dpx.xz * s, dpy.xz * s);
    tn.x *= axisSign.y;
    let tz = sqrt(saturate(1.0 - dot(tn, tn)));
    nsum += vec3f(tn.xy + N.xz, abs(tz) * N.y).xzy * bw.y;
    m.albedo += a.rgb * bw.y; m.height += a.a * bw.y; m.ao += r.r * bw.y; m.rough += r.g * bw.y;
  }
  if (bw.z > 0.01) {
    let uv = p.xy * s;
    let a = textureSampleGrad(tAlbedo, sAniso, uv, id, dpx.xy * s, dpy.xy * s);
    var tn = textureSampleGrad(tNormal, sAniso, uv, id, dpx.xy * s, dpy.xy * s).xy * 2.0 - 1.0;
    let r = textureSampleGrad(tArm, sAniso, uv, id, dpx.xy * s, dpy.xy * s);
    tn.x *= -axisSign.z;
    let tz = sqrt(saturate(1.0 - dot(tn, tn)));
    nsum += vec3f(tn.xy + N.xy, abs(tz) * N.z) * bw.z;
    m.albedo += a.rgb * bw.z; m.height += a.a * bw.z; m.ao += r.r * bw.z; m.rough += r.g * bw.z;
  }
  m.n = normalize(nsum);
  if (mid == 6) {   // marble: near-white stone with soft grey veining that wanders through the block
    let l = dot(m.albedo, vec3f(0.2126, 0.7152, 0.0722));
    let warp = fbm2(p.xz * 0.21 + p.y * 0.13) * 6.0 + fbm2(p.zy * 0.33) * 3.0;
    let vein = 1.0 - smoothstep(0.0, 0.09, abs(sin(p.x * 0.55 + p.y * 1.1 - p.z * 0.35 + warp)));
    let fine = 1.0 - smoothstep(0.0, 0.05, abs(sin(p.x * 2.1 - p.z * 1.7 + p.y * 0.9 + warp * 2.0)));
    var c = vec3f(0.86, 0.85, 0.82) * (0.9 + 0.25 * (l - 0.45));
    c = mix(c, vec3f(0.5, 0.51, 0.53), 0.75 * vein + 0.3 * fine);
    m.albedo = c;
  }
  if (mid == 7) {   // copper ore: dark host rock stained malachite green and rust, with brassy specks of sulphide
    let l = dot(m.albedo, vec3f(0.2126, 0.7152, 0.0722));
    let st = fbm2(p.xz * 0.5 + p.y * 0.4);
    let st2 = fbm2(p.zy * 0.7 + 3.3);
    var c = vec3f(l) * vec3f(0.62, 0.64, 0.62);
    c = mix(c, vec3f(0.12, 0.42, 0.30), smoothstep(0.45, 0.75, st) * 0.85);
    c = mix(c, vec3f(0.45, 0.24, 0.12), smoothstep(0.55, 0.8, st2) * 0.6);
    let fleck = step(0.93, hash21(floor(p.xz * 9.0 + p.y * 5.0)));
    c = mix(c, vec3f(0.78, 0.62, 0.28), fleck * 0.8);
    m.albedo = c;
  }
  if (id == 5) {   // blasted rock is freshly broken limestone: strip the moss/lichen colour from the scan
    let l = dot(m.albedo, vec3f(0.2126, 0.7152, 0.0722));
    m.albedo = mix(vec3f(l) * vec3f(1.06, 1.02, 0.95) * 1.15, m.albedo, 0.18);
  }
  if (id == 4) {   // haul-road gravel scan is warm; pull it toward crushed limestone grey
    let l = dot(m.albedo, vec3f(0.2126, 0.7152, 0.0722));
    m.albedo = mix(vec3f(l) * vec3f(1.02, 1.0, 0.96), m.albedo, 0.35);
  }
  return m;
}

var<private> g_tb: f32;
fn t_b(w: array<f32, 8>, a: i32, b: i32) -> f32 { return g_tb; }

@fragment fn fs(i: VOut, @builtin(front_facing) ff: bool) -> GOut {
  var N = normalize(i.nrm);
  let p = i.wpos;
  let dpx = dpdx(p);
  let dpy = dpdy(p);
  var w = array<f32, 8>(i.w0.x, i.w0.y, i.w0.z, i.w0.w, i.w1.x, i.w1.y, i.w1.z, i.w1.w);
  // grass/topsoil only survives on gentle slopes; steeper soil shows bare dirt
  let flat = smoothstep(0.62, 0.86, N.y);
  w[1] += w[0] * (1.0 - flat);
  w[0] *= flat;
  // noisy breakup so material borders aren't straight lines
  let br = fbm2(p.xz * 0.35);
  w[0] *= 0.6 + 0.8 * br;
  w[5] *= 0.6 + 0.8 * (1.0 - br);
  // pick the two strongest materials
  var a = 0; var b = 1;
  if (w[b] > w[a]) { a = 1; b = 0; }
  for (var k = 2; k < 8; k++) {
    if (w[k] > w[a]) { b = a; a = k; } else if (w[k] > w[b]) { b = k; }
  }
  var bw = pow(abs(N), vec3f(6.0));
  bw /= (bw.x + bw.y + bw.z);
  let ma = sampleMat(a, p, N, bw, dpx, dpy);
  var res = ma;
  g_tb = 0.0;
  if (w[b] > 0.02) {
    let mb = sampleMat(b, p, N, bw, dpx, dpy);
    // height blend: the higher surface wins near the border
    let ha = ma.height + w[a]; let hb = mb.height + w[b];
    let depth = 0.12;
    let mx = max(ha, hb) - depth;
    let ba = max(ha - mx, 0.0); let bb = max(hb - mx, 0.0);
    let t = bb / (ba + bb);
    g_tb = t;
    res.albedo = mix(ma.albedo, mb.albedo, t);
    res.n = normalize(mix(ma.n, mb.n, t));
    res.ao = mix(ma.ao, mb.ao, t);
    res.rough = mix(ma.rough, mb.rough, t);
  }
  let dist = length(F.camPos.xyz - p);
  // ---- close-range detail: the same scan re-sampled at 3.3x frequency (top projection) ----
  let near = 1.0 - smoothstep(14.0, 38.0, dist);
  let soft = SOFT[a] * (1.0 - t_b(w, a, b)) + SOFT[b] * t_b(w, a, b);
  if (near > 0.01 && N.y > 0.35) {
    let ds = 3.3 / TILE[a];
    let la = TEXL[a];
    let duv = p.xz * ds + vec2f(0.37, 0.71);
    let dA = textureSampleGrad(tAlbedo, sAniso, duv, la, dpx.xz * ds, dpy.xz * ds).rgb;
    let mean = textureSampleLevel(tAlbedo, sAniso, duv, la, 11.0).rgb;
    var dn = textureSampleGrad(tNormal, sAniso, duv, la, dpx.xz * ds, dpy.xz * ds).xy * 2.0 - 1.0;
    let k = near * smoothstep(0.35, 0.7, N.y);
    res.albedo *= mix(vec3f(1.0), clamp(dA / max(mean, vec3f(0.03)), vec3f(0.5), vec3f(1.6)), 0.5 * k);
    res.n = normalize(res.n + vec3f(dn.x, 0.0, dn.y) * 0.55 * k);
    // pebbles in gravel / rubble / dirt: small domes catch light and shadow
    let gw = (w[4] + w[5] * 0.8 + w[1] * 0.35) / max(w[0] + w[1] + w[2] + w[3] + w[4] + w[5] + w[6] + w[7], 1e-3);
    if (gw > 0.05) {
      let sc = select(9.0, 14.0, w[1] > w[4]);
      let g0 = grit(p.xz * sc);
      let e = 0.02;
      let gx = grit((p.xz + vec2f(e, 0.0)) * sc).x - g0.x;
      let gz = grit((p.xz + vec2f(0.0, e)) * sc).x - g0.x;
      let amt = gw * k * 0.9;
      res.n = normalize(res.n - vec3f(gx, 0.0, gz) * (1.2 / (e * sc)) * 0.06 * amt);
      res.albedo *= mix(1.0, 0.72 + 0.5 * g0.y, amt * step(0.01, g0.x));
      res.ao *= mix(1.0, 0.65 + 0.35 * g0.x, amt * smoothstep(0.0, 0.25, g0.z));
    }
  }
  // ---- tyre and track imprints: micro-displacement from the imprint map ----
  let impFade = (1.0 - smoothstep(40.0, 70.0, dist)) * smoothstep(0.5, 0.8, N.y) * soft;
  var packed = 0.0;
  if (impFade > 0.01) {
    let e = 0.0625;
    let h0 = imprintH(p.xz);
    let hx = imprintH(p.xz + vec2f(e, 0.0));
    let hz = imprintH(p.xz + vec2f(0.0, e));
    let hxm = imprintH(p.xz - vec2f(e, 0.0));
    let hzm = imprintH(p.xz - vec2f(0.0, e));
    let g = vec2f(hx - hxm, hz - hzm) / (2.0 * e);
    let comp = clamp(-h0 * 28.0, 0.0, 1.0) * impFade;         // pressed rut band (saturates at ~3.5 cm)
    let berm = clamp(h0 * 30.0, 0.0, 1.0) * impFade;          // squeezed-out loose lip
    // traffic: many passes pack the fines into a dark, smooth, faintly satin floor; a fresh or scrubbed rut is churned
    packed = smoothstep(0.15, 0.85, imprintC(p.xz)) * impFade;
    let churn = comp * (1.0 - packed);
    // the tyre irons the loose grit flat: inside the rut the pebble relief and clod colour noise are pressed out,
    // which is what makes a fresh track read against the grainy ground around it
    res.n = normalize(mix(res.n, N, max(0.7 * comp, 0.5 * packed)));
    let lum = dot(res.albedo, vec3f(0.3, 0.5, 0.2));
    res.albedo = mix(res.albedo, vec3f(lum) * vec3f(1.04, 0.99, 0.9), 0.6 * comp);
    // then the rut's own shape: walls, lugs, and the cavities between them
    res.n = normalize(res.n + vec3f(-g.x, 0.0, -g.y) * 4.5 * impFade);
    let cav = clamp(((hx + hxm + hz + hzm) * 0.25 - h0) * 90.0, 0.0, 1.0) * impFade;
    res.albedo *= (1.0 - 0.38 * comp - 0.35 * cav - 0.14 * packed) * (1.0 + 0.4 * berm + 0.08 * churn);
    res.ao *= (1.0 - 0.25 * comp) * (1.0 - 0.45 * cav);
    res.rough += 0.06 * (berm + churn) - 0.12 * comp - 0.16 * packed;   // pressed fines: a satin sheen, still well short of shiny
  }
  // large-scale tint variation breaks up tiling at distance
  let macroV = fbm2(p.xz * 0.021 + vec2f(3.1, 7.7));
  let macro2 = fbm2(p.xz * 0.11);
  res.albedo *= mix(0.78, 1.12, macroV) * mix(0.92, 1.06, macro2);
  // damp patches at the pit floor: darker, only slightly less rough (no mirror sheen)
  let wet = smoothstep(-12.6, -13.6, p.y) * (0.4 + 0.6 * fbm2(p.xz * 0.15));
  res.albedo *= 1.0 - 0.25 * wet;
  // matte soils
  let rmin = mix(ROUGH_MIN[a], ROUGH_MIN[b], t_b(w, a, b));
  res.rough = max(res.rough, rmin - 0.18 * wet - 0.2 * packed);

  var o: GOut;
  o.albedo = vec4f(res.albedo, res.ao);
  o.normal = vec4f(res.n, clamp(res.rough, 0.04, 1.0));
  o.material = vec4f(0.0, 1.0, 0.0, 1.0);
  let c = i.cur.xy / i.cur.w; let pr = i.prev.xy / i.prev.w;
  o.velocity = (c - pr) * vec2f(0.5, -0.5);
  return o;
}

// ---- depth-only for shadow cascades ----
struct ShadowCam { vp: mat4x4f };
@group(0) @binding(1) var<uniform> SC: ShadowCam;
@vertex fn vsShadow(v: VIn) -> @builtin(position) vec4f {
  return SC.vp * vec4f(v.pos, 1.0);
}
