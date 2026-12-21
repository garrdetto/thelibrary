@group(0) @binding(0) var mipSource: texture_2d<f32>;
@group(0) @binding(1) var mipSampler: sampler;

struct MipOut {
  @builtin(position) position: vec4f,
  @location(0) uv: vec2f,
};

@vertex
fn vs_mip(@builtin(vertex_index) index: u32) -> MipOut {
  let corner = vec2f(f32((index << 1u) & 2u), f32(index & 2u));
  var out: MipOut;
  out.position = vec4f(corner * 2.0 - 1.0, 0.0, 1.0);
  out.uv = vec2f(corner.x, 1.0 - corner.y);
  return out;
}

@fragment
fn fs_mip(in: MipOut) -> @location(0) vec4f {
  return textureSampleLevel(mipSource, mipSampler, in.uv, 0.0);
}
