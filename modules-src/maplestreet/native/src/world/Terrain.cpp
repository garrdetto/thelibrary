#include "world/Terrain.h"

#include "core/Noise.h"

namespace fp {

namespace {

constexpr uint32_t kSeed = 0x46504844u;  // "FPHD"

void markRect(std::vector<float>& grid, int n, float cell, float half, const RectXZ& r, float pad) {
  const int x0 = std::max(0, int(std::floor((r.x0() - pad + half) / cell)));
  const int x1 = std::min(n - 1, int(std::floor((r.x1() + pad + half) / cell)));
  const int z0 = std::max(0, int(std::floor((r.z0() - pad + half) / cell)));
  const int z1 = std::min(n - 1, int(std::floor((r.z1() + pad + half) / cell)));
  for (int z = z0; z <= z1; ++z)
    for (int x = x0; x <= x1; ++x) grid[size_t(z) * n + x] = 0;
}

}

void Terrain::build(const WorldPack& pack, const RoadNetwork& roads) {
  // Built mask on an 8 m grid, then a two-pass chamfer distance transform (metres).
  distance_.assign(size_t(kGrid) * kGrid, 1e6f);
  const float half = kInnerHalf;
  for (const PackLot& lot : pack.lots) markRect(distance_, kGrid, kCell, half, {lot.x + lot.w * 0.5f, lot.z + lot.d * 0.5f, lot.w, lot.d}, 2);
  for (const PackBuilding& b : pack.buildings) markRect(distance_, kGrid, kCell, half, {b.x, b.z, b.w, b.d}, 4);
  for (const RectXZ& r : pack.sidewalks) markRect(distance_, kGrid, kCell, half, r, 1);
  for (const RectXZ* r : {&pack.downtown, &pack.gridArea, &pack.civicBlock, &pack.townSquare, &pack.gas.canopy, &pack.gas.store})
    markRect(distance_, kGrid, kCell, half, *r, 4);
  for (const RoadDef& road : roads.roads())
    for (size_t i = 0; i + 1 < road.path.size(); ++i) {
      const Vec2 a = road.path[i].p, b = road.path[i + 1].p;
      const float len = length(b - a);
      const int steps = std::max(1, int(len / 2));
      for (int k = 0; k <= steps; ++k) {
        const Vec2 p = lerp(a, b, float(k) / steps);
        markRect(distance_, kGrid, kCell, half, {p.x, p.y, road.half * 2 + 4, road.half * 2 + 4}, 0);
      }
    }
  const float diag = kCell * 1.41421356f;
  for (int z = 0; z < kGrid; ++z)
    for (int x = 0; x < kGrid; ++x) {
      float& d = distance_[size_t(z) * kGrid + x];
      if (x > 0) d = std::min(d, distance_[size_t(z) * kGrid + x - 1] + kCell);
      if (z > 0) d = std::min(d, distance_[size_t(z - 1) * kGrid + x] + kCell);
      if (x > 0 && z > 0) d = std::min(d, distance_[size_t(z - 1) * kGrid + x - 1] + diag);
      if (x + 1 < kGrid && z > 0) d = std::min(d, distance_[size_t(z - 1) * kGrid + x + 1] + diag);
    }
  for (int z = kGrid - 1; z >= 0; --z)
    for (int x = kGrid - 1; x >= 0; --x) {
      float& d = distance_[size_t(z) * kGrid + x];
      if (x + 1 < kGrid) d = std::min(d, distance_[size_t(z) * kGrid + x + 1] + kCell);
      if (z + 1 < kGrid) d = std::min(d, distance_[size_t(z + 1) * kGrid + x] + kCell);
      if (x + 1 < kGrid && z + 1 < kGrid) d = std::min(d, distance_[size_t(z + 1) * kGrid + x + 1] + diag);
      if (x > 0 && z + 1 < kGrid) d = std::min(d, distance_[size_t(z + 1) * kGrid + x - 1] + diag);
    }

  // Splat map. Lots, paved areas and the square are rasterized first so each texel only reads masks.
  splat_.assign(size_t(kSplatSize) * kSplatSize * 4, 0);
  const float texel = 2 * kInnerHalf / kSplatSize;
  std::vector<uint8_t> lotMask(size_t(kSplatSize) * kSplatSize, 0), paveMask(size_t(kSplatSize) * kSplatSize, 0);
  auto raster = [&](std::vector<uint8_t>& mask, const RectXZ& r, uint8_t value) {
    // Texels whose centres fall inside the rectangle, so the bilinear edge lands on the rectangle's edge.
    const int x0 = std::max(0, int(std::ceil((r.x0() + kInnerHalf) / texel - 0.5f))), x1 = std::min(kSplatSize - 1, int(std::floor((r.x1() + kInnerHalf) / texel - 0.5f)));
    const int z0 = std::max(0, int(std::ceil((r.z0() + kInnerHalf) / texel - 0.5f))), z1 = std::min(kSplatSize - 1, int(std::floor((r.z1() + kInnerHalf) / texel - 0.5f)));
    for (int z = z0; z <= z1; ++z)
      for (int x = x0; x <= x1; ++x) mask[size_t(z) * kSplatSize + x] = value;
  };
  for (const PackLot& lot : pack.lots) raster(lotMask, {lot.x + lot.w * 0.5f, lot.z + lot.d * 0.5f, lot.w, lot.d}, 1);
  raster(lotMask, pack.townSquare, 1);
  for (const RectXZ* r : {&pack.downtown, &pack.gridArea, &pack.civicBlock}) raster(paveMask, *r, 1);
  RectXZ square = pack.townSquare;
  square.sx += 4;
  square.sz += 4;
  raster(paveMask, square, 0);
  RectXZ apron = pack.gas.canopy;
  apron.sx += 20;
  apron.sz += 20;
  raster(paveMask, apron, 1);
  RectXZ storeApron = pack.gas.store;
  storeApron.sx += 12;
  storeApron.sz += 12;
  raster(paveMask, storeApron, 1);
  for (int z = 0; z < kSplatSize; ++z)
    for (int x = 0; x < kSplatSize; ++x) {
      const float wx = -kInnerHalf + (x + 0.5f) * texel, wz = -kInnerHalf + (z + 0.5f) * texel;
      const float d = builtDistance(wx, wz);
      const size_t i = size_t(z) * kSplatSize + x;
      const float paving = paveMask[i] ? 1.0f : 0.0f;
      float lawn = lotMask[i] ? 1.0f : 1.0f - smoothstep(4, 26, d);
      if (paving > 0) lawn = 0;
      float dirt = 0, forest = 0;
      if (d > 8) {
        const float patches = fbm(wx / 38.0f, wz / 38.0f, 4, kSeed + 7);
        dirt = smoothstep(0.25f, 0.6f, patches) * smoothstep(8, 40, d) * 0.85f;
      }
      if (d > 20) {
        const float woods = fbm(wx / 160.0f, wz / 160.0f, 4, kSeed + 11);
        forest = smoothstep(-0.15f, 0.25f, woods) * smoothstep(20, 70, d);
      }
      const size_t o = i * 4;
      splat_[o + 0] = uint8_t(saturate(lawn) * 255);
      splat_[o + 1] = uint8_t(saturate(dirt) * 255);
      splat_[o + 2] = uint8_t(saturate(paving) * 255);
      splat_[o + 3] = uint8_t(saturate(forest) * 255);
    }
}

float Terrain::builtDistance(float x, float z) const {
  if (distance_.empty()) return 1e6f;
  const float fx = (x + kInnerHalf) / kCell - 0.5f, fz = (z + kInnerHalf) / kCell - 0.5f;
  const int ix = int(std::floor(fx)), iz = int(std::floor(fz));
  auto at = [&](int i, int k) {
    if (i < 0 || k < 0 || i >= kGrid || k >= kGrid) {
      // Outside the grid: distance from the grid's edge plus the edge cell's own distance.
      const int ci = std::clamp(i, 0, kGrid - 1), ck = std::clamp(k, 0, kGrid - 1);
      return distance_[size_t(ck) * kGrid + ci] + (std::abs(i - ci) + std::abs(k - ck)) * kCell;
    }
    return distance_[size_t(k) * kGrid + i];
  };
  const float tx = fx - ix, tz = fz - iz;
  return lerp(lerp(at(ix, iz), at(ix + 1, iz), tx), lerp(at(ix, iz + 1), at(ix + 1, iz + 1), tx), tz);
}

float Terrain::height(float x, float z) const {
  const float d = builtDistance(x, z);
  if (d < 30) return 0;
  const float amp = smoothstep(30, 170, d) * (3.5f + 24.0f * smoothstep(150, 640, d));
  const float rolling = fbm(x / 430.0f, z / 430.0f, 5, kSeed) * 0.75f + fbm(x / 120.0f, z / 120.0f, 3, kSeed + 3) * 0.25f;
  const float edge = std::max(std::fabs(x), std::fabs(z));
  const float ridges = smoothstep(720, 1500, edge) * (40.0f + 70.0f * ridged(x / 520.0f, z / 520.0f, 5, kSeed + 5));
  return amp * rolling + ridges * smoothstep(30, 170, d);
}

Vec3 Terrain::normal(float x, float z) const {
  const float e = 1.0f;
  const float hx = height(x + e, z) - height(x - e, z);
  const float hz = height(x, z + e) - height(x, z - e);
  return normalize(Vec3{-hx, 2 * e, -hz});
}

bool Terrain::flatOver(float x0, float z0, float size) const {
  for (int k = 0; k <= 8; ++k)
    for (int i = 0; i <= 8; ++i)
      if (builtDistance(x0 + size * i / 8, z0 + size * k / 8) >= 22) return false;
  return true;
}

void Terrain::chunkMesh(float x0, float z0, float size, float spacing, Mesh& out) const {
  if (flatOver(x0, z0, size)) spacing = std::max(spacing, size / 8);
  const int n = std::max(1, int(std::round(size / spacing)));
  const float step = size / n;
  // Heights once per vertex on a grid with a one-vertex border; normals from central differences on that grid.
  const int g = n + 3;
  std::vector<float> h(size_t(g) * g);
  for (int k = 0; k < g; ++k)
    for (int i = 0; i < g; ++i) h[size_t(k) * g + i] = height(x0 + (i - 1) * step, z0 + (k - 1) * step);
  auto H = [&](int i, int k) { return h[size_t(k + 1) * g + (i + 1)]; };
  const uint32_t base = uint32_t(out.vertices.size());
  const uint32_t color = packColor({1, 1, 1});
  for (int k = 0; k <= n; ++k)
    for (int i = 0; i <= n; ++i) {
      const float x = x0 + i * step, z = z0 + k * step;
      const Vec3 nrm = normalize(Vec3{-(H(i + 1, k) - H(i - 1, k)), 2 * step, -(H(i, k + 1) - H(i, k - 1))});
      out.vertex({x, H(i, k), z}, nrm, {x, z}, color, MatTerrain);
    }
  for (int k = 0; k < n; ++k)
    for (int i = 0; i < n; ++i) {
      const uint32_t a = base + uint32_t(k * (n + 1) + i);
      // Upward normal: (a, a+row, a+row+1) runs counter-clockwise seen from above (right-handed, +z toward the viewer's bottom).
      out.quad(a, a + uint32_t(n + 1), a + uint32_t(n + 2), a + 1);
    }
  // Skirts: a strip hanging below each border so neighbours at another density never show a gap.
  const float drop = 1.5f + step * 0.25f;
  auto skirt = [&](int i0, int k0, int di, int dk, bool flip, Vec3 outward) {
    uint32_t prevTop = 0, prevBottom = 0;
    for (int t = 0; t <= n; ++t) {
      const int i = i0 + di * t, k = k0 + dk * t;
      const Vertex& v = out.vertices[base + uint32_t(k * (n + 1) + i)];
      const Vec3 p{v.px, v.py, v.pz};
      const uint32_t top = out.vertex(p, outward, {v.px, v.pz}, color, MatTerrain);
      const uint32_t bottom = out.vertex(p - Vec3{0, drop, 0}, outward, {v.px, v.pz}, color, MatTerrain);
      if (t > 0) {
        if (flip) out.quad(prevTop, prevBottom, bottom, top);
        else out.quad(prevTop, top, bottom, prevBottom);
      }
      prevTop = top;
      prevBottom = bottom;
    }
  };
  skirt(0, 0, 1, 0, false, {0, 0, -1});
  skirt(0, n, 1, 0, true, {0, 0, 1});
  skirt(0, 0, 0, 1, true, {-1, 0, 0});
  skirt(n, 0, 0, 1, false, {1, 0, 0});
}

}
