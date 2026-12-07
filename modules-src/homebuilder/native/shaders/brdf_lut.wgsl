@group(0) @binding(0) var lut: texture_storage_2d<rgba16float, write>;

@compute @workgroup_size(8, 8, 1)
fn integrate(@builtin(global_invocation_id) id: vec3u) {
  let size = textureDimensions(lut);
  if (id.x >= size.x || id.y >= size.y) { return; }
  let nDotV = max((f32(id.x) + 0.5) / f32(size.x), 1e-3);
  let roughness = (f32(id.y) + 0.5) / f32(size.y);
  let v = vec3f(sqrt(1.0 - nDotV * nDotV), 0.0, nDotV);
  let n = vec3f(0.0, 0.0, 1.0);
  var a = 0.0;
  var b = 0.0;
  let sampleCount = 512u;
  for (var i = 0u; i < sampleCount; i++) {
    let h = importanceSampleGGX(hammersley(i, sampleCount), n, roughness);
    let l = normalize(2.0 * dot(v, h) * h - v);
    let nDotL = max(l.z, 0.0);
    let nDotH = max(h.z, 0.0);
    let vDotH = max(dot(v, h), 0.0);
    if (nDotL > 0.0) {
      let vis = visibilitySmithGGXCorrelated(nDotV, nDotL, roughness);
      let g = 4.0 * vis * nDotL * vDotH / max(nDotH, 1e-5);
      let fc = pow(1.0 - vDotH, 5.0);
      a += (1.0 - fc) * g;
      b += fc * g;
    }
  }
  textureStore(lut, id.xy, vec4f(a / f32(sampleCount), b / f32(sampleCount), 0.0, 1.0));
}
