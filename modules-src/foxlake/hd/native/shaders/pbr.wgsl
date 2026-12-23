// Main forward pass: physically based shading (metallic-roughness) with albedo, normal, roughness and AO maps,
// cascaded sun shadows, image-based lighting from the sky, SSAO and exponential height fog. Rendered into a 4×
// multisampled HDR target.
struct VertexIn {
  @location(0) pos: vec3f,
  @location(1) nrm: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec4f,
  @location(4) mat: u32,
};

struct InstanceIn {
  @location(5) posYaw: vec4f,
  @location(6) scale: f32,
  @location(7) tint: vec4f,
  @location(8) phase: f32,
};

struct VertexOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) nrm: vec3f,
  @location(2) uv: vec2f,
  @location(3) color: vec4f,
  @location(4) @interpolate(flat) mat: u32,
  @location(5) tint: vec4f,
};

fn finish(world: vec3f, nrm: vec3f, uv: vec2f, color: vec4f, mat: u32, tint: vec4f) -> VertexOut {
  var o: VertexOut;
  o.clip = frame.viewProj * vec4f(world, 1.0);
  o.world = world;
  o.nrm = nrm;
  o.uv = uv;
  o.color = color;
  o.mat = mat;
  o.tint = tint;
  return o;
}

@vertex
fn vs_static(v: VertexIn) -> VertexOut {
  return finish(v.pos, v.nrm, v.uv, v.color, v.mat, vec4f(1.0));
}

@vertex
fn vs_instanced(v: VertexIn, i: InstanceIn) -> VertexOut {
  let local = v.pos * i.scale;
  var world = rotateY(local, i.posYaw.w) + i.posYaw.xyz;
  world += sway(v.pos, world, i.phase, frame.cameraPos.w, v.mat);
  let nrm = rotateY(v.nrm, i.posYaw.w);
  // Instanced props carry their world-space UVs for the planar textures.
  return finish(world, nrm, v.uv, v.color, v.mat, i.tint);
}

// Screen-space derivatives are taken once at the top of the fragment shader (uniform control flow); the sampling
// below then uses explicit gradients, so material branches can differ per pixel.
struct Grads {
  dpx: vec3f,
  dpy: vec3f,
};

// A texture mapping: coordinates and their screen derivatives.
struct Mapping {
  uv: vec2f,
  dx: vec2f,
  dy: vec2f,
};

fn perturb(n: vec3f, g: Grads, map: Mapping, tangentNormal: vec3f) -> vec3f {
  // Cotangent frame from the derivatives: no tangent attribute needed.
  let dp2perp = cross(g.dpy, n);
  let dp1perp = cross(n, g.dpx);
  let t = dp2perp * map.dx.x + dp1perp * map.dy.x;
  let b = dp2perp * map.dx.y + dp1perp * map.dy.y;
  let invmax = inverseSqrt(max(dot(t, t), dot(b, b)) + 1e-12);
  let tbn = mat3x3f(t * invmax, b * invmax, n);
  return normalize(tbn * tangentNormal);
}

struct Surface {
  albedo: vec3f,
  normal: vec3f,
  rough: f32,
  ao: f32,
};

fn layerReady(layer: i32, detail: bool) -> bool {
  if (layer < 0) { return false; }
  let mask = select(frame.texReady.x, frame.texReady.y, detail);
  return ((mask >> u32(layer)) & 1u) == 1u;
}

fn scaled(map: Mapping, scale: f32) -> Mapping {
  var o: Mapping;
  o.uv = map.uv / scale;
  o.dx = map.dx / scale;
  o.dy = map.dy / scale;
  return o;
}

// Samples one material; when its texture set has not streamed in yet, falls back to the tint with a little value
// noise so surfaces never read as flat colour.
fn materialSurface(m: Material, map0: Mapping, n: vec3f, g: Grads, world: vec3f) -> Surface {
  var s: Surface;
  let map = scaled(map0, m.scale);
  // The material's tint is its average colour: the stand-in until its texture set streams in, or the colour of
  // untextured finishes (metal, glass, paint).
  var albedo = m.tint.rgb * (0.9 + 0.2 * valueNoise(world.xz * 1.7 + world.y));
  if (layerReady(m.albedo, false)) {
    // Texture sets are baked around a linear mean of 0.5, so the tint keeps setting each finish's average colour.
    albedo = m.tint.rgb * 2.0 * textureSampleGrad(albedoArray, repeatSampler, map.uv, m.albedo, map.dx, map.dy).rgb;
  }
  var nt = vec3f(0.0, 0.0, 1.0);
  var rough = m.rough;
  var ao = 1.0;
  if (layerReady(m.detail, true)) {
    let d = textureSampleGrad(detailArray, repeatSampler, map.uv, m.detail, map.dx, map.dy);
    let xy = d.xy * 2.0 - 1.0;
    nt = vec3f(xy, sqrt(max(0.0, 1.0 - dot(xy, xy))));
    rough = clamp(d.z * m.rough * 2.0, 0.04, 1.0);
    ao = d.w;
  }
  s.albedo = albedo;
  s.normal = perturb(n, g, map, nt);
  s.rough = rough;
  s.ao = ao;
  return s;
}

fn planar(world: vec3f, g: Grads, axis: u32) -> Mapping {
  var m: Mapping;
  if (axis == 0u) { m.uv = world.zy; m.dx = g.dpx.zy; m.dy = g.dpy.zy; }
  else if (axis == 1u) { m.uv = world.xz; m.dx = g.dpx.xz; m.dy = g.dpy.xz; }
  else { m.uv = world.xy; m.dx = g.dpx.xy; m.dy = g.dpy.xy; }
  return m;
}

// Triplanar blend of a layer (rock on cliffs, so slopes never stretch a texture).
fn triplanarSurface(m: Material, world: vec3f, n: vec3f, g: Grads) -> Surface {
  var w = pow(abs(n), vec3f(4.0));
  w /= (w.x + w.y + w.z);
  let sx = materialSurface(m, planar(world, g, 0u), n, g, world);
  let sy = materialSurface(m, planar(world, g, 1u), n, g, world);
  let sz = materialSurface(m, planar(world, g, 2u), n, g, world);
  var s: Surface;
  s.albedo = sx.albedo * w.x + sy.albedo * w.y + sz.albedo * w.z;
  s.normal = normalize(sx.normal * w.x + sy.normal * w.y + sz.normal * w.z);
  s.rough = sx.rough * w.x + sy.rough * w.y + sz.rough * w.z;
  s.ao = sx.ao * w.x + sy.ao * w.y + sz.ao * w.z;
  return s;
}

fn mixSurface(a: Surface, b: Surface, t: f32) -> Surface {
  var s: Surface;
  s.albedo = mix(a.albedo, b.albedo, t);
  s.normal = normalize(mix(a.normal, b.normal, t));
  s.rough = mix(a.rough, b.rough, t);
  s.ao = mix(a.ao, b.ao, t);
  return s;
}

// Lane markings drawn from the street's UVs: u runs along the street (m), v across it (m from the centreline).
fn laneMarking(uv: vec2f, code: f32, aaWidth: f32) -> vec4f {
  if (code < 0.05) { return vec4f(0.0); }
  let across = uv.y;
  let along = uv.x;
  let aa = aaWidth * 0.75 + 0.002;
  let yellow = vec3f(0.78, 0.6, 0.12);
  let white = vec3f(0.85, 0.85, 0.82);
  if (code > 0.75) {
    // Double yellow centre line and white edge lines.
    let centre = max(1.0 - smoothstep(0.05 - aa, 0.05 + aa, abs(abs(across) - 0.12)), 0.0);
    let half = abs(across);
    let edge = 1.0 - smoothstep(0.06 - aa, 0.06 + aa, abs(half - 4.55));
    if (centre > 0.0) { return vec4f(yellow, centre); }
    return vec4f(white, edge);
  }
  // Dashed centre line: 3 m dash, 6 m gap.
  let dash = step(fract(along / 9.0), 0.333);
  let line = (1.0 - smoothstep(0.06 - aa, 0.06 + aa, abs(across))) * dash;
  return vec4f(yellow, line * smoothstep(0.05, 0.4, code));
}

struct FragOut {
  @location(0) color: vec4f,
};

fn shade(in: VertexOut, front: bool, g: Grads, uvMap: Mapping) -> vec3f {
  let m = materials[in.mat];
  var n = normalize(in.nrm);
  if (!front) { n = -n; }
  var s: Surface;
  var base = srgbToLinear(in.color.rgb);
  if (m.mode == MODE_TERRAIN) {
    let splatUv = (in.world.xz + 1024.0) / 2048.0;
    var splat = vec4f(0.0);
    if (frame.texReady.w == 1u) {
      splat = in.color;
    } else if (all(splatUv >= vec2f(0.0)) && all(splatUv <= vec2f(1.0))) {
      splat = textureSampleLevel(splatMap, linearClamp, splatUv, 0.0);
    }
    // Layers: wild grass (base), mown lawn, dirt, paving, forest floor; rock by slope.
    let grassM = materials[5u];
    let dirtM = materials[7u];
    let rockM = materials[8u];
    // Paved ground: concrete in the splat-texture towns, asphalt parking lots in Montello's cover.
    let paveM = materials[select(2u, 1u, frame.texReady.w == 1u)];
    let ground = planar(in.world, g, 1u);
    let wild = materialSurface(grassM, ground, n, g, in.world);
    var surf = wild;
    // Wild grass: drier and more varied than the mown lawns.
    let wildPatch = valueNoise(in.world.xz * 0.045);
    surf.albedo *= mix(vec3f(1.02, 1.0, 0.7), vec3f(0.82, 1.0, 0.78), wildPatch);
    let lawn = materialSurface(grassM, scaled(ground, 0.77), n, g, in.world);
    surf = mixSurface(surf, lawn, splat.r);
    let dirt = materialSurface(dirtM, ground, n, g, in.world);
    // Height-aware blend: dirt shows first in the low parts of the grass detail.
    let dirtT = smoothstep(0.0, 1.0, saturate(splat.g * 1.6 - (1.0 - wild.ao) * 0.6));
    surf = mixSurface(surf, dirt, dirtT);
    let forest = dirt;
    var forestS = forest;
    forestS.albedo *= vec3f(0.55, 0.5, 0.42);
    surf = mixSurface(surf, forestS, splat.a * 0.85);
    let pave = materialSurface(paveM, ground, n, g, in.world);
    // The splat texels are 4 m: sharpen the paving edge so it doesn't fade across the neighbouring grass.
    surf = mixSurface(surf, pave, select(smoothstep(0.3, 0.7, splat.b), smoothstep(0.15, 0.85, splat.b), frame.texReady.w == 1u));
    let slope = 1.0 - n.y;
    let rock = triplanarSurface(rockM, in.world, n, g);
    surf = mixSurface(surf, rock, smoothstep(0.22, 0.38, slope));
    s = surf;
    base = vec3f(1.0);
  } else {
    s = materialSurface(m, uvMap, n, g, in.world);
  }
  var albedo = s.albedo * base;
  // Instance tint: car paint replaces the colour, foliage and bark multiply it.
  if (m.mode == MODE_PAINT && in.color.a < 0.75) { albedo = s.albedo * srgbToLinear(in.tint.rgb); }
  if (m.mode == MODE_FOLIAGE) { albedo *= in.tint.rgb; }
  var rough = s.rough;
  var spec = m.spec;
  var metal = m.metal;
  if (m.mode == MODE_ROAD) {
    let mark = laneMarking(in.uv, in.color.a, abs(uvMap.dx.y) + abs(uvMap.dy.y));
    albedo = mix(albedo, mark.rgb, mark.a);
  }
  if (m.mode == MODE_SLABS) {
    // Sidewalk and driveway joints every 1.5 m.
    let j = abs(fract(in.uv.x / 1.5 + 0.5) - 0.5) * 1.5;
    let line = 1.0 - smoothstep(0.004, 0.012 + abs(uvMap.dx.x) + abs(uvMap.dy.x), j);
    albedo *= 1.0 - line * 0.45;
  }
  if (m.mode == MODE_GLASS) {
    rough = 0.04;
    spec = 1.0;
    metal = 0.0;
  }
  if (m.mode == MODE_WATER) {
    // Two drifting ripple layers, fading with distance so the far water lies calm and mirror-like.
    let t = frame.cameraPos.w;
    let p = in.world.xz;
    let e = 0.35;
    let w1 = vec2f(valueNoise(p * 0.55 + vec2f(t * 0.21, t * 0.13)) - valueNoise(p * 0.55 + vec2f(e, 0.0) + vec2f(t * 0.21, t * 0.13)),
                   valueNoise(p * 0.55 + vec2f(t * 0.21, t * 0.13)) - valueNoise(p * 0.55 + vec2f(0.0, e) + vec2f(t * 0.21, t * 0.13)));
    let w2 = vec2f(valueNoise(p * 1.7 - vec2f(t * 0.37, t * 0.29)) - valueNoise(p * 1.7 + vec2f(e, 0.0) - vec2f(t * 0.37, t * 0.29)),
                   valueNoise(p * 1.7 - vec2f(t * 0.37, t * 0.29)) - valueNoise(p * 1.7 + vec2f(0.0, e) - vec2f(t * 0.37, t * 0.29)));
    let dist = length(frame.cameraPos.xyz - in.world);
    let k = mix(0.16, 0.02, saturate(dist / 300.0));
    s.normal = normalize(vec3f((w1.x + w2.x * 0.5) * k, 1.0, (w1.y + w2.y * 0.5) * k));
    albedo = m.tint.rgb;
    rough = 0.05;
    spec = 1.0;
    metal = 0.0;
  }
  let nrm = s.normal;
  let v = normalize(frame.cameraPos.xyz - in.world);
  let l = frame.sunDir.xyz;
  let h = normalize(v + l);
  let nl = max(dot(nrm, l), 0.0);
  let nv = max(dot(nrm, v), 1e-4);
  let nh = max(dot(nrm, h), 0.0);
  let vh = max(dot(v, h), 0.0);
  let viewDepth = -(frame.view * vec4f(in.world, 1.0)).z;
  let shadow = select(1.0, shadowFactor(in.world, normalize(in.nrm), viewDepth), nl > 0.0 && frame.sunDir.y > -0.05);
  let f0 = mix(vec3f(0.04), albedo, metal);
  let F = fresnelSchlick(vh, f0);
  let diffuse = albedo * (1.0 - metal) / PI;
  let specular = distributionGGX(nh, rough) * visibilitySmith(nv, nl, rough) * F * spec;
  let sun = frame.sunColor.rgb * frame.sunDir.w;
  var color = (diffuse * (1.0 - F * spec) + specular) * sun * nl * shadow;
  // Image-based lighting.
  let screenUv = in.clip.xy * frame.screen.zw;
  let ssao = mix(1.0, textureSampleLevel(aoMap, linearClamp, screenUv, 0.0).r, frame.params.z);
  let ao = s.ao * ssao;
  // Sky light, partly desaturated: the raw sky irradiance paints shade a stronger blue than a camera sees.
  let skyLight = textureSampleLevel(irradianceMap, linearClamp, nrm, 0.0).rgb;
  let irradiance = mix(skyLight, vec3f(dot(skyLight, vec3f(0.2126, 0.7152, 0.0722))), 0.35) * frame.ambient.rgb;
  color += irradiance * diffuse * PI * ao;
  if (spec > 0.0) {
    let r = reflect(-v, nrm);
    let mips = f32(textureNumLevels(specularMap) - 1u);
    let pre = textureSampleLevel(specularMap, linearClamp, r, rough * mips).rgb * frame.ambient.rgb;
    let brdf = textureSampleLevel(brdfLut, linearClamp, vec2f(nv, rough), 0.0).rg;
    let fr = fresnelSchlick(nv, f0);
    color += pre * (fr * brdf.x + brdf.y) * spec * ao;
  }
  if (m.mode == MODE_EMISSIVE) {
    color += srgbToLinear(in.color.rgb) * m.emissive * mix(0.15, 1.0, frame.params.w) * frame.ambient.w;
  }
  // Lit windows at night: some panes glow warm. Each window carries its own random in vertex alpha, so a pane lights
  // whole (alpha 1 = glass with no window identity, e.g. imported models, stays dark).
  if (m.mode == MODE_GLASS && frame.params.w > 0.01) {
    let lit = step(0.55, in.color.a) * step(in.color.a, 0.995);
    color += vec3f(1.0, 0.72, 0.42) * lit * 2.2 * frame.params.w;
  }
  return heightFog(in.world, color);
}

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) front: bool) -> FragOut {
  var g: Grads;
  g.dpx = dpdx(in.world);
  g.dpy = dpdy(in.world);
  var uvMap: Mapping;
  uvMap.uv = in.uv;
  uvMap.dx = dpdx(in.uv);
  uvMap.dy = dpdy(in.uv);
  var o: FragOut;
  o.color = vec4f(shade(in, front, g, uvMap), 1.0);
  return o;
}
