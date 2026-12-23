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

@group(1) @binding(0) var cutoutAlbedo: texture_2d<f32>;
@group(1) @binding(2) var cutoutSampler: sampler;

struct ShadowModelOut {
  @builtin(position) clip: vec4f,
  @location(0) uv: vec2f,
  @location(1) @interpolate(flat) cutout: u32,
};

@vertex
fn vs_shadow_model(@location(0) position: vec3f, @location(2) uv: vec2f, @builtin(instance_index) instance: u32) -> ShadowModelOut {
  var out: ShadowModelOut;
  out.clip = cascade.viewProj * shadowInstances[instance].model * vec4f(position, 1.0);
  out.uv = uv;
  out.cutout = shadowInstances[instance].material.z;
  return out;
}

/** Leaves and fringe cast shadows through their see-through texels only where they are opaque. */
@fragment
fn fs_shadow_model(in: ShadowModelOut) {
  let size = vec2f(textureDimensions(cutoutAlbedo));
  let dx = dpdx(in.uv) * size;
  let dy = dpdy(in.uv) * size;
  let lod = max(0.5 * log2(max(max(dot(dx, dx), dot(dy, dy)), 1e-8)), 0.0);
  let alpha = textureSample(cutoutAlbedo, cutoutSampler, in.uv).a * (1.0 + lod * 0.3);
  if (in.cutout != 0u && alpha < 0.5) { discard; }
}
