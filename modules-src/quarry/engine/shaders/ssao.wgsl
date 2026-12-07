// Screen-space ambient occlusion (normal-oriented hemisphere, view space) + depth-aware blur.
@group(1) @binding(0) var gDepth: texture_depth_2d;
@group(1) @binding(1) var gNormal: texture_2d<f32>;
@group(1) @binding(2) var tIn: texture_2d<f32>;     // for blur pass

@vertex fn vs(@builtin(vertex_index) vi: u32) -> FullscreenOut { return fullscreen(vi); }

fn viewPos(px: vec2i) -> vec3f {
  let d = textureLoad(gDepth, px, 0);
  let uv = (vec2f(px) + 0.5) * F.screen.zw;
  let ndc = vec4f(uv.x * 2.0 - 1.0, 1.0 - uv.y * 2.0, max(d, 1e-7), 1.0);
  let v = F.invProj * ndc;
  return v.xyz / v.w;
}

@fragment fn fs(i: FullscreenOut) -> @location(0) vec4f {
  let px = vec2i(i.pos.xy);
  if (textureLoad(gDepth, px, 0) <= 0.0) { return vec4f(1.0); }
  let P = viewPos(px);
  let Nw = textureLoad(gNormal, px, 0).xyz;
  let N = normalize((F.view * vec4f(Nw, 0.0)).xyz);
  let radius = clamp(-P.z * 0.04, 0.35, 3.0);
  let rnd = ign(i.pos.xy, F.params.z);
  let rnd2 = hash21(i.pos.xy + F.params.z);
  var occ = 0.0;
  let count = 12;
  for (var k = 0; k < count; k++) {
    // cosine-ish distributed hemisphere sample
    let t = (f32(k) + rnd) / f32(count);
    let phi = f32(k) * 2.39996 + rnd2 * 6.2831;
    let r = sqrt(t);
    var d = vec3f(cos(phi) * r, sin(phi) * r, sqrt(1.0 - t));
    // TBN from N
    let up = select(vec3f(0, 1, 0), vec3f(1, 0, 0), abs(N.y) > 0.9);
    let T = normalize(cross(up, N)); let B = cross(N, T);
    let s = P + (T * d.x + B * d.y + N * d.z) * radius * mix(0.2, 1.0, t * t);
    let clip = F.proj * vec4f(s, 1.0);
    let suv = clip.xy / clip.w * vec2f(0.5, -0.5) + 0.5;
    if (any(suv < vec2f(0.0)) || any(suv > vec2f(1.0))) { continue; }
    let sp = viewPos(vec2i(suv * F.screen.xy));
    let range = smoothstep(0.0, 1.0, radius / max(abs(P.z - sp.z), 1e-3));
    occ += select(0.0, range, sp.z >= s.z + 0.02);
  }
  let ao = 1.0 - occ / f32(count);
  return vec4f(pow(ao, 1.6), 0.0, 0.0, 1.0);
}

@fragment fn fsBlur(i: FullscreenOut) -> @location(0) vec4f {
  let px = vec2i(i.pos.xy);
  let d0 = textureLoad(gDepth, px, 0);
  let lz0 = 1.0 / max(d0, 1e-7);
  var s = 0.0; var w = 0.0;
  for (var y = -2; y <= 2; y++) {
    for (var x = -2; x <= 2; x++) {
      let q = clamp(px + vec2i(x, y) * 2, vec2i(0), vec2i(F.screen.xy) - 1);
      let lz = 1.0 / max(textureLoad(gDepth, q, 0), 1e-7);
      let wt = exp(-abs(lz - lz0) / (lz0 * 0.02 + 1e-4));
      s += textureLoad(tIn, q, 0).r * wt; w += wt;
    }
  }
  return vec4f(s / w, 0.0, 0.0, 1.0);
}
