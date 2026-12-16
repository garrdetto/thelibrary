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

/** World position of a pixel centre at a stored depth, through the (jittered) inverse view-projection. */
fn worldFromDepth(inverse: mat4x4f, uv: vec2f, depth: f32) -> vec3f {
  let ndc = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, depth, 1.0);
  let world = inverse * ndc;
  return world.xyz / world.w;
}
