#include "engine.h"
#include "shaders.h"

Camera camera;
Quality quality;
Vec3 sunDirection;
Vec3 sunColor;

namespace {
struct Uniform { u32 hash; u32 location; };
struct Program {
  u32 id;
  Uniform cache[64];
  int cached;
};

u32 uni(Program* p, const char* name) {
  int len = textLength(name);
  u32 h = hashString(name, len);
  for (int i = 0; i < p->cached; i++) if (p->cache[i].hash == h) return p->cache[i].location;
  u32 loc = glGetUniformLocation(p->id, name, len);
  if (p->cached < 64) p->cache[p->cached++] = {h, loc};
  return loc;
}

struct TextBuffer {
  char* data;
  int length, capacity;
  void add(const char* s, int n) {
    if (length + n + 1 > capacity) {
      int next = (capacity ? capacity * 2 : 4096);
      while (next < length + n + 1) next *= 2;
      char* fresh = (char*)malloc((size_t)next);
      if (data) { memcpy(fresh, data, (size_t)length); free(data); }
      data = fresh;
      capacity = next;
    }
    memcpy(data + length, s, (size_t)n);
    length += n;
    data[length] = 0;
  }
  void add(const char* s) { add(s, textLength(s)); }
};

bool startsWith(const char* s, const char* prefix) {
  while (*prefix) if (*s++ != *prefix++) return false;
  return true;
}

void expand(TextBuffer& out, const char* source, const char* defines) {
  const char* line = source;
  bool first = true;
  while (*line) {
    const char* end = line;
    while (*end && *end != '\n') end++;
    int n = (int)(end - line) + (*end ? 1 : 0);
    if (startsWith(line, "#include_common")) out.add(SHADER_COMMON);
    else if (startsWith(line, "#include_atmosphere")) out.add(ATMOSPHERE);
    else out.add(line, n);
    if (first) {
      if (defines) out.add(defines);
      first = false;
    }
    line += n;
  }
}

Program* makeProgram(const char* vs, const char* fs, const char* defines, const char* label) {
  TextBuffer v = {}, f = {};
  expand(v, vs, defines);
  expand(f, fs, defines);
  u32 vsId = glCreateShader(GL_VERTEX_SHADER);
  glShaderSource(vsId, v.data, v.length);
  glCompileShader(vsId);
  u32 fsId = glCreateShader(GL_FRAGMENT_SHADER);
  glShaderSource(fsId, f.data, f.length);
  glCompileShader(fsId);
  Program* p = make<Program>();
  p->id = glCreateProgram();
  glAttachShader(p->id, vsId);
  glAttachShader(p->id, fsId);
  glLinkProgram(p->id, label, textLength(label));
  free(v.data);
  free(f.data);
  return p;
}

Program* litProgram(const char* define, const char* label) {
  TextBuffer fs = {};
  fs.add(GLSL_HEADER);
  fs.add("#include_common\n");
  fs.add(LIT_FS_BODY);
  Program* p = makeProgram(MESH_VS, fs.data, define, label);
  free(fs.data);
  return p;
}

struct Target { u32 fb, tex; int w, h; };

u32 makeTexture2D(u32 format, int w, int h, int levels, u32 filter, u32 wrap) {
  u32 t = glCreateTexture();
  glBindTexture(GL_TEXTURE_2D, t);
  glTexStorage2D(GL_TEXTURE_2D, levels, format, w, h);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MIN_FILTER, (int)(levels > 1 ? GL_LINEAR_MIPMAP_LINEAR : filter));
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_MAG_FILTER, (int)filter);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_S, (int)wrap);
  glTexParameteri(GL_TEXTURE_2D, GL_TEXTURE_WRAP_T, (int)wrap);
  return t;
}

Target makeTarget(u32 format, int w, int h, u32 filter, const char* label) {
  Target t;
  t.w = maxi(w, 1);
  t.h = maxi(h, 1);
  t.tex = makeTexture2D(format, t.w, t.h, 1, filter, GL_CLAMP_TO_EDGE);
  t.fb = glCreateFramebuffer();
  glBindFramebuffer(GL_FRAMEBUFFER, t.fb);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, t.tex, 0);
  glDrawBuffers(1);
  glCheckFramebuffer(label, textLength(label));
  return t;
}

void freeTarget(Target& t) {
  if (t.tex) glDeleteTexture(t.tex);
  t.tex = 0;
}

enum Unit { U_ALBEDO_ARR = 0, U_NORMAL_ARR, U_ORM_ARR, U_ALBEDO, U_NORMAL, U_ORM, U_ENV, U_SHADOW, U_AO, U_CLOUD, U_DEPTH, U_SKY, U_SOURCE, U_SOURCE2, U_SOURCE3 };

Program *progWorld, *progModel, *progTerrain, *progGlass, *progDepth, *progPrepass;
Program *progSkyCube, *progPrefilter, *progSky, *progBake, *progCloud;
Program *progSsao, *progBlur, *progDown, *progUp, *progShaftMask, *progShaft, *progComposite, *progFxaa;
Program *progParticle, *progRibbon, *progDecal, *progMark;

u32 albedoArr, normalArr, ormArr, cloudTex, skyCube, envCube, shadowTex, whiteTex, flatNormalTex;
u32 shadowFb[3];
u32 emptyVao;
u32 instanceVbo;
int instanceCapacity = 0;
u32 particleVao, particleVbo, ribbonVao, ribbonVbo, decalVao, decalVbo, markVao, markVbo;
int particleCap = 0, ribbonCap = 0, decalCap = 0, markCap = 0;

int width = 1, height = 1;
u32 depthTex = 0, normalTex = 0, hdrTex = 0, depthCopyTex = 0;
u32 prepassFb = 0, mainFb = 0, depthCopyFb = 0;
Target aoRaw, aoBlur, shaftMask, shaftBlur, ldr;
Target bloom[6];
int bloomLevels = 0;
bool targetsReady = false;

constexpr int ENV_SIZE = 128;
constexpr int ENV_MIPS = 6;
float shCoeffs[27];
Mat4 shadowMats[3];
float cascadeEnds[3] = {10.0f, 38.0f, 150.0f};
Vec3 groundColor;

struct Submission { u64 key; i32 mesh, material; u32 flags; float inst[20]; };
Array<Submission> submissions;
Array<i32> sortedIndex;
Array<float> instanceData;
struct Run { i32 mesh, material; u32 flags; i32 first, count; };
Array<Run> runs;

void setFace(Program* p, int face) {
  static const float faces[6][9] = {
    {0, 0, -1, 0, -1, 0, -1, 0, 0},
    {0, 0, 1, 0, -1, 0, 1, 0, 0},
    {1, 0, 0, 0, 0, 1, 0, -1, 0},
    {1, 0, 0, 0, 0, -1, 0, 1, 0},
    {1, 0, 0, 0, -1, 0, 0, 0, -1},
    {-1, 0, 0, 0, -1, 0, 0, 0, 1},
  };
  const float* f = faces[face];
  glUniform3f(uni(p, "uFaceX"), f[0], f[1], f[2]);
  glUniform3f(uni(p, "uFaceY"), f[3], f[4], f[5]);
  glUniform3f(uni(p, "uFaceZ"), f[6], f[7], f[8]);
}

struct OpticalDepth { float r, m; };
const float R_PLANET = 6371e3f, R_ATMOS = 6471e3f, SH_RLH = 8e3f, SH_MIE = 1.2e3f, K_MIE = 21e-6f, G_MIE = 0.758f;
const Vec3 K_RLH = {5.5e-6f, 13.0e-6f, 22.4e-6f};

bool rsi(const Vec3& r0, const Vec3& rd, float sr, float& t0, float& t1) {
  float a = dot(rd, rd), b = 2.0f * dot(rd, r0), c = dot(r0, r0) - sr * sr;
  float d = b * b - 4.0f * a * c;
  if (d < 0.0f) return false;
  float s = sqrtf_(d);
  t0 = (-b - s) / (2.0f * a);
  t1 = (-b + s) / (2.0f * a);
  return true;
}

Vec3 expv(const Vec3& v) { return {m_exp(v.x), m_exp(v.y), m_exp(v.z)}; }

Vec3 atmosphereCpu(Vec3 r, const Vec3& sun) {
  Vec3 r0 = {0, R_PLANET + 2.0f, 0};
  float t0, t1;
  if (!rsi(r0, r, R_ATMOS, t0, t1)) return {0, 0, 0};
  float g0, g1;
  if (rsi(r0, r, R_PLANET, g0, g1) && g0 > 0.0f) t1 = minf(t1, g0);
  t0 = maxf(t0, 0.0f);
  const int STEPS = 16, LIGHT = 8;
  float step = (t1 - t0) / STEPS;
  float t = t0;
  Vec3 totalR = {0, 0, 0}, totalM = {0, 0, 0};
  float odR = 0, odM = 0;
  float mu = dot(r, sun), mumu = mu * mu, gg = G_MIE * G_MIE;
  float pR = 3.0f / (16.0f * PI) * (1.0f + mumu);
  float pM = 3.0f / (8.0f * PI) * ((1.0f - gg) * (mumu + 1.0f)) / (m_pow(1.0f + gg - 2.0f * mu * G_MIE, 1.5f) * (2.0f + gg));
  for (int i = 0; i < STEPS; i++) {
    Vec3 pos = r0 + r * (t + step * 0.5f);
    float h = length(pos) - R_PLANET;
    float hR = m_exp(-h / SH_RLH) * step, hM = m_exp(-h / SH_MIE) * step;
    odR += hR; odM += hM;
    float l0, l1;
    rsi(pos, sun, R_ATMOS, l0, l1);
    float lStep = l1 / LIGHT, lt = 0, lodR = 0, lodM = 0;
    for (int j = 0; j < LIGHT; j++) {
      Vec3 lp = pos + sun * (lt + lStep * 0.5f);
      float lh = length(lp) - R_PLANET;
      lodR += m_exp(-lh / SH_RLH) * lStep;
      lodM += m_exp(-lh / SH_MIE) * lStep;
      lt += lStep;
    }
    Vec3 attn = expv(-(v3(K_MIE, K_MIE, K_MIE) * (odM + lodM) + K_RLH * (odR + lodR)));
    totalR += attn * hR;
    totalM += attn * hM;
    t += step;
  }
  return (K_RLH * totalR * pR + totalM * (K_MIE * pM)) * 22.0f;
}

Vec3 skyCpu(const Vec3& d) {
  if (d.y >= 0.0f) return atmosphereCpu(normalize(v3(d.x, d.y + 0.002f, d.z)), sunDirection);
  Vec3 horizon = atmosphereCpu(normalize(v3(d.x, 0.004f, d.z)), sunDirection);
  return lerp3(horizon, groundColor, smoothstepf(0.0f, 0.25f, -d.y));
}

Vec3 sunTransmittance() {
  Vec3 r0 = {0, R_PLANET + 2.0f, 0};
  float t0, t1;
  rsi(r0, sunDirection, R_ATMOS, t0, t1);
  const int STEPS = 32;
  float step = t1 / STEPS, odR = 0, odM = 0;
  for (int i = 0; i < STEPS; i++) {
    Vec3 p = r0 + sunDirection * (step * (i + 0.5f));
    float h = length(p) - R_PLANET;
    odR += m_exp(-h / SH_RLH) * step;
    odM += m_exp(-h / SH_MIE) * step;
  }
  return expv(-(K_RLH * odR + v3(K_MIE, K_MIE, K_MIE) * (odM * 1.1f)));
}

void computeSH() {
  for (int i = 0; i < 27; i++) shCoeffs[i] = 0;
  const int N = 768;
  for (int i = 0; i < N; i++) {
    float y = 1.0f - 2.0f * ((float)i + 0.5f) / (float)N;
    float r = sqrtf_(maxf(0.0f, 1.0f - y * y));
    float phi = (float)i * 2.39996323f;
    Vec3 d = {m_cos(phi) * r, y, m_sin(phi) * r};
    Vec3 L = skyCpu(d);
    float basis[9] = {0.282095f, 0.488603f * d.y, 0.488603f * d.z, 0.488603f * d.x, 1.092548f * d.x * d.y, 1.092548f * d.y * d.z,
                      0.315392f * (3.0f * d.z * d.z - 1.0f), 1.092548f * d.x * d.z, 0.546274f * (d.x * d.x - d.y * d.y)};
    float w = 4.0f * PI / (float)N;
    for (int k = 0; k < 9; k++) {
      shCoeffs[k * 3] += L.x * basis[k] * w;
      shCoeffs[k * 3 + 1] += L.y * basis[k] * w;
      shCoeffs[k * 3 + 2] += L.z * basis[k] * w;
    }
  }
}

void drawFullscreen() {
  glBindVertexArray(emptyVao);
  glDrawArrays(GL_TRIANGLES, 0, 3);
}

void bakeEnvironment() {
  skyCube = glCreateTexture();
  glBindTexture(GL_TEXTURE_CUBE_MAP, skyCube);
  int skyMips = 8;
  glTexStorage2D(GL_TEXTURE_CUBE_MAP, skyMips, GL_RGBA16F, 128, 128);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  u32 fb = glCreateFramebuffer();
  glBindFramebuffer(GL_FRAMEBUFFER, fb);
  glDisable(GL_DEPTH_TEST);
  glDisable(GL_BLEND);
  glDisable(GL_CULL_FACE);
  glUseProgram(progSkyCube->id);
  glUniform3f(uni(progSkyCube, "uSunDir"), sunDirection.x, sunDirection.y, sunDirection.z);
  glUniform3f(uni(progSkyCube, "uGround"), groundColor.x, groundColor.y, groundColor.z);
  glViewport(0, 0, 128, 128);
  for (int face = 0; face < 6; face++) {
    glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_CUBE_MAP_POSITIVE_X + (u32)face, skyCube, 0);
    glDrawBuffers(1);
    setFace(progSkyCube, face);
    drawFullscreen();
  }
  glBindTexture(GL_TEXTURE_CUBE_MAP, skyCube);
  glGenerateMipmap(GL_TEXTURE_CUBE_MAP);

  envCube = glCreateTexture();
  glBindTexture(GL_TEXTURE_CUBE_MAP, envCube);
  glTexStorage2D(GL_TEXTURE_CUBE_MAP, ENV_MIPS, GL_RGBA16F, ENV_SIZE, ENV_SIZE);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_CUBE_MAP, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  glUseProgram(progPrefilter->id);
  glActiveTexture(U_SKY);
  glBindTexture(GL_TEXTURE_CUBE_MAP, skyCube);
  glUniform1i(uni(progPrefilter, "uSource"), U_SKY);
  glUniform1f(uni(progPrefilter, "uSourceSize"), 128.0f);
  for (int mip = 0; mip < ENV_MIPS; mip++) {
    int size = ENV_SIZE >> mip;
    glViewport(0, 0, size, size);
    glUniform1f(uni(progPrefilter, "uRoughness"), (float)mip / (float)(ENV_MIPS - 1));
    for (int face = 0; face < 6; face++) {
      glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_CUBE_MAP_POSITIVE_X + (u32)face, envCube, mip);
      glDrawBuffers(1);
      setFace(progPrefilter, face);
      drawFullscreen();
    }
  }
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
}

void bakeMaterials() {
  int size = quality.textureSize;
  int levels = 1;
  while ((size >> levels) > 0) levels++;
  u32* arrays[3] = {&albedoArr, &normalArr, &ormArr};
  u32 formats[3] = {GL_SRGB8_ALPHA8, GL_RGBA8, GL_RGBA8};
  for (int i = 0; i < 3; i++) {
    *arrays[i] = glCreateTexture();
    glBindTexture(GL_TEXTURE_2D_ARRAY, *arrays[i]);
    glTexStorage3D(GL_TEXTURE_2D_ARRAY, levels, formats[i], size, size, L_LAYER_COUNT);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MIN_FILTER, GL_LINEAR_MIPMAP_LINEAR);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_S, GL_REPEAT);
    glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_T, GL_REPEAT);
    glTexAnisotropy(GL_TEXTURE_2D_ARRAY, quality.level >= 1 ? 8.0f : 4.0f);
  }
  u32 fb = glCreateFramebuffer();
  glBindFramebuffer(GL_FRAMEBUFFER, fb);
  glViewport(0, 0, size, size);
  glUseProgram(progBake->id);
  glUniform1f(uni(progBake, "uSize"), (float)size);
  for (int layer = 0; layer < L_LAYER_COUNT; layer++) {
    for (int i = 0; i < 3; i++) glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0 + (u32)i, *arrays[i], 0, layer);
    glDrawBuffers(3);
    glUniform1i(uni(progBake, "uPattern"), layer);
    glUniform1f(uni(progBake, "uTileMeters"), (layer >= L_GRASS && layer <= L_SNOW) ? 10.0f : 4.0f);
    drawFullscreen();
  }
  for (int i = 0; i < 3; i++) glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0 + (u32)i, 0, 0, 0);
  for (int i = 0; i < 3; i++) {
    glBindTexture(GL_TEXTURE_2D_ARRAY, *arrays[i]);
    glGenerateMipmap(GL_TEXTURE_2D_ARRAY);
  }

  cloudTex = makeTexture2D(GL_R8, 512, 512, 10, GL_LINEAR, GL_REPEAT);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, cloudTex, 0);
  glDrawBuffers(1);
  glViewport(0, 0, 512, 512);
  glUseProgram(progCloud->id);
  drawFullscreen();
  glBindTexture(GL_TEXTURE_2D, cloudTex);
  glGenerateMipmap(GL_TEXTURE_2D);
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
}

void makeShadowMaps() {
  int size = quality.shadowSize;
  shadowTex = glCreateTexture();
  glBindTexture(GL_TEXTURE_2D_ARRAY, shadowTex);
  glTexStorage3D(GL_TEXTURE_2D_ARRAY, 1, GL_DEPTH_COMPONENT32F, size, size, 3);
  glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MIN_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_MAG_FILTER, GL_LINEAR);
  glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_S, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_WRAP_T, GL_CLAMP_TO_EDGE);
  glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_COMPARE_MODE, GL_COMPARE_REF_TO_TEXTURE);
  glTexParameteri(GL_TEXTURE_2D_ARRAY, GL_TEXTURE_COMPARE_FUNC, GL_LEQUAL);
  for (int i = 0; i < 3; i++) {
    shadowFb[i] = glCreateFramebuffer();
    glBindFramebuffer(GL_FRAMEBUFFER, shadowFb[i]);
    glFramebufferTextureLayer(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, shadowTex, 0, i);
    glDrawBuffers(0);
    glCheckFramebuffer("shadow", 6);
  }
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
}

u32 makeSolid(u8 r, u8 g, u8 b) {
  u32 t = makeTexture2D(GL_RGBA8, 1, 1, 1, GL_NEAREST, GL_REPEAT);
  u8 px[4] = {r, g, b, 255};
  glTexSubImage2D(GL_TEXTURE_2D, 0, 0, 0, 1, 1, GL_RGBA, GL_UNSIGNED_BYTE, px, 4);
  return t;
}

u32 dynamicVao(u32& vbo, const int* sizes, int attribs, int stride, bool instanced) {
  u32 vao = glCreateVertexArray();
  glBindVertexArray(vao);
  vbo = glCreateBuffer();
  glBindBuffer(GL_ARRAY_BUFFER, vbo);
  glBufferData(GL_ARRAY_BUFFER, 1024, nullptr, GL_DYNAMIC_DRAW);
  int offset = 0;
  for (int i = 0; i < attribs; i++) {
    glEnableVertexAttribArray((u32)i);
    glVertexAttribPointer((u32)i, sizes[i], GL_FLOAT, 0, stride, offset);
    if (instanced) glVertexAttribDivisor((u32)i, 1);
    offset += sizes[i] * 4;
  }
  glBindVertexArray(0);
  return vao;
}

void uploadDynamic(u32 vbo, int& capacity, const void* data, int bytes) {
  glBindBuffer(GL_ARRAY_BUFFER, vbo);
  if (bytes > capacity) {
    capacity = maxi(bytes, capacity * 2);
    glBufferData(GL_ARRAY_BUFFER, capacity, nullptr, GL_DYNAMIC_DRAW);
  }
  if (bytes > 0) glBufferSubData(GL_ARRAY_BUFFER, 0, data, bytes);
}

void createTargets() {
  if (targetsReady) {
    glDeleteTexture(depthTex); glDeleteTexture(normalTex); glDeleteTexture(hdrTex); glDeleteTexture(depthCopyTex);
    freeTarget(aoRaw); freeTarget(aoBlur); freeTarget(shaftMask); freeTarget(shaftBlur); freeTarget(ldr);
    for (int i = 0; i < bloomLevels; i++) freeTarget(bloom[i]);
  }
  depthTex = makeTexture2D(GL_DEPTH_COMPONENT32F, width, height, 1, GL_NEAREST, GL_CLAMP_TO_EDGE);
  depthCopyTex = makeTexture2D(GL_DEPTH_COMPONENT32F, width, height, 1, GL_NEAREST, GL_CLAMP_TO_EDGE);
  normalTex = makeTexture2D(GL_RGBA8, width, height, 1, GL_NEAREST, GL_CLAMP_TO_EDGE);
  hdrTex = makeTexture2D(GL_RGBA16F, width, height, 1, GL_LINEAR, GL_CLAMP_TO_EDGE);
  if (!prepassFb) prepassFb = glCreateFramebuffer();
  glBindFramebuffer(GL_FRAMEBUFFER, prepassFb);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, normalTex, 0);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, depthTex, 0);
  glDrawBuffers(1);
  glCheckFramebuffer("prepass", 7);
  if (!mainFb) mainFb = glCreateFramebuffer();
  glBindFramebuffer(GL_FRAMEBUFFER, mainFb);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_COLOR_ATTACHMENT0, GL_TEXTURE_2D, hdrTex, 0);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, depthTex, 0);
  glDrawBuffers(1);
  glCheckFramebuffer("main", 4);
  if (!depthCopyFb) depthCopyFb = glCreateFramebuffer();
  glBindFramebuffer(GL_FRAMEBUFFER, depthCopyFb);
  glFramebufferTexture2D(GL_FRAMEBUFFER, GL_DEPTH_ATTACHMENT, GL_TEXTURE_2D, depthCopyTex, 0);
  glDrawBuffers(0);
  glCheckFramebuffer("depthcopy", 9);
  aoRaw = makeTarget(GL_R8, width / 2, height / 2, GL_LINEAR, "ao");
  aoBlur = makeTarget(GL_R8, width / 2, height / 2, GL_LINEAR, "aoblur");
  shaftMask = makeTarget(GL_RGBA16F, width / 4, height / 4, GL_LINEAR, "shaftmask");
  shaftBlur = makeTarget(GL_RGBA16F, width / 4, height / 4, GL_LINEAR, "shafts");
  ldr = makeTarget(GL_RGBA8, width, height, GL_LINEAR, "ldr");
  bloomLevels = 0;
  int w = width / 2, h = height / 2;
  for (int i = 0; i < 6 && w >= 4 && h >= 4; i++) {
    bloom[i] = makeTarget(GL_RGBA16F, w, h, GL_LINEAR, "bloom");
    bloomLevels++;
    w /= 2;
    h /= 2;
  }
  glBindFramebuffer(GL_FRAMEBUFFER, 0);
  targetsReady = true;
}

u64 sortKey(u32 flags, int material, int mesh) {
  u64 view = (flags & DF_VIEW) ? 1ull : 0ull;
  u64 kind = (u64)(materials[material].kind & 7);
  return (view << 60) | (kind << 56) | ((u64)(flags & 7) << 52) | ((u64)(material & 0xFFFFF) << 32) | (u64)(mesh & 0xFFFFFFFF);
}

void quickSort(i32* idx, int lo, int hi) {
  while (lo < hi) {
    u64 pivot = submissions[idx[(lo + hi) / 2]].key;
    int i = lo, j = hi;
    while (i <= j) {
      while (submissions[idx[i]].key < pivot) i++;
      while (submissions[idx[j]].key > pivot) j--;
      if (i <= j) { i32 t = idx[i]; idx[i] = idx[j]; idx[j] = t; i++; j--; }
    }
    if (j - lo < hi - i) { quickSort(idx, lo, j); lo = i; }
    else { quickSort(idx, i, hi); hi = j; }
  }
}

void buildRuns() {
  runs.clear();
  instanceData.clear();
  int n = submissions.count;
  sortedIndex.resize(n);
  for (int i = 0; i < n; i++) sortedIndex[i] = i;
  if (n > 1) quickSort(sortedIndex.data, 0, n - 1);
  instanceData.resize(n * 20);
  for (int k = 0; k < n; k++) {
    const Submission& s = submissions[sortedIndex[k]];
    memcpy(&instanceData[k * 20], s.inst, sizeof(float) * 20);
    if (runs.count && runs.last().mesh == s.mesh && runs.last().material == s.material && runs.last().flags == s.flags) runs.last().count++;
    else runs.push({s.mesh, s.material, s.flags, k, 1});
  }
  uploadDynamic(instanceVbo, instanceCapacity, instanceData.data, instanceData.count * 4);
}

void bindInstances(const Run& run) {
  const GpuMesh& mesh = meshes[run.mesh];
  glBindVertexArray(mesh.vao);
  glBindBuffer(GL_ARRAY_BUFFER, instanceVbo);
  int base = run.first * 80;
  for (u32 i = 0; i < 5; i++) {
    glEnableVertexAttribArray(4 + i);
    glVertexAttribPointer(4 + i, 4, GL_FLOAT, 0, 80, base + (int)i * 16);
    glVertexAttribDivisor(4 + i, 1);
  }
}

void drawRun(const Run& run) {
  bindInstances(run);
  glDrawElementsInstanced(GL_TRIANGLES, meshes[run.mesh].indexCount, GL_UNSIGNED_INT, 0, run.count);
}

void cameraUniforms(Program* p, const Mat4& viewProj) {
  glUniformMat4(uni(p, "uViewProj"), viewProj);
}

void bindLitResources(Program* p, bool viewModel) {
  glUniform1i(uni(p, "uAlbedoArr"), U_ALBEDO_ARR);
  glUniform1i(uni(p, "uNormalArr"), U_NORMAL_ARR);
  glUniform1i(uni(p, "uOrmArr"), U_ORM_ARR);
  glUniform1i(uni(p, "uAlbedo"), U_ALBEDO);
  glUniform1i(uni(p, "uNormalTex"), U_NORMAL);
  glUniform1i(uni(p, "uOrm"), U_ORM);
  glUniform1i(uni(p, "uEnv"), U_ENV);
  glUniform1i(uni(p, "uShadow"), U_SHADOW);
  glUniform1i(uni(p, "uAO"), U_AO);
  glUniform1i(uni(p, "uCloud"), U_CLOUD);
  glUniform1f(uni(p, "uEnvMips"), (float)(ENV_MIPS - 1));
  glUniformMatrix4fv(uni(p, "uShadowMat"), 3, shadowMats[0].m);
  glUniform4f(uni(p, "uCascade"), cascadeEnds[0], cascadeEnds[1], cascadeEnds[2], 0);
  glUniform1f(uni(p, "uShadowTexel"), quality.shadowSize > 0 ? 1.0f / (float)quality.shadowSize : 0.0f);
  glUniform1i(uni(p, "uUseAO"), quality.ssao ? 1 : 0);
  glUniform2f(uni(p, "uScreen"), 1.0f / (float)width, 1.0f / (float)height);
  glUniform3f(uni(p, "uCamPos"), camera.eye.x, camera.eye.y, camera.eye.z);
  glUniformMat4(uni(p, "uView"), camera.view);
  glUniform3f(uni(p, "uSunDir"), sunDirection.x, sunDirection.y, sunDirection.z);
  glUniform3f(uni(p, "uSunColor"), sunColor.x, sunColor.y, sunColor.z);
  glUniform3fv(uni(p, "uSH"), 9, shCoeffs);
  float lightData[64];
  int count = mini(lights.count, 16);
  for (int i = 0; i < count; i++) {
    const PointLight& l = lights[i];
    float fade = l.maxLife > 0.0f ? saturate(l.life / l.maxLife) : 1.0f;
    lightData[i * 8 + 0] = l.position.x; lightData[i * 8 + 1] = l.position.y; lightData[i * 8 + 2] = l.position.z; lightData[i * 8 + 3] = l.radius;
    lightData[i * 8 + 4] = l.color.x * fade; lightData[i * 8 + 5] = l.color.y * fade; lightData[i * 8 + 6] = l.color.z * fade; lightData[i * 8 + 7] = 0;
  }
  if (count) glUniform4fv(uni(p, "uLights"), count * 2, lightData);
  glUniform1i(uni(p, "uLightCount"), count);
  glUniform4f(uni(p, "uFog"), 0.0011f, 0.012f, 25.0f, 0.0f);
  glUniform1f(uni(p, "uTime"), 0.0f);
  glUniform1i(uni(p, "uViewModel"), viewModel ? 1 : 0);
}

float frameTime = 0.0f;

Program* programFor(int kind) {
  switch (kind) {
    case MK_MODEL: return progModel;
    case MK_TERRAIN: return progTerrain;
    case MK_GLASS: return progGlass;
    default: return progWorld;
  }
}

void drawLit(bool viewPass) {
  Program* current = nullptr;
  for (int r = 0; r < runs.count; r++) {
    const Run& run = runs[r];
    bool isView = (run.flags & DF_VIEW) != 0;
    if (isView != viewPass) continue;
    const Material& m = materials[run.material];
    Program* p = programFor(m.kind);
    if (p != current) {
      current = p;
      glUseProgram(p->id);
      bindLitResources(p, viewPass);
      glUniform1f(uni(p, "uTime"), frameTime);
      cameraUniforms(p, viewPass ? camera.viewProjVm : camera.viewProj);
    }
    glUniform4f(uni(p, "uTint"), m.tint.x, m.tint.y, m.tint.z, m.specular);
    glUniform4f(uni(p, "uSurf"), m.roughness, m.metallic, m.normalScale, m.uvScale);
    glUniform4f(uni(p, "uEmissive"), m.emissive.x, m.emissive.y, m.emissive.z, m.glossShare);
    glUniform1i(uni(p, "uLayer"), m.layer);
    glUniform1i(uni(p, "uDouble"), m.doubleSided);
    if (m.kind == MK_MODEL) {
      glActiveTexture(U_ALBEDO); glBindTexture(GL_TEXTURE_2D, m.albedoTex ? m.albedoTex : whiteTex);
      glActiveTexture(U_NORMAL); glBindTexture(GL_TEXTURE_2D, m.normalTex ? m.normalTex : flatNormalTex);
      glActiveTexture(U_ORM); glBindTexture(GL_TEXTURE_2D, m.ormTex ? m.ormTex : whiteTex);
      glUniform1i(uni(p, "uHasNormal"), m.normalTex ? 1 : 0);
    }
    if (m.doubleSided || m.kind == MK_MODEL) glDisable(GL_CULL_FACE);
    else glEnable(GL_CULL_FACE);
    drawRun(run);
  }
  glEnable(GL_CULL_FACE);
}

void computeCascades() {
  float tanHalf = m_tan(camera.fov * 0.5f);
  float nearZ = camera.nearZ;
  Vec3 up = {0, 1, 0};
  for (int c = 0; c < 3; c++) {
    float zn = c == 0 ? nearZ : cascadeEnds[c - 1];
    float zf = cascadeEnds[c];
    Vec3 center = {0, 0, 0};
    Vec3 corners[8];
    for (int i = 0; i < 8; i++) {
      float z = (i & 4) ? zf : zn;
      float x = ((i & 1) ? 1.0f : -1.0f) * z * tanHalf * camera.aspect;
      float y = ((i & 2) ? 1.0f : -1.0f) * z * tanHalf;
      corners[i] = camera.eye + camera.right * x + camera.up * y + camera.forward * z;
      center += corners[i];
    }
    center *= 1.0f / 8.0f;
    float radius = 0.0f;
    for (int i = 0; i < 8; i++) radius = maxf(radius, length(corners[i] - center));
    radius = ceilf_(radius * 16.0f) / 16.0f;
    Mat4 lightView = lookAt(center + sunDirection * 250.0f, center, absf(sunDirection.y) > 0.99f ? v3(1, 0, 0) : up);
    float texel = 2.0f * radius / (float)quality.shadowSize;
    Vec3 origin = lightView.point(v3(0, 0, 0));
    Vec3 snapped = {floorf_(origin.x / texel) * texel, floorf_(origin.y / texel) * texel, origin.z};
    Mat4 adjust = translation(snapped - origin);
    Mat4 proj = orthographic(-radius, radius, -radius, radius, 1.0f, 500.0f);
    shadowMats[c] = proj * adjust * lightView;
  }
}

void renderShadows() {
  if (quality.shadowSize <= 0) return;
  computeCascades();
  glUseProgram(progDepth->id);
  glViewport(0, 0, quality.shadowSize, quality.shadowSize);
  glEnable(GL_DEPTH_TEST);
  glDepthMask(1);
  glDepthFunc(GL_LEQUAL);
  glDisable(GL_CULL_FACE);
  glEnable(GL_POLYGON_OFFSET_FILL);
  glPolygonOffset(1.6f, 4.0f);
  glColorMask(0, 0, 0, 0);
  for (int c = 0; c < 3; c++) {
    glBindFramebuffer(GL_FRAMEBUFFER, shadowFb[c]);
    glClearDepth(1.0f);
    glClear(GL_DEPTH_BUFFER_BIT);
    cameraUniforms(progDepth, shadowMats[c]);
    for (int r = 0; r < runs.count; r++) {
      const Run& run = runs[r];
      if (!(run.flags & DF_SHADOW) || (run.flags & DF_VIEW)) continue;
      if (c == 2 || true) drawRun(run);
    }
  }
  glColorMask(1, 1, 1, 1);
  glDisable(GL_POLYGON_OFFSET_FILL);
  glEnable(GL_CULL_FACE);
}

void renderPrepass() {
  glBindFramebuffer(GL_FRAMEBUFFER, prepassFb);
  glViewport(0, 0, width, height);
  glClearColor(0.5f, 0.5f, 1.0f, 1.0f);
  glClearDepth(1.0f);
  glDepthMask(1);
  glClear(GL_COLOR_BUFFER_BIT | GL_DEPTH_BUFFER_BIT);
  glEnable(GL_DEPTH_TEST);
  glDepthFunc(GL_LEQUAL);
  glUseProgram(progPrepass->id);
  cameraUniforms(progPrepass, camera.viewProj);
  glUniformMat4(uni(progPrepass, "uView"), camera.view);
  for (int r = 0; r < runs.count; r++) {
    const Run& run = runs[r];
    if (run.flags & (DF_VIEW | DF_NO_PREPASS)) continue;
    const Material& m = materials[run.material];
    if (m.doubleSided || m.kind == MK_MODEL) glDisable(GL_CULL_FACE);
    else glEnable(GL_CULL_FACE);
    drawRun(run);
  }
  glEnable(GL_CULL_FACE);
}

void renderSsao() {
  Mat4 invProj = inverse(camera.proj);
  glDisable(GL_DEPTH_TEST);
  glDepthMask(0);
  glBindFramebuffer(GL_FRAMEBUFFER, aoRaw.fb);
  glViewport(0, 0, aoRaw.w, aoRaw.h);
  glUseProgram(progSsao->id);
  glActiveTexture(U_DEPTH); glBindTexture(GL_TEXTURE_2D, depthTex);
  glActiveTexture(U_SOURCE); glBindTexture(GL_TEXTURE_2D, normalTex);
  glUniform1i(uni(progSsao, "uDepth"), U_DEPTH);
  glUniform1i(uni(progSsao, "uNormals"), U_SOURCE);
  glUniformMat4(uni(progSsao, "uProj"), camera.proj);
  glUniformMat4(uni(progSsao, "uInvProj"), invProj);
  glUniform2f(uni(progSsao, "uTexel"), 1.0f / (float)width, 1.0f / (float)height);
  drawFullscreen();
  glBindFramebuffer(GL_FRAMEBUFFER, aoBlur.fb);
  glUseProgram(progBlur->id);
  glActiveTexture(U_SOURCE); glBindTexture(GL_TEXTURE_2D, aoRaw.tex);
  glUniform1i(uni(progBlur, "uSource"), U_SOURCE);
  glUniform1i(uni(progBlur, "uDepth"), U_DEPTH);
  glUniform2f(uni(progBlur, "uTexel"), 1.0f / (float)aoRaw.w, 1.0f / (float)aoRaw.h);
  glUniformMat4(uni(progBlur, "uInvProj"), invProj);
  drawFullscreen();
}

void renderSky() {
  glUseProgram(progSky->id);
  Mat4 inv = inverse(camera.viewProj);
  glUniformMat4(uni(progSky, "uInvViewProj"), inv);
  glUniform3f(uni(progSky, "uCamPos"), camera.eye.x, camera.eye.y, camera.eye.z);
  glUniform1i(uni(progSky, "uSkyCube"), U_SKY);
  glUniform1i(uni(progSky, "uCloud"), U_CLOUD);
  glUniform3f(uni(progSky, "uSunDir"), sunDirection.x, sunDirection.y, sunDirection.z);
  glUniform3f(uni(progSky, "uSunColor"), sunColor.x, sunColor.y, sunColor.z);
  glUniform1f(uni(progSky, "uTime"), frameTime);
  glEnable(GL_DEPTH_TEST);
  glDepthFunc(GL_LEQUAL);
  glDepthMask(0);
  glDisable(GL_CULL_FACE);
  drawFullscreen();
  glEnable(GL_CULL_FACE);
}

struct DecalVertex { float x, y, z, w, u, v, kind, fade; };
Array<DecalVertex> decalVerts;

void renderDecals() {
  decalVerts.clear();
  for (int i = 0; i < decals.count; i++) {
    const Decal& d = decals[i];
    Vec3 t = d.tangent * d.size;
    Vec3 b = cross(d.normal, d.tangent) * d.size;
    Vec3 p = d.position + d.normal * 0.004f;
    float fade = d.kind == 0 ? saturate((40.0f - d.age) / 6.0f) : saturate((30.0f - d.age) / 8.0f);
    Vec3 c[4] = {p - t - b, p + t - b, p + t + b, p - t + b};
    float uv[4][2] = {{-1, -1}, {1, -1}, {1, 1}, {-1, 1}};
    int order[6] = {0, 1, 2, 0, 2, 3};
    for (int k = 0; k < 6; k++) {
      int q = order[k];
      decalVerts.push({c[q].x, c[q].y, c[q].z, 1.0f, uv[q][0], uv[q][1], (float)d.kind, fade});
    }
  }
  if (!decalVerts.count) return;
  uploadDynamic(decalVbo, decalCap, decalVerts.data, decalVerts.count * (int)sizeof(DecalVertex));
  glUseProgram(progDecal->id);
  cameraUniforms(progDecal, camera.viewProj);
  glUniform1i(uni(progDecal, "uCloud"), U_CLOUD);
  glEnable(GL_BLEND);
  glBlendFunc(GL_DST_COLOR, GL_ZERO);
  glEnable(GL_DEPTH_TEST);
  glDepthFunc(GL_LEQUAL);
  glDepthMask(0);
  glDisable(GL_CULL_FACE);
  glEnable(GL_POLYGON_OFFSET_FILL);
  glPolygonOffset(-2.0f, -4.0f);
  glBindVertexArray(decalVao);
  glDrawArrays(GL_TRIANGLES, 0, decalVerts.count);
  glDisable(GL_POLYGON_OFFSET_FILL);
  glDisable(GL_BLEND);
  glEnable(GL_CULL_FACE);
}

void particleUniforms(const Mat4& viewProj, bool soft) {
  glUseProgram(progParticle->id);
  glUniformMat4(uni(progParticle, "uViewProj"), viewProj);
  glUniform3f(uni(progParticle, "uCamRight"), camera.right.x, camera.right.y, camera.right.z);
  glUniform3f(uni(progParticle, "uCamUp"), camera.up.x, camera.up.y, camera.up.z);
  glUniform3f(uni(progParticle, "uCamPos"), camera.eye.x, camera.eye.y, camera.eye.z);
  glUniform1i(uni(progParticle, "uDepth"), U_DEPTH);
  glUniform1i(uni(progParticle, "uCloud"), U_CLOUD);
  glUniform2f(uni(progParticle, "uScreen"), 1.0f / (float)width, 1.0f / (float)height);
  glUniform2f(uni(progParticle, "uNearFar"), camera.nearZ, camera.farZ);
  glUniform1i(uni(progParticle, "uSoft"), soft ? 1 : 0);
  glUniform3f(uni(progParticle, "uSunColor"), sunColor.x, sunColor.y, sunColor.z);
  glUniform3f(uni(progParticle, "uAmbient"), shCoeffs[0] * 0.886f / PI * 1.2f, shCoeffs[1] * 0.886f / PI * 1.2f, shCoeffs[2] * 0.886f / PI * 1.2f);
}

void drawParticles(const Array<ParticleVertex>& list) {
  if (!list.count) return;
  uploadDynamic(particleVbo, particleCap, list.data, list.count * (int)sizeof(ParticleVertex));
  glBindVertexArray(particleVao);
  glDrawArraysInstanced(GL_TRIANGLE_STRIP, 0, 4, list.count);
}

void renderTransparent() {
  glBindFramebuffer(GL_READ_FRAMEBUFFER, mainFb);
  glBindFramebuffer(GL_DRAW_FRAMEBUFFER, depthCopyFb);
  glBlitFramebuffer(0, 0, width, height, 0, 0, width, height, GL_DEPTH_BUFFER_BIT, GL_NEAREST);
  glBindFramebuffer(GL_FRAMEBUFFER, mainFb);
  glDrawBuffers(1);
  glActiveTexture(U_DEPTH);
  glBindTexture(GL_TEXTURE_2D, depthCopyTex);
  glEnable(GL_DEPTH_TEST);
  glDepthFunc(GL_LEQUAL);
  glDepthMask(0);
  glDisable(GL_CULL_FACE);
  glEnable(GL_BLEND);
  particleUniforms(camera.viewProj, true);
  glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
  drawParticles(particleAlpha);
  glBlendFunc(GL_ONE, GL_ONE);
  drawParticles(particleAdd);
  if (ribbonVerts.count) {
    uploadDynamic(ribbonVbo, ribbonCap, ribbonVerts.data, ribbonVerts.count * (int)sizeof(RibbonVertex));
    glUseProgram(progRibbon->id);
    glUniformMat4(uni(progRibbon, "uViewProj"), camera.viewProj);
    glBindVertexArray(ribbonVao);
    glDrawArrays(GL_TRIANGLES, 0, ribbonVerts.count);
  }
  glDisable(GL_BLEND);
  glEnable(GL_CULL_FACE);
}

void renderViewModel() {
  glClearDepth(1.0f);
  glDepthMask(1);
  glClear(GL_DEPTH_BUFFER_BIT);
  glEnable(GL_DEPTH_TEST);
  glDepthFunc(GL_LEQUAL);
  drawLit(true);
  if (viewFlash.life > 0.0f) {
    Array<ParticleVertex> one;
    ParticleVertex v = {};
    v.x = viewFlash.position.x; v.y = viewFlash.position.y; v.z = viewFlash.position.z; v.size = viewFlash.size;
    float k = saturate(viewFlash.life / 0.05f);
    v.r = 9.0f * k; v.g = 6.2f * k; v.b = 2.8f * k; v.a = 1.0f;
    v.rotation = viewFlash.seed * 6.28f;
    v.kind = 6.0f; v.seed = viewFlash.seed;
    one.push(v);
    glDepthMask(0);
    glDisable(GL_DEPTH_TEST);
    glEnable(GL_BLEND);
    glBlendFunc(GL_ONE, GL_ONE);
    particleUniforms(camera.viewProjVm, false);
    drawParticles(one);
    glDisable(GL_BLEND);
    one.release();
  }
}

Vec2 sunScreen(bool& visible) {
  Vec4 clip = camera.viewProj.apply(v4(camera.eye.x + sunDirection.x * 1000.0f, camera.eye.y + sunDirection.y * 1000.0f, camera.eye.z + sunDirection.z * 1000.0f, 1.0f));
  visible = clip.w > 0.0f;
  if (!visible) return {0.5f, 2.0f};
  return {clip.x / clip.w * 0.5f + 0.5f, clip.y / clip.w * 0.5f + 0.5f};
}

float shaftStrength = 0.0f;

void renderPost(float flash) {
  glDisable(GL_DEPTH_TEST);
  glDepthMask(0);
  glDisable(GL_CULL_FACE);
  glDisable(GL_BLEND);
  glUseProgram(progDown->id);
  glUniform1i(uni(progDown, "uSource"), U_SOURCE);
  for (int i = 0; i < bloomLevels; i++) {
    glBindFramebuffer(GL_FRAMEBUFFER, bloom[i].fb);
    glViewport(0, 0, bloom[i].w, bloom[i].h);
    glActiveTexture(U_SOURCE);
    glBindTexture(GL_TEXTURE_2D, i == 0 ? hdrTex : bloom[i - 1].tex);
    int sw = i == 0 ? width : bloom[i - 1].w, sh = i == 0 ? height : bloom[i - 1].h;
    glUniform2f(uni(progDown, "uTexel"), 1.0f / (float)sw, 1.0f / (float)sh);
    glUniform1i(uni(progDown, "uFirst"), i == 0 ? 1 : 0);
    drawFullscreen();
  }
  glUseProgram(progUp->id);
  glUniform1i(uni(progUp, "uSource"), U_SOURCE);
  glEnable(GL_BLEND);
  glBlendFunc(GL_ONE, GL_ONE);
  for (int i = bloomLevels - 1; i > 0; i--) {
    glBindFramebuffer(GL_FRAMEBUFFER, bloom[i - 1].fb);
    glViewport(0, 0, bloom[i - 1].w, bloom[i - 1].h);
    glActiveTexture(U_SOURCE);
    glBindTexture(GL_TEXTURE_2D, bloom[i].tex);
    glUniform2f(uni(progUp, "uTexel"), 1.0f / (float)bloom[i].w, 1.0f / (float)bloom[i].h);
    glUniform1f(uni(progUp, "uWeight"), 1.0f);
    drawFullscreen();
  }
  glDisable(GL_BLEND);

  bool sunVisible = false;
  Vec2 sun = sunScreen(sunVisible);
  float onScreen = sunVisible ? saturate(1.6f - maxf(absf(sun.x - 0.5f), absf(sun.y - 0.5f)) * 2.0f) : 0.0f;
  shaftStrength = quality.shafts ? onScreen * 0.55f : 0.0f;
  if (shaftStrength > 0.001f) {
    glBindFramebuffer(GL_FRAMEBUFFER, shaftMask.fb);
    glViewport(0, 0, shaftMask.w, shaftMask.h);
    glUseProgram(progShaftMask->id);
    glActiveTexture(U_SOURCE); glBindTexture(GL_TEXTURE_2D, hdrTex);
    glActiveTexture(U_DEPTH); glBindTexture(GL_TEXTURE_2D, depthCopyTex);
    glUniform1i(uni(progShaftMask, "uColor"), U_SOURCE);
    glUniform1i(uni(progShaftMask, "uDepth"), U_DEPTH);
    glUniform2f(uni(progShaftMask, "uSunUv"), sun.x, sun.y);
    glUniform1f(uni(progShaftMask, "uAspect"), camera.aspect);
    drawFullscreen();
    glBindFramebuffer(GL_FRAMEBUFFER, shaftBlur.fb);
    glUseProgram(progShaft->id);
    glActiveTexture(U_SOURCE); glBindTexture(GL_TEXTURE_2D, shaftMask.tex);
    glUniform1i(uni(progShaft, "uSource"), U_SOURCE);
    glUniform2f(uni(progShaft, "uSunUv"), sun.x, sun.y);
    drawFullscreen();
  } else {
    glBindFramebuffer(GL_FRAMEBUFFER, shaftBlur.fb);
    glViewport(0, 0, shaftBlur.w, shaftBlur.h);
    glClearColor(0, 0, 0, 1);
    glClear(GL_COLOR_BUFFER_BIT);
  }

  glBindFramebuffer(GL_FRAMEBUFFER, ldr.fb);
  glViewport(0, 0, width, height);
  glUseProgram(progComposite->id);
  glActiveTexture(U_SOURCE); glBindTexture(GL_TEXTURE_2D, hdrTex);
  glActiveTexture(U_SOURCE2); glBindTexture(GL_TEXTURE_2D, bloomLevels ? bloom[0].tex : hdrTex);
  glActiveTexture(U_SOURCE3); glBindTexture(GL_TEXTURE_2D, shaftBlur.tex);
  glUniform1i(uni(progComposite, "uColor"), U_SOURCE);
  glUniform1i(uni(progComposite, "uBloom"), U_SOURCE2);
  glUniform1i(uni(progComposite, "uShafts"), U_SOURCE3);
  glUniform1f(uni(progComposite, "uExposure"), 1.0f);
  glUniform1f(uni(progComposite, "uBloomStrength"), bloomLevels ? 0.05f : 0.0f);
  glUniform1f(uni(progComposite, "uShaftStrength"), shaftStrength);
  glUniform1f(uni(progComposite, "uTime"), frameTime);
  glUniform1f(uni(progComposite, "uFlash"), flash);
  glUniform3f(uni(progComposite, "uSunTint"), 1.0f, 0.92f, 0.78f);
  drawFullscreen();

  glBindFramebuffer(GL_FRAMEBUFFER, 0);
  glViewport(0, 0, width, height);
  glUseProgram(progFxaa->id);
  glActiveTexture(U_SOURCE); glBindTexture(GL_TEXTURE_2D, ldr.tex);
  glUniform1i(uni(progFxaa, "uSource"), U_SOURCE);
  glUniform2f(uni(progFxaa, "uTexel"), 1.0f / (float)width, 1.0f / (float)height);
  glUniform1f(uni(progFxaa, "uSharpen"), quality.level >= 1 ? 0.35f : 0.15f);
  drawFullscreen();

  if (markVerts.count) {
    uploadDynamic(markVbo, markCap, markVerts.data, markVerts.count * (int)sizeof(MarkVertex));
    glUseProgram(progMark->id);
    glEnable(GL_BLEND);
    glBlendFunc(GL_ONE, GL_ONE_MINUS_SRC_ALPHA);
    glBindVertexArray(markVao);
    glDrawArrays(GL_TRIANGLES, 0, markVerts.count);
    glDisable(GL_BLEND);
  }
}
}

float screenFlash = 0.0f;

void submit(int mesh, int material, const Mat4& world, const Vec4& param, u32 flags) {
  if (mesh < 0 || material < 0) return;
  Submission& s = submissions.pushZero();
  s.mesh = mesh;
  s.material = material;
  s.flags = flags;
  s.key = sortKey(flags, material, mesh);
  memcpy(s.inst, world.m, sizeof(float) * 16);
  s.inst[16] = param.x; s.inst[17] = param.y; s.inst[18] = param.z; s.inst[19] = param.w;
}

void rendererBeginSubmissions() { submissions.clear(); }

void rendererInit() {
  sunDirection = normalize(v3(-0.7f, 0.85f, 0.3f));
  groundColor = v3(0.085f, 0.095f, 0.06f) * 2.2f;
  emptyVao = glCreateVertexArray();
  instanceVbo = glCreateBuffer();
  glBindBuffer(GL_ARRAY_BUFFER, instanceVbo);
  instanceCapacity = 80 * 256;
  glBufferData(GL_ARRAY_BUFFER, instanceCapacity, nullptr, GL_DYNAMIC_DRAW);

  progWorld = litProgram("#define WORLD 1\n", "lit-world");
  progModel = litProgram("#define MODEL 1\n", "lit-model");
  progTerrain = litProgram("#define TERRAIN 1\n", "lit-terrain");
  progGlass = litProgram("#define GLASS 1\n", "lit-glass");
  progDepth = makeProgram(MESH_VS, DEPTH_FS, nullptr, "depth");
  progPrepass = makeProgram(MESH_VS, PREPASS_FS, nullptr, "prepass");
  progSkyCube = makeProgram(SKY_VS, SKYCUBE_FS, nullptr, "skycube");
  progPrefilter = makeProgram(SKY_VS, PREFILTER_FS, nullptr, "prefilter");
  progSky = makeProgram(SKY_VS, SKY_FS, nullptr, "sky");
  progBake = makeProgram(BAKE_VS, BAKE_FS, nullptr, "bake");
  progCloud = makeProgram(BAKE_VS, CLOUD_FS, nullptr, "cloud");
  progSsao = makeProgram(FULL_VS, SSAO_FS, nullptr, "ssao");
  progBlur = makeProgram(FULL_VS, BLUR_FS, nullptr, "blur");
  progDown = makeProgram(FULL_VS, DOWN_FS, nullptr, "down");
  progUp = makeProgram(FULL_VS, UP_FS, nullptr, "up");
  progShaftMask = makeProgram(FULL_VS, SHAFT_MASK_FS, nullptr, "shaftmask");
  progShaft = makeProgram(FULL_VS, SHAFT_FS, nullptr, "shaft");
  progComposite = makeProgram(FULL_VS, COMPOSITE_FS, nullptr, "composite");
  progFxaa = makeProgram(FULL_VS, FXAA_FS, nullptr, "fxaa");
  progParticle = makeProgram(PARTICLE_VS, PARTICLE_FS, nullptr, "particle");
  progRibbon = makeProgram(RIBBON_VS, RIBBON_FS, nullptr, "ribbon");
  progDecal = makeProgram(DECAL_VS, DECAL_FS, nullptr, "decal");
  progMark = makeProgram(MARK_VS, MARK_FS, nullptr, "mark");

  whiteTex = makeSolid(255, 255, 255);
  flatNormalTex = makeSolid(128, 128, 255);

  Vec3 t = sunTransmittance();
  sunColor = t * 7.2f;
  computeSH();
  bakeEnvironment();
  bakeMaterials();
  if (quality.shadowSize > 0) makeShadowMaps();

  int psizes[4] = {4, 4, 4, 4};
  particleVao = dynamicVao(particleVbo, psizes, 4, 64, true);
  int rsizes[2] = {4, 4};
  ribbonVao = dynamicVao(ribbonVbo, rsizes, 2, 32, false);
  int dsizes[2] = {4, 4};
  decalVao = dynamicVao(decalVbo, dsizes, 2, 32, false);
  int msizes[2] = {4, 2};
  markVao = dynamicVao(markVbo, msizes, 2, 24, false);

  glActiveTexture(U_ALBEDO_ARR); glBindTexture(GL_TEXTURE_2D_ARRAY, albedoArr);
  glActiveTexture(U_NORMAL_ARR); glBindTexture(GL_TEXTURE_2D_ARRAY, normalArr);
  glActiveTexture(U_ORM_ARR); glBindTexture(GL_TEXTURE_2D_ARRAY, ormArr);
  glActiveTexture(U_ENV); glBindTexture(GL_TEXTURE_CUBE_MAP, envCube);
  glActiveTexture(U_SHADOW); glBindTexture(GL_TEXTURE_2D_ARRAY, shadowTex);
  glActiveTexture(U_CLOUD); glBindTexture(GL_TEXTURE_2D, cloudTex);
  glActiveTexture(U_SKY); glBindTexture(GL_TEXTURE_CUBE_MAP, skyCube);
  glActiveTexture(U_AO); glBindTexture(GL_TEXTURE_2D, whiteTex);
}

void rendererResize(int w, int h) {
  width = maxi(w, 16);
  height = maxi(h, 16);
  createTargets();
  host.width = width;
  host.height = height;
}

void rendererFrame(float time, float) {
  frameTime = time;
  buildRuns();
  effectsBuildDraw();

  glActiveTexture(U_ALBEDO_ARR); glBindTexture(GL_TEXTURE_2D_ARRAY, albedoArr);
  glActiveTexture(U_NORMAL_ARR); glBindTexture(GL_TEXTURE_2D_ARRAY, normalArr);
  glActiveTexture(U_ORM_ARR); glBindTexture(GL_TEXTURE_2D_ARRAY, ormArr);
  glActiveTexture(U_ENV); glBindTexture(GL_TEXTURE_CUBE_MAP, envCube);
  glActiveTexture(U_SHADOW); glBindTexture(GL_TEXTURE_2D_ARRAY, shadowTex);
  glActiveTexture(U_CLOUD); glBindTexture(GL_TEXTURE_2D, cloudTex);
  glActiveTexture(U_SKY); glBindTexture(GL_TEXTURE_CUBE_MAP, skyCube);

  glDisable(GL_BLEND);
  glEnable(GL_CULL_FACE);
  glCullFace(GL_BACK);
  renderShadows();

  bool prepass = quality.ssao != 0;
  if (prepass) {
    renderPrepass();
    renderSsao();
    glActiveTexture(U_AO);
    glBindTexture(GL_TEXTURE_2D, aoBlur.tex);
  }
  glBindFramebuffer(GL_FRAMEBUFFER, mainFb);
  glDrawBuffers(1);
  glViewport(0, 0, width, height);
  glEnable(GL_DEPTH_TEST);
  glDepthFunc(GL_LEQUAL);
  if (!prepass) {
    glDepthMask(1);
    glClearDepth(1.0f);
    glClear(GL_DEPTH_BUFFER_BIT);
  } else {
    glDepthMask(1);
  }
  drawLit(false);
  renderSky();
  renderDecals();
  renderTransparent();
  renderViewModel();
  renderPost(screenFlash);
  memcpy(host.viewProj, camera.viewProj.m, sizeof(float) * 16);
}
