@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var resolved: texture_2d<f32>;

fn agxContrast(x: vec3f) -> vec3f {
  let x2 = x * x;
  let x4 = x2 * x2;
  return 15.5 * x4 * x2 - 40.14 * x4 * x + 31.96 * x4 - 6.868 * x2 * x + 0.4298 * x2 + 0.1191 * x - 0.00232;
}

/** AgX (Sobotka): a filmic curve that rolls bright colours towards white the way film and camera sensors do. */
fn agx(color: vec3f) -> vec3f {
  let inset = mat3x3f(
    0.842479062253094, 0.0423282422610123, 0.0423756549057051,
    0.0784335999999992, 0.878468636469772, 0.0784336,
    0.0792237451477643, 0.0791661274605434, 0.879142973793104);
  let outset = mat3x3f(
    1.19687900512017, -0.0528968517574562, -0.0529716355144438,
    -0.0980208811401368, 1.15190312990417, -0.0980434501171241,
    -0.0990297440797205, -0.0989611768448433, 1.15107367264116);
  let minEv = -12.47393;
  let maxEv = 4.026069;
  var c = inset * max(color, vec3f(1e-10));
  c = clamp(log2(c), vec3f(minEv), vec3f(maxEv));
  c = (c - minEv) / (maxEv - minEv);
  c = agxContrast(c);
  c = pow(max(c, vec3f(0.0)), vec3f(1.18));
  let toned = luminance(c);
  c = toned + (c - toned) * 1.15;
  c = outset * c;
  return clamp(pow(max(c, vec3f(0.0)), vec3f(2.2)), vec3f(0.0), vec3f(1.0));
}

fn linearToSrgb(c: vec3f) -> vec3f {
  let low = c * 12.92;
  let high = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
  return select(high, low, c <= vec3f(0.0031308));
}

fn load(p: vec2i) -> vec3f {
  let size = vec2i(textureDimensions(resolved));
  return textureLoad(resolved, clamp(p, vec2i(0), size - 1), 0).rgb;
}

@fragment
fn fs_tonemap(in: FullscreenOut) -> @location(0) vec4f {
  let p = vec2i(in.position.xy);
  let centre = load(p);
  let north = load(p + vec2i(0, -1));
  let south = load(p + vec2i(0, 1));
  let east = load(p + vec2i(1, 0));
  let west = load(p + vec2i(-1, 0));
  let lo = min(centre, min(min(north, south), min(east, west)));
  let hi = max(centre, max(max(north, south), max(east, west)));
  let amount = clamp(min(lo, 2.0 - hi) / max(hi, vec3f(1e-4)), vec3f(0.0), vec3f(1.0));
  let weight = -sqrt(amount) * 0.12;
  let sharpened = max((centre + (north + south + east + west) * weight) / (1.0 + 4.0 * weight), vec3f(0.0));
  let exposed = sharpened * frame.cameraPos.w;
  let mapped = linearToSrgb(agx(exposed));
  let grain = (interleavedGradientNoise(in.position.xy, frame.jitter.z) - 0.5) / 255.0;
  return vec4f(mapped + grain, 1.0);
}
