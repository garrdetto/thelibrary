@group(2) @binding(0) var albedoMap: texture_2d<f32>;
@group(2) @binding(1) var detailMap: texture_2d<f32>;
@group(2) @binding(2) var materialSampler: sampler;

const FLAG_SELECTED: u32 = 1u;
const FLAG_GROUND: u32 = 2u;
const FLAG_WATER: u32 = 4u;
const FLAG_UNDERWATER: u32 = 8u;

// Clear pool water, per metre: red is absorbed first, so depth turns it blue-green; a little light is scattered back up.
const WATER_ABSORB: vec3f = vec3f(0.45, 0.075, 0.045);
const WATER_SCATTER: vec3f = vec3f(0.006, 0.03, 0.036);
const WATER_IOR: f32 = 1.333;

const FLAG_GHOST: u32 = 16u;

/** Placement previews draw half see-through; everything else is opaque. */
fn coverage(in: VertexOut) -> f32 {
  return select(1.0, 0.5, (in.flags & FLAG_GHOST) != 0u);
}

struct VertexIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @builtin(instance_index) instance: u32,
};

struct VertexOut {
  @invariant @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) @interpolate(flat) material: u32,
  @location(3) @interpolate(flat) flags: u32,
  @location(4) uv: vec2f,
};

const GLOSS_SHARE: f32 = 0.15;

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  let instance = instances[in.instance];
  let world = instance.model * vec4f(in.position, 1.0);
  var out: VertexOut;
  out.clip = frame.viewProj * world;
  out.world = world.xyz;
  // Normals take the inverse transpose of the model's linear part; its cofactor matrix is the same up to scale, and items stretch
  // unevenly on each axis.
  let m0 = instance.model[0].xyz;
  let m1 = instance.model[1].xyz;
  let m2 = instance.model[2].xyz;
  let cofactor = mat3x3f(cross(m1, m2), cross(m2, m0), cross(m0, m1));
  out.normal = normalize(cofactor * in.normal);
  out.material = instance.material.x;
  out.flags = instance.material.y;
  out.uv = in.uv;
  return out;
}

@fragment
fn fs_prepass(in: VertexOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  if (groundCut(in)) { discard; }
  var n = normalize(in.normal);
  if (!frontFacing) { n = -n; }
  return vec4f((frame.view * vec4f(n, 0.0)).xyz, 1.0);
}

/** Model parts with see-through texels (leaves, fringe) drop them in every pass, so depth, shadows and colour agree. */
fn cutAway(material: Material, uv: vec2f, dx: vec2f, dy: vec2f) -> bool {
  if (material.baseColor.w < 1.5 || material.texture.w < 0.5) { return false; }
  // Smaller mips average leaves with the gaps between them; raising their alpha keeps a distant tree as full as a near one.
  let size = vec2f(textureDimensions(albedoMap));
  let span = max(dot(dx * size, dx * size), dot(dy * size, dy * size));
  let lod = max(0.5 * log2(max(span, 1e-8)), 0.0);
  return textureSampleGrad(albedoMap, materialSampler, uv, dx, dy).a * (1.0 + lod * 0.3) < 0.5;
}

@fragment
fn fs_prepass_model(in: VertexOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  if (cutAway(materials[in.material], in.uv, dpdx(in.uv), dpdy(in.uv))) { discard; }
  var n = normalize(in.normal);
  if (!frontFacing) { n = -n; }
  return vec4f((frame.view * vec4f(n, 0.0)).xyz, 1.0);
}

/** Planar texture frame in metres: u runs along the surface horizontally, v down it, so textures stand upright on walls. */
struct SurfaceFrame {
  t: vec3f,
  v: vec3f,
  n: vec3f,
};

fn planarFrame(n: vec3f) -> SurfaceFrame {
  var t: vec3f;
  if (abs(n.y) > 0.95) {
    t = normalize(vec3f(1.0, 0.0, 0.0) - n * n.x);
  } else {
    t = normalize(cross(vec3f(0.0, 1.0, 0.0), n));
  }
  return SurfaceFrame(t, -cross(n, t), n);
}

fn heightAt(uv: vec2f, dx: vec2f, dy: vec2f) -> f32 {
  return 1.0 - textureSampleGrad(albedoMap, materialSampler, uv, dx, dy).a;
}

/** Parallax occlusion: march the height field along the view ray, then interpolate between the last two layers. */
fn parallaxUv(uv: vec2f, viewTs: vec3f, depthUv: f32, dx: vec2f, dy: vec2f, maxSteps: f32) -> vec2f {
  let steps = clamp(mix(maxSteps, maxSteps * 0.35, abs(viewTs.z)), 4.0, 48.0);
  let layer = 1.0 / steps;
  let delta = viewTs.xy / max(viewTs.z, 0.2) * depthUv / steps;
  var current = uv;
  var depth = 0.0;
  var height = heightAt(current, dx, dy);
  for (var i = 0; i < 48; i++) {
    if (f32(i) >= steps || depth >= height) { break; }
    current -= delta;
    depth += layer;
    height = heightAt(current, dx, dy);
  }
  let previous = current + delta;
  let after = height - depth;
  let before = heightAt(previous, dx, dy) - depth + layer;
  let weight = clamp(after / min(after - before, -1e-5), 0.0, 1.0);
  return mix(current, previous, weight);
}

struct Surface {
  albedo: vec3f,
  normal: vec3f,
  roughness: f32,
  occlusion: f32,
};

fn surfaceAt(in: VertexOut, material: Material, basis: SurfaceFrame, uvMetres: vec2f, dxMetres: vec2f, dyMetres: vec2f, v: vec3f) -> Surface {
  var surface: Surface;
  surface.albedo = material.baseColor.rgb;
  surface.normal = basis.n;
  surface.roughness = material.roughness;
  surface.occlusion = 1.0;
  if (material.texture.w < 0.5) { return surface; }

  var uv = uvMetres * material.texture.x;
  let dx = dxMetres * material.texture.x;
  let dy = dyMetres * material.texture.x;
  let ground = (in.flags & FLAG_GROUND) != 0u;
  let distance = length(frame.cameraPos.xyz - in.world);
  let viewTs = vec3f(dot(v, basis.t), dot(v, basis.v), dot(v, basis.n));
  if (frame.lighting.z > 0.0 && material.texture.y > 0.0 && distance < 18.0 && !ground) {
    uv = parallaxUv(uv, viewTs, material.texture.y * material.texture.x, dx, dy, frame.lighting.z);
  }

  var albedo = textureSampleGrad(albedoMap, materialSampler, uv, dx, dy);
  var detail = textureSampleGrad(detailMap, materialSampler, uv, dx, dy);
  if (ground) {
    let rotated = mat2x2f(0.8, 0.6, -0.6, 0.8) * uv * 0.37 + vec2f(0.31, 0.77);
    let far = textureSampleGrad(albedoMap, materialSampler, rotated, dx * 0.37, dy * 0.37);
    let farDetail = textureSampleGrad(detailMap, materialSampler, rotated, dx * 0.37, dy * 0.37);
    let blend = clamp(fbm(in.world.xz * 0.35) * 1.4 - 0.2, 0.0, 1.0);
    albedo = mix(albedo, far, blend);
    detail = mix(detail, farDetail, blend);
  }
  var color = albedo.rgb;
  if (material.texture.z > 1.5) { color = vec3f(luminance(color)) * material.tint.rgb; }
  else if (material.texture.z > 0.5) { color *= material.tint.rgb; }
  if (ground) {
    color = mix(vec3f(luminance(color)), color, 0.82) * lawnMacro(in.world);
    let inLot = all(in.world.xz >= frame.lot.xy) && all(in.world.xz <= frame.lot.zw);
    if (inLot) {
      // Longer grass shades itself deeper and greener; short-cut grass shows more of its paler, drier stems.
      let longness = smoothstep(0.03, 0.3, frame.mow.w);
      color *= mix(vec3f(1.06, 1.04, 0.98), vec3f(0.8, 0.88, 0.76), longness);
      color *= mowSheen(in.world.xz, v);
    }
    // Banks too steep for turf show the soil.
    let bare = smoothstep(0.2, 0.4, 1.0 - basis.n.y);
    let soil = vec3f(0.2, 0.15, 0.1) * (0.8 + 0.4 * fbm(in.world.xz * 1.3));
    color = mix(color, soil, bare);
  }
  surface.albedo = clamp(color, vec3f(0.0), vec3f(0.95));

  let xy = detail.xy * 2.0 - 1.0;
  let ts = vec3f(xy, sqrt(max(1.0 - dot(xy, xy), 0.0)));
  surface.normal = normalize(basis.t * ts.x + basis.v * ts.y + basis.n * ts.z);
  surface.occlusion = mix(1.0, detail.a, 0.85);
  if (material.surface > 0.5 && material.surface < 1.5) {
    surface.roughness = clamp(material.roughness + (detail.b - 0.5) * 0.12, 0.6, 1.0);
  }
  return surface;
}

/** The tangent frame of the mesh's own UVs from screen derivatives (no stored tangents): t along +u, v along +v (DirectX normal maps). */
fn uvFrame(n: vec3f, p: vec3f, uv: vec2f) -> SurfaceFrame {
  let dp1 = dpdx(p);
  let dp2 = dpdy(p);
  let duv1 = dpdx(uv);
  let duv2 = dpdy(uv);
  let dp2perp = cross(dp2, n);
  let dp1perp = cross(n, dp1);
  let t = dp2perp * duv1.x + dp1perp * duv2.x;
  let b = dp2perp * duv1.y + dp1perp * duv2.y;
  let scale = inverseSqrt(max(max(dot(t, t), dot(b, b)), 1e-20));
  return SurfaceFrame(t * scale, b * scale, n);
}

/** A model part's surface from its own textures; the gloss rule applies to the texture's roughness (matte parts have no specular). */
fn modelSurface(material: Material, basis: SurfaceFrame, uv: vec2f, dx: vec2f, dy: vec2f) -> Surface {
  var surface: Surface;
  surface.albedo = material.baseColor.rgb;
  surface.normal = basis.n;
  surface.roughness = material.roughness;
  surface.occlusion = 1.0;
  if (material.texture.w < 0.5) { return surface; }
  let albedo = textureSampleGrad(albedoMap, materialSampler, uv, dx, dy);
  let detail = textureSampleGrad(detailMap, materialSampler, uv, dx, dy);
  surface.albedo = clamp(albedo.rgb * material.baseColor.rgb, vec3f(0.0), vec3f(0.95));
  let xy = detail.xy * 2.0 - 1.0;
  let ts = vec3f(xy, sqrt(max(1.0 - dot(xy, xy), 0.0)));
  surface.normal = normalize(basis.t * ts.x + basis.v * ts.y + basis.n * ts.z);
  surface.occlusion = mix(1.0, detail.a, 0.85);
  if (material.surface > 0.5 && material.surface < 1.5) {
    surface.roughness = 1.0 - GLOSS_SHARE * (1.0 - detail.b);
  }
  return surface;
}

/** The ground stops at the outside of the walls of the storey at ground level (inside, the floor is all there is) and at a pool's wall. */
fn groundCut(in: VertexOut) -> bool {
  if ((in.flags & FLAG_GROUND) == 0u) { return false; }
  let dig = digValue(in.world.xz);
  if (dig > 0.75) { return in.world.y > -0.02; }
  return dig > 0.25;
}

/** The cosine of a ray's angle from straight down once it has entered the water at `cosine` from the vertical. */
fn refractedCosine(cosine: f32) -> f32 {
  let sine2 = max(1.0 - cosine * cosine, 0.0) / (WATER_IOR * WATER_IOR);
  return sqrt(max(1.0 - sine2, 0.0));
}

/** Distance to the nearest edge between drifting cells (0 on an edge): the bright web that waves focus sunlight into. */
fn causticCells(p: vec2f, t: f32) -> f32 {
  let g = floor(p);
  let f = fract(p);
  var d1 = 8.0;
  var d2 = 8.0;
  for (var y = -1; y <= 1; y++) {
    for (var x = -1; x <= 1; x++) {
      let o = vec2f(f32(x), f32(y));
      let h = hash22(g + o);
      let c = o + 0.5 + 0.38 * sin(vec2f(t * 0.8) + 6.2831 * h) - f;
      let d = dot(c, c);
      if (d < d1) {
        d2 = d1;
        d1 = d;
      } else if (d < d2) {
        d2 = d;
      }
    }
  }
  return sqrt(d2) - sqrt(d1);
}

/** Caustics on a pool's floor and walls, about 1 on average: two drifting webs of focused light. */
fn caustics(p: vec2f, t: f32) -> f32 {
  let a = causticCells(p * 1.7, t);
  let b = causticCells(p * 2.8 + vec2f(3.1, 1.7), t * 1.3 + 2.0);
  let lines = pow(1.0 - smoothstep(0.0, 0.2, a), 3.0) + 0.6 * pow(1.0 - smoothstep(0.0, 0.16, b), 3.0);
  return 0.6 + 1.25 * lines;
}

/** One travelling wavelet's slope (deep-water speed for its length). */
fn wavelet(p: vec2f, t: f32, direction: vec2f, wavelength: f32, amplitude: f32) -> vec2f {
  let k = 6.2831853 / wavelength;
  let phase = dot(direction, p) * k - t * sqrt(9.81 * k);
  return direction * (k * amplitude * cos(phase));
}

/** The water's surface normal: a few wavelets from a light breeze and finer ripples on them. */
fn waterNormal(p: vec2f, t: f32) -> vec3f {
  var slope = wavelet(p, t, vec2f(0.958, 0.287), 1.9, 0.006);
  slope += wavelet(p, t, vec2f(-0.371, 0.928), 1.15, 0.004);
  slope += wavelet(p, t, vec2f(0.659, -0.753), 0.67, 0.0022);
  slope += wavelet(p, t, vec2f(-0.976, -0.217), 0.39, 0.0013);
  let q = p * 5.0 + vec2f(t * 0.35, -t * 0.27);
  let e = 0.05;
  let ripple = vec2f(valueNoise(q + vec2f(e, 0.0)) - valueNoise(q - vec2f(e, 0.0)), valueNoise(q + vec2f(0.0, e)) - valueNoise(q - vec2f(0.0, e)));
  slope += ripple * 0.12;
  return normalize(vec3f(-slope.x, 1.0, -slope.y));
}

struct WaterLight {
  transmit: vec3f,
  surface: vec3f,
};

/** What the water does at a point of its surface: how much of what lies under it shows through, and the light it adds. */
fn waterLight(in: VertexOut) -> WaterLight {
  let t = frame.lawn.x;
  let n = waterNormal(in.world.xz, t);
  let v = normalize(frame.cameraPos.xyz - in.world);
  let nDotV = max(dot(n, v), 1e-3);
  let fresnel = 0.02 + 0.98 * pow(1.0 - nDotV, 5.0);
  let depth = max(in.uv.x, 0.0);
  let path = depth / max(refractedCosine(nDotV), 0.2);
  let through = exp(-WATER_ABSORB * path);

  let l = normalize(frame.sunDir.xyz);
  let shadow = cascadeShadow(in.world, vec3f(0.0, 1.0, 0.0), max(l.y, 0.0));
  let r = reflect(-v, n);
  var reflected = textureSampleLevel(prefilterMap, linearSampler, r, 0.0).rgb;
  if (hdriActive(frame.sky)) { reflected = hdriRadiance(panorama, panoramaSampler, r, frame.sky, 0.0); }
  reflected *= frame.lighting.x;
  let h = normalize(v + l);
  let nDotL = max(dot(n, l), 0.0);
  let glintFresnel = 0.02 + 0.98 * pow(1.0 - max(dot(v, h), 0.0), 5.0);
  let glint = distributionGGX(max(dot(n, h), 0.0), 0.06) * visibilitySmithGGXCorrelated(nDotV, nDotL, 0.06) * glintFresnel * sunRadiance() * nDotL * shadow;

  // Light scattered back up out of the water, from the sky and the sun reaching into it.
  let sky = textureSampleLevel(irradianceMap, linearSampler, vec3f(0.0, 1.0, 0.0), 0.0).rgb / PI * frame.lighting.x;
  let lit = sky + sunRadiance() * max(l.y, 0.0) * shadow / PI;
  let extinction = WATER_ABSORB + WATER_SCATTER;
  var scatter = lit * WATER_SCATTER / extinction * (vec3f(1.0) - through);
  // Lit pool lights glow through the water around them.
  let middle = in.world - vec3f(0.0, depth * 0.5, 0.0);
  let count = min(u32(frame.lampState.x), 24u);
  var glow = vec3f(0.0);
  for (var i = 0u; i < count; i++) {
    let lamp = frame.lamps[i];
    let toLamp = lamp.position.xyz - middle;
    let d2 = max(dot(toLamp, toLamp), 0.05);
    let range = lamp.position.w;
    let window = clamp(1.0 - (d2 * d2) / (range * range * range * range), 0.0, 1.0);
    glow += lamp.colour.rgb * window * window / d2;
  }
  scatter += glow * 0.06 * (vec3f(1.0) - through * 0.5);

  var out: WaterLight;
  out.transmit = (1.0 - fresnel) * through;
  out.surface = fresnel * reflected + glint + (1.0 - fresnel) * scatter;
  if ((in.flags & FLAG_SELECTED) != 0u) {
    out.transmit *= 0.75;
    out.surface += vec3f(1.0, 0.55, 0.15) * max(luminance(out.surface), 0.05) * 0.6;
  }
  return out;
}

@fragment
fn fs_water_transmit(in: VertexOut) -> @location(0) vec4f {
  return vec4f(waterLight(in).transmit, 1.0);
}

@fragment
fn fs_water_surface(in: VertexOut) -> @location(0) vec4f {
  return vec4f(max(waterLight(in).surface, vec3f(0.0)), 1.0);
}

/** A clear pane: what lies behind shows through, dimmed a little, under a reflection that grows at a slant. */
@fragment
fn fs_glass(in: VertexOut) -> @location(0) vec4f {
  let n = normalize(in.normal);
  let v = normalize(frame.cameraPos.xyz - in.world);
  let nDotV = max(dot(n, v), 1e-3);
  let single = 0.04 + 0.96 * pow(1.0 - nDotV, 5.0);
  let share = 2.0 * single / (1.0 + single);
  let r = reflect(-v, n);
  let room = roomAt(in.world + n * 0.22);
  var reflected = textureSampleLevel(prefilterMap, linearSampler, r, 0.0).rgb * frame.lighting.x;
  if (room != 0u) {
    reflected = roomRadiance(roomLight(in.world, n, room), r);
  } else if (hdriActive(frame.sky)) {
    reflected = hdriRadiance(panorama, panoramaSampler, r, frame.sky, 0.0);
  }
  let l = normalize(frame.sunDir.xyz);
  let h = normalize(v + l);
  let nDotL = max(dot(n, l), 0.0);
  let glint = distributionGGX(max(dot(n, h), 0.0), 0.08) * visibilitySmithGGXCorrelated(nDotV, nDotL, 0.08) * single * nDotL * cascadeShadow(in.world, n, nDotL);
  var color = reflected * share + sunRadiance() * glint;
  var opacity = share + (1.0 - share) * 0.07;
  if ((in.flags & FLAG_SELECTED) != 0u) {
    color += vec3f(1.0, 0.55, 0.15) * 0.3;
    opacity = max(opacity, 0.4);
  }
  return vec4f(color, opacity);
}

/** Grading aids drawn on the ground: contour lines every 25 cm (stronger each metre) and the brush's ring. */
fn groundOverlay(in: VertexOut, color: vec3f) -> vec3f {
  // Screen derivatives first, while every pixel of the quad still runs the same code.
  let height = in.world.y + 0.005;
  let heightWidth = max(fwidth(height), 1e-4);
  let distance = length(in.world.xz - frame.overlay.yz);
  let ringWidth = max(fwidth(distance), 1e-3) * 1.5;
  if ((in.flags & FLAG_GROUND) == 0u) { return color; }
  var out = color;
  // Level ground has no contours to draw (and would sit right on one).
  let sloped = smoothstep(0.004, 0.02, 1.0 - normalize(in.normal).y);
  if (frame.overlay.x > 0.5 && sloped > 0.0) {
    let minor = 1.0 - clamp(abs(fract(height / 0.25 + 0.5) - 0.5) * 0.25 / heightWidth - 0.5, 0.0, 1.0);
    let major = 1.0 - clamp(abs(fract(height + 0.5) - 0.5) / heightWidth - 0.8, 0.0, 1.0);
    out = mix(out, out * 0.35, minor * 0.6 * sloped);
    out = mix(out, vec3f(0.9, 0.75, 0.35) * luminance(color) * 3.0 + 0.02, major * 0.8 * sloped);
  }
  if (frame.overlay.w > 0.0) {
    let ring = 1.0 - clamp(abs(distance - frame.overlay.w) / ringWidth - 0.5, 0.0, 1.0);
    let inside = select(0.0, 0.12, distance < frame.overlay.w);
    out = mix(out, vec3f(1.0, 0.85, 0.4) * max(luminance(color) * 4.0, 0.05), max(ring * 0.85, inside));
  }
  return out;
}

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  if (groundCut(in)) { discard; }
  let material = materials[in.material];
  var geometric = normalize(in.normal);
  if (!frontFacing) { geometric = -geometric; }
  let v = normalize(frame.cameraPos.xyz - in.world);
  // The ground's texture is laid from above, so it runs on unbroken over banks and slopes.
  var basis = planarFrame(geometric);
  if ((in.flags & FLAG_GROUND) != 0u) {
    let t = normalize(vec3f(1.0, 0.0, 0.0) - geometric * geometric.x);
    basis = SurfaceFrame(t, -cross(geometric, t), geometric);
  }
  var uvMetres = vec2f(dot(in.world, basis.t), dot(in.world, basis.v));
  // Deck parts carry their own UVs in metres along each board's grain (the frame's derivatives need uniform control flow).
  let meshBasis = uvFrame(geometric, in.world, in.uv);
  if (material.baseColor.w > 2.5) {
    basis = meshBasis;
    uvMetres = in.uv;
  }
  let dxMetres = dpdx(uvMetres);
  let dyMetres = dpdy(uvMetres);
  let surface = surfaceAt(in, material, basis, uvMetres, dxMetres, dyMetres, v);
  return vec4f(groundOverlay(in, shade(in, material, geometric, surface, v)), coverage(in));
}

@fragment
fn fs_model(in: VertexOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let material = materials[in.material];
  var geometric = normalize(in.normal);
  if (!frontFacing) { geometric = -geometric; }
  let basis = uvFrame(geometric, in.world, in.uv);
  let dx = dpdx(in.uv);
  let dy = dpdy(in.uv);
  if (cutAway(material, in.uv, dx, dy)) { discard; }
  let v = normalize(frame.cameraPos.xyz - in.world);
  let surface = modelSurface(material, basis, in.uv, dx, dy);
  return vec4f(shade(in, material, geometric, surface, v), coverage(in));
}

/** Lamps: small warm point lights with a smooth cut-off at their range (no shadows, but each keeps to its room). */
fn lampLight(world: vec3f, room: u32, n: vec3f, v: vec3f, nDotV: f32, roughness: f32, f0: vec3f, f90: f32, diffuseColor: vec3f) -> vec3f {
  var total = vec3f(0.0);
  let count = min(u32(frame.lampState.x), 24u);
  for (var i = 0u; i < count; i++) {
    let lamp = frame.lamps[i];
    if (u32(lamp.colour.w) != room) { continue; }
    let toLamp = lamp.position.xyz - world;
    let d2 = max(dot(toLamp, toLamp), 1e-3);
    let range = lamp.position.w;
    let window = clamp(1.0 - (d2 * d2) / (range * range * range * range), 0.0, 1.0);
    if (window <= 0.0) { continue; }
    let l = toLamp * inverseSqrt(d2);
    let nDotL = max(dot(n, l), 0.0);
    if (nDotL <= 0.0) { continue; }
    let h = normalize(v + l);
    let fresnel = f0 + (vec3f(f90) - f0) * pow(1.0 - max(dot(v, h), 0.0), 5.0);
    let specular = distributionGGX(max(dot(n, h), 0.0), roughness) * visibilitySmithGGXCorrelated(nDotV, nDotL, roughness) * fresnel;
    total += (diffuseColor / PI * (vec3f(1.0) - fresnel) + specular) * lamp.colour.rgb * nDotL * window * window / d2;
  }
  return total * select(1.0, frame.probeCell.w, room != 0u);
}

fn shade(in: VertexOut, material: Material, geometric: vec3f, surface: Surface, v: vec3f) -> vec3f {
  let n = surface.normal;
  let l = normalize(frame.sunDir.xyz);
  let h = normalize(v + l);
  let nDotV = max(dot(n, v), 1e-4);
  let nDotL = max(dot(n, l), 0.0);
  let nDotH = max(dot(n, h), 0.0);
  let vDotH = max(dot(v, h), 0.0);

  let base = surface.albedo;
  let roughness = clamp(surface.roughness, 0.03, 1.0);
  let metallic = material.metallic;
  let f90 = material.specular;
  let f0 = mix(vec3f(0.04 * f90), base, metallic);
  let diffuseColor = base * (1.0 - metallic);

  let fc = pow(1.0 - vDotH, 5.0);
  let fresnel = f0 + (vec3f(f90) - f0) * fc;
  let specular = distributionGGX(nDotH, roughness) * visibilitySmithGGXCorrelated(nDotV, nDotL, roughness) * fresnel;
  let diffuse = diffuseColor / PI * (vec3f(1.0) - fresnel);
  let geometricNDotL = max(dot(geometric, l), 0.0);
  let model = material.baseColor.w > 0.5 && material.baseColor.w < 2.5;
  let leaf = model && material.texture.y > 0.5;
  let sunlit = cascadeShadow(in.world, select(geometric, l, leaf), select(geometricNDotL, 1.0, leaf));
  let shadow = sunlit * smoothstep(0.0, 0.08, geometricNDotL + 0.04);
  // Under a pool's water: sunlight is dimmed on its way down and focused into caustics, skylight dimmed as it comes down.
  var sunThrough = vec3f(1.0);
  var skyThrough = vec3f(1.0);
  if ((in.flags & FLAG_UNDERWATER) != 0u) {
    let below = max(in.uv.x - in.world.y, 0.0);
    if (below > 0.0) {
      let down = refractedCosine(clamp(l.y, 0.0, 1.0));
      sunThrough = exp(-WATER_ABSORB * below / max(down, 0.2));
      skyThrough = exp(-WATER_ABSORB * below * 1.2);
      let sideways = sqrt(max(1.0 - down * down, 0.0));
      let flat = length(l.xz);
      let drift = select(vec2f(0.0), l.xz / flat * (sideways / max(down, 0.2)) * below, flat > 1e-4);
      sunThrough *= mix(1.0, caustics(in.world.xz + drift, frame.lawn.x), smoothstep(0.0, 0.3, below));
    }
  }
  let room = roomAt(in.world + geometric * 0.14);
  var direct = (diffuse + specular) * sunRadiance() * nDotL * shadow * sunThrough + lampLight(in.world, room, n, v, nDotV, roughness, f0, f90, diffuseColor);

  var ssao = screenOcclusion(in.clip.xy);
  if (leaf) {
    // Leaves glow with the light that comes through them, and scatter it among themselves.
    ssao = mix(1.0, ssao, 0.45);
    let through = max(dot(-n, l), 0.0) * 0.65 + 0.12 + pow(max(dot(-v, l), 0.0), 4.0) * 0.5;
    direct += base * vec3f(1.05, 1.25, 0.55) * through * sunRadiance() * sunlit / PI;
  }
  let occlusion = surface.occlusion * ssao;
  let brdf = textureSampleLevel(brdfLut, linearSampler, vec2f(nDotV, roughness), 0.0).rg;
  let r = reflect(-v, n);
  var irradiance = textureSampleLevel(irradianceMap, linearSampler, select(n, normalize(n + vec3f(0.0, 0.8, 0.0)), leaf), 0.0).rgb / PI;
  var prefiltered = textureSampleLevel(prefilterMap, linearSampler, r, roughness * frame.shadowParams.z).rgb;
  if (material.surface > 1.5 && hdriActive(frame.sky) && roughness < 0.12) {
    prefiltered = hdriRadiance(panorama, panoramaSampler, r, frame.sky, 0.0);
  }
  if (room != 0u) {
    let light = roomLight(in.world, geometric, room);
    irradiance = roomIrradiance(light, n);
    prefiltered = roomRadiance(light, r);
  } else {
    // Shade outdoors also gets light off sunlit things nearby, which the sky's map leaves out; it greys the lawn's green.
    irradiance = mix(irradiance, vec3f(luminance(irradiance)), 0.35) * 1.5;
  }
  let specularColor = f0 * brdf.x + vec3f(f90) * brdf.y;
  let energy = 1.0 + f0 * (1.0 / max(brdf.x + brdf.y, 1e-3) - 1.0);
  let horizon = clamp(1.0 + dot(r, geometric), 0.0, 1.0);
  var specularOcclusion = clamp(pow(nDotV + occlusion, exp2(-16.0 * roughness - 1.0)) - 1.0 + occlusion, 0.0, 1.0);
  if (material.surface > 1.5) { specularOcclusion = mix(1.0, specularOcclusion, 0.25); }
  let ambientSpecular = prefiltered * specularColor * energy * horizon * horizon * specularOcclusion;
  let ambientDiffuse = irradiance * diffuseColor * (vec3f(1.0) - specularColor) * multiBounce(occlusion, diffuseColor);
  let ambient = (ambientDiffuse + ambientSpecular) * select(frame.lighting.x, 1.0, room != 0u) * skyThrough;

  // Lamps glow in their own colour: outdoors once the dusk sensor turns them on, in rooms always.
  let glow = select(material.baseColor.rgb, (base * 0.6 + 0.25) * vec3f(1.0, 0.82, 0.6), model) * material.tint.w;
  var color = direct + ambient + glow * select(frame.lampState.y, 1.0, room != 0u);
  if ((in.flags & FLAG_SELECTED) != 0u) {
    let rim = pow(1.0 - nDotV, 2.0);
    let tint = vec3f(1.0, 0.55, 0.15) * max(luminance(color), 0.25) * (1.6 + 2.5 * rim);
    color = mix(color, tint, 0.45 + 0.35 * rim);
  }
  return finishColor(color, in.world);
}
