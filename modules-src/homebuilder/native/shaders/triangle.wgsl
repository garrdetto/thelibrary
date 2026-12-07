struct Frame {
  transform: mat4x4f,
  tint: vec4f,
};

@group(0) @binding(0) var<uniform> frame: Frame;

struct VertexOut {
  @builtin(position) position: vec4f,
  @location(0) color: vec3f,
};

const positions = array<vec2f, 3>(
  vec2f(0.0, 0.62),
  vec2f(-0.54, -0.31),
  vec2f(0.54, -0.31),
);

const colors = array<vec3f, 3>(
  vec3f(0.95, 0.45, 0.20),
  vec3f(0.20, 0.70, 0.45),
  vec3f(0.25, 0.45, 0.95),
);

@vertex
fn vs_main(@builtin(vertex_index) index: u32) -> VertexOut {
  var out: VertexOut;
  out.position = frame.transform * vec4f(positions[index], 0.0, 1.0);
  out.color = colors[index];
  return out;
}

@fragment
fn fs_main(in: VertexOut) -> @location(0) vec4f {
  return vec4f(in.color * frame.tint.rgb, 1.0);
}
