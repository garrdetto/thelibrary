/** The sky dome and lake surface shaders, written twice: GLSL for the WebGL2 engine and WGSL for the WebGPU engine. */
import { ShaderStore } from '@babylonjs/core/Engines/shaderStore'
import { Effect } from '@babylonjs/core/Materials/effect'
import { FLOOD } from '../game/BowBoat'

const skyFunctions = /* glsl */ `
uniform vec3 sunDir;
uniform vec3 moonDir;
uniform float night;
uniform float glow;
vec3 skyColor(vec3 d) {
  float y = clamp(d.y, -0.2, 1.0);
  vec3 zenith = mix(vec3(0.16, 0.3, 0.55), vec3(0.012, 0.02, 0.05), night);
  vec3 horizon = mix(vec3(0.66, 0.72, 0.74), vec3(0.045, 0.065, 0.11), night);
  vec3 col = mix(horizon, zenith, pow(max(y, 0.0), 0.55));
  float toward = max(dot(normalize(vec3(d.x, 0.0, d.z) + 1e-4), normalize(vec3(sunDir.x, 0.0, sunDir.z) + 1e-4)), 0.0);
  float sunUp = smoothstep(-0.16, 0.04, sunDir.y);
  col = mix(col, vec3(1.0, 0.52, 0.26), pow(toward, 4.0) * (1.0 - smoothstep(0.0, 0.5, y)) * (0.3 + glow * 0.6) * sunUp);
  col += vec3(0.95, 0.38, 0.16) * glow * pow(1.0 - max(y, 0.0), 7.0) * 0.3 * (0.4 + 0.6 * toward);
  float sun = max(dot(d, sunDir), 0.0);
#ifdef RR_LAKE
  // Separate the small solar disc from forward scattering in the haze.
  float discLight = smoothstep(0.99994, 0.999987, sun);
  float haze = 0.012 / (1.018 - min(1.0, sun));
  col += vec3(1.0, 0.86, 0.68) * (discLight * 2.5 + haze + 0.35 * pow(sun, 450.0)) * smoothstep(-0.03, 0.02, sunDir.y);
#else
  col += vec3(1.0, 0.82, 0.6) * (pow(sun, 1200.0) * 40.0 + pow(sun, 60.0) * 0.6 + pow(sun, 8.0) * 0.12) * smoothstep(-0.03, 0.02, sunDir.y);
#endif
  float moon = max(dot(d, moonDir), 0.0);
  col += vec3(0.55, 0.64, 0.85) * (pow(moon, 60.0) * 0.22 + pow(moon, 6.0) * 0.04) * night * smoothstep(-0.05, 0.05, moonDir.y);
  return col;
}
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float vnoise(vec2 p) {
  vec2 i = floor(p); vec2 f = fract(p); vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2(1, 0)), u.x), mix(hash12(i + vec2(0, 1)), hash12(i + vec2(1, 1)), u.x), u.y);
}
float fbm2(vec2 p) { float s = 0.0; float a = 0.5; for (int i = 0; i < 5; i++) { s += vnoise(p) * a; p = p * 2.03 + 17.1; a *= 0.5; } return s; }
#ifdef RR_LAKE
uniform sampler2D skyMap;
uniform vec3 hazeColor;
// The scanned sky (scripts/rackreel/sky.mjs): the upper half of the sphere with the sun in the middle column.
vec3 lakeSky(vec3 d, float disc) {
  float turn = atan(d.z, d.x) - atan(sunDir.z, sunDir.x);
  vec2 at = vec2(0.5 + turn / 6.2831853, 1.0 - asin(clamp(d.y, 0.0, 1.0)) / 1.5707963);
  vec3 day = pow(textureLod(skyMap, at, 0.0).rgb, vec3(2.2)) * 3.0;
  float low = 1.0 - smoothstep(0.0, 0.26, d.y);
  day = mix(day, hazeColor * 1.25, low * low * 0.8);
  float sun = max(dot(d, sunDir), 0.0);
  day += vec3(1.0, 0.9, 0.74) * (smoothstep(0.99994, 0.999985, sun) * 60.0 * disc + pow(sun, 900.0) * 1.6 + pow(sun, 48.0) * 0.22) * smoothstep(-0.03, 0.02, sunDir.y);
  day = mix(day, day * vec3(0.95, 0.56, 0.4) + vec3(0.9, 0.34, 0.12) * low * 0.35 * pow(max(dot(normalize(d.xz + 1e-4), normalize(sunDir.xz + 1e-4)), 0.0), 2.0), glow);
  return mix(day, skyColor(d), night);
}
#endif
`

Effect.ShadersStore.rrSkyVertexShader = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 worldViewProjection;
varying vec3 vDir;
void main() {
  vDir = position;
  vec4 p = worldViewProjection * vec4(position, 1.0);
  gl_Position = p.xyww;
#ifdef REVERSE_DEPTH
  gl_Position.z = -p.w * 0.99999;
#else
  gl_Position.z = p.w * 0.99999;
#endif
}`

Effect.ShadersStore.rrSkyFragmentShader = /* glsl */ `
precision highp float;
varying vec3 vDir;
uniform float time;
${skyFunctions}
void main() {
  vec3 d = normalize(vDir);
#ifdef RR_LAKE
  vec3 col = lakeSky(d, 1.0);
  if (d.y > 0.0 && night > 0.01) {
#else
  vec3 col = skyColor(d);
  if (d.y > 0.0) {
#endif
    vec2 sp = vec2(atan(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 95.0;
    vec2 cell = floor(sp);
    float h = hash12(cell);
    vec2 off = vec2(hash12(cell + 7.31), hash12(cell + 3.17)) - 0.5;
    float star = step(0.982, h) * smoothstep(0.2, 0.0, length(fract(sp) - 0.5 - off * 0.55)) * (0.65 + 0.35 * sin(time * (1.5 + h * 3.0) + h * 60.0));
    col += vec3(0.85, 0.9, 1.0) * star * night * smoothstep(0.03, 0.22, d.y) * (1.0 + step(0.997, h) * 1.5);
    float md = dot(d, moonDir);
    float disc = smoothstep(0.99989, 0.99993, md) * smoothstep(-0.02, 0.02, moonDir.y);
    if (disc > 0.0) {
      vec2 mare = d.xz * 900.0;
      vec3 moonCol = vec3(0.96, 0.95, 0.88) * (1.55 - 0.35 * smoothstep(0.4, 0.7, fbm2(mare)));
      col = mix(col, moonCol, disc);
    }
    vec2 uv = d.xz / (d.y + 0.12) * 1.6 + vec2(time * 0.004, time * 0.0015);
#ifdef RR_LAKE
    // Shade along the projected sun direction using the same density field.
    float density = fbm2(uv);
    float facing = vnoise(uv + sunDir.xz * 0.19);
    float c = smoothstep(0.46, 0.74, density);
    float shade = clamp(0.42 + 0.85 * (facing - density) + 0.65 * (density - 0.48), 0.0, 1.0);
#else
    float c = smoothstep(0.5, 0.85, fbm2(uv));
    float shade = fbm2(uv * 1.7 + 4.0);
#endif
    vec3 cloud = mix(vec3(0.95, 0.88, 0.8), vec3(0.52, 0.55, 0.6), shade);
    float sunLit = pow(max(dot(d, sunDir), 0.0), 6.0);
    cloud += vec3(1.0, 0.6, 0.3) * sunLit * (0.6 + glow * 0.8);
    cloud = mix(cloud, vec3(1.0, 0.55, 0.35) * (1.1 - shade * 0.5), glow * 0.55);
    vec3 nightCloud = vec3(0.05, 0.06, 0.085) + vec3(0.12, 0.13, 0.16) * pow(max(dot(d, moonDir), 0.0), 4.0) * (1.0 - shade);
    cloud = mix(cloud, nightCloud, night);
#ifdef RR_LAKE
    c *= night;
#endif
    col = mix(col, cloud, c * smoothstep(0.0, 0.18, d.y) * 0.85);
  }
  gl_FragColor = vec4(col, 1.0);
}`

Effect.ShadersStore.rrWaterVertexShader = /* glsl */ `
precision highp float;
attribute vec3 position;
uniform mat4 world;
uniform mat4 viewProjection;
varying vec3 vWorld;
#ifdef RR_LAKE
varying vec4 vClip;
#endif
void main() {
  vec4 w = world * vec4(position, 1.0);
  vWorld = w.xyz;
  gl_Position = viewProjection * w;
#ifdef RR_LAKE
  vClip = gl_Position;
#endif
}`

Effect.ShadersStore.rrWaterFragmentShader = /* glsl */ `
precision highp float;
varying vec3 vWorld;
uniform vec3 cameraPos;
uniform vec3 fogColor;
uniform float fogDensity;
uniform float time;
uniform float worldSize;
uniform vec2 mapOrigin;
uniform sampler2D depthMap;
uniform vec3 lampPos;
uniform vec3 lampDir;
uniform vec3 lampColor;
#ifdef RR_LAKE
uniform vec4 pierFrame;
uniform float pierHalf;
uniform vec3 hullCenter;
uniform float hullYaw;
uniform float hullVisible;
uniform sampler2D mirrorMap;
uniform float mirrorOn;
varying vec4 vClip;
#endif
${skyFunctions}
vec2 waveGrad(vec2 p) {
  vec2 g = vec2(0.0);
  vec4 dirs[4];
  dirs[0] = vec4(0.8, 0.6, 0.55, 0.05);
  dirs[1] = vec4(-0.4, 0.9, 1.1, 0.03);
  dirs[2] = vec4(0.95, -0.3, 2.3, 0.012);
  dirs[3] = vec4(-0.7, -0.7, 3.7, 0.008);
  for (int i = 0; i < 4; i++) {
    vec2 dir = normalize(dirs[i].xy);
    float k = dirs[i].z;
    float ph = dot(dir, p) * k + time * sqrt(9.8 * k);
    g += dir * k * dirs[i].w * cos(ph);
  }
  vec2 q = p * 0.9 + vec2(time * 0.4, time * 0.25);
  g += (vec2(vnoise(q), vnoise(q + 9.1)) - 0.5) * 0.06;
  return g;
}
void main() {
  vec2 uv = (vWorld.xz - mapOrigin + worldSize * 0.5) / worldSize;
  float depth = texture2D(depthMap, uv).r * 24.0;
  if (depth < 0.001) discard;
  vec3 V = normalize(cameraPos - vWorld);
  float dist = length(cameraPos - vWorld);
#ifdef RR_LAKE
  // Capillary waves fade out before they become subpixel shimmer.
  vec2 wind = vWorld.xz * vec2(4.8, 7.2) + vec2(time * 1.1, time * 0.48);
  float ripple = (vnoise(wind) - 0.5) * (1.0 - smoothstep(6.0, 38.0, dist));
  vec2 g = (waveGrad(vWorld.xz) + vec2(0.048, 0.082) * ripple) * mix(1.0, 0.24, smoothstep(22.0, 210.0, dist)) * mix(0.42, 1.0, smoothstep(0.0, 0.85, depth));
#else
  vec2 g = waveGrad(vWorld.xz) * mix(1.0, 0.35, smoothstep(40.0, 260.0, dist));
#endif
  vec3 N = normalize(vec3(-g.x, 1.0, -g.y));
  float fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  vec3 R = reflect(-V, N);
  R.y = abs(R.y);
#ifdef RR_LAKE
  vec3 refl = lakeSky(R, 0.0);
  // The wooded far shore, where the ray leaves low over the water.
  float shoreLine = 0.085 + 0.03 * vnoise(vec2(atan(R.z, R.x) * 21.0, 3.0)) + 0.018 * vnoise(vec2(atan(R.z, R.x) * 95.0, 9.0));
  vec3 shoreTint = mix(vec3(0.05, 0.058, 0.026), hazeColor, 0.22) * mix(1.0, 0.1, night);
  refl = mix(shoreTint, refl, smoothstep(shoreLine - 0.02, shoreLine + 0.025, R.y));
  if (mirrorOn > 0.5) {
    vec2 screen = vClip.xy / vClip.w * 0.5 + 0.5;
    screen += vec2(g.x, abs(g.y) + 0.35 * abs(g.x)) * vec2(0.55, 0.9) * mix(1.0, 0.45, smoothstep(6.0, 90.0, dist));
    refl = textureLod(mirrorMap, clamp(screen, 0.002, 0.998), 0.0).rgb;
  }
  // Longer paths through tannin-stained water absorb red first.
  float pathLength = depth / sqrt(0.44 + 0.56 * V.y * V.y);
  vec3 transmission = exp(vec3(-0.93, -0.52, -0.42) * pathLength);
  vec3 body = mix(vec3(0.014, 0.058, 0.064), vec3(0.29, 0.32, 0.18), transmission) * mix(1.0, 0.16, night);
#else
  vec3 refl = skyColor(R) * 0.92;
  vec3 shallow = vec3(0.16, 0.24, 0.17);
  vec3 deep = vec3(0.012, 0.045, 0.055);
  vec3 body = mix(shallow, deep, smoothstep(0.2, 7.0, depth)) * mix(1.0, 0.16, night);
#endif
#ifdef RR_LAKE
  // The sun breaks up on finer chop than the waves that bend the reflections: sparks up close, a broken streak farther out.
  float near = 1.0 - smoothstep(5.0, 60.0, dist);
  vec2 chopAt = vWorld.xz * 9.0 + vec2(time * 1.7, -time * 1.1);
  vec2 sparkAt = vWorld.xz * 23.0 + vec2(-time * 2.3, time * 1.9);
  vec2 chop = (vec2(vnoise(chopAt), vnoise(chopAt + 31.7)) - 0.5) * 0.3 + (vec2(vnoise(sparkAt), vnoise(sparkAt + 17.3)) - 0.5) * 0.24 * near;
  vec3 glitter = reflect(-V, normalize(vec3(-g.x + chop.x, 1.0, -g.y + chop.y)));
  float sunGlint = max(dot(glitter, sunDir), 0.0);
  float spec = (pow(sunGlint, 2200.0) * mix(1.6, 5.0, near) + pow(max(dot(R, sunDir), 0.0), 60.0) * 0.05) * smoothstep(-0.02, 0.06, sunDir.y);
#else
  float spec = (pow(max(dot(R, sunDir), 0.0), 520.0) * 9.0 + pow(max(dot(R, sunDir), 0.0), 40.0) * 0.18) * smoothstep(-0.02, 0.06, sunDir.y);
#endif
  float mspec = (pow(max(dot(R, moonDir), 0.0), 380.0) * 4.0 + pow(max(dot(R, moonDir), 0.0), 28.0) * 0.07) * night * smoothstep(-0.02, 0.06, moonDir.y);
  vec3 col = mix(body, refl, fres) + vec3(1.0, 0.86, 0.66) * spec + vec3(0.72, 0.8, 0.95) * mspec;
#ifdef RR_LAKE
  // Approximate short reflected silhouettes by intersecting the reflected
  // wave ray with the pier deck and the local boat's waterline footprint.
  vec2 pierOffset = vWorld.xz - pierFrame.xy;
  if (dot(pierOffset, pierOffset) < 225.0) {
    vec2 axis = pierFrame.zw;
    vec2 lateral = vec2(axis.y, -axis.x);
    vec2 probe = pierOffset + R.xz * (0.5 / max(0.15, R.y));
    float edgeDist = max(abs(dot(probe, lateral)) - 0.95, abs(dot(probe, axis)) - pierHalf);
    float pierShade = max(abs(dot(pierOffset, lateral)) - 0.94, abs(dot(pierOffset, axis)) - pierHalf);
    col = mix(col, vec3(0.13, 0.103, 0.074) * (1.0 - night * 0.84), (1.0 - smoothstep(-0.1, 0.18, edgeDist)) * (0.32 + 0.5 * fres));
    col *= 0.42 + 0.58 * smoothstep(-0.1, 0.6, pierShade);
  }
  vec2 offsetHull = vWorld.xz - hullCenter.xz;
  if (dot(offsetHull, offsetHull) < 49.0 && hullVisible > 0.5) {
    vec2 bow = vec2(sin(hullYaw), cos(hullYaw));
    vec2 beam = vec2(bow.y, -bow.x);
    vec2 contact = vec2(dot(offsetHull, beam), dot(offsetHull, bow));
    vec2 hit = contact + vec2(dot(R.xz, beam), dot(R.xz, bow)) * (0.34 / max(0.12, R.y));
    float taper = smoothstep(0.6, 3.0, hit.y);
    float rim = max(abs(hit.x) - 1.05 + taper * 0.91, abs(hit.y) - 2.73);
    float red = (1.0 - smoothstep(-0.16, 0.21, rim)) * (0.28 + 0.45 * fres) * (1.0 - step(0.5, mirrorOn));
    col = mix(col, vec3(0.235, 0.038, 0.031) * (1.0 - night * 0.9), red);
    float gap = max(abs(contact.x) - 0.9 + smoothstep(0.5, 2.75, contact.y) * 0.83, abs(contact.y) - 2.6);
    col *= 0.46 + 0.54 * smoothstep(-0.04, 0.47, gap);
  }
  if (depth < 0.32) {
    float froth = smoothstep(0.52, 0.77, vnoise(vWorld.xz * 3.1 + time * 0.24));
    float edge = 1.0 - smoothstep(0.02, 0.27, depth);
    col = mix(col, vec3(0.81, 0.84, 0.76), froth * edge * 0.44 * (1.0 - night * 0.9));
  }
#else
  float foam = (1.0 - smoothstep(0.0, 0.32, depth)) * smoothstep(0.35, 0.75, vnoise(vWorld.xz * 2.2 + time * 0.3)) * (1.0 - night * 0.8);
  col = mix(col, vec3(0.86, 0.88, 0.84), foam * 0.6);
#endif
  float alpha = clamp(mix(0.25, 0.97, smoothstep(0.0, 2.2, depth)) + fres * 0.5, 0.0, 1.0);
  alpha = mix(alpha, max(alpha, 0.94), night);
  float lampOn = step(0.001, lampColor.r + lampColor.g + lampColor.b) * step(-0.5, lampDir.y);
  float lampDist = length(vWorld.xz - lampPos.xz);
  float lit = (1.0 - smoothstep(${FLOOD.bright.toFixed(2)}, ${FLOOD.reach.toFixed(2)}, lampDist)) * lampOn;
  vec3 murk = vec3(0.3, 0.29, 0.17) * lampColor * (0.75 + 0.25 * vnoise(vWorld.xz * 0.7 + time * 0.05));
#ifdef RR_LAKE
  murk *= mix(0.1, 0.55, lit * lit * lit);
#endif
  col = mix(col, murk + refl * fres * 0.2, lit * 0.62);
  alpha = mix(alpha, 0.22 + fres * 0.18, lit);
  float f = 1.0 - exp(-pow(fogDensity * dist, 2.0));
#ifdef RR_LAKE
  col = mix(col, hazeColor, f);
#else
  col = mix(col, fogColor, f);
#endif
  gl_FragColor = vec4(col, alpha);
}`

const skyFunctionsWgsl = /* wgsl */ `
uniform sunDir: vec3f;
uniform moonDir: vec3f;
uniform night: f32;
uniform glow: f32;
fn skyColor(d: vec3f) -> vec3f {
  let y = clamp(d.y, -0.2, 1.0);
  let zenith = mix(vec3f(0.16, 0.3, 0.55), vec3f(0.012, 0.02, 0.05), uniforms.night);
  let horizon = mix(vec3f(0.66, 0.72, 0.74), vec3f(0.045, 0.065, 0.11), uniforms.night);
  var col = mix(horizon, zenith, pow(max(y, 0.0), 0.55));
  let toward = max(dot(normalize(vec3f(d.x, 0.0, d.z) + 1e-4), normalize(vec3f(uniforms.sunDir.x, 0.0, uniforms.sunDir.z) + 1e-4)), 0.0);
  let sunUp = smoothstep(-0.16, 0.04, uniforms.sunDir.y);
  col = mix(col, vec3f(1.0, 0.52, 0.26), pow(toward, 4.0) * (1.0 - smoothstep(0.0, 0.5, y)) * (0.3 + uniforms.glow * 0.6) * sunUp);
  col += vec3f(0.95, 0.38, 0.16) * uniforms.glow * pow(1.0 - max(y, 0.0), 7.0) * 0.3 * (0.4 + 0.6 * toward);
  let sun = max(dot(d, uniforms.sunDir), 0.0);
#ifdef RR_LAKE
  // Separate the small solar disc from forward scattering in the haze.
  let discLight = smoothstep(0.99994, 0.999987, sun);
  let haze = 0.012 / (1.018 - min(1.0, sun));
  col += vec3f(1.0, 0.86, 0.68) * (discLight * 2.5 + haze + 0.35 * pow(sun, 450.0)) * smoothstep(-0.03, 0.02, uniforms.sunDir.y);
#else
  col += vec3f(1.0, 0.82, 0.6) * (pow(sun, 1200.0) * 40.0 + pow(sun, 60.0) * 0.6 + pow(sun, 8.0) * 0.12) * smoothstep(-0.03, 0.02, uniforms.sunDir.y);
#endif
  let moon = max(dot(d, uniforms.moonDir), 0.0);
  col += vec3f(0.55, 0.64, 0.85) * (pow(moon, 60.0) * 0.22 + pow(moon, 6.0) * 0.04) * uniforms.night * smoothstep(-0.05, 0.05, uniforms.moonDir.y);
  return col;
}
fn hash12(p: vec2f) -> f32 {
  var p3 = fract(vec3f(p.x, p.y, p.x) * 0.1031);
  p3 += dot(p3, p3.yzx + 33.33);
  return fract((p3.x + p3.y) * p3.z);
}
fn vnoise(p: vec2f) -> f32 {
  let i = floor(p);
  let f = fract(p);
  let u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hash12(i), hash12(i + vec2f(1.0, 0.0)), u.x), mix(hash12(i + vec2f(0.0, 1.0)), hash12(i + vec2f(1.0, 1.0)), u.x), u.y);
}
fn fbm2(q: vec2f) -> f32 {
  var s = 0.0;
  var a = 0.5;
  var p = q;
  for (var i = 0; i < 5; i++) {
    s += vnoise(p) * a;
    p = p * 2.03 + 17.1;
    a *= 0.5;
  }
  return s;
}
#ifdef RR_LAKE
var skyMapSampler: sampler;
var skyMap: texture_2d<f32>;
uniform hazeColor: vec3f;
// The scanned sky (scripts/rackreel/sky.mjs): the upper half of the sphere with the sun in the middle column.
fn lakeSky(d: vec3f, disc: f32) -> vec3f {
  let turn = atan2(d.z, d.x) - atan2(uniforms.sunDir.z, uniforms.sunDir.x);
  let at = vec2f(0.5 + turn / 6.2831853, 1.0 - asin(clamp(d.y, 0.0, 1.0)) / 1.5707963);
  var day = pow(textureSampleLevel(skyMap, skyMapSampler, at, 0.0).rgb, vec3f(2.2)) * 3.0;
  let low = 1.0 - smoothstep(0.0, 0.26, d.y);
  day = mix(day, uniforms.hazeColor * 1.25, low * low * 0.8);
  let sun = max(dot(d, uniforms.sunDir), 0.0);
  day += vec3f(1.0, 0.9, 0.74) * (smoothstep(0.99994, 0.999985, sun) * 60.0 * disc + pow(sun, 900.0) * 1.6 + pow(sun, 48.0) * 0.22) * smoothstep(-0.03, 0.02, uniforms.sunDir.y);
  day = mix(day, day * vec3f(0.95, 0.56, 0.4) + vec3f(0.9, 0.34, 0.12) * low * 0.35 * pow(max(dot(normalize(d.xz + 1e-4), normalize(uniforms.sunDir.xz + 1e-4)), 0.0), 2.0), uniforms.glow);
  return mix(day, skyColor(d), uniforms.night);
}
#endif
`

ShaderStore.ShadersStoreWGSL.rrSkyVertexShader = /* wgsl */ `
attribute position: vec3f;
uniform worldViewProjection: mat4x4f;
varying vDir: vec3f;
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  vertexOutputs.vDir = vertexInputs.position;
  let p = uniforms.worldViewProjection * vec4f(vertexInputs.position, 1.0);
#ifdef REVERSE_DEPTH
  vertexOutputs.position = vec4f(p.x, p.y, p.w * 0.00001, p.w);
#else
  vertexOutputs.position = vec4f(p.x, p.y, p.w * 0.99999, p.w);
#endif
}`

ShaderStore.ShadersStoreWGSL.rrSkyFragmentShader = /* wgsl */ `
varying vDir: vec3f;
uniform time: f32;
${skyFunctionsWgsl}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let d = normalize(fragmentInputs.vDir);
#ifdef RR_LAKE
  var col = lakeSky(d, 1.0);
  let overhead = d.y > 0.0 && uniforms.night > 0.01;
#else
  var col = skyColor(d);
  let overhead = d.y > 0.0;
#endif
  if (overhead) {
    let sp = vec2f(atan2(d.z, d.x), asin(clamp(d.y, -1.0, 1.0))) * 95.0;
    let cell = floor(sp);
    let h = hash12(cell);
    let off = vec2f(hash12(cell + 7.31), hash12(cell + 3.17)) - 0.5;
    let star = step(0.982, h) * (1.0 - smoothstep(0.0, 0.2, length(fract(sp) - 0.5 - off * 0.55))) * (0.65 + 0.35 * sin(uniforms.time * (1.5 + h * 3.0) + h * 60.0));
    col += vec3f(0.85, 0.9, 1.0) * star * uniforms.night * smoothstep(0.03, 0.22, d.y) * (1.0 + step(0.997, h) * 1.5);
    let md = dot(d, uniforms.moonDir);
    let disc = smoothstep(0.99989, 0.99993, md) * smoothstep(-0.02, 0.02, uniforms.moonDir.y);
    if (disc > 0.0) {
      let mare = d.xz * 900.0;
      let moonCol = vec3f(0.96, 0.95, 0.88) * (1.55 - 0.35 * smoothstep(0.4, 0.7, fbm2(mare)));
      col = mix(col, moonCol, disc);
    }
    let uv = d.xz / (d.y + 0.12) * 1.6 + vec2f(uniforms.time * 0.004, uniforms.time * 0.0015);
#ifdef RR_LAKE
    // Shade along the projected sun direction using the same density field.
    let density = fbm2(uv);
    let facing = vnoise(uv + uniforms.sunDir.xz * 0.19);
    let c = smoothstep(0.46, 0.74, density) * uniforms.night;
    let shade = clamp(0.42 + 0.85 * (facing - density) + 0.65 * (density - 0.48), 0.0, 1.0);
#else
    let c = smoothstep(0.5, 0.85, fbm2(uv));
    let shade = fbm2(uv * 1.7 + 4.0);
#endif
    var cloud = mix(vec3f(0.95, 0.88, 0.8), vec3f(0.52, 0.55, 0.6), shade);
    let sunLit = pow(max(dot(d, uniforms.sunDir), 0.0), 6.0);
    cloud += vec3f(1.0, 0.6, 0.3) * sunLit * (0.6 + uniforms.glow * 0.8);
    cloud = mix(cloud, vec3f(1.0, 0.55, 0.35) * (1.1 - shade * 0.5), uniforms.glow * 0.55);
    let nightCloud = vec3f(0.05, 0.06, 0.085) + vec3f(0.12, 0.13, 0.16) * pow(max(dot(d, uniforms.moonDir), 0.0), 4.0) * (1.0 - shade);
    cloud = mix(cloud, nightCloud, uniforms.night);
    col = mix(col, cloud, c * smoothstep(0.0, 0.18, d.y) * 0.85);
  }
  fragmentOutputs.color = vec4f(col, 1.0);
}`

ShaderStore.ShadersStoreWGSL.rrWaterVertexShader = /* wgsl */ `
attribute position: vec3f;
uniform world: mat4x4f;
uniform viewProjection: mat4x4f;
varying vWorld: vec3f;
#ifdef RR_LAKE
varying vClip: vec4f;
#endif
@vertex
fn main(input: VertexInputs) -> FragmentInputs {
  let w = uniforms.world * vec4f(vertexInputs.position, 1.0);
  vertexOutputs.vWorld = w.xyz;
  vertexOutputs.position = uniforms.viewProjection * w;
#ifdef RR_LAKE
  vertexOutputs.vClip = uniforms.viewProjection * w;
#endif
}`

ShaderStore.ShadersStoreWGSL.rrWaterFragmentShader = /* wgsl */ `
varying vWorld: vec3f;
uniform cameraPos: vec3f;
uniform fogColor: vec3f;
uniform fogDensity: f32;
uniform time: f32;
uniform worldSize: f32;
uniform mapOrigin: vec2f;
var depthMapSampler: sampler;
var depthMap: texture_2d<f32>;
uniform lampPos: vec3f;
uniform lampDir: vec3f;
uniform lampColor: vec3f;
#ifdef RR_LAKE
uniform pierFrame: vec4f;
uniform pierHalf: f32;
uniform hullCenter: vec3f;
uniform hullYaw: f32;
uniform hullVisible: f32;
var mirrorMapSampler: sampler;
var mirrorMap: texture_2d<f32>;
uniform mirrorOn: f32;
varying vClip: vec4f;
#endif
${skyFunctionsWgsl}
fn waveGrad(p: vec2f) -> vec2f {
  var g = vec2f(0.0);
  var dirs = array<vec4f, 4>(vec4f(0.8, 0.6, 0.55, 0.05), vec4f(-0.4, 0.9, 1.1, 0.03), vec4f(0.95, -0.3, 2.3, 0.012), vec4f(-0.7, -0.7, 3.7, 0.008));
  for (var i = 0; i < 4; i++) {
    let dir = normalize(dirs[i].xy);
    let k = dirs[i].z;
    let ph = dot(dir, p) * k + uniforms.time * sqrt(9.8 * k);
    g += dir * k * dirs[i].w * cos(ph);
  }
  let q = p * 0.9 + vec2f(uniforms.time * 0.4, uniforms.time * 0.25);
  g += (vec2f(vnoise(q), vnoise(q + 9.1)) - 0.5) * 0.06;
  return g;
}
@fragment
fn main(input: FragmentInputs) -> FragmentOutputs {
  let at = fragmentInputs.vWorld;
  let uv = (at.xz - uniforms.mapOrigin + uniforms.worldSize * 0.5) / uniforms.worldSize;
  let depth = textureSample(depthMap, depthMapSampler, uv).r * 24.0;
  if (depth < 0.001) {
    discard;
  }
  let V = normalize(uniforms.cameraPos - at);
  let dist = length(uniforms.cameraPos - at);
#ifdef RR_LAKE
  // Capillary waves fade out before they become subpixel shimmer.
  let wind = at.xz * vec2f(4.8, 7.2) + vec2f(uniforms.time * 1.1, uniforms.time * 0.48);
  let ripple = (vnoise(wind) - 0.5) * (1.0 - smoothstep(6.0, 38.0, dist));
  let g = (waveGrad(at.xz) + vec2f(0.048, 0.082) * ripple) * mix(1.0, 0.24, smoothstep(22.0, 210.0, dist)) * mix(0.42, 1.0, smoothstep(0.0, 0.85, depth));
#else
  let g = waveGrad(at.xz) * mix(1.0, 0.35, smoothstep(40.0, 260.0, dist));
#endif
  let N = normalize(vec3f(-g.x, 1.0, -g.y));
  let fres = 0.02 + 0.98 * pow(1.0 - max(dot(N, V), 0.0), 5.0);
  var R = reflect(-V, N);
  R.y = abs(R.y);
#ifdef RR_LAKE
  var refl = lakeSky(R, 0.0);
  // The wooded far shore, where the ray leaves low over the water.
  let shoreLine = 0.085 + 0.03 * vnoise(vec2f(atan2(R.z, R.x) * 21.0, 3.0)) + 0.018 * vnoise(vec2f(atan2(R.z, R.x) * 95.0, 9.0));
  let shoreTint = mix(vec3f(0.05, 0.058, 0.026), uniforms.hazeColor, 0.22) * mix(1.0, 0.1, uniforms.night);
  refl = mix(shoreTint, refl, smoothstep(shoreLine - 0.02, shoreLine + 0.025, R.y));
  if (uniforms.mirrorOn > 0.5) {
    var screen = fragmentInputs.vClip.xy / fragmentInputs.vClip.w * 0.5 + 0.5;
    screen += vec2f(g.x, abs(g.y) + 0.35 * abs(g.x)) * vec2f(0.55, 0.9) * mix(1.0, 0.45, smoothstep(6.0, 90.0, dist));
    refl = textureSampleLevel(mirrorMap, mirrorMapSampler, clamp(screen, vec2f(0.002), vec2f(0.998)), 0.0).rgb;
  }
  // Longer paths through tannin-stained water absorb red first.
  let pathLength = depth / sqrt(0.44 + 0.56 * V.y * V.y);
  let transmission = exp(vec3f(-0.93, -0.52, -0.42) * pathLength);
  let body = mix(vec3f(0.014, 0.058, 0.064), vec3f(0.29, 0.32, 0.18), transmission) * mix(1.0, 0.16, uniforms.night);
#else
  let refl = skyColor(R) * 0.92;
  let shallow = vec3f(0.16, 0.24, 0.17);
  let deep = vec3f(0.012, 0.045, 0.055);
  let body = mix(shallow, deep, smoothstep(0.2, 7.0, depth)) * mix(1.0, 0.16, uniforms.night);
#endif
#ifdef RR_LAKE
  // The sun breaks up on finer chop than the waves that bend the reflections: sparks up close, a broken streak farther out.
  let near = 1.0 - smoothstep(5.0, 60.0, dist);
  let chopAt = at.xz * 9.0 + vec2f(uniforms.time * 1.7, -uniforms.time * 1.1);
  let sparkAt = at.xz * 23.0 + vec2f(-uniforms.time * 2.3, uniforms.time * 1.9);
  let chop = (vec2f(vnoise(chopAt), vnoise(chopAt + 31.7)) - 0.5) * 0.3 + (vec2f(vnoise(sparkAt), vnoise(sparkAt + 17.3)) - 0.5) * 0.24 * near;
  let glitter = reflect(-V, normalize(vec3f(-g.x + chop.x, 1.0, -g.y + chop.y)));
  let sunGlint = max(dot(glitter, uniforms.sunDir), 0.0);
  let spec = (pow(sunGlint, 2200.0) * mix(1.6, 5.0, near) + pow(max(dot(R, uniforms.sunDir), 0.0), 60.0) * 0.05) * smoothstep(-0.02, 0.06, uniforms.sunDir.y);
#else
  let sunGlint = max(dot(R, uniforms.sunDir), 0.0);
  let spec = (pow(sunGlint, 520.0) * 9.0 + pow(sunGlint, 40.0) * 0.18) * smoothstep(-0.02, 0.06, uniforms.sunDir.y);
#endif
  let moonGlint = max(dot(R, uniforms.moonDir), 0.0);
  let mspec = (pow(moonGlint, 380.0) * 4.0 + pow(moonGlint, 28.0) * 0.07) * uniforms.night * smoothstep(-0.02, 0.06, uniforms.moonDir.y);
  var col = mix(body, refl, fres) + vec3f(1.0, 0.86, 0.66) * spec + vec3f(0.72, 0.8, 0.95) * mspec;
#ifdef RR_LAKE
  // Approximate short reflected silhouettes by intersecting the reflected
  // wave ray with the pier deck and the local boat's waterline footprint.
  let pierOffset = at.xz - uniforms.pierFrame.xy;
  if (dot(pierOffset, pierOffset) < 225.0) {
    let axis = uniforms.pierFrame.zw;
    let lateral = vec2f(axis.y, -axis.x);
    let probe = pierOffset + R.xz * (0.5 / max(0.15, R.y));
    let edgeDist = max(abs(dot(probe, lateral)) - 0.95, abs(dot(probe, axis)) - uniforms.pierHalf);
    let pierShade = max(abs(dot(pierOffset, lateral)) - 0.94, abs(dot(pierOffset, axis)) - uniforms.pierHalf);
    col = mix(col, vec3f(0.13, 0.103, 0.074) * (1.0 - uniforms.night * 0.84), (1.0 - smoothstep(-0.1, 0.18, edgeDist)) * (0.32 + 0.5 * fres));
    col *= 0.42 + 0.58 * smoothstep(-0.1, 0.6, pierShade);
  }
  let offsetHull = at.xz - uniforms.hullCenter.xz;
  if (dot(offsetHull, offsetHull) < 49.0 && uniforms.hullVisible > 0.5) {
    let bow = vec2f(sin(uniforms.hullYaw), cos(uniforms.hullYaw));
    let beam = vec2f(bow.y, -bow.x);
    let contact = vec2f(dot(offsetHull, beam), dot(offsetHull, bow));
    let hit = contact + vec2f(dot(R.xz, beam), dot(R.xz, bow)) * (0.34 / max(0.12, R.y));
    let taper = smoothstep(0.6, 3.0, hit.y);
    let rim = max(abs(hit.x) - 1.05 + taper * 0.91, abs(hit.y) - 2.73);
    let red = (1.0 - smoothstep(-0.16, 0.21, rim)) * (0.28 + 0.45 * fres) * (1.0 - step(0.5, uniforms.mirrorOn));
    col = mix(col, vec3f(0.235, 0.038, 0.031) * (1.0 - uniforms.night * 0.9), red);
    let gap = max(abs(contact.x) - 0.9 + smoothstep(0.5, 2.75, contact.y) * 0.83, abs(contact.y) - 2.6);
    col *= 0.46 + 0.54 * smoothstep(-0.04, 0.47, gap);
  }
  if (depth < 0.32) {
    let froth = smoothstep(0.52, 0.77, vnoise(at.xz * 3.1 + uniforms.time * 0.24));
    let edge = 1.0 - smoothstep(0.02, 0.27, depth);
    col = mix(col, vec3f(0.81, 0.84, 0.76), froth * edge * 0.44 * (1.0 - uniforms.night * 0.9));
  }
#else
  let foam = (1.0 - smoothstep(0.0, 0.32, depth)) * smoothstep(0.35, 0.75, vnoise(at.xz * 2.2 + uniforms.time * 0.3)) * (1.0 - uniforms.night * 0.8);
  col = mix(col, vec3f(0.86, 0.88, 0.84), foam * 0.6);
#endif
  var alpha = clamp(mix(0.25, 0.97, smoothstep(0.0, 2.2, depth)) + fres * 0.5, 0.0, 1.0);
  alpha = mix(alpha, max(alpha, 0.94), uniforms.night);
  let lampOn = step(0.001, uniforms.lampColor.r + uniforms.lampColor.g + uniforms.lampColor.b) * step(-0.5, uniforms.lampDir.y);
  let lampDist = length(at.xz - uniforms.lampPos.xz);
  let lit = (1.0 - smoothstep(${FLOOD.bright.toFixed(2)}, ${FLOOD.reach.toFixed(2)}, lampDist)) * lampOn;
  var murk = vec3f(0.3, 0.29, 0.17) * uniforms.lampColor * (0.75 + 0.25 * vnoise(at.xz * 0.7 + uniforms.time * 0.05));
#ifdef RR_LAKE
  murk = murk * mix(0.1, 0.55, lit * lit * lit);
#endif
  col = mix(col, murk + refl * fres * 0.2, lit * 0.62);
  alpha = mix(alpha, 0.22 + fres * 0.18, lit);
  let f = 1.0 - exp(-pow(uniforms.fogDensity * dist, 2.0));
#ifdef RR_LAKE
  col = mix(col, uniforms.hazeColor, f);
#else
  col = mix(col, uniforms.fogColor, f);
#endif
  fragmentOutputs.color = vec4f(col, alpha);
}`
