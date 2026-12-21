@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var panorama: texture_2d<f32>;
@group(0) @binding(2) var panoramaSampler: sampler;

@fragment
fn fs_sky(in: FullscreenOut) -> @location(0) vec4f {
  let world = worldFromDepth(frame.invViewProj, in.uv, 1.0);
  let direction = normalize(world - frame.cameraPos.xyz);
  let sun = normalize(frame.sunDir.xyz);
  var color = skyRadiance(panorama, panoramaSampler, direction, sun, frame.sky, 0.0) * frame.lighting.y;
  color += sunDisk(direction, sun, frame.sunColor.rgb * frame.sunDir.w);
  return vec4f(color, 1.0);
}
