fn skyRadiance(direction: vec3f, sunDir: vec3f) -> vec3f {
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

fn sunDisk(direction: vec3f, sunDir: vec3f, sunColor: vec3f) -> vec3f {
  let cosSun = dot(direction, sunDir);
  let disk = smoothstep(0.99985, 0.99993, cosSun);
  return sunColor * disk * 60.0 * step(-0.02, sunDir.y);
}
