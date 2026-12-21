struct Instance {
  model: mat4x4f,
  material: vec4u,
};

struct Material {
  baseColor: vec4f,
  roughness: f32,
  metallic: f32,
  specular: f32,
  surface: f32,
  texture: vec4f,
  tint: vec4f,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
@group(0) @binding(2) var<storage, read> materials: array<Material>;
@group(0) @binding(3) var groundHeights: texture_2d<f32>;
@group(0) @binding(4) var groundDig: texture_2d<f32>;

@group(1) @binding(0) var shadowMap: texture_depth_2d_array;
@group(1) @binding(1) var shadowSampler: sampler_comparison;
@group(1) @binding(2) var irradianceMap: texture_cube<f32>;
@group(1) @binding(3) var prefilterMap: texture_cube<f32>;
@group(1) @binding(4) var brdfLut: texture_2d<f32>;
@group(1) @binding(5) var linearSampler: sampler;
@group(1) @binding(6) var panorama: texture_2d<f32>;
@group(1) @binding(7) var panoramaSampler: sampler;
@group(1) @binding(8) var aoTexture: texture_2d<f32>;

fn cascadeShadow(world: vec3f, normal: vec3f, nDotL: f32) -> f32 {
  let cascadeCount = u32(frame.shadowParams.x);
  if (cascadeCount == 0u) { return 1.0; }
  let viewDepth = -(frame.view * vec4f(world, 1.0)).z;
  var cascade = cascadeCount;
  for (var i = 0u; i < cascadeCount; i++) {
    if (viewDepth < frame.cascadeSplits[i]) {
      cascade = i;
      break;
    }
  }
  if (cascade >= cascadeCount) { return 1.0; }
  let texelWorld = frame.cascadeTexel[cascade];
  let offsetWorld = world + normal * texelWorld * (1.5 + 2.0 * (1.0 - nDotL));
  let lightClip = frame.cascadeViewProj[cascade] * vec4f(offsetWorld, 1.0);
  let ndc = lightClip.xyz / lightClip.w;
  let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || ndc.z > 1.0) { return 1.0; }
  let depth = ndc.z - frame.shadowParams.w;
  let texel = 1.0 / f32(textureDimensions(shadowMap).x);
  var lit = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      lit += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(f32(x), f32(y)) * texel, cascade, depth);
    }
  }
  return lit / 25.0;
}

/** Screen-space ambient occlusion for this pixel (1 where nothing occludes). */
fn screenOcclusion(pixel: vec2f) -> f32 {
  let size = vec2i(textureDimensions(aoTexture));
  let p = clamp(vec2i(pixel), vec2i(0), size - 1);
  return textureLoad(aoTexture, p, 0).r;
}

/** Jimenez's multi-bounce fit: bright surfaces lose less light to occlusion than black ones. */
fn multiBounce(ao: f32, albedo: vec3f) -> vec3f {
  let a = 2.0404 * albedo - 0.3324;
  let b = -4.7951 * albedo + 0.6417;
  let c = 2.7552 * albedo + 0.6903;
  return max(vec3f(ao), ((ao * a + b) * ao + c) * ao);
}

fn sunRadiance() -> vec3f {
  return frame.sunColor.rgb * frame.sunDir.w;
}

fn finishColor(color: vec3f, world: vec3f) -> vec3f {
  return aerialPerspective(color, world, frame.cameraPos.xyz, panorama, panoramaSampler, normalize(frame.sunDir.xyz), frame.sky);
}

/** Broad colour drift across a lawn (patchy growth, drier spots), and the mown lot a touch richer than the field around it. */
fn lawnMacro(world: vec3f) -> vec3f {
  let broad = fbm(world.xz * 0.045);
  let patchy = fbm(world.xz * 0.21 + vec2f(31.0, 7.0));
  let dry = smoothstep(0.55, 0.8, fbm(world.xz * 0.09 + vec2f(3.0, 19.0)));
  var tone = vec3f(0.82 + 0.4 * broad, 0.86 + 0.3 * broad, 0.85 + 0.25 * patchy) * (0.9 + 0.2 * patchy);
  tone = mix(tone, vec3f(1.2, 1.05, 0.72), dry * 0.45);
  let inLot = all(world.xz >= frame.lot.xy) && all(world.xz <= frame.lot.zw);
  if (inLot) { tone *= vec3f(0.96, 1.04, 0.95); }
  return tone;
}

/** The graded ground's height at a point, on the same two triangles per cell as the ground mesh (0 on a level lot). */
fn groundHeightAt(p: vec2f) -> f32 {
  if (frame.terrain.w < 0.5) { return 0.0; }
  let size = vec2i(textureDimensions(groundHeights));
  let local = clamp((p - frame.terrain.xy) / frame.terrain.z, vec2f(0.0), vec2f(size - vec2i(1)));
  let i0 = min(vec2i(floor(local)), size - vec2i(2));
  let f = local - vec2f(i0);
  let h00 = textureLoad(groundHeights, i0, 0).r;
  let h10 = textureLoad(groundHeights, i0 + vec2i(1, 0), 0).r;
  let h01 = textureLoad(groundHeights, i0 + vec2i(0, 1), 0).r;
  let h11 = textureLoad(groundHeights, i0 + vec2i(1, 1), 0).r;
  if (abs(h00 - h11) <= abs(h10 - h01)) {
    if (f.x >= f.y) { return h00 + f.x * (h10 - h00) + f.y * (h11 - h10); }
    return h00 + f.y * (h01 - h00) + f.x * (h11 - h01);
  }
  if (f.x + f.y <= 1.0) { return h00 + f.x * (h10 - h00) + f.y * (h01 - h00); }
  return h11 + (1.0 - f.x) * (h01 - h11) + (1.0 - f.y) * (h10 - h11);
}

/** The dig map at a point: 1 inside the rooms (and under the walls) of the storey at ground level, about 0.5 inside pools, else 0. */
fn digValue(p: vec2f) -> f32 {
  let uv = (p - frame.dig.xy) * frame.dig.zw;
  if (any(uv < vec2f(0.0)) || any(uv >= vec2f(1.0))) { return 0.0; }
  let size = textureDimensions(groundDig);
  return textureLoad(groundDig, vec2i(uv * vec2f(size)), 0).r;
}

/** Where the ground is dug out: inside the ground floor's rooms and inside pools. */
fn dugOut(p: vec2f) -> bool {
  return digValue(p) > 0.25;
}

fn stripeSign(distance: f32, band: f32) -> f32 {
  return select(-1.0, 1.0, (i32(floor(distance / band)) & 1) == 0);
}

/**
 * Which way the mower laid the grass at a point, as a unit (x, z) direction, or zero on an unpatterned lawn. Stripes alternate
 * pass by pass; diamonds and checks cross two sets of passes, so each patch leans one of four ways.
 */
fn mowLean(p: vec2f) -> vec2f {
  let pattern = u32(frame.mow.x + 0.5);
  if (pattern == 0u || !(all(p >= frame.lot.xy) && all(p <= frame.lot.zw))) { return vec2f(0.0); }
  let band = max(frame.mow.y, 0.1);
  let d = vec2f(cos(frame.mow.z), sin(frame.mow.z));
  let n = vec2f(-d.y, d.x);
  if (pattern == 1u) { return d * stripeSign(dot(p, n), band); }
  if (pattern == 2u) {
    let d1 = normalize(d + n);
    let d2 = normalize(d - n);
    return normalize(d1 * stripeSign(dot(p, d2), band) + d2 * stripeSign(dot(p, d1), band));
  }
  return normalize(d * stripeSign(dot(p, n), band) + n * stripeSign(dot(p, d), band));
}

/**
 * How bright mown grass looks from where it is seen: blades laid away from the eye show their long sunlit sides, blades laid
 * toward it show their tips and shaded undersides. Longer grass lays over further, so its stripes are stronger.
 */
fn mowSheen(p: vec2f, toEye: vec3f) -> f32 {
  let lean = mowLean(p);
  let across = vec2f(toEye.x, toEye.z);
  let reach = length(across);
  if (dot(lean, lean) < 0.5 || reach < 1e-4) { return 1.0; }
  let strength = mix(0.16, 0.3, smoothstep(0.03, 0.12, frame.mow.w)) * smoothstep(0.02, 0.35, reach);
  return 1.0 + strength * dot(lean, -across / reach);
}
