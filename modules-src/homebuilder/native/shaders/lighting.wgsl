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
@group(1) @binding(9) var roomMap: texture_2d_array<u32>;
@group(1) @binding(10) var probeRed: texture_3d<f32>;
@group(1) @binding(11) var probeGreen: texture_3d<f32>;
@group(1) @binding(12) var probeBlue: texture_3d<f32>;
@group(1) @binding(13) var probeRooms: texture_3d<u32>;

/** The number of the room a point is in, or 0 outdoors (as light::ProbeGrid::roomAt). */
fn roomAt(p: vec3f) -> u32 {
  if (frame.probeOrigin.w < 0.5) { return 0u; }
  let local = (p.xz - frame.roomRect.xy) / frame.roomRect.z;
  let size = vec2f(textureDimensions(roomMap));
  if (any(local < vec2f(0.0)) || any(local >= size)) { return 0u; }
  for (var level = 3; level >= 0; level--) {
    let above = p.y - frame.roomFloors[level];
    if (above < -0.05) { continue; }
    let texel = textureLoad(roomMap, vec2i(local), level, 0).rg;
    if (texel.x != 0u && above <= f32(texel.y) * frame.roomRect.w + 0.1) { return texel.x; }
  }
  return 0u;
}

/** Light at a point in a room, per colour: the mean from every side (x) and its lean toward each axis (yzw). */
struct RoomLight {
  r: vec4f,
  g: vec4f,
  b: vec4f,
};

/** Blends the points around, leaving out other rooms' so light never leaks through walls, and favouring those the surface faces. */
fn roomLight(world: vec3f, n: vec3f, room: u32) -> RoomLight {
  var out = RoomLight(vec4f(0.0), vec4f(0.0), vec4f(0.0));
  var total = 0.0;
  let last = vec3i(frame.probeSize.xyz) - vec3i(1);
  let local = clamp((world + n * 0.12 - frame.probeOrigin.xyz) / frame.probeCell.xyz, vec3f(0.0), vec3f(last));
  let base = vec3i(floor(local));
  let f = local - vec3f(base);
  for (var c = 0u; c < 8u; c++) {
    let o = vec3i(vec3u(c, c >> 1u, c >> 2u) & vec3u(1u));
    let q = min(base + o, last);
    let share = mix(vec3f(1.0) - f, f, vec3f(o));
    let toProbe = frame.probeOrigin.xyz + vec3f(q) * frame.probeCell.xyz - world;
    let facing = dot(toProbe, n) * inverseSqrt(max(dot(toProbe, toProbe), 1e-4)) * 0.5 + 0.5;
    let same = select(0.0, 1.0, textureLoad(probeRooms, q, 0).r == room);
    let w = same * (share.x * share.y * share.z + 1e-4) * (facing * facing + 0.05);
    out.r += textureLoad(probeRed, q, 0) * w;
    out.g += textureLoad(probeGreen, q, 0) * w;
    out.b += textureLoad(probeBlue, q, 0) * w;
    total += w;
  }
  // A corner no point of its own room is near takes the building's mean.
  if (total <= 0.0) {
    let mean = vec4f(frame.probeSize.w * frame.probeCell.w, 0.0, 0.0, 0.0);
    return RoomLight(mean, mean, mean);
  }
  let scale = frame.probeCell.w / total;
  return RoomLight(out.r * scale, out.g * scale, out.b * scale);
}

/** One colour's irradiance over pi on a surface facing `n` (as light::Probe::facing). */
fn facingLight(c: vec4f, n: vec3f) -> f32 {
  let reach = length(c.yzw);
  if (c.x < 1e-6 || reach < 1e-6) { return c.x; }
  let ratio = min(reach / c.x, 1.0);
  let q = 0.5 + 0.5 * dot(c.yzw, n) / reach;
  let p = 1.0 + 2.0 * ratio;
  let a = (1.0 - ratio) / (1.0 + ratio);
  return c.x * (a + (1.0 - a) * (p + 1.0) * pow(max(q, 0.0), p));
}

/** Irradiance over pi on a surface facing `n`. */
fn roomIrradiance(light: RoomLight, n: vec3f) -> vec3f {
  return vec3f(facingLight(light.r, n), facingLight(light.g, n), facingLight(light.b, n));
}

/** Soft radiance arriving from a direction, for reflections in rooms. */
fn roomRadiance(light: RoomLight, direction: vec3f) -> vec3f {
  let mean = vec3f(light.r.x, light.g.x, light.b.x);
  return max(mean + 3.0 * vec3f(dot(light.r.yzw, direction), dot(light.g.yzw, direction), dot(light.b.yzw, direction)), mean * 0.05);
}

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
