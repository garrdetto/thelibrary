@group(2) @binding(0) var albedoMap: texture_2d<f32>;
@group(2) @binding(1) var detailMap: texture_2d<f32>;
@group(2) @binding(2) var materialSampler: sampler;

@group(3) @binding(0) var<storage, read> grassTiles: array<vec4f>;
@group(3) @binding(1) var grassMask: texture_2d<f32>;
@group(3) @binding(2) var maskSampler: sampler;

const SEGMENTS: u32 = 4u;
const TILE_METRES: f32 = 2.0;

struct GrassOut {
  @invariant @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) root: vec4f,
  @location(3) along: vec2f,
};

fn pcg(v: u32) -> u32 {
  let state = v * 747796405u + 2891336453u;
  let word = ((state >> ((state >> 28u) + 4u)) ^ state) * 277803737u;
  return (word >> 22u) ^ word;
}

fn nextRandom(seed: ptr<function, u32>) -> f32 {
  *seed = pcg(*seed);
  return f32(*seed >> 8u) / 16777216.0;
}

/** One blade per instance: a tapered strip along a quadratic Bézier from the root to a leaning, wind-blown tip. */
@vertex
fn vs_grass(@builtin(vertex_index) vertex: u32, @builtin(instance_index) instance: u32) -> GrassOut {
  var out: GrassOut;
  out.clip = vec4f(2.0, 2.0, 2.0, 1.0);
  let perTile = max(u32(frame.lawn.z), 1u);
  let tile = grassTiles[instance / perTile];
  let blade = instance % perTile;
  let keep = tile.z * f32(perTile);
  if (f32(blade) >= keep) { return out; }

  let tx = bitcast<u32>(i32(round(tile.x / TILE_METRES)));
  let tz = bitcast<u32>(i32(round(tile.y / TILE_METRES)));
  var seed = pcg((tx * 73856093u) ^ (tz * 19349663u) ^ ((blade + 1u) * 83492791u));
  let root = tile.xy + vec2f(nextRandom(&seed), nextRandom(&seed)) * TILE_METRES;

  let maskUv = (root - frame.grass.xy) * frame.grass.zw;
  if (all(maskUv > vec2f(0.0)) && all(maskUv < vec2f(1.0))) {
    if (textureSampleLevel(grassMask, maskSampler, maskUv, 0.0).r > 0.01) { return out; }
  }

  if (dugOut(root)) { return out; }
  let inLot = all(root >= frame.lot.xy) && all(root <= frame.lot.zw);
  let clump = valueNoise(root * 1.7);
  let r0 = nextRandom(&seed);
  let r1 = nextRandom(&seed);
  let r2 = nextRandom(&seed);
  let r3 = nextRandom(&seed);
  let r4 = nextRandom(&seed);
  let r5 = nextRandom(&seed);
  // The lot is cut to the lawn's length (a little uneven, clumpy and taller where it grows thick); the field around it is rough.
  let cut = frame.mow.w;
  let longness = smoothstep(0.04, 0.3, cut);
  let mown = cut * mix(0.8, 1.25, r0) * (0.85 + 0.3 * clump);
  let field = mix(0.1, 0.2, r0) * (0.7 + 0.6 * clump);
  let fade = clamp((keep - f32(blade)) / max(0.15 * f32(perTile), 1.0), 0.0, 1.0);
  let height = select(field, mown, inLot) * fade;
  let laid = mowLean(root);
  let patterned = dot(laid, laid) > 0.5;
  var lean = select(mix(0.25, 0.7, r1), mix(0.08, 0.4, r1) + longness * 0.25, inLot);
  // Mower passes lay the blades over the way the mower went, so most of a stripe leans together.
  if (patterned) { lean = mix(0.3, 0.62, r1) + longness * 0.15; }
  var angle = r2 * 2.0 * PI;
  if (patterned && r3 < 0.85) { angle = atan2(laid.y, laid.x) - 0.5 * PI + (r2 - 0.5) * 1.1; }
  let side = vec3f(cos(angle), 0.0, sin(angle));
  let facing = vec3f(-side.z, 0.0, side.x);

  let time = frame.lawn.x;
  let windDir = normalize(vec3f(1.0, 0.0, 0.35));
  let gust = fbm(root * 0.15 - vec2f(time * 0.45, time * 0.16));
  let sway = ((gust - 0.4) * 0.9 + sin(time * 2.3 + r3 * 6.2831) * 0.12) * frame.lawn.y;
  let groundY = groundHeightAt(root);
  if (frame.terrain.w > 0.5) {
    // Turf thins out on banks too steep for it, as the ground shader turns them to soil.
    let gx = (groundHeightAt(root + vec2f(0.25, 0.0)) - groundY) / 0.25;
    let gz = (groundHeightAt(root + vec2f(0.0, 0.25)) - groundY) / 0.25;
    let bare = smoothstep(0.2, 0.4, 1.0 - inverseSqrt(1.0 + gx * gx + gz * gz));
    if (r5 < bare) { return out; }
  }
  let rootPos = vec3f(root.x, groundY, root.y);
  let windOffset = windDir * sway * height;
  let tip = rootPos + vec3f(0.0, height * sqrt(max(1.0 - lean * lean, 0.1)), 0.0) + facing * height * lean + windOffset;
  let control = rootPos + vec3f(0.0, height * 0.62, 0.0) + facing * height * lean * 0.15 + windOffset * 0.25;

  let segment = min(vertex / 2u, SEGMENTS);
  let t = f32(segment) / f32(SEGMENTS);
  let across = select(select(-1.0, 1.0, (vertex & 1u) == 1u), 0.0, segment == SEGMENTS);
  let s = 1.0 - t;
  let p = s * s * rootPos + 2.0 * s * t * control + t * t * tip;
  let tangent = normalize(2.0 * s * (control - rootPos) + 2.0 * t * (tip - control) + vec3f(0.0, 1e-4, 0.0));
  let distance = length(frame.cameraPos.xyz - p);
  let pixel = 2.0 * distance / (frame.projection.y * frame.viewport.y);
  let width = max(mix(0.0035, 0.006, r4), pixel * 0.85) * (1.0 - pow(t, 1.5));
  let world = p + side * across * width * 0.5;
  let faceNormal = normalize(cross(side, tangent));

  out.clip = frame.viewProj * vec4f(world, 1.0);
  out.world = world;
  out.normal = normalize(faceNormal + side * across * 0.5);
  out.root = vec4f(root, r5, select(0.0, 1.0, inLot));
  out.along = vec2f(t, across);
  return out;
}

@fragment
fn fs_grass(in: GrassOut) -> @location(0) vec4f {
  let v = normalize(frame.cameraPos.xyz - in.world);
  var n = normalize(in.normal);
  if (dot(n, v) < 0.0) { n = -n; }
  let up = vec3f(0.0, 1.0, 0.0);
  let shadingN = normalize(mix(n, up, 0.7));
  let l = normalize(frame.sunDir.xyz);
  let t = in.along.x;

  let ground = textureSampleLevel(albedoMap, materialSampler, in.root.xy * frame.lawn.w, 3.0).rgb;
  let green = vec3f(0.085, 0.15, 0.045);
  var albedo = mix(ground, green, 0.3) * 1.2 * lawnMacro(vec3f(in.root.x, 0.0, in.root.y));
  albedo *= mix(0.8, 1.2, in.root.z);
  if (in.root.z > 0.94) { albedo = mix(albedo, vec3f(0.22, 0.19, 0.1), 0.5); }
  albedo *= mix(0.7, 1.15, t);
  if (in.root.w > 0.5) { albedo *= mowSheen(in.root.xy, v); }
  albedo = clamp(albedo, vec3f(0.0), vec3f(0.9));

  let selfShadow = mix(0.55, 1.0, smoothstep(0.0, 0.7, t));
  let nDotL = max(dot(shadingN, l), 0.0);
  let shadow = cascadeShadow(in.world, up, max(l.y, 0.0));
  let backlight = max(dot(-n, l), 0.0) * 0.55 + pow(max(dot(-v, l), 0.0), 5.0) * 0.6;
  let h = normalize(v + l);
  let roughness = 0.42;
  let nDotV = max(dot(n, v), 1e-3);
  let specular = distributionGGX(max(dot(n, h), 0.0), roughness) * visibilitySmithGGXCorrelated(nDotV, max(dot(n, l), 0.0), roughness)
    * (0.04 + 0.96 * pow(1.0 - max(dot(v, h), 0.0), 5.0));
  let transmitted = albedo * albedo * 4.0 * backlight;
  let direct = (albedo / PI * nDotL + transmitted / PI + vec3f(specular) * max(dot(n, l), 0.0)) * sunRadiance() * shadow * selfShadow;

  let occlusion = mix(0.5, 1.0, pow(t, 0.6)) * screenOcclusion(in.clip.xy);
  let irradiance = textureSampleLevel(irradianceMap, linearSampler, shadingN, 0.0).rgb / PI;
  let ambient = irradiance * albedo * occlusion * frame.lighting.x;
  var lamps = vec3f(0.0);
  let lit = min(u32(frame.lampState.x), 24u);
  for (var i = 0u; i < lit; i++) {
    let lamp = frame.lamps[i];
    if (lamp.colour.w > 0.5) { continue; }
    let toLamp = lamp.position.xyz - in.world;
    let d2 = max(dot(toLamp, toLamp), 0.01);
    let range = lamp.position.w;
    let window = clamp(1.0 - (d2 * d2) / (range * range * range * range), 0.0, 1.0);
    lamps += lamp.colour.rgb * (max(dot(shadingN, toLamp) * inverseSqrt(d2), 0.0) * window * window / d2);
  }
  return vec4f(finishColor(direct + ambient + lamps * albedo * occlusion / PI, in.world), 1.0);
}
