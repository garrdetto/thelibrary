// PBR G-buffer pass for scanned / Meshy models.
@group(1) @binding(0) var tAlbedo: texture_2d<f32>;
@group(1) @binding(1) var tNormal: texture_2d<f32>;
@group(1) @binding(2) var tArm: texture_2d<f32>;
@group(1) @binding(3) var sAniso: sampler;

// params.x = dirt amount; skin.x / skin.y = first bone of this / last frame's palette (skinned people)
struct Obj { model: mat4x4f, prevModel: mat4x4f, tint: vec4f, params: vec4f, skin: vec4f };
@group(2) @binding(0) var<uniform> O: Obj;
@group(2) @binding(1) var<storage, read> Bones: array<mat4x4f>;

struct VIn { @location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) tan: vec4f, @location(3) uv: vec2f };
struct VOut {
  @builtin(position) clip: vec4f,
  @location(0) wpos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) tan: vec4f,
  @location(3) uv: vec2f,
  @location(4) cur: vec4f,
  @location(5) prev: vec4f,
};

@vertex fn vs(v: VIn) -> VOut {
  var o: VOut;
  let wp = O.model * vec4f(v.pos, 1.0);
  o.clip = F.viewProj * wp;
  o.wpos = wp.xyz;
  let m3 = mat3x3f(O.model[0].xyz, O.model[1].xyz, O.model[2].xyz);
  o.nrm = m3 * v.nrm;
  o.tan = vec4f(m3 * v.tan.xyz, v.tan.w);
  o.uv = v.uv;
  o.cur = F.viewProjNoJitter * wp;
  o.prev = F.prevViewProj * (O.prevModel * vec4f(v.pos, 1.0));
  return o;
}

// ---- skinned people: up to four joints per vertex, linear blend skinning
struct VInS { @location(0) pos: vec3f, @location(1) nrm: vec3f, @location(2) tan: vec4f, @location(3) uv: vec2f,
              @location(4) joints: vec4u, @location(5) weights: vec4f };
fn skinMat(j: vec4u, w: vec4f, base: u32) -> mat4x4f {
  return Bones[base + j.x] * w.x + Bones[base + j.y] * w.y + Bones[base + j.z] * w.z + Bones[base + j.w] * w.w;
}
@vertex fn vsSkin(v: VInS) -> VOut {
  let S = skinMat(v.joints, v.weights, u32(O.skin.x));
  let P = skinMat(v.joints, v.weights, u32(O.skin.y));
  let lp = S * vec4f(v.pos, 1.0);
  var o: VOut;
  let wp = O.model * lp;
  o.clip = F.viewProj * wp;
  o.wpos = wp.xyz;
  let ms = O.model * S;
  let m3 = mat3x3f(ms[0].xyz, ms[1].xyz, ms[2].xyz);
  o.nrm = m3 * v.nrm;
  o.tan = vec4f(m3 * v.tan.xyz, v.tan.w);
  o.uv = v.uv;
  o.cur = F.viewProjNoJitter * wp;
  o.prev = F.prevViewProj * (O.prevModel * (P * vec4f(v.pos, 1.0)));
  return o;
}

struct GOut {
  @location(0) albedo: vec4f,
  @location(1) normal: vec4f,
  @location(2) material: vec4f,
  @location(3) velocity: vec2f,
};

fn unpackRGB(p: f32) -> vec3f {
  let v = u32(p - 1.0 + 0.5);
  return vec3f(f32((v >> 16u) & 255u), f32((v >> 8u) & 255u), f32(v & 255u)) / 255.0;
}

@fragment fn fs(i: VOut, @builtin(front_facing) ff: bool) -> GOut {
  let a = textureSample(tAlbedo, sAniso, i.uv);
  let nm = textureSample(tNormal, sAniso, i.uv).xy * 2.0 - 1.0;
  let arm = textureSample(tArm, sAniso, i.uv);
  var N = normalize(i.nrm);
  if (!ff) { N = -N; }
  var T = normalize(i.tan.xyz - N * dot(N, i.tan.xyz));
  let Bt = cross(N, T) * i.tan.w;
  let nz = sqrt(saturate(1.0 - dot(nm, nm)));
  let n = normalize(T * nm.x + Bt * nm.y + N * nz);
  var albedo = a.rgb * O.tint.rgb;
  // albedo is sampled from an sRGB texture, so it is linear here: recolour in linear space
  let lum = dot(a.rgb, vec3f(0.2126, 0.7152, 0.0722));
  if (O.params.y > 0.5) {
    // player skin tone (sRGB palette, light to dark) through the skin mask baked into albedo alpha (face, ears, neck);
    // shading is kept relative to the texture's mean skin luminance
    var SK = array<vec3f, 8>(vec3f(0.96, 0.80, 0.69), vec3f(0.90, 0.71, 0.58), vec3f(0.82, 0.60, 0.46), vec3f(0.71, 0.50, 0.36),
                             vec3f(0.58, 0.40, 0.28), vec3f(0.45, 0.30, 0.20), vec3f(0.35, 0.23, 0.16), vec3f(0.25, 0.17, 0.12));
    // params.y = tone (1..8) + the body texture's mean linear skin luminance (fraction), so shading stays relative
    let tone = floor(O.params.y);
    let lumRef = max(O.params.y - tone, 0.05);
    let skin = pow(SK[clamp(u32(tone) - 1u, 0u, 7u)], vec3f(2.2)) * clamp(lum / lumRef, 0.3, 1.8);
    // albedo alpha holds the recolour masks baked by tools/blender_export.py: skin 1.0, vest 0.6, reflective trim 0.3
    albedo = mix(albedo, skin, smoothstep(0.80, 0.90, a.a));
    if (O.params.z > 0.5) {
      // player outfit: params.z / params.w = vest / trim colour as packed sRGB (r*65536 + g*256 + b + 1).
      // Shading stays relative to the mean linear luminance of the player texture's vest (0.300) and trim (0.410).
      let vc = unpackRGB(O.params.z); let tc = unpackRGB(O.params.w);
      let wVest = smoothstep(0.48, 0.54, a.a) * (1.0 - smoothstep(0.68, 0.74, a.a));
      let wTrim = smoothstep(0.21, 0.26, a.a) * (1.0 - smoothstep(0.36, 0.41, a.a));
      albedo = mix(albedo, pow(vc, vec3f(2.2)) * clamp(lum / 0.300, 0.25, 2.0), wVest);
      albedo = mix(albedo, pow(tc, vec3f(2.2)) * clamp(lum / 0.410, 0.35, 1.8), wTrim);
    }
  } else if (O.params.y < -0.01) {
    // hair: replace the colour, keep the strand shading relative to the piece's mean luminance (-params.y)
    albedo = pow(O.tint.rgb, vec3f(2.2)) * clamp(lum / max(-O.params.y, 0.02), 0.15, 2.2);
  }
  // procedural dust/mud accumulation on upward faces and lower parts (driven by gameplay)
  // mud cakes the running gear and lower body most; dust settles on the upper surfaces
  let low = saturate(1.25 - (i.wpos.y - O.model[3].y) / 3.2);
  let splat = smoothstep(0.3, 0.7, fbm2(i.wpos.xz * 3.0 + i.wpos.y * 2.0));
  let dirt = saturate(O.params.x * (saturate(n.y * 0.6 + 0.4) * 0.55 + low * 0.9) * mix(splat, 1.0, low * O.params.x));
  albedo = mix(albedo, vec3f(0.33, 0.27, 0.2), dirt * 0.7);
  var o: GOut;
  o.albedo = vec4f(albedo, arm.r);
  o.normal = vec4f(n, clamp(mix(arm.g, 0.95, dirt), 0.04, 1.0));
  // gloss share (see lighting.wgsl): metal texels and painted bodies (tint.a > 1.5) keep 15 %, everything else none;
  // people and hair never shine, and caked mud dulls whatever it covers
  let person = abs(O.params.y) > 0.01;
  let glossy = !person && (arm.b > 0.5 || O.tint.a > 1.5);
  // material.g: 1 - glow (skin.z), so a lamp lens or bulb lights itself in the lighting pass
  o.material = vec4f(arm.b * (1.0 - dirt), 1.0 - saturate(O.skin.z), select(0.0, 0.15, glossy) * (1.0 - dirt), 0.0);
  let c = i.cur.xy / i.cur.w; let pr = i.prev.xy / i.prev.w;
  o.velocity = (c - pr) * vec2f(0.5, -0.5);
  return o;
}

struct ShadowCam { vp: mat4x4f };
@group(0) @binding(1) var<uniform> SC: ShadowCam;
@vertex fn vsShadow(v: VIn) -> @builtin(position) vec4f {
  return SC.vp * (O.model * vec4f(v.pos, 1.0));
}
@vertex fn vsShadowSkin(v: VInS) -> @builtin(position) vec4f {
  return SC.vp * (O.model * (skinMat(v.joints, v.weights, u32(O.skin.x)) * vec4f(v.pos, 1.0)));
}
