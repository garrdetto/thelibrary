struct Instance {
  model: mat4x4f,
  material: vec4u,
};

struct Material {
  baseColor: vec4f,
  roughness: f32,
  metallic: f32,
  specular: f32,
  surface: f32,
};

@group(0) @binding(0) var<uniform> frame: Frame;
@group(0) @binding(1) var<storage, read> instances: array<Instance>;
@group(0) @binding(2) var<storage, read> materials: array<Material>;

@group(1) @binding(0) var shadowMap: texture_depth_2d_array;
@group(1) @binding(1) var shadowSampler: sampler_comparison;
@group(1) @binding(2) var irradianceMap: texture_cube<f32>;
@group(1) @binding(3) var prefilterMap: texture_cube<f32>;
@group(1) @binding(4) var brdfLut: texture_2d<f32>;
@group(1) @binding(5) var linearSampler: sampler;

struct VertexIn {
  @location(0) position: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @builtin(instance_index) instance: u32,
};

struct VertexOut {
  @builtin(position) clip: vec4f,
  @location(0) world: vec3f,
  @location(1) normal: vec3f,
  @location(2) uv: vec2f,
  @location(3) @interpolate(flat) material: u32,
  @location(4) @interpolate(flat) flags: u32,
};

@vertex
fn vs_main(in: VertexIn) -> VertexOut {
  let instance = instances[in.instance];
  let world = instance.model * vec4f(in.position, 1.0);
  var out: VertexOut;
  out.clip = frame.viewProj * world;
  out.world = world.xyz;
  out.normal = normalize((instance.model * vec4f(in.normal, 0.0)).xyz);
  out.uv = in.uv;
  out.material = instance.material.x;
  out.flags = instance.material.y;
  return out;
}

fn cascadeShadow(world: vec3f, normal: vec3f, nDotL: f32) -> f32 {
  let cascadeCount = u32(frame.shadowParams.x);
  if (cascadeCount == 0u) { return 1.0; }
  let viewDepth = -(frame.view * vec4f(world, 1.0)).z;
  var cascade = cascadeCount;
  for (var i = 0u; i < cascadeCount; i++) {
    if (viewDepth < frame.cascadeSplits[i]) {
      cascade = i;
      break;
    }
  }
  if (cascade >= cascadeCount) { return 1.0; }
  let texelWorld = frame.cascadeTexel[cascade];
  let offsetWorld = world + normal * texelWorld * (1.5 + 2.0 * (1.0 - nDotL));
  let lightClip = frame.cascadeViewProj[cascade] * vec4f(offsetWorld, 1.0);
  let ndc = lightClip.xyz / lightClip.w;
  let uv = vec2f(ndc.x * 0.5 + 0.5, 0.5 - ndc.y * 0.5);
  if (any(uv < vec2f(0.0)) || any(uv > vec2f(1.0)) || ndc.z > 1.0) { return 1.0; }
  let depth = ndc.z - frame.shadowParams.w;
  let texel = 1.0 / f32(textureDimensions(shadowMap).x);
  var lit = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      lit += textureSampleCompareLevel(shadowMap, shadowSampler, uv + vec2f(f32(x), f32(y)) * texel, cascade, depth);
    }
  }
  return lit / 25.0;
}

@fragment
fn fs_main(in: VertexOut, @builtin(front_facing) frontFacing: bool) -> @location(0) vec4f {
  let material = materials[in.material];
  var n = normalize(in.normal);
  if (!frontFacing) { n = -n; }
  let v = normalize(frame.cameraPos.xyz - in.world);
  let l = normalize(frame.sunDir.xyz);
  let h = normalize(v + l);
  let nDotV = max(dot(n, v), 1e-4);
  let nDotL = max(dot(n, l), 0.0);
  let nDotH = max(dot(n, h), 0.0);
  let vDotH = max(dot(v, h), 0.0);

  let base = material.baseColor.rgb;
  let roughness = clamp(material.roughness, 0.03, 1.0);
  let metallic = material.metallic;
  let f90 = material.specular;
  let f0 = mix(vec3f(0.04 * f90), base, metallic);
  let diffuseColor = base * (1.0 - metallic);

  let fc = pow(1.0 - vDotH, 5.0);
  let fresnel = f0 + (vec3f(f90) - f0) * fc;
  let specular = distributionGGX(nDotH, roughness) * visibilitySmithGGXCorrelated(nDotV, nDotL, roughness) * fresnel;
  let diffuse = diffuseColor / PI * (vec3f(1.0) - fresnel);
  let shadow = cascadeShadow(in.world, n, nDotL);
  let sunRadiance = frame.sunColor.rgb * frame.sunDir.w;
  let direct = (diffuse + specular) * sunRadiance * nDotL * shadow;

  let brdf = textureSampleLevel(brdfLut, linearSampler, vec2f(nDotV, roughness), 0.0).rg;
  let irradiance = textureSampleLevel(irradianceMap, linearSampler, n, 0.0).rgb / PI;
  let r = reflect(-v, n);
  let prefiltered = textureSampleLevel(prefilterMap, linearSampler, r, roughness * frame.shadowParams.z).rgb;
  let specularColor = f0 * brdf.x + vec3f(f90) * brdf.y;
  let energy = 1.0 + f0 * (1.0 / max(brdf.x + brdf.y, 1e-3) - 1.0);
  let horizon = clamp(1.0 + dot(r, normalize(in.normal)), 0.0, 1.0);
  let ambientSpecular = prefiltered * specularColor * energy * horizon * horizon;
  let ambientDiffuse = irradiance * diffuseColor * (vec3f(1.0) - specularColor);
  let ambient = (ambientDiffuse + ambientSpecular) * frame.lighting.x;

  var color = direct + ambient;
  if ((in.flags & 1u) != 0u) {
    // Selection: an even orange wash so the whole object reads as selected, brighter at grazing edges.
    let rim = pow(1.0 - nDotV, 2.0);
    let tint = vec3f(1.0, 0.55, 0.15) * max(luminance(color), 0.25) * (1.6 + 2.5 * rim);
    color = mix(color, tint, 0.45 + 0.35 * rim);
  }
  return vec4f(color, 1.0);
}
