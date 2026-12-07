@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var sourceTexture: texture_2d<f32>;
@group(0) @binding(2) var postSampler: sampler;

struct FullscreenOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_fullscreen(@builtin(vertex_index) index: u32) -> FullscreenOut {
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  var out: FullscreenOut;
  out.position = vec4f(corner * 2.0 - 1.0, 1.0, 1.0);
  out.uv = vec2f(corner.x, 1.0 - corner.y);
  return out;
}

@fragment
fn fs_sky(in: FullscreenOut) -> @location(0) vec4f {
  let ndc = vec4f(in.uv.x * 2.0 - 1.0, 1.0 - in.uv.y * 2.0, 1.0, 1.0);
  let world = frame.invViewProj * ndc;
  let direction = normalize(world.xyz / world.w - frame.cameraPos.xyz);
  let sun = normalize(frame.sunDir.xyz);
  let color = skyRadiance(direction, sun) * frame.lighting.y + sunDisk(direction, sun, frame.sunColor.rgb);
  return vec4f(color, 1.0);
}

fn rrtOdtFit(v: vec3f) -> vec3f {
  let a = v * (v + 0.0245786) - 0.000090537;
  let b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return a / b;
}

fn acesFitted(color: vec3f) -> vec3f {
  let inputMatrix = mat3x3f(
    vec3f(0.59719, 0.07600, 0.02840),
    vec3f(0.35458, 0.90834, 0.13383),
    vec3f(0.04823, 0.01566, 0.83777));
  let outputMatrix = mat3x3f(
    vec3f(1.60475, -0.10208, -0.00327),
    vec3f(-0.53108, 1.10813, -0.07276),
    vec3f(-0.07367, -0.00605, 1.07602));
  return clamp(outputMatrix * rrtOdtFit(inputMatrix * color), vec3f(0.0), vec3f(1.0));
}

fn linearToSrgb(c: vec3f) -> vec3f {
  let low = c * 12.92;
  let high = 1.055 * pow(c, vec3f(1.0 / 2.4)) - 0.055;
  return select(high, low, c <= vec3f(0.0031308));
}

@fragment
fn fs_tonemap(in: FullscreenOut) -> @location(0) vec4f {
  let hdr = textureLoad(sourceTexture, vec2i(in.position.xy), 0).rgb;
  let exposed = hdr * frame.cameraPos.w;
  let ldr = linearToSrgb(acesFitted(exposed));
  return vec4f(ldr, luminance(ldr));
}

@fragment
fn fs_fxaa(in: FullscreenOut) -> @location(0) vec4f {
  let texel = frame.viewport.zw;
  let uv = in.position.xy * texel;
  let center = textureSampleLevel(sourceTexture, postSampler, uv, 0.0);
  let lumaM = center.a;
  let lumaN = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(0.0, -texel.y), 0.0).a;
  let lumaS = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(0.0, texel.y), 0.0).a;
  let lumaE = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(texel.x, 0.0), 0.0).a;
  let lumaW = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(-texel.x, 0.0), 0.0).a;
  let lumaMin = min(lumaM, min(min(lumaN, lumaS), min(lumaE, lumaW)));
  let lumaMax = max(lumaM, max(max(lumaN, lumaS), max(lumaE, lumaW)));
  let range = lumaMax - lumaMin;
  if (range < max(0.0312, lumaMax * 0.125)) {
    return vec4f(center.rgb, 1.0);
  }
  let lumaNW = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(-texel.x, -texel.y), 0.0).a;
  let lumaNE = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(texel.x, -texel.y), 0.0).a;
  let lumaSW = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(-texel.x, texel.y), 0.0).a;
  let lumaSE = textureSampleLevel(sourceTexture, postSampler, uv + vec2f(texel.x, texel.y), 0.0).a;
  let edgeH = abs(lumaNW + lumaNE - 2.0 * lumaN) + 2.0 * abs(lumaW + lumaE - 2.0 * lumaM) + abs(lumaSW + lumaSE - 2.0 * lumaS);
  let edgeV = abs(lumaNW + lumaSW - 2.0 * lumaW) + 2.0 * abs(lumaN + lumaS - 2.0 * lumaM) + abs(lumaNE + lumaSE - 2.0 * lumaE);
  let horizontal = edgeH >= edgeV;
  let luma1 = select(lumaW, lumaN, horizontal);
  let luma2 = select(lumaE, lumaS, horizontal);
  let gradient1 = abs(luma1 - lumaM);
  let gradient2 = abs(luma2 - lumaM);
  var stepLength = select(texel.x, texel.y, horizontal);
  var lumaLocal = 0.5 * (luma2 + lumaM);
  if (gradient1 >= gradient2) {
    stepLength = -stepLength;
    lumaLocal = 0.5 * (luma1 + lumaM);
  }
  let gradientScaled = 0.25 * max(gradient1, gradient2);
  var edgeUv = uv;
  if (horizontal) { edgeUv.y += stepLength * 0.5; } else { edgeUv.x += stepLength * 0.5; }
  let offset = select(vec2f(0.0, texel.y), vec2f(texel.x, 0.0), horizontal);
  var uv1 = edgeUv - offset;
  var uv2 = edgeUv + offset;
  var end1 = textureSampleLevel(sourceTexture, postSampler, uv1, 0.0).a - lumaLocal;
  var end2 = textureSampleLevel(sourceTexture, postSampler, uv2, 0.0).a - lumaLocal;
  var done1 = abs(end1) >= gradientScaled;
  var done2 = abs(end2) >= gradientScaled;
  let quality = array<f32, 10>(1.0, 1.0, 1.0, 1.0, 1.5, 2.0, 2.0, 2.0, 4.0, 8.0);
  for (var i = 0; i < 10; i++) {
    if (done1 && done2) { break; }
    if (!done1) {
      uv1 -= offset * quality[i];
      end1 = textureSampleLevel(sourceTexture, postSampler, uv1, 0.0).a - lumaLocal;
      done1 = abs(end1) >= gradientScaled;
    }
    if (!done2) {
      uv2 += offset * quality[i];
      end2 = textureSampleLevel(sourceTexture, postSampler, uv2, 0.0).a - lumaLocal;
      done2 = abs(end2) >= gradientScaled;
    }
  }
  let distance1 = select(uv.y - uv1.y, uv.x - uv1.x, horizontal);
  let distance2 = select(uv2.y - uv.y, uv2.x - uv.x, horizontal);
  let closerToEnd1 = distance1 < distance2;
  let distanceFinal = min(distance1, distance2);
  let edgeLength = distance1 + distance2;
  let pixelOffset = -distanceFinal / edgeLength + 0.5;
  let centerSmaller = lumaM < lumaLocal;
  let correctVariation = select((end2 < 0.0) != centerSmaller, (end1 < 0.0) != centerSmaller, closerToEnd1);
  var finalOffset = select(0.0, pixelOffset, correctVariation);
  let lumaAverage = (2.0 * (lumaN + lumaS + lumaE + lumaW) + lumaNW + lumaNE + lumaSW + lumaSE) / 12.0;
  let subPixel = clamp(abs(lumaAverage - lumaM) / range, 0.0, 1.0);
  let subPixelFinal = (-2.0 * subPixel + 3.0) * subPixel * subPixel;
  finalOffset = max(finalOffset, subPixelFinal * subPixelFinal * 0.75);
  var finalUv = uv;
  if (horizontal) { finalUv.y += finalOffset * stepLength; } else { finalUv.x += finalOffset * stepLength; }
  return vec4f(textureSampleLevel(sourceTexture, postSampler, finalUv, 0.0).rgb, 1.0);
}
