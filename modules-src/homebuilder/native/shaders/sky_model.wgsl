fn analyticSky(direction: vec3f, sunDir: vec3f) -> vec3f {
  let day = smoothstep(-0.12, 0.25, sunDir.y);
  let dusk = (1.0 - smoothstep(0.0, 0.35, sunDir.y)) * smoothstep(-0.15, 0.02, sunDir.y);
  let up = clamp(direction.y, 0.0, 1.0);
  let zenith = mix(vec3f(0.012, 0.018, 0.04), vec3f(0.16, 0.34, 0.78), day);
  let horizon = mix(vec3f(0.03, 0.035, 0.05), vec3f(0.62, 0.74, 0.88), day) + vec3f(0.55, 0.28, 0.1) * dusk;
  var sky = mix(horizon, zenith, pow(up, 0.45));
  let cosSun = max(dot(direction, sunDir), 0.0);
  let glowColor = mix(vec3f(1.0, 0.86, 0.66), vec3f(1.0, 0.55, 0.25), dusk);
  sky += glowColor * (pow(cosSun, 6.0) * 0.35 + pow(cosSun, 48.0) * 0.9) * max(day, dusk * 0.8);
  let below = clamp(-direction.y, 0.0, 1.0);
  let ground = mix(vec3f(0.02), vec3f(0.22, 0.2, 0.17), day) * (0.6 + 0.4 * up);
  return mix(sky, ground, smoothstep(0.0, 0.08, below)) * 1.6;
}

fn hdriActive(sky: SkyParams) -> bool {
  return sky.control.x > 0.5;
}

/** Panorama coordinates: u = 0.5 + azimuth / 2π (azimuth = atan2(x, z), turned by the sky's rotation), v from the zenith down to the crop. */
fn hdriUv(direction: vec3f, sky: SkyParams) -> vec2f {
  let azimuth = atan2(direction.x, direction.z) - sky.control.y;
  let u = fract(0.5 + azimuth / (2.0 * PI));
  let v = acos(clamp(direction.y, -1.0, 1.0)) / PI / sky.ground.w;
  return vec2f(u, min(v, 0.9995));
}

fn hdriDecode(texel: vec3f, sky: SkyParams) -> vec3f {
  return exp2(mix(sky.logLo.xyz, sky.logHi.xyz, texel));
}

fn hdriRadiance(panorama: texture_2d<f32>, panoramaSampler: sampler, direction: vec3f, sky: SkyParams, lod: f32) -> vec3f {
  let texel = textureSampleLevel(panorama, panoramaSampler, hdriUv(direction, sky), lod).rgb;
  let below = 1.0 - smoothstep(sky.control.z, sky.control.z + 0.04, direction.y);
  return mix(hdriDecode(texel, sky), sky.ground.rgb, below);
}

fn skyRadiance(panorama: texture_2d<f32>, panoramaSampler: sampler, direction: vec3f, sunDir: vec3f, sky: SkyParams, lod: f32) -> vec3f {
  if (hdriActive(sky)) {
    return hdriRadiance(panorama, panoramaSampler, direction, sky, lod);
  }
  return analyticSky(direction, sunDir);
}

fn sunDisk(direction: vec3f, sunDir: vec3f, sunColor: vec3f) -> vec3f {
  let cosSun = dot(direction, sunDir);
  let disk = smoothstep(0.99985, 0.99993, cosSun);
  return sunColor * disk * 60.0 * step(-0.02, sunDir.y);
}

/** Distant haze: the sky near the horizon in the view's direction, reached exponentially with distance. */
fn aerialPerspective(color: vec3f, world: vec3f, cameraPos: vec3f, panorama: texture_2d<f32>, panoramaSampler: sampler, sunDir: vec3f,
  sky: SkyParams) -> vec3f {
  let offset = world - cameraPos;
  let distance = length(offset);
  let density = sky.control.w;
  let amount = max(1.0 - exp(-distance * density), smoothstep(1400.0, 3600.0, distance));
  if (amount < 1e-3) { return color; }
  let flat = normalize(vec3f(offset.x, 0.0, offset.z) + vec3f(0.0, 1e-4, 0.0));
  let horizonDir = normalize(vec3f(flat.x, 0.035, flat.z));
  let haze = skyRadiance(panorama, panoramaSampler, horizonDir, sunDir, sky, 5.0);
  return mix(color, haze, amount);
}
