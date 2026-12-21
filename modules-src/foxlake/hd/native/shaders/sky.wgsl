// Sky behind everything: drawn last in the main pass where the depth buffer still holds the far plane (0, reverse Z).
@vertex
fn vs_sky(@builtin(vertex_index) index: u32) -> FullscreenOut {
  let p = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  var o: FullscreenOut;
  o.clip = vec4f(p * 2.0 - 1.0, 0.0, 1.0);
  o.uv = p * 2.0 - 1.0;
  return o;
}

@fragment
fn fs_sky(in: FullscreenOut) -> @location(0) vec4f {
  let farP = frame.invViewProj * vec4f(in.uv.x, in.uv.y, 0.0001, 1.0);
  let dir = normalize(farP.xyz / farP.w - frame.cameraPos.xyz);
  var c = skyRadiance(dir, frame.sunDir.xyz, true);
  // Distant haze toward the horizon matches the height fog on the terrain.
  let haze = pow(1.0 - clamp(dir.y, 0.0, 1.0), 6.0) * frame.fog.w * 0.8;
  c = mix(c, frame.fogColor.rgb, haze);
  // A few stars at night.
  if (frame.params.w > 0.0 && dir.y > 0.0) {
    let cell = floor(dir.xz / max(dir.y, 0.05) * 220.0);
    let star = step(0.9965, hash12(cell)) * frame.params.w * dir.y;
    c += vec3f(star * 3.0);
  }
  return vec4f(c, 1.0);
}
