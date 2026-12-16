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
