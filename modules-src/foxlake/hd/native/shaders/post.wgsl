// Final pass: exposure, bloom, ACES filmic tone mapping, a faint vignette and dither, then sRGB encoding when the
// canvas format is not an sRGB one.
struct PostParams {
  exposure: f32,
  bloomStrength: f32,
  encodeSrgb: f32,
  time: f32,
};

@group(0) @binding(0) var<uniform> post: PostParams;
@group(0) @binding(1) var hdrTex: texture_2d<f32>;
@group(0) @binding(2) var bloomTex: texture_2d<f32>;
@group(0) @binding(3) var postSampler: sampler;

// ACES filmic (Stephen Hill's fit of the RRT + ODT).
fn acesFitted(c: vec3f) -> vec3f {
  let inM = mat3x3f(vec3f(0.59719, 0.07600, 0.02840), vec3f(0.35458, 0.90834, 0.13383), vec3f(0.04823, 0.01566, 0.83777));
  let outM = mat3x3f(vec3f(1.60475, -0.10208, -0.00327), vec3f(-0.53108, 1.10813, -0.07276), vec3f(-0.07367, -0.00605, 1.07602));
  var v = inM * c;
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  v = a / b;
  return clamp(outM * v, vec3f(0.0), vec3f(1.0));
}

fn linearToSrgb(c: vec3f) -> vec3f {
  return select(1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055, c * 12.92, c <= vec3f(0.0031308));
}

@fragment
fn fs_tonemap(in: FullscreenOut) -> @location(0) vec4f {
  let dims = vec2f(textureDimensions(hdrTex));
  var c = textureLoad(hdrTex, vec2i(in.uv * dims), 0).rgb;
  c += textureSampleLevel(bloomTex, postSampler, in.uv, 0.0).rgb * post.bloomStrength;
  c *= post.exposure;
  var mapped = acesFitted(c);
  let d = length(in.uv - 0.5);
  mapped *= 1.0 - smoothstep(0.55, 1.05, d) * 0.18;
  if (post.encodeSrgb > 0.5) { mapped = linearToSrgb(mapped); }
  let noise = fract(sin(dot(in.uv * dims + post.time, vec2f(12.9898, 78.233))) * 43758.5453);
  mapped += (noise - 0.5) / 255.0;
  return vec4f(mapped, 1.0);
}
