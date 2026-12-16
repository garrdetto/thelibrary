struct ShadowInstance {
  model: mat4x4f,
  material: vec4u,
};

struct Cascade {
  viewProj: mat4x4f,
};

@group(0) @binding(0) var<uniform> cascade: Cascade;
@group(0) @binding(1) var<storage, read> shadowInstances: array<ShadowInstance>;

@vertex
fn vs_shadow(@location(0) position: vec3f, @builtin(instance_index) instance: u32) -> @builtin(position) vec4f {
  return cascade.viewProj * shadowInstances[instance].model * vec4f(position, 1.0);
}

@fragment
fn fs_mask() -> @location(0) vec4f {
  return vec4f(1.0);
}
