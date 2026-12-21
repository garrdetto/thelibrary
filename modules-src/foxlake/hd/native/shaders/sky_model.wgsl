// Analytic sky: Rayleigh-like gradient, Mie halo, sun disk, night sky. Radiance in the engine's linear units
// (scaled so a midday sky lights the ground at roughly π).
fn skyRadiance(dir: vec3f, sun: vec3f, disk: bool) -> vec3f {
  let d = normalize(dir);
  let up = max(d.y, 0.0);
  let sunH = sun.y;
  let day = smoothstep(-0.12, 0.25, sunH);
  let dusk = (1.0 - smoothstep(0.0, 0.35, abs(sunH - 0.02))) * smoothstep(-0.2, 0.0, sunH);
  let zenith = mix(vec3f(0.004, 0.006, 0.015), vec3f(0.16, 0.34, 0.85), day);
  let horizon = mix(vec3f(0.012, 0.015, 0.03), vec3f(0.62, 0.74, 0.92), day);
  let t = pow(1.0 - up, 4.0);
  var c = mix(zenith, horizon, t);
  let cosSun = dot(d, sun);
  let toward = max(cosSun, 0.0);
  c += vec3f(1.0, 0.45, 0.18) * dusk * pow(toward, 3.0) * (0.6 + 1.4 * t);
  // Mie forward scattering around the sun.
  let g = 0.76;
  let mie = (1.0 - g * g) / pow(1.0 + g * g - 2.0 * g * cosSun, 1.5);
  c += vec3f(1.0, 0.9, 0.75) * mie * 0.012 * day;
  if (disk) {
    let sunDisk = smoothstep(0.99985, 0.99995, cosSun) * smoothstep(-0.02, 0.02, sunH);
    c += vec3f(1.0, 0.95, 0.85) * sunDisk * 600.0 * mix(0.25, 1.0, day);
  }
  // Below the horizon: a dim ground bounce so reflections never show black.
  if (d.y < 0.0) {
    let ground = mix(vec3f(0.01, 0.012, 0.01), vec3f(0.18, 0.2, 0.16), day);
    c = mix(horizon * 0.6, ground, smoothstep(0.0, -0.15, d.y));
  }
  return c * 1.6;
}
