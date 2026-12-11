#include "engine.h"

float arenaHalfWidth = 36.0f;
float arenaHalfLength = 60.0f;

namespace {
constexpr float BASE_DECK = 4.0f;
constexpr float BASE_Z = 48.0f;
constexpr float WALL_HEIGHT = 3.4f;
constexpr float BARRIER_HEIGHT = 18.0f;
constexpr float GATE_HEIGHT = 10.4f;
constexpr float TILE = 4.0f;

MeshBuilder* batches = nullptr;
int batchMeshes[M_BUILTIN_COUNT * 2];
int ringMesh[3];
int terrainMesh = -1;

struct Opt { float rx, ry, rz; bool shadow; bool collide; };
const Opt PLAIN = {0, 0, 0, true, true};

Mat4 placement(float x, float y, float z, const Opt& o) { return translation(v3(x, y, z)) * eulerYXZ(o.rx, o.ry, o.rz); }

bool decorative(int material) {
  return material == M_MARK_WHITE || material == M_MARK_BLUE || material == M_MARK_RED || material == M_ENERGY_BLUE || material == M_ENERGY_RED || material == M_ENERGY_WHITE;
}

void box(float w, float h, float d, float x, float y, float z, int material, Opt o = PLAIN) {
  Mat4 m = placement(x, y, z, o);
  float smallest = minf(w, minf(h, d));
  float bevel = decorative(material) || smallest < 0.12f ? 0.0f : minf(0.07f, smallest * 0.12f);
  if (w > 50.0f && d > 50.0f) bevel = 0.0f;
  bool shadow = o.shadow && !decorative(material);
  batches[material * 2 + (shadow ? 1 : 0)].box(m, v3(w, h, d), TILE, bevel);
  if (o.collide && smallest >= 0.05f) collisionAddBox(m, v3(w, h, d), COL_ALL);
}

Opt rot(float rx, float ry, float rz, bool shadow = true) { return {rx, ry, rz, shadow, true}; }
Opt noShadow() { return {0, 0, 0, false, true}; }

void barrier(float w, float h, float d, float x, float y, float z) { collisionAddBox(translation(v3(x, y, z)), v3(w, h, d), COL_MOVE); }

void cylinder(float diameter, float height, float x, float y, float z, int material, int segments = 32) {
  Mat4 m = translation(v3(x, y, z));
  batches[material * 2 + 1].cylinder(m, diameter * 0.5f, height, segments, TILE, true);
  int sides = 12;
  for (int i = 0; i < sides; i++) {
    float a = TWO_PI * ((float)i + 0.5f) / (float)sides;
    float r = diameter * 0.5f * 0.92f;
    float chord = diameter * 0.5f * TWO_PI / (float)sides;
    collisionAddBox(translation(v3(x + m_cos(a) * r, y, z + m_sin(a) * r)) * rotationY(-a), v3(diameter * 0.16f, height, chord * 1.1f), COL_ALL);
  }
}

void rampZ(float width, float rise, float run, float x, float baseY, float topZ, float direction, int material, int trim) {
  float thickness = 0.5f;
  float angle = m_atan2(rise, run);
  float len = sqrtf_(rise * rise + run * run);
  float centerZ = topZ - direction * run / 2.0f;
  float lift = thickness / 2.0f / m_cos(angle);
  box(width, thickness, len, x, baseY + rise / 2.0f - lift, centerZ, material, rot(-direction * angle, 0, 0));
  if (trim < 0) return;
  for (int edge = -1; edge <= 1; edge += 2) box(0.18f, 0.04f, len, x + edge * (width / 2.0f - 0.16f), baseY + rise / 2.0f + 0.005f, centerZ, trim, rot(-direction * angle, 0, 0, false));
}

void rampX(float width, float rise, float run, float z, float baseY, float topX, float direction, int material, int trim) {
  float thickness = 0.5f;
  float angle = m_atan2(rise, run);
  float len = sqrtf_(rise * rise + run * run);
  float centerX = topX - direction * run / 2.0f;
  float lift = thickness / 2.0f / m_cos(angle);
  box(len, thickness, width, centerX, baseY + rise / 2.0f - lift, z, material, rot(0, 0, direction * angle));
  if (trim < 0) return;
  for (int edge = -1; edge <= 1; edge += 2) box(len, 0.04f, 0.18f, centerX, baseY + rise / 2.0f + 0.005f, z + edge * (width / 2.0f - 0.16f), trim, rot(0, 0, direction * angle, false));
}

int teamPaint(float side) { return side > 0 ? M_MARK_RED : M_MARK_BLUE; }
int teamLight(float side) { return side > 0 ? M_ENERGY_RED : M_ENERGY_BLUE; }

void floorDeck(float width, float len) {
  collisionAddBox(translation(v3(0, -0.5f, 0)), v3(width, 1, len), COL_ALL);
  MeshBuilder& batch = batches[M_FLOOR * 2];
  int nx = (int)ceilf_(width / TILE), nz = (int)ceilf_(len / TILE);
  float hx = width / 2.0f, hz = len / 2.0f;
  Vec3 up = {0, 1, 0};
  for (int j = 0; j < nz; j++) {
    float z0 = -hz + len * (float)j / (float)nz, z1 = -hz + len * (float)(j + 1) / (float)nz;
    for (int i = 0; i < nx; i++) {
      float x0 = -hx + width * (float)i / (float)nx, x1 = -hx + width * (float)(i + 1) / (float)nx;
      batch.quad(v3(x0, 0, z0), v3(x1, 0, z0), v3(x1, 0, z1), v3(x0, 0, z1), up, {}, (x0 + hx) / TILE, (z0 + hz) / TILE, (x1 + hx) / TILE, (z1 + hz) / TILE);
    }
  }
}

void buildShell() {
  float width = arenaHalfWidth * 2.0f, len = arenaHalfLength * 2.0f;
  floorDeck(width + 2, len + 2);
  box(width - 6, 0.02f, 0.4f, 0, 0.011f, 0, M_MARK_WHITE, noShadow());
  for (int si = 0; si < 2; si++) {
    float side = si ? -1.0f : 1.0f;
    box(width - 6, 0.02f, 0.4f, 0, 0.011f, side * 30, teamPaint(side), noShadow());
    box(0.4f, 0.02f, 14, side * 15, 0.011f, 0, M_MARK_WHITE, noShadow());
  }
  for (int si = 0; si < 2; si++) {
    float side = si ? -1.0f : 1.0f;
    float hw = arenaHalfWidth, hl = arenaHalfLength;
    box(1, WALL_HEIGHT, len, side * (hw + 0.5f), WALL_HEIGHT / 2, 0, M_HULL);
    box(1.6f, 0.4f, len + 1.6f, side * (hw + 0.5f), WALL_HEIGHT + 0.2f, 0, M_TRIM);
    box(width + 2, WALL_HEIGHT, 1, 0, WALL_HEIGHT / 2, side * (hl + 0.5f), M_HULL);
    box(width + 3.6f, 0.4f, 1.6f, 0, WALL_HEIGHT + 0.2f, side * (hl + 0.5f), M_TRIM);
    barrier(1, BARRIER_HEIGHT, len + 2, side * (hw + 0.5f), BARRIER_HEIGHT / 2, 0);
    barrier(width + 2, BARRIER_HEIGHT, 1, 0, BARRIER_HEIGHT / 2, side * (hl + 0.5f));
    for (float x = -24; x <= 24; x += 12) box(2.4f, 0.16f, 0.1f, x, 2.7f, side * (hl - 0.03f), teamLight(side), noShadow());
    for (float z = -hl + 12; z <= hl - 12; z += 12) {
      box(1.4f, WALL_HEIGHT + 1.4f, 1.8f, side * (hw - 0.3f), (WALL_HEIGHT + 1.4f) / 2, z, M_PANEL);
      box(1.1f, 4.2f, 0.9f, side * (hw - 1.25f), 1.8f, z, M_TRIM, rot(0, 0, -side * 0.42f));
      box(0.08f, 0.5f, 0.36f, side * (hw - 1.02f), WALL_HEIGHT + 0.5f, z, M_ENERGY_WHITE, noShadow());
    }
  }
  for (int a = 0; a < 2; a++) {
    for (int b = 0; b < 2; b++) {
      float sx = a ? -1.0f : 1.0f, sz = b ? -1.0f : 1.0f;
      box(8, WALL_HEIGHT + 1.4f, 1.2f, sx * (arenaHalfWidth - 2.6f), (WALL_HEIGHT + 1.4f) / 2, sz * (arenaHalfLength - 2.6f), M_PANEL, rot(0, sx * sz * PI / 4, 0));
    }
  }
  for (int si = 0; si < 2; si++) {
    float side = si ? -1.0f : 1.0f;
    float z = side * 30;
    for (int a = 0; a < 2; a++) {
      float sx = a ? -1.0f : 1.0f;
      box(1.4f, GATE_HEIGHT, 1.8f, sx * (arenaHalfWidth - 1.2f), GATE_HEIGHT / 2, z, M_PANEL);
      box(1.2f, 3, 1.2f, sx * (arenaHalfWidth - 2.4f), GATE_HEIGHT - 0.9f, z, M_TRIM, rot(0, 0, sx * 0.8f));
    }
    box(width - 1, 1, 1.6f, 0, GATE_HEIGHT - 0.4f, z, M_HULL);
    box(width - 6, 0.08f, 0.3f, 0, GATE_HEIGHT - 0.94f, z, teamLight(side), noShadow());
  }
}

void buildBase(float side) {
  float front = side * (BASE_Z - 7);
  box(24, BASE_DECK, 14, 0, BASE_DECK / 2, side * BASE_Z, M_HULL);
  box(24.4f, 0.3f, 0.5f, 0, BASE_DECK - 0.1f, front, M_TRIM);
  box(24.2f, 0.08f, 0.1f, 0, BASE_DECK - 0.15f, front - side * 0.26f, teamLight(side), noShadow());
  box(24.2f, 0.6f, 0.06f, 0, 1, front - side * 0.01f, teamPaint(side), noShadow());
  for (int a = 0; a < 2; a++) {
    float sx = a ? -1.0f : 1.0f;
    rampZ(5, BASE_DECK, 10, sx * 8, 0, front, side, M_PANEL, teamPaint(side));
    box(4, 1.2f, 0.8f, sx * 3.2f, BASE_DECK + 0.6f, front - side * 1.2f, M_COVER);
  }
  box(14, 3.4f, 1, 0, BASE_DECK + 1.7f, side * (BASE_Z + 3.5f), M_PANEL);
  box(1, 3, 4, 0, BASE_DECK + 1.5f, side * (BASE_Z + 1), M_PANEL);
  for (int a = 0; a < 2; a++) {
    float sx = a ? -1.0f : 1.0f;
    box(0.8f, 3.4f, 0.8f, sx * 6.5f, BASE_DECK + 1.7f, side * (BASE_Z - 1.2f), M_TRIM);
  }
  box(15, 0.4f, 6.4f, 0, BASE_DECK + 3.6f, side * (BASE_Z + 1.2f), M_HULL);
  box(15.2f, 0.9f, 0.4f, 0, BASE_DECK + 3.5f, side * (BASE_Z - 2.1f), M_TRIM, rot(side * 0.5f, 0, 0));
  box(13.6f, 0.08f, 0.1f, 0, BASE_DECK + 3.37f, side * (BASE_Z - 1.9f), teamLight(side), noShadow());
  for (int a = 0; a < 2; a++) {
    float sx = a ? -1.0f : 1.0f;
    box(16.5f, 0.6f, 5, sx * 20.25f, BASE_DECK - 0.3f, side * BASE_Z, M_HULL);
    box(16.5f, 0.03f, 0.25f, sx * 20.25f, BASE_DECK + 0.01f, side * (BASE_Z - 2.3f), teamPaint(side), noShadow());
    box(16.5f, 1, 0.3f, sx * 20.25f, BASE_DECK + 0.5f, side * (BASE_Z + 2.35f), M_TRIM);
    box(1.2f, BASE_DECK - 0.6f, 1.2f, sx * 20.25f, (BASE_DECK - 0.6f) / 2, side * BASE_Z, M_PANEL);
  }
}

void buildCatwalks() {
  for (int a = 0; a < 2; a++) {
    float sx = a ? -1.0f : 1.0f;
    float x = sx * 30.5f;
    for (int b = 0; b < 2; b++) {
      float side = b ? -1.0f : 1.0f;
      float from = side * 14, to = side * (BASE_Z + 2.5f);
      float len = absf(to - from), centerZ = (from + to) / 2;
      box(5, 0.6f, len, x, BASE_DECK - 0.3f, centerZ, M_HULL);
      box(0.25f, 0.03f, len, x - sx * 2.3f, BASE_DECK + 0.01f, centerZ, teamPaint(side), noShadow());
      box(0.3f, 1, len - 6, x - sx * 2.35f, BASE_DECK + 0.5f, centerZ - side * 3, M_TRIM);
      for (float z = minf(from, to) + 4; z < maxf(from, to) - 2; z += 9) box(1, BASE_DECK - 0.6f, 1, x, (BASE_DECK - 0.6f) / 2, z, M_PANEL);
      rampZ(5, BASE_DECK, 10, x, 0, from, side, M_PANEL, teamPaint(side));
    }
  }
}

void buildCenter() {
  float deck = 2;
  box(12, deck, 12, 0, deck / 2, 0, M_HULL);
  box(12.4f, 0.2f, 12.4f, 0, deck - 0.05f, 0, M_TRIM, noShadow());
  for (int a = 0; a < 2; a++) {
    float side = a ? -1.0f : 1.0f;
    float outward = side == 1 ? -1.0f : 1.0f;
    rampZ(4.5f, deck + 0.05f, 6, 0, 0, side * 6.2f, outward, M_PANEL, M_MARK_WHITE);
    rampX(4.5f, deck + 0.05f, 6, 0, 0, side * 6.2f, outward, M_PANEL, M_MARK_WHITE);
  }
  for (int a = 0; a < 2; a++)
    for (int b = 0; b < 2; b++) box(2.2f, 1.3f, 2.2f, (a ? -1 : 1) * 4.4f, deck + 0.65f, (b ? -1 : 1) * 4.4f, M_COVER);
  cylinder(2.8f, 0.6f, 0, deck + 0.3f, 0, M_TRIM);
  cylinder(0.7f, 6, 0, deck + 3.6f, 0, M_ENERGY_WHITE, 24);
}

void buildCover() {
  for (int a = 0; a < 2; a++) {
    float sx = a ? -1.0f : 1.0f;
    box(7, 1.4f, 1.2f, sx * 19, 0.7f, 0, M_COVER);
    for (int b = 0; b < 2; b++) {
      float sz = b ? -1.0f : 1.0f;
      box(3, 2, 3, sx * 10, 1, sz * 18, M_COVER);
      box(3.05f, 0.03f, 0.4f, sx * 10, 2.01f, sz * 18, teamPaint(sz), noShadow());
      box(2, 6, 2, sx * 20, 3, sz * 24, M_PANEL);
      box(2.1f, 0.12f, 2.1f, sx * 20, 5.2f, sz * 24, teamLight(sz), noShadow());
      box(2.2f, 2.2f, 2.2f, sx * 22, 1.1f, sz * 8, M_COVER);
      box(2.2f, 2.2f, 2.2f, sx * 22, 3.3f, sz * 8, M_COVER, rot(0, PI / 7, 0));
      box(2.2f, 2.2f, 2.2f, sx * 24.4f, 1.1f, sz * 8, M_COVER);
      box(4, 1.2f, 1, sx * 4, 0.6f, sz * 28, M_COVER);
      box(1.2f, 3.5f, 6, sx * 14, 1.75f, sz * 36, M_PANEL);
      box(1.3f, 0.6f, 6.2f, sx * 14, 3.2f, sz * 36, M_TRIM, rot(0, 0, sx * 0.35f));
      box(0.16f, 3.1f, 0.16f, sx * 14, 1.6f, sz * 33, teamLight(sz), noShadow());
      box(0.16f, 3.1f, 0.16f, sx * 14, 1.6f, sz * 39, teamLight(sz), noShadow());
    }
  }
}

u32 hash2(int x, int y, int seed) {
  u32 h = ((u32)x * 374761393u + (u32)y * 668265263u + (u32)seed * 1442695041u) * 1274126177u;
  h = (h ^ (h >> 13)) * 1103515245u;
  return h ^ (h >> 16);
}

float valueNoise(float x, float y, int seed) {
  float fx0 = floorf_(x), fy0 = floorf_(y);
  int ix = (int)fx0, iy = (int)fy0;
  float fx = x - fx0, fy = y - fy0;
  fx = fx * fx * (3.0f - 2.0f * fx);
  fy = fy * fy * (3.0f - 2.0f * fy);
  const float inv = 1.0f / 4294967296.0f;
  float a = (float)hash2(ix, iy, seed) * inv;
  float b = (float)hash2(ix + 1, iy, seed) * inv;
  float c = (float)hash2(ix, iy + 1, seed) * inv;
  float d = (float)hash2(ix + 1, iy + 1, seed) * inv;
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

void buildTerrain() {
  const float size = 1600.0f;
  const int sub = 240;
  int row = sub + 1;
  Array<Vertex> verts;
  verts.resize(row * row);
  float* heights = makeArray<float>((size_t)(row * row));
  float step = size / (float)sub;
  for (int j = 0; j < row; j++)
    for (int i = 0; i < row; i++) heights[j * row + i] = terrainHeight(-size / 2 + i * step, -size / 2 + j * step);
  for (int j = 0; j < row; j++) {
    for (int i = 0; i < row; i++) {
      float x = -size / 2 + i * step, z = -size / 2 + j * step;
      float hl = heights[j * row + maxi(i - 1, 0)], hr = heights[j * row + mini(i + 1, sub)];
      float hd = heights[maxi(j - 1, 0) * row + i], hu = heights[mini(j + 1, sub) * row + i];
      Vec3 n = normalize(v3(hl - hr, 2.0f * step, hd - hu));
      float y = heights[j * row + i];
      float slope = 1.0f - n.y;
      float patch = noiseFbm(x / 40.0f, z / 40.0f, 13, 3);
      float rock = smoothstepf(0.12f, 0.3f, slope);
      float snow = smoothstepf(150.0f, 200.0f, y) * (1.0f - smoothstepf(0.35f, 0.6f, slope));
      Vertex& v = verts[j * row + i];
      v.px = x; v.py = y; v.pz = z;
      v.nx = n.x; v.ny = n.y; v.nz = n.z;
      v.u = x / 10.0f; v.v = z / 10.0f;
      v.tx = rock; v.ty = snow; v.tz = patch; v.tw = 1.0f;
    }
  }
  Array<u32> idx;
  idx.reserve(sub * sub * 6);
  float insideX = arenaHalfWidth + 1.0f, insideZ = arenaHalfLength + 1.0f;
  for (int j = 0; j < sub; j++) {
    for (int i = 0; i < sub; i++) {
      float x0 = -size / 2 + i * step, z0 = -size / 2 + j * step;
      if (x0 >= -insideX && x0 + step <= insideX && z0 >= -insideZ && z0 + step <= insideZ) continue;
      u32 a = (u32)(j * row + i), b = a + 1, c = a + (u32)row, d = c + 1;
      idx.push(a); idx.push(c); idx.push(b);
      idx.push(b); idx.push(c); idx.push(d);
    }
  }
  terrainMesh = uploadMeshRaw(verts.data, verts.count, idx.data, idx.count);
  verts.release();
  idx.release();
  free(heights);
}
}

float noiseFbm(float x, float y, int seed, int octaves) {
  float total = 0, amplitude = 0.5f, frequency = 1, norm = 0;
  for (int o = 0; o < octaves; o++) {
    total += valueNoise(x * frequency, y * frequency, seed + o * 17) * amplitude;
    norm += amplitude;
    amplitude *= 0.5f;
    frequency *= 2.0f;
  }
  return total / norm;
}

float terrainHeight(float x, float z) {
  float dx = maxf(0.0f, absf(x) - arenaHalfWidth - 2.0f);
  float dz = maxf(0.0f, absf(z) - arenaHalfLength - 2.0f);
  float d = sqrtf_(dx * dx + dz * dz);
  float hills = (noiseFbm(x / 70.0f + 20.0f, z / 70.0f - 6.0f, 3, 4) - 0.42f) * 22.0f * smoothstepf(6.0f, 70.0f, d);
  float massif = smoothstepf(0.32f, 0.78f, noiseFbm(x / 260.0f + 5.0f, z / 260.0f + 9.0f, 7, 4));
  float detail = noiseFbm(x / 50.0f - 3.0f, z / 50.0f + 2.0f, 19, 4);
  float mountains = (massif * 160.0f + detail * 60.0f) * smoothstepf(150.0f, 420.0f, d);
  return -0.6f + maxf(-2.0f, hills) + mountains;
}

static Vec3 srgb(u32 hex) {
  float c[3];
  for (int i = 0; i < 3; i++) {
    float v = (float)((hex >> (16 - 8 * i)) & 255) / 255.0f;
    c[i] = v <= 0.04045f ? v / 12.92f : m_pow((v + 0.055f) / 1.055f, 2.4f);
  }
  return {c[0], c[1], c[2]};
}

static void setMaterial(int id, int kind, int layer, Vec3 tint, float rough, float metal, float spec, Vec3 emissive, float normalScale) {
  Material& m = materials[id];
  m.kind = kind;
  m.layer = layer;
  m.tint = tint;
  m.roughness = rough;
  m.metallic = metal;
  m.specular = spec;
  m.emissive = emissive;
  m.normalScale = normalScale;
  m.uvScale = 1.0f;
  m.glossShare = 0.15f;
}

void materialsInit() {
  materials.resize(M_BUILTIN_COUNT);
  Vec3 one = {1, 1, 1}, none = {0, 0, 0};
  setMaterial(M_FLOOR, MK_WORLD, L_DECK, one, 1.0f, 0.0f, 0.0f, none, 1.0f);
  setMaterial(M_HULL, MK_WORLD, L_PLATES, one, ruledRoughness(0.55f), 0.2f, 1.0f, none, 1.0f);
  setMaterial(M_PANEL, MK_WORLD, L_RIBS, one, ruledRoughness(0.42f), 0.35f, 1.0f, none, 1.0f);
  setMaterial(M_COVER, MK_WORLD, L_CRATE, one, ruledRoughness(0.62f), 0.1f, 1.0f, none, 1.0f);
  setMaterial(M_TRIM, MK_WORLD, L_BRUSHED, one, ruledRoughness(0.4f), 0.55f, 1.0f, none, 0.8f);
  setMaterial(M_MARK_WHITE, MK_WORLD, L_PAINT, srgb(0xd8d2b8), 1.0f, 0.0f, 0.0f, none, 0.6f);
  setMaterial(M_MARK_BLUE, MK_WORLD, L_PAINT, srgb(0x3d6fc4), 1.0f, 0.0f, 0.0f, none, 0.6f);
  setMaterial(M_MARK_RED, MK_WORLD, L_PAINT, srgb(0xb8443a), 1.0f, 0.0f, 0.0f, none, 0.6f);
  setMaterial(M_ENERGY_BLUE, MK_WORLD, L_PAINT, none, 1.0f, 0.0f, 0.0f, srgb(0x5aa8ff) * 9.0f, 0.0f);
  setMaterial(M_ENERGY_RED, MK_WORLD, L_PAINT, none, 1.0f, 0.0f, 0.0f, srgb(0xff5a48) * 9.0f, 0.0f);
  setMaterial(M_ENERGY_WHITE, MK_WORLD, L_PAINT, none, 1.0f, 0.0f, 0.0f, srgb(0xcfe8ff) * 7.0f, 0.0f);
  setMaterial(M_ARMOR_BLUE, MK_WORLD, L_ARMOR, srgb(0x4a6fc0), ruledRoughness(0.38f), 0.45f, 1.0f, none, 1.0f);
  setMaterial(M_ARMOR_RED, MK_WORLD, L_ARMOR, srgb(0xb8433a), ruledRoughness(0.38f), 0.45f, 1.0f, none, 1.0f);
  setMaterial(M_UNDERSUIT, MK_WORLD, L_SUIT, srgb(0x3a3d40), 1.0f, 0.0f, 0.0f, none, 1.0f);
  setMaterial(M_VISOR, MK_GLASS, L_PAINT, srgb(0xd8932c), 0.12f, 1.0f, 1.0f, srgb(0x3a1a02) * 0.4f, 0.0f);
  setMaterial(M_GUNMETAL, MK_WORLD, L_BRUSHED, srgb(0x55595e), ruledRoughness(0.38f), 0.8f, 1.0f, none, 0.8f);
  setMaterial(M_TARGET_BODY, MK_WORLD, L_PAINT, srgb(0xf26b14), ruledRoughness(0.55f), 0.1f, 1.0f, srgb(0xf26b14) * 0.35f, 0.5f);
  setMaterial(M_TARGET_HEAD, MK_WORLD, L_PAINT, srgb(0xfadb33), ruledRoughness(0.55f), 0.1f, 1.0f, srgb(0xfadb33) * 0.5f, 0.5f);
  setMaterial(M_TARGET_POST, MK_WORLD, L_BRUSHED, srgb(0x2e3338), ruledRoughness(0.55f), 0.4f, 1.0f, none, 0.6f);
  setMaterial(M_PUDDLE, MK_GLASS, L_PAINT, srgb(0x120302), 0.1f, 0.0f, 1.0f, srgb(0x0d0200), 0.0f);
  setMaterial(M_TERRAIN, MK_TERRAIN, L_GRASS, one, 1.0f, 0.0f, 0.0f, none, 1.0f);
  setMaterial(M_TEAM_LIGHT_BLUE, MK_WORLD, L_PAINT, none, 1.0f, 0.0f, 0.0f, srgb(0x5aa8ff) * 6.0f, 0.0f);
  setMaterial(M_TEAM_LIGHT_RED, MK_WORLD, L_PAINT, none, 1.0f, 0.0f, 0.0f, srgb(0xff5a48) * 6.0f, 0.0f);
}

void worldBuild() {
  batches = makeArray<MeshBuilder>(M_BUILTIN_COUNT * 2);
  buildShell();
  buildBase(1);
  buildBase(-1);
  buildCatwalks();
  buildCenter();
  buildCover();
  for (int i = 0; i < M_BUILTIN_COUNT * 2; i++) {
    batchMeshes[i] = batches[i].vertices.count ? batches[i].upload() : -1;
    batches[i].vertices.release();
    batches[i].indices.release();
  }
  free(batches);
  batches = nullptr;
  for (int i = 0; i < 3; i++) {
    MeshBuilder ring;
    ring.torus(Mat4::identity(), (2.4f - i * 0.4f) * 0.5f, 0.05f, 64, 12);
    ringMesh[i] = ring.upload();
    ring.vertices.release();
    ring.indices.release();
  }
  buildTerrain();
  collisionBuild();
}

static float clockTime = 0.0f;
void worldAnimate(float time, float) { clockTime = time; }

void worldSubmit() {
  Vec4 zero = {0, 0, 0, 0};
  Mat4 identity = Mat4::identity();
  for (int i = 0; i < M_BUILTIN_COUNT * 2; i++) {
    if (batchMeshes[i] < 0) continue;
    submit(batchMeshes[i], i / 2, identity, zero, (i & 1) ? DF_SHADOW : 0u);
  }
  submit(terrainMesh, M_TERRAIN, identity, zero, 0u);
  for (int i = 0; i < 3; i++) {
    float t = clockTime;
    Mat4 m = translation(v3(0, 4.0f + i * 1.8f + m_sin(t * 1.6f + i) * 0.25f, 0)) * rotationX(m_sin(t * 0.7f + i) * 0.3f) * rotationZ(m_cos(t * 0.9f + i) * 0.3f);
    submit(ringMesh[i], M_TRIM, m, zero, DF_SHADOW);
  }
}

Vec3 arenaSpawn(int team, float* yaw) {
  float side = team == 0 ? -1.0f : 1.0f;
  if (yaw) *yaw = side > 0 ? PI : 0.0f;
  return {0.0f, BASE_DECK + 0.05f, side * (BASE_Z - 3.0f)};
}
