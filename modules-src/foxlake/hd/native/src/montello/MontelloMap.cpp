#include "montello/MontelloMap.h"

#include <algorithm>
#include <cmath>
#include <cstdlib>
#include <cstring>

namespace fp {

float MBuilding::top() const {
  float t = eave;
  for (const MRect& r : rects) t = std::max(t, r.ridge);
  return floor + t;
}

MontelloMap::~MontelloMap() {
  if (owned_) {
    std::free(const_cast<int16_t*>(ground_));
    std::free(const_cast<int16_t*>(water_));
    std::free(const_cast<uint8_t*>(surface_));
  }
}

bool MontelloMap::load(const MontelloSections& s, bool adopt, std::string& error) {
  if (!s.header || !s.ground || !s.water || !s.surface || !s.roads || !s.buildings || !s.trees) { error = "The Montello map is incomplete."; return false; }
  const uint32_t* h = s.header;
  if (h[0] != kMontelloMagic) { error = "The Montello map is not a Life Sim map pack."; return false; }
  if (h[1] != kMontelloVersion) { error = "The Montello map is from another version of the page. Reload the page."; return false; }
  auto f = [&](int i) { float v; std::memcpy(&v, &h[i], 4); return v; };
  width = int(h[2]);
  height = int(h[3]);
  x0 = f(4);
  z0 = f(5);
  cell = f(6);
  if (width < 2 || height < 2 || width > 8192 || height > 8192 || !(cell > 0)) { error = "The Montello map has an impossible size."; return false; }
  ground_ = s.ground;
  water_ = s.water;
  surface_ = s.surface;
  owned_ = adopt;

  // Roads: kind, width, count, then x y z per point.
  roads.clear();
  const uint32_t roadCount = h[7], roadFloats = h[8];
  for (uint32_t i = 0, at = 0; i < roadCount; ++i) {
    if (at + 3 > roadFloats) { error = "The Montello roads are damaged."; return false; }
    MRoad r;
    r.kind = RoadKind(std::clamp(int(s.roads[at]), 0, 5));
    r.width = s.roads[at + 1];
    const uint32_t n = uint32_t(s.roads[at + 2]);
    at += 3;
    if (at + n * 3 > roadFloats) { error = "The Montello roads are damaged."; return false; }
    r.points.reserve(n);
    for (uint32_t k = 0; k < n; ++k, at += 3) r.points.push_back({s.roads[at], s.roads[at + 1], s.roads[at + 2]});
    if (r.points.size() >= 2 && r.width > 0) roads.push_back(std::move(r));
  }

  // Buildings: kind, floor, low, eave, seed, roof rgb, ring count, ring xz, rect count, rects.
  buildings.clear();
  const uint32_t buildingCount = h[9], buildingFloats = h[10];
  const float* b = s.buildings;
  for (uint32_t i = 0, at = 0; i < buildingCount; ++i) {
    if (at + 9 > buildingFloats) { error = "The Montello buildings are damaged."; return false; }
    MBuilding m;
    m.kind = BuildingKind(std::clamp(int(b[at]), 0, int(BuildingKind::Count) - 1));
    m.floor = b[at + 1];
    m.low = b[at + 2];
    m.eave = b[at + 3];
    m.seed = uint32_t(b[at + 4]);
    m.roof = {b[at + 5], b[at + 6], b[at + 7]};
    const uint32_t n = uint32_t(b[at + 8]);
    at += 9;
    if (at + n * 2 + 1 > buildingFloats) { error = "The Montello buildings are damaged."; return false; }
    Vec2 sum{0, 0};
    for (uint32_t k = 0; k < n; ++k, at += 2) {
      m.ring.push_back({b[at], b[at + 1]});
      sum = sum + m.ring.back();
    }
    const uint32_t rects = uint32_t(b[at++]);
    if (at + rects * 9 > buildingFloats) { error = "The Montello buildings are damaged."; return false; }
    for (uint32_t k = 0; k < rects; ++k, at += 9) {
      MRect r;
      r.c = {b[at], b[at + 1]};
      r.u = normalize(Vec2{b[at + 2], b[at + 3]});
      r.hu = b[at + 4];
      r.hv = b[at + 5];
      r.type = RoofType(std::clamp(int(b[at + 6]), 0, 7));
      r.eave = b[at + 7];
      r.ridge = std::max(b[at + 8], r.eave);
      m.rects.push_back(r);
    }
    if (n >= 3 && !m.rects.empty() && m.eave > 0) {
      m.centre = sum * (1.0f / float(n));
      buildings.push_back(std::move(m));
    }
  }

  trees.clear();
  const uint32_t treeCount = h[11];
  trees.reserve(treeCount);
  for (uint32_t i = 0; i < treeCount; ++i) {
    const float* t = s.trees + i * 4;
    trees.push_back({t[0], t[1], t[2], std::clamp(int(t[3]), 0, 2)});
  }
  spawn = {f(12), f(13), f(14)};
  spawnYaw = f(15);
  return true;
}

float MontelloMap::groundNode(int i, int r) const { return float(ground_[size_t(clampR(r)) * size_t(width) + size_t(clampI(i))]) * 0.01f; }
float MontelloMap::waterNode(int i, int r) const { return float(water_[size_t(clampR(r)) * size_t(width) + size_t(clampI(i))]) * 0.01f; }
uint8_t MontelloMap::coverNode(int i, int r) const { return surface_[size_t(clampR(r)) * size_t(width) + size_t(clampI(i))] & 7; }
float MontelloMap::canopyNode(int i, int r) const { return float(surface_[size_t(clampR(r)) * size_t(width) + size_t(clampI(i))] >> 3) / 31.0f; }

float MontelloMap::groundAt(float x, float z) const {
  const float gx = std::clamp((x - x0) / cell, 0.0f, float(width - 1) - 1e-4f), gz = std::clamp((z - z0) / cell, 0.0f, float(height - 1) - 1e-4f);
  const int i = int(gx), r = int(gz);
  const float fx = gx - float(i), fz = gz - float(r);
  const float a = groundNode(i, r) + (groundNode(i + 1, r) - groundNode(i, r)) * fx;
  const float c = groundNode(i, r + 1) + (groundNode(i + 1, r + 1) - groundNode(i, r + 1)) * fx;
  return a + (c - a) * fz;
}

float MontelloMap::waterAt(float x, float z) const {
  const float gx = std::clamp((x - x0) / cell, 0.0f, float(width - 1) - 1e-4f), gz = std::clamp((z - z0) / cell, 0.0f, float(height - 1) - 1e-4f);
  const int i = int(gx), r = int(gz);
  auto w = [&](int a, int b) { return water_[size_t(clampR(b)) * size_t(width) + size_t(clampI(a))]; };
  if (!w(i, r) || !w(i + 1, r) || !w(i, r + 1) || !w(i + 1, r + 1)) return -1e9f;
  const float fx = gx - float(i), fz = gz - float(r);
  const float a = waterNode(i, r) + (waterNode(i + 1, r) - waterNode(i, r)) * fx;
  const float c = waterNode(i, r + 1) + (waterNode(i + 1, r + 1) - waterNode(i, r + 1)) * fx;
  return a + (c - a) * fz;
}

bool readMontelloFile(const std::vector<uint8_t>& bytes, MontelloSections& out, std::string& error) {
  if (bytes.size() < 8) { error = "The Montello pack file is empty."; return false; }
  uint32_t magic;
  std::memcpy(&magic, bytes.data(), 4);
  if (magic != 0x434d4c46) { error = "Not a Montello pack file."; return false; }
  const void* sections[7] = {};
  size_t at = 4;
  for (int i = 0; i < 7; ++i) {
    if (at + 4 > bytes.size()) { error = "The Montello pack file is cut short."; return false; }
    uint32_t len;
    std::memcpy(&len, bytes.data() + at, 4);
    if (at + 4 + len > bytes.size()) { error = "The Montello pack file is cut short."; return false; }
    sections[i] = bytes.data() + at + 4;
    at += 4 + ((len + 3u) & ~3u);
  }
  out.header = static_cast<const uint32_t*>(sections[0]);
  out.ground = static_cast<const int16_t*>(sections[1]);
  out.water = static_cast<const int16_t*>(sections[2]);
  out.surface = static_cast<const uint8_t*>(sections[3]);
  out.roads = static_cast<const float*>(sections[4]);
  out.buildings = static_cast<const float*>(sections[5]);
  out.trees = static_cast<const float*>(sections[6]);
  return true;
}

}
