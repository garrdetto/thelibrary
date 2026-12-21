// Depth-only passes: the shadow cascades (one uniform block per cascade, dynamic offset) and the camera's depth
// prepass that SSAO reads. Same vertex transforms as the main pass, wind sway included, so nothing self-shadows.
struct DepthView {
  viewProj: mat4x4f,
  time: vec4f,
};

@group(0) @binding(0) var<uniform> depthView: DepthView;

struct DepthVertexIn {
  @location(0) pos: vec3f,
  @location(4) mat: u32,
};

struct DepthInstanceIn {
  @location(5) posYaw: vec4f,
  @location(6) scale: f32,
  @location(8) phase: f32,
};

@vertex
fn vs_depth_static(v: DepthVertexIn) -> @builtin(position) vec4f {
  return depthView.viewProj * vec4f(v.pos, 1.0);
}

@vertex
fn vs_depth_instanced(v: DepthVertexIn, i: DepthInstanceIn) -> @builtin(position) vec4f {
  var world = rotateY(v.pos * i.scale, i.posYaw.w) + i.posYaw.xyz;
  world += sway(v.pos, world, i.phase, depthView.time.x, v.mat);
  return depthView.viewProj * vec4f(world, 1.0);
}
