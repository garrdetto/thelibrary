#include "shaders.h"

#define GLSL(text) "#version 300 es\nprecision highp float;\nprecision highp int;\nprecision highp sampler2D;\nprecision highp sampler2DArray;\nprecision highp sampler2DArrayShadow;\nprecision highp samplerCube;\n" text

const char* SHADER_COMMON = R"(
#define PI 3.14159265
float hash12(vec2 p) { vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }
float ign(vec2 p) { return fract(52.9829189 * fract(dot(p, vec2(0.06711056, 0.00583715)))); }
vec3 srgbToLinear(vec3 c) { return pow(c, vec3(2.2)); }
float luma(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
)";

const char* MESH_VS = GLSL(R"(
layout(location = 0) in vec3 aPos;
layout(location = 1) in vec3 aNormal;
layout(location = 2) in vec2 aUv;
layout(location = 3) in vec4 aTangent;
layout(location = 4) in vec4 aI0;
layout(location = 5) in vec4 aI1;
layout(location = 6) in vec4 aI2;
layout(location = 7) in vec4 aI3;
layout(location = 8) in vec4 aParam;
uniform mat4 uViewProj;
out vec3 vWorld;
out vec3 vNormal;
out vec4 vTangent;
out vec2 vUv;
out vec4 vParam;
void main() {
  mat4 model = mat4(aI0, aI1, aI2, aI3);
  vec4 world = model * vec4(aPos, 1.0);
  mat3 basis = mat3(model);
  vNormal = basis * aNormal;
  vTangent = vec4(basis * aTangent.xyz, aTangent.w);
  vUv = aUv;
  vWorld = world.xyz;
  vParam = aParam;
  gl_Position = uViewProj * world;
}
)");

const char* DEPTH_FS = GLSL(R"(
void main() {}
)");

const char* PREPASS_FS = GLSL(R"(
in vec3 vNormal;
uniform mat4 uView;
layout(location = 0) out vec4 oNormal;
void main() {
  vec3 n = normalize(vNormal);
  if (!gl_FrontFacing) n = -n;
  oNormal = vec4(normalize(mat3(uView) * n) * 0.5 + 0.5, 1.0);
}
)");

const char* LIT_FS_BODY = R"(
in vec3 vWorld;
in vec3 vNormal;
in vec4 vTangent;
in vec2 vUv;
in vec4 vParam;
layout(location = 0) out vec4 oColor;

uniform vec4 uTint;
uniform vec4 uSurf;
uniform vec4 uEmissive;
uniform int uLayer;
uniform int uDouble;
uniform sampler2DArray uAlbedoArr;
uniform sampler2DArray uNormalArr;
uniform sampler2DArray uOrmArr;
uniform sampler2D uAlbedo;
uniform sampler2D uNormalTex;
uniform sampler2D uOrm;
uniform int uHasNormal;
uniform samplerCube uEnv;
uniform float uEnvMips;
uniform sampler2DArrayShadow uShadow;
uniform mat4 uShadowMat[3];
uniform vec4 uCascade;
uniform float uShadowTexel;
uniform sampler2D uAO;
uniform int uUseAO;
uniform vec2 uScreen;
uniform sampler2D uCloud;
uniform vec3 uCamPos;
uniform mat4 uView;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform vec3 uSH[9];
uniform vec4 uLights[32];
uniform int uLightCount;
uniform vec4 uFog;
uniform float uTime;
uniform int uViewModel;

vec3 shIrradiance(vec3 n) {
  vec3 r = uSH[0] * 0.886227;
  r += uSH[1] * (1.023328 * n.y) + uSH[2] * (1.023328 * n.z) + uSH[3] * (1.023328 * n.x);
  r += uSH[4] * (0.858086 * n.x * n.y) + uSH[5] * (0.858086 * n.y * n.z) + uSH[6] * (0.247708 * (3.0 * n.z * n.z - 1.0));
  r += uSH[7] * (0.858086 * n.x * n.z) + uSH[8] * (0.429043 * (n.x * n.x - n.y * n.y));
  return max(r, vec3(0.0));
}

vec2 envBRDF(float NoV, float r) {
  const vec4 c0 = vec4(-1.0, -0.0275, -0.572, 0.022);
  const vec4 c1 = vec4(1.0, 0.0425, 1.04, -0.04);
  vec4 r4 = r * c0 + c1;
  float a004 = min(r4.x * r4.x, exp2(-9.28 * NoV)) * r4.x + r4.y;
  return vec2(-1.04, 1.04) * a004 + r4.zw;
}

float D_GGX(float NoH, float a) { float a2 = a * a; float d = NoH * NoH * (a2 - 1.0) + 1.0; return a2 / (PI * d * d); }
float V_Smith(float NoV, float NoL, float a) {
  float a2 = a * a;
  float gv = NoL * sqrt(NoV * NoV * (1.0 - a2) + a2);
  float gl = NoV * sqrt(NoL * NoL * (1.0 - a2) + a2);
  return 0.5 / max(gv + gl, 1e-5);
}
vec3 F_Schlick(vec3 f0, float VoH) { return f0 + (1.0 - f0) * pow(1.0 - VoH, 5.0); }

const vec2 POISSON[12] = vec2[](
  vec2(-0.326, -0.406), vec2(-0.840, -0.074), vec2(-0.696, 0.457), vec2(-0.203, 0.621),
  vec2(0.962, -0.195), vec2(0.473, -0.480), vec2(0.519, 0.767), vec2(0.185, -0.893),
  vec2(0.507, 0.064), vec2(0.896, 0.412), vec2(-0.322, -0.933), vec2(-0.792, -0.598));

float sunShadow(vec3 p, vec3 n, float NoL) {
  if (uShadowTexel <= 0.0) return 1.0;
  float depth = -(uView * vec4(p, 1.0)).z;
  int c = depth < uCascade.x ? 0 : (depth < uCascade.y ? 1 : 2);
  if (depth > uCascade.z) return 1.0;
  float scale = c == 0 ? 1.0 : (c == 1 ? 3.2 : 11.0);
  vec3 offset = n * (0.03 * scale) * (1.0 - NoL * 0.6);
  vec4 sp = uShadowMat[c] * vec4(p + offset, 1.0);
  vec3 s = sp.xyz * 0.5 + 0.5;
  if (s.x <= 0.0 || s.x >= 1.0 || s.y <= 0.0 || s.y >= 1.0) return 1.0;
  float angle = ign(gl_FragCoord.xy) * 6.2831853;
  mat2 rot = mat2(cos(angle), sin(angle), -sin(angle), cos(angle));
  float radius = uShadowTexel * (c == 0 ? 1.8 : 1.3);
  float bias = 0.0006 * scale;
  float sum = 0.0;
  for (int i = 0; i < 12; i++) sum += texture(uShadow, vec4(s.xy + rot * POISSON[i] * radius, float(c), s.z - bias));
  float lit = sum / 12.0;
  float fade = smoothstep(uCascade.z * 0.85, uCascade.z, depth);
  return mix(lit, 1.0, fade);
}

float cloudShadow(vec3 p) {
  vec2 q = (p.xz + uSunDir.xz / max(uSunDir.y, 0.2) * 1500.0) * 0.00028 + vec2(uTime * 0.004, uTime * 0.0015);
  float d = texture(uCloud, q).r;
  return mix(1.0, 0.55, smoothstep(0.52, 0.78, d));
}

vec3 fogColor(vec3 dir) {
  vec3 d = normalize(vec3(dir.x, max(dir.y, 0.0) * 0.4 + 0.05, dir.z));
  vec3 c = textureLod(uEnv, d, uEnvMips - 1.5).rgb;
  float sun = pow(max(dot(dir, uSunDir), 0.0), 10.0);
  return c * 0.95 + uSunColor * 0.045 * sun;
}

vec3 applyFog(vec3 color, vec3 p) {
  if (uViewModel == 1) return color;
  vec3 ray = p - uCamPos;
  float dist = length(ray);
  float heightTerm = exp(-max(p.y, 0.0) * uFog.y);
  float amount = 1.0 - exp(-max(dist - uFog.z, 0.0) * uFog.x * heightTerm);
  return mix(color, fogColor(ray / max(dist, 1e-3)), clamp(amount, 0.0, 1.0));
}

void main() {
  vec3 N = normalize(vNormal);
  if (!gl_FrontFacing) N = -N;
  vec3 albedo = uTint.rgb;
  float rough = uSurf.x;
  float metal = uSurf.y;
  float specWeight = uTint.a;
  float ao = 1.0;
  vec3 emissive = uEmissive.rgb * (1.0 + vParam.x);
  vec3 tangentNormal = vec3(0.0, 0.0, 1.0);
  bool mapped = false;
#if defined(WORLD)
  vec3 uvw = vec3(vUv * uSurf.w, float(uLayer));
  albedo *= texture(uAlbedoArr, uvw).rgb;
  vec3 orm = texture(uOrmArr, uvw).rgb;
  ao = orm.r;
  rough = clamp(rough + (orm.g - 0.5) * 0.25, 0.04, 1.0);
  metal *= orm.b;
  tangentNormal = texture(uNormalArr, uvw).xyz * 2.0 - 1.0;
  tangentNormal.xy *= uSurf.z;
  mapped = true;
#elif defined(MODEL)
  vec4 base = texture(uAlbedo, vUv);
  albedo *= base.rgb;
  vec3 orm = texture(uOrm, vUv).rgb;
  float glossy = 1.0 - clamp(orm.g * uSurf.x, 0.0, 1.0);
  rough = 1.0 - uEmissive.a * glossy;
  metal *= orm.b;
  if (uHasNormal == 1) {
    tangentNormal = texture(uNormalTex, vUv).xyz * 2.0 - 1.0;
    mapped = true;
  }
  float molten = vParam.y;
  if (molten > 0.0) {
    albedo = mix(albedo, albedo * vec3(0.55, 0.16, 0.08), molten);
    emissive += base.rgb * vec3(0.9, 0.16, 0.03) * 2.4 * molten;
    rough = mix(rough, 0.2, molten);
    metal = mix(metal, 0.0, molten);
    specWeight = 1.0;
  }
#elif defined(TERRAIN)
  vec2 uv = vWorld.xz / 10.0;
  float dist = length(vWorld - uCamPos);
  float macro = texture(uCloud, vWorld.xz * 0.0021).r;
  float macro2 = texture(uCloud, vWorld.xz * 0.011 + 0.37).r;
  vec3 grass = texture(uAlbedoArr, vec3(uv, 7.0)).rgb;
  vec3 dirt = texture(uAlbedoArr, vec3(uv * 0.7, 9.0)).rgb;
  vec3 rockA = texture(uAlbedoArr, vec3(vWorld.xy / 14.0, 8.0)).rgb;
  vec3 rockB = texture(uAlbedoArr, vec3(vWorld.zy / 14.0, 8.0)).rgb;
  vec3 rockC = texture(uAlbedoArr, vec3(vWorld.xz / 14.0, 8.0)).rgb;
  vec3 w3 = pow(abs(N), vec3(4.0)); w3 /= dot(w3, vec3(1.0));
  vec3 rock = rockA * w3.z + rockB * w3.x + rockC * w3.y;
  vec3 snow = texture(uAlbedoArr, vec3(uv, 10.0)).rgb;
  float soilPatch = clamp(vTangent.z * 1.6 - 0.35 + (macro2 - 0.5) * 0.6, 0.0, 1.0);
  vec3 soil = mix(grass * mix(0.8, 1.15, macro), dirt, soilPatch * 0.75);
  float rockW = clamp(vTangent.x + (macro2 - 0.5) * 0.3, 0.0, 1.0);
  albedo = mix(soil, rock, rockW);
  albedo = mix(albedo, snow, clamp(vTangent.y, 0.0, 1.0));
  vec3 gn = texture(uNormalArr, vec3(uv, 7.0)).xyz * 2.0 - 1.0;
  vec3 rn = texture(uNormalArr, vec3(vWorld.xz / 14.0, 8.0)).xyz * 2.0 - 1.0;
  tangentNormal = normalize(mix(gn, rn, rockW));
  tangentNormal.xy *= mix(1.0, 0.25, smoothstep(40.0, 260.0, dist));
  ao = mix(texture(uOrmArr, vec3(uv, 7.0)).r, 1.0, smoothstep(30.0, 120.0, dist));
  rough = 1.0;
  metal = 0.0;
  specWeight = 0.0;
  mapped = true;
#endif
  if (mapped) {
    vec3 T = vTangent.xyz;
#if defined(TERRAIN)
    T = vec3(1.0, 0.0, 0.0);
#endif
    T = normalize(T - N * dot(N, T));
    vec3 B = cross(N, T) * (vTangent.w < 0.0 ? -1.0 : 1.0);
#if defined(TERRAIN)
    B = cross(N, T);
    B = -B;
#endif
    vec3 mappedN = normalize(T * tangentNormal.x + B * tangentNormal.y + N * max(tangentNormal.z, 0.05));
    N = mappedN;
  }

  vec3 V = normalize(uCamPos - vWorld);
  float NoV = max(dot(N, V), 1e-4);
  vec3 diffuseColor = albedo * (1.0 - metal);
  vec3 f0 = mix(vec3(0.04 * specWeight), albedo, metal);
  float a = max(rough * rough, 0.002);

  float screenAO = 1.0;
  if (uUseAO == 1 && uViewModel == 0) screenAO = texture(uAO, gl_FragCoord.xy * uScreen).r;
  float occlusion = ao * screenAO;

  vec3 L = uSunDir;
  float NoL = max(dot(N, L), 0.0);
  vec3 color = vec3(0.0);
  float geomNoL = dot(normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0), L);
  if (NoL > 0.0 && geomNoL > -0.1) {
    float shadow = sunShadow(vWorld, normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0), NoL);
    if (uViewModel == 0) shadow *= cloudShadow(vWorld);
    else shadow = mix(0.35, 1.0, shadow) * cloudShadow(vWorld);
    vec3 H = normalize(L + V);
    float NoH = max(dot(N, H), 0.0);
    float VoH = max(dot(V, H), 0.0);
    vec3 F = F_Schlick(f0, VoH);
    vec3 spec = D_GGX(NoH, a) * V_Smith(NoV, NoL, a) * F;
    color += (diffuseColor * (1.0 - F) / PI + spec) * uSunColor * NoL * shadow;
  }
  for (int i = 0; i < 16; i++) {
    if (i >= uLightCount) break;
    vec4 lp = uLights[i * 2];
    vec3 lc = uLights[i * 2 + 1].rgb;
    vec3 toL = lp.xyz - vWorld;
    float d2 = dot(toL, toL);
    float r = lp.w;
    if (d2 > r * r) continue;
    vec3 Ld = toL * inversesqrt(max(d2, 1e-4));
    float nl = max(dot(N, Ld), 0.0);
    if (nl <= 0.0) continue;
    float falloff = pow(clamp(1.0 - pow(d2 / (r * r), 2.0), 0.0, 1.0), 2.0) / (d2 + 1.0);
    vec3 H = normalize(Ld + V);
    float NoH = max(dot(N, H), 0.0);
    vec3 F = F_Schlick(f0, max(dot(V, H), 0.0));
    vec3 spec = D_GGX(NoH, a) * V_Smith(NoV, nl, a) * F;
    color += (diffuseColor / PI + spec) * lc * nl * falloff;
  }
  vec3 irradiance = shIrradiance(N);
  color += diffuseColor * irradiance / PI * occlusion;
  vec3 R = reflect(-V, N);
  float horizon = clamp(1.0 + dot(R, normalize(vNormal) * (gl_FrontFacing ? 1.0 : -1.0)), 0.0, 1.0);
  vec3 pre = textureLod(uEnv, R, rough * uEnvMips).rgb * horizon * horizon;
  vec2 ab = envBRDF(NoV, rough);
  float specOcc = clamp(pow(NoV + occlusion, exp2(-16.0 * a - 1.0)) - 1.0 + occlusion, 0.0, 1.0);
  color += pre * (f0 * ab.x + ab.y * specWeight) * specOcc;
  color += emissive;
  color = applyFog(color, vWorld);
  oColor = vec4(color, 1.0);
}
)";

const char* SKY_VS = GLSL(R"(
out vec2 vNdc;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2) * 2.0 - 1.0;
  vNdc = p;
  gl_Position = vec4(p, 1.0, 1.0);
}
)");

const char* ATMOSPHERE = R"(
const float R_PLANET = 6371e3;
const float R_ATMOS = 6471e3;
const vec3 K_RLH = vec3(5.5e-6, 13.0e-6, 22.4e-6);
const float K_MIE = 21e-6;
const float SH_RLH = 8e3;
const float SH_MIE = 1.2e3;
const float G_MIE = 0.758;
vec2 rsi(vec3 r0, vec3 rd, float sr) {
  float a = dot(rd, rd);
  float b = 2.0 * dot(rd, r0);
  float c = dot(r0, r0) - sr * sr;
  float d = b * b - 4.0 * a * c;
  if (d < 0.0) return vec2(1e5, -1e5);
  return vec2((-b - sqrt(d)) / (2.0 * a), (-b + sqrt(d)) / (2.0 * a));
}
vec3 atmosphere(vec3 r, vec3 pSun, float iSun) {
  vec3 r0 = vec3(0.0, R_PLANET + 2.0, 0.0);
  vec2 p = rsi(r0, r, R_ATMOS);
  if (p.x > p.y) return vec3(0.0);
  p.y = min(p.y, rsi(r0, r, R_PLANET).x);
  const int STEPS = 16;
  const int LIGHT_STEPS = 8;
  float stepSize = (p.y - p.x) / float(STEPS);
  float t = 0.0;
  vec3 totalR = vec3(0.0), totalM = vec3(0.0);
  float odR = 0.0, odM = 0.0;
  float mu = dot(r, pSun);
  float mumu = mu * mu;
  float gg = G_MIE * G_MIE;
  float pR = 3.0 / (16.0 * PI) * (1.0 + mumu);
  float pM = 3.0 / (8.0 * PI) * ((1.0 - gg) * (mumu + 1.0)) / (pow(1.0 + gg - 2.0 * mu * G_MIE, 1.5) * (2.0 + gg));
  for (int i = 0; i < STEPS; i++) {
    vec3 pos = r0 + r * (t + stepSize * 0.5);
    float h = length(pos) - R_PLANET;
    float hR = exp(-h / SH_RLH) * stepSize;
    float hM = exp(-h / SH_MIE) * stepSize;
    odR += hR; odM += hM;
    float lStep = rsi(pos, pSun, R_ATMOS).y / float(LIGHT_STEPS);
    float lt = 0.0, lodR = 0.0, lodM = 0.0;
    for (int j = 0; j < LIGHT_STEPS; j++) {
      vec3 lp = pos + pSun * (lt + lStep * 0.5);
      float lh = length(lp) - R_PLANET;
      lodR += exp(-lh / SH_RLH) * lStep;
      lodM += exp(-lh / SH_MIE) * lStep;
      lt += lStep;
    }
    vec3 attn = exp(-(K_MIE * (odM + lodM) + K_RLH * (odR + lodR)));
    totalR += hR * attn;
    totalM += hM * attn;
    t += stepSize;
  }
  return iSun * (pR * K_RLH * totalR + pM * K_MIE * totalM);
}
vec3 skyRadiance(vec3 dir, vec3 sunDir, vec3 groundColor) {
  if (dir.y >= 0.0) return atmosphere(normalize(vec3(dir.x, max(dir.y, 0.0) + 0.002, dir.z)), sunDir, 22.0);
  vec3 horizon = atmosphere(normalize(vec3(dir.x, 0.004, dir.z)), sunDir, 22.0);
  return mix(horizon, groundColor, smoothstep(0.0, 0.25, -dir.y));
}
)";

const char* SKYCUBE_FS = GLSL(R"(
in vec2 vNdc;
uniform vec3 uFaceX;
uniform vec3 uFaceY;
uniform vec3 uFaceZ;
uniform vec3 uSunDir;
uniform vec3 uGround;
out vec4 oColor;
#include_common
#include_atmosphere
void main() {
  vec3 dir = normalize(uFaceX * vNdc.x + uFaceY * vNdc.y - uFaceZ);
  oColor = vec4(skyRadiance(dir, uSunDir, uGround), 1.0);
}
)");

const char* PREFILTER_FS = GLSL(R"(
in vec2 vNdc;
uniform vec3 uFaceX;
uniform vec3 uFaceY;
uniform vec3 uFaceZ;
uniform samplerCube uSource;
uniform float uRoughness;
uniform float uSourceSize;
out vec4 oColor;
#include_common
float radicalInverse(uint bits) {
  bits = (bits << 16u) | (bits >> 16u);
  bits = ((bits & 0x55555555u) << 1u) | ((bits & 0xAAAAAAAAu) >> 1u);
  bits = ((bits & 0x33333333u) << 2u) | ((bits & 0xCCCCCCCCu) >> 2u);
  bits = ((bits & 0x0F0F0F0Fu) << 4u) | ((bits & 0xF0F0F0F0u) >> 4u);
  bits = ((bits & 0x00FF00FFu) << 8u) | ((bits & 0xFF00FF00u) >> 8u);
  return float(bits) * 2.3283064365386963e-10;
}
void main() {
  vec3 N = normalize(uFaceX * vNdc.x + uFaceY * vNdc.y - uFaceZ);
  if (uRoughness <= 0.0) { oColor = vec4(textureLod(uSource, N, 0.0).rgb, 1.0); return; }
  vec3 up = abs(N.y) < 0.999 ? vec3(0.0, 1.0, 0.0) : vec3(1.0, 0.0, 0.0);
  vec3 T = normalize(cross(up, N));
  vec3 B = cross(N, T);
  float a = uRoughness * uRoughness;
  vec3 sum = vec3(0.0);
  float weight = 0.0;
  const uint SAMPLES = 96u;
  for (uint i = 0u; i < SAMPLES; i++) {
    vec2 xi = vec2(float(i) / float(SAMPLES), radicalInverse(i));
    float phi = 2.0 * PI * xi.x;
    float cosT = sqrt((1.0 - xi.y) / (1.0 + (a * a - 1.0) * xi.y));
    float sinT = sqrt(1.0 - cosT * cosT);
    vec3 H = T * (cos(phi) * sinT) + B * (sin(phi) * sinT) + N * cosT;
    vec3 L = normalize(2.0 * dot(N, H) * H - N);
    float NoL = dot(N, L);
    if (NoL > 0.0) {
      float NoH = max(dot(N, H), 0.0);
      float d = (NoH * NoH * (a * a - 1.0) + 1.0);
      float D = a * a / (PI * d * d);
      float pdf = D / 4.0 + 1e-4;
      float saTexel = 4.0 * PI / (6.0 * uSourceSize * uSourceSize);
      float saSample = 1.0 / (float(SAMPLES) * pdf + 1e-4);
      float lod = 0.5 * log2(saSample / saTexel) + 1.0;
      sum += textureLod(uSource, L, max(lod, 0.0)).rgb * NoL;
      weight += NoL;
    }
  }
  oColor = vec4(sum / max(weight, 1e-4), 1.0);
}
)");

const char* SKY_FS = GLSL(R"(
in vec2 vNdc;
uniform mat4 uInvViewProj;
uniform vec3 uCamPos;
uniform samplerCube uSkyCube;
uniform sampler2D uCloud;
uniform vec3 uSunDir;
uniform vec3 uSunColor;
uniform float uTime;
out vec4 oColor;
#include_common
void main() {
  vec4 far = uInvViewProj * vec4(vNdc, 1.0, 1.0);
  vec4 near = uInvViewProj * vec4(vNdc, -1.0, 1.0);
  vec3 dir = normalize(far.xyz / far.w - near.xyz / near.w);
  vec3 color = textureLod(uSkyCube, dir, 0.0).rgb;
  float mu = dot(dir, uSunDir);
  float disc = smoothstep(0.99985, 0.99993, mu);
  color += uSunColor * disc * 9.0 * smoothstep(-0.02, 0.02, dir.y);
  color += uSunColor * 0.06 * pow(max(mu, 0.0), 900.0);
  if (dir.y > 0.0) {
    float lift = 1.0 / (dir.y + 0.08);
    vec2 p = dir.xz * lift * 0.18 + vec2(uTime * 0.0012, uTime * 0.0004);
    float density = texture(uCloud, p).r;
    float detail = texture(uCloud, p * 3.7 + 0.21).r;
    float shape = density * 0.8 + detail * 0.2;
    float cover = smoothstep(0.5, 0.74, shape) * smoothstep(0.0, 0.12, dir.y);
    vec2 toward = normalize(uSunDir.xz + 1e-4) * 0.012;
    float shade = texture(uCloud, p + toward).r * 0.8 + texture(uCloud, (p + toward) * 3.7 + 0.21).r * 0.2;
    float lit = clamp(1.0 - (shade - shape) * 3.0 - smoothstep(0.62, 0.92, shape) * 0.35, 0.25, 1.15);
    vec3 ambient = textureLod(uSkyCube, vec3(0.0, 1.0, 0.0), 4.0).rgb;
    vec3 base = ambient * 1.6 + uSunColor * 0.085 * lit;
    float silver = pow(max(mu, 0.0), 12.0) * (1.0 - cover) * 2.0;
    vec3 cloud = base + uSunColor * 0.05 * silver;
    vec3 haze = textureLod(uSkyCube, normalize(vec3(dir.x, 0.02, dir.z)), 2.0).rgb;
    cloud = mix(cloud, haze, smoothstep(0.25, 0.0, dir.y) * 0.65);
    color = mix(color, cloud, cover * 0.96);
  }
  oColor = vec4(color, 1.0);
}
)");

const char* BAKE_VS = GLSL(R"(
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
)");

const char* BAKE_FS = GLSL(R"(
in vec2 vUv;
uniform int uPattern;
uniform float uSize;
uniform float uTileMeters;
layout(location = 0) out vec4 oAlbedo;
layout(location = 1) out vec4 oNormal;
layout(location = 2) out vec4 oOrm;
#include_common
float hashP(vec2 i, float period, float seed) { i = mod(i, period); return hash12(i + seed * 17.13); }
float vnoise(vec2 p, float period, float seed) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  float a = hashP(i, period, seed), b = hashP(i + vec2(1.0, 0.0), period, seed);
  float c = hashP(i + vec2(0.0, 1.0), period, seed), d = hashP(i + vec2(1.0, 1.0), period, seed);
  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);
}
float fbm(vec2 uv, float period, float seed, int octaves) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  vec2 p = uv * period;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    sum += vnoise(p, period, seed + float(i)) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2.0;
    period *= 2.0;
  }
  return sum / norm;
}
float fbm2(vec2 uv, vec2 period, float seed, int octaves) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  vec2 p = uv * period;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    vec2 i0 = floor(p);
    vec2 f = fract(p);
    vec2 u = f * f * (3.0 - 2.0 * f);
    float a = hash12(mod(i0, period) + seed);
    float b = hash12(mod(i0 + vec2(1, 0), period) + seed);
    float c = hash12(mod(i0 + vec2(0, 1), period) + seed);
    float d = hash12(mod(i0 + vec2(1, 1), period) + seed);
    sum += mix(mix(a, b, u.x), mix(c, d, u.x), u.y) * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2.0;
    period *= 2.0;
    seed += 7.0;
  }
  return sum / norm;
}
float ridged(vec2 uv, float period, float seed, int octaves) {
  float sum = 0.0, amp = 0.5, norm = 0.0;
  vec2 p = uv * period;
  for (int i = 0; i < 8; i++) {
    if (i >= octaves) break;
    float n = 1.0 - abs(vnoise(p, period, seed + float(i)) * 2.0 - 1.0);
    sum += n * n * amp;
    norm += amp;
    amp *= 0.5;
    p *= 2.0;
    period *= 2.0;
  }
  return sum / norm;
}
float edgeDist(vec2 f) { return min(min(f.x, 1.0 - f.x), min(f.y, 1.0 - f.y)); }
vec3 hex(float r, float g, float b) { return srgbToLinear(vec3(r, g, b) / 255.0); }

struct Surface { float h; vec3 albedo; float rough; float metal; float ao; };

Surface panelGrid(vec2 uv, vec2 cells, float seam, float seed, vec3 baseColor, vec3 accent, float grimeAmount, bool rivets, bool streaks) {
  Surface s;
  vec2 g = uv * cells;
  vec2 id = floor(g);
  vec2 f = fract(g);
  vec2 cellMeters = uTileMeters / cells;
  vec2 fm = f * cellMeters;
  float e = min(min(fm.x, cellMeters.x - fm.x), min(fm.y, cellMeters.y - fm.y));
  float groove = smoothstep(seam * 0.35, seam, e);
  float lip = smoothstep(seam, seam * 2.4, e);
  float rnd = hash12(mod(id, cells) + seed);
  float wear = fbm(uv, 8.0, seed + 3.0, 5);
  float big = fbm(uv, 3.0, seed + 9.0, 3);
  float grime = fbm(uv, 16.0, seed + 5.0, 4);
  s.h = groove * 0.6 + lip * 0.4 + (wear - 0.5) * 0.04 + rnd * 0.05;
  vec3 color = mix(baseColor, accent, rnd * 0.55 + big * 0.25);
  float edgeWear = (1.0 - smoothstep(seam, seam * 4.0, e)) * smoothstep(0.45, 0.75, wear);
  color = mix(color, accent * 0.62, edgeWear * 0.8);
  float dirt = (1.0 - groove) * 0.75 + smoothstep(0.55, 0.85, grime) * grimeAmount;
  if (streaks) {
    float streak = fbm2(vec2(uv.x, uv.y), vec2(64.0, 2.0), seed + 11.0, 4);
    dirt += smoothstep(0.55, 0.85, streak) * grimeAmount * 0.9 * (1.0 - f.y);
  }
  color *= 1.0 - clamp(dirt, 0.0, 1.0) * 0.45;
  s.ao = mix(0.55, 1.0, groove);
  if (rivets) {
    vec2 spacing = cellMeters / max(floor(cellMeters / 0.18), vec2(1.0));
    vec2 inset = vec2(seam * 3.2);
    float r = 1.0;
    vec2 q = fm - inset;
    vec2 span = cellMeters - inset * 2.0;
    if (q.x >= -0.02 && q.x <= span.x + 0.02 && q.y >= -0.02 && q.y <= span.y + 0.02) {
      bool nearX = q.x < 0.02 || q.x > span.x - 0.02;
      bool nearY = q.y < 0.02 || q.y > span.y - 0.02;
      vec2 k = mod(q + spacing * 0.5, spacing) - spacing * 0.5;
      if (nearX) r = min(r, length(vec2(min(abs(q.x), abs(q.x - span.x)), k.y)));
      if (nearY) r = min(r, length(vec2(k.x, min(abs(q.y), abs(q.y - span.y)))));
    }
    float rivet = 1.0 - smoothstep(0.008, 0.014, r);
    s.h += rivet * 0.35 * sqrt(max(0.0, 1.0 - r / 0.014));
    color = mix(color, accent * 0.8, rivet * 0.6);
  }
  s.albedo = color;
  s.rough = 0.5 + dirt * 0.25 + (wear - 0.5) * 0.2;
  s.metal = 0.6 + edgeWear * 0.4;
  return s;
}

Surface pattern(vec2 uv) {
  Surface s;
  s.ao = 1.0; s.rough = 0.5; s.metal = 1.0;
  if (uPattern == 0) {
    s = panelGrid(uv, vec2(2.0, 2.0), 0.012, 11.0, hex(143.0, 141.0, 134.0), hex(111.0, 106.0, 94.0), 0.5, false, false);
    float grain = fbm(uv, 64.0, 4.0, 5);
    float stain = smoothstep(0.5, 0.8, fbm(uv, 4.0, 21.0, 5));
    float scuff = smoothstep(0.62, 0.9, fbm2(uv, vec2(48.0, 6.0), 31.0, 4));
    s.albedo *= mix(0.86, 1.08, grain);
    s.albedo = mix(s.albedo, s.albedo * vec3(0.72, 0.7, 0.66), stain * 0.6);
    s.albedo = mix(s.albedo, s.albedo * 1.15, scuff * 0.4);
    s.h += grain * 0.08;
    vec2 g = fract(uv * 2.0);
    vec2 corner = abs(g - 0.5);
    float bolt = 1.0 - smoothstep(0.012, 0.02, length((0.5 - corner) * uTileMeters * 0.5 - vec2(0.06)));
    s.h += bolt * 0.4;
    s.metal = 0.0;
    s.rough = 0.5 + stain * 0.2;
  } else if (uPattern == 1) {
    vec2 g = uv * vec2(2.0, 2.0);
    float row = floor(g.y);
    vec2 shifted = vec2(uv.x + (mod(row, 2.0) * 0.25), uv.y);
    s = panelGrid(shifted, vec2(2.0, 2.0), 0.01, 23.0, hex(152.0, 160.0, 166.0), hex(122.0, 129.0, 135.0), 0.45, true, true);
  } else if (uPattern == 2) {
    s = panelGrid(uv, vec2(1.0, 1.0), 0.02, 37.0, hex(200.0, 204.0, 208.0), hex(166.0, 171.0, 176.0), 0.3, false, true);
    float y = fract(uv.y * 16.0);
    float rib = smoothstep(0.1, 0.3, y) * (1.0 - smoothstep(0.7, 0.9, y));
    float frame = smoothstep(0.04, 0.06, min(uv.x, 1.0 - uv.x));
    s.h = s.h * 0.4 + rib * 0.5 * frame + (1.0 - frame) * 0.6;
    s.ao *= mix(0.7, 1.0, rib * frame + (1.0 - frame));
    s.albedo *= mix(0.82, 1.0, rib);
  } else if (uPattern == 3) {
    vec3 olive = hex(122.0, 134.0, 86.0);
    vec3 dark = hex(94.0, 104.0, 66.0);
    vec2 f = fract(uv * 2.0);
    float frameW = 0.06;
    float frame = 1.0 - smoothstep(frameW, frameW + 0.015, edgeDist(f));
    float d1 = abs(f.x - f.y), d2 = abs(f.x + f.y - 1.0);
    float brace = 1.0 - smoothstep(0.035, 0.05, min(d1, d2));
    float raised = max(frame, brace * (1.0 - frame));
    float wear = fbm(uv, 8.0, 41.0, 5);
    float grime = fbm(uv, 16.0, 44.0, 4);
    s.h = raised * 0.7 + (wear - 0.5) * 0.05;
    vec3 c = mix(olive, dark, fbm(uv, 4.0, 47.0, 3) * 0.6);
    float chip = smoothstep(0.62, 0.72, wear) * (raised * 0.7 + 0.3);
    c = mix(c, hex(78.0, 80.0, 82.0), chip);
    float stencil = step(0.42, f.y) * step(f.y, 0.47) * step(0.2, f.x) * step(f.x, 0.8) * (1.0 - raised);
    c = mix(c, hex(30.0, 32.0, 28.0), stencil * 0.75 * smoothstep(0.3, 0.6, fbm(uv, 32.0, 5.0, 3)));
    c *= 1.0 - smoothstep(0.55, 0.85, grime) * 0.35 - (1.0 - raised) * 0.06;
    s.albedo = c;
    s.ao = mix(0.75, 1.0, raised) * mix(1.0, 0.8, (1.0 - smoothstep(0.0, 0.03, edgeDist(f) - frameW)) * (1.0 - frame));
    s.rough = 0.5 + grime * 0.2;
    s.metal = chip;
  } else if (uPattern == 4) {
    float streak = fbm2(uv, vec2(2.0, 256.0), 53.0, 5);
    float blotch = fbm(uv, 4.0, 57.0, 4);
    s.h = streak * 0.15;
    s.albedo = hex(98.0, 106.0, 114.0) * mix(0.82, 1.12, streak) * mix(0.9, 1.05, blotch);
    s.rough = 0.45 + streak * 0.2;
    s.metal = 1.0;
    s.ao = 1.0;
  } else if (uPattern == 5) {
    float wear = fbm(uv, 16.0, 61.0, 5);
    float crack = ridged(uv, 8.0, 63.0, 4);
    s.h = smoothstep(0.4, 0.6, wear) * 0.2 - smoothstep(0.85, 0.95, crack) * 0.2;
    s.albedo = vec3(0.86) * mix(0.82, 1.0, wear) * (1.0 - smoothstep(0.85, 0.95, crack) * 0.3);
    s.rough = 0.6;
    s.metal = 0.0;
  } else if (uPattern == 6) {
    vec2 f = fract(uv * vec2(1.0, 2.0));
    float seam = 1.0 - smoothstep(0.004, 0.009, min(abs(f.y - 0.5), min(f.x, 1.0 - f.x)));
    float scratch = smoothstep(0.82, 0.95, fbm2(uv, vec2(96.0, 8.0), 71.0, 4));
    float mottled = fbm(uv, 8.0, 73.0, 5);
    s.h = -seam * 0.5 + scratch * -0.05 + mottled * 0.03;
    s.albedo = vec3(0.86) * mix(0.9, 1.04, mottled) * (1.0 - seam * 0.5);
    s.albedo = mix(s.albedo, vec3(0.45), scratch * 0.5);
    s.rough = 0.45 + scratch * 0.2;
    s.metal = scratch;
    s.ao = 1.0 - seam * 0.5;
  } else if (uPattern == 7) {
    float n1 = fbm(uv, 8.0, 81.0, 6);
    float n2 = fbm(uv, 32.0, 83.0, 5);
    float blades = fbm2(uv, vec2(256.0, 48.0), 85.0, 3);
    float clump = fbm(uv, 4.0, 87.0, 4);
    vec3 green = mix(hex(54.0, 76.0, 24.0), hex(82.0, 98.0, 34.0), n1);
    green = mix(green, hex(104.0, 98.0, 52.0), smoothstep(0.55, 0.8, clump) * 0.6);
    s.albedo = green * mix(0.7, 1.15, blades) * mix(0.85, 1.1, n2);
    s.h = blades * 0.6 + n2 * 0.3;
    s.ao = mix(0.6, 1.0, blades);
    s.rough = 1.0;
    s.metal = 0.0;
  } else if (uPattern == 8) {
    float r = ridged(uv, 4.0, 91.0, 6);
    float n = fbm(uv, 16.0, 93.0, 5);
    float strata = fbm2(uv, vec2(2.0, 24.0), 95.0, 4);
    s.albedo = mix(hex(92.0, 90.0, 84.0), hex(132.0, 126.0, 114.0), n) * mix(0.75, 1.1, strata) * mix(0.8, 1.05, r);
    s.h = r * 0.7 + n * 0.3;
    s.ao = mix(0.6, 1.0, r);
    s.rough = 1.0;
    s.metal = 0.0;
  } else if (uPattern == 9) {
    float n = fbm(uv, 16.0, 101.0, 6);
    float pebbles = smoothstep(0.62, 0.7, vnoise(uv * 96.0, 96.0, 103.0));
    s.albedo = mix(hex(92.0, 74.0, 52.0), hex(122.0, 104.0, 78.0), n) * (1.0 - pebbles * 0.25);
    s.h = n * 0.5 + pebbles * 0.5;
    s.ao = mix(0.7, 1.0, n);
    s.rough = 1.0;
    s.metal = 0.0;
  } else if (uPattern == 10) {
    float n = fbm(uv, 8.0, 111.0, 5);
    s.albedo = mix(hex(214.0, 222.0, 232.0), hex(240.0, 244.0, 250.0), n);
    s.h = n * 0.4;
    s.rough = 1.0;
    s.metal = 0.0;
  } else {
    vec2 w = fract(uv * 220.0);
    float weave = abs(sin(w.x * 6.2831)) * abs(sin(w.y * 6.2831));
    float n = fbm(uv, 16.0, 121.0, 4);
    s.albedo = vec3(0.8) * mix(0.85, 1.0, weave) * mix(0.9, 1.05, n);
    s.h = weave * 0.3;
    s.rough = 1.0;
    s.metal = 0.0;
  }
  return s;
}

void main() {
  vec2 uv = vUv;
  float texel = 1.0 / uSize;
  Surface s = pattern(uv);
  float hx = pattern(uv + vec2(texel, 0.0)).h;
  float hy = pattern(uv + vec2(0.0, texel)).h;
  float depth = uPattern >= 7 && uPattern <= 10 ? 0.02 : 0.006;
  float metersPerTexel = uTileMeters * texel;
  vec3 n = normalize(vec3(-(hx - s.h) * depth / metersPerTexel, -(hy - s.h) * depth / metersPerTexel, 1.0));
  oAlbedo = vec4(clamp(s.albedo, 0.0, 1.0), 1.0);
  oNormal = vec4(n * 0.5 + 0.5, 1.0);
  oOrm = vec4(clamp(s.ao, 0.0, 1.0), clamp(s.rough, 0.0, 1.0), clamp(s.metal, 0.0, 1.0), 1.0);
}
)");

const char* CLOUD_FS = GLSL(R"(
in vec2 vUv;
out vec4 oColor;
#include_common
float hashP(vec2 i, float period, float seed) { i = mod(i, period); return hash12(i + seed * 17.13); }
float vnoise(vec2 p, float period, float seed) {
  vec2 i = floor(p);
  vec2 f = fract(p);
  vec2 u = f * f * (3.0 - 2.0 * f);
  return mix(mix(hashP(i, period, seed), hashP(i + vec2(1, 0), period, seed), u.x), mix(hashP(i + vec2(0, 1), period, seed), hashP(i + vec2(1, 1), period, seed), u.x), u.y);
}
void main() {
  float sum = 0.0, amp = 0.5, norm = 0.0, period = 4.0;
  vec2 p = vUv * period;
  for (int i = 0; i < 7; i++) {
    sum += vnoise(p, period, float(i) * 3.0) * amp;
    norm += amp;
    amp *= 0.52;
    p *= 2.0;
    period *= 2.0;
  }
  oColor = vec4(vec3(sum / norm), 1.0);
}
)");

const char* FULL_VS = GLSL(R"(
out vec2 vUv;
void main() {
  vec2 p = vec2((gl_VertexID << 1) & 2, gl_VertexID & 2);
  vUv = p;
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}
)");

const char* SSAO_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uDepth;
uniform sampler2D uNormals;
uniform mat4 uProj;
uniform mat4 uInvProj;
uniform vec2 uTexel;
out vec4 oColor;
#include_common
vec3 viewPos(vec2 uv, float d) {
  vec4 p = uInvProj * vec4(uv * 2.0 - 1.0, d * 2.0 - 1.0, 1.0);
  return p.xyz / p.w;
}
void main() {
  float d = texture(uDepth, vUv).r;
  if (d >= 1.0) { oColor = vec4(1.0); return; }
  vec3 P = viewPos(vUv, d);
  vec3 N = normalize(texture(uNormals, vUv).xyz * 2.0 - 1.0);
  float angle = ign(gl_FragCoord.xy) * 6.2831853;
  vec3 rnd = vec3(cos(angle), sin(angle), 0.0);
  vec3 T = normalize(rnd - N * dot(rnd, N));
  vec3 B = cross(N, T);
  float radius = clamp(-P.z * 0.04, 0.25, 0.9);
  float occlusion = 0.0;
  for (int i = 0; i < 12; i++) {
    float fi = float(i);
    float r = (fi + 0.5 + hash12(gl_FragCoord.xy + fi)) / 12.0;
    float phi = fi * 2.39996;
    float z = sqrt(1.0 - r);
    vec3 h = vec3(cos(phi) * sqrt(r), sin(phi) * sqrt(r), z);
    float scale = mix(0.15, 1.0, (fi + 1.0) / 12.0);
    vec3 S = P + (T * h.x + B * h.y + N * h.z) * radius * scale;
    vec4 clip = uProj * vec4(S, 1.0);
    vec2 suv = clip.xy / clip.w * 0.5 + 0.5;
    if (suv.x < 0.0 || suv.x > 1.0 || suv.y < 0.0 || suv.y > 1.0) continue;
    float sd = texture(uDepth, suv).r;
    float sz = viewPos(suv, sd).z;
    float range = smoothstep(0.0, 1.0, radius / max(abs(P.z - sz), 1e-3));
    occlusion += (sz >= S.z + 0.025 ? 1.0 : 0.0) * range;
  }
  float ao = clamp(1.0 - occlusion / 12.0, 0.0, 1.0);
  oColor = vec4(vec3(pow(ao, 1.5)), 1.0);
}
)");

const char* BLUR_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uSource;
uniform sampler2D uDepth;
uniform vec2 uTexel;
uniform mat4 uInvProj;
out vec4 oColor;
float linearZ(vec2 uv) {
  vec4 p = uInvProj * vec4(0.0, 0.0, texture(uDepth, uv).r * 2.0 - 1.0, 1.0);
  return p.z / p.w;
}
void main() {
  float center = linearZ(vUv);
  float sum = 0.0, weight = 0.0;
  for (int y = -2; y <= 2; y++) {
    for (int x = -2; x <= 2; x++) {
      vec2 uv = vUv + vec2(float(x), float(y)) * uTexel;
      float z = linearZ(uv);
      float w = exp(-abs(z - center) * 4.0 / max(abs(center) * 0.04, 0.05));
      sum += texture(uSource, uv).r * w;
      weight += w;
    }
  }
  oColor = vec4(vec3(sum / max(weight, 1e-4)), 1.0);
}
)");

const char* DOWN_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform int uFirst;
out vec4 oColor;
#include_common
vec3 karis(vec3 a, vec3 b, vec3 c, vec3 d) {
  float wa = 1.0 / (1.0 + luma(a)), wb = 1.0 / (1.0 + luma(b)), wc = 1.0 / (1.0 + luma(c)), wd = 1.0 / (1.0 + luma(d));
  return (a * wa + b * wb + c * wc + d * wd) / (wa + wb + wc + wd);
}
void main() {
  vec2 t = uTexel;
  vec3 a = texture(uSource, vUv + t * vec2(-2, 2)).rgb;
  vec3 b = texture(uSource, vUv + t * vec2(0, 2)).rgb;
  vec3 c = texture(uSource, vUv + t * vec2(2, 2)).rgb;
  vec3 d = texture(uSource, vUv + t * vec2(-2, 0)).rgb;
  vec3 e = texture(uSource, vUv).rgb;
  vec3 f = texture(uSource, vUv + t * vec2(2, 0)).rgb;
  vec3 g = texture(uSource, vUv + t * vec2(-2, -2)).rgb;
  vec3 h = texture(uSource, vUv + t * vec2(0, -2)).rgb;
  vec3 i = texture(uSource, vUv + t * vec2(2, -2)).rgb;
  vec3 j = texture(uSource, vUv + t * vec2(-1, 1)).rgb;
  vec3 k = texture(uSource, vUv + t * vec2(1, 1)).rgb;
  vec3 l = texture(uSource, vUv + t * vec2(-1, -1)).rgb;
  vec3 m = texture(uSource, vUv + t * vec2(1, -1)).rgb;
  vec3 color;
  if (uFirst == 1) {
    color = karis(j, k, l, m) * 0.5 + karis(a, b, d, e) * 0.125 + karis(b, c, e, f) * 0.125 + karis(d, e, g, h) * 0.125 + karis(e, f, h, i) * 0.125;
  } else {
    color = e * 0.125 + (a + c + g + i) * 0.03125 + (b + d + f + h) * 0.0625 + (j + k + l + m) * 0.125;
  }
  oColor = vec4(max(color, vec3(0.0)), 1.0);
}
)");

const char* UP_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uWeight;
out vec4 oColor;
void main() {
  vec2 t = uTexel;
  vec3 s = texture(uSource, vUv).rgb * 4.0;
  s += (texture(uSource, vUv + vec2(-t.x, 0)).rgb + texture(uSource, vUv + vec2(t.x, 0)).rgb + texture(uSource, vUv + vec2(0, t.y)).rgb + texture(uSource, vUv + vec2(0, -t.y)).rgb) * 2.0;
  s += texture(uSource, vUv + vec2(-t.x, -t.y)).rgb + texture(uSource, vUv + vec2(t.x, -t.y)).rgb + texture(uSource, vUv + vec2(-t.x, t.y)).rgb + texture(uSource, vUv + vec2(t.x, t.y)).rgb;
  oColor = vec4(s / 16.0 * uWeight, 1.0);
}
)");

const char* SHAFT_MASK_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uDepth;
uniform vec2 uSunUv;
uniform float uAspect;
out vec4 oColor;
#include_common
void main() {
  float d = texture(uDepth, vUv).r;
  vec3 c = texture(uColor, vUv).rgb;
  vec2 delta = (vUv - uSunUv) * vec2(uAspect, 1.0);
  float near = exp(-dot(delta, delta) * 9.0);
  float sky = d >= 0.99999 ? 1.0 : 0.0;
  oColor = vec4(c * sky * near * smoothstep(0.6, 2.5, luma(c)), 1.0);
}
)");

const char* SHAFT_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uSunUv;
out vec4 oColor;
#include_common
void main() {
  vec2 delta = (vUv - uSunUv) / 48.0 * 0.9;
  vec2 uv = vUv;
  float decay = 1.0;
  vec3 sum = vec3(0.0);
  float jitter = ign(gl_FragCoord.xy);
  uv -= delta * jitter;
  for (int i = 0; i < 48; i++) {
    uv -= delta;
    sum += texture(uSource, uv).rgb * decay;
    decay *= 0.955;
  }
  oColor = vec4(sum / 48.0, 1.0);
}
)");

const char* COMPOSITE_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uColor;
uniform sampler2D uBloom;
uniform sampler2D uShafts;
uniform float uExposure;
uniform float uBloomStrength;
uniform float uShaftStrength;
uniform float uTime;
uniform float uFlash;
uniform vec3 uSunTint;
out vec4 oColor;
#include_common
vec3 aces(vec3 x) {
  const mat3 inM = mat3(0.59719, 0.07600, 0.02840, 0.35458, 0.90834, 0.13383, 0.04823, 0.01566, 0.83777);
  const mat3 outM = mat3(1.60475, -0.10208, -0.00327, -0.53108, 1.10813, -0.07276, -0.07367, -0.00605, 1.07602);
  vec3 v = inM * x;
  vec3 a = v * (v + 0.0245786) - 0.000090537;
  vec3 b = v * (0.983729 * v + 0.4329510) + 0.238081;
  return clamp(outM * (a / b), 0.0, 1.0);
}
void main() {
  vec3 hdr = texture(uColor, vUv).rgb;
  vec3 bloom = texture(uBloom, vUv).rgb;
  vec3 shafts = texture(uShafts, vUv).rgb;
  vec3 c = hdr + bloom * uBloomStrength + shafts * uShaftStrength * uSunTint;
  c *= uExposure;
  c += vec3(1.0, 0.85, 0.6) * uFlash;
  vec3 mapped = aces(c);
  float l = luma(mapped);
  mapped = mix(vec3(l), mapped, 1.08);
  mapped = mapped + (vec3(0.012, 0.018, 0.03) * (1.0 - mapped)) * 0.6;
  vec2 q = vUv - 0.5;
  mapped *= 1.0 - dot(q, q) * 0.42;
  vec3 outColor = pow(clamp(mapped, 0.0, 1.0), vec3(1.0 / 2.2));
  outColor += (hash12(gl_FragCoord.xy + fract(uTime) * 413.0) - 0.5) * (1.6 / 255.0);
  oColor = vec4(outColor, luma(outColor));
}
)");

const char* FXAA_FS = GLSL(R"(
in vec2 vUv;
uniform sampler2D uSource;
uniform vec2 uTexel;
uniform float uSharpen;
out vec4 oColor;
void main() {
  vec3 rgbNW = texture(uSource, vUv + vec2(-1.0, -1.0) * uTexel).rgb;
  vec3 rgbNE = texture(uSource, vUv + vec2(1.0, -1.0) * uTexel).rgb;
  vec3 rgbSW = texture(uSource, vUv + vec2(-1.0, 1.0) * uTexel).rgb;
  vec3 rgbSE = texture(uSource, vUv + vec2(1.0, 1.0) * uTexel).rgb;
  vec4 center = texture(uSource, vUv);
  vec3 rgbM = center.rgb;
  vec3 lw = vec3(0.299, 0.587, 0.114);
  float lumaNW = dot(rgbNW, lw), lumaNE = dot(rgbNE, lw), lumaSW = dot(rgbSW, lw), lumaSE = dot(rgbSE, lw), lumaM = dot(rgbM, lw);
  float lumaMin = min(lumaM, min(min(lumaNW, lumaNE), min(lumaSW, lumaSE)));
  float lumaMax = max(lumaM, max(max(lumaNW, lumaNE), max(lumaSW, lumaSE)));
  vec2 dir = vec2(-((lumaNW + lumaNE) - (lumaSW + lumaSE)), ((lumaNW + lumaSW) - (lumaNE + lumaSE)));
  float dirReduce = max((lumaNW + lumaNE + lumaSW + lumaSE) * 0.03125, 1.0 / 128.0);
  float rcpDirMin = 1.0 / (min(abs(dir.x), abs(dir.y)) + dirReduce);
  dir = clamp(dir * rcpDirMin, vec2(-8.0), vec2(8.0)) * uTexel;
  vec3 rgbA = 0.5 * (texture(uSource, vUv + dir * (1.0 / 3.0 - 0.5)).rgb + texture(uSource, vUv + dir * (2.0 / 3.0 - 0.5)).rgb);
  vec3 rgbB = rgbA * 0.5 + 0.25 * (texture(uSource, vUv + dir * -0.5).rgb + texture(uSource, vUv + dir * 0.5).rgb);
  float lumaB = dot(rgbB, lw);
  vec3 result = (lumaB < lumaMin || lumaB > lumaMax) ? rgbA : rgbB;
  if (uSharpen > 0.0) {
    vec3 n = texture(uSource, vUv + vec2(0.0, -uTexel.y)).rgb + texture(uSource, vUv + vec2(0.0, uTexel.y)).rgb + texture(uSource, vUv + vec2(-uTexel.x, 0.0)).rgb + texture(uSource, vUv + vec2(uTexel.x, 0.0)).rgb;
    result = clamp(result + (result * 4.0 - n) * uSharpen * 0.25, 0.0, 1.0);
  }
  oColor = vec4(result, 1.0);
}
)");

const char* PARTICLE_VS = GLSL(R"(
layout(location = 0) in vec4 aPosSize;
layout(location = 1) in vec4 aColor;
layout(location = 2) in vec4 aVelRot;
layout(location = 3) in vec4 aKind;
uniform mat4 uViewProj;
uniform vec3 uCamRight;
uniform vec3 uCamUp;
uniform vec3 uCamPos;
out vec2 vCorner;
out vec4 vColor;
out vec4 vKind;
out float vDepth;
out vec3 vWorld;
void main() {
  vec2 corner = vec2(float(gl_VertexID & 1), float((gl_VertexID >> 1) & 1)) * 2.0 - 1.0;
  float kind = aKind.x;
  vec3 center = aPosSize.xyz;
  float size = aPosSize.w;
  vec3 world;
  if (kind > 1.5 && kind < 2.5) {
    vec3 v = aVelRot.xyz;
    float speed = length(v);
    vec3 axis = speed > 1e-3 ? v / speed : uCamUp;
    vec3 toCam = normalize(uCamPos - center);
    vec3 side = normalize(cross(axis, toCam) + 1e-5);
    float len = size * 0.5 + speed * 0.018;
    world = center + axis * corner.y * len + side * corner.x * size * 0.18;
  } else {
    float r = aVelRot.w;
    vec2 c = vec2(corner.x * cos(r) - corner.y * sin(r), corner.x * sin(r) + corner.y * cos(r));
    world = center + (uCamRight * c.x + uCamUp * c.y) * size;
  }
  vCorner = corner;
  vColor = aColor;
  vKind = aKind;
  vWorld = world;
  gl_Position = uViewProj * vec4(world, 1.0);
  vDepth = gl_Position.w;
}
)");

const char* PARTICLE_FS = GLSL(R"(
in vec2 vCorner;
in vec4 vColor;
in vec4 vKind;
in float vDepth;
in vec3 vWorld;
uniform sampler2D uDepth;
uniform sampler2D uCloud;
uniform vec2 uScreen;
uniform vec2 uNearFar;
uniform int uSoft;
uniform vec3 uSunColor;
uniform vec3 uAmbient;
out vec4 oColor;
#include_common
float linearDepth(float d) {
  float z = d * 2.0 - 1.0;
  return 2.0 * uNearFar.x * uNearFar.y / (uNearFar.y + uNearFar.x - z * (uNearFar.y - uNearFar.x));
}
void main() {
  float kind = vKind.x;
  float age = vKind.y;
  float seed = vKind.z;
  float r = length(vCorner);
  vec4 c = vColor;
  float alpha;
  vec3 rgb = c.rgb;
  if (kind < 0.5) {
    alpha = exp(-r * r * 4.5) * (1.0 - smoothstep(0.85, 1.0, r));
  } else if (kind < 1.5) {
    float n = texture(uCloud, vCorner * 0.18 + vec2(seed, seed * 1.7) + age * 0.03).r;
    float n2 = texture(uCloud, vCorner * 0.5 + vec2(seed * 2.3, seed) - age * 0.02).r;
    alpha = smoothstep(1.0, 0.25, r) * smoothstep(0.25, 0.75, n * 0.7 + n2 * 0.5 - r * 0.25);
    float light = 0.55 + 0.45 * clamp(vCorner.y * 0.5 + 0.5, 0.0, 1.0);
    rgb = c.rgb * (uAmbient * 0.9 + uSunColor * 0.12 * light);
  } else if (kind < 2.5) {
    float across = abs(vCorner.x);
    alpha = exp(-across * across * 6.0) * smoothstep(1.0, 0.6, abs(vCorner.y));
  } else if (kind < 3.5) {
    float n = texture(uCloud, vCorner * 0.25 + vec2(seed, seed * 1.3) + age * 0.25).r;
    alpha = smoothstep(1.0, 0.1, r) * smoothstep(0.3, 0.7, n + 0.35 - r * 0.45);
    rgb = c.rgb * (1.0 + (1.0 - r) * 2.0);
  } else if (kind < 4.5) {
    vec2 a = abs(vCorner);
    alpha = 1.0 - smoothstep(0.55, 0.7, max(a.x, a.y * 1.3));
    rgb = c.rgb * (uAmbient * 0.5 + uSunColor * 0.08);
  } else if (kind < 5.5) {
    alpha = smoothstep(0.7, 0.88, r) * (1.0 - smoothstep(0.9, 1.0, r));
  } else {
    float ang = atan(vCorner.y, vCorner.x);
    float star = pow(abs(cos(ang * 3.0 + seed * 6.0)), 18.0) * (1.0 - r) * 1.5;
    alpha = clamp(exp(-r * r * 9.0) * 1.4 + star, 0.0, 1.0) * (1.0 - smoothstep(0.85, 1.0, r));
  }
  alpha *= c.a;
  if (uSoft == 1) {
    float scene = linearDepth(texture(uDepth, gl_FragCoord.xy * uScreen).r);
    alpha *= clamp((scene - vDepth) / 0.35, 0.0, 1.0);
  }
  if (alpha <= 0.002) discard;
  oColor = vec4(rgb * alpha, alpha);
}
)");

const char* RIBBON_VS = GLSL(R"(
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec4 aColor;
uniform mat4 uViewProj;
out float vSide;
out vec4 vColor;
void main() {
  vSide = aPos.w;
  vColor = aColor;
  gl_Position = uViewProj * vec4(aPos.xyz, 1.0);
}
)");

const char* RIBBON_FS = GLSL(R"(
in float vSide;
in vec4 vColor;
out vec4 oColor;
void main() {
  float s = abs(vSide);
  float core = exp(-s * s * 28.0);
  float glow = exp(-s * s * 4.0) * 0.55;
  vec3 rgb = vColor.rgb * (glow + core * 0.8) + vec3(1.0) * core * 0.5 * vColor.a * length(vColor.rgb) * 0.25;
  oColor = vec4(rgb * vColor.a, 0.0);
}
)");

const char* DECAL_VS = GLSL(R"(
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec4 aData;
uniform mat4 uViewProj;
out vec4 vData;
void main() {
  vData = aData;
  gl_Position = uViewProj * vec4(aPos.xyz, 1.0);
}
)");

const char* DECAL_FS = GLSL(R"(
in vec4 vData;
uniform sampler2D uCloud;
out vec4 oColor;
#include_common
void main() {
  vec2 p = vData.xy;
  float r = length(p);
  float kind = vData.z;
  float fade = vData.w;
  float shade;
  if (kind < 0.5) {
    float hole = 1.0 - smoothstep(0.16, 0.24, r);
    float ring = smoothstep(0.2, 0.32, r) * (1.0 - smoothstep(0.32, 0.6, r));
    float cracks = smoothstep(0.75, 0.95, texture(uCloud, vec2(atan(p.y, p.x) * 0.6, r * 0.3) + vData.w).r) * (1.0 - smoothstep(0.3, 0.9, r));
    shade = 1.0 - (hole * 0.85 + ring * 0.25 + cracks * 0.35);
    shade = mix(1.0, shade, 1.0 - smoothstep(0.85, 1.0, r));
  } else {
    float n = texture(uCloud, p * 0.4 + 0.3).r;
    float burn = (1.0 - smoothstep(0.2, 1.0, r + (n - 0.5) * 0.5));
    shade = 1.0 - burn * 0.82;
  }
  shade = mix(1.0, shade, clamp(fade, 0.0, 1.0));
  oColor = vec4(vec3(shade), 1.0);
}
)");

const char* MARK_VS = GLSL(R"(
layout(location = 0) in vec4 aPos;
layout(location = 1) in vec2 aData;
out vec2 vLocal;
out vec2 vData;
void main() {
  vLocal = aPos.zw;
  vData = aData;
  gl_Position = vec4(aPos.xy, 0.0, 1.0);
}
)");

const char* MARK_FS = GLSL(R"(
in vec2 vLocal;
in vec2 vData;
out vec4 oColor;
void main() {
  vec2 p = vLocal;
  float a = min(abs(p.x - p.y), abs(p.x + p.y));
  float r = max(abs(p.x), abs(p.y));
  float arm = (1.0 - smoothstep(0.07, 0.13, a)) * step(0.32, r) * (1.0 - smoothstep(0.92, 1.0, r));
  float outline = (1.0 - smoothstep(0.13, 0.22, a)) * step(0.26, r) * (1.0 - smoothstep(0.98, 1.06, r));
  vec3 color = vData.x < 0.5 ? vec3(1.0) : (vData.x < 1.5 ? vec3(1.0, 0.86, 0.25) : vec3(1.0, 0.25, 0.2));
  float alpha = max(arm, outline * 0.55) * vData.y;
  vec3 rgb = mix(vec3(0.0), color, arm / max(max(arm, outline * 0.55), 1e-3));
  oColor = vec4(rgb * alpha, alpha);
}
)");
